/**
 * 잠금 순서 규칙의 병행 검사 — 휴지통 · 이동 · 본문 투영이 서로 교착하지 않는다 (LK-1 · 80번 트랙)
 *
 * 규칙(`trash.ts` · `body-write.ts` · `move-page.ts`): 한 명령이 잡는 행은 **조상 → 자손**(본문 페이지 → 그 아래의 대상 · 옮길 행) 순서로
 * 잡는다. 어느 명령이든 이 순서를 어기면 다른 명령과 서로를 기다려 PostgreSQL 이 한쪽을 `40P01 deadlock_detected` 로 죽인다 — 사용자는
 * "저장하지 못했다" 를 본다.
 *
 * 겹침은 **한 연결이 첫 잠금을 쥔 채 멈추게** 해 만든다(`group-race.db.test.ts` — PG-1 과 같은 방식). 멈춘 쪽은 규칙대로 도는 다른 명령의
 * 앞부분이다: "본문 페이지 P 를 잡고 그 아래 C 를 잡는" `trashPage(C)` · `appendDocUpdate(P)` · `createPage(P 아래)` 의 순서 그대로다.
 * 실제 명령이 `pg_blocking_pids` 로 그 연결을 기다리는 것을 확인한 뒤 멈춘 쪽을 이어 간다 — 교착이면 한쪽이 `40P01` 로 끝난다.
 *
 *   ① 부모 버리기 — 서브트리를 버리는 명령이 자손 페이지를 물리 순서로 잡으면 (C 먼저 · P 나중) `trashPage(C)` 와 어긋난다
 *   ② 이동의 두 본문 — 옛 자리 · 새 자리의 본문 페이지를 id 순으로만 잡으면 (새 자리가 옛 자리의 자손일 때) `trashPage(새 자리)` 와 어긋난다
 *   ③ 이동의 서브트리 — 자손 행을 물리 순서로 잡으면 (D 먼저 · Y 나중) 그 서브트리 안 페이지의 투영과 어긋난다
 *   ④ 아래의 무게이트 시험들은 같은 쌍을 실제 명령끼리 동시에 부른다 — 불변식(트리 · 본문 참조 · `trash_root_id`)과 `40P01` 없음
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'
import * as Y from 'yjs'

import { loadDocState } from '../collab/doc-store.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query, queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import type { BlockId } from '../ids.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { appendDocUpdate } from './body-write.ts'
import { movePage } from './move-page.ts'
import { createPage, titleFromPlainText } from './page.ts'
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
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

/** 시험마다 새 워크스페이스 — 다른 시험 · 다른 파일과 행을 섞지 않는다. */
const fresh = (): Promise<Fixture> => makeFixture()

const mk = async (fx: Fixture, title: string, parent?: string): Promise<string> =>
  (await createPage(fx.owner.ctx, { parentPageId: parent as BlockId | undefined, title: titleFromPlainText(title) })).id

const codeOf = (e: unknown): string => (e as { code?: string })?.code ?? (e as Error)?.message ?? String(e)

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string }

/** 명령을 끝까지 기다려 성공 · 실패(코드)를 돌려준다 — 던지지 않는다. */
async function settle(run: Promise<unknown>): Promise<Outcome> {
  try {
    await run
    return { ok: true }
  } catch (e) {
    return { ok: false, code: codeOf(e) }
  }
}

type Held = {
  readonly pid: number
  /** 멈춘 연결을 이어 `then` 의 행을 잡는다. */
  proceed(): void
  /** 끝났을 때의 결과 — 교착이면 `40P01`. */
  readonly outcome: Promise<Outcome>
}

/**
 * 트랜잭션 하나를 열어 `first` 의 행을 차례로 `FOR UPDATE` 로 잡은 채 멈춘다. `proceed()` 가 불리면 `then` 의 행을 잡고 커밋한다.
 * 그 연결에만 `lock_timeout` 을 둔다 — 시험이 영원히 걸리지 않는다.
 */
async function holdLocks(first: readonly string[], then: readonly string[]): Promise<Held> {
  let proceed!: () => void
  const gate = new Promise<void>((resolve) => (proceed = resolve))
  let started!: (pid: number) => void
  let failed!: (e: unknown) => void
  const ready = new Promise<number>((resolve, reject) => {
    started = resolve
    failed = reject
  })
  const outcome = settle(
    withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '20s'`)
      for (const id of first) await tx.query(`SELECT id FROM block WHERE id = $1 FOR UPDATE`, [id])
      const row = await tx.queryOne<{ pid: number }>(`SELECT pg_backend_pid() AS pid`)
      started(row.pid)
      await gate
      for (const id of then) await tx.query(`SELECT id FROM block WHERE id = $1 FOR UPDATE`, [id])
    }),
  ).then((o) => {
    if (!o.ok) failed(new Error(o.code))
    return o
  })
  const pid = await ready
  return { pid, proceed, outcome }
}

/** 어떤 연결이 `pid` 의 잠금을 기다리는 중인가 — 상한 있는 폴링(`pg_blocking_pids`). */
async function untilBlockedBy(pid: number): Promise<void> {
  const waiting = async (): Promise<number> =>
    (
      await queryOne<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))`,
        [pid],
      )
    ).n
  const end = Date.now() + 8000
  while (Date.now() < end && (await waiting()) === 0) await new Promise((r) => setTimeout(r, 25))
  assert.ok((await waiting()) > 0, '실제 명령이 멈춘 연결의 잠금을 기다린다(pg_locks)')
}

const physical = async (id: string): Promise<[number, number]> => {
  const row = await queryOne<{ c: string }>(`SELECT ctid::text AS c FROM block WHERE id = $1`, [id])
  const [block, offset] = row.c.slice(1, -1).split(',').map(Number)
  return [block, offset]
}

/**
 * 행을 **새 튜플로** 다시 쓴다 — 색인된 열(`perm_scope_id`)을 바꿨다가 되돌린다. 값만 같은 `UPDATE` 는 HOT 라 색인이 옛 튜플의 자리를 가리켜
 * 물리 순서가 안 바뀐다. 둘 다 바뀌어야 색인 항목이 새 튜플을 가리킨다.
 */
async function rewrite(id: string): Promise<void> {
  const row = await queryOne<{ s: string }>(`SELECT perm_scope_id AS s FROM block WHERE id = $1`, [id])
  await query(`UPDATE block SET perm_scope_id = gen_random_uuid() WHERE id = $1`, [id])
  await query(`UPDATE block SET perm_scope_id = $2 WHERE id = $1`, [id, row.s])
}

/** `first` 의 튜플이 `second` 보다 물리적으로 앞에 오게 한다 — 서브트리를 갱신하는 문장은 물리 순서로 행을 잡는다. */
async function placeBefore(first: string, second: string): Promise<void> {
  let last = ''
  for (let i = 0; i < 40; i += 1) {
    const [a, b] = [await physical(first), await physical(second)]
    if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) return
    last = `${a} / ${b}`
    // 뒤에 와야 할 쪽을 다시 쓰면 보통 가장 새 쪽(뒤)에 놓인다 — 안 되면 앞 쪽도 다시 쓴다
    if (i % 5 === 4) await rewrite(first)
    await rewrite(second)
  }
  throw new Error(`물리 순서를 맞추지 못했다: ${first} 가 ${second} 앞에 오지 않는다 (${last})`)
}

const rowOf = (id: string) =>
  queryOne<{ lifecycle: string; trash_root_id: string | null; parent_id: string; ancestor_path: string[] }>(
    `SELECT lifecycle::text AS lifecycle, trash_root_id, parent_id, ancestor_path FROM block WHERE id = $1`,
    [id],
  )

async function ydocOf(fx: Fixture, pageId: string): Promise<Y.Doc> {
  const state = await loadDocState(fx.owner.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  return state.value.ydoc
}

const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)] })

/** 본문이 있는 페이지 — 본문 저장이 Y.Doc 까지 만든다. */
async function pageWithBody(fx: Fixture, title: string, parent?: string): Promise<string> {
  const id = await mk(fx, title, parent)
  const saved = await savePageBody(fx.owner.ctx, id as BlockId, { blocks: [para(`${title} 본문`)] })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  return id
}

/** 참여자가 본문에서 그 하위 페이지의 참조 노드를 지운 update. */
function removingRef(base: Y.Doc, childId: string, clientId: number): Uint8Array {
  const client = peer(base, clientId)
  edit(client, (tr: Transaction, doc: PmNode) => {
    const { pos, node } = findBlock(doc, childId)
    tr.delete(pos, pos + node.nodeSize)
  })
  return changesSince(client, base)
}

const noDeadlock = (label: string, ...outcomes: Outcome[]): void => {
  for (const o of outcomes) assert.ok(o.ok || o.code !== '40P01', `${label}: 교착이 났다(40P01) — ${JSON.stringify(outcomes)}`)
}

const TEST_TIMEOUT = { timeout: 60_000 }

// ── 게이트로 겹친다 ───────────────────────────────────────────────────

describe('LK-1 잠금 순서 — 규칙대로 도는 명령의 앞부분과 겹친다', () => {
  test('★ ① 부모를 버리는 명령은 자손 페이지를 조상 먼저 잡는다 — 하위 페이지를 버리는 명령(본문 P → 대상 C)과 교착하지 않는다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    const g = await mk(fx, '① 조부모')
    const p = await mk(fx, '① 부모', g)
    const c = await mk(fx, '① 자식', p)
    // 서브트리를 갱신하는 문장은 물리 순서로 행을 잡는다 — 자식이 부모보다 먼저 오게 한다(부모의 본문이 저장되면 그렇게 된다)
    await placeBefore(c, p)

    // 멈춘 쪽: `trashPage(c)` 의 앞부분 — 본문을 가진 페이지 p 를 잡고 대상 c 를 잡으러 간다
    const held = await holdLocks([p], [c])
    let real: Promise<Outcome>
    try {
      real = settle(trashPage(fx.owner.ctx, g as BlockId))
      await untilBlockedBy(held.pid)
    } finally {
      held.proceed()
    }
    const [trashing, holder] = [await real, await held.outcome]
    noDeadlock('부모 버리기 ‖ 자식 버리기', trashing, holder)
    assert.deepEqual(trashing, { ok: true })
    for (const id of [g, p, c]) {
      const row = await rowOf(id)
      assert.equal(row.lifecycle, 'trashed', id)
      assert.equal(row.trash_root_id, g, `${id} 의 삭제 루트`)
    }
  })

  test('★ ② 이동은 옛 자리 · 새 자리의 본문 페이지를 조상 먼저 잡는다 — 새 자리가 옛 자리의 자손이면 id 가 작아도 그 부모가 먼저다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    // 새 자리 q 의 id 가 p 보다 작아야 id 순 잠금이 자손을 먼저 잡는다 — 무작위 UUID 라 p 의 id 를 크게(c 이상) 만들고 q 를 될 때까지 만든다
    let p = await pageWithBody(fx, '② 부모')
    for (let i = 0; i < 60 && p < 'c'; i += 1) p = await pageWithBody(fx, `② 부모 ${i}`)
    assert.ok(p >= 'c', 'id 가 큰 부모를 만들었다')
    const x = await mk(fx, '② 옮길 것', p)
    let q = await mk(fx, '② 새 자리', p)
    for (let i = 0; i < 40 && !(q < p); i += 1) q = await mk(fx, `② 새 자리 ${i}`, p)
    assert.ok(q < p, 'id 가 부모보다 작은 자식을 만들었다')

    // 멈춘 쪽: `trashPage(q)` 의 앞부분 — q 의 본문 페이지 p 를 잡고 q 를 잡으러 간다
    const held = await holdLocks([p], [q])
    let real: Promise<Outcome>
    try {
      real = settle(movePage(fx.owner.ctx, x as BlockId, q as BlockId))
      await untilBlockedBy(held.pid)
    } finally {
      held.proceed()
    }
    const [moving, holder] = [await real, await held.outcome]
    noDeadlock('이동 ‖ 새 자리 버리기', moving, holder)
    assert.deepEqual(moving, { ok: true })
    const row = await rowOf(x)
    assert.equal(row.parent_id, q)
    assert.deepEqual(row.ancestor_path, [p, q])
    await assertBodyMatchesYDoc(fx.owner.ctx, p)
    await assertBodyMatchesYDoc(fx.owner.ctx, q)
  })

  test('★ ③ 이동은 서브트리의 행을 조상 먼저 잡는다 — 그 안의 페이지(Y → D)를 잡은 명령과 교착하지 않는다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    const x = await mk(fx, '③ 옮길 것')
    const y = await mk(fx, '③ 안의 페이지', x)
    const d = await mk(fx, '③ 안의 하위', y)
    const z = await mk(fx, '③ 새 자리')
    await placeBefore(d, y)

    // 멈춘 쪽: `trashPage(d)` · `appendDocUpdate(y)` 의 앞부분 — y 를 잡고 d 를 잡으러 간다
    const held = await holdLocks([y], [d])
    let real: Promise<Outcome>
    try {
      real = settle(movePage(fx.owner.ctx, x as BlockId, z as BlockId))
      await untilBlockedBy(held.pid)
    } finally {
      held.proceed()
    }
    const [moving, holder] = [await real, await held.outcome]
    noDeadlock('이동 ‖ 안의 페이지 버리기', moving, holder)
    assert.deepEqual(moving, { ok: true })
    assert.deepEqual((await rowOf(x)).ancestor_path, [z])
    assert.deepEqual((await rowOf(y)).ancestor_path, [z, x])
    assert.deepEqual((await rowOf(d)).ancestor_path, [z, x, y])
  })
})

// ── 게이트 없이 실제 명령끼리 ─────────────────────────────────────────

describe('LK-1 잠금 순서 — 실제 명령끼리 동시에 부른다', () => {
  test('④ 같은 부모 아래 두 자식을 동시에 버린다 — 둘 다 버려지고 부모 본문에서 참조가 빠진다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    const p = await pageWithBody(fx, '④ 부모')
    const all = [await mk(fx, '④ 가', p), await mk(fx, '④ 나', p), await mk(fx, '④ 다', p), await mk(fx, '④ 라', p)]
    const outcomes = await Promise.all(all.map((id) => settle(trashPage(fx.owner.ctx, id as BlockId))))
    noDeadlock('형제 버리기', ...outcomes)
    assert.deepEqual(outcomes, all.map(() => ({ ok: true })))
    for (const id of all) {
      const row = await rowOf(id)
      assert.equal(row.lifecycle, 'trashed')
      assert.equal(row.trash_root_id, id)
    }
    await assertBodyMatchesYDoc(fx.owner.ctx, p)
  })

  test('⑤ 부모 버리기와 자식 이동을 동시에 — 교착 없이 끝나고 트리가 맞다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    for (let round = 0; round < 4; round += 1) {
      const g = await pageWithBody(fx, `⑤ 조부모 ${round}`)
      const p = await pageWithBody(fx, `⑤ 부모 ${round}`, g)
      const c = await mk(fx, `⑤ 자식 ${round}`, p)
      const away = await mk(fx, `⑤ 새 자리 ${round}`)
      const [trashing, moving] = await Promise.all([
        settle(trashPage(fx.owner.ctx, g as BlockId)),
        settle(movePage(fx.owner.ctx, c as BlockId, away as BlockId)),
      ])
      noDeadlock('부모 버리기 ‖ 자식 이동', trashing, moving)
      // 이동은 먼저 끝났거나 버려진 뒤라 찾지 못한다 · 버리기는 늘 끝난다
      // (`codeOf` 는 오류의 `code` 를 먼저 읽는다 — `MoveError` 는 이름이 아니라 `'not_found'` 로 온다. 전에는 이름 · 문구로 견줘 버리기가 이기는 순서에서만 떨어졌다)
      assert.deepEqual(trashing, { ok: true })
      assert.ok(moving.ok || moving.code === 'not_found', JSON.stringify(moving))
      for (const id of [g, p]) assert.equal((await rowOf(id)).lifecycle, 'trashed', id)
      // 자식은 이동이 먼저면 새 자리(살아 있다) · 버리기가 먼저면 부모와 함께 버려져 있다 — 부모는 버려졌는데 자식만 살아 있는 상태는 없다
      const child = await rowOf(c)
      if (child.parent_id === p) assert.equal(child.lifecycle, 'trashed', '버려진 부모 아래에 살아 있는 자식이 남지 않는다')
      else assert.deepEqual(child.ancestor_path, [away])
    }
  })

  test('⑥ 이동 두 개를 반대 방향으로 — X → Y · Y → X 는 하나만 되고 순환이 생기지 않는다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    for (let round = 0; round < 6; round += 1) {
      const x = await pageWithBody(fx, `⑥ X ${round}`)
      const y = await pageWithBody(fx, `⑥ Y ${round}`)
      const [a, b] = await Promise.all([
        settle(movePage(fx.owner.ctx, x as BlockId, y as BlockId)),
        settle(movePage(fx.owner.ctx, y as BlockId, x as BlockId)),
      ])
      noDeadlock('X→Y ‖ Y→X', a, b)
      const [rx, ry] = [await rowOf(x), await rowOf(y)]
      assert.ok(!(rx.parent_id === y && ry.parent_id === x), '두 페이지가 서로의 부모가 되는 순환은 없다')
      assert.ok(a.ok || b.ok, `둘 다 거부되지는 않는다 — ${JSON.stringify([a, b])}`)
      await assertBodyMatchesYDoc(fx.owner.ctx, x)
      await assertBodyMatchesYDoc(fx.owner.ctx, y)
    }
  })

  test('⑦ 본문 투영(참조 지우기)과 하위 페이지 버리기를 동시에 — 둘 다 버려지고 본문이 행과 맞다', TEST_TIMEOUT, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await fresh()
    for (let round = 0; round < 4; round += 1) {
      const p = await pageWithBody(fx, `⑦ 부모 ${round}`)
      const c1 = await mk(fx, `⑦ 가 ${round}`, p)
      const c2 = await mk(fx, `⑦ 나 ${round}`, p)
      const gc = await mk(fx, `⑦ 손자 ${round}`, c2)
      const base = await ydocOf(fx, p)
      const [appending, trashing] = await Promise.all([
        settle(appendDocUpdate(fx.owner.ctx, p, removingRef(base, c1, 90 + round), { origin: 'editor' })),
        settle(trashPage(fx.owner.ctx, c2 as BlockId)),
      ])
      noDeadlock('본문 투영 ‖ 하위 페이지 버리기', appending, trashing)
      assert.deepEqual([appending, trashing], [{ ok: true }, { ok: true }])
      for (const id of [c1, c2, gc]) assert.equal((await rowOf(id)).lifecycle, 'trashed', id)
      assert.equal((await rowOf(gc)).trash_root_id, c2)
      await assertBodyMatchesYDoc(fx.owner.ctx, p)
    }
  })
})
