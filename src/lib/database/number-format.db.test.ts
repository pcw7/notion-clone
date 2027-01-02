/**
 * 숫자 표시 형식의 저장 — NF-1 (03 F-03-03 · 정본 [보강 NF-1])
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty, updateProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { convertProperty } from './property-convert.ts'
import { duplicateDatabase } from './duplicate-database.ts'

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

const configOf = async (dataSourceId: string, name: string) =>
  (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE data_source_id = $1 AND name = $2 AND deleted_at IS NULL`, [dataSourceId, name]))[0]!.config

async function makeTable() {
  // 개인 최상위 — 다른 멤버는 따로 준 권한만 갖는다
  const made = unwrap(await createDatabase(fx.owner.ctx, { name: '숫자 형식 시험', privateTop: true }))
  const ds = made.dataSourceId
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '값', type: 'number' }))
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  const schema = unwrap(await getSchema(fx.owner.ctx, ds))
  const idOf = (name: string) => schema.properties.find((p) => p.name === name)!.id
  return { databaseId: made.id, ds, valueId: idOf('값'), memoId: idOf('메모') }
}

describe('숫자 표시 형식 (NF-1)', () => {
  test('★ 바꾸면 config 에 남고, number 로 돌리면 열쇠가 없어진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ds, valueId } = await makeTable()
    unwrap(await updateProperty(fx.owner.ctx, ds, valueId, { numberFormat: 'won' }))
    assert.equal((await configOf(ds, '값')).format, 'won')
    unwrap(await updateProperty(fx.owner.ctx, ds, valueId, { numberFormat: 'number' }))
    assert.equal('format' in (await configOf(ds, '값')), false)
  })

  test('★ 모르는 이름 · 숫자가 아닌 속성 · 설정과 함께는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ds, valueId, memoId } = await makeTable()
    for (const [id, input] of [
      [valueId, { numberFormat: 'krw' }],
      [valueId, { numberFormat: 3 }],
      [valueId, { config: { format: 'krw' } }],
      [memoId, { numberFormat: 'won' }],
      [valueId, { numberFormat: 'won', config: {} }],
    ] as const) {
      const got = await updateProperty(fx.owner.ctx, ds, id, input)
      assert.equal(got.ok === false && got.reason, 'invalid_config', JSON.stringify(input))
    }
    const added = await addProperty(fx.owner.ctx, ds, { name: '나쁜 것', type: 'number', config: { format: 'krw' } })
    assert.equal(added.ok, false)
    assert.equal('format' in (await configOf(ds, '값')), false)
  })

  test('★ 보기만 있는 사람은 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, ds, valueId } = await makeTable()
    assert.ok((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    const got = await updateProperty(viewer.ctx, ds, valueId, { numberFormat: 'won' })
    assert.equal(got.ok, false)
    assert.equal('format' in (await configOf(ds, '값')), false)
  })

  test('★ 타입을 바꾸면 사라지고, 데이터베이스를 복제하면 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, ds, valueId } = await makeTable()
    unwrap(await updateProperty(fx.owner.ctx, ds, valueId, { numberFormat: 'percent' }))

    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, databaseId, { content: false }))
    const copiedSource = (await query<{ id: string }>(`SELECT id FROM data_source WHERE owner_database_id = $1`, [copied.id]))[0]!.id
    assert.equal((await configOf(copiedSource, '값')).format, 'percent')

    unwrap(await convertProperty(fx.owner.ctx, ds, valueId, { type: 'rich_text' }))
    assert.equal('format' in (await configOf(ds, '값')), false)
    // 원래 타입으로 바꾸면 되돌리기라 형식이 돌아온다(UC-1)
    unwrap(await convertProperty(fx.owner.ctx, ds, valueId, { type: 'number' }))
    assert.equal((await configOf(ds, '값')).format, 'percent')
  })
})
