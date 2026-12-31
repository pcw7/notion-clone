/**
 * 브라우저 쪽 협업 연결 — CRDT 6c조각 (DB · 실제 협업 서버 · node 의 provider)
 *
 * 이 파일이 지키는 것.
 *
 *   ① **서버가 준 본문으로 곧바로 시작하고, 친 편집은 서버가 확인한 뒤에야 보존본에서 지운다** — 확인 요청이 나간 뒤에도 앞선 update 가
 *      쌓이기 전에는 지우지 않는다
 *   ② **끊긴 채 친 편집은 보존본에 남고, 닫았다 다시 열면 보내고 지운다**(F-05-04)
 *   ③ **다시 붙을 때 provider 의 셈이 0 이 되어도 뒤의 update 가 확인되기 전에는 지우지 않는다**(HANDOFF §3.3-120) — 끊긴 동안 쌓인
 *      update 둘 가운데 첫째의 확인만 온 때
 *   ④ **쓰기가 거부되면 로컬 문서와 보존본을 버리고 다시 연다** — 새 문서는 서버 본문이고, 동기화된 뒤에 바꾸고, 버린 문서를 알린다.
 *      새 문서에 친 편집은 쌓인다
 *   ⑤ **권한이 강등되면 버리고 읽기 전용으로 다시 연다 · 읽기 전용으로 받았는데 보존본에 편집이 있으면 버리고 알린다**
 *   ⑥ **볼 수 없게 되면 닫고 보존본을 지운다 · 세션이 끊기면 로그인으로 닫고 보존본은 남긴다**
 *   ⑦ **서버가 판정하지 못해 닫으면(`unavailable`) 로컬을 버리지 않고 다시 붙어 그 사이 편집까지 보낸다**
 *   ⑧ **`confirm()` 은 창을 기다리지 않고 지금 청하며, 서버가 쌓은 뒤에 끝난다**(6d 의 하위 페이지 생성이 쓴다) — 끊겨 있었으면
 *      다시 붙는 대로 청한다(창을 기다리지 않는다)
 *   ⑨ **연결이 돌아왔다는 신호를 받으면 provider 의 다음 시도를 기다리지 않고 곧바로 다시 붙는다** — 그리고 **내린 연결은 다시
 *      붙지 않는다**(예약된 재시도가 소켓을 되살리지 않는다)
 *   ⑩ **첫 연결을 기다리는 동안은 끊긴 것이 아니다**(`connecting` · F-12-16) — 붙으면 끝나고 다시 서지 않는다 · 첫 시도가 끊기면
 *      시간을 기다리지 않고 끝난다 · 답이 없는 시도도 정한 시간이 지나면 끝나고 알린다
 *
 * 끊김은 소켓 클래스가 만든다 — `gate.offline` 이면 닫힌 포트로 붙는다. 서버 쪽 처리 순서는 커밋 신호를 붙잡아(`holdableFeed`) 멈춘다 —
 * 참여자 update 는 자기 seq 의 신호가 적용될 때까지 확인되지 않는다(`collab-server.ts` 머리말).
 */

import { test, describe, before, after, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type AddressInfo, type Socket } from 'node:net'

import * as Y from 'yjs'
import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'

import { revokeTokens } from '../auth/accounts.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import type { Level } from '../permissions/levels.ts'
import { edit, findBlock } from '../testing/collab-peers.ts'
import { APP_ORIGIN, cookieOf, holdableFeed, join, ready, startServer, waitFor, type Running } from '../testing/collab-server-harness.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import {
  discardedNotice,
  isDowngradeReason,
  memoryPendingEditStore,
  openCollabConnection,
  rejectionAction,
  type CollabConnection,
  type CollabConnectionOptions,
  type CollabSnapshot,
  type DiscardedDoc,
} from './collab-connection.ts'
import { collabDocumentName } from './collab-protocol.ts'
import { loadDocState, overrideMaxDocBytes } from './doc-store.ts'
import { readBodyYDoc } from './ydoc.ts'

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

/** 닫힌 포트 — 끊긴 연결. */
const DEAD_URL = 'ws://127.0.0.1:9'

/**
 * `offline` 이면 닫힌 포트로(곧 끊긴다), `hang` 이 있으면 그 주소로(받기만 하고 답하지 않는 서버 — 시도가 끝나지 않는다). `onOpen` 은 소켓이
 * 열리는 순간 provider 보다 **먼저** 부른다(생성자에서 단 처리기가 먼저 돈다) — 서버의 첫 메시지가 오기 전의 편집을 만든다(10n-13).
 */
type Gate = { offline: boolean; hang?: string; onOpen?: () => void }

/** 받은 메시지를 세는 소켓 기록. */
type Wire = { readonly sockets: WebSocket[]; readonly received: Uint8Array[]; readonly sent: Uint8Array[] }

/** 이 사람의 쿠키 · 앱 Origin 을 싣는 소켓. `gate` 가 붙을 곳을 바꾼다. 주고받은 메시지를 `wire` 에 남긴다. */
function socketFor(actor: Actor, gate: Gate, wire: Wire) {
  return class GatedSocket extends WebSocket {
    constructor(address: string | URL) {
      super(gate.offline ? DEAD_URL : (gate.hang ?? address), { headers: cookieOf(actor, { origin: APP_ORIGIN }) } as unknown as string[])
      wire.sockets.push(this)
      this.addEventListener('open', () => gate.onOpen?.())
      this.addEventListener('message', (event) => {
        if (event.data instanceof ArrayBuffer) wire.received.push(new Uint8Array(event.data))
      })
    }

    override send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      if (data instanceof Uint8Array) wire.sent.push(data)
      super.send(data)
    }
  }
}

/** 연결을 받기만 하고 아무 답도 하지 않는 서버 — 소켓의 시도가 붙지도 끊기지도 않는다. */
async function hangingServer(t: TestContext): Promise<string> {
  const held = new Set<Socket>()
  const server = createServer((socket) => {
    held.add(socket)
    socket.on('close', () => held.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of held) socket.destroy()
        server.close(() => resolve())
      }),
  )
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const includesText = (bytes: Uint8Array, text: string): boolean => Buffer.from(bytes).includes(Buffer.from(text, 'utf8'))

const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)] })

async function fixture() {
  const workspaceId = await createBareWorkspace('협업 연결')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  const page = await createPage(owner.ctx, { title: titleFromPlainText('페이지') })
  const blockId = randomUUID()
  assert.ok((await savePageBody(owner.ctx, page.id, { blocks: [para('원문', blockId)] })).ok)
  return { workspaceId, owner, member, pageId: page.id as string, blockId }
}

async function serverState(actor: Actor, pageId: string): Promise<Uint8Array> {
  const state = await loadDocState(actor.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  return Y.encodeStateAsUpdate(state.value.ydoc)
}

const textOf = (doc: Y.Doc, pageId: string): string =>
  readBodyYDoc(doc, pageId)
    .doc.blocks.map((b) => b.title.map((r) => r.plain_text).join(''))
    .join(' | ')

const logTexts = async (pageId: string, text: string): Promise<boolean> =>
  (await query<{ payload: Buffer }>(`SELECT payload FROM doc_update WHERE page_id = $1`, [pageId])).some((row) =>
    row.payload.includes(Buffer.from(text, 'utf8')),
  )

const logLength = async (pageId: string): Promise<number> =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [pageId]))[0].n)

const payloadHas = async (pageId: string, seq: string, text: string): Promise<boolean> =>
  (await query<{ payload: Buffer }>(`SELECT payload FROM doc_update WHERE page_id = $1 AND seq = $2`, [pageId, seq]))[0].payload.includes(
    Buffer.from(text, 'utf8'),
  )

const lastSeq = async (pageId: string): Promise<string> =>
  (await query<{ seq: string }>(`SELECT max(seq)::text AS seq FROM doc_update WHERE page_id = $1`, [pageId]))[0].seq

const typeAt = (blockId: string, text: string) => (tr: Transaction, doc: PmNode) => {
  tr.insertText(text, findBlock(doc, blockId).pos + 2)
}

type Opened = {
  readonly connection: CollabConnection
  readonly onlineSource: EventTarget
  readonly discarded: DiscardedDoc[]
  readonly gate: Gate
  readonly wire: Wire
  readonly doc: () => Y.Doc
}

async function open(
  t: TestContext,
  running: Running,
  actor: Actor,
  target: { workspaceId: string; pageId: string },
  store: CollabConnectionOptions['store'],
  gate: Gate = { offline: false },
  extra: Partial<CollabConnectionOptions> = {},
): Promise<Opened> {
  const discarded: DiscardedDoc[] = []
  const wire: Wire = { sockets: [], received: [], sent: [] }
  const onlineSource = new EventTarget()
  const connection = await openCollabConnection({
    onlineSource,
    url: running.url,
    workspaceId: target.workspaceId,
    pageId: target.pageId,
    initialState: await serverState(actor, target.pageId),
    store,
    storeKey: `${actor.userId}:${target.pageId}`,
    WebSocketPolyfill: socketFor(actor, gate, wire),
    confirmDelayMs: 20,
    retryDelayMs: 50,
    onDiscarded: (d) => discarded.push(d),
    ...extra,
  })
  t.after(() => connection.destroy())
  return { connection, discarded, gate, wire, onlineSource, doc: () => connection.snapshot().doc }
}

const settled = (opened: Opened) => () => {
  const s = opened.connection.snapshot()
  return s.online && s.readOnly !== null && !s.reopening
}

/** 모두에게 열린 최상위 페이지를 소유자만의 것으로 바꾸고 `actor` 에게 `level` 을 준다. */
async function restrict(owner: Actor, pageId: string, actor: Actor, level: Level): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: actor.userId }, level)).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

// ── ① 확인된 뒤에만 지운다 ────────────────────────────────────────────

describe('① 서버가 확인한 편집만 보존본에서 지운다', () => {
  test('★ 서버 본문으로 곧바로 시작하고, 확인 요청이 나간 뒤에도 앞선 update 가 쌓이기 전에는 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const feed = holdableFeed()
    const running = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    t.after(() => feed.releaseIfHeld())
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store)
    assert.equal(textOf(me.doc(), pageId), '원문', '첫 동기화 전에 서버가 준 본문이 없다')
    await waitFor('연결', settled(me))

    feed.hold()
    const before = await logLength(pageId)
    edit(me.doc(), typeAt(blockId, '앞 '))
    await waitFor('쌓였다(확인은 신호를 기다린다)', async () => (await logLength(pageId)) === before + 1)
    await waitFor('확인 요청이 나갔다', () => me.wire.sent.some((bytes) => includesText(bytes, 'edits:confirm:')))
    assert.ok(store.entries.size === 1, '앞선 update 가 확인되기 전에 보존본을 지웠다')
    assert.equal(me.connection.snapshot().unconfirmed, true)

    feed.release()
    await waitFor('확인되어 지웠다', () => store.entries.size === 0 && !me.connection.snapshot().unconfirmed)
    assert.equal(await logTexts(pageId, '앞 '), true)
  })
})

// ── ② 닫았다 다시 열기 ──────────────────────────────────────────────

describe('② 끊긴 채 친 편집 (F-05-04)', () => {
  test('★ 보존본에 남고, 닫았다 다시 열면 서버가 준 본문 위에 되살려 보내고 지운다 — 다른 참여자도 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()

    const offline = await open(t, running, owner, { workspaceId, pageId }, store, { offline: true })
    edit(offline.doc(), typeAt(blockId, '끊김 '))
    await waitFor('보존본에 썼다', () => store.entries.size === 1)
    await offline.connection.destroy()
    assert.equal(await logTexts(pageId, '끊김 '), false, '전제: 서버에 닿지 않았다')

    const other = join(t, running.url, collabDocumentName(workspaceId, pageId), cookieOf(member))
    await ready(other)
    const reopened = await open(t, running, owner, { workspaceId, pageId }, store)
    assert.equal(textOf(reopened.doc(), pageId), '끊김 원문', '보존본을 되살리지 않았다')
    await waitFor('보내고 지웠다', () => store.entries.size === 0)
    assert.equal(await logTexts(pageId, '끊김 '), true)
    await waitFor('다른 참여자가 받았다', () => textOf(other.doc, pageId) === '끊김 원문')
  })
})

// ── ③ provider 의 셈 ────────────────────────────────────────────────

describe('③ 다시 붙을 때의 확인 (HANDOFF §3.3-120)', () => {
  test('★ 끊긴 동안 친 update 둘은 다시 붙을 때 SyncStep2 에 함께 실려 한 행으로 쌓이고(10n-13), 확인되기 전에는 보존본을 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const feed = holdableFeed()
    const running = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    t.after(() => feed.releaseIfHeld())
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))

    // 끊는다 — provider 가 스스로 다시 붙으려 하지만 닫힌 포트다. 그동안 친 update 둘은 보내지 않는다(이 연결이 서버의 SyncStep1 에
    // 답하기 전이다 — 정본 §3.7 [보강] 의존보다 먼저 가는 update). 10n-13 전에는 소켓의 큐에 쌓였다가 첫째만 동기화 응답보다 먼저 나갔다
    // (§3.3-120 — 그 장면에서 provider 의 셈이 0 이 되어도 지우지 않는 것을 이 검사가 지켰다).
    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '첫째 '))
    edit(me.doc(), typeAt(blockId, '둘째 '))

    feed.hold()
    const before = await logLength(pageId)
    me.gate.offline = false
    await waitFor('쌓였다', async () => (await logLength(pageId)) >= before + 1)
    const seq = await lastSeq(pageId)
    assert.equal(await logLength(pageId), before + 1, '한 행')
    assert.equal((await payloadHas(pageId, seq, '첫째 ')) && (await payloadHas(pageId, seq, '둘째 ')), true, 'SyncStep2 가 둘 다 실었다')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.ok(store.entries.size === 1, '확인되기 전에 보존본을 지웠다')

    feed.release()
    await waitFor('확인되어 지웠다', () => store.entries.size === 0)
    assert.equal(await logTexts(pageId, '둘째 '), true)
  })
})

// ── ④ 쓰기 거부 ────────────────────────────────────────────────────

describe('④ 쓰기가 거부되면', () => {
  test('★ 로컬 문서와 보존본을 버리고 다시 연다 — 새 문서는 서버 본문이고 동기화된 뒤에 바꾸며, 새 문서에 친 편집은 쌓인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    // 멤버가 볼 수만 있는 하위 페이지 — 그 참조를 지우면 버릴 권한이 없어 거부된다(page_ref_forbidden).
    const child = await createPage(owner.ctx, { parentPageId: pageId as never, title: titleFromPlainText('하위') })
    await restrict(owner, child.id, member, 'view')
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, member, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))
    const logBefore = await logLength(pageId)
    const first = me.doc()

    edit(first, (tr, doc) => {
      const { pos, node } = findBlock(doc, child.id)
      tr.delete(pos, pos + node.nodeSize)
    })
    await waitFor('버렸다', () => me.discarded.length === 1)
    assert.deepEqual(
      me.discarded.map((d) => [d.reason, d.unconfirmed, d.doc === first]),
      [['page_ref_forbidden', true, true]],
    )
    assert.equal(store.entries.size, 0, '버린 편집의 보존본이 남았다')
    await waitFor('새 문서로 바꿨다', () => me.doc() !== first && settled(me)())
    assert.ok(readBodyYDoc(me.doc(), pageId).doc.blocks.some((b) => b.id === child.id), '새 문서가 서버 본문이 아니다')
    assert.equal(await logLength(pageId), logBefore, '거부된 편집이 쌓였다')

    edit(me.doc(), typeAt(blockId, '다시 '))
    await waitFor('새 문서의 편집이 확인됐다', async () => store.entries.size === 0 && (await logTexts(pageId, '다시 ')))
    assert.equal(me.connection.snapshot().closed, null)
  })

  test('★ 문서가 크기 상한을 넘으면(DS-1) 같은 길로 버리고 다시 연다 — 이유는 doc_too_large · 화면 말이 까닭을 말하고 · 새 문서의 작은 편집은 쌓인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const loaded = await loadDocState(owner.ctx, pageId)
    assert.ok(loaded.ok)
    const restore = overrideMaxDocBytes(Y.encodeStateAsUpdate(loaded.value.ydoc).byteLength + 400)
    t.after(restore)
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))
    const logBefore = await logLength(pageId)
    const first = me.doc()

    edit(first, typeAt(blockId, 'x'.repeat(3000)))
    await waitFor('버렸다', () => me.discarded.length === 1)
    assert.deepEqual(
      me.discarded.map((d) => [d.reason, d.unconfirmed, d.doc === first]),
      [['doc_too_large', true, true]],
    )
    assert.match(discardedNotice('doc_too_large'), /문서가 너무 커서 더 쓸 수 없습니다 — 일부를 하위 페이지로 옮기세요/)
    assert.doesNotMatch(discardedNotice('forbidden'), /너무 커서/)
    assert.equal(store.entries.size, 0, '버린 편집의 보존본이 남았다')
    await waitFor('새 문서로 바꿨다', () => me.doc() !== first && settled(me)())
    assert.equal(await logLength(pageId), logBefore, '거부된 편집이 쌓였다')

    edit(me.doc(), typeAt(blockId, '작은 '))
    await waitFor('새 문서의 편집이 확인됐다', async () => store.entries.size === 0 && (await logTexts(pageId, '작은 ')))
  })
})

// ── ⑤ 읽기 전용 ────────────────────────────────────────────────────

describe('⑤ 읽기 전용', () => {
  test('★ 고칠 수 있던 연결이 강등되면 버리고 읽기 전용으로 다시 연다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId } = await fixture()
    await restrict(owner, pageId, member, 'edit')
    const running = await startServer(t)
    const me = await open(t, running, member, { workspaceId, pageId }, memoryPendingEditStore())
    await waitFor('연결', settled(me))
    assert.equal(me.connection.snapshot().readOnly, false)
    const first = me.doc()

    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, 'view')).ok, true)
    await waitFor('읽기 전용으로 다시 열었다', () => me.doc() !== first && settled(me)())
    assert.equal(me.connection.snapshot().readOnly, true)
    assert.deepEqual(
      me.discarded.map((d) => [d.reason, d.unconfirmed]),
      [['forbidden', false]],
    )
  })

  test('★ 볼 수만 있던 연결이 고칠 수 있게 되면 버리지 않고 곧바로 다시 붙는다 — 같은 문서 · 고칠 수 있다(10n-67)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    await restrict(owner, pageId, member, 'view')
    const running = await startServer(t)
    const me = await open(t, running, member, { workspaceId, pageId }, memoryPendingEditStore())
    await waitFor('연결', settled(me))
    assert.equal(me.connection.snapshot().readOnly, true)
    const first = me.doc()

    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, 'edit')).ok, true)
    await waitFor('고칠 수 있는 연결로 다시 붙었다', () => me.connection.snapshot().readOnly === false && settled(me)())
    assert.equal(me.doc(), first, '문서를 버리지 않았다')
    assert.deepEqual(me.discarded, [], '버린 것이 없다')
    assert.equal(me.connection.snapshot().closed, null)

    edit(me.doc(), typeAt(blockId, '올라간 '))
    await waitFor('올라간 뒤의 편집이 쌓였다', () => logTexts(pageId, '올라간 '))
  })

  test('★ 읽기 전용으로 받았는데 보존본에 편집이 있으면 보낼 수 없다 — 버리고 알린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const offline = await open(t, running, member, { workspaceId, pageId }, store, { offline: true })
    edit(offline.doc(), typeAt(blockId, '멤버 '))
    await waitFor('보존본에 썼다', () => store.entries.size === 1)
    await offline.connection.destroy()

    await restrict(owner, pageId, member, 'view')
    const logBefore = await logLength(pageId)
    const me = await open(t, running, member, { workspaceId, pageId }, store)
    await waitFor('버리고 다시 열었다', () => me.discarded.length === 1 && settled(me)())
    assert.deepEqual(
      me.discarded.map((d) => [d.reason, d.unconfirmed]),
      [['read_only', true]],
    )
    assert.equal(store.entries.size, 0)
    assert.equal(me.connection.snapshot().readOnly, true)
    assert.equal(textOf(me.doc(), pageId), '원문')
    assert.equal(await logLength(pageId), logBefore)
  })
})

// ── ⑥ 닫기 ─────────────────────────────────────────────────────────

describe('⑥ 닫는다', () => {
  test('★ 볼 수 없게 되면 "접근 권한 없음"으로 닫고 보낼 수 없는 편집의 보존본을 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, member, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))

    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '못 보냄 '))
    await waitFor('보존본에 썼다', () => store.entries.size === 1)
    assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)

    me.gate.offline = false
    await waitFor('닫았다', () => me.connection.snapshot().closed === 'not_found')
    assert.equal(store.entries.size, 0)
    assert.deepEqual(
      me.discarded.map((d) => [d.reason, d.unconfirmed]),
      [['not_found', true]],
    )
  })

  test('★ 세션이 끊기면 로그인으로 닫고 보존본은 남긴다 — 다시 로그인하면 보낼 수 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, member, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, member, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))

    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '로그인 뒤 '))
    await waitFor('보존본에 썼다', () => store.entries.size === 1)
    await revokeTokens([member.token], 'user_logout')

    me.gate.offline = false
    await waitFor('닫았다', () => me.connection.snapshot().closed === 'login')
    assert.equal(store.entries.size, 1, '다시 로그인하면 보낼 편집을 지웠다')
    assert.deepEqual(me.discarded, [])
  })
})

// ── ⑦ 다시 붙기 ────────────────────────────────────────────────────

describe('⑦ 서버가 판정하지 못해 닫으면', () => {
  test('★ 로컬 문서를 버리지 않고 다시 붙어 그 사이 친 편집까지 보낸다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))
    const first = me.doc()
    const socketsBefore = me.wire.sockets.length

    // 인증을 받은 뒤에도 서버가 그 연결을 문서에 올리기까지 틈이 있다 — 올라간 뒤에 닫는다(닫을 연결이 없으면 장면이 아니다).
    const serverConnections = () => [...running.server.hocuspocus.documents.values()].flatMap((document) => document.getConnections())
    await waitFor('서버가 연결을 문서에 올렸다', () => serverConnections().length === 1)
    for (const connection of serverConnections()) connection.close({ code: 4403, reason: 'unavailable' })
    edit(first, typeAt(blockId, '그 사이 '))
    await waitFor('다시 붙었다', () => me.wire.sockets.length > socketsBefore && settled(me)())
    await waitFor('보내고 지웠다', async () => store.entries.size === 0 && (await logTexts(pageId, '그 사이 ')))
    assert.equal(me.doc(), first, '로컬 문서를 버렸다')
    assert.deepEqual(me.discarded, [])
  })
})

// ── 이유 → 하는 일 ─────────────────────────────────────────────────

describe('닫힌 이유 → 하는 일', () => {
  test('쓰기 거부 · 강등 · 모르는 이유는 버리고 다시 열기 — 세션 · 권한 · 설정 · 판정 실패는 각자', () => {
    const reopen = ['forbidden', 'too_large', 'doc_too_large', 'invalid_update', 'missing_dependencies', 'page_ref_forbidden', 'page_ref_too_deep', 'page_ref_unknown', '처음 보는 이유']
    for (const reason of reopen) assert.equal(rejectionAction(reason), 'reopen', reason)
    assert.equal(rejectionAction('not_found'), 'not_found')
    assert.equal(rejectionAction('unauthenticated'), 'login')
    assert.equal(rejectionAction('sso_required'), 'login')
    assert.equal(rejectionAction('unavailable'), 'retry')
    assert.equal(rejectionAction('upgraded'), 'upgrade', '권한이 올랐다 — 버리지 않고 곧바로(10n-67)')
    assert.equal(rejectionAction('forbidden_origin'), 'misconfigured')
  })

  test('권한이 내려간 까닭은 forbidden 뿐이다 — 다른 reopen 까닭은 내림이 아니다(PU-2)', () => {
    assert.equal(isDowngradeReason('forbidden'), true)
    for (const reason of ['too_large', 'doc_too_large', 'invalid_update', 'suggest_only', 'upgraded', 'not_found', 'unavailable', '처음 보는 이유']) {
      assert.equal(isDowngradeReason(reason), false, reason)
    }
  })

  test('★ 내림 알림은 forbidden 으로 닫힐 때만 불린다(PU-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await fixture()
    const running = await startServer(t)
    let downgraded = 0
    const me = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore(), { offline: false }, { onDowngraded: () => void downgraded++ })
    await waitFor('연결', settled(me))
    const serverConnections = () => [...running.server.hocuspocus.documents.values()].flatMap((document) => document.getConnections())
    await waitFor('서버가 연결을 문서에 올렸다', () => serverConnections().length === 1)

    let sockets = me.wire.sockets.length
    for (const connection of serverConnections()) connection.close({ code: 4403, reason: 'too_large' })
    await waitFor('다시 붙었다', () => me.wire.sockets.length > sockets && settled(me)())
    assert.equal(downgraded, 0, '다른 reopen 까닭에서는 부르지 않는다')

    await waitFor('서버가 연결을 문서에 올렸다', () => serverConnections().length === 1)
    sockets = me.wire.sockets.length
    for (const connection of serverConnections()) connection.close({ code: 4403, reason: 'forbidden' })
    await waitFor('다시 붙었다', () => me.wire.sockets.length > sockets && settled(me)())
    assert.equal(downgraded, 1)
  })
})

// ── ⑧ 지금 확인 청하기 ─────────────────────────────────────────────

describe('⑧ confirm()', () => {
  test('★ 창을 기다리지 않고 지금 청하며, 서버가 쌓은 뒤에 끝난다 — 내린 연결에서는 던진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const feed = holdableFeed()
    const running = await startServer(t, { openFeed: (handlers) => feed.open(handlers) })
    t.after(() => feed.releaseIfHeld())
    const store = memoryPendingEditStore()
    // 창을 아주 길게 둔다 — 저절로 확인되면 이 검사가 아무것도 가려내지 못한다.
    const me = await open(t, running, owner, { workspaceId, pageId }, store, { offline: false }, { confirmDelayMs: 600_000 })
    await waitFor('연결', settled(me))

    feed.hold()
    const before = await logLength(pageId)
    edit(me.doc(), typeAt(blockId, '지금 '))
    let done = false
    const pending = me.connection.confirm().then(() => {
      done = true
    })
    await waitFor('쌓였다(확인은 신호를 기다린다)', async () => (await logLength(pageId)) === before + 1)
    assert.equal(done, false, '서버가 쌓기 전에 끝났다')

    feed.release()
    await pending
    assert.equal(store.entries.size, 0, '확인됐는데 보존본이 남았다')
    assert.equal(await logTexts(pageId, '지금 '), true)
    // 확인할 것이 없으면 곧바로 끝난다.
    await me.connection.confirm()

    await me.connection.destroy()
    await assert.rejects(() => me.connection.confirm())
  })

  test('★ 끊겨 있으면 다시 붙는 대로 청한다 — 창을 기다리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store, { offline: false }, { confirmDelayMs: 600_000 })
    await waitFor('연결', settled(me))

    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '끊긴 채 '))
    let done = false
    const pending = me.connection.confirm().then(() => {
      done = true
    })
    await waitFor('한동안 기다린다', () => me.wire.sockets.length >= 3, 10_000)
    assert.equal(done, false, '서버에 닿지도 않았는데 끝났다')

    me.gate.offline = false
    me.onlineSource.dispatchEvent(new Event('online'))
    await pending
    assert.equal(await logTexts(pageId, '끊긴 채 '), true)
    assert.equal(store.entries.size, 0)
  })
})

// ── ⑨ 연결이 돌아왔다는 신호 ───────────────────────────────────────

describe('⑨ 연결이 돌아오면', () => {
  test('★ provider 의 다음 시도를 기다리지 않고 곧바로 다시 붙어 그 사이 친 편집을 보낸다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const me = await open(t, running, owner, { workspaceId, pageId }, store)
    await waitFor('연결', settled(me))

    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '돌아온 뒤 '))
    // 두 번 넘게 헛되이 시도하게 둔다 — provider 는 시도마다 간격을 두 배로 늘린다(다음 시도는 2s 뒤가 넘는다).
    await waitFor('두 번 넘게 시도했다', () => me.wire.sockets.length >= 4, 20_000)

    me.gate.offline = false
    const sockets = me.wire.sockets.length
    me.onlineSource.dispatchEvent(new Event('online'))
    await waitFor('곧바로 다시 붙었다', () => me.wire.sockets.length > sockets, 800)
    await waitFor('그 사이 친 편집이 쌓였다', async () => await logTexts(pageId, '돌아온 뒤 '))
    await waitFor('보존본이 비워졌다', () => store.entries.size === 0)
  })

  test('★ 내린 연결은 다시 붙지 않는다 — 소켓이 예약해 둔 재시도가 그것을 되살리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await fixture()
    const running = await startServer(t)
    const me = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore())
    await waitFor('연결', settled(me))

    // 붙어 있던 소켓이 끊기면 **다음 시도를 예약한다**(`onClose` 의 setTimeout). 그 예약이 남아 있는 동안 내린다 —
    // 재시도 루프가 이미 도는 중이면 예약이 아니라 루프라 이 장면이 아니다.
    me.gate.offline = true
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)

    await me.connection.destroy()
    const sockets = me.wire.sockets.length
    // 예약된 시도가 지나갈 만큼 기다린다 — 되살아나면 소켓이 는다.
    await new Promise((resolve) => setTimeout(resolve, 4000))
    assert.equal(me.wire.sockets.length, sockets, '내린 연결이 다시 붙었다')
  })
})

// ── ⑩ 첫 연결 ───────────────────────────────────────────────────────

describe('⑩ 첫 연결을 기다리는 동안 (F-12-16)', () => {
  test('★ 끊긴 것이 아니다 — 붙으면 끝나고, 그 뒤에 다시 붙는 동안은 끊긴 것이다(다시 서지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await fixture()
    const running = await startServer(t)
    const hang = await hangingServer(t)
    // 시간으로 끝나지 않게 길게 — 끝내는 것이 "붙었다" 임을 본다.
    const me = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore(), { offline: false }, { firstConnectGraceMs: 60_000 })
    assert.equal(me.connection.snapshot().online, false, '전제: 아직 붙지 않았다')
    assert.equal(me.connection.snapshot().connecting, true, '첫 연결을 끊긴 것으로 봤다')
    await waitFor('연결', settled(me))
    assert.equal(me.connection.snapshot().connecting, false)

    // 끊고, 다시 붙는 시도가 끝나지 않게 한다 — 그 시도는 첫 연결이 아니다.
    me.gate.hang = hang
    const sockets = me.wire.sockets.length
    me.wire.sockets.at(-1)?.close()
    await waitFor('다시 시도한다', () => me.wire.sockets.length > sockets)
    assert.equal(me.connection.snapshot().online, false)
    assert.equal(me.connection.snapshot().connecting, false, '다시 붙는 동안을 첫 연결로 봤다 — 화면이 오프라인을 말하지 않는다')
  })

  test('★ 첫 시도가 끊기면 시간을 기다리지 않고 끝난다 — 화면은 오프라인을 말한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await fixture()
    const running = await startServer(t)
    const changes: CollabSnapshot[] = []
    const me = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore(), { offline: true }, {
      firstConnectGraceMs: 60_000,
      onChange: (s) => changes.push(s),
    })
    await waitFor('첫 시도가 끝났다', () => !me.connection.snapshot().connecting, 5000)
    assert.equal(me.connection.snapshot().online, false)
    assert.ok(changes.some((s) => !s.connecting && !s.online), '끝났다고 알리지 않았다')
  })

  test('★ 답이 없는 첫 시도도 정한 시간이 지나면 끝나고 알린다 — 아무것도 말하지 않는 것이 가장 나쁘다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId } = await fixture()
    const running = await startServer(t)
    const hang = await hangingServer(t)
    const changes: CollabSnapshot[] = []
    const me = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore(), { offline: false, hang }, {
      firstConnectGraceMs: 400,
      onChange: (s) => changes.push(s),
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(me.connection.snapshot().connecting, true, '전제: 시간 전에는 아직 기다린다')
    await waitFor('시간이 지나 끝났다', () => !me.connection.snapshot().connecting, 3000)
    assert.equal(me.connection.snapshot().online, false)
    assert.ok(changes.some((s) => !s.connecting), '끝났다고 알리지 않았다 — 화면이 바뀌지 않는다')
  })
})

// ── ⑪ 의존보다 먼저 가는 update ──────────────────────────────────────

describe('⑪ 의존보다 먼저 가는 update (10n-13 · 정본 §3.7 [보강])', () => {
  test('★ 소켓이 열리기 전 · 열린 직후(서버의 첫 메시지 전)의 편집이 순서를 어기지 않는다 — 버리지 않고 둘 다 쌓인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    // 둘째('나')는 첫째('가') 바로 뒤에 친다 — 첫째에 기댄다
    let second: (() => void) | null = null
    const gate: Gate = {
      offline: false,
      onOpen: () => {
        const run = second
        second = null
        run?.()
      },
    }
    const me = await open(t, running, owner, { workspaceId, pageId }, store, gate)
    // ① 소켓이 열리기 전 — 10n-13 전에는 provider 의 큐에 쌓였다가 서버의 첫 메시지에 흘렀다
    edit(me.doc(), typeAt(blockId, '가'))
    // ② 소켓이 열리는 순간(provider 보다 먼저) — 10n-13 전에는 곧바로 나가 큐의 첫째를 앞질렀고, 서버가 `missing_dependencies` 로 닫았다
    second = () => edit(me.doc(), (tr, doc) => tr.insertText('나', findBlock(doc, blockId).pos + 3))
    await waitFor('연결', settled(me))

    await waitFor('둘 다 쌓였다', async () => (await logTexts(pageId, '가')) && (await logTexts(pageId, '나')))
    assert.equal(second, null, '전제: 소켓이 열리는 순간에 둘째를 쳤다')
    assert.deepEqual(me.discarded, [], '문서를 버렸다')
    assert.equal(me.connection.snapshot().closed, null)
    await waitFor('확인되어 지웠다', () => store.entries.size === 0)
    assert.equal(textOf(me.doc(), pageId), '가나원문')
  })

  test('★ 다시 붙을 때도 — 끊긴 동안 · 다시 열린 순간의 편집이 순서를 어기지 않는다(끊기면 "답하기 전" 으로 돌아간다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, pageId, blockId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    let atOpen: (() => void) | null = null
    const gate: Gate = {
      offline: false,
      onOpen: () => {
        const run = atOpen
        atOpen = null
        run?.()
      },
    }
    const me = await open(t, running, owner, { workspaceId, pageId }, store, gate)
    await waitFor('연결', settled(me))
    // 첫 연결이 서버의 SyncStep1 에 답한 뒤다 — 그 뒤의 편집은 곧바로 간다(여기서 끊어야 "끊기면 답하기 전으로" 를 본다)
    edit(me.doc(), typeAt(blockId, '앞'))
    await waitFor('첫 연결에서 쌓였다', async () => await logTexts(pageId, '앞'))

    // 끊는다 — 포트는 그대로라 다시 붙는 첫 시도가 붙는다(실패한 시도는 provider 의 큐를 비워 순서 문제를 가린다 — 정본 ①ⓐ)
    const sockets = me.wire.sockets.length
    me.wire.sockets.at(-1)?.close()
    await waitFor('끊겼다', () => !me.connection.snapshot().online)
    edit(me.doc(), typeAt(blockId, '가'))
    atOpen = () => edit(me.doc(), (tr, doc) => tr.insertText('나', findBlock(doc, blockId).pos + 3))
    const before = await logLength(pageId)
    await waitFor('다시 붙었다', () => settled(me)() && me.wire.sockets.length > sockets)

    await waitFor('둘 다 쌓였다', async () => (await logTexts(pageId, '가')) && (await logTexts(pageId, '나')))
    assert.equal(atOpen, null, '전제: 다시 열리는 순간에 둘째를 쳤다')
    assert.equal(await logLength(pageId), before + 1, '둘 다 다시 붙은 연결의 SyncStep2 한 행으로 갔다')
    assert.deepEqual(me.discarded, [], '문서를 버렸다')
    await waitFor('확인되어 지웠다', () => store.entries.size === 0)
    assert.equal(textOf(me.doc(), pageId), '가나앞원문')
  })
})

// ── ⑫ 사본의 연결 (embed · SB-2 · SB-3) ───────────────────────────────

describe('⑫ 동기화 블록 사본의 연결 (embed · SB-2 · SB-3 · SY7 · SY8)', () => {
  test('★ A 를 고칠 수 있으면 쓸 수 있게 받고(모드 edit) · 쓴 것은 확인받아 쌓이고 퍼진다 · A 의 편집을 곧바로 받는다 · presence(AW-2) · 보존본이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    const records: Map<string, boolean>[] = []
    const running = await startServer(t, { presenceStore: { record: (_page, viewers) => void records.push(new Map(viewers)) } })
    // 같은 사람이 A 를 연 탭의 보존본 — embed 는 읽지도 쓰지도 지우지도 않는다
    const store = memoryPendingEditStore()
    const key = `${member.userId}:${pageId}`
    const kept = new Uint8Array([1, 2, 3])
    await store.write(key, kept)

    const embed = await open(t, running, member, { workspaceId, pageId }, store, { offline: false }, { embed: true, keepAliveMs: 50 })
    await waitFor('연결', settled(embed))
    assert.equal(embed.connection.snapshot().readOnly, false, '멤버는 A 를 고칠 수 있다 — 쓸 수 있게 받는다(SB-3)')
    await waitFor('모드 알림 edit', () => embed.connection.snapshot().mode === 'edit')

    const writer = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore())
    await waitFor('쓰는 쪽 연결', settled(writer))
    // 둘 다 자리를 싣는다 — 화면이 사본의 연결에 자리를 넘겨도 나가지 않아야 한다
    writer.connection.setPresence({ cursor: null, block_selection: [], mode: 'edit' })
    embed.connection.setPresence({ cursor: null, block_selection: [], mode: 'view' })
    edit(writer.doc(), typeAt(blockId, 'A에서 '))
    await waitFor('사본이 곧바로 받는다', () => textOf(embed.doc(), pageId) === 'A에서 원문')

    // 사본에서 쓴 것 — 확인받아 쌓이고 쓰는 쪽에 건너간다
    edit(embed.doc(), typeAt(blockId, '사본 '))
    await waitFor('쓰는 쪽이 받는다', () => textOf(writer.doc(), pageId).startsWith('사본 '))
    await embed.connection.confirm()
    assert.equal(await logTexts(pageId, '사본'), true, '서버 로그에 쌓였다')
    assert.equal(embed.connection.snapshot().unconfirmed, false)
    await waitFor('소켓 살리기가 나갔다', () => embed.wire.sent.some((bytes) => includesText(bytes, 'keepalive-')))
    assert.equal(embed.wire.sockets.length, 1, '다시 붙지 않았다')

    assert.equal(store.entries.get(key), kept, '보존본을 건드리지 않는다')
    assert.ok(records.length > 0, '전제: 서버가 접속자를 적고 있다(쓰는 쪽)')
    assert.equal(records.some((viewers) => viewers.has(member.userId)), false, '사본을 보는 사람을 A 를 보는 사람으로 세지 않는다(AW-2)')
  })

  test('★ A 를 보기만 하면 읽기 전용으로 받고 · 문서에 무엇이 쓰여도 소켓으로 보내지 않고 · 확인받지 못한 편집은 버리고 다시 연다(보존본 없이)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId, blockId } = await fixture()
    await restrict(owner, pageId, member, 'view')
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const embed = await open(t, running, member, { workspaceId, pageId }, store, { offline: false }, { embed: true, keepAliveMs: 50 })
    await waitFor('연결', settled(embed))
    assert.equal(embed.connection.snapshot().readOnly, true)
    assert.equal(embed.connection.snapshot().mode, null, '모드 알림을 받지 않는다(읽기 전용 연결)')
    // 첫 동기화를 마쳤다 — A 의 편집이 건너온다(그 전의 쓰기는 서버의 SyncStep1 에 답하는 provider 의 SyncStep2 에 실린다 · 서버가 버린다)
    const writer = await open(t, running, owner, { workspaceId, pageId }, memoryPendingEditStore())
    await waitFor('쓰는 쪽 연결', settled(writer))
    edit(writer.doc(), typeAt(blockId, 'A '))
    await waitFor('사본이 받는다', () => textOf(embed.doc(), pageId) === 'A 원문')

    // 화면은 쓰기 길 없이 묶으므로 이런 쓰기는 없다 — 생겨도 나가지 않고, 서버가 확인하지 않아 버리고 다시 연다
    edit(embed.doc(), typeAt(blockId, '몰래 '))
    await waitFor('버렸다', () => embed.discarded.length > 0)
    assert.deepEqual(embed.discarded.map((d) => [d.reason, d.unconfirmed]), [['read_only', true]])
    await waitFor('다시 열었다', settled(embed))
    assert.equal(textOf(embed.doc(), pageId), 'A 원문', '새 문서에는 없다')
    assert.equal(embed.wire.sent.some((bytes) => includesText(bytes, '몰래')), false, '소켓으로 나가지 않았다')
    assert.equal(await logTexts(pageId, '몰래'), false, '서버 로그에 없다')
    assert.equal(store.entries.size, 0, '보존본에 쓰지 않는다')
  })

  test('★ 볼 수 없게 되면 not_found 로 닫는다 — A 의 보존본은 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member, pageId } = await fixture()
    const running = await startServer(t)
    const store = memoryPendingEditStore()
    const key = `${member.userId}:${pageId}`
    await store.write(key, new Uint8Array([9]))
    const embed = await open(t, running, member, { workspaceId, pageId }, store, { offline: false }, { embed: true })
    await waitFor('연결', settled(embed))

    assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
    await waitFor('닫았다', () => embed.connection.snapshot().closed === 'not_found')
    assert.equal(store.entries.size, 1, 'embed 의 닫힘은 그 페이지의 보존본을 지우지 않는다')
    assert.deepEqual(embed.discarded.map((d) => [d.reason, d.unconfirmed]), [['not_found', false]])
  })
})
