/**
 * 열 집계 · 그룹 머리의 "그룹마다 세기 · 그룹마다 비율" — CG-1 (F-04-16 · F-03-05)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 열 집계 ① [보강 CG-1] · 마이그레이션 0206
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 표 아래 — 상태 열의 그룹마다 세기 · 비율(빈 칸은 어느 그룹에도 세지 않는다 · 분모는 필터를 지난 행 수) · 뷰의 열에 저장 · 다시 읽기
 *   ② ★ 옵션을 다른 그룹으로 옮기면 따라온다
 *   ③ ★ 보드 머리 — 그룹마다 그 그룹 카드의 그룹별 값
 *   ④ 상태가 아닌 열에는 고를 수 없다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { addSelectOption, updateSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { createRow } from './row.ts'
import { createView } from './view.ts'
import { getView } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'
import { computeCalculations } from './calculate.ts'
import { queryGroups } from './group.ts'
import { queryGroupColumnCalculations } from './group-calculations.ts'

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

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}
const reasonOf = (r: { ok: boolean; reason?: string }) => (r.ok ? 'ok' : r.reason)

/** 표 하나 — 진행(status · 검토는 진행 중 그룹) · 단계(select · 가 · 나) · 행 다섯: 시작 전/가 · 완료/가 · 진행 중/가 · 검토/나 · 빈 상태/나. */
async function setup() {
  const ws = await createBareWorkspace('그룹마다 집계')
  const boss: Actor = await joinAs(ws, await createUser('대표'), 'owner')
  const db = unwrap(await createDatabase(boss.ctx, { name: `그룹마다 집계 ${Date.now()}` }))
  const ds = db.dataSourceId
  unwrap(await addProperty(boss.ctx, ds, { name: '진행', type: 'status' }))
  unwrap(await addProperty(boss.ctx, ds, { name: '단계', type: 'select' }))
  const props = unwrap(await getSchema(boss.ctx, ds)).properties
  const progress = props.find((p) => p.name === '진행')!.id
  const stage = props.find((p) => p.name === '단계')!.id
  const review = unwrap(await addSelectOption(boss.ctx, ds, progress, { name: '검토', group: 'in_progress' })).option.id
  const ga = unwrap(await addSelectOption(boss.ctx, ds, stage, { name: '가' })).option.id
  const na = unwrap(await addSelectOption(boss.ctx, ds, stage, { name: '나' })).option.id
  const opt = (name: string) => props.find((p) => p.id === progress)!.options!.find((o) => o.name === name)!.id
  const mk = async (status: string | null, sel: string) =>
    unwrap(await createRow(boss.ctx, ds, { cells: [
      { propertyId: progress, value: { type: 'status', status: status === null ? null : { id: status } } },
      { propertyId: stage, value: { type: 'select', select: { id: sel } } },
    ] }))
  await mk(opt('시작 전'), ga)
  await mk(opt('완료'), ga)
  await mk(opt('진행 중'), ga)
  await mk(review, na)
  await mk(null, na)
  const footer = async (fn: 'count_per_group' | 'percent_per_group') =>
    (await computeCalculations(boss.ctx, ds, null, [{ propertyId: progress, type: 'status', calculation: fn }]))[progress]
  return { boss, db, ds, progress, stage, review, ga, na, opt, footer }
}

describe('열 집계 · 그룹 머리의 그룹마다 세기 · 비율 (CG-1)', () => {
  test('★ ① 표 아래 — 그룹마다 세기 · 비율 · 빈 칸은 어느 그룹에도 세지 않는다 · 뷰에 저장 · 다시 읽기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.deepEqual(await s.footer('count_per_group'), { kind: 'groups', value: { todo: 1, in_progress: 2, complete: 1 } }, '합 4 — 빈 상태 하나는 빠진다')
    assert.deepEqual(await s.footer('percent_per_group'), { kind: 'group_percents', value: { todo: 20, in_progress: 40, complete: 20 } }, '분모는 행 수 5')
    unwrap(await setViewColumn(s.boss.ctx, s.db.defaultViewId, s.progress, { calculation: 'count_per_group' }))
    const view = unwrap(await getView(s.boss.ctx, s.db.defaultViewId))
    assert.equal(view.columns.find((c) => c.propertyId === s.progress)?.calculation, 'count_per_group', '저장된다(CHECK 이 받는다)')
    unwrap(await setViewColumn(s.boss.ctx, s.db.defaultViewId, s.progress, { calculation: 'percent_per_group' }))
    const again = unwrap(await getView(s.boss.ctx, s.db.defaultViewId))
    assert.equal(again.columns.find((c) => c.propertyId === s.progress)?.calculation, 'percent_per_group')
  })

  test('★ ② 옵션을 다른 그룹으로 옮기면 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await updateSelectOption(s.boss.ctx, s.ds, s.progress, s.review, { group: 'complete' }))
    assert.deepEqual(await s.footer('count_per_group'), { kind: 'groups', value: { todo: 1, in_progress: 1, complete: 2 } })
    assert.deepEqual(await s.footer('percent_per_group'), { kind: 'group_percents', value: { todo: 20, in_progress: 20, complete: 40 } })
  })

  test('★ ③ 보드 머리 — 그룹마다 그 그룹 카드의 그룹별 값 · 빈 그룹은 0 · 빈 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const board = (fn: 'count_per_group' | 'percent_per_group') =>
      createView(s.boss.ctx, s.db.id, { type: 'board', groupBy: { property_id: s.stage, calculation: { property_id: s.progress, function: fn } } })
    const counts = unwrap(await queryGroups(s.boss.ctx, unwrap(await board('count_per_group')).id))
    const of = (key: string) => counts.groups.find((g) => g.key === key)?.calculation
    assert.deepEqual(of(s.ga), { kind: 'groups', value: { todo: 1, in_progress: 1, complete: 1 } }, '가 — 시작 전 · 완료 · 진행 중')
    assert.deepEqual(of(s.na), { kind: 'groups', value: { todo: 0, in_progress: 1, complete: 0 } }, '나 — 검토 · 빈 상태(안 센다)')
    const percents = unwrap(await queryGroups(s.boss.ctx, unwrap(await board('percent_per_group')).id))
    const pOf = (key: string) => percents.groups.find((g) => g.key === key)?.calculation
    assert.deepEqual(pOf(s.na), { kind: 'group_percents', value: { todo: 0, in_progress: 50, complete: 0 } }, '나 — 분모는 그 그룹의 카드 둘')
    assert.deepEqual(pOf(''), { kind: 'group_percents', value: null }, '빈 그룹 — 빈 값')
  })

  test('★ ③b 표 그룹의 덩이 아래 집계(G-2d) — 그룹마다 열의 그룹별 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const view = unwrap(await createView(s.boss.ctx, s.db.id, { type: 'table', groupBy: { property_id: s.stage } })).id
    const out = unwrap(await queryGroupColumnCalculations(s.boss.ctx, view, [{ propertyId: s.progress, type: 'status', calculation: 'count_per_group' }]))
    assert.deepEqual(out[s.ga]![s.progress], { kind: 'groups', value: { todo: 1, in_progress: 1, complete: 1 } })
    assert.deepEqual(out[s.na]![s.progress], { kind: 'groups', value: { todo: 0, in_progress: 1, complete: 0 } })
  })

  test('④ 상태가 아닌 열에는 고를 수 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.notEqual(reasonOf(await setViewColumn(s.boss.ctx, s.db.defaultViewId, s.stage, { calculation: 'count_per_group' })), 'ok')
    assert.notEqual(reasonOf(await setViewColumn(s.boss.ctx, s.db.defaultViewId, s.stage, { calculation: 'percent_per_group' })), 'ok')
  })
})
