/**
 * 지운 속성 되살리기 목록 — PR-1 (F-03-02)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 목록은 그 소스의 **지운 속성만** · 최근에 지운 것부터 · 다른 소스의 것은 안 보인다
 *   ② ★ 권한은 지우기 · 되살리기와 같다 — 보기만 되는 사람은 forbidden
 *   ③ 되살린 것은 목록에서 빠진다 · 셀 값은 그대로 돌아온다
 *   ④ 상한 `MAX_DELETED_PROPERTIES_LISTED`
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { withCommandTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import {
  MAX_DELETED_PROPERTIES_LISTED,
  addProperty,
  deleteProperty,
  listDeletedProperties,
  restoreProperty,
} from './property.ts'
import { getSchema } from './property-schema.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  other = await joinAs(fx.workspaceId, await createUser('다른 멤버'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const newTable = async (name = '표'): Promise<{ databaseId: string; dataSourceId: string }> => {
  const created = await createDatabase(fx.owner.ctx, { name })
  assert.equal(created.ok, true, '표 생성이 실패했다')
  if (!created.ok) throw new Error('unreachable')
  return { databaseId: created.value.id, dataSourceId: created.value.dataSourceId }
}

/** 속성을 더하고 id 를 준다. */
const addProp = async (dataSourceId: string, name: string): Promise<string> => {
  const added = await addProperty(fx.owner.ctx, dataSourceId, { name })
  assert.equal(added.ok, true, `속성 추가 실패: ${added.ok ? '' : added.reason}`)
  if (!added.ok) throw new Error('unreachable')
  const found = added.value.properties.find((p) => p.name === name)
  assert.ok(found)
  return found.id
}

const listOf = async (dataSourceId: string) => {
  const r = await listDeletedProperties(fx.owner.ctx, dataSourceId)
  assert.equal(r.ok, true, `목록 실패: ${r.ok ? '' : r.reason}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

describe('listDeletedProperties — 지운 속성의 목록', () => {
  test('★ 지운 것만 · 최근에 지운 것부터 보인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { dataSourceId } = await newTable()
    const a = await addProp(dataSourceId, '가')
    const b = await addProp(dataSourceId, '나')
    const c = await addProp(dataSourceId, '다')
    await addProp(dataSourceId, '남는 속성')

    assert.deepEqual(await listOf(dataSourceId), [], '지운 것이 없으면 빈 목록')

    // 지운 차례 — 가 → 다 → 나. 목록은 그 거꾸로(나 · 다 · 가)
    for (const id of [a, c, b]) assert.equal((await deleteProperty(fx.owner.ctx, dataSourceId, id)).ok, true)

    const list = await listOf(dataSourceId)
    assert.deepEqual(list.map((p) => p.name), ['나', '다', '가'])
    assert.deepEqual(list.map((p) => p.id), [b, c, a])
    assert.equal(list[0].type, 'rich_text')
    assert.ok(!Number.isNaN(Date.parse(list[0].deletedAt)), 'deletedAt 은 ISO 시각')
    assert.ok(Date.parse(list[0].deletedAt) >= Date.parse(list[2].deletedAt))
  })

  test('다른 표의 지운 속성은 안 보인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const one = await newTable('하나')
    const two = await newTable('둘')
    const inOne = await addProp(one.dataSourceId, '하나의 속성')
    const inTwo = await addProp(two.dataSourceId, '둘의 속성')
    assert.equal((await deleteProperty(fx.owner.ctx, one.dataSourceId, inOne)).ok, true)
    assert.equal((await deleteProperty(fx.owner.ctx, two.dataSourceId, inTwo)).ok, true)

    assert.deepEqual((await listOf(one.dataSourceId)).map((p) => p.name), ['하나의 속성'])
    assert.deepEqual((await listOf(two.dataSourceId)).map((p) => p.name), ['둘의 속성'])
  })

  test('★ 되살린 것은 목록에서 빠지고 · 속성과 셀이 스키마로 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { dataSourceId } = await newTable()
    const a = await addProp(dataSourceId, '되살릴 것')
    const b = await addProp(dataSourceId, '그대로 둘 것')
    for (const id of [a, b]) assert.equal((await deleteProperty(fx.owner.ctx, dataSourceId, id)).ok, true)
    assert.equal((await listOf(dataSourceId)).length, 2)

    const restored = await restoreProperty(fx.owner.ctx, dataSourceId, a)
    assert.equal(restored.ok, true)
    assert.deepEqual((await listOf(dataSourceId)).map((p) => p.id), [b])
    const schema = await getSchema(fx.owner.ctx, dataSourceId)
    assert.equal(schema.ok, true)
    if (schema.ok) assert.ok(schema.value.properties.some((p) => p.id === a))
  })

  test('이름이 겹치면 되살리기는 거부하고 목록은 그대로다 (duplicate_name)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { dataSourceId } = await newTable()
    const old = await addProp(dataSourceId, '겹침')
    assert.equal((await deleteProperty(fx.owner.ctx, dataSourceId, old)).ok, true)
    await addProp(dataSourceId, '겹침')

    const r = await restoreProperty(fx.owner.ctx, dataSourceId, old)
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.reason, 'duplicate_name')
    assert.deepEqual((await listOf(dataSourceId)).map((p) => p.id), [old])
  })

  test('★ 보기만 되는 사람은 목록을 못 본다 (forbidden) · 못 보는 사람은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, dataSourceId } = await newTable('읽기 전용 표')
    const id = await addProp(dataSourceId, '지운 것')
    assert.equal((await deleteProperty(fx.owner.ctx, dataSourceId, id)).ok, true)

    assert.equal((await stopInheriting(fx.owner.ctx, databaseId)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok, true)

    // 아직 아무 권한도 없다 — 존재를 알리지 않는다
    const hidden = await listDeletedProperties(other.ctx, dataSourceId)
    assert.equal(hidden.ok, false)
    if (!hidden.ok) assert.equal(hidden.reason, 'not_found')

    assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: other.userId }, 'view')).ok, true)
    const viewer = await listDeletedProperties(other.ctx, dataSourceId)
    assert.equal(viewer.ok, false)
    if (!viewer.ok) assert.equal(viewer.reason, 'forbidden')

    // 되살리기도 같은 판정이다
    const restore = await restoreProperty(other.ctx, dataSourceId, id)
    assert.equal(restore.ok, false)
    if (!restore.ok) assert.equal(restore.reason, 'forbidden')

    // 주인은 본다
    assert.equal((await listOf(dataSourceId)).length, 1)
  })

  test('uuid 가 아닌 주소는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const r = await listDeletedProperties(fx.owner.ctx, '여기는-uuid-가-아니다')
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.reason, 'not_found')
  })

  test('상한을 넘으면 최근 것만 상한만큼 준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { dataSourceId } = await newTable()
    const extra = 5
    const total = MAX_DELETED_PROPERTIES_LISTED + extra
    // 지운 줄을 직접 채운다(명령으로 100개를 지우면 느리다) — 지운 때가 서로 다르게
    await withCommandTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at, deleted_at)
         SELECT substr(md5('cap' || $1::text || n::text), 1, 21), $1::uuid, '지운 ' || n::text, 'rich_text'::property_type, '{}'::jsonb,
                'z' || lpad(n::text, 4, '0'), now(), now(), now() - (n * interval '1 minute')
           FROM generate_series(1, $2::int) AS n`,
        [dataSourceId, total],
      )
      return { ok: true, value: null } as const
    })
    const list = await listOf(dataSourceId)
    assert.equal(list.length, MAX_DELETED_PROPERTIES_LISTED)
    assert.equal(list[0].name, '지운 1', '가장 최근(1분 전)이 맨 앞')
    assert.equal(list[list.length - 1].name, `지운 ${MAX_DELETED_PROPERTIES_LISTED}`)
  })
})
