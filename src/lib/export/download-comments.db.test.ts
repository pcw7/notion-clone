/**
 * HTML 내보내기의 댓글 — F-09-14 · EX-6 (DB)
 *
 * 그리기(이스케이프 · 번호)는 `html.test.ts` 가 본다. 여기는 **무엇이 나가는가** — 패널과 같은 문(볼 수 없는 페이지 · 게스트) · 패널과 같은
 * 스레드(해결됨 · 지운 것 · 제안의 스레드는 빼고) · 글의 멘션 · 끄면 지금과 같은 글자 · 감사 로그.
 *
 * DDL 을 쓰지 않는다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRangeAnchor } from '../comment/anchor.ts'
import {
  createDiscussion,
  deleteComment,
  editComment,
  listDiscussions,
  listDiscussionsByPage,
  replyToDiscussion,
  setDiscussionResolved,
  toggleReaction,
} from '../comment/discussion.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { pageMentionRun, textRun, userMentionRun, groupMentionRun, type RichTextRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage } from '../file/storage.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createGroup } from '../workspace/group.ts'
import { removeMember } from '../workspace/member.ts'
import { prepareExport, recordExport, type PrepareOptions, type PreparedExport } from './download.ts'
import type { ExportScopeInput } from './snapshot.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
const bytes = new Map<string, Uint8Array>()

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage({
    kind: 'memory-export-comment',
    put: async (key, value) => void bytes.set(key, value),
    read: async (key) => bytes.get(key) ?? null,
    remove: async (key) => void bytes.delete(key),
  })
})

after(async () => {
  setFileStorage(null)
  if (skipReason) return
  const { closePool } = await import('../db/pool.ts')
  await closePool()
})

// ── 도우미 ────────────────────────────────────────────────────────────

async function prep(actor: Actor, scope: ExportScopeInput, options: PrepareOptions = {}): Promise<PreparedExport> {
  const result = await prepareExport(actor.ctx, scope, { format: 'html', ...options })
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

const textOf = (ready: PreparedExport, path: string): string => {
  const entry = ready.plan.entries.find((e) => e.path === path)
  assert.ok(entry !== undefined && entry.kind === 'text', `${path} 가 있다: ${ready.plan.entries.map((e) => e.path).join(' ')}`)
  return entry.text
}
const allText = (ready: PreparedExport): string => ready.plan.entries.flatMap((e) => (e.kind === 'text' ? [`${e.path}\n${e.text}`] : [])).join('\n')

const mkPage = async (actor: Actor, title: string, parentPageId: string | null = null) =>
  (await createPage(actor.ctx, { parentPageId: parentPageId as never, title: titleFromPlainText(title) })).id

async function open(actor: Actor, pageId: string, runs: readonly RichTextRun[], extra: { blockId?: string; anchor?: unknown; fileIds?: string[] } = {}) {
  const made = await createDiscussion(actor.ctx, { pageId, richText: runs, ...extra })
  assert.equal(made.ok, true, JSON.stringify(made))
  if (!made.ok) throw new Error('unreachable')
  return made
}

/** 소유자만 남기고 상속을 끊는다. */
async function hide(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })
}

async function scene() {
  const workspaceId = await createBareWorkspace('내보내기 댓글')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  const leaver = await joinAs(workspaceId, await createUser('나간사람'), 'member')
  const root = await mkPage(owner, '회의록')
  const child = await mkPage(owner, '하위', root)
  const secret = await mkPage(owner, '비밀 장', root)
  const paragraphId = randomUUID()
  const body = await loadPageBody(owner.ctx, root as never)
  assert.ok(body !== null)
  const saved = await savePageBody(
    owner.ctx,
    root as never,
    { blocks: [{ id: paragraphId, type: 'paragraph', title: [textRun('가격은 만 원이다')] }, ...body.doc.blocks] },
    { expectedVersion: body.version },
  )
  assert.equal(saved.ok, true, JSON.stringify(saved))
  await hide(owner, secret)
  return { workspaceId, owner, member, leaver, root, child, secret, paragraphId }
}

/** 스레드 여럿을 얹는다 — 인용 · 해결 · 지운 글 · 고친 글 · 반응 · 파일 · 멘션 · 제안의 스레드. */
async function discuss(w: Awaited<ReturnType<typeof scene>>) {
  const { owner, member, leaver, root, child, secret, paragraphId } = w
  const state = await loadDocState(owner.ctx, root)
  assert.ok(state.ok)
  const anchor = textRangeAnchor(state.value.ydoc, paragraphId, 0, 3)
  assert.ok(anchor !== null)
  const group = await createGroup(owner.ctx, `기획 ${randomUUID().slice(0, 8)}`)
  assert.ok(group.ok)
  const file = await uploadFile(owner.ctx, { bytes: new TextEncoder().encode('x'), mime: 'text/plain', originalName: '견적서.txt', kind: 'file' })
  assert.ok(file.ok, JSON.stringify(file))

  const resolved = await open(owner, root, [textRun('해결할 스레드')])
  assert.equal((await setDiscussionResolved(owner.ctx, resolved.discussionId, true)).ok, true)
  const quoted = await open(
    owner,
    root,
    [textRun('담당 '), userMentionRun(member.userId), textRun(' 그룹 '), groupMentionRun(group.value.id), textRun(' 나간 이 '), userMentionRun(leaver.userId), textRun(' 참고 '), pageMentionRun(secret), textRun(' 와 '), pageMentionRun(child)],
    { blockId: paragraphId, anchor, fileIds: [file.file.id] },
  )
  const reply = await replyToDiscussion(leaver.ctx, quoted.discussionId, [textRun('지울 글')])
  assert.ok(reply.ok)
  const edited = await replyToDiscussion(member.ctx, quoted.discussionId, [textRun('고치기 전')])
  assert.ok(edited.ok)
  assert.equal((await editComment(member.ctx, edited.commentId, [textRun('고친 글')])).ok, true)
  assert.equal((await deleteComment(leaver.ctx, reply.commentId)).ok, true)
  assert.equal((await toggleReaction(member.ctx, { targetKind: 'comment', targetId: quoted.commentId, emoji: '👍' })).ok, true)
  assert.equal((await toggleReaction(owner.ctx, { targetKind: 'comment', targetId: quoted.commentId, emoji: '👍' })).ok, true)
  const suggestion = await open(owner, root, [textRun('제안의 스레드 글')])
  await query(`INSERT INTO suggestion (id, page_id, author_id, kind, state, thread_id, created_at) VALUES ($1, $2, $3, 'insert', 'open', $4, now())`, [
    randomUUID(),
    root,
    owner.userId,
    suggestion.discussionId,
  ])
  await open(owner, child, [textRun('하위의 댓글')])
  await open(owner, secret, [textRun('비밀의 댓글')])
  assert.equal((await removeMember(owner.ctx, leaver.userId)).ok, true)
}

// ── 시험 ──────────────────────────────────────────────────────────────

describe('HTML 내보내기의 댓글', () => {
  test('★ 끄면 댓글을 달기 전과 글자까지 같다 · markdown 은 켜도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await scene()
    const scope = { kind: 'page', rootId: w.root } as const
    const before = allText(await prep(w.owner, scope))
    const beforeMd = allText(await prep(w.owner, scope, { format: 'markdown' }))
    await discuss(w)
    const off = await prep(w.owner, scope)
    assert.equal(allText(off), before)
    assert.equal(off.comments, undefined)
    const md = await prep(w.owner, scope, { format: 'markdown', comments: true })
    assert.equal(allText(md), beforeMd)
    assert.equal(md.comments, undefined)
  })

  test('★ 켜면 패널과 같은 것 — 해결됨은 뒤 · 지운 글 · 고침 · 반응 · 파일 이름 · 멘션 · 나간 사람 · 제안의 스레드는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await scene()
    await discuss(w)
    const ready = await prep(w.member, { kind: 'page', rootId: w.root }, { comments: true, timeZone: 'Asia/Seoul' })
    assert.equal(ready.comments, true)
    const main = textOf(ready, '회의록.html')
    assert.match(main, /<h2>댓글 3개<\/h2>/)
    assert.match(main, /<blockquote>가격은<\/blockquote>/)
    assert.match(main, /<p>가격은 만 원이다<sup id="댓글-자리-1"><a href="#댓글-1">\[1\]<\/a><\/sup><\/p>/)
    assert.match(main, /<a href="#댓글-자리-1">본문에서 보기<\/a>/)
    assert.match(main, /담당 @멤버 그룹 @기획 [0-9a-f]{8} 나간 이 @알 수 없는 사용자 참고 \(inaccessible page\) 와 <a href="회의록\/하위\.html">하위<\/a>/)
    assert.match(main, /삭제된 코멘트/)
    assert.doesNotMatch(main, /지울 글|고치기 전|제안의 스레드 글|비밀/)
    assert.match(main, /<strong>알 수 없는 사용자<\/strong>/)
    assert.match(main, /고친 글/)
    assert.match(main, /\(수정됨\)/)
    assert.match(main, /👍 2/)
    assert.match(main, /붙은 파일: 견적서\.txt/)
    assert.match(main, /2번 · 해결됨/)
    assert.ok(main.indexOf('담당') < main.indexOf('해결할 스레드'), '해결한 스레드는 뒤')
    assert.doesNotMatch(main, /@example|\S+@\S+\.\S+/, '메일 주소가 없다')
    assert.match(textOf(ready, '회의록/하위.html'), /하위의 댓글/)
    assert.doesNotMatch(allText(ready), /비밀의 댓글|비밀 장/)

    // 하위 페이지를 빼면 루트의 댓글만
    const only = await prep(w.member, { kind: 'page', rootId: w.root }, { comments: true, subpages: false })
    assert.doesNotMatch(allText(only), /하위의 댓글/)
    // 워크스페이스 전체(소유자) — 소유자가 볼 수 있는 비밀 페이지의 댓글은 나간다
    assert.match(allText(await prep(w.owner, { kind: 'workspace' }, { comments: true })), /비밀의 댓글/)
  })

  test('★ 읽기는 패널과 같은 문 — 볼 수 없는 페이지 · 다른 워크스페이스의 페이지는 없다 · 스레드는 패널의 것에서 제안만 뺀 것', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await scene()
    await discuss(w)
    const other = await scene()
    await discuss(other)
    const ids = [w.root, w.child, w.secret, other.root]
    const byPage = await listDiscussionsByPage(w.member.ctx, ids)
    assert.deepEqual([...byPage.keys()].sort(), [w.root, w.child].sort())
    for (const pageId of byPage.keys()) {
      const panel = await listDiscussions(w.member.ctx, pageId)
      assert.ok(panel.ok)
      const suggestion = new Set((await query<{ thread_id: string }>(`SELECT thread_id FROM suggestion WHERE page_id = $1`, [pageId])).map((r) => r.thread_id))
      assert.deepEqual(byPage.get(pageId), panel.discussions.filter((d) => !suggestion.has(d.id)))
    }
    assert.equal((await listDiscussions(w.member.ctx, w.secret)).ok, false)
  })

  test('★ 게스트 — 받은 페이지의 댓글만 나간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await scene()
    await discuss(w)
    const guest = await joinAs(w.workspaceId, await createUser('손님'), 'guest')
    assert.equal((await grantAccess(w.owner.ctx, w.child, { type: 'user', id: guest.userId }, 'view')).ok, true)
    const ready = await prep(guest, { kind: 'page', rootId: w.child }, { comments: true })
    const text = allText(ready)
    assert.match(text, /하위의 댓글/)
    assert.match(text, /<strong>소유자<\/strong>/)
    assert.doesNotMatch(text, /담당|해결할 스레드|비밀의 댓글/)
    assert.equal((await prepareExport(guest.ctx, { kind: 'page', rootId: w.root }, { format: 'html', comments: true })).ok, false)
  })

  test('감사 로그 — 댓글을 넣었으면 comments: true, 아니면 열쇠가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await scene()
    const scope = { kind: 'page', rootId: w.root } as const
    const off = await prep(w.owner, scope)
    await recordExport(w.owner.ctx, scope, off.view, off.comments)
    const on = await prep(w.owner, scope, { comments: true })
    await recordExport(w.owner.ctx, scope, on.view, on.comments)
    const rows = await query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported' ORDER BY occurred_at, id`,
      [w.workspaceId],
    )
    assert.deepEqual(rows.map((r) => r.metadata.comments), [undefined, true])
  })
})
