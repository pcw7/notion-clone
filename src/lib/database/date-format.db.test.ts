/**
 * 날짜 표시 형식의 저장 — DF-1 (04 F-04-12 · 정본 [보강 DF-1])
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { convertProperty } from './property-convert.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { createView } from './view.ts'
import { duplicateView } from './view-tabs.ts'
import { getView } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'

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

/** 그 data source 의 뷰마다 그 속성의 저장값 — 뷰가 만들어진 순서. */
const stored = (dataSourceId: string, name: string) =>
  query<{ date_format: string | null; time_format: string | null }>(
    `SELECT vp.date_format, vp.time_format FROM view_property vp
       JOIN view v ON v.id = vp.view_id
       JOIN property p ON p.id = vp.property_id
      WHERE v.data_source_id = $1 AND p.name = $2 AND p.deleted_at IS NULL
      ORDER BY v.order_idx`,
    [dataSourceId, name],
  )

async function makeTable() {
  // 개인 최상위 — 다른 멤버는 따로 준 권한만 갖는다
  const made = unwrap(await createDatabase(fx.owner.ctx, { name: '날짜 형식 시험', privateTop: true }))
  const ds = made.dataSourceId
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '날', type: 'date' }))
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '만든 때', type: 'created_time' }))
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  const schema = unwrap(await getSchema(fx.owner.ctx, ds))
  const idOf = (name: string) => schema.properties.find((p) => p.name === name)!.id
  const viewId = (await query<{ id: string }>(`SELECT id FROM view WHERE data_source_id = $1`, [ds]))[0]!.id
  return { databaseId: made.id, ds, viewId, dateId: idOf('날'), createdId: idOf('만든 때'), memoId: idOf('메모') }
}

describe('날짜 표시 형식 (DF-1)', () => {
  test('★ 바꾸면 그 뷰에만 남고 컬럼에 실린다 · 기본과 null 은 NULL', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, ds, viewId, dateId, createdId } = await makeTable()
    const other = unwrap(await createView(fx.owner.ctx, databaseId, { name: '다른 뷰', type: 'table', dataSourceId: ds }))

    unwrap(await setViewColumn(fx.owner.ctx, viewId, dateId, { dateFormat: 'relative', timeFormat: '12_hour' }))
    unwrap(await setViewColumn(fx.owner.ctx, viewId, createdId, { dateFormat: 'short' }))
    assert.deepEqual(await stored(ds, '날'), [{ date_format: 'relative', time_format: '12_hour' }, { date_format: null, time_format: null }])
    const columnOf = async (view: string) => unwrap(await getView(fx.owner.ctx, view)).columns.find((c) => c.propertyId === dateId)!
    assert.equal((await columnOf(viewId)).dateFormat, 'relative')
    assert.equal((await columnOf(viewId)).timeFormat, '12_hour')
    assert.equal('dateFormat' in (await columnOf(other.id)), false)

    // 하나만 보내면 다른 하나는 그대로
    unwrap(await setViewColumn(fx.owner.ctx, viewId, dateId, { dateFormat: 'full' }))
    assert.deepEqual((await stored(ds, '날'))[0], { date_format: null, time_format: '12_hour' })
    unwrap(await setViewColumn(fx.owner.ctx, viewId, dateId, { timeFormat: null }))
    assert.deepEqual((await stored(ds, '날'))[0], { date_format: null, time_format: null })
  })

  test('★ 모르는 이름 · 날짜가 아닌 속성은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ds, viewId, dateId, memoId } = await makeTable()
    for (const [id, input] of [
      [dateId, { dateFormat: 'iso' }],
      [dateId, { timeFormat: '24h' }],
      [dateId, { dateFormat: 3 }],
      [dateId, { dateFormat: 'short', timeFormat: '' }],
      [memoId, { dateFormat: 'short' }],
      [memoId, { timeFormat: null }],
    ] as const) {
      const got = await setViewColumn(fx.owner.ctx, viewId, id, input)
      assert.equal(got.ok === false && got.reason, 'invalid_date_format', JSON.stringify(input))
    }
    assert.deepEqual(await stored(ds, '날'), [{ date_format: null, time_format: null }])
    assert.deepEqual(await stored(ds, '메모'), [{ date_format: null, time_format: null }])
  })

  test('★ 권한은 열 폭 · 줄바꿈과 같다 — 보기만 있는 사람은 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, ds, viewId, dateId } = await makeTable()
    assert.ok((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    const wrap = await setViewColumn(viewer.ctx, viewId, dateId, { wrap: true })
    const got = await setViewColumn(viewer.ctx, viewId, dateId, { dateFormat: 'short' })
    assert.equal(wrap.ok, false)
    assert.equal(got.ok === false && got.reason, wrap.ok === false && wrap.reason)
    assert.deepEqual(await stored(ds, '날'), [{ date_format: null, time_format: null }])
  })

  test('★ 뷰 복제 · 데이터베이스 복제가 두 열을 옮긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, ds, viewId, dateId } = await makeTable()
    unwrap(await setViewColumn(fx.owner.ctx, viewId, dateId, { dateFormat: 'day_month_year', timeFormat: 'hidden' }))

    unwrap(await duplicateView(fx.owner.ctx, viewId, { personal: false }))
    const both = { date_format: 'day_month_year', time_format: 'hidden' }
    assert.deepEqual(await stored(ds, '날'), [both, both])

    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, databaseId, { content: false }))
    const copiedSource = (await query<{ id: string }>(`SELECT id FROM data_source WHERE owner_database_id = $1`, [copied.id]))[0]!.id
    assert.deepEqual(await stored(copiedSource, '날'), [both, both])
  })

  test('★ 타입을 날짜 아닌 것으로 바꾸면 모든 뷰에서 NULL — 되돌리면 돌아온다(UC-1)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ds, viewId, dateId, createdId } = await makeTable()
    unwrap(await setViewColumn(fx.owner.ctx, viewId, dateId, { dateFormat: 'short', timeFormat: '12_hour' }))
    unwrap(await setViewColumn(fx.owner.ctx, viewId, createdId, { dateFormat: 'relative' }))
    unwrap(await duplicateView(fx.owner.ctx, viewId, { personal: false }))

    unwrap(await convertProperty(fx.owner.ctx, ds, dateId, { type: 'rich_text' }))
    const none = { date_format: null, time_format: null }
    assert.deepEqual(await stored(ds, '날'), [none, none])
    // 다른 날짜 열은 그대로
    assert.equal((await stored(ds, '만든 때'))[0]!.date_format, 'relative')
    unwrap(await convertProperty(fx.owner.ctx, ds, dateId, { type: 'date' }))
    const back = { date_format: 'short', time_format: '12_hour' }
    assert.deepEqual(await stored(ds, '날'), [back, back])
  })
})
