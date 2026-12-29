/**
 * 숫자 게이지(막대 · 고리) — NG-1 (03 F-03-03 · 정본 [보강 NG-1])
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty, updateProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { addFormulaProperty, updateFormulaExpression } from './formula-property.ts'
import { addRelationProperty } from './relation.ts'
import { addRollupProperty, updateRollupProperty } from './rollup.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { getView } from './view-read.ts'
import type { MvpPropertyType } from './property-types.ts'
import type { RollupFunction } from './rollup-functions.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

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
  viewer = await joinAs(fx.workspaceId, await createUser('보기만'), 'member')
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

const reasonOf = (r: { ok: boolean; reason?: string }) => (r.ok ? 'ok' : r.reason)

async function newTable(name: string) {
  const made = unwrap(await createDatabase(fx.owner.ctx, { name, privateTop: true }))
  const ds = made.dataSourceId
  const prop = async (propName: string, type: MvpPropertyType) => {
    unwrap(await addProperty(fx.owner.ctx, ds, { name: propName, type }))
    return unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.name === propName)!.id
  }
  const viewId = (await query<{ id: string }>(`SELECT id FROM view WHERE data_source_id = $1`, [ds]))[0]!.id
  return { databaseId: made.id, ds, viewId, prop }
}

/** 프로젝트 ← 작업. */
async function world() {
  const tasks = await newTable('작업')
  const projects = await newTable('프로젝트')
  const money = await tasks.prop('금액', 'number')
  const due = await tasks.prop('마감', 'date')
  const done = await tasks.prop('끝', 'checkbox')
  const made = unwrap(
    await addRelationProperty(fx.owner.ctx, tasks.ds, { name: '프로젝트', targetDataSourceId: projects.ds, twoWay: { name: '작업들' } }),
  )
  const rollup = async (name: string, targetPropertyId: string, fn: RollupFunction) =>
    unwrap(await addRollupProperty(fx.owner.ctx, projects.ds, { name, relationPropertyId: made.syncedPropertyId!, targetPropertyId, function: fn }))
      .propertyId
  const formula = async (name: string, expression: string) =>
    unwrap(await addFormulaProperty(fx.owner.ctx, projects.ds, { name, expression })).propertyId
  return { tasks, projects, money, due, done, rollup, formula }
}

const configOf = async (id: string) =>
  (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE id = $1`, [id]))[0]!.config

const columnOf = async (viewId: string, id: string) => unwrap(await getView(fx.owner.ctx, viewId)).columns.find((c) => c.propertyId === id)!

const setShowAs = (ds: string, id: string, showAs: unknown, ctx = fx.owner.ctx) => updateProperty(ctx, ds, id, { showAs })
const setFormat = (ds: string, id: string, numberFormat: unknown) => updateProperty(fx.owner.ctx, ds, id, { numberFormat })

const BAR = { type: 'bar', divide_by: 100, color: 'blue', show_number: true }

describe('숫자 게이지 (NG-1)', () => {
  test('★ 받는 타입 — 숫자 · 결과가 수인 수식 · 결과가 수 · 퍼센트인 롤업', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('점수', 'number')
    const text = await w.projects.prop('메모', 'rich_text')
    const box = await w.projects.prop('표시', 'checkbox')
    const twice = await w.formula('두 배', '1 * 2')
    const words = await w.formula('글', '"글"')
    const day = await w.formula('그날', 'today()')
    const yes = await w.formula('참', '1 > 0')

    for (const id of [number, twice]) assert.equal(reasonOf(await setShowAs(w.projects.ds, id, { type: 'bar' })), 'ok', id)
    for (const id of [text, box, words, day, yes]) assert.equal(reasonOf(await setShowAs(w.projects.ds, id, { type: 'bar' })), 'invalid_config', id)

    const cases: readonly (readonly [string, string, RollupFunction, number | null])[] = [
      ['합', w.money, 'sum', 100],
      ['평균', w.money, 'average', 100],
      ['수', w.money, 'count', 100],
      ['값 수', w.money, 'count_values', 100],
      ['빈', w.money, 'percent_empty', 1],
      ['체크 비율', w.done, 'percent_checked', 1],
      ['체크 수', w.done, 'checked', 100],
      ['원본', w.money, 'show_original', null],
      ['고유', w.money, 'show_unique', null],
      ['이른', w.due, 'earliest_date', null],
      ['범위', w.due, 'date_range', null],
    ]
    for (const [name, target, fn, divide] of cases) {
      const id = await w.rollup(name, target, fn)
      const got = await setShowAs(w.projects.ds, id, { type: 'ring' })
      assert.equal(reasonOf(got), divide === null ? 'invalid_config' : 'ok', name)
      assert.equal((await configOf(id)).show_as === undefined ? null : ((await configOf(id)).show_as as { divide_by: number }).divide_by, divide, name)
    }
  })

  test('★ 값 — 틀리면 거부하고 앞의 것을 지킨다 · 모르는 키는 버린다 · null 은 "숫자"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('점수', 'number')
    unwrap(await setShowAs(w.projects.ds, number, { type: 'bar', extra: 'x' }))
    assert.deepEqual((await configOf(number)).show_as, BAR)

    for (const bad of [{ type: 'pie' }, { type: 'bar', divide_by: 0 }, { type: 'bar', divide_by: -5 }, { type: 'bar', divide_by: '10' }, { type: 'bar', color: 'teal' }, 'bar', 1]) {
      assert.equal(reasonOf(await setShowAs(w.projects.ds, number, bad)), 'invalid_config', JSON.stringify(bad))
    }
    assert.deepEqual((await configOf(number)).show_as, BAR)

    assert.equal(reasonOf(await updateProperty(fx.owner.ctx, w.projects.ds, number, { showAs: null, config: {} })), 'invalid_config')
    // config 를 통째로 받는 길은 게이지를 넣지도 지우지도 못한다
    assert.equal(reasonOf(await updateProperty(fx.owner.ctx, w.projects.ds, number, { config: { show_as: BAR } })), 'invalid_config')
    unwrap(await updateProperty(fx.owner.ctx, w.projects.ds, number, { config: {} }))
    assert.deepEqual((await configOf(number)).show_as, BAR)
    assert.equal(
      reasonOf(await addProperty(fx.owner.ctx, w.projects.ds, { name: '몰래', type: 'number', config: { show_as: BAR } })),
      'invalid_config',
    )

    unwrap(await setShowAs(w.projects.ds, number, null))
    assert.equal('show_as' in (await configOf(number)), false)
    assert.equal('showAs' in (await columnOf(w.projects.viewId, number)), false)
  })

  test('★ 퍼센트 형식의 기본 나눌 값은 1 — 함께 보낸 형식으로 판단한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('비율', 'number')
    unwrap(await setFormat(w.projects.ds, number, 'percent'))
    unwrap(await setShowAs(w.projects.ds, number, { type: 'bar' }))
    assert.equal(((await configOf(number)).show_as as { divide_by: number }).divide_by, 1)

    const other = await w.projects.prop('다른', 'number')
    unwrap(await updateProperty(fx.owner.ctx, w.projects.ds, other, { numberFormat: 'percent', showAs: { type: 'ring' } }))
    assert.equal(((await configOf(other)).show_as as { divide_by: number }).divide_by, 1)

    // 롤업이 물려받은 퍼센트 형식도
    unwrap(await setFormat(w.tasks.ds, w.money, 'percent'))
    const total = await w.rollup('합', w.money, 'sum')
    unwrap(await setShowAs(w.projects.ds, total, { type: 'bar' }))
    assert.equal(((await configOf(total)).show_as as { divide_by: number }).divide_by, 1)
    // 롤업은 게이지를 물려받지 않는다
    unwrap(await setShowAs(w.tasks.ds, w.money, { type: 'bar' }))
    const another = await w.rollup('또', w.money, 'sum')
    assert.equal('showAs' in (await columnOf(w.projects.viewId, another)), false)
  })

  test('★ 형식을 바꿔도 · 식을 고쳐도 · 롤업의 계산을 바꿔도 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('점수', 'number')
    const twice = await w.formula('두 배', '1 * 2')
    const total = await w.rollup('합', w.money, 'sum')
    for (const id of [number, twice, total]) unwrap(await setShowAs(w.projects.ds, id, { type: 'bar' }))

    for (const id of [number, twice, total]) {
      unwrap(await setFormat(w.projects.ds, id, 'won'))
      assert.deepEqual((await configOf(id)).show_as, BAR, `${id} 형식`)
      unwrap(await setFormat(w.projects.ds, id, 'number'))
      assert.deepEqual((await columnOf(w.projects.viewId, id)).showAs, BAR, `${id} 숫자`)
    }
    // 게이지를 바꿔도 형식은 남는다
    unwrap(await setFormat(w.projects.ds, number, 'dollar'))
    unwrap(await setShowAs(w.projects.ds, number, { type: 'ring' }))
    assert.equal((await configOf(number)).format, 'dollar')

    unwrap(await updateFormulaExpression(fx.owner.ctx, w.projects.ds, twice, { expression: '"글"' }))
    assert.deepEqual((await configOf(twice)).show_as, BAR)
    assert.equal('showAs' in (await columnOf(w.projects.viewId, twice)), false, '글 수식에는 싣지 않는다')
    unwrap(await updateFormulaExpression(fx.owner.ctx, w.projects.ds, twice, { expression: '1 * 4' }))
    assert.deepEqual((await columnOf(w.projects.viewId, twice)).showAs, BAR)

    unwrap(await updateRollupProperty(fx.owner.ctx, w.projects.ds, total, { function: 'average' }))
    assert.deepEqual((await configOf(total)).show_as, BAR)
  })

  test('★ 보기만 있는 사람은 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('점수', 'number')
    assert.ok((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    assert.equal((await setShowAs(w.projects.ds, number, { type: 'bar' }, viewer.ctx)).ok, false)
    assert.equal('show_as' in (await configOf(number)), false)
  })

  test('★ 데이터베이스 복제가 옮긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const number = await w.projects.prop('점수', 'number')
    const total = await w.rollup('합', w.money, 'sum')
    unwrap(await setShowAs(w.projects.ds, number, { type: 'ring', color: 'red', show_number: false }))
    unwrap(await setShowAs(w.projects.ds, total, { type: 'bar', divide_by: 7 }))

    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, w.projects.databaseId, { content: false }))
    const rows = await query<{ name: string; show_as: unknown }>(
      `SELECT p.name, p.config -> 'show_as' AS show_as FROM property p JOIN data_source d ON d.id = p.data_source_id
        WHERE d.owner_database_id = $1 AND p.config ? 'show_as' ORDER BY p.type::text`,
      [copied.id],
    )
    assert.deepEqual(rows, [
      { name: '점수', show_as: { type: 'ring', divide_by: 100, color: 'red', show_number: false } },
      { name: '합', show_as: { type: 'bar', divide_by: 7, color: 'blue', show_number: true } },
    ])
  })
})
