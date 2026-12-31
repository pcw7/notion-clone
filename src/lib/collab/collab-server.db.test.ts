/**
 * 협업 서버 — CRDT 5a조각 · 5b조각 · 5c조각 (DB · 실제 WebSocket)
 *
 * 이 파일이 지키는 것.
 *
 *   ① **연결을 받을 때** — 세션 쿠키 · 멤버십 · 페이지 권한 · Origin 을 본다. 볼 수 없는 페이지 · 없는 페이지 · 남의
 *      워크스페이스는 같은 이유다
 *   ② **볼 수만 있는 연결은 읽기 전용** — 본문은 오고, 보낸 편집은 쌓이지도 퍼지지도 않는다
 *   ②-b **동기화 블록 사본의 연결(embed)은 A 를 고칠 수 있고 잠기지 않았을 때만 쓴다**(SB-3 · SY7) — 보기만 · 제안만 · 잠김의 편집은 쌓이지
 *      않는다 · 강등 · 잠금은 `forbidden` · 승격은 `upgraded` · 볼 수 없게 되면 `not_found`
 *   ③ **편집은 로그에 쌓이고 행에 투영되고 다른 참여자에게 간다** — 서버를 다시 띄워도 로그에서 같은 본문을 읽는다
 *   ④ **쓰기마다 다시 묻는다** — 연결 뒤에 권한이 내려간 사람 · 세션이 끊긴 사람의 update 는 쌓이지도 퍼지지도 않는다
 *   ⑤ **수선은 모두에게 간다** — 오프라인 편집이 합쳐져 생긴 구조 위반을 로그가 한 번 고치고 두 참여자가 받는다
 *   ⑥ **명령이 쓴 것과 섞여도 수렴한다** — 메모리 문서가 모르던 로그를 다음 편집이 가져온다
 *   ⑦ **하위 페이지 참조를 지운 편집은 그 페이지를 휴지통으로 보내고 퍼진다**(정본 프로젝터 · 5b) — 버릴 권한이 없는 사람의
 *      편집은 쌓지도 퍼뜨리지도 않고 그 연결을 닫는다
 *   ⑧ **명령이 쓴 것은 누가 편집하기를 기다리지 않고 곧바로 간다**(5c)
 *   ⑨ **권한이 줄면 아무도 쓰지 않아도 서버가 먼저 닫는다** — 강등은 `forbidden`(읽기 전용으로 다시 연다), 회수 · 멤버 제외 ·
 *      휴지통은 `not_found`, 세션 폐기는 `unauthenticated`. 권한이 그대로인 연결은 계속 받는다
 *   ⑩ **회수가 커밋된 뒤에 커밋된 명령 · 편집은 회수된 연결에 가지 않는다** — 신호가 늦게 도착해도. 꼬리는 신호가 알린 seq
 *      까지만 적용한다
 *   ⑪ **권한 검사와 연결 등록 사이에 회수돼도** 첫 동기화에 본문을 답하기 전에 닫는다
 *   ⑫ **신호를 듣는 연결이 끊겨도** 다시 붙으면 그 사이 명령이 쓴 것을 가져오고, 그 사이 회수된 연결은 가져온 것을 받기 전에 닫는다
 *   ⑬ **하위 페이지 참조를 깊이 상한을 넘는 자리로 옮긴 편집은 연결을 닫지 않는다** — 들어갈 수 있는 깊이까지 올린 문서를 옮긴
 *      사람도 받는다(HANDOFF §3.2-23)
 *   ⑭ **같은 하위 페이지 참조를 둘이 동시에 다른 곳으로 옮겨도 유령 페이지가 생기지 않는다** — 참조 하나만 남긴 문서를 둘 다
 *      받는다(HANDOFF §3.2-24)
 *   ⑮ **행 투영은 창에서 한 번이다**(5d) — 편집은 곧바로 퍼지고 행 · version 은 창이 열린 동안 그대로다. 창이 지나거나 서버를
 *      내리면 밀린 편집 전부를 한 번에 투영한다(version 한 번)
 *   ⑯ **편집 확인 요청에는 앞선 update 가 쌓인 뒤에 답하고, 읽기 전용 연결에는 확인하지 않는다고 답한다**(6c · `collab-protocol.ts`)
 *   ⑰ **제안 마크(SG-1)는 쌓이고 퍼지고 다시 읽어도 sid · author 그대로다** — 정규화가 떨구지 않고 행 투영은 글을 싣는다
 *
 * ⑩ 은 커밋 신호를 붙잡아 두었다가 놓아 "신호가 늦게 온다"를 만든다(`holdableFeed`). ④ 도 신호를 붙잡는다 — 권한 신호가 먼저
 * 닫으면 "쓰기마다 다시 묻는다"를 가려낼 수 없다.
 *
 * 참여자는 `@hocuspocus/provider` 다 — 에디터 바인딩(6조각)이 쓸 클라이언트와 같다. 편집은 `testing/collab-peers.ts` 의
 * `edit` 으로 provider 의 Y.Doc 에 쓴다(에디터가 Y.Doc 에 쓰는 것과 같은 함수).
 *
 * "퍼지지 않았다"는 기다린다고 증명되지 않는다. 그래서 **나중에 보낸 것이 도착한 뒤에** 본다 — 서버는 받은 순서대로 적용하고
 * 퍼뜨리므로, 막았어야 할 update 가 퍼졌다면 뒤에 보낸 것보다 먼저 닿았다.
 */

import { test, describe, before, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import * as Y from 'yjs'
import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'

import { revokeTokens } from '../auth/accounts.ts'
import { hashSessionToken } from '../auth/session-context.ts'
import { projectPendingBody } from '../block/body-write.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { getPool, query } from '../db/pool.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import { blockSchema } from '../editor/schema.ts'
import type { Level } from '../permissions/levels.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { leavePage } from '../permissions/leave.ts'
import { setPageLock } from '../permissions/lock.ts'
import { addGroupMember, createGroup, removeGroupMember } from '../workspace/group.ts'
import { addTeamspaceMember, createTeamspace, removeTeamspaceMember } from '../workspace/teamspace.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { edit, findBlock } from '../testing/collab-peers.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import {
  APP_ORIGIN,
  cookieOf,
  docSignal,
  holdableFeed,
  join,
  ready,
  startServer,
  waitFor,
  waitUntil,
  type Participant,
} from '../testing/collab-server-harness.ts'
import { openChangeFeed, type ChangeFeed } from './change-feed.ts'
import { collabDocumentName } from './collab-server.ts'
import { confirmationRequest, modeNotice, parseConfirmationReply, type ConfirmationReply } from './collab-protocol.ts'
import { loadDocState } from './doc-store.ts'
import { createProjectionScheduler } from './projection-scheduler.ts'
import { readBodyPm, readBodyYDoc, type BodyRead } from './ydoc.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const para = (text: string, id: string = randomUUID()): EditorBlock => ({
  id,
  type: 'paragraph',
  title: text === '' ? [] : [textRun(text)],
})

const bodyOf = (ydoc: Y.Doc, pageId: string): EditorDoc => readBodyYDoc(ydoc, pageId).doc
const textsOf = (doc: EditorDoc): string[] => doc.blocks.map((b) => b.title.map((r) => r.plain_text).join(''))
const hasBlock = (ydoc: Y.Doc, pageId: string, blockId: string): boolean => bodyOf(ydoc, pageId).blocks.some((b) => b.id === blockId)

const logOf = (pageId: string) =>
  query<{ seq: string; origin: string; actor_id: string | null }>(
    `SELECT seq, origin, actor_id FROM doc_update WHERE page_id = $1 ORDER BY seq`,
    [pageId],
  )

const lifecycleOf = async (id: string): Promise<string> =>
  (await query<{ lifecycle: string }>(`SELECT lifecycle FROM block WHERE id = $1`, [id]))[0].lifecycle

async function storedBody(actor: Actor, pageId: string): Promise<BodyRead> {
  const state = await loadDocState(actor.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  return readBodyYDoc(state.value.ydoc, pageId)
}

/** 워크스페이스 · 소유자 · 멤버 · 본문이 있는 최상위 페이지(모두가 고칠 수 있다). */
async function pageFixture(texts: string[]) {
  const workspaceId = await createBareWorkspace('협업 서버')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  const page = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('페이지') })
  const ids = texts.map(() => randomUUID())
  const saved = await savePageBody(owner.ctx, page.id as never, { blocks: texts.map((text, i) => para(text, ids[i])) })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  const pageId: string = page.id
  return { workspaceId, owner, member, pageId, ids, name: collabDocumentName(workspaceId, pageId) }
}

/** 모두에게 열린 최상위 페이지를 소유자만의 페이지로 바꾸고, 지정한 사람에게만 레벨을 준다. */
async function restrict(owner: Actor, pageId: string, grants: readonly [Actor, Level][]): Promise<void> {
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  for (const [actor, level] of grants) {
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: actor.userId }, level)).ok, true)
  }
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

type Change = (tr: Transaction, doc: PmNode) => void

const insertAtStart = (blockId: string, text: string): Change => (tr, doc) => {
  tr.insertText(text, findBlock(doc, blockId).pos + 2)
}

const removeBlock = (blockId: string): Change => (tr, doc) => {
  const { pos, node } = findBlock(doc, blockId)
  tr.delete(pos, pos + node.nodeSize)
}

const setType = (blockId: string, type: string, props: Record<string, unknown> = {}): Change => (tr, doc) => {
  tr.setNodeMarkup(findBlock(doc, blockId).pos + 1, blockSchema.nodes[type], { props, format: {} })
}

// ── ① 연결을 받을 때 ─────────────────────────────────────────────────

describe('① 연결을 받을 때', () => {
  test('★ 세션 쿠키 · 멤버십 · 페이지 권한 · Origin 을 본다 — 볼 수 없는 페이지 · 없는 페이지 · 남의 워크스페이스는 같은 이유다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, name } = await pageFixture(['원문'])
    const hidden = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('비공개') })
    await restrict(owner, hidden.id, [])
    const stranger = await joinAs(await createBareWorkspace('남의 워크스페이스'), await createUser('남'), 'owner')
    const server = await startServer(t)

    const cases: readonly [string, Record<string, string>, string][] = [
      [name, {}, 'unauthenticated'],
      [name, cookieOf(stranger), 'not_found'],
      [collabDocumentName(workspaceId, hidden.id), cookieOf(member), 'not_found'],
      [collabDocumentName(workspaceId, randomUUID()), cookieOf(owner), 'not_found'],
      ['페이지가 아닌 이름', cookieOf(owner), 'not_found'],
      [name, cookieOf(owner, { origin: 'https://evil.example' }), 'forbidden_origin'],
    ]
    const refused = cases.map(([doc, headers]) => join(t, server.url, doc, headers))
    await waitFor('모두 거부된다', () => refused.every((p) => p.failure !== null))
    assert.deepEqual(
      refused.map((p) => p.failure),
      cases.map(([, , reason]) => reason),
    )

    const allowed = join(t, server.url, name, cookieOf(owner, { origin: APP_ORIGIN }))
    await ready(allowed)
    assert.equal(allowed.provider.authorizedScope, 'read-write')
    assert.deepEqual(textsOf(bodyOf(allowed.doc, pageId)), ['원문'])
  })
})

// ── ② 읽기 전용 ──────────────────────────────────────────────────────

describe('② 볼 수만 있는 연결', () => {
  test('★ 읽기 전용으로 받는다 — 본문은 오고, 보낸 편집은 쌓이지도 퍼지지도 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    await restrict(owner, pageId, [[member, 'view']])
    const server = await startServer(t)
    const [writer, reader] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(writer, reader)
    assert.equal(reader.provider.authorizedScope, 'readonly')
    assert.deepEqual(textsOf(bodyOf(reader.doc, pageId)), ['원문'])
    const before = await logOf(pageId)

    edit(reader.doc, insertAtStart(ids[0], '몰래 '))
    // 같은 연결로 뒤이어 보낸 awareness 가 쓰는 쪽에 닿으면, 앞의 편집은 서버가 이미 처리했다.
    // 서버는 awareness 의 정해진 칸만 퍼뜨린다(AW-1) — 표지는 `ts` 에 싣는다
    reader.provider.setAwarenessField('ts', 424242)
    await waitFor('읽는 쪽의 awareness 가 닿는다', () => writer.provider.awareness?.getStates().get(reader.doc.clientID)?.ts === 424242)

    assert.deepEqual(textsOf(bodyOf(writer.doc, pageId)), ['원문'], '읽기 전용 연결의 편집이 퍼졌다')
    assert.deepEqual(await logOf(pageId), before, '읽기 전용 연결의 편집이 쌓였다')
  })

})

// ── ②-b 동기화 블록 사본의 연결 (embed · SB-3 · SY7) ─────────────────

describe('②-b 동기화 블록 사본의 연결(embed=1 · SB-3 · 정본 [보강 SB-0] ⑧ [SB-3 고침] · SY7)', () => {
  /** 사본의 연결로 보낸 편집이 쌓이지도 퍼지지도 않았다 — 뒤이어 보낸 awareness 가 닿은 뒤에 본다(머리말 "퍼지지 않았다"). */
  async function refused(writer: Participant, embed: Participant, pageId: string, blockId: string, stamp: number): Promise<void> {
    const before = await logOf(pageId)
    edit(embed.doc, insertAtStart(blockId, '사본에서 '))
    embed.provider.setAwarenessField('ts', stamp)
    await waitFor('사본 쪽의 awareness 가 닿는다', () => writer.provider.awareness?.getStates().get(embed.doc.clientID)?.ts === stamp)
    assert.ok(!readBodyPm(writer.doc).textContent.includes('사본에서'), '사본의 연결로 보낸 편집이 퍼졌다')
    assert.deepEqual(await logOf(pageId), before, '사본의 연결로 보낸 편집이 쌓였다')
  }

  test('★ A 를 고칠 수 있고 잠기지 않았을 때만 쓸 수 있게 받는다 — 쓴 것은 쌓이고(그 사람) 퍼진다 · 보기만 · 제안만 · 잠김은 읽기 전용이고 쌓이지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member: editor, pageId, ids, name } = await pageFixture(['원문'])
    const viewer = await joinAs(workspaceId, await createUser('보기만'), 'member')
    const commenter = await joinAs(workspaceId, await createUser('제안만'), 'member')
    await restrict(owner, pageId, [[editor, 'edit'], [viewer, 'view'], [commenter, 'comment']])
    const server = await startServer(t)
    const embedUrl = `${server.url}?embed=1`
    const writer = join(t, server.url, name, cookieOf(owner))
    const embeds = {
      editor: join(t, embedUrl, name, cookieOf(editor)),
      viewer: join(t, embedUrl, name, cookieOf(viewer)),
      commenter: join(t, embedUrl, name, cookieOf(commenter)),
    }
    await ready(writer, ...Object.values(embeds))
    assert.deepEqual(
      Object.values(embeds).map((p) => p.provider.authorizedScope),
      ['read-write', 'readonly', 'readonly'],
      '고치기만 쓴다 — 제안만인 사람도 읽기 전용(중첩 편집기에는 제안 모드가 없다)',
    )
    await waitFor('고칠 수 있는 사본의 연결은 모드 알림 edit', () => embeds.editor.stateless.includes(modeNotice('edit')))
    assert.deepEqual(embeds.viewer.stateless.filter((p) => p.startsWith('collab:mode:')), [], '읽기 전용은 모드 알림이 없다')

    // 고치기 — 쌓이고(보낸 사람) 퍼진다
    edit(embeds.editor.doc, insertAtStart(ids[0], '사본 '))
    await waitFor('쓰는 쪽이 받는다', () => textsOf(bodyOf(writer.doc, pageId))[0] === '사본 원문')
    assert.equal((await logOf(pageId)).at(-1)?.actor_id, editor.userId)

    // 보기만 · 제안만 — 쌓이지도 퍼지지도 않는다
    await refused(writer, embeds.viewer, pageId, ids[0], 610001)
    await refused(writer, embeds.commenter, pageId, ids[0], 610002)

    // 잠긴 A — 고칠 수 있는 사람도 읽기 전용으로 받는다(잠금은 능력 뒤의 게이트 · `pageAccess`). 잠그면 쓰는 쪽도 내려가 닫히므로 새로 본다
    assert.equal((await setPageLock(owner.ctx, pageId, true)).ok, true)
    await waitFor('잠그면 쓰는 쪽 연결도 내려간다', () => writer.closed.length > 0)
    const [watcher, locked] = [join(t, server.url, name, cookieOf(owner)), join(t, embedUrl, name, cookieOf(editor))]
    await ready(watcher, locked)
    assert.equal(locked.provider.authorizedScope, 'readonly', '잠긴 A 의 사본은 읽기 전용')
    await refused(watcher, locked, pageId, ids[0], 610003)
  })

  test('★ 다시 판정 — 강등은 forbidden(읽기 전용으로 다시 연다) · 잠그면 forbidden · 승격은 upgraded · 볼 수 없게 되면 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, name } = await pageFixture(['원문'])
    const other = await joinAs(workspaceId, await createUser('다른 사람'), 'member')
    await restrict(owner, pageId, [[member, 'edit'], [other, 'view']])
    const server = await startServer(t)
    const embedUrl = `${server.url}?embed=1`

    // 강등 — 고치기 → 보기
    const demoted = join(t, embedUrl, name, cookieOf(member))
    await ready(demoted)
    assert.equal(demoted.provider.authorizedScope, 'read-write')
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, 'view')).ok, true)
    await waitFor('강등된 사본의 연결이 닫힌다', () => demoted.closed.length > 0)
    assert.deepEqual(demoted.closed, ['forbidden'])

    // 승격 — 보기 → 고치기(곧바로 다시 붙으면 쓸 수 있게 받는다)
    const promoted = join(t, embedUrl, name, cookieOf(member))
    await ready(promoted)
    assert.equal(promoted.provider.authorizedScope, 'readonly')
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, 'edit')).ok, true)
    await waitFor('올라간 사본의 연결이 닫힌다', () => promoted.closed.length > 0)
    assert.deepEqual(promoted.closed, ['upgraded'])

    // 잠금 — 고칠 수 있던 사본의 연결이 내려간다
    const beforeLock = join(t, embedUrl, name, cookieOf(member))
    await ready(beforeLock)
    assert.equal(beforeLock.provider.authorizedScope, 'read-write')
    assert.equal((await setPageLock(owner.ctx, pageId, true)).ok, true)
    await waitFor('잠그면 사본의 연결이 닫힌다', () => beforeLock.closed.length > 0)
    // 닫는 길이 둘이다 — 잠금 신호의 다시 판정(`forbidden`)과, 신호가 닿기 전에 온 첫 동기화의 쓰기 거부(`locked` · 정본 [보강] 잠금 ②).
    // 붙자마자 클라이언트가 보내는 SyncStep2 가 신호와 경주하므로 어느 쪽이 먼저 닫을지 정해지지 않는다. 화면은 둘 다 읽기 전용으로 다시 연다(`rejectionAction`).
    assert.equal(beforeLock.closed.length, 1)
    assert.ok(['forbidden', 'locked'].includes(beforeLock.closed[0]), `잠금으로 닫힌 이유: ${beforeLock.closed[0]}`)

    // 볼 수 없게 되면 — "볼 수 없음" 이 먼저다(읽기 전용 사본의 연결도 닫는다)
    const reader = join(t, embedUrl, name, cookieOf(other))
    await ready(reader)
    assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'user', id: other.userId })).ok, true)
    await waitFor('볼 수 없게 된 사본의 연결이 닫힌다', () => reader.closed.length > 0)
    assert.deepEqual(reader.closed, ['not_found'])
  })

  test('★ 잠금 풀기(PU-1) — 읽기 전용이던 연결(사본 포함)이 upgraded 로 올라간다 · 볼 수만 있는 사람은 그대로 · 고칠 수 있는 연결은 건드리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, name } = await pageFixture(['원문'])
    const viewer = await joinAs(workspaceId, await createUser('보기만'), 'member')
    const third = await joinAs(workspaceId, await createUser('셋째'), 'member')
    await restrict(owner, pageId, [[member, 'edit'], [viewer, 'view']])
    const server = await startServer(t)
    const embedUrl = `${server.url}?embed=1`

    // 잠근 채로 붙는다 — 고칠 수 있는 사람도 읽기 전용으로 받는다
    assert.equal((await setPageLock(owner.ctx, pageId, true)).ok, true)
    const [plain, copy, watching] = [join(t, server.url, name, cookieOf(member)), join(t, embedUrl, name, cookieOf(member)), join(t, server.url, name, cookieOf(viewer))]
    await ready(plain, copy, watching)
    for (const connection of [plain, copy, watching]) assert.equal(connection.provider.authorizedScope, 'readonly')

    // 풀면 고칠 수 있는 사람의 연결만 올라간다 — 닫는 이유는 `upgraded`(거부가 아니라 다시 붙으라는 뜻)
    assert.equal((await setPageLock(owner.ctx, pageId, false)).ok, true)
    await waitFor('풀면 읽기 전용이던 연결이 올라간다', () => plain.closed.length > 0 && copy.closed.length > 0)
    assert.deepEqual([plain.closed, copy.closed], [['upgraded'], ['upgraded']])
    await new Promise((resolve) => setTimeout(resolve, 300)) // 같은 판정 줄 안이다 — 볼 수만 있는 연결이 닫혔다면 이미 닫혔다
    assert.deepEqual(watching.closed, [], '볼 수만 있는 사람의 연결은 풀어도 그대로다')

    // 다시 붙으면 고칠 수 있는 연결로 받는다(받을 때의 판정이 문이다) · 사본도 같다
    const [again, againCopy] = [join(t, server.url, name, cookieOf(member)), join(t, embedUrl, name, cookieOf(member))]
    await ready(again, againCopy)
    assert.deepEqual([again.provider.authorizedScope, againCopy.provider.authorizedScope], ['read-write', 'read-write'])

    // 고칠 수 있는 연결은 다른 판정이 와도 건드리지 않는다
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: third.userId }, 'view')).ok, true)
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.deepEqual([again.closed, againCopy.closed, watching.closed], [[], [], []])
  })
})

// ── ③ 편집 ───────────────────────────────────────────────────────────

describe('③ 편집', () => {
  test('★ 로그에 쌓이고(editor · 보낸 사람) 행에 투영되고 다른 참여자에게 간다 — 서버를 다시 띄워도 로그에서 같은 본문을 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문', '둘째'])
    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)

    edit(a.doc, insertAtStart(ids[0], '앞 '))
    await waitFor('다른 참여자가 받는다', () => textsOf(bodyOf(b.doc, pageId))[0] === '앞 원문')

    const last = (await logOf(pageId)).at(-1)
    assert.deepEqual([last?.origin, last?.actor_id], ['editor', owner.userId])
    await server.projector.flush()
    const rows = await loadPageBody(owner.ctx, pageId as never)
    assert.deepEqual(rows === null ? null : textsOf(rows.doc), ['앞 원문', '둘째'], '행에 투영되지 않았다')
    await assertBodyMatchesYDoc(owner.ctx, pageId)

    a.provider.destroy()
    b.provider.destroy()
    await server.stop()
    const again = await startServer(t)
    const c = join(t, again.url, name, cookieOf(member))
    await ready(c)
    assert.deepEqual(textsOf(bodyOf(c.doc, pageId)), ['앞 원문', '둘째'])
  })
})

// ── ④ 쓰기마다 다시 묻는다 ───────────────────────────────────────────

describe('④ 쓰기마다 다시 묻는다', () => {
  test('★ 연결 뒤에 권한이 보기로 내려간 사람 · 세션이 끊긴 사람의 update 는 쌓이지도 퍼지지도 않고 그 연결이 닫힌다 — 권한 신호가 오기 전이어도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const leaver = await joinAs(workspaceId, await createUser('나갈 사람'), 'member')
    const feed = holdableFeed()
    const server = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    const [writer, watcher, demoted, loggedOut] = [
      join(t, server.url, name, cookieOf(owner)),
      join(t, server.url, name, cookieOf(owner)),
      join(t, server.url, name, cookieOf(member)),
      join(t, server.url, name, cookieOf(leaver)),
    ]
    await ready(writer, watcher, demoted, loggedOut)
    assert.equal(demoted.provider.authorizedScope, 'read-write', '전제: 쓰기로 받은 연결이다')

    // 권한 신호가 먼저 닫지 못하게 붙잡는다 — 쓰기에서 다시 묻는 것만으로 닫히는지 본다.
    feed.hold()
    await restrict(owner, pageId, [[member, 'view'], [leaver, 'edit']])
    await query(`UPDATE user_session SET revoked_at = now() WHERE token_hash = $1`, [hashSessionToken(leaver.token)])
    const before = await logOf(pageId)

    edit(demoted.doc, insertAtStart(ids[0], '내려간 '))
    edit(loggedOut.doc, insertAtStart(ids[0], '끊긴 '))
    await waitFor('두 연결이 닫힌다', () => demoted.closed.length > 0 && loggedOut.closed.length > 0)
    assert.deepEqual([demoted.closed, loggedOut.closed], [['forbidden'], ['unauthenticated']])

    feed.release()
    edit(writer.doc, insertAtStart(ids[0], '!'))
    await waitFor('뒤에 보낸 편집이 닿는다', () => textsOf(bodyOf(watcher.doc, pageId))[0].startsWith('!'))
    assert.deepEqual(textsOf(bodyOf(watcher.doc, pageId)), ['!원문'], '거부된 편집이 퍼졌다')
    const log = await logOf(pageId)
    assert.equal(log.length, before.length + 1)
    assert.ok(log.every((row) => row.actor_id !== member.userId && row.actor_id !== leaver.userId), '거부된 편집이 쌓였다')
  })
})

// ── ⑤ 수선 ────────────────────────────────────────────────────────────

describe('⑤ 수선은 모두에게 간다', () => {
  test('★ 오프라인 편집이 합쳐져 생긴 구조 위반을 로그가 한 번 고치고, 두 참여자 모두 고친 문서를 갖는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문', '옆'])
    const [x] = ids
    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner), 41), join(t, server.url, name, cookieOf(member), 42)]
    await ready(a, b)

    const socketOfB = b.provider.configuration.websocketProvider
    socketOfB.disconnect()
    await waitFor('b 가 끊긴다', () => !b.provider.isSynced)
    const before = await logOf(pageId)
    edit(a.doc, setType(x, 'heading_2'))
    await waitFor('a 의 편집이 쌓인다', async () => (await logOf(pageId)).length === before.length + 1)
    edit(b.doc, setType(x, 'to_do', { checked: false }))

    const merged = new Y.Doc()
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(a.doc))
    Y.applyUpdate(merged, Y.encodeStateAsUpdate(b.doc))
    assert.ok(readBodyYDoc(merged, pageId).fixes.includes('type_conflict_resolved'), '전제: 두 편집을 합치면 구조 위반이다')

    socketOfB.connect()
    const has = (ydoc: Y.Doc, clientId: number) => Y.decodeStateVector(Y.encodeStateVector(ydoc)).has(clientId)
    await waitFor('서로의 편집을 받는다', () => has(a.doc, 42) && has(b.doc, 41))
    await waitFor('수선까지 받는다', () => readBodyYDoc(a.doc, pageId).fixes.length === 0 && readBodyYDoc(b.doc, pageId).fixes.length === 0)

    const stored = await storedBody(owner, pageId)
    assert.deepEqual(stored.fixes, [])
    assert.deepEqual(readBodyYDoc(a.doc, pageId), stored)
    assert.deepEqual(readBodyYDoc(b.doc, pageId), stored)
    assert.equal((await logOf(pageId)).length, before.length + 2, '수선이 따로 seq 를 받았다')
    await server.projector.flush()
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

// ── ⑥ 명령과 섞여도 ──────────────────────────────────────────────────

describe('⑥ 명령이 쓴 것과 섞여도', () => {
  test('★ 수렴한다 — 메모리 문서가 모르던 로그(하위 페이지 생성이 넣은 참조)를 다음 편집이 가져와 모두에게 준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)

    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('하위') })
    edit(a.doc, insertAtStart(ids[0], '앞 '))
    await waitFor(
      '두 참여자가 편집과 참조를 받는다',
      () => hasBlock(a.doc, pageId, child.id) && hasBlock(b.doc, pageId, child.id) && textsOf(bodyOf(b.doc, pageId))[0] === '앞 원문',
    )

    const stored = await storedBody(owner, pageId)
    assert.deepEqual(readBodyYDoc(a.doc, pageId), stored)
    assert.deepEqual(readBodyYDoc(b.doc, pageId), stored)
    await server.projector.flush()
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

// ── ⑦ 하위 페이지 참조를 지운 편집 ──────────────────────────────────

describe('⑦ 하위 페이지 참조를 지운 편집', () => {
  test('★ 그 페이지를 휴지통으로 보내고 모두에게 퍼진다 — 버릴 권한이 없는 사람의 편집은 쌓지도 퍼뜨리지도 않고 그 연결을 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, name } = await pageFixture(['원문'])
    const open = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('열린 하위') })
    const guarded = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('지킨 하위') })
    // 멤버는 볼 수만 있게 — 부모에게서 받던 것을 복사해 끊고 모두에게서 회수한다.
    assert.equal((await stopInheriting(owner.ctx, guarded.id)).ok, true)
    await restrict(owner, guarded.id, [[member, 'view']])

    const server = await startServer(t)
    const [intruder, remover, watcher] = [
      join(t, server.url, name, cookieOf(member)),
      join(t, server.url, name, cookieOf(owner)),
      join(t, server.url, name, cookieOf(owner)),
    ]
    await ready(intruder, remover, watcher)
    assert.ok(hasBlock(intruder.doc, pageId, guarded.id) && hasBlock(watcher.doc, pageId, open.id), '전제: 참조가 본문에 있다')
    const before = await logOf(pageId)

    edit(intruder.doc, removeBlock(guarded.id))
    await waitFor('버릴 권한이 없는 쪽 연결이 닫힌다', () => intruder.closed.length > 0)
    assert.deepEqual(intruder.closed, ['page_ref_forbidden'])

    edit(remover.doc, removeBlock(open.id))
    await waitFor('뒤에 보낸 편집이 닿는다', () => !hasBlock(watcher.doc, pageId, open.id))
    assert.ok(hasBlock(watcher.doc, pageId, guarded.id), '버릴 권한이 없는 편집이 퍼졌다')

    assert.deepEqual([await lifecycleOf(open.id), await lifecycleOf(guarded.id)], ['trashed', 'live'])
    const log = await logOf(pageId)
    assert.equal(log.length, before.length + 1)
    assert.deepEqual([log.at(-1)?.actor_id], [owner.userId])
    await server.projector.flush()
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

// ── ⑧ 명령이 쓴 것 ───────────────────────────────────────────────────

describe('⑧ 명령이 쓴 것', () => {
  test('★ 누가 편집하기를 기다리지 않고 곧바로 모두에게 간다 — 하위 페이지 생성 · 휴지통', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, name } = await pageFixture(['원문'])
    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)

    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('하위') })
    await waitFor('두 참여자가 참조를 받는다', () => hasBlock(a.doc, pageId, child.id) && hasBlock(b.doc, pageId, child.id))

    await trashPage(owner.ctx, child.id as never)
    await waitFor('휴지통으로 보낸 참조가 빠진다', () => !hasBlock(a.doc, pageId, child.id) && !hasBlock(b.doc, pageId, child.id))

    const stored = await storedBody(owner, pageId)
    assert.deepEqual(readBodyYDoc(a.doc, pageId), stored)
    assert.deepEqual(readBodyYDoc(b.doc, pageId), stored)
  })
})

// ── ⑨ 권한이 줄면 ────────────────────────────────────────────────────

describe('⑨ 권한이 줄면', () => {
  test('★ 아무도 쓰지 않아도 서버가 먼저 닫는다 — 강등 forbidden · 회수 · 멤버 제외 · 그룹에서 빼기 · teamspace 에서 빼기 · 휴지통 not_found · 세션 폐기 unauthenticated, 그대로인 연결은 계속 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member: demoted, pageId, ids, name } = await pageFixture(['원문'])
    const revoked = await joinAs(workspaceId, await createUser('회수될 사람'), 'member')
    const loggedOut = await joinAs(workspaceId, await createUser('로그아웃할 사람'), 'member')
    const removed = await joinAs(workspaceId, await createUser('내보낼 사람'), 'member')
    const ungrouped = await joinAs(workspaceId, await createUser('그룹에서 뺄 사람'), 'member')
    const unteamed = await joinAs(workspaceId, await createUser('teamspace 에서 뺄 사람'), 'member')
    const left = await joinAs(workspaceId, await createUser('스스로 나갈 손님'), 'guest')
    await restrict(owner, pageId, [[demoted, 'edit'], [revoked, 'view'], [loggedOut, 'edit'], [removed, 'edit'], [left, 'edit']])
    // 그룹으로만 받은 사람(7a) — 그룹 멤버십은 판정이 읽는 새 표다. 0027 이 그 표에도 신호를 건다.
    const group = await createGroup(owner.ctx, '편집자들')
    assert.ok(group.ok)
    assert.equal((await addGroupMember(owner.ctx, group.value.id, ungrouped.userId)).ok, true)
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'group', id: group.value.id }, 'edit')).ok, true)
    const doomed = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('버릴 페이지') })
    // teamspace 멤버로만 받는 사람(7c-1) — teamspace 의 페이지는 teamspace 노드의 부여를 물려받는다. 0028 이 멤버십에 신호를 건다.
    const team = await createTeamspace(owner.ctx, { name: '협업 팀' })
    assert.ok(team.ok)
    assert.equal((await addTeamspaceMember(owner.ctx, team.value.id, { type: 'user', id: unteamed.userId })).ok, true)
    const teamPage = await createPage(owner.ctx, { teamspaceId: team.value.id, title: titleFromPlainText('팀 페이지') })

    const server = await startServer(t)
    const [writer, watcher] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(owner))]
    const victims = {
      demoted: join(t, server.url, name, cookieOf(demoted)),
      revoked: join(t, server.url, name, cookieOf(revoked)),
      left: join(t, server.url, name, cookieOf(left)),
      loggedOut: join(t, server.url, name, cookieOf(loggedOut)),
      removed: join(t, server.url, name, cookieOf(removed)),
      ungrouped: join(t, server.url, name, cookieOf(ungrouped)),
      unteamed: join(t, server.url, collabDocumentName(workspaceId, teamPage.id), cookieOf(unteamed)),
      trashed: join(t, server.url, collabDocumentName(workspaceId, doomed.id), cookieOf(owner)),
    }
    await ready(writer, watcher, ...Object.values(victims))
    assert.deepEqual(
      [victims.demoted.provider.authorizedScope, victims.revoked.provider.authorizedScope],
      ['read-write', 'readonly'],
      '전제: 강등될 연결은 쓰기, 회수될 연결은 읽기 전용으로 받았다',
    )

    // 쓰기 하나마다 그 연결이 닫히기를 기다린다. 다시 판정은 워크스페이스 단위라 한꺼번에 쓰면 뒤의 쓰기가 보낸 신호가 앞의
    // 연결까지 닫는다 — 그러면 어느 쓰기가 신호를 보내지 않아도 통과한다(트리거를 끄는 반사실에서 통과해서 알았다).
    const steps: readonly [keyof typeof victims, () => Promise<unknown>, string][] = [
      ['demoted', () => grantAccess(owner.ctx, pageId, { type: 'user', id: demoted.userId }, 'view'), 'forbidden'],
      ['revoked', () => revokeAccess(owner.ctx, pageId, { type: 'user', id: revoked.userId }), 'not_found'],
      // 스스로 내려놓은 부여(GL-1)도 같은 신호다
      ['left', () => leavePage(left.ctx, pageId), 'not_found'],
      ['loggedOut', () => revokeTokens([loggedOut.token], 'user_logout'), 'unauthenticated'],
      [
        'removed',
        () => query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, removed.userId]),
        'not_found',
      ],
      ['ungrouped', () => removeGroupMember(owner.ctx, group.value.id, ungrouped.userId), 'not_found'],
      ['unteamed', () => removeTeamspaceMember(owner.ctx, team.value.id, { type: 'user', id: unteamed.userId }), 'not_found'],
      ['trashed', () => trashPage(owner.ctx, doomed.id as never), 'not_found'],
    ]
    for (const [who, write, reason] of steps) {
      const still = Object.entries(victims).filter(([other, p]) => other !== who && p.closed.length === 0).map(([other]) => other)
      await write()
      await waitUntil(() => victims[who].closed.length > 0)
      assert.deepEqual(victims[who].closed, [reason], `${who} — 그 쓰기의 신호로 닫혀야 한다`)
      assert.deepEqual(
        still.filter((other) => victims[other as keyof typeof victims].closed.length > 0),
        [],
        `${who} 의 쓰기가 다른 연결을 닫았다`,
      )
    }

    edit(writer.doc, insertAtStart(ids[0], '!'))
    await waitFor('권한이 그대로인 연결은 계속 받는다', () => textsOf(bodyOf(watcher.doc, pageId))[0] === '!원문')
    assert.deepEqual([writer.closed, watcher.closed], [[], []])
  })
})

// ── ⑩ 신호의 순서 ────────────────────────────────────────────────────

describe('⑩ 권한 신호와 본문 신호의 순서', () => {
  test('★ 회수가 커밋된 뒤에 커밋된 명령 · 편집은 회수된 연결에 가지 않는다 — 신호가 늦게 와도. 그 앞의 명령은 간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const feed = holdableFeed()
    const server = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    const [writer, watcher, victim] = [
      join(t, server.url, name, cookieOf(owner)),
      join(t, server.url, name, cookieOf(owner)),
      join(t, server.url, name, cookieOf(member)),
    ]
    await ready(writer, watcher, victim)

    feed.hold()
    const beforeRevoke = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('회수 전') })
    const beforeSeq = (await logOf(pageId)).at(-1)?.seq ?? ''
    await restrict(owner, pageId, [])
    const afterRevoke = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('회수 뒤') })
    const logged = (await logOf(pageId)).length
    edit(writer.doc, insertAtStart(ids[0], '회수 뒤 '))
    await waitFor('편집이 쌓인다', async () => (await logOf(pageId)).length === logged + 1)
    assert.ok(
      !hasBlock(watcher.doc, pageId, beforeRevoke.id) && textsOf(bodyOf(victim.doc, pageId))[0] === '원문',
      '전제: 신호를 붙잡은 동안에는 아무것도 퍼지지 않는다',
    )

    // 회수 전 명령의 신호까지만 놓는다. 그 신호로 꼬리를 끝까지 읽으면 이미 커밋된 회수 뒤의 것까지 함께 간다.
    await waitFor('회수 전 명령의 신호를 붙잡았다', () => feed.held().some(docSignal(pageId, beforeSeq)))
    feed.release(docSignal(pageId, beforeSeq))
    await waitFor('회수 전 명령은 모두에게 간다', () => hasBlock(victim.doc, pageId, beforeRevoke.id) && hasBlock(watcher.doc, pageId, beforeRevoke.id))
    assert.ok(!hasBlock(victim.doc, pageId, afterRevoke.id), '신호가 알린 seq 를 넘어 읽었다 — 회수 뒤의 명령이 함께 갔다')

    feed.release()
    await waitFor('회수된 연결이 닫힌다', () => victim.closed.length > 0)
    await waitFor(
      '남은 연결은 회수 뒤의 것도 받는다',
      () => hasBlock(watcher.doc, pageId, afterRevoke.id) && textsOf(bodyOf(watcher.doc, pageId))[0] === '회수 뒤 원문',
    )
    assert.deepEqual(victim.closed, ['not_found'])
    assert.ok(!hasBlock(victim.doc, pageId, afterRevoke.id), '회수 뒤에 커밋된 명령이 회수된 연결에 갔다')
    assert.equal(textsOf(bodyOf(victim.doc, pageId))[0], '원문', '회수 뒤에 커밋된 편집이 회수된 연결에 갔다')
  })
})

// ── ⑪ 권한 검사와 연결 등록 사이 ─────────────────────────────────────

describe('⑪ 권한 검사와 연결 등록 사이', () => {
  test('★ 문서를 불러오는 사이에 권한이 회수돼도 첫 동기화에 본문을 답하기 전에 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, name } = await pageFixture(['원문'])
    const secret = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('비밀') })
    assert.equal((await savePageBody(owner.ctx, secret.id as never, { blocks: [para('비밀 본문')] })).ok, true)
    // 옮기기 전 페이지를 흉내 낸다 — 본문 행은 두고 로그 · 스냅샷만 지운다(doc-store 검사와 같은 방법). 처음 불러오는 쪽이 행에서
    // 본문을 옮기며 스냅샷 행을 넣는다. ⚠ 본문이 비어 있으면 받은 것을 가려낼 수 없다 — 처음 쓴 이 검사는 빈 페이지로 만들어서
    // "첫 동기화 전 판정"을 빼는 반사실에서 통과했다(늦게 붙은 쪽이 곧이어 보내는 SyncStep2 가 쓰기 경로에서 같은 이유로 닫혔다).
    await query(`DELETE FROM doc_update WHERE page_id = $1`, [secret.id])
    await query(`DELETE FROM doc_snapshot WHERE page_id = $1`, [secret.id])
    const server = await startServer(t)
    const canary = join(t, server.url, name, cookieOf(member))
    await ready(canary)

    // 같은 페이지의 스냅샷 행을 커밋하지 않고 넣어 둔다 — 불러오는 쪽은 권한 검사(`loadDocState` 의 첫 단계)를 지나 옮기기
    // INSERT 에서 이 트랜잭션을 기다린다. 이 페이지만 기다리므로 다른 검사 파일과 섞이지 않는다.
    const locker = await getPool().connect()
    let late: Participant | null = null
    try {
      await locker.query('BEGIN')
      await locker.query(
        `INSERT INTO doc_snapshot (page_id, state, state_vector, merged_seq, updated_at) VALUES ($1, '\\x00', '\\x00', 1, now())`,
        [secret.id],
      )
      const lockerPid = (await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      late = join(t, server.url, collabDocumentName(workspaceId, secret.id), cookieOf(member))
      await waitFor('권한 검사를 지나 불러오기에서 기다린다', async () => {
        const rows = await query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_locks w
             JOIN pg_locks h ON h.locktype = 'transactionid' AND h.transactionid = w.transactionid AND h.granted AND h.pid = $1
            WHERE w.locktype = 'transactionid' AND NOT w.granted`,
          [lockerPid],
        )
        return rows[0].n > 0
      })
      assert.equal(late.provider.isAuthenticated, true, '전제: 연결을 받았다')

      await restrict(owner, pageId, []) // 비밀 페이지는 상속으로 함께 잃는다
      await waitFor('이미 붙은 연결이 닫힌다 — 권한 신호를 받아 다시 판정했다', () => canary.closed.length > 0)
    } finally {
      await locker.query('ROLLBACK')
      locker.release()
    }

    const lateOne = late as Participant | null
    assert.ok(lateOne !== null)
    await waitUntil(() => lateOne.closed.length > 0 || lateOne.provider.isSynced)
    assert.deepEqual([canary.closed, lateOne.closed], [['not_found'], ['not_found']])
    assert.deepEqual(bodyOf(lateOne.doc, secret.id).blocks, [], '회수된 연결이 본문을 받았다')
  })
})

// ── ⑫ 신호를 듣는 연결이 끊겨도 ──────────────────────────────────────

describe('⑫ 신호를 듣는 연결이 끊겨도', () => {
  test('★ 다시 붙으면 끊긴 사이 명령이 쓴 것을 가져오고, 끊긴 사이 회수된 연결은 그것을 받기 전에 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, name } = await pageFixture(['원문'])
    const opened: ChangeFeed[] = []
    const server = await startServer(t, {
      openFeed: async (handlers) => {
        const feed = await openChangeFeed(handlers, { retryDelayMs: 1500 })
        opened.push(feed)
        return feed
      },
    })
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)
    const [feed] = opened

    const pid = feed.backendPid()
    assert.ok(pid !== null)
    await query(`SELECT pg_terminate_backend($1)`, [pid])
    await waitFor('듣는 연결이 끊긴 것을 안다', () => feed.backendPid() === null)

    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('끊긴 사이') })
    await restrict(owner, pageId, [])
    assert.equal(feed.backendPid(), null, '전제: 끊긴 사이에 커밋했다')

    await waitUntil(() => hasBlock(a.doc, pageId, child.id) && b.closed.length > 0)
    assert.ok(hasBlock(a.doc, pageId, child.id), '끊긴 사이 명령이 쓴 것을 가져오지 않았다')
    assert.deepEqual(b.closed, ['not_found'])
    assert.ok(!hasBlock(b.doc, pageId, child.id), '끊긴 사이 회수된 연결이 그 뒤의 것을 받았다')
  })
})

// ── ⑬ 깊이 상한을 넘는 자리로 옮긴 하위 페이지 참조 ────────────────────

describe('⑬ 깊이 상한을 넘는 자리로 옮긴 하위 페이지 참조', () => {
  test('★ 연결을 닫지 않고, 들어갈 수 있는 깊이까지 올린 문서를 옮긴 사람 · 다른 참여자가 함께 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('하위') })
    // 토글 99 개 — 가장 안쪽 토글의 자식은 깊이 100 이라 하위 페이지 경로가 상한에 닿는다.
    const toggles = Array.from({ length: 99 }, () => randomUUID())
    const nest = (inner: EditorBlock[]): EditorBlock => {
      let node: EditorBlock = { id: toggles[98], type: 'toggle', title: [textRun('t99')], children: inner }
      for (let i = 97; i >= 0; i -= 1) node = { id: toggles[i], type: 'toggle', title: [textRun(`t${i + 1}`)], children: [node] }
      return node
    }
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }
    const saved = await savePageBody(owner.ctx, pageId as never, { blocks: [para('원문', ids[0]), nest([]), ref] })
    assert.equal(saved.ok, true, JSON.stringify(saved))

    const server = await startServer(t)
    const [mover, watcher] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(mover, watcher)
    const before = await logOf(pageId)

    const next = docToPm({ blocks: [para('원문', ids[0]), nest([ref])] })
    edit(mover.doc, (tr) => {
      tr.replaceWith(0, tr.doc.content.size, next.content)
    })
    edit(mover.doc, insertAtStart(ids[0], '뒤에 보낸 '))
    await waitFor('뒤에 보낸 편집이 닿는다', () => textsOf(bodyOf(watcher.doc, pageId))[0] === '뒤에 보낸 원문')
    assert.deepEqual(mover.closed, [], '깊이 초과로 옮긴 사람의 연결을 닫았다')

    const childrenOf = (doc: EditorDoc, blockId: string): string[] | null => {
      const walk = (blocks: readonly EditorBlock[]): string[] | null => {
        for (const b of blocks) {
          if (b.id === blockId) return (b.children ?? []).map((c) => c.id)
          const found = walk(b.children ?? [])
          if (found !== null) return found
        }
        return null
      }
      return walk(doc.blocks)
    }
    await waitFor('옮긴 사람도 올린 것을 받는다', () => readBodyYDoc(mover.doc, pageId).fixes.length === 0 && childrenOf(bodyOf(mover.doc, pageId), toggles[97])?.length === 2)
    const stored = await storedBody(owner, pageId)
    assert.deepEqual(childrenOf(stored.doc, toggles[97]), [toggles[98], child.id], '가장 안쪽 토글 바로 뒤로 올리지 않았다')
    assert.deepEqual(readBodyYDoc(mover.doc, pageId), stored)
    assert.deepEqual(readBodyYDoc(watcher.doc, pageId), stored)
    assert.equal((await logOf(pageId)).length, before.length + 2, '올린 것이 따로 seq 를 받았다')
    await server.projector.flush()
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

// ── ⑭ 같은 하위 페이지 참조를 둘이 동시에 옮긴다 ──────────────────────

describe('⑭ 같은 하위 페이지 참조를 둘이 동시에 다른 곳으로 옮긴다', () => {
  test('★ 유령 페이지를 만들지 않고, 참조 하나만 남긴 문서를 두 참여자가 함께 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('하위') })
    const [first, second] = [randomUUID(), randomUUID()]
    const toggle = (id: string, children: EditorBlock[] = []): EditorBlock => ({ id, type: 'toggle', title: [textRun('토글')], children })
    const ref: EditorBlock = { id: child.id, type: 'page', title: [] }
    const saved = await savePageBody(owner.ctx, pageId as never, { blocks: [para('원문', ids[0]), toggle(first), toggle(second), ref] })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const rewrite = (doc: Y.Doc, blocks: EditorBlock[]): void => {
      const next = docToPm({ blocks })
      edit(doc, (tr) => {
        tr.replaceWith(0, tr.doc.content.size, next.content)
      })
    }

    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner), 61), join(t, server.url, name, cookieOf(member), 62)]
    await ready(a, b)
    const socketOfB = b.provider.configuration.websocketProvider
    socketOfB.disconnect()
    await waitFor('b 가 끊긴다', () => !b.provider.isSynced)
    const before = await logOf(pageId)
    rewrite(a.doc, [para('원문', ids[0]), toggle(first, [ref]), toggle(second)])
    await waitFor('a 의 이동이 쌓인다', async () => (await logOf(pageId)).length === before.length + 1)
    rewrite(b.doc, [para('원문', ids[0]), toggle(first), toggle(second, [ref])])

    socketOfB.connect()
    const has = (ydoc: Y.Doc, clientId: number) => Y.decodeStateVector(Y.encodeStateVector(ydoc)).has(clientId)
    const refCount = (ydoc: Y.Doc) => JSON.stringify(bodyOf(ydoc, pageId)).split('"type":"page"').length - 1
    await waitFor('서로의 이동을 받는다', () => has(a.doc, 62) && has(b.doc, 61))
    await waitFor('뺀 수선까지 받는다', () => refCount(a.doc) === 1 && refCount(b.doc) === 1)

    const pages = await query<{ id: string }>(`SELECT id FROM block WHERE type = 'page' AND ancestor_path @> ARRAY[$1::uuid]`, [pageId])
    assert.deepEqual(pages.map((r) => r.id), [child.id], '같은 참조가 둘이 되어 유령 페이지가 생겼다')
    assert.deepEqual(a.closed.concat(b.closed), [], '동시에 옮긴 참여자의 연결을 닫았다')
    const stored = await storedBody(owner, pageId)
    assert.deepEqual(readBodyYDoc(a.doc, pageId), stored)
    assert.deepEqual(readBodyYDoc(b.doc, pageId), stored)
    await server.projector.flush()
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

// ── ⑮ 행 투영은 창에서 한 번 ─────────────────────────────────────────

describe('⑮ 행 투영은 창에서 한 번이다', () => {
  const versionOf = async (pageId: string) => (await query<{ version: string }>(`SELECT version FROM block WHERE id = $1`, [pageId]))[0].version
  const caughtUp = async (pageId: string) =>
    (
      await query<{ ok: boolean }>(
        `SELECT s.projected_seq = (SELECT max(u.seq) FROM doc_update u WHERE u.page_id = s.page_id) AS ok FROM doc_snapshot s WHERE s.page_id = $1`,
        [pageId],
      )
    )[0].ok
  const rowTexts = async (actor: Actor, pageId: string) => {
    const rows = await loadPageBody(actor.ctx, pageId as never)
    return rows === null ? null : textsOf(rows.doc)
  }

  test('★ 편집은 곧바로 퍼지고 행 · version 은 창이 열린 동안 그대로다 — 서버를 내리면 열린 창을 곧바로 한 번에 투영한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const server = await startServer(t) // 창이 길다 — 저절로 닫히지 않는다
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)
    const [versionBefore, logBefore] = [await versionOf(pageId), (await logOf(pageId)).length]

    for (const text of ['가', '나', '다']) edit(a.doc, insertAtStart(ids[0], text))
    await waitFor('다른 참여자가 곧바로 받는다', () => textsOf(bodyOf(b.doc, pageId))[0] === '다나가원문')
    await waitFor('셋 다 쌓인다', async () => (await logOf(pageId)).length === logBefore + 3)
    assert.deepEqual(await rowTexts(owner, pageId), ['원문'], '창이 열린 동안 행에 투영됐다')
    assert.equal(await versionOf(pageId), versionBefore)
    assert.equal(await caughtUp(pageId), false)

    a.provider.destroy()
    b.provider.destroy()
    await server.stop()
    assert.deepEqual(await rowTexts(owner, pageId), ['다나가원문'], '내릴 때 열린 창을 투영하지 않았다')
    assert.equal(await versionOf(pageId), String(BigInt(versionBefore) + BigInt(1)), '창 안의 편집 셋에 version 이 한 번 오르지 않았다')
    assert.equal(await caughtUp(pageId), true)
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })

  test('창이 지나면 기다리지 않아도 스스로 투영한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, ids, name } = await pageFixture(['원문'])
    const projector = createProjectionScheduler({ project: (id, ctx) => projectPendingBody(ctx, id), delayMs: 100 })
    const server = await startServer(t, { projector })
    const a = join(t, server.url, name, cookieOf(owner))
    await ready(a)

    edit(a.doc, insertAtStart(ids[0], '앞 '))
    await waitFor('창이 지나 투영한다', async () => (await rowTexts(owner, pageId))?.[0] === '앞 원문')
    assert.equal(await caughtUp(pageId), true)
    await assertBodyMatchesYDoc(owner.ctx, pageId)
  })
})

describe('⑯ 편집 확인 요청 (6c)', () => {
  test('★ 앞선 update 가 쌓인 뒤에 확인한다고 답하고, 읽기 전용 연결에는 확인하지 않는다고 답한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    await restrict(owner, pageId, [[member, 'view']])
    const feed = holdableFeed()
    const server = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    t.after(() => feed.releaseIfHeld())
    const [writer, reader] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(writer, reader)
    const replies = (p: Participant): ConfirmationReply[] => {
      const got: ConfirmationReply[] = []
      p.provider.on('stateless', ({ payload }: { payload: string }) => {
        const reply = parseConfirmationReply(payload)
        if (reply !== null) got.push(reply)
      })
      return got
    }
    const [toWriter, toReader] = [replies(writer), replies(reader)]

    feed.hold()
    const before = (await logOf(pageId)).length
    edit(writer.doc, insertAtStart(ids[0], '앞 '))
    writer.provider.sendStateless(confirmationRequest('w1'))
    await waitFor('쌓였다(확인은 신호를 기다린다)', async () => (await logOf(pageId)).length === before + 1)
    reader.provider.sendStateless(confirmationRequest('r1'))
    await waitFor('읽기 전용 연결이 답을 받았다', () => toReader.length === 1)
    assert.deepEqual(toReader, [{ token: 'r1', confirmed: false }])
    assert.deepEqual(toWriter, [], '앞선 update 가 확인되기 전에 확인한다고 답했다')

    feed.release()
    await waitFor('고칠 수 있는 연결이 답을 받았다', () => toWriter.length === 1)
    assert.deepEqual(toWriter, [{ token: 'w1', confirmed: true }])
  })
})

// ── ⑭ 첫 판정 전의 연결에는 방송하지 않는다 ──────────────────────────────

/** 멤버의 첫 판정만 붙잡는 서버 — 등록됐지만 아직 판정 전인 창을 만든다(⑭ · ⑮). */
async function holdingServer(t: TestContext, memberId: string) {
  let release = (): void => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const waiting: string[] = []
  const server = await startServer(t, {
    beforeFirstSyncVerdict: async (context) => {
      if (context.session.userId !== memberId) return
      waiting.push(context.pageId)
      await held
    },
  })
  t.after(() => release())
  return { server, waiting, release: () => release() }
}

describe('⑭ 첫 판정 전의 연결에는 방송하지 않는다 (10n-55)', () => {
  test('★ 판정을 기다리는 사이의 편집 방송을 받지 않는다 — 그사이 회수되면 본문을 한 번도 받지 못하고 닫힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const { server, waiting, release } = await holdingServer(t, member.userId)
    const [writer, witness] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(owner))]
    await ready(writer, witness)
    const late = join(t, server.url, name, cookieOf(member))
    await waitFor('늦은 연결이 등록돼 첫 판정에서 기다린다', () => waiting.length === 1)

    edit(writer.doc, insertAtStart(ids[0], '비밀 '))
    await waitFor('방송이 났다 — 먼저 붙은 다른 연결이 받는다', () => textsOf(bodyOf(witness.doc, pageId))[0] === '비밀 원문')
    await new Promise((resolve) => setTimeout(resolve, 300)) // 늦은 연결에도 갔다면 닿을 시간
    // 바탕(SyncStep2)이 없는 연결은 편집 update 를 적용하지 못하고 "의존이 빠진 대기" 로 쌓는다 — 본문에는 보이지 않아도 바이트(편집한 글자)는
    // 이미 받은 것이다. 그래서 본문만이 아니라 대기도 본다(처음 쓴 검사는 본문만 봐서 감싸기를 빼는 반사실에서 통과했다).
    const store = late.doc.store as unknown as { pendingStructs: unknown; pendingDs: unknown }
    assert.deepEqual([store.pendingStructs, store.pendingDs], [null, null], '판정 전의 연결이 방송을 받았다(대기 중인 update)')
    assert.deepEqual(bodyOf(late.doc, pageId).blocks, [], '판정 전의 연결이 방송을 받았다')

    await restrict(owner, pageId, [])
    release()
    await waitUntil(() => late.closed.length > 0)
    assert.deepEqual(late.closed, ['not_found'])
    assert.deepEqual(bodyOf(late.doc, pageId).blocks, [], '회수된 연결이 본문을 받았다')
  })

  test('판정을 지나면 SyncStep2 가 그사이 편집까지 준다 — 건너뛴 방송을 잃지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const { server, waiting, release } = await holdingServer(t, member.userId)
    const writer = join(t, server.url, name, cookieOf(owner))
    await ready(writer)
    const late = join(t, server.url, name, cookieOf(member))
    await waitFor('늦은 연결이 첫 판정에서 기다린다', () => waiting.length === 1)
    edit(writer.doc, insertAtStart(ids[0], '앞 '))
    await waitFor('쌓였다', async () => textsOf((await storedBody(owner, pageId)).doc)[0] === '앞 원문')
    release()
    await ready(late)
    assert.deepEqual(textsOf(bodyOf(late.doc, pageId)), ['앞 원문'])
    edit(writer.doc, insertAtStart(ids[0], '더 '))
    await waitFor('지난 뒤의 방송은 받는다', () => textsOf(bodyOf(late.doc, pageId))[0] === '더 앞 원문')
  })
})

// ── ⑮ 처음 awareness 도 첫 판정 뒤로 ─────────────────────────────────────

describe('⑮ 등록할 때의 awareness 도 첫 판정 뒤로 (10n-56)', () => {
  /** 이 참여자가 보는 다른 사람의 이름들(awareness 의 user.name). */
  const namesSeenBy = (p: Participant): string[] =>
    [...p.provider.awareness!.getStates().entries()]
      .filter(([clientId]) => clientId !== p.doc.clientID)
      .map(([, state]) => (state as { user?: { name?: string } }).user?.name ?? '')

  test('★ 판정을 기다리는 동안 다른 참여자의 이름 · 커서를 받지 않는다 — 그사이 회수되면 받지 못하고 닫힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, name } = await pageFixture(['원문'])
    const { server, waiting, release } = await holdingServer(t, member.userId)
    const [writer, witness] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(owner))]
    await ready(writer, witness)
    // 이름은 서버가 채운다(AW-1) — 보낸 '비밀 이름' 대신 그 사람의 이름이 간다. 먼저 붙은 연결은 누군가의 이름을 본다.
    writer.provider.setAwarenessField('user', { name: '비밀 이름' })
    await waitFor('먼저 붙은 연결은 이름을 본다', () => namesSeenBy(witness).some((n) => n !== '' && n !== '비밀 이름'))

    const late = join(t, server.url, name, cookieOf(member))
    await waitFor('늦은 연결이 첫 판정에서 기다린다', () => waiting.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 300)) // 보냈다면 닿을 시간
    assert.deepEqual(namesSeenBy(late), [], '판정 전의 연결이 awareness 를 받았다')

    await restrict(owner, pageId, [])
    release()
    await waitUntil(() => late.closed.length > 0)
    assert.deepEqual(late.closed, ['not_found'])
    assert.deepEqual(namesSeenBy(late), [], '회수된 연결이 awareness 를 받았다')
  })

  test('판정을 지나면 그때의 awareness 를 받는다 — 미뤄 둔 것을 잃지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, name } = await pageFixture(['원문'])
    const { server, waiting, release } = await holdingServer(t, member.userId)
    const writer = join(t, server.url, name, cookieOf(owner))
    await ready(writer)
    writer.provider.setAwarenessField('user', { name: '함께 쓰는 이' })
    const late = join(t, server.url, name, cookieOf(member))
    await waitFor('늦은 연결이 첫 판정에서 기다린다', () => waiting.length === 1)
    release()
    await ready(late)
    // 이름은 서버가 채운다(AW-1) — 보낸 '함께 쓰는 이' 가 아니라 그 사람의 이름
    await waitFor('지나면 이름을 본다', () => namesSeenBy(late).some((n) => n !== '' && n !== '함께 쓰는 이'))
  })

  test('★ 사칭할 수 없다 — awareness 의 user 는 서버가 그 연결의 사람(id · 이름)으로 덮어쓰고 모르는 칸은 버린다(AW-1)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, name } = await pageFixture(['원문'])
    const server = await startServer(t)
    const [liar, witness] = [join(t, server.url, name, cookieOf(member)), join(t, server.url, name, cookieOf(owner))]
    await ready(liar, witness)
    liar.provider.awareness?.setLocalState({ user: { user_id: owner.userId, name: '대표인 척' }, cursor: null, block_selection: [], mode: 'edit', ts: Date.now(), secret: 'x' })
    await waitFor('지켜보는 쪽이 받는다', () => witness.provider.awareness?.getStates().get(liar.doc.clientID)?.mode === 'edit')
    const seen = witness.provider.awareness?.getStates().get(liar.doc.clientID) as { user?: { user_id?: string; name?: string }; secret?: unknown }
    assert.equal(seen.user?.user_id, member.userId, '사칭한 id 가 퍼졌다')
    assert.notEqual(seen.user?.name, '대표인 척')
    assert.equal('secret' in seen, false, '모르는 칸이 퍼졌다')
  })

  test('★ 지금 보는 사람을 적는다 — 서버가 채운 사람마다 보이는 탭이 있는지 · 나가면 빠진다(AW-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, name, pageId } = await pageFixture(['원문'])
    const records: { pageId: string; viewers: Map<string, boolean> }[] = []
    const server = await startServer(t, { presenceStore: { record: (page, viewers) => void records.push({ pageId: page, viewers: new Map(viewers) }) } })
    const [seer, hider] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(seer, hider)
    // 사람은 싣지 않는다 — 서버가 채운다. 보이는지만 다르다
    seer.provider.awareness?.setLocalState({ cursor: null, block_selection: [], mode: 'edit', ts: Date.now(), visible: true })
    hider.provider.awareness?.setLocalState({ cursor: null, block_selection: [], mode: 'view', ts: Date.now(), visible: false })
    const last = () => records.at(-1)
    await waitFor('둘 다 적힌다', () => last()?.viewers.get(owner.userId) === true && last()?.viewers.get(member.userId) === false)
    assert.equal(last()?.pageId, pageId)
    hider.provider.destroy()
    await waitFor('나간 사람은 빠진다', () => last()?.viewers.has(member.userId) === false && last()?.viewers.get(owner.userId) === true)
  })
})

// ── ⑰ 제안 마크 (SG-1) ───────────────────────────────────────────────

describe('⑰ 제안 마크 (SG-1 · 판결 U-2)', () => {
  /** 본문의 제안 마크 — `글:종류:sid:author` (서버 · 참여자의 Y.Doc 을 같은 읽기로 본다). */
  const suggestionsOf = (ydoc: Y.Doc): string[] => {
    const out: string[] = []
    readBodyPm(ydoc).descendants((node) => {
      for (const mark of node.marks) {
        if (mark.type.name.startsWith('suggestion_')) out.push(`${node.text ?? node.type.name}:${mark.type.name}:${mark.attrs.sid}:${mark.attrs.author_id}`)
      }
      return true
    })
    return out
  }

  test('★ 제안 마크를 단 편집이 로그에 쌓이고 다른 참여자에게 가고 · 서버를 다시 띄워 로그에서 읽어도 sid · author 가 그대로다 · 행 투영은 수락 전 원문이고 메타 표에 open 이 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    const server = await startServer(t)
    const [a, b] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(a, b)
    const [ins, del] = [randomUUID(), randomUUID()]

    // "원" 에 줄을 긋자고 하고 끝에 "새" 를 넣자고 한다 — 편집기가 Y.Doc 에 쓰는 것과 같은 쓰기
    edit(a.doc, (tr, doc) => {
      const at = findBlock(doc, ids[0]).pos + 2
      tr.addMark(at, at + 1, blockSchema.marks.suggestion_delete!.create({ sid: del, author_id: owner.userId }))
      tr.insert(at + 2, blockSchema.text('새', [blockSchema.marks.suggestion_insert!.create({ sid: ins, author_id: owner.userId })]))
    })
    const expected = [`원:suggestion_delete:${del}:${owner.userId}`, `새:suggestion_insert:${ins}:${owner.userId}`]
    await waitFor('다른 참여자가 마크까지 받는다', () => suggestionsOf(b.doc).length === 2)
    assert.deepEqual(suggestionsOf(b.doc), expected)

    // 로그 · 투영 — 정규화가 고칠 것이 없고(마크를 떨구지 않는다) 행은 수락 전 원문이다(SG-2 — 넣자는 "새" 는 없고 긋자는 "원" 은 있다)
    const stored = await loadDocState(owner.ctx, pageId)
    assert.ok(stored.ok)
    assert.deepEqual(suggestionsOf(stored.value.ydoc), expected)
    assert.deepEqual((await storedBody(owner, pageId)).fixes, [])
    await server.projector.flush()
    const rows = await loadPageBody(owner.ctx, pageId as never)
    assert.deepEqual(rows === null ? null : textsOf(rows.doc), ['원문'])
    await assertBodyMatchesYDoc(owner.ctx, pageId)
    // 메타 표(SG-2) — 협업 서버의 투영 창이 같은 트랜잭션에서 sid 마다 open 을 세운다
    const metas = await query<{ id: string; kind: string; author_id: string; preview: string; state: string }>(
      `SELECT id, kind, author_id, preview, state FROM suggestion WHERE page_id = $1 ORDER BY kind`,
      [pageId],
    )
    assert.deepEqual(
      metas.map((m) => [m.id, m.kind, m.author_id, m.preview, m.state]),
      [[del, 'delete', owner.userId, '원', 'open'], [ins, 'insert', owner.userId, '새', 'open']],
    )

    a.provider.destroy()
    b.provider.destroy()
    await server.stop()
    const again = await startServer(t)
    const c = join(t, again.url, name, cookieOf(member))
    await ready(c)
    assert.deepEqual(suggestionsOf(c.doc), expected, '다시 띄운 서버가 로그에서 마크를 잃었다')
  })
})

describe('⑱ 코멘트 권한자의 연결 (SG-5b · 정본 [보강 SG-1] ⑨)', () => {
  test('★ 읽기 전용이 아니고 모드 알림은 suggest(고칠 수 있으면 edit) · 제안은 퍼진다 · 그냥 고치면 suggest_only 로 닫히고 쌓이지도 퍼지지도 않는다 · 고칠 수 있게 되면 upgraded', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, pageId, ids, name } = await pageFixture(['원문'])
    await restrict(owner, pageId, [[member, 'comment']])
    const server = await startServer(t)
    const [writer, suggester] = [join(t, server.url, name, cookieOf(owner)), join(t, server.url, name, cookieOf(member))]
    await ready(writer, suggester)
    assert.equal(suggester.provider.authorizedScope, 'read-write')
    await waitFor('모드 알림이 온다', () => suggester.stateless.includes(modeNotice('suggest')) && writer.stateless.includes(modeNotice('edit')))
    assert.ok(!suggester.stateless.includes(modeNotice('edit')))

    // 제안은 퍼진다
    const sid = randomUUID()
    edit(suggester.doc, (tr, doc) => {
      tr.insert(findBlock(doc, ids[0]).pos + 2, blockSchema.text('제안 ', [blockSchema.marks.suggestion_insert!.create({ sid, author_id: member.userId })]))
    })
    await waitFor('제안이 쓰는 쪽에 닿는다', () => readBodyPm(writer.doc).textContent.startsWith('제안 '))
    const before = await logOf(pageId)
    assert.ok(before.some((row) => row.actor_id === member.userId), '제안이 쌓였다')

    // 그냥 고치면
    edit(suggester.doc, insertAtStart(ids[0], '몰래 '))
    await waitFor('닫힌다', () => suggester.closed.length > 0)
    assert.deepEqual(suggester.closed, ['suggest_only'])
    assert.deepEqual(await logOf(pageId), before, '거부된 편집이 쌓였다')
    edit(writer.doc, insertAtStart(ids[0], '!'))
    await waitFor('뒤에 보낸 편집이 닿는다', () => textsOf(bodyOf(writer.doc, pageId))[0].startsWith('!'))
    assert.ok(!readBodyPm(writer.doc).textContent.includes('몰래'), '거부된 편집이 퍼졌다')

    // 고칠 수 있게 되면 — 제안만 쓰던 연결을 닫는다(다시 붙으면 edit 로 받는다)
    const again = join(t, server.url, name, cookieOf(member))
    await ready(again)
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, 'edit')).ok, true)
    await waitFor('올라간 연결이 닫힌다', () => again.closed.length > 0)
    assert.deepEqual(again.closed, ['upgraded'])
  })
})
