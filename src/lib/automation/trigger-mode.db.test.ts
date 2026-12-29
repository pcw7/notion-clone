/**
 * DB automation — 트리거 모드 "모두" · 조건의 "여러 옵션 중 하나" (DA-1, DB 필요)
 *
 * 정본 §3.10 [보강 DA-1]. 이 파일이 지키는 것.
 *
 *   ① `all` — 같은 창 안에서 모든 트리거가 맞아야 실행한다(하나만 바꾸면 안 된다 · 행 추가 + 값 편집도)
 *   ② `any` · 모드 없음 — 기존 그대로(하나라도 · 읽으면 `any`)
 *   ③ or 조건 — A 또는 B 면 실행하고 C 면 하지 않는다
 *   ④ 저장 검사 — 다른 속성의 잎 · 잎 1개 · 11개 · 모르는 모드는 거부한다
 *
 * 반사실: `all` 을 `some` 으로 판정하면 ①, or 를 첫 잎만 보면 ③, 잎마다 속성을 대지 않으면 ④ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { createRow, updateCells } from '../database/row.ts'
import { createDbAutomation, listDbAutomations, updateDbAutomation } from './db-automation.ts'
import { runAutomationDispatch } from './dispatch.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${JSON.stringify(r)}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

type Table = { ds: string; qty: string; done: string; stage: string; a: string; b: string; c: string; row: string }

/** 표 하나 — 수량(숫자) · 완료(체크) · 단계(select A · B · C) · 행 하나. */
async function table(name: string): Promise<Table> {
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = db.dataSourceId
  const idOf = (props: readonly { id: string; name: string }[], n: string) => props.find((p) => p.name === n)!.id
  const qty = idOf(unwrap(await addProperty(fx.owner.ctx, ds, { name: '수량', type: 'number' })).properties, '수량')
  const done = idOf(unwrap(await addProperty(fx.owner.ctx, ds, { name: '완료', type: 'checkbox' })).properties, '완료')
  const stage = idOf(unwrap(await addProperty(fx.owner.ctx, ds, { name: '단계', type: 'select' })).properties, '단계')
  const a = unwrap(await addSelectOption(fx.owner.ctx, ds, stage, { name: 'A' })).option.id
  const b = unwrap(await addSelectOption(fx.owner.ctx, ds, stage, { name: 'B' })).option.id
  const c = unwrap(await addSelectOption(fx.owner.ctx, ds, stage, { name: 'C' })).option.id
  const row = unwrap(await createRow(fx.owner.ctx, ds)).id
  return { ds, qty, done, stage, a, b, c, row }
}

const num = (propertyId: string, n: number) => ({ propertyId, value: { type: 'number' as const, number: n } })
const pick = (propertyId: string, id: string) => ({ propertyId, value: { type: 'select' as const, select: { id } } })
const editAction = (tb: Table) => ({ type: 'edit_property', config: { v: 1, cells: [{ propertyId: tb.done, value: { type: 'checkbox', checkbox: true } }] } })
const onEdited = (propertyId: string, condition: unknown = null) => ({ type: 'property_edited', propertyId, condition })
const leaf = (propertyId: string, value: string) => ({ property_id: propertyId, operator: 'equals', value })
const setCells = async (row: string, cells: ReturnType<typeof num>[] | ReturnType<typeof pick>[]) =>
  unwrap(await updateCells(fx.owner.ctx, row, { cells: cells as never }))
/** 창이 끝난 뒤의 판 — 이 워크스페이스의 묶음만. */
const dispatch = () => runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
const runCount = async (automationId: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation_run WHERE automation_id = $1`, [automationId]))[0].n

describe('① 모드 all', () => {
  test('★ 둘 중 하나만 바꾸면 실행하지 않고 · 같은 창에서 둘 다 바꾸면 실행한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('모두 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '둘 다 바뀌면',
      triggerMode: 'all',
      triggers: [onEdited(tb.qty), onEdited(tb.stage)],
      actions: [editAction(tb)],
    }))
    assert.equal(auto.triggerMode, 'all')
    await setCells(tb.row, [num(tb.qty, 3)])
    await dispatch()
    assert.equal(await runCount(auto.id), 0, '하나만 바꿨다')
    await setCells(tb.row, [num(tb.qty, 4)])
    await setCells(tb.row, [pick(tb.stage, tb.a)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1, '같은 창에서 둘 다 바꿨다')
  })

  test('★ 행 추가 + 값 편집 — 새 행에 값까지 채워야 실행한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('추가 편집 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '추가되고 수량이 바뀌면',
      triggerMode: 'all',
      triggers: [{ type: 'page_added' }, onEdited(tb.qty)],
      actions: [editAction(tb)],
    }))
    await dispatch() // 앞의 표 준비에서 쌓인 것을 비운다
    const added = unwrap(await createRow(fx.owner.ctx, tb.ds)).id
    await dispatch()
    assert.equal(await runCount(auto.id), 0, '행만 추가했다')
    const both = unwrap(await createRow(fx.owner.ctx, tb.ds)).id
    await setCells(both, [num(tb.qty, 9)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1, '추가하고 같은 창에서 값도 채웠다')
    assert.notEqual(added, both)
  })

  test('트리거가 하나면 모드가 all 이어도 any 와 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('하나 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '하나',
      triggerMode: 'all',
      triggers: [onEdited(tb.qty)],
      actions: [editAction(tb)],
    }))
    await setCells(tb.row, [num(tb.qty, 2)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1)
  })
})

describe('② any · 모드 없음', () => {
  test('★ 모드를 주지 않으면 any 로 저장 · 읽힌다 — 하나만 바꿔도 실행한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('기존 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '하나라도',
      triggers: [onEdited(tb.qty), onEdited(tb.stage)],
      actions: [editAction(tb)],
    }))
    assert.equal(auto.triggerMode, 'any')
    const listed = unwrap(await listDbAutomations(fx.owner.ctx, tb.ds))
    assert.equal(listed.find((x) => x.id === auto.id)?.triggerMode, 'any')
    await setCells(tb.row, [num(tb.qty, 5)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1)
  })

  test('고치면 모드가 바뀐다 — 모드를 주지 않은 고치기는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('고치기 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '고칠 것',
      triggers: [onEdited(tb.qty), onEdited(tb.stage)],
      actions: [editAction(tb)],
    }))
    const all = unwrap(await updateDbAutomation(fx.owner.ctx, tb.ds, auto.id, { triggerMode: 'all' }))
    assert.equal(all.triggerMode, 'all')
    const renamed = unwrap(await updateDbAutomation(fx.owner.ctx, tb.ds, auto.id, { name: '새 이름' }))
    assert.equal(renamed.triggerMode, 'all', '이름만 고치면 모드는 그대로다')
  })
})

describe('③ or 조건', () => {
  test('★ A 또는 B — A 로 바꾸면 실행하고 C 로 바꾸면 하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('여러 옵션 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: 'A 또는 B',
      triggers: [onEdited(tb.stage, { or: [leaf(tb.stage, tb.a), leaf(tb.stage, tb.b)] })],
      actions: [editAction(tb)],
    }))
    assert.deepEqual(auto.triggers[0], { type: 'property_edited', propertyId: tb.stage, condition: { or: [leaf(tb.stage, tb.a), leaf(tb.stage, tb.b)] } })
    await setCells(tb.row, [pick(tb.stage, tb.b)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1, 'B 도 받는다(둘째 잎)')
    await setCells(tb.row, [pick(tb.stage, tb.c)])
    await dispatch()
    assert.equal(await runCount(auto.id), 1, 'C 는 받지 않는다')
    await setCells(tb.row, [pick(tb.stage, tb.a)])
    await dispatch()
    assert.equal(await runCount(auto.id), 2, 'A 는 받는다')
  })
})

describe('④ 저장 검사', () => {
  test('★ or 의 잎이 다른 속성이면 invalid_condition · 잎 1개 · 11개 · 잎이 아닌 것도 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('거부 표')
    const make = (condition: unknown) =>
      createDbAutomation(fx.owner.ctx, tb.ds, { name: '거부', triggers: [onEdited(tb.stage, condition)], actions: [editAction(tb)] })
    const rejected = async (condition: unknown) => {
      const r = await make(condition)
      assert.equal(r.ok, false, JSON.stringify(condition))
      if (r.ok) return
      assert.equal(r.reason, 'invalid_trigger')
      assert.equal(r.problem, 'invalid_condition')
    }
    await rejected({ or: [leaf(tb.stage, tb.a), leaf(tb.qty, tb.b)] }) // 다른 속성
    await rejected({ or: [leaf(tb.stage, tb.a)] }) // 잎 1개
    await rejected({ or: [] })
    const options = [tb.a, tb.b, tb.c]
    for (let i = 4; i <= 11; i++) options.push(unwrap(await addSelectOption(fx.owner.ctx, tb.ds, tb.stage, { name: `옵션 ${i}` })).option.id)
    await rejected({ or: options.map((id) => leaf(tb.stage, id)) }) // 11개
    await rejected({ or: [leaf(tb.stage, tb.a), { or: [leaf(tb.stage, tb.b), leaf(tb.stage, tb.c)] }] }) // 중첩
    await rejected({ or: [leaf(tb.stage, tb.a), { property_id: tb.stage, operator: 'no_such_op', value: tb.b }] }) // 잎 검사
    const ten = await make({ or: options.slice(0, 10).map((id) => leaf(tb.stage, id)) })
    assert.equal(ten.ok, true, '서로 다른 옵션 10개는 받는다')
  })

  test('★ or 는 "여러 옵션 중 하나" 만 — 숫자 · 다른 연산자 · 같은 옵션 되풀이는 거부한다(편집기가 펼 수 없는 모양)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('옵션만 표')
    const rejected = async (propertyId: string, condition: unknown, why: string) => {
      const r = await createDbAutomation(fx.owner.ctx, tb.ds, { name: '옵션만', triggers: [onEdited(propertyId, condition)], actions: [editAction(tb)] })
      assert.equal(r.ok ? null : r.problem, 'invalid_condition', why)
    }
    const gt = (n: number) => ({ property_id: tb.qty, operator: 'greater_than', value: n })
    await rejected(tb.qty, { or: [gt(1), gt(5)] }, '숫자 속성의 or')
    await rejected(tb.stage, { or: [leaf(tb.stage, tb.a), { property_id: tb.stage, operator: 'does_not_equal', value: tb.b }] }, '연산자가 섞인 or')
    await rejected(tb.stage, { or: [leaf(tb.stage, tb.a), leaf(tb.stage, tb.a)] }, '같은 옵션 되풀이')
  })

  test('모르는 모드는 invalid_body', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('모드 거부 표')
    const r = await createDbAutomation(fx.owner.ctx, tb.ds, { name: '모드', triggerMode: 'both', triggers: [onEdited(tb.qty)], actions: [editAction(tb)] })
    assert.deepEqual(r.ok ? null : r.reason, 'invalid_body')
  })
})
