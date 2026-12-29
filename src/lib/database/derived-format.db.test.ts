/**
 * 수식 · 롤업의 표시 형식 — DF-2 (03 F-03-03 · F-03-11 · F-03-12 · 04 F-04-12 · 정본 [보강 DF-2])
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty, updateProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { addFormulaProperty, updateFormulaExpression } from './formula-property.ts'
import { addRelationProperty } from './relation.ts'
import { addRollupProperty, computeRollups, updateRollupProperty } from './rollup.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { getView } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'
import type { MvpPropertyType } from './property-types.ts'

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

/** 프로젝트 ← 작업. 프로젝트 표의 "작업들" 로 작업의 금액 · 마감을 모은다. */
async function world() {
  const tasks = await newTable('작업')
  const projects = await newTable('프로젝트')
  const money = await tasks.prop('금액', 'number')
  const due = await tasks.prop('마감', 'date')
  unwrap(await updateProperty(fx.owner.ctx, tasks.ds, money, { numberFormat: 'won' }))
  const made = unwrap(
    await addRelationProperty(fx.owner.ctx, tasks.ds, { name: '프로젝트', targetDataSourceId: projects.ds, twoWay: { name: '작업들' } }),
  )
  const rollup = async (name: string, targetPropertyId: string, fn: 'sum' | 'count' | 'earliest_date' | 'average') =>
    unwrap(await addRollupProperty(fx.owner.ctx, projects.ds, { name, relationPropertyId: made.syncedPropertyId!, targetPropertyId, function: fn }))
      .propertyId
  const formula = async (name: string, expression: string) =>
    unwrap(await addFormulaProperty(fx.owner.ctx, projects.ds, { name, expression })).propertyId
  return { tasks, projects, money, due, rollup, formula }
}

const configOf = async (id: string) =>
  (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE id = $1`, [id]))[0]!.config

const columnOf = async (viewId: string, id: string) => unwrap(await getView(fx.owner.ctx, viewId)).columns.find((c) => c.propertyId === id)!

const setFormat = (ds: string, id: string, numberFormat: unknown, ctx = fx.owner.ctx) => updateProperty(ctx, ds, id, { numberFormat })

describe('수식 · 롤업의 표시 형식 (DF-2)', () => {
  test('★ 결과가 수인 수식 · 롤업에만 · 아는 이름만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const twice = await w.formula('두 배', '1 * 2')
    const words = await w.formula('글', '"글"')
    const total = await w.rollup('합', w.money, 'sum')
    const count = await w.rollup('수', w.money, 'count')
    const earliest = await w.rollup('이른', w.due, 'earliest_date')
    const title = await w.projects.prop('메모', 'rich_text')

    assert.equal(reasonOf(await setFormat(w.projects.ds, twice, 'percent')), 'ok')
    assert.equal(reasonOf(await setFormat(w.projects.ds, total, 'dollar')), 'ok')
    for (const [id, format] of [
      [words, 'won'],
      [count, 'won'],
      [earliest, 'won'],
      [title, 'won'],
      [twice, 'ruble'],
      [total, 'ruble'],
      [twice, null],
    ] as const) {
      assert.equal(reasonOf(await setFormat(w.projects.ds, id, format)), 'invalid_config', `${id} ${format}`)
    }
    assert.equal((await configOf(count)).format, undefined)
  })

  test('★ `number` — 수식은 키를 지우고 · 롤업은 적는다 · 롤업의 null 은 물려받기로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const twice = await w.formula('두 배', '1 * 2')
    const total = await w.rollup('합', w.money, 'sum')

    unwrap(await setFormat(w.projects.ds, twice, 'won'))
    unwrap(await setFormat(w.projects.ds, twice, 'number'))
    assert.equal('format' in (await configOf(twice)), false)

    unwrap(await setFormat(w.projects.ds, total, 'number'))
    assert.equal((await configOf(total)).format, 'number')
    assert.equal((await columnOf(w.projects.viewId, total)).numberFormat, 'number')
    unwrap(await setFormat(w.projects.ds, total, null))
    assert.equal('format' in (await configOf(total)), false)
    assert.equal('numberFormat' in (await columnOf(w.projects.viewId, total)), false)
  })

  test('★ 식을 고쳐도 · 롤업의 계산을 바꿔도 형식이 남는다 — 수가 아닌 동안은 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const twice = await w.formula('두 배', '1 * 2')
    const total = await w.rollup('합', w.money, 'sum')
    unwrap(await setFormat(w.projects.ds, twice, 'percent'))
    unwrap(await setFormat(w.projects.ds, total, 'dollar'))

    unwrap(await updateFormulaExpression(fx.owner.ctx, w.projects.ds, twice, { expression: '1 * 3' }))
    assert.equal((await configOf(twice)).format, 'percent')
    unwrap(await updateFormulaExpression(fx.owner.ctx, w.projects.ds, twice, { expression: '"글"' }))
    assert.equal((await configOf(twice)).format, 'percent')
    assert.equal('numberFormat' in (await columnOf(w.projects.viewId, twice)), false)
    unwrap(await updateFormulaExpression(fx.owner.ctx, w.projects.ds, twice, { expression: '1 * 4' }))
    assert.equal((await columnOf(w.projects.viewId, twice)).numberFormat, 'percent')

    unwrap(await updateRollupProperty(fx.owner.ctx, w.projects.ds, total, { function: 'average' }))
    assert.equal((await configOf(total)).format, 'dollar')
    assert.equal((await configOf(total)).function, 'average')
  })

  test('★ 대상의 형식을 물려받는다 — 대상 표를 볼 수 없으면 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const total = await w.rollup('합', w.money, 'sum')
    assert.ok((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)

    const formatSeenBy = async (ctx: Actor['ctx']) => {
      const info = unwrap(await computeRollups(ctx, w.projects.ds, [])).columns[total]
      assert.equal(info?.state, 'ok')
      return info?.state === 'ok' ? info.targetFormat : undefined
    }
    assert.equal(await formatSeenBy(fx.owner.ctx), 'won')
    assert.equal(await formatSeenBy(viewer.ctx), undefined)

    // 대상 표를 볼 수 있게 되면 온다
    assert.ok((await stopInheriting(fx.owner.ctx, w.tasks.databaseId)).ok)
    assert.ok((await grantAccess(fx.owner.ctx, w.tasks.databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    assert.equal(await formatSeenBy(viewer.ctx), 'won')
    assert.ok((await revokeAccess(fx.owner.ctx, w.tasks.databaseId, { type: 'user', id: viewer.userId })).ok)
  })

  test('★ 보기만 있는 사람은 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const total = await w.rollup('합', w.money, 'sum')
    assert.ok((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    const got = await setFormat(w.projects.ds, total, 'won', viewer.ctx)
    assert.equal(got.ok, false)
    assert.equal('format' in (await configOf(total)), false)
  })

  test('★ 데이터베이스 복제가 형식을 옮긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const twice = await w.formula('두 배', '1 * 2')
    const total = await w.rollup('합', w.money, 'sum')
    unwrap(await setFormat(w.projects.ds, twice, 'percent'))
    unwrap(await setFormat(w.projects.ds, total, 'number'))

    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, w.projects.databaseId, { content: false }))
    const rows = await query<{ name: string; format: string | null }>(
      `SELECT p.name, p.config ->> 'format' AS format FROM property p JOIN data_source d ON d.id = p.data_source_id
        WHERE d.owner_database_id = $1 AND p.type::text IN ('formula', 'rollup') ORDER BY p.type::text`,
      [copied.id],
    )
    assert.deepEqual(rows, [
      { name: '두 배', format: 'percent' },
      { name: '합', format: 'number' },
    ])
  })

  test('★ 날짜 형식은 결과가 날짜인 수식 · 롤업에도 — 수 · 개수는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const day = await w.formula('그날', 'today()')
    const twice = await w.formula('두 배', '1 * 2')
    const earliest = await w.rollup('이른', w.due, 'earliest_date')
    const count = await w.rollup('수', w.due, 'count')

    for (const id of [day, earliest]) {
      unwrap(await setViewColumn(fx.owner.ctx, w.projects.viewId, id, { dateFormat: 'short' }))
      assert.equal((await columnOf(w.projects.viewId, id)).dateFormat, 'short')
    }
    for (const id of [twice, count]) {
      const got = await setViewColumn(fx.owner.ctx, w.projects.viewId, id, { dateFormat: 'short' })
      assert.equal(reasonOf(got), 'invalid_date_format')
    }
  })
})
