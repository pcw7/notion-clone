/**
 * 페이지 옮기기의 "형제 사이 자리" — 사이드바 끌기의 서버 (SD-1 · F-02-08 · F-07-16)
 *
 * 정본: 00-canonical-data-model.md 이동 절의 [보강 SD-1]
 *
 *   ① 페이지 부모 — 형제 참조 앞 · 뒤로 본문(Y.Doc)에 넣는다 · 토글 안 형제면 그 토글 안 · 사이드바 순서 · `order_key` 가 같다
 *   ② 같은 부모 안에서 순서만 — 옮기기가 아니다(활동 · 웹훅 없음 · 서브트리 경로 그대로 · 본문 쓰기 한 번)
 *   ③ 최상위(워크스페이스 직속 · teamspace · 개인) — 이웃 사이의 `order_key` · 다른 묶음의 형제는 거부
 *   ④ `invalid_position` — 형제가 맞지 않으면 어떤 까닭이든 같은 답
 *   ⑤ 권한 — 그 부모로 옮길 때와 같은 판정
 *   ⑥ 몸체의 모양(순수)
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { createApiToken } from '../api/api-token.ts'
import { createApiWebhook, verifyApiWebhook } from '../api/webhooks.ts'
import { createTeamspace } from '../workspace/teamspace.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { textRun } from '../contracts/rich-text.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { listPageTree, type PageTreeNode } from './page-tree.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { MoveError, movePage, type MoveDestination, type MovePosition } from './move-page.ts'
import { readMovePosition } from './move-http.ts'
import { savePageBody } from './save-page-body.ts'
import { trashPage } from './trash.ts'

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
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

async function team(name: string) {
  const ws = await createBareWorkspace(name)
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const mate = await joinAs(ws, await createUser('동료'), 'member')
  return { ws, boss, mate }
}

const make = (who: Actor, title: string, extra: { parentPageId?: BlockId | null; teamspaceId?: string; privateTop?: boolean } = {}) =>
  createPage(who.ctx, { title: titleFromPlainText(title), ...extra })

const before_ = (id: string): MovePosition => ({ before: asBlockId(id) })
const after_ = (id: string): MovePosition => ({ after: asBlockId(id) })

/** 부모 본문의 최상위 블록 id 순서 — 행과 Y.Doc 이 같은지도 함께 본다. */
async function bodyIds(who: Actor, pageId: string): Promise<string[]> {
  return (await assertBodyMatchesYDoc(who.ctx, pageId, pageId)).blocks.map((b) => b.id)
}

/** 부모 아래 살아 있는 페이지 행을 `order_key` 순으로. */
async function rowsUnder(parentId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM block WHERE parent_id = $1 AND type = 'page' AND lifecycle = 'live' ORDER BY order_key, id`,
    [parentId],
  )
  return rows.map((r) => r.id)
}

/** 사이드바(`listPageTree`)가 그리는 순서 — 지정한 id 만 남긴다. */
function treeOrder(nodes: readonly PageTreeNode[], only: readonly string[]): string[] {
  return nodes.map((n) => n.id as string).filter((id) => only.includes(id))
}

const movedActivity = async (pageId: string) =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM activity_event WHERE page_id = $1 AND type = 'page.moved'`, [pageId]))[0]!.n)

const bodyWrites = async (pageId: string) =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [pageId]))[0]!.n)

async function subscribe(who: Actor): Promise<string> {
  const token = await createApiToken(who.ctx, { name: `자리 ${randomUUID().slice(0, 6)}` })
  if (!token.ok) throw new Error(`토큰: ${token.reason}`)
  const got: string[] = []
  const made = await createApiWebhook(
    who.ctx,
    token.value.summary.id,
    { url: 'https://hooks.example.com/notion/position', eventTypes: ['page.moved'] },
    { send: async (_url, json) => (got.push(json), { ok: true, status: 200 }) },
  )
  if (!made.ok) throw new Error(`구독: ${made.reason}`)
  const secret = (JSON.parse(got[0]!) as { verification_token: string }).verification_token
  const verified = await verifyApiWebhook(who.ctx, token.value.summary.id, made.value.id, secret)
  if (!verified.ok) throw new Error(`확인: ${verified.reason}`)
  return made.value.id
}

const webhookMoves = async (subscriptionId: string, entityId: string) =>
  Number(
    (
      await query<{ n: string }>(
        `SELECT count(*) AS n FROM api_webhook_event WHERE subscription_id = $1 AND entity_id = $2 AND type = 'page.moved'`,
        [subscriptionId, entityId],
      )
    )[0]!.n,
  )

async function rejectsInvalidPosition(who: Actor, pageId: BlockId, destination: MoveDestination, position: MovePosition, label: string) {
  await assert.rejects(
    () => movePage(who.ctx, pageId, destination, position),
    (e: unknown) => e instanceof MoveError && e.code === 'invalid_position',
    label,
  )
}

// ── ① 페이지 부모 ────────────────────────────────────────────────────

describe('movePage position — 페이지 부모', () => {
  test('★ before · after 로 넣으면 부모 본문의 참조 순서 · order_key · 사이드바 순서가 그 자리다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 본문')
    const parent = await make(boss, '부모')
    const a = await make(boss, 'a', { parentPageId: parent.id })
    const b = await make(boss, 'b', { parentPageId: parent.id })
    const c = await make(boss, 'c', { parentPageId: parent.id })
    const x = await make(boss, 'x')
    const y = await make(boss, 'y')
    const z = await make(boss, 'z')

    const r1 = await movePage(boss.ctx, x.id, parent.id, before_(b.id))
    assert.equal(r1.noop, false)
    assert.deepEqual(await bodyIds(boss, parent.id), [a.id, x.id, b.id, c.id], 'before')
    await movePage(boss.ctx, y.id, parent.id, after_(c.id))
    assert.deepEqual(await bodyIds(boss, parent.id), [a.id, x.id, b.id, c.id, y.id], 'after 맨 뒤')
    await movePage(boss.ctx, z.id, parent.id, before_(a.id))
    const expected = [z.id, a.id, x.id, b.id, c.id, y.id]
    assert.deepEqual(await bodyIds(boss, parent.id), expected, 'before 맨 앞')

    assert.deepEqual(await rowsUnder(parent.id), expected, 'order_key 가 본문 순서와 다르다')
    const node = (await listPageTree(boss.ctx)).find((n) => n.id === parent.id)
    assert.deepEqual(node?.children.map((n) => n.id), expected, '사이드바 순서가 다르다')
  })

  test('★ 형제 참조가 토글 안이면 그 토글 안 그 자리다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 토글')
    const parent = await make(boss, '부모')
    const inside1 = await make(boss, 'in1', { parentPageId: parent.id })
    const inside2 = await make(boss, 'in2', { parentPageId: parent.id })
    const outside = await make(boss, 'out', { parentPageId: parent.id })
    const toggleId = randomUUID()
    assert.ok(
      (await savePageBody(boss.ctx, parent.id, {
        blocks: [
          {
            id: toggleId,
            type: 'toggle',
            title: [textRun('토글')],
            children: [
              { id: inside1.id, type: 'page', title: [] },
              { id: inside2.id, type: 'page', title: [] },
            ],
          },
          { id: outside.id, type: 'page', title: [] },
        ],
      })).ok,
    )
    const x = await make(boss, 'x')

    await movePage(boss.ctx, x.id, parent.id, before_(inside2.id))
    const doc = await assertBodyMatchesYDoc(boss.ctx, parent.id, '부모')
    assert.deepEqual(
      doc.blocks.map((b) => [b.id, (b.children ?? []).map((c) => c.id)]),
      [[toggleId, [inside1.id, x.id, inside2.id]], [outside.id, []]],
    )
    const [row] = await query<{ parent_id: string }>(`SELECT parent_id FROM block WHERE id = $1`, [x.id])
    assert.equal(row!.parent_id, toggleId, '실제 부모는 토글이다')
    // 토글 이름공간 안의 order_key 가 본문 순서다. (사이드바가 토글 안 · 밖 형제를 섞을 때의 순서는 `buildPageTree` 의 알려진 한계다.)
    const [inToggle] = await Promise.all([
      query<{ id: string }>(`SELECT id FROM block WHERE parent_id = $1 AND type = 'page' ORDER BY order_key`, [toggleId]),
    ])
    assert.deepEqual(inToggle.map((r) => r.id), [inside1.id, x.id, inside2.id])
    const node = (await listPageTree(boss.ctx)).find((n) => n.id === parent.id)
    assert.deepEqual(new Set(node?.children.map((n) => n.id)), new Set([inside1.id, x.id, inside2.id, outside.id]), '사이드바는 넷을 한 줄에 그린다')
  })

  test('다른 부모에서 옮기며 자리를 지정하면 옛 부모 본문에서는 빠진다 · 활동은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 다른 부모')
    const from = await make(boss, '옛 부모')
    const to = await make(boss, '새 부모')
    const moving = await make(boss, '옮길 것', { parentPageId: from.id })
    const keep = await make(boss, '남는 것', { parentPageId: from.id })
    const t1 = await make(boss, 't1', { parentPageId: to.id })
    const t2 = await make(boss, 't2', { parentPageId: to.id })

    await movePage(boss.ctx, moving.id, to.id, after_(t1.id))
    assert.deepEqual(await bodyIds(boss, to.id), [t1.id, moving.id, t2.id])
    assert.deepEqual(await bodyIds(boss, from.id), [keep.id])
    assert.equal(await movedActivity(moving.id), 1)
  })
})

// ── ② 같은 부모 안에서 순서만 ──────────────────────────────────────────

describe('movePage position — 같은 부모 안에서 순서만', () => {
  test('★ 본문 부모 — 옮기기가 아니다: 활동 · 웹훅 없음 · 서브트리 경로 그대로 · 본문 쓰기 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 같은 부모')
    const hook = await subscribe(boss)
    const parent = await make(boss, '부모')
    const a = await make(boss, 'a', { parentPageId: parent.id })
    const b = await make(boss, 'b', { parentPageId: parent.id })
    const c = await make(boss, 'c', { parentPageId: parent.id })
    const grand = await make(boss, '손자', { parentPageId: c.id })
    await bodyIds(boss, parent.id) // 본문이 Y.Doc 으로 옮겨진 뒤의 쓰기 수를 센다
    const pathBefore = (await query<{ ancestor_path: string[] }>(`SELECT ancestor_path FROM block WHERE id = $1`, [grand.id]))[0]!.ancestor_path
    const activity = await movedActivity(c.id)
    const hooks = await webhookMoves(hook, c.id)
    const writes = await bodyWrites(parent.id)

    const result = await movePage(boss.ctx, c.id, parent.id, before_(a.id))
    assert.equal(result.noop, false)
    assert.equal(result.movedDescendants, 0)
    assert.deepEqual(await bodyIds(boss, parent.id), [c.id, a.id, b.id])
    assert.deepEqual(await rowsUnder(parent.id), [c.id, a.id, b.id])

    assert.equal(await movedActivity(c.id), activity, '순서만 바꿨는데 page.moved 활동이 남았다')
    assert.equal(await webhookMoves(hook, c.id), hooks, '순서만 바꿨는데 page.moved 웹훅이 남았다')
    assert.equal(await bodyWrites(parent.id), writes + 1, '본문 쓰기가 한 번이 아니다')
    const pathAfter = (await query<{ ancestor_path: string[] }>(`SELECT ancestor_path FROM block WHERE id = $1`, [grand.id]))[0]!.ancestor_path
    assert.deepEqual(pathAfter, pathBefore, '서브트리 경로가 바뀌었다')

    // 진짜 옮기기는 둘 다 남는다 — 위 단언이 비어 있는 시험이 아니다.
    const other = await make(boss, '다른 부모')
    await movePage(boss.ctx, c.id, other.id)
    assert.equal(await movedActivity(c.id), activity + 1)
    assert.equal(await webhookMoves(hook, c.id), hooks + 1)
  })

  test('최상위(워크스페이스 직속) — order_key 만 바뀐다 · 활동 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 최상위 같은 부모')
    const a = await make(boss, 'a')
    const b = await make(boss, 'b')
    const c = await make(boss, 'c')
    const ids = [a.id as string, b.id as string, c.id as string]
    const activity = await movedActivity(c.id)

    const result = await movePage(boss.ctx, c.id, null, before_(b.id))
    assert.equal(result.noop, false)
    assert.deepEqual(treeOrder(await listPageTree(boss.ctx), ids), [a.id, c.id, b.id])
    await movePage(boss.ctx, a.id, null, after_(b.id))
    assert.deepEqual(treeOrder(await listPageTree(boss.ctx), ids), [c.id, b.id, a.id])
    assert.equal(await movedActivity(c.id), activity)
  })

  test('형제가 자기 자신이면 그 자리 그대로(noop) — 다른 부모의 자기 자신은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 자기 자신')
    const parent = await make(boss, '부모')
    const a = await make(boss, 'a', { parentPageId: parent.id })
    const b = await make(boss, 'b', { parentPageId: parent.id })
    const before = await bodyIds(boss, parent.id)
    const writes = await bodyWrites(parent.id)

    const result = await movePage(boss.ctx, a.id, parent.id, after_(a.id))
    assert.equal(result.noop, true)
    assert.deepEqual(await bodyIds(boss, parent.id), before)
    assert.equal(await bodyWrites(parent.id), writes)
    const top = await make(boss, '최상위')
    assert.equal((await movePage(boss.ctx, top.id, null, before_(top.id))).noop, true)
    await rejectsInvalidPosition(boss, b.id, null, before_(b.id), '부모가 다른 자기 자신')
  })
})

// ── ③ 최상위 ─────────────────────────────────────────────────────────

describe('movePage position — 최상위', () => {
  test('★ 워크스페이스 직속 · teamspace · 개인 — before · after 가 이웃 사이의 order_key 다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 최상위')
    const ts = await createTeamspace(boss.ctx, { name: '팀' })
    assert.ok(ts.ok)
    if (!ts.ok) return
    const other = await createTeamspace(boss.ctx, { name: '다른 팀' })
    assert.ok(other.ok)
    if (!other.ok) return

    // 워크스페이스 직속
    const w1 = await make(boss, 'w1')
    const w2 = await make(boss, 'w2')
    const wChild = await make(boss, 'w-child', { parentPageId: w1.id })
    await movePage(boss.ctx, wChild.id, null, before_(w2.id))
    await movePage(boss.ctx, w1.id, null, after_(w2.id))
    assert.deepEqual(treeOrder(await listPageTree(boss.ctx), [w1.id, w2.id, wChild.id]), [wChild.id, w2.id, w1.id])

    // teamspace
    const t1 = await make(boss, 't1', { teamspaceId: ts.value.id })
    const t2 = await make(boss, 't2', { teamspaceId: ts.value.id })
    const fromWs = await make(boss, '옮겨 올 것')
    await movePage(boss.ctx, fromWs.id, { teamspaceId: ts.value.id }, before_(t2.id))
    await movePage(boss.ctx, t2.id, { teamspaceId: ts.value.id }, before_(t1.id))
    const inTeam = (await listPageTree(boss.ctx)).filter((n) => n.teamspaceId === ts.value.id)
    // [t1, t2] → fromWs 를 t2 앞에 → [t1, fromWs, t2] → t2 를 t1 앞에 → [t2, t1, fromWs]
    assert.deepEqual(treeOrder(inTeam, [t1.id, t2.id, fromWs.id]), [t2.id, t1.id, fromWs.id])

    // 개인 — 내 개인 최상위끼리(워크스페이스 직속 · 남의 개인과 한 줄이 아니다)
    const p1 = await make(boss, 'p1', { privateTop: true })
    const p2 = await make(boss, 'p2', { privateTop: true })
    const toPrivate = await make(boss, '개인으로')
    await movePage(boss.ctx, toPrivate.id, { privateTop: true }, before_(p2.id))
    await movePage(boss.ctx, p2.id, { privateTop: true }, before_(p1.id))
    const mine = (await listPageTree(boss.ctx)).filter((n) => n.rootKind === 'private_mine')
    // [p1, p2] → toPrivate 를 p2 앞에 → [p1, toPrivate, p2] → p2 를 p1 앞에 → [p2, p1, toPrivate]
    assert.deepEqual(treeOrder(mine, [p1.id, p2.id, toPrivate.id]), [p2.id, p1.id, toPrivate.id])
  })

  test('★ 다른 묶음의 페이지를 형제로 주면 invalid_position — 다른 teamspace · 개인 ↔ 공용 · 남의 개인', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await team('자리 묶음')
    const a = await createTeamspace(boss.ctx, { name: 'A' })
    const b = await createTeamspace(boss.ctx, { name: 'B' })
    assert.ok(a.ok && b.ok)
    if (!a.ok || !b.ok) return
    const inA = await make(boss, 'A 의 것', { teamspaceId: a.value.id })
    const inB = await make(boss, 'B 의 것', { teamspaceId: b.value.id })
    const shared = await make(boss, '공용')
    const mine = await make(boss, '내 개인', { privateTop: true })
    const theirs = await make(mate, '남의 개인', { privateTop: true })
    const mover = await make(boss, '옮길 것')

    await rejectsInvalidPosition(boss, mover.id, { teamspaceId: a.value.id }, before_(inB.id), '다른 teamspace 의 형제')
    await rejectsInvalidPosition(boss, mover.id, { teamspaceId: a.value.id }, before_(shared.id), 'teamspace 에 공용 형제')
    await rejectsInvalidPosition(boss, mover.id, null, before_(inA.id), '공용에 teamspace 형제')
    await rejectsInvalidPosition(boss, mover.id, null, before_(mine.id), '공용에 내 개인 형제')
    await rejectsInvalidPosition(boss, mover.id, { privateTop: true }, before_(shared.id), '개인에 공용 형제')
    await rejectsInvalidPosition(boss, mover.id, { privateTop: true }, before_(theirs.id), '개인에 남의 개인 형제')
    const [row] = await query<{ parent_type: string }>(`SELECT parent_type FROM block WHERE id = $1`, [mover.id])
    assert.equal(row!.parent_type, 'workspace', '거부됐는데 자리가 바뀌었다')
    assert.equal((await query<{ owner_user_id: string | null }>(`SELECT owner_user_id FROM block WHERE id = $1`, [mover.id]))[0]!.owner_user_id, null)
  })

  test('최상위 키 — 휴지통 · 남의 개인 행의 키와 겹치지 않는다(숨은 행까지 이웃으로 본다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await team('자리 숨은 형제')
    const first = await make(boss, '첫째')
    const hidden = await make(mate, '남의 개인', { privateTop: true }) // 같은 parent_id 의 보이지 않는 행
    const trashed = await make(boss, '휴지통')
    assert.ok((await trashPage(boss.ctx, trashed.id)).ok !== false)
    const last = await make(boss, '끝')
    const mover = await make(boss, '옮길 것')
    for (let i = 0; i < 5; i += 1) await movePage(boss.ctx, mover.id, null, after_(first.id))
    const keys = await query<{ id: string; order_key: string }>(
      `SELECT id, order_key FROM block WHERE parent_id = $1 AND type = 'page' ORDER BY order_key`,
      [boss.ctx.workspaceId],
    )
    assert.equal(new Set(keys.map((k) => k.order_key)).size, keys.length, '같은 키가 둘이다')
    const order = keys.map((k) => k.id)
    assert.ok(order.indexOf(mover.id) > order.indexOf(first.id), '첫째 뒤가 아니다')
    assert.ok(order.includes(hidden.id) && order.includes(trashed.id), '숨은 행이 없다 — 시험이 비었다')
    assert.deepEqual(treeOrder(await listPageTree(boss.ctx), [first.id, mover.id, last.id]), [first.id, mover.id, last.id])
  })
})

// ── ④ invalid_position ───────────────────────────────────────────────

describe('movePage position — invalid_position', () => {
  test('★ 다른 부모 · 다른 워크스페이스 · 휴지통 · 없는 id 가 같은 답이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await team('자리 거부')
    const foreign = await team('다른 워크스페이스')
    const parent = await make(boss, '부모')
    const otherParent = await make(boss, '다른 부모')
    const mover = await make(boss, '옮길 것')
    const inOther = await make(boss, '다른 부모의 것', { parentPageId: otherParent.id })
    const inForeign = await make(foreign.boss, '남의 워크스페이스')
    const gone = await make(boss, '휴지통', { parentPageId: parent.id })
    assert.ok((await trashPage(boss.ctx, gone.id)).ok !== false)
    const body = await make(boss, '자식', { parentPageId: parent.id })
    const writes = await bodyWrites(parent.id)

    const messages = new Set<string>()
    for (const [label, sibling] of [
      ['다른 부모', inOther.id],
      ['다른 워크스페이스', inForeign.id],
      ['휴지통', gone.id],
      ['없는 id', randomUUID()],
    ] as const) {
      try {
        await movePage(boss.ctx, mover.id, parent.id, before_(sibling))
        assert.fail(`${label}: 거부되지 않았다`)
      } catch (e) {
        assert.ok(e instanceof MoveError && e.code === 'invalid_position', `${label}: ${String(e)}`)
        messages.add(e.message)
      }
    }
    assert.equal(messages.size, 1, '까닭마다 말이 다르면 있는지를 알려 준다')
    const [row] = await query<{ parent_id: string }>(`SELECT parent_id FROM block WHERE id = $1`, [mover.id])
    assert.equal(row!.parent_id, boss.ctx.workspaceId, '거부됐는데 자리가 바뀌었다')
    assert.equal(await bodyWrites(parent.id), writes, '거부됐는데 본문이 쓰였다')
    assert.deepEqual(await bodyIds(boss, parent.id), [body.id])
    // 같은 부모 안의 순서 바꾸기도 같다
    await rejectsInvalidPosition(boss, body.id, parent.id, before_(inOther.id), '같은 부모 · 다른 부모의 형제')
  })
})

// ── ⑤ 권한 ──────────────────────────────────────────────────────────

describe('movePage position — 권한', () => {
  test('★ 그 부모를 고칠 수 없는 사람은 순서만 바꾸기도 거부 — 지금 이동의 거부 사유 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await team('자리 권한')
    const parent = await make(boss, '부모')
    const a = await make(boss, 'a', { parentPageId: parent.id })
    const b = await make(boss, 'b', { parentPageId: parent.id })
    // 부모를 나(대표)와 보기만 주는 동료로 좁힌다 — 워크스페이스 전원의 부여를 거둔다.
    assert.equal((await grantAccess(boss.ctx, parent.id, { type: 'user', id: boss.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(boss.ctx, parent.id, { type: 'workspace_everyone' })).ok, true)
    assert.equal((await grantAccess(boss.ctx, parent.id, { type: 'user', id: mate.userId }, 'view')).ok, true)
    const before = await bodyIds(boss, parent.id)

    // 보기만 — 옮길 페이지를 바꿀 수 없다
    await assert.rejects(
      () => movePage(mate.ctx, b.id, parent.id, before_(a.id)),
      (e: unknown) => e instanceof MoveError && e.code === 'forbidden',
    )
    // 옮길 페이지는 고칠 수 있지만 그 부모에 하위 페이지를 둘 수 없다
    const granted = await grantAccess(boss.ctx, b.id, { type: 'user', id: mate.userId }, 'edit')
    assert.equal(granted.ok, true, JSON.stringify(granted))
    await assert.rejects(
      () => movePage(mate.ctx, b.id, parent.id, before_(a.id)),
      (e: unknown) => e instanceof MoveError && e.code === 'target_not_found',
    )
    assert.deepEqual(await bodyIds(boss, parent.id), before, '거부됐는데 본문이 바뀌었다')
  })
})

// ── ⑥ 몸체의 모양 ────────────────────────────────────────────────────

describe('readMovePosition — 몸체', () => {
  const id1 = randomUUID()
  const id2 = randomUUID()
  const bad = async (raw: unknown) => {
    const read = readMovePosition(raw)
    assert.equal(read.ok, false, JSON.stringify(raw))
    if (read.ok) return
    assert.equal(read.response.status, 400)
    assert.deepEqual(await read.response.json(), { error: 'invalid_position' })
  }

  test('없으면 끝 · before · after 하나만', () => {
    assert.deepEqual(readMovePosition({}), { ok: true, position: undefined })
    assert.deepEqual(readMovePosition(null), { ok: true, position: undefined })
    assert.deepEqual(readMovePosition({ position: null }), { ok: true, position: undefined })
    assert.deepEqual(readMovePosition({ position: { before: id1 } }), { ok: true, position: { before: id1 } })
    assert.deepEqual(readMovePosition({ position: { after: id2 } }), { ok: true, position: { after: id2 } })
  })

  test('모양이 틀리면 400 — 둘 다 · 아무것도 · uuid 아님 · 객체 아님 · 모르는 키', async () => {
    await bad({ position: { before: id1, after: id2 } })
    await bad({ position: {} })
    await bad({ position: { before: 'nope' } })
    await bad({ position: { after: 7 } })
    await bad({ position: 'before' })
    await bad({ position: [id1] })
    await bad({ position: { before: id1, extra: true } })
  })
})
