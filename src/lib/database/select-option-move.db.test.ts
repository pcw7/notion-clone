/**
 * 옵션 순서 바꾸기 — OP-1 (F-03-04 · F-03-05 · 정본 §3.5 [보강 OP-1])
 *
 * 지키는 것.
 *   ① ★ 앞 · 뒤 · 맨 앞 · 맨 뒤로 옮기면 읽는 순서(`getSchema` 의 옵션 · `readOptionsOf`)가 바뀐다 · 스키마 버전이 오른다
 *   ② 제자리 · 자기 자신 기준은 성공이고 아무것도 안 바꾼다(버전도) · 앞 · 뒤를 둘 다 주거나 하나도 안 주면 invalid_position
 *   ③ 기준 옵션은 같은 속성의 옵션이어야 한다(다른 속성의 옵션 · 없는 옵션은 not_found)
 *   ④ 보기만 되는 사람 · 값만 고치는 사람은 forbidden · 낡은 버전은 schema_conflict
 *   ⑤ ★ status — 같은 그룹 안에서만: 다른 그룹의 옵션을 기준으로 주면 invalid_position · 같은 그룹은 된다 · 다른 그룹의 순서는 그대로
 *   ⑥ ★ 옵션의 순서를 쓰는 곳이 새 순서를 따른다 — select · status 로 정렬한 표의 행 순서
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { addSelectOption, moveSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { queryRows } from './query.ts'
import { createRow } from './row.ts'
import type { CellValue } from './property-types.ts'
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

/** 표 하나 — 단계(select · 가 · 나 · 다) · 진행(status · 기본 옵션 + 할 일에 "검토" · "점검") · 다른 select "구분"(가 · 나 와 다른 옵션 하나). */
async function table() {
  const ws = await createBareWorkspace('옵션 순서')
  const boss: Actor = await joinAs(ws, await createUser('대표'), 'owner')
  const mate: Actor = await joinAs(ws, await createUser('동료'), 'member')
  const db = unwrap(await createDatabase(boss.ctx, { name: `옵션 순서 ${Date.now()}`, privateTop: true }))
  const ds = db.dataSourceId
  unwrap(await addProperty(boss.ctx, ds, { name: '단계', type: 'select' }))
  unwrap(await addProperty(boss.ctx, ds, { name: '진행', type: 'status' }))
  unwrap(await addProperty(boss.ctx, ds, { name: '구분', type: 'select' }))
  const props = unwrap(await getSchema(boss.ctx, ds)).properties
  const stage = props.find((p) => p.name === '단계')!.id
  const progress = props.find((p) => p.name === '진행')!.id
  const kind = props.find((p) => p.name === '구분')!.id
  const title = props.find((p) => p.type === 'title')!.id
  const add = async (propertyId: string, name: string, group?: 'todo' | 'in_progress' | 'complete') =>
    unwrap(await addSelectOption(boss.ctx, ds, propertyId, group === undefined ? { name } : { name, group })).option.id
  const [a, b, c] = [await add(stage, '가'), await add(stage, '나'), await add(stage, '다')]
  const other = await add(kind, '타')
  const review = await add(progress, '검토', 'todo')
  const check = await add(progress, '점검', 'todo')
  /** 그 속성의 옵션 이름들 — 읽는 순서 그대로. */
  const names = async (propertyId: string) =>
    (unwrap(await getSchema(boss.ctx, ds)).properties.find((p) => p.id === propertyId)!.options ?? []).map((o) => o.name)
  const options = async (propertyId: string) => unwrap(await getSchema(boss.ctx, ds)).properties.find((p) => p.id === propertyId)!.options ?? []
  const versionOf = async () => (await query<{ v: string }>(`SELECT schema_version::text AS v FROM data_source WHERE id = $1`, [ds]))[0].v
  return { ws, boss, mate, db, ds, stage, progress, kind, title, a, b, c, other, review, check, names, options, versionOf }
}

describe('① ★ 앞 · 뒤 · 맨 앞 · 맨 뒤로', () => {
  test('읽는 순서가 바뀌고 스키마 버전이 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, stage, a, b, c, names, versionOf } = await table()
    assert.deepEqual(await names(stage), ['가', '나', '다'])

    let version = await versionOf()
    const moved = unwrap(await moveSelectOption(boss.ctx, ds, stage, a, { afterOptionId: b }))
    assert.equal(moved.moved, true)
    assert.deepEqual(await names(stage), ['나', '가', '다'], '뒤로 한 칸')
    assert.notEqual(await versionOf(), version, '버전이 올랐다')
    assert.equal(moved.schemaVersion, await versionOf())

    unwrap(await moveSelectOption(boss.ctx, ds, stage, c, { beforeOptionId: a }))
    assert.deepEqual(await names(stage), ['나', '다', '가'], '앞으로 한 칸')

    unwrap(await moveSelectOption(boss.ctx, ds, stage, a, { beforeOptionId: b }))
    assert.deepEqual(await names(stage), ['가', '나', '다'], '맨 앞으로')

    unwrap(await moveSelectOption(boss.ctx, ds, stage, a, { afterOptionId: c }))
    assert.deepEqual(await names(stage), ['나', '다', '가'], '맨 뒤로')

    // 여러 번 끼워 넣어도 순서 키가 서로 어긋나지 않는다(전부 읽는 순서가 곧 키 순서)
    version = await versionOf()
    for (let i = 0; i < 12; i += 1) {
      unwrap(await moveSelectOption(boss.ctx, ds, stage, i % 2 === 0 ? b : c, { beforeOptionId: i % 2 === 0 ? c : b }))
    }
    const keys = (await query<{ order_idx: string }>(`SELECT order_idx FROM select_option WHERE property_id = $1 ORDER BY order_idx COLLATE "C"`, [stage])).map(
      (r) => r.order_idx,
    )
    assert.equal(new Set(keys).size, 3, '키는 겹치지 않는다')
    assert.notEqual(await versionOf(), version)
  })
})

describe('② 제자리 · 자리의 모양', () => {
  test('자기 자신 기준 · 이미 그 자리는 성공이고 버전도 그대로 · 앞 · 뒤 둘 다 · 하나도 없음은 invalid_position', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, stage, a, b, c, names, versionOf } = await table()
    const version = await versionOf()
    for (const [id, position] of [
      [b, { beforeOptionId: b }],
      [b, { afterOptionId: b }],
      [b, { beforeOptionId: c }], // 이미 다 의 앞이다
      [b, { afterOptionId: a }], // 이미 가 의 뒤다
      [a, { beforeOptionId: b }],
      [c, { afterOptionId: b }],
    ] as const) {
      const r = unwrap(await moveSelectOption(boss.ctx, ds, stage, id, position))
      assert.equal(r.moved, false, JSON.stringify(position))
    }
    assert.deepEqual(await names(stage), ['가', '나', '다'])
    assert.equal(await versionOf(), version, '버전을 올리지 않았다')

    for (const position of [{}, { beforeOptionId: a, afterOptionId: c }]) {
      const bad = await moveSelectOption(boss.ctx, ds, stage, b, position)
      assert.ok(!bad.ok && bad.reason === 'invalid_position', JSON.stringify(position))
    }
  })
})

describe('③ 기준 옵션은 같은 속성의 옵션', () => {
  test('다른 속성의 옵션 · 없는 옵션 · uuid 가 아닌 것은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, stage, a, b, other, names, versionOf } = await table()
    const version = await versionOf()
    for (const [id, position] of [
      [a, { beforeOptionId: other }],
      [other, { beforeOptionId: a }], // 옮기는 쪽이 다른 속성의 옵션
      [a, { beforeOptionId: '00000000-0000-4000-8000-000000000000' }],
      [a, { afterOptionId: 'not-a-uuid' }],
      [a, { afterOptionId: 7 }],
    ] as const) {
      const r = await moveSelectOption(boss.ctx, ds, stage, id, position)
      assert.ok(!r.ok && r.reason === 'not_found', JSON.stringify(position))
    }
    assert.deepEqual(await names(stage), ['가', '나', '다'])
    assert.equal(await versionOf(), version)
    assert.ok(b)
  })
})

describe('④ 권한 · 낡은 버전', () => {
  test('보기만 · 값만 고치는 사람은 forbidden · 낡은 버전은 schema_conflict', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate, db, ds, stage, a, b, names, versionOf } = await table()
    for (const level of ['view', 'edit_content'] as const) {
      assert.ok((await grantAccess(boss.ctx, db.id, { type: 'user', id: mate.userId }, level)).ok)
      const r = await moveSelectOption(mate.ctx, ds, stage, a, { afterOptionId: b })
      assert.ok(!r.ok && r.reason === 'forbidden', `${level}: ${JSON.stringify(r)}`)
    }
    assert.deepEqual(await names(stage), ['가', '나', '다'], '아무것도 옮기지 않았다')

    const stale = await moveSelectOption(boss.ctx, ds, stage, a, { afterOptionId: b }, '0')
    assert.ok(!stale.ok && stale.reason === 'schema_conflict')
    const fresh = unwrap(await moveSelectOption(boss.ctx, ds, stage, a, { afterOptionId: b }, await versionOf()))
    assert.equal(fresh.moved, true)
  })
})

describe('⑤ ★ status — 같은 그룹 안에서만', () => {
  test('다른 그룹의 옵션을 기준으로 주면 거부 · 같은 그룹은 되고 다른 그룹의 순서는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, progress, review, check, options, versionOf } = await table()
    const before = await options(progress)
    const todoOf = (list: typeof before) => list.filter((o) => o.group === 'todo').map((o) => o.name)
    const restOf = (list: typeof before) => list.filter((o) => o.group !== 'todo').map((o) => o.id)
    assert.deepEqual(todoOf(before).slice(-2), ['검토', '점검'])
    const other = before.find((o) => o.group === 'in_progress')!
    const done = before.find((o) => o.group === 'complete')!

    const version = await versionOf()
    for (const position of [{ beforeOptionId: other.id }, { afterOptionId: done.id }]) {
      const r = await moveSelectOption(boss.ctx, ds, progress, review, position)
      assert.ok(!r.ok && r.reason === 'invalid_position', JSON.stringify(position))
    }
    // 반대로 — 진행 중 옵션을 할 일 옵션 기준으로도 안 된다
    const reverse = await moveSelectOption(boss.ctx, ds, progress, other.id, { beforeOptionId: review })
    assert.ok(!reverse.ok && reverse.reason === 'invalid_position')
    assert.equal(await versionOf(), version, '거부는 버전을 올리지 않는다')
    assert.deepEqual((await options(progress)).map((o) => o.id), before.map((o) => o.id))

    // 같은 그룹 — 점검 을 검토 앞으로 · 그 그룹의 맨 앞으로
    unwrap(await moveSelectOption(boss.ctx, ds, progress, check, { beforeOptionId: review }))
    const after = await options(progress)
    assert.deepEqual(todoOf(after).slice(-2), ['점검', '검토'])
    const first = before.find((o) => o.group === 'todo')!
    unwrap(await moveSelectOption(boss.ctx, ds, progress, check, { beforeOptionId: first.id }))
    assert.equal(todoOf(await options(progress))[0], '점검', '그룹의 맨 앞으로')
    unwrap(await moveSelectOption(boss.ctx, ds, progress, check, { afterOptionId: review }))
    assert.deepEqual(todoOf(await options(progress)).slice(-2), ['검토', '점검'], '그룹의 맨 뒤로')
    // 다른 그룹의 옵션들은 순서도 그대로다
    assert.deepEqual(restOf(await options(progress)), restOf(before))
  })
})

describe('⑥ ★ 옵션의 순서를 쓰는 곳 — 정렬', () => {
  test('select · status 로 정렬한 표의 행 순서가 새 옵션 순서를 따른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, ds, stage, progress, title, a, b, c, review, check } = await table()
    const ids = new Map<string, string>()
    const row = async (name: string, propertyId: string, value: CellValue) => {
      const id = unwrap(
        await createRow(boss.ctx, ds, { cells: [{ propertyId: title, value: { type: 'title', title: [textRun(name)] } }, { propertyId, value }] }),
      ).id
      ids.set(id, name)
    }
    const sel = (id: string): CellValue => ({ type: 'select', select: { id } })
    const sta = (id: string): CellValue => ({ type: 'status', status: { id } })
    await row('r가', stage, sel(a))
    await row('r나', stage, sel(b))
    await row('r다', stage, sel(c))
    await row('s검토', progress, sta(review))
    await row('s점검', progress, sta(check))
    const order = async (propertyId: string, prefix: string) =>
      unwrap(await queryRows(boss.ctx, ds, { sorts: [{ property_id: propertyId, direction: 'asc' }], limit: 50 })).rows
        .map((r) => ids.get(r.id) ?? '')
        .filter((n) => n.startsWith(prefix))

    assert.deepEqual(await order(stage, 'r'), ['r가', 'r나', 'r다'])
    unwrap(await moveSelectOption(boss.ctx, ds, stage, c, { beforeOptionId: a }))
    assert.deepEqual(await order(stage, 'r'), ['r다', 'r가', 'r나'], 'select — 맨 앞으로 옮긴 옵션의 행이 먼저')

    assert.deepEqual(await order(progress, 's'), ['s검토', 's점검'])
    unwrap(await moveSelectOption(boss.ctx, ds, progress, check, { beforeOptionId: review }))
    assert.deepEqual(await order(progress, 's'), ['s점검', 's검토'], 'status — 같은 그룹 안의 순서')
  })
})
