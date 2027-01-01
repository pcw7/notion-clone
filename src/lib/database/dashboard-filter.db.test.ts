/**
 * 대시보드의 전체 필터 — 서버 (DG-1 · F-13-11, DB 필요) · 정본 §3.6 [보강 DG-1]
 *
 * 반사실: `readView` 의 옮기기를 빼면 ① 의 행 · 차트 · 계산이, `openBoard` 의 것을 빼면 ① 의 묶음이, `coalesce(od, d)` 를 빼면 ② 가, 가리기를 빼면
 * ③ 이, 대시보드 뷰의 `filter` 를 비우지 않으면 ③ 의 응답 검사가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { textRun } from '../contracts/rich-text.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty, updateProperty } from './property.ts'
import { addSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { createView } from './view.ts'
import { getView, listViews } from './view-read.ts'
import { publishPersonalView, resetPersonalView, setPersonalView } from './view-personal.ts'
import { addDashboardWidget } from './dashboard.ts'
import { readDashboardFilterState } from './dashboard-filter-read.ts'
import { attachLinkedDataSource } from './data-source.ts'
import { queryGroups } from './group.ts'
import { queryGroupSummary } from './group-calculations.ts'
import { computeCalculations } from './calculate.ts'
import { queryRows } from './query.ts'
import { createRow } from './row.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import type { FilterGroup, FilterNode } from './filter.ts'
import type { CellValue } from './property-types.ts'
import { readRowDelta } from './row-delta.ts'
import { currentChangeHorizon, encodeChangeCursor } from './change-log.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
// 가린 규칙의 표시를 만드는 키 — CI 에는 .env 가 없다
process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

let skipReason = ''
let fx: Fixture
let viewer: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  viewer = await joinAs(fx.workspaceId, await createUser('보는 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}
const reasonOf = (r: { ok: boolean; reason?: string }): string | undefined => (r.ok ? undefined : r.reason)

const is = (property_id: string, value: string, operator = 'equals'): FilterNode => ({ property_id, operator, value })
const FIELD_WEB = is('select:분야', '웹')

/** 표 하나 — 분야(선택) + 더 줄 속성들. `rows` 는 [제목, 분야, 점수]. */
async function source(name: string, options: readonly string[], rows: readonly (readonly [string, string, number])[], extra: string[] = []) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = created.dataSourceId
  const add = async (propertyName: string, type: 'select' | 'number') =>
    unwrap(await addProperty(fx.owner.ctx, ds, { name: propertyName, type })).properties.find((p) => p.name === propertyName)!.id
  const field = await add('분야', 'select')
  const score = await add('점수', 'number')
  for (const propertyName of extra) await add(propertyName, 'select')
  const ids = new Map<string, string>()
  for (const option of options) ids.set(option, unwrap(await addSelectOption(fx.owner.ctx, ds, field, { name: option })).option.id)
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  for (const [title, value, number] of rows) {
    const cells: { propertyId: string; value: CellValue }[] = [
      { propertyId: titleId, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: field, value: { type: 'select', select: { id: ids.get(value)! } } },
      { propertyId: score, value: { type: 'number', number } },
    ]
    unwrap(await createRow(fx.owner.ctx, ds, { cells }))
  }
  return { databaseId: created.id, ds, field, score, titleId }
}

/** 대시보드(가 표 · 가 보드) + 연결한 소스 "나" 의 차트. */
async function setup() {
  const a = await source('가', ['웹', '앱'], [['가1', '웹', 1], ['가2', '앱', 2], ['가3', '웹', 4]], ['담당'])
  const b = await source('나', ['웹', '운영'], [['나1', '웹', 10], ['나2', '운영', 20]], ['급여등급'])
  unwrap(await attachLinkedDataSource(fx.owner.ctx, a.databaseId, { dataSourceId: b.ds }))
  const dashboard = unwrap(await createView(fx.owner.ctx, a.databaseId, { type: 'dashboard' })).id
  const add = async (dataSourceId: string, type: 'table' | 'board' | 'chart') =>
    unwrap(await addDashboardWidget(fx.owner.ctx, dashboard, { dataSourceId, type })).widgetId
  const table = await add(a.ds, 'table')
  const board = await add(a.ds, 'board')
  const chart = await add(b.ds, 'chart')
  return { a, b, dashboard, table, board, chart }
}

/** 그 사람이 위젯에서 보는 행 — 실제 필터로 한 줄씩 넘기며(더 보기). */
async function titlesFor(actor: Actor, viewId: string): Promise<string[]> {
  const view = unwrap(await getView(actor.ctx, viewId))
  const titles: string[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof queryRows>> = await queryRows(actor.ctx, view.dataSourceId, { filter: view.effectiveFilter, limit: 1, cursor })
    const got = unwrap(page)
    titles.push(...got.rows.map((r) => r.title))
    cursor = got.nextCursor
  } while (cursor !== null)
  return titles.sort()
}

const restrict = async (databaseId: string) => {
  assert.equal((await stopInheriting(fx.owner.ctx, databaseId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok, true)
}

describe('DG-1 ① 필터 하나가 위젯 셋에', () => {
  test('★ 첫 쪽 · 더 보기 · 보드 묶음 · 차트 · 계산이 같은 행을 본다 · 위젯 자신의 것은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const set = unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: FIELD_WEB }))
    assert.equal(set.filter, null, '대시보드 뷰의 필터는 열쇠라 내주지 않는다')
    assert.deepEqual(set.personal, { filter: true, sorts: false })

    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가1', '가3'])
    assert.deepEqual(await titlesFor(fx.owner, s.chart), ['나1'])

    const view = unwrap(await getView(fx.owner.ctx, s.table))
    assert.equal(view.filter, null)
    assert.equal(view.ownFilter, null)
    assert.equal(view.personal, null)
    assert.deepEqual(view.dashboardFilter, { rules: 1, dropped: 0 })

    const groups = unwrap(await queryGroups(fx.owner.ctx, s.board, {}))
    assert.equal(groups.groups.reduce((n, g) => n + g.count, 0), 2, '보드 묶음')
    const summary = unwrap(await queryGroupSummary(fx.owner.ctx, s.chart, {}))
    assert.equal(summary.groups.reduce((n, g) => n + g.count, 0), 1, '차트')
    const calc = await computeCalculations(fx.owner.ctx, view.dataSourceId, view.effectiveFilter, [
      { propertyId: s.a.score, type: 'number', calculation: 'sum' } as never,
    ])
    assert.equal((calc[s.a.score] as unknown as { value: number }).value, 5, '합계')

    // 위젯의 자기 필터와 "그리고"
    unwrap(await setPersonalView(fx.owner.ctx, s.table, { filter: { property_id: s.a.score, operator: 'greater_than', value: 2 } }))
    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가3'])
  })

  test('★ 없는 옵션 이름은 "이다" 0행 · "아니다" 전부 · 없는 속성의 규칙은 그 위젯에 효과 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const set = async (filter: FilterNode) => unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter }))
    await set(is('select:분야', '운영'))
    assert.deepEqual(await titlesFor(fx.owner, s.table), [])
    assert.deepEqual(await titlesFor(fx.owner, s.chart), ['나2'])
    assert.equal(unwrap(await queryGroups(fx.owner.ctx, s.board, {})).groups.reduce((n, g) => n + g.count, 0), 0)
    await set(is('select:분야', '운영', 'does_not_equal'))
    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가1', '가2', '가3'])
    await set({ property_id: 'select:담당', operator: 'is_not_empty' })
    assert.deepEqual(await titlesFor(fx.owner, s.chart), ['나1', '나2'], '나 표에는 담당이 없다')
    assert.deepEqual(unwrap(await getView(fx.owner.ctx, s.chart)).dashboardFilter, { rules: 0, dropped: 1 })
    const state = await readDashboardFilterState(fx.owner.ctx, s.a.databaseId, s.dashboard)
    assert.equal(state.hints[s.chart], "'담당' 속성이 없어 필터가 걸리지 않습니다")
    assert.equal(state.hints[s.table], undefined)
    assert.equal(state.widgetTotal, 3)
    assert.equal(state.widgetCounts['select:담당'], 2)
  })

  test('★ 받지 않는 것 — 정렬 · 없는 열쇠 · 속성 id · 옵션 값의 모양', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const send = (input: Parameters<typeof setPersonalView>[2]) => setPersonalView(fx.owner.ctx, s.dashboard, input)
    assert.equal(reasonOf(await send({ sorts: [] })), 'unsupported_type')
    assert.equal(reasonOf(await send({ filter: is('select:없다', '웹') })), 'invalid_filter')
    assert.equal(reasonOf(await send({ filter: is(s.a.field, '웹') })), 'invalid_filter')
    assert.equal(reasonOf(await send({ filter: { property_id: 'select:분야', operator: 'equals', value: 3 } })), 'invalid_filter')
  })
})

describe('DG-1 ② 개인 · 공유', () => {
  test('★ 개인 것은 나만 · 볼 수만 있으면 모두에게 저장은 거부 · 저장하면 모두 · 되돌리면 공유 것', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.equal((await stopInheriting(fx.owner.ctx, s.a.databaseId)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, s.a.databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, s.a.databaseId, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, s.a.databaseId, { type: 'user', id: viewer.userId }, 'view')).ok, true)

    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: FIELD_WEB }))
    assert.deepEqual(await titlesFor(viewer, s.table), ['가1', '가2', '가3'], '남에게는 영향이 없다')
    unwrap(await publishPersonalView(fx.owner.ctx, s.dashboard))
    assert.deepEqual(await titlesFor(viewer, s.table), ['가1', '가3'])

    unwrap(await setPersonalView(viewer.ctx, s.dashboard, { filter: is('select:분야', '앱') }))
    assert.deepEqual(await titlesFor(viewer, s.table), ['가2'], '개인 것이 공유 것을 대신한다')
    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가1', '가3'])
    assert.equal(reasonOf(await publishPersonalView(viewer.ctx, s.dashboard)), 'forbidden')
    unwrap(await resetPersonalView(viewer.ctx, s.dashboard))
    assert.deepEqual(await titlesFor(viewer, s.table), ['가1', '가3'])
  })
})

describe('DG-1 ②-2 열어 둔 화면', () => {
  test('★ 모두에게 저장하면 위젯마다(다른 소스의 것도) 델타가 "뷰가 바뀜" · 나만의 저장은 알리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const widgets = [[s.a.ds, s.table], [s.a.ds, s.board], [s.b.ds, s.chart]] as const
    const changed = async (cursor: string) => {
      const seen: boolean[] = []
      for (const [ds, widget] of widgets) seen.push(unwrap(await readRowDelta(viewer.ctx, ds, widget, cursor)).viewChanged)
      return seen
    }
    // 앞선 쓰기를 모두 지난 커서 — 다른 검사의 열린 트랜잭션이 지평을 붙잡을 수 있다(row-delta-place.db.test.ts 의 것과 같다)
    const now = async () => {
      const { query } = await import('../db/pool.ts')
      const top = BigInt(
        (await query<{ x: string }>(`SELECT max(xid)::text AS x FROM data_source_change WHERE data_source_id = ANY($1::uuid[])`, [[s.a.ds, s.b.ds]]))[0]!.x,
      )
      let horizon = await currentChangeHorizon()
      for (let waited = 0; horizon <= top && waited < 15_000; waited += 100) {
        await sleep(100)
        horizon = await currentChangeHorizon()
      }
      assert.ok(horizon > top, '전제 — 지평이 앞선 쓰기를 지나갔다')
      return encodeChangeCursor(horizon)
    }

    const before = await now()
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: FIELD_WEB }))
    assert.deepEqual(await changed(before), [false, false, false])
    const personalOnly = await now()
    unwrap(await publishPersonalView(fx.owner.ctx, s.dashboard))
    assert.deepEqual(await changed(personalOnly), [true, true, true])
  })
})

describe('DG-1 ③ 볼 수 없는 소스', () => {
  test('★ 속성 · 옵션 이름이 어떤 응답에도 없다 · 다른 규칙을 고쳐 저장해도 가려진 규칙은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const secret: FilterNode = { property_id: 'select:급여등급', operator: 'is_not_empty' }
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: { op: 'and', children: [FIELD_WEB, secret, is('select:분야', '운영', 'does_not_equal')] } }))
    unwrap(await publishPersonalView(fx.owner.ctx, s.dashboard))
    await restrict(s.b.databaseId)

    const state = await readDashboardFilterState(viewer.ctx, s.a.databaseId, s.dashboard)
    const responses = [
      state,
      unwrap(await getView(viewer.ctx, s.dashboard)),
      unwrap(await getView(viewer.ctx, s.table)),
      unwrap(await listViews(viewer.ctx, s.a.databaseId)),
    ]
    assert.equal(/급여|운영/.test(JSON.stringify(responses)), false)
    assert.equal(state.widgetTotal, 2)
    assert.equal(state.hints[s.table], undefined, '이름 없는 힌트는 적지 않는다')

    // 보이는 규칙만 고쳐 저장 — 가려진 것 둘은 그대로
    const shown = state.filter as FilterGroup
    assert.equal(shown.children.length, 3)
    const saved = unwrap(await setPersonalView(viewer.ctx, s.dashboard, { filter: { op: 'and', children: [is('select:분야', '앱'), ...shown.children.slice(1)] } }))
    assert.equal(/급여|운영/.test(JSON.stringify(saved)), false)
    unwrap(await publishPersonalView(fx.owner.ctx, s.dashboard)) // owner 에게 개인 것이 없으면 아무 일 없다
    const mine = await readDashboardFilterState(viewer.ctx, s.a.databaseId, s.dashboard)
    assert.equal((mine.filter as FilterGroup).children.length, 3)
    assert.deepEqual(await titlesFor(viewer, s.table), ['가2'])
  })
})

describe('DG-1 ④ 이름 바꾸기 · 복제', () => {
  test('★ 속성 이름을 바꾸면 그 규칙은 효과가 없고 "없는 속성" · 다른 규칙을 고쳐도 막히지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: { op: 'and', children: [FIELD_WEB] } }))
    for (const [ds, field] of [[s.a.ds, s.a.field], [s.b.ds, s.b.field]] as const) {
      unwrap(await updateProperty(fx.owner.ctx, ds, field, { name: '새 분야' }))
    }
    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가1', '가2', '가3'])
    const state = await readDashboardFilterState(fx.owner.ctx, s.a.databaseId, s.dashboard)
    const gone = (state.filter as FilterGroup).children[0]
    assert.match((gone as { property_id: string }).property_id, /^gone:/)
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: { op: 'and', children: [gone, is('select:새 분야', '웹')] } }))
    assert.deepEqual(await titlesFor(fx.owner, s.table), ['가1', '가3'])
    // 지우면 지워진다
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: null }))
    assert.equal(unwrap(await getView(fx.owner.ctx, s.table)).dashboardFilter, null)
  })

  test('★ 데이터베이스를 복제하면 공유 필터가 사본에서도 걸린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setPersonalView(fx.owner.ctx, s.dashboard, { filter: FIELD_WEB }))
    unwrap(await publishPersonalView(fx.owner.ctx, s.dashboard))
    const copied = await duplicateDatabase(fx.owner.ctx, s.a.databaseId, { content: true })
    assert.equal(copied.ok, true)
    if (!copied.ok) return
    const databaseId = copied.value.id
    const dashboard = unwrap(await listViews(fx.owner.ctx, databaseId)).find((v) => v.type === 'dashboard')!.id
    const state = await readDashboardFilterState(fx.owner.ctx, databaseId, dashboard)
    assert.deepEqual(state.filter, FIELD_WEB)
  })
})
