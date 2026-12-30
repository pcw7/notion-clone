/**
 * 댓글에 붙은 파일 — 서버 명령 (CA-1 · F-05-08 · DB)
 *
 * 저장의 제약과 트리거 자체는 `scripts/verify-schema/125-0224-ca-1.mjs` 가 본다. 여기는 명령의 규칙이다 — 내 파일만 · 고치기 ·
 * 참조 수 · 파일 청소 · 코멘트만 쓰는 게스트 · 인박스의 글.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { runTrashHardDelete } from '../block/trash-hard-delete.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { runFileGc } from '../file/file-gc.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage } from '../file/storage.ts'
import { listInbox } from '../notification/inbox.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createDiscussion, deleteComment, editComment, listDiscussions, replyToDiscussion } from './discussion.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

const workspaces: string[] = []
const users: string[] = []
const bytes = new Map<string, Uint8Array>()

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage({
    kind: 'memory-comment',
    put: async (key, value) => void bytes.set(key, value),
    read: async (key) => bytes.get(key) ?? null,
    remove: async (key) => void bytes.delete(key),
  })
})

after(async () => {
  setFileStorage(null)
  if (skipReason) return
  const { closePool } = await import('../db/pool.ts')
  // 이 시험이 만든 워크스페이스 · 사람만 — 방금 만든 id 로. 치우다 실패해도 연결은 닫는다(안 닫으면 시험이 끝나지 않는다)
  try {
    for (const id of workspaces) await dropWorkspace(id)
    await withTransaction(async (tx) => {
      for (const table of ['user_session', 'user_email']) await tx.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [users])
      await tx.query(`DELETE FROM "user" WHERE id = ANY($1::uuid[])`, [users])
    })
  } finally {
    await closePool()
  }
})

async function dropWorkspace(workspaceId: string): Promise<void> {
  const pages = (await query<{ id: string }>(`SELECT id FROM block WHERE workspace_id = $1 AND type = 'page'`, [workspaceId])).map((r) => r.id)
  await withTransaction(async (tx) => {
    await tx.query(`DELETE FROM discussion WHERE workspace_id = $1`, [workspaceId])
    for (const table of ['page_version', 'doc_update', 'doc_snapshot']) await tx.query(`DELETE FROM ${table} WHERE page_id = ANY($1::uuid[])`, [pages])
    await tx.query(`DELETE FROM acl_entry WHERE node_id = ANY($1::uuid[])`, [pages])
    for (const table of ['activity_event', 'block', 'file', 'workspace_member']) await tx.query(`DELETE FROM ${table} WHERE workspace_id = $1`, [workspaceId])
    await tx.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId])
  })
}

/** 사람은 역할마다 하나를 만들어 다시 쓴다 — 사람을 지우는 일은 참조를 훑느라 느리다(15명이면 1분이 넘는다). */
const made = new Map<string, Awaited<ReturnType<typeof createUser>>>()

async function person(workspaceId: Awaited<ReturnType<typeof createBareWorkspace>>, role: 'owner' | 'member' | 'guest'): Promise<Actor> {
  let user = made.get(role)
  if (user === undefined) {
    user = await createUser(role)
    made.set(role, user)
    users.push(user.userId)
  }
  return joinAs(workspaceId, user, role)
}

async function scene() {
  const workspaceId = await createBareWorkspace('댓글 파일')
  workspaces.push(workspaceId)
  const owner = await person(workspaceId, 'owner')
  const member = await person(workspaceId, 'member')
  const page = await createPage(owner.ctx, { parentPageId: null, title: titleFromPlainText('페이지') })
  return { workspaceId, owner, member, pageId: page.id }
}

async function upload(actor: Actor, name = '메모.txt'): Promise<string> {
  const made = await uploadFile(actor.ctx, { bytes: new TextEncoder().encode(name), mime: 'text/plain', originalName: name, kind: 'file' })
  assert.ok(made.ok, JSON.stringify(made))
  return made.file.id
}

/** 참조 수를 id 차례대로 이어 붙인 글. */
async function refs(...ids: string[]): Promise<string> {
  const rows = await query<{ id: string; ref_count: number }>(`SELECT id, ref_count FROM file WHERE id = ANY($1::uuid[])`, [ids])
  return ids.map((id) => rows.find((r) => r.id === id)?.ref_count ?? '-').join('')
}

async function thread(actor: Actor, pageId: string) {
  const listed = await listDiscussions(actor.ctx, pageId)
  assert.ok(listed.ok, JSON.stringify(listed))
  return listed.discussions[0]!
}

const open = async (actor: Actor, pageId: string, text: string, fileIds?: unknown) => {
  const made = await createDiscussion(actor.ctx, { pageId, richText: text === '' ? [] : [textRun(text)], fileIds })
  assert.ok(made.ok, JSON.stringify(made))
  return made
}

const reasonOf = (result: { ok: boolean }): string => (result.ok ? 'ok' : (result as { reason?: string }).reason ?? '?')

describe('댓글에 붙은 파일 (CA-1)', () => {
  test('★ 새 스레드 · 파일만 있는 답글 — 읽기가 차례 · 이름 · 크기를 주고 참조가 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId } = await scene()
    const [a, b] = [await upload(owner, '가.txt'), await upload(owner, '나.txt')]
    const c = await upload(member, '다.txt')
    const made = await open(owner, pageId, '여기 이상해요', [b, a])
    const reply = await replyToDiscussion(member.ctx, made.discussionId, [], [c])
    assert.ok(reply.ok, JSON.stringify(reply))

    const [first, second] = (await thread(member, pageId)).comments
    assert.deepEqual(first!.files.map((f) => f.name), ['나.txt', '가.txt'])
    assert.deepEqual(first!.files[0], { id: b, name: '나.txt', mime: 'text/plain', size: Buffer.byteLength('나.txt') })
    assert.deepEqual(second!.richText, [])
    assert.deepEqual(second!.files.map((f) => f.id), [c])
    assert.equal(await refs(a, b, c), '111')

    // 인박스 — 글이 없으면 "파일 N개"
    const inbox = await listInbox(owner.ctx)
    assert.ok(inbox.some((i) => i.preview === '파일 1개'), JSON.stringify(inbox.map((i) => i.preview)))
  })

  test('★ 고치기 — 빼기 · 차례 바꾸기 · 안 주면 그대로 · 글도 파일도 없으면 거절', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId } = await scene()
    const [a, b, c] = [await upload(owner), await upload(owner), await upload(owner)]
    await open(owner, pageId, '글', [a, b])
    const id = (await thread(owner, pageId)).comments[0]!.id
    const ids = async () => (await thread(owner, pageId)).comments[0]!.files.map((f) => f.id)

    assert.ok((await editComment(owner.ctx, id, [textRun('고침')])).ok)
    assert.deepEqual(await ids(), [a, b], '안 주면 그대로')
    assert.ok((await editComment(owner.ctx, id, [textRun('고침')], [b, a])).ok)
    assert.deepEqual(await ids(), [b, a])
    assert.ok((await editComment(owner.ctx, id, [], [b, c])).ok, '글이 비어도 파일이 있으면 받는다')
    assert.deepEqual(await ids(), [b, c])
    assert.equal(await refs(a, b, c), '011')
    assert.ok((await editComment(owner.ctx, id, [textRun('  ')])).ok, '파일이 그대로면 빈 글도 된다')
    assert.equal(reasonOf(await editComment(owner.ctx, id, [], [])), 'empty')
    assert.ok((await editComment(owner.ctx, id, [textRun('글만')], [])).ok)
    assert.equal(await refs(b, c), '00')

    // 이미 붙어 있던 것은 올린 사람이 달라도 남길 수 있다
    assert.ok((await editComment(owner.ctx, id, [textRun('글')], [a])).ok)
    await query(`UPDATE file SET uploaded_by = NULL WHERE id = $1`, [a])
    assert.ok((await editComment(owner.ctx, id, [textRun('또')], [a])).ok)
  })

  test('★ 남의 파일 · 다른 워크스페이스의 파일 · 없는 파일 · 넷 · 겹침은 거절하고 아무것도 남기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId } = await scene()
    const other = await scene()
    const mine = await upload(member)
    const theirs = await upload(owner)
    const foreign = await upload(other.owner)
    const bad: unknown[] = [[theirs], [mine, theirs], [foreign], [randomUUID()], [mine, mine], [mine, randomUUID(), randomUUID(), randomUUID()], mine]
    for (const fileIds of bad) {
      const made = await createDiscussion(member.ctx, { pageId, richText: [textRun('글')], fileIds })
      assert.equal(reasonOf(made), 'invalid_attachment', JSON.stringify(fileIds))
    }
    const listed = await listDiscussions(owner.ctx, pageId)
    assert.ok(listed.ok && listed.discussions.length === 0)
    assert.equal(await refs(mine, theirs, foreign), '000')

    await open(member, pageId, '내 것', [mine])
    const t0 = await thread(member, pageId)
    assert.equal(reasonOf(await replyToDiscussion(member.ctx, t0.id, [textRun('답')], [theirs])), 'invalid_attachment')
    assert.equal(reasonOf(await editComment(member.ctx, t0.comments[0]!.id, [textRun('답')], [mine, theirs])), 'invalid_attachment')
    assert.equal(reasonOf(await createDiscussion(member.ctx, { pageId, richText: [], fileIds: [] })), 'empty')
    assert.equal(await refs(mine, theirs), '10')
  })

  test('★ 지우기 · 마지막 댓글 지우기 · 페이지 영구 삭제 — 참조가 내려간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await scene()
    const [a, b] = [await upload(owner), await upload(owner)]
    const made = await open(owner, pageId, '', [a])
    const reply = await replyToDiscussion(owner.ctx, made.discussionId, [], [b])
    assert.ok(reply.ok)

    assert.ok((await deleteComment(owner.ctx, made.commentId)).ok)
    assert.equal(await refs(a, b), '01')
    const [gone] = (await thread(owner, pageId)).comments
    assert.deepEqual(gone!.files, [])
    assert.ok((await deleteComment(owner.ctx, reply.commentId)).ok)
    assert.equal(await refs(a, b), '00')

    await open(owner, pageId, '글', [a, b])
    assert.equal(await refs(a, b), '11')
    await trashPage(owner.ctx, pageId as never)
    // 영구 삭제의 때 — 명령(`purgePage`)은 지울 수 없는 감사 기록을 남겨 워크스페이스를 치우지 못하므로 행을 직접 옮긴다
    await query(`UPDATE block SET lifecycle = 'purged', purged_at = now() WHERE trash_root_id = $1`, [pageId])
    await runTrashHardDelete(new Date(Date.now() + 31 * 86_400_000), { workspaces: [workspaceId] })
    assert.equal(await refs(a, b), '00')
  })

  test('★ 파일 청소는 붙은 파일을 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId } = await scene()
    const [held, loose] = [await upload(owner), await upload(owner)]
    // 아주 오래전에 떨어진 것으로 — 그 시각으로 청소를 돌리면 이 둘만 걸린다(개발 DB 의 다른 줄은 건드리지 않는다)
    await query(`UPDATE file SET unreferenced_at = '2000-01-01' WHERE id = ANY($1::uuid[])`, [[held, loose]])
    await open(owner, pageId, '글', [held])
    await runFileGc(new Date('2000-02-01'))
    assert.equal(await refs(held, loose), '1-')
  })

  test('★ 코멘트 권한만 있는 게스트도 자기 파일을 붙인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await scene()
    const guest = await person(workspaceId as never, 'guest')
    // 코멘트만 — 공유 명령은 지울 수 없는 감사 기록을 남기므로 권한 줄을 직접 넣는다
    await query(
      `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level) VALUES ($1, 'block', $2, 'user', $3, 'comment')`,
      [randomUUID(), pageId, guest.userId],
    )
    const mine = await upload(guest, '게스트.txt')
    await open(guest, pageId, '', [mine])
    assert.deepEqual((await thread(owner, pageId)).comments[0]!.files.map((f) => f.name), ['게스트.txt'])
  })
})
