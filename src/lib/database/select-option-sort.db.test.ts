/**
 * 옵션을 이름순으로 — OP-2 (F-03-04 · F-03-05 · 정본 §3.5 [보강 OP-2])
 *
 * 지키는 것: 가나다 · 거꾸로 · 숫자 이름 · 한글과 영문 · status 의 그룹 안 · 이미 그 차례면 버전 그대로 · 권한 · 잠금 · 낡은 버전 ·
 * 보드의 열과 옵션 정렬이 새 차례를 따른다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from './database.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { addProperty } from './property.ts'
import { addSelectOption, sortSelectOptions } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { queryRows } from './query.ts'
import { queryGroups } from './group.ts'
import { createRow } from './row.ts'
import { createView } from './view.ts'
import { grantAccess } from '../permissions/acl.ts'
import { query } from '../db/pool.ts'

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

async function table() {
  const ws = await createBareWorkspace('옵션 이름순')
  const boss: Actor = await joinAs(ws, await createUser('대표'), 'owner')
  const mate: Actor = await joinAs(ws, await createUser('동료'), 'member')
  const db = unwrap(await createDatabase(boss.ctx, { name: `옵션 이름순 ${Date.now()}`, privateTop: true }))
  const ds = db.dataSourceId
  unwrap(await addProperty(boss.ctx, ds, { name: '단계', type: 'select' }))
  unwrap(await addProperty(boss.ctx, ds, { name: '진행', type: 'status' }))
  unwrap(await addProperty(boss.ctx, ds, { name: '글', type: 'rich_text' }))
  const props = unwrap(await getSchema(boss.ctx, ds)).properties
  const stage = props.find((p) => p.name === '단계')!.id
  const progress = props.find((p) => p.name === '진행')!.id
  const text = props.find((p) => p.name === '글')!.id
  const title = props.find((p) => p.type === 'title')!.id
  const add = async (propertyId: string, name: string, group?: 'todo' | 'in_progress' | 'complete') =>
    unwrap(await addSelectOption(boss.ctx, ds, propertyId, group === undefined ? { name } : { name, group })).option.id
  const options = async (propertyId: string) => unwrap(await getSchema(boss.ctx, ds)).properties.find((p) => p.id === propertyId)!.options ?? []
  const names = async (propertyId: string) => (await options(propertyId)).map((o) => o.name)
  const versionOf = async () => (await query<{ v: string }>(`SELECT schema_version::text AS v FROM data_source WHERE id = $1`, [ds]))[0].v
  return { boss, mate, db, ds, stage, progress, text, title, add, options, names, versionOf }
}

describe('이름순 · 거꾸로', () => {
  test('숫자 · 한글 · 영문 — 버전은 바뀔 때만 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, stage, add, names, versionOf } = await table()
    for (const name of ['b', '10', '나', '2', 'A', '가', '1']) await add(stage, name)

    const before = await versionOf()
    const sorted = unwrap(await sortSelectOptions(boss.ctx, ds, stage, 'asc'))
    assert.equal(sorted.sorted, true)
    assert.deepEqual(await names(stage), ['1', '2', '10', '가', '나', 'A', 'b'])
    assert.equal(Number(await versionOf()), Number(before) + 1, '버전은 한 번')

    const again = unwrap(await sortSelectOptions(boss.ctx, ds, stage, 'asc'))
    assert.equal(again.sorted, false)
    assert.equal(again.schemaVersion, sorted.schemaVersion)
    assert.equal(await versionOf(), sorted.schemaVersion, '이미 그 차례면 그대로')

    unwrap(await sortSelectOptions(boss.ctx, ds, stage, 'desc'))
    assert.deepEqual(await names(stage), ['b', 'A', '나', '가', '10', '2', '1'])

    // 새 옵션은 늘어놓은 뒤에도 맨 뒤에 선다
    await add(stage, '0')
    assert.deepEqual((await names(stage)).at(-1), '0')
  })

  test('status 는 그룹 안에서만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, progress, add, options } = await table()
    await add(progress, '하', 'todo')
    await add(progress, '가', 'todo')
    await add(progress, '0 검수', 'complete')
    const groupsBefore = (await options(progress)).map((o) => o.group)

    unwrap(await sortSelectOptions(boss.ctx, ds, progress, 'asc'))
    const after = await options(progress)
    assert.deepEqual(after.map((o) => o.group), groupsBefore, '그룹 차례는 그대로')
    for (const group of ['todo', 'in_progress', 'complete']) {
      const inGroup = after.filter((o) => o.group === group).map((o) => o.name)
      assert.deepEqual(inGroup, [...inGroup].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })), group)
    }
  })

  test('보드의 열 차례와 옵션 정렬이 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, db, ds, stage, title, add, names } = await table()
    const ids = new Map<string, string>()
    for (const name of ['다', '가', '나']) ids.set(name, await add(stage, name))
    for (const name of ['다', '가', '나']) {
      unwrap(
        await createRow(boss.ctx, ds, {
          cells: [
            { propertyId: title, value: { type: 'title', title: [textRun(name)] } },
            { propertyId: stage, value: { type: 'select', select: { id: ids.get(name)! } } },
          ],
        }),
      )
    }
    const board = unwrap(await createView(boss.ctx, db.id, { type: 'board', name: '보드', groupBy: { property_id: stage } }))
    unwrap(await sortSelectOptions(boss.ctx, ds, stage, 'asc'))
    assert.deepEqual(await names(stage), ['가', '나', '다'])

    const groups = unwrap(await queryGroups(boss.ctx, board.id, {})).groups
    const byId = new Map([...ids].map(([name, id]) => [id, name]))
    assert.deepEqual(groups.map((g) => byId.get(g.key ?? '')).filter(Boolean), ['가', '나', '다'])

    const rows = unwrap(await queryRows(boss.ctx, ds, { sorts: [{ property_id: stage, direction: 'asc' }] })).rows
    assert.deepEqual(
      rows.map((r) => JSON.stringify(r.properties[title]).match(/[가나다]/)![0]),
      ['가', '나', '다'],
    )
  })
})

describe('거부', () => {
  test('방향 · 타입 · 낡은 버전 · 권한 · 잠금', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate, db, ds, stage, text, add, names, versionOf } = await table()
    await add(stage, '나')
    await add(stage, '가')

    assert.equal(reasonOf(await sortSelectOptions(boss.ctx, ds, stage, 'up')), 'invalid_position')
    assert.equal(reasonOf(await sortSelectOptions(boss.ctx, ds, text, 'asc')), 'unsupported_type')
    assert.equal(reasonOf(await sortSelectOptions(boss.ctx, ds, 'nothing', 'asc')), 'not_found')
    assert.equal(reasonOf(await sortSelectOptions(boss.ctx, ds, stage, 'asc', String(Number(await versionOf()) - 1))), 'schema_conflict')
    assert.equal(reasonOf(await sortSelectOptions(mate.ctx, ds, stage, 'asc')), 'not_found', '못 보는 사람')
    assert.equal((await grantAccess(boss.ctx, db.id, { type: 'user', id: mate.userId }, 'view')).ok, true)
    assert.equal(reasonOf(await sortSelectOptions(mate.ctx, ds, stage, 'asc')), 'forbidden', '보기만 되는 사람')
    unwrap(await setDatabaseLock(boss.ctx, db.id, true))
    assert.equal(reasonOf(await sortSelectOptions(boss.ctx, ds, stage, 'asc')), 'locked')
    assert.deepEqual(await names(stage), ['나', '가'], '아무것도 안 바뀌었다')
  })
})
