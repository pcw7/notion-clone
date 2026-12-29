/**
 * 고른 행 · 카드를 함께 옮기기 — MR-3 (F-04-01 · F-04-02 · F-04-03, DB 필요)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-3]
 *
 *   ① ★ 차례 — 떨어진 셋이 보낸 차례로 모인다(자리 없던 행이 섞여도) · 정렬이면 `sorted` · 앞 행이 고른 것 안이면 거부
 *   ② ★ 전부 아니면 전무 — 다른 소스의 행 · 볼 수 없는 행(나만 보는 뷰) · 잠긴 행이 섞이면 아무것도 안 바뀐다 · 상한 · 겹친 id
 *   ③ ★ 보드 — 두 열에서 모은다(이미 그 열에 있던 행은 셀을 쓰지 않는다 — 버전이 그대로) · 자동화는 값이 바뀐 행마다 한 번
 *   ④ ★ 다중 선택 — 끈 열에 서 있으면 그 값을 빼고 더한다 · 없으면 더하기만 · 가로줄은 두 축
 *   ⑤ 겹친 두 요청이 반대 차례로 와도 교착하지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query, queryOne } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { asBlockId } from '../ids.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import type { MvpPropertyType } from './property-types.ts'
import { createRow, updateCells } from './row.ts'
import { createView, updateView } from './view.ts'
import { queryRows } from './query.ts'
import { queryGroups } from './group.ts'
import { moveRows } from './group-move.ts'
import { moveViewRows } from './row-order.ts'
import { MAX_BULK_ROWS } from './limits.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('동료'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string; issues?: readonly unknown[] }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? `${r.reason} ${JSON.stringify(r.issues ?? '')}` : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}
const reasonOf = (r: { ok: true } | { ok: false; reason: string }) => (r.ok ? 'ok' : r.reason)

async function table(name: string) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const names = new Map<string, string>()
  const prop = async (n: string, type: MvpPropertyType): Promise<string> =>
    unwrap(await addProperty(fx.owner.ctx, ds, { name: n, type })).properties.find((p) => p.name === n)!.id
  const optionsOf = async (propertyId: string, n: number): Promise<string[]> => {
    const ids = Array.from({ length: n }, () => randomUUID())
    for (const [i, id] of ids.entries()) {
      await query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, $3, 'blue', $4)`, [
        id,
        propertyId,
        `옵션 ${i}`,
        `a${String(i).padStart(4, '0')}`,
      ])
    }
    return ids
  }
  const row = async (title: string, cells: Parameters<typeof createRow>[2] extends infer I ? NonNullable<I extends { cells?: infer C } ? C : never> : never = []) => {
    const made = unwrap(
      await createRow(fx.owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }, ...cells] }),
    )
    names.set(made.id, title)
    return made.id
  }
  return { id: created.id, ds, titleId, viewId: created.defaultViewId, names, prop, optionsOf, row }
}

type Table = Awaited<ReturnType<typeof table>>

const select = (propertyId: string, id: string) => ({ propertyId, value: { type: 'select' as const, select: { id } } })
const multi = (propertyId: string, ...ids: string[]) => ({ propertyId, value: { type: 'multi_select' as const, multi_select: ids.map((id) => ({ id })) } })

/** 평평한 뷰의 차례. */
async function order(t: Table, viewId = t.viewId): Promise<string> {
  const page = unwrap(await queryRows(fx.owner.ctx, t.ds, { manualOrderViewId: viewId, limit: 100 }))
  return page.rows.map((r) => t.names.get(r.id) ?? '?').join('')
}

/** 보드의 열마다 카드 제목을 이어 붙인 것(열 키 → 제목들). 하위 그룹이면 칸. */
async function columns(t: Table, viewId: string): Promise<Record<string, string>> {
  const board = unwrap(await queryGroups(fx.owner.ctx, viewId))
  return Object.fromEntries(board.groups.map((g) => [g.key, g.rows.map((r) => t.names.get(r.id) ?? '?').join('')]))
}

const versionOf = async (rowId: string): Promise<string> => (await queryOne<{ version: string }>(`SELECT version FROM block WHERE id = $1`, [rowId]))!.version

const valueOf = async (rowId: string, propertyId: string): Promise<unknown> =>
  (await queryOne<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId]))?.value

const positions = async (viewId: string) =>
  query<{ row_id: string; group_key: string; order_idx: string }>(`SELECT row_id, group_key, order_idx FROM row_position WHERE view_id = $1 ORDER BY 2, 3, 1`, [viewId])

/** 선택으로 묶은 보드 — 할 일(가 · 나) · 진행(다) · 완료(라 · 마). */
async function board(name: string) {
  const t = await table(name)
  const status = await t.prop('상태', 'select')
  const [todo, doing, done] = (await t.optionsOf(status, 3)) as [string, string, string]
  const ga = await t.row('가', [select(status, todo)])
  const na = await t.row('나', [select(status, todo)])
  const da = await t.row('다', [select(status, doing)])
  const ra = await t.row('라', [select(status, done)])
  const ma = await t.row('마', [select(status, done)])
  const view = unwrap(await createView(fx.owner.ctx, t.id, { type: 'board' }))
  unwrap(await updateView(fx.owner.ctx, view.id, { groupBy: { property_id: status } }))
  return { t, status, todo, doing, done, ga, na, da, ra, ma, viewId: view.id }
}

describe('행 차례 함께 바꾸기', () => {
  test('★ ① 떨어진 셋이 보낸 차례로 모인다 — 자리 없던 행이 섞여도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await table('모으기')
    const [ga, , da, , ma] = [await w.row('가'), await w.row('나'), await w.row('다'), await w.row('라'), await w.row('마')]
    // 한 행에만 자리를 둔다 — 나머지는 자리가 없다
    unwrap(await moveViewRows(fx.owner.ctx, w.viewId, { rowIds: [da!], beforeRowId: ga! }))
    assert.equal(await order(w), '다가나라마')
    unwrap(await moveViewRows(fx.owner.ctx, w.viewId, { rowIds: [da!, ga!, ma!], beforeRowId: null }))
    assert.equal(await order(w), '나라다가마')
    unwrap(await moveViewRows(fx.owner.ctx, w.viewId, { rowIds: [ma!, ga!], beforeRowId: da! }))
    assert.equal(await order(w), '나라마가다')
  })

  test('★ ① 정렬이면 sorted · 앞 행이 고른 것 안이면 거부 · 다른 소스의 행이 섞이면 통째로 · 상한 · 겹친 id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await table('거부')
    const other = await table('남의 표')
    const [a, b, c] = [await w.row('가'), await w.row('나'), await w.row('다')]
    const theirs = await other.row('남')
    const call = (rowIds: string[], beforeRowId: string | null) => moveViewRows(fx.owner.ctx, w.viewId, { rowIds, beforeRowId })
    assert.equal(reasonOf(await call([c, a], a)), 'invalid_value')
    assert.equal(reasonOf(await call([c, theirs], a)), 'not_found')
    assert.equal(reasonOf(await call([c, c], a)), 'invalid_value')
    assert.equal(reasonOf(await call([], a)), 'invalid_value')
    assert.equal(reasonOf(await call(Array.from({ length: MAX_BULK_ROWS + 1 }, () => randomUUID()), null)), 'too_many_rows')
    assert.deepEqual(await positions(w.viewId), [], '아무 자리도 생기지 않는다')
    unwrap(await updateView(fx.owner.ctx, w.viewId, { sorts: [{ property_id: w.titleId, direction: 'asc' }] }))
    assert.equal(reasonOf(await call([c, b], a)), 'sorted')
  })

  test('★ ② 볼 수 없는 행이 섞이면 통째로 거부(나만 보는 뷰)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await table('가려진 행')
    const [a, b, hidden] = [await w.row('가'), await w.row('나'), await w.row('숨김')]
    const page = asBlockId(hidden)
    assert.ok((await stopInheriting(fx.owner.ctx, page)).ok)
    assert.ok((await grantAccess(fx.owner.ctx, page, { type: 'user', id: fx.owner.userId }, 'full_access')).ok)
    assert.ok((await revokeAccess(fx.owner.ctx, page, { type: 'workspace_everyone', id: null })).ok)
    const mine = unwrap(await createView(mate.ctx, w.id, { type: 'table', name: '내 것', personal: true })).id
    assert.equal(reasonOf(await moveViewRows(mate.ctx, mine, { rowIds: [b, hidden], beforeRowId: a })), 'not_found')
    assert.deepEqual(await positions(mine), [])
    assert.equal(reasonOf(await moveViewRows(mate.ctx, mine, { rowIds: [b], beforeRowId: a })), 'ok')
  })
})

describe('보드의 카드 함께 옮기기', () => {
  test('★ ③ 두 열에서 셋을 모은다 — 이미 그 열에 있던 행은 셀을 쓰지 않는다 · 자동화는 값이 바뀐 행마다 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const b = await board('모으는 보드')
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, b.t.ds, {
        name: '상태가 바뀌면',
        triggers: [{ type: 'property_edited', propertyId: b.status, condition: null }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: b.t.titleId, value: { type: 'title', title: [textRun('x')] } }] } }],
      }),
    )
    const stayed = await versionOf(b.ra)
    const moved = unwrap(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.da, b.ra], groupKey: b.done, beforeRowId: b.ma }))
    assert.deepEqual(moved.moved.map((m) => [m.row.id, m.inView]), [[b.ga, true], [b.da, true], [b.ra, true]])
    assert.deepEqual(await columns(b.t, b.viewId), { [b.todo]: '나', [b.doing]: '', [b.done]: '가다라마', '': '' })
    assert.equal(await versionOf(b.ra), stayed, '이미 완료에 있던 라는 자리만')
    const events = await query<{ page_id: string }>(`SELECT page_id FROM automation_event WHERE automation_id = $1`, [auto.id])
    assert.deepEqual(events.map((e) => e.page_id).sort(), [b.ga, b.da].sort())
  })

  test('★ ② 잠긴 행이 섞이면 아무것도 안 바뀐다 · 앞 카드가 고른 것 안이면 · 다른 열이면 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const b = await board('잠긴 행')
    assert.ok((await setPageLock(fx.owner.ctx, asBlockId(b.da), true)).ok)
    const before = await positions(b.viewId)
    assert.equal(reasonOf(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.da], groupKey: b.done })), 'locked')
    assert.deepEqual((await columns(b.t, b.viewId))[b.todo], '가나', '앞서 쓴 가도 되돌아간다')
    assert.deepEqual(await positions(b.viewId), before)
    assert.equal(reasonOf(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.ra], groupKey: b.done, beforeRowId: b.ra })), 'invalid_value')
    assert.equal(reasonOf(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.na], groupKey: b.done, beforeRowId: b.da })), 'not_found')
    assert.equal(reasonOf(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.ra], groupKey: b.done, within: true })), 'not_found')
  })

  test('★ ④ 다중 선택 — 끈 열에 서 있으면 빼고 더한다 · 없으면 더하기만 · 이미 있으면 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await table('태그 보드')
    const tags = await w.prop('태그', 'multi_select')
    const [x, y, z] = (await w.optionsOf(tags, 3)) as [string, string, string]
    const a = await w.row('가', [multi(tags, x, y)])
    const b = await w.row('나', [multi(tags, y)])
    const c = await w.row('다', [multi(tags, z)])
    const view = unwrap(await createView(fx.owner.ctx, w.id, { type: 'board', groupBy: { property_id: tags } })).id
    const kept = await versionOf(c)
    unwrap(await moveRows(fx.owner.ctx, view, { rowIds: [a, b, c], groupKey: z, fromGroupKey: x }))
    const ids = async (row: string) => ((await valueOf(row, tags)) as { multi_select: { id: string }[] }).multi_select.map((o) => o.id)
    assert.deepEqual(await ids(a), [y, z], '끈 열 x 를 빼고 z 를 더한다')
    assert.deepEqual(await ids(b), [y, z], 'x 에 없던 나는 y 를 지키고 z 만 더한다')
    assert.deepEqual(await ids(c), [z])
    assert.equal(await versionOf(c), kept, '이미 z 에 있던 다는 쓰지 않는다')
    assert.equal((await columns(w, view))[z], '가나다')
    // 값 없음으로 — 끈 열만 뺀다. 끈 열에 없는 행은 그대로
    unwrap(await moveRows(fx.owner.ctx, view, { rowIds: [a, c], groupKey: '', fromGroupKey: y }))
    assert.deepEqual([await ids(a), await ids(c)], [[z], [z]])
    assert.equal((await columns(w, view))[''], '')
  })

  test('★ ④ 가로줄 — 열과 가로줄 두 축으로 모은다 · 여럿은 가로줄을 꼭 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const b = await board('가로줄 보드')
    const owner = await b.t.prop('담당', 'select')
    const [p, q] = (await b.t.optionsOf(owner, 2)) as [string, string]
    unwrap(await updateCells(fx.owner.ctx, b.ga, { cells: [select(owner, p)] }))
    unwrap(await updateCells(fx.owner.ctx, b.da, { cells: [select(owner, q)] }))
    unwrap(await updateView(fx.owner.ctx, b.viewId, { subGroupBy: { property_id: owner } }))
    assert.equal(reasonOf(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.da], groupKey: b.done })), 'invalid_value')
    const moved = unwrap(await moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.da], groupKey: b.done, subGroupKey: q }))
    assert.equal(moved.subGroupKey, q)
    const picked = async (row: string, propertyId: string) => ((await valueOf(row, propertyId)) as { select: { id: string } }).select.id
    for (const id of [b.ga, b.da]) assert.deepEqual([await picked(id, b.status), await picked(id, owner)], [b.done, q])
  })

  test('★ ⑤ 겹친 두 요청이 반대 차례로 와도 교착하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const b = await board('겹친 요청')
    for (let round = 0; round < 5; round += 1) {
      const results = await Promise.all([
        moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ga, b.na, b.da, b.ra, b.ma], groupKey: b.doing }),
        moveRows(fx.owner.ctx, b.viewId, { rowIds: [b.ma, b.ra, b.da, b.na, b.ga], groupKey: b.done }),
      ])
      assert.deepEqual(results.map(reasonOf), ['ok', 'ok'])
    }
    const all = Object.values(await columns(b.t, b.viewId)).join('')
    assert.equal(all.length, 5, '카드는 한 열에만')
  })
})
