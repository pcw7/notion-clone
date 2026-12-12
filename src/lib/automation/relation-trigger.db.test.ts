/**
 * DB automation — relation 을 바꿔도 "속성이 바뀌면" 이 깨어난다 (DA-2, DB 필요)
 *
 * 정본 §3.10 [보강 DA-2]. 이 파일이 지키는 것.
 *
 *   ① 연결하면 실행 · 풀어도 실행 · 같은 창에서 연결했다 풀면(순변화 없음) 실행하지 않는다
 *   ② 양방향의 반대쪽 표의 자동화는 깨어나지 않는다(사람이 직접 고친 칸만 · 연쇄 없음)
 *   ③ relation 트리거에 조건을 주면 invalid_condition
 *   ④ 모드 all(DA-1) 과 섞기 — "relation 과 숫자 둘 다" 가 같은 창이면 실행
 *   ⑤ 시스템 길(템플릿으로 행 만들기)과 새 행의 첫 연결은 라우팅하지 않는다
 *
 * 반사실: 쓰기 전에 라우팅하지 않으면(쓴 뒤에 읽으면) ① 의 "풀어도" 가, 창 전 값을 덮으면 "연결했다 풀면" 이, 반대쪽도 라우팅하면 ② 가,
 * 조건 검사를 건너뛰면 ③ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addRelationProperty, linkRows } from '../database/relation.ts'
import { createRow, updateCells } from '../database/row.ts'
import { createTemplate, createRowFromTemplate } from '../database/template.ts'
import { createDbAutomation } from './db-automation.ts'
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

type Pair = {
  /** 호스트 표 */
  ds: string
  qty: string
  done: string
  /** 호스트 표의 relation · 대상 표에 있는 그 짝 */
  rel: string
  twin: string
  /** 대상 표 */
  targetDs: string
  /** 대상 표의 체크 칸(반대쪽 자동화의 액션용) */
  targetDone: string
  host: string
  t1: string
  t2: string
}

/** 양방향 relation 으로 이어진 표 둘 — 호스트 행 하나 · 대상 행 둘. */
async function pair(name: string): Promise<Pair> {
  const idOf = (props: readonly { id: string; name: string }[], n: string) => props.find((p) => p.name === n)!.id
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const target = unwrap(await createDatabase(fx.owner.ctx, { name: `${name} 대상` }))
  const qty = idOf(unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '수량', type: 'number' })).properties, '수량')
  const done = idOf(unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '완료', type: 'checkbox' })).properties, '완료')
  const targetDone = idOf(unwrap(await addProperty(fx.owner.ctx, target.dataSourceId, { name: '완료', type: 'checkbox' })).properties, '완료')
  const made = unwrap(await addRelationProperty(fx.owner.ctx, db.dataSourceId, { name: '관련', targetDataSourceId: target.dataSourceId, twoWay: { name: '되돌아옴' } }))
  assert.notEqual(made.syncedPropertyId, null)
  return {
    ds: db.dataSourceId,
    qty,
    done,
    rel: made.propertyId,
    twin: made.syncedPropertyId as string,
    targetDs: target.dataSourceId,
    targetDone,
    host: unwrap(await createRow(fx.owner.ctx, db.dataSourceId)).id,
    t1: unwrap(await createRow(fx.owner.ctx, target.dataSourceId)).id,
    t2: unwrap(await createRow(fx.owner.ctx, target.dataSourceId)).id,
  }
}

const checkAction = (propertyId: string) => ({ type: 'edit_property', config: { v: 1, cells: [{ propertyId, value: { type: 'checkbox', checkbox: true } }] } })
const onEdited = (propertyId: string, condition: unknown = null) => ({ type: 'property_edited', propertyId, condition })
const link = async (row: string, propertyId: string, input: { add?: string[]; remove?: string[] }) => unwrap(await linkRows(fx.owner.ctx, row, propertyId, input))
/** 창이 끝난 뒤의 판 — 이 워크스페이스의 묶음만. */
const dispatch = () => runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
const runCount = async (automationId: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation_run WHERE automation_id = $1`, [automationId]))[0].n
const eventCount = async (automationId: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation_event WHERE automation_id = $1`, [automationId]))[0].n

describe('① 연결 · 풀기', () => {
  test('★ 연결하면 실행하고 · ★ 풀어도 실행한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('연결 풀기')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, p.ds, { name: '관련이 바뀌면', triggers: [onEdited(p.rel)], actions: [checkAction(p.done)] }))
    assert.deepEqual(auto.triggers[0], { type: 'property_edited', propertyId: p.rel, condition: null })
    await link(p.host, p.rel, { add: [p.t1] })
    await dispatch()
    assert.equal(await runCount(auto.id), 1, '연결했다')
    await link(p.host, p.rel, { remove: [p.t1] })
    await dispatch()
    assert.equal(await runCount(auto.id), 2, '풀었다 — 쓰기 전에 라우팅해야 창 전 값이 [t1] 이다')
  })

  test('★ 같은 창에서 연결했다 풀면 순변화가 없어 실행하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('연결했다 풀기')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, p.ds, { name: '관련이 바뀌면', triggers: [onEdited(p.rel)], actions: [checkAction(p.done)] }))
    await link(p.host, p.rel, { add: [p.t1] })
    await link(p.host, p.rel, { remove: [p.t1] })
    await dispatch()
    assert.equal(await runCount(auto.id), 0)
    // 처음 값이 이긴다 — 연결(창 전 []) 뒤에 하나 더 이어도 창 전 값은 [] 다
    await link(p.host, p.rel, { add: [p.t1] })
    await link(p.host, p.rel, { add: [p.t2] })
    await dispatch()
    assert.equal(await runCount(auto.id), 1)
  })
})

describe('② 양방향의 반대쪽', () => {
  test('★ 반대쪽 표의 자동화는 깨어나지 않고 · 고친 쪽의 자동화는 깨어난다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('양방향')
    const own = unwrap(await createDbAutomation(fx.owner.ctx, p.ds, { name: '이쪽', triggers: [onEdited(p.rel)], actions: [checkAction(p.done)] }))
    const other = unwrap(await createDbAutomation(fx.owner.ctx, p.targetDs, { name: '반대쪽', triggers: [onEdited(p.twin)], actions: [checkAction(p.targetDone)] }))
    await link(p.host, p.rel, { add: [p.t1] })
    assert.equal(await eventCount(other.id), 0, '반대쪽은 묶음도 쌓지 않는다')
    await dispatch()
    assert.equal(await runCount(own.id), 1)
    assert.equal(await runCount(other.id), 0)
    // 반대쪽 칸을 사람이 직접 고치면 그때는 그쪽이 깨어난다
    await link(p.t2, p.twin, { add: [p.host] })
    await dispatch()
    assert.equal(await runCount(other.id), 1)
  })
})

describe('③ 저장 검사', () => {
  test('★ relation 트리거에 조건을 주면 invalid_condition', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('조건 거부')
    const leaf = { property_id: p.rel, operator: 'is_not_empty' }
    const r = await createDbAutomation(fx.owner.ctx, p.ds, { name: '조건', triggers: [onEdited(p.rel, leaf)], actions: [checkAction(p.done)] })
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.reason, 'invalid_trigger')
    assert.equal(r.problem, 'invalid_condition')
  })
})

describe('④ 모드 all 과 섞기', () => {
  test('★ relation 과 숫자 둘 다 같은 창이면 실행하고 · 하나만이면 하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('모두 섞기')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, p.ds, {
      name: '관련과 수량',
      triggerMode: 'all',
      triggers: [onEdited(p.rel), onEdited(p.qty)],
      actions: [checkAction(p.done)],
    }))
    await link(p.host, p.rel, { add: [p.t1] })
    await dispatch()
    assert.equal(await runCount(auto.id), 0, 'relation 만 바꿨다')
    await link(p.host, p.rel, { add: [p.t2] })
    unwrap(await updateCells(fx.owner.ctx, p.host, { cells: [{ propertyId: p.qty, value: { type: 'number', number: 7 } }] }))
    await dispatch()
    assert.equal(await runCount(auto.id), 1, '같은 창에서 둘 다 바꿨다')
  })
})

describe('⑤ 시스템 길 · 새 행의 첫 연결', () => {
  test('★ 템플릿으로 만든 행(연결이 딸려 온다)은 라우팅하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p = await pair('템플릿')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, p.ds, { name: '관련이 바뀌면', triggers: [onEdited(p.rel)], actions: [checkAction(p.done)] }))
    const template = unwrap(await createTemplate(fx.owner.ctx, p.ds))
    await link(template.id, p.rel, { add: [p.t1] }) // 템플릿 행의 연결은 받지 않는다
    assert.equal(await eventCount(auto.id), 0)
    const made = unwrap(await createRowFromTemplate(fx.owner.ctx, p.ds, template.id))
    assert.notEqual(made, undefined)
    assert.equal(await eventCount(auto.id), 0, '템플릿 인스턴스화는 relation_edge 를 직접 쓴다 — 라우팅하지 않는다')
    await dispatch()
    assert.equal(await runCount(auto.id), 0)
  })
})
