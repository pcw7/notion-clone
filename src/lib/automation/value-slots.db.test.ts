/**
 * 값 슬롯 — 고정 값 · 동적 값 (자동화 5d-1 · F-08-11, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑯).
 *
 *   ① 저장 검사 — "지금"은 날짜 속성에만 · 일하는 행의 속성은 같은 타입(선택지 · 상태 제외) · 원본은 그 automation 의 표(다른 표에 행 추가여도)
 *   ② 실행 — 지금은 실행한 시각 · 일하는 행의 속성은 그때의 값 · 비었으면 빈 값 · 다른 표에 행 추가도
 *   ③ 깨진 정의 — 원본 속성이 사라졌으면 실패하고 아무것도 바뀌지 않는다
 *   ④ 권한 — 일하는 행을 볼 수 없는 사람이 누르면 그 값을 읽지 않는다(건너뛴다)
 *   ⑤ 현재 사용자(VS-1) — 사람 속성에만 · 버튼은 누른 사람 · DB 자동화는 창의 마지막으로 바꾼 사람(만든 사람이 아니다) · 나간 사람은 빈 값
 *
 * 반사실(HANDOFF §3.3): 타입을 보지 않으면 ①, 원본을 그 automation 의 표에서 찾지 않으면 ①, 동적 값을 풀지 않으면 ②, 원본이 사라진 것을
 * 빈 값으로 덮으면 ③, 행을 볼 수 있는지 묻지 않으면 ④ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty, updateProperty } from '../database/property.ts'
import { createRow, updateCells } from '../database/row.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { pressButton, readButtonActions, setButtonActions } from './button-property.ts'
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

type Table = { ds: string; p: Record<string, string>; button: string; row: string }

/** 표 하나 — 수량 · 사본(숫자) · 마감(날짜) · 메모(글) · 단계(선택) · 버튼 · 행 하나. */
async function table(name: string): Promise<Table> {
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = db.dataSourceId
  const p: Record<string, string> = {}
  for (const [n, type] of [['수량', 'number'], ['사본', 'number'], ['마감', 'date'], ['메모', 'rich_text'], ['단계', 'select']] as const) {
    p[n] = unwrap(await addProperty(fx.owner.ctx, ds, { name: n, type })).properties.find((x) => x.name === n)!.id
  }
  const button = unwrap(await addProperty(fx.owner.ctx, ds, { name: '버튼', type: 'button' })).properties.find((x) => x.name === '버튼')!.id
  const row = unwrap(await createRow(fx.owner.ctx, ds)).id
  return { ds, p, button, row }
}

const edit = (cells: unknown[]) => ({ type: 'edit_property', config: { v: 1, cells } })
const now = (propertyId: string) => ({ propertyId, from: { kind: 'now' } })
const copy = (propertyId: string, from: string) => ({ propertyId, from: { kind: 'row_property', propertyId: from } })
const cellOf = async (row: string, property: string) =>
  (await query<{ value: Record<string, unknown> }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row, property]))[0]?.value ?? null

describe('① 저장 검사', () => {
  test('★ 지금은 날짜에만 · 같은 타입끼리 · 선택지는 못 옮긴다 · 원본은 그 automation 의 표', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('검사 표')
    const other = await table('다른 표')
    const bad = (problem: string) => ({ ok: false, reason: 'invalid_action', problem, index: 0 })
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([now(tb.p.수량)])]), bad('invalid_dynamic'), '숫자에 지금')
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([copy(tb.p.메모, tb.p.수량)])]), bad('invalid_dynamic'), '숫자를 글에')
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([copy(tb.p.단계, tb.p.단계)])]), bad('invalid_dynamic'), '선택지')
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([copy(tb.p.사본, 'nope')])]), bad('invalid_dynamic'), '없는 원본')
    assert.ok((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([now(tb.p.마감), copy(tb.p.사본, tb.p.수량)])])).ok)
    // 다른 표에 행 추가 — 받는 속성은 그 표의 것, 원본은 이 표의 것
    const addTo = (cells: unknown[]) => [{ type: 'add_page_to', config: { v: 1, dataSourceId: other.ds, cells } }]
    assert.ok((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, addTo([copy(other.p.수량, tb.p.수량)]))).ok)
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, addTo([copy(other.p.수량, other.p.사본)])), bad('invalid_dynamic'), '원본이 받는 표의 것')
  })
})

describe('② 실행', () => {
  test('★ 지금은 실행한 시각 · 일하는 행의 속성은 그때의 값 · 비었으면 빈 값 · 다른 표에 행 추가도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('실행 표')
    const other = await table('행이 설 표')
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 7 } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [
      edit([now(tb.p.마감), copy(tb.p.사본, tb.p.수량)]),
      { type: 'add_page_to', config: { v: 1, dataSourceId: other.ds, cells: [copy(other.p.수량, tb.p.수량), copy(other.p.사본, tb.p.사본)] } },
    ]))
    const before = Date.now()
    const run = unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID()))
    const after = Date.now()
    assert.equal(run.status, 'success', JSON.stringify(run))
    const due = (await cellOf(tb.row, tb.p.마감)) as { date: { start: string } } | null
    const at = Date.parse(due?.date.start ?? '')
    assert.ok(at >= before - 1000 && at <= after + 1000, `지금 — ${due?.date.start}`)
    assert.deepEqual(await cellOf(tb.row, tb.p.사본), { type: 'number', number: 7 })
    const made = run.steps[1].pageId!
    assert.deepEqual(await cellOf(made, other.p.수량), { type: 'number', number: 7 }, '다른 표의 새 행에도')
    // 사본은 같은 트랜잭션의 앞 액션이 막 쓴 값(7)을 읽는다 — 그때의 값
    assert.deepEqual(await cellOf(made, other.p.사본), { type: 'number', number: 7 })

    // 비었으면 빈 값 — 수량을 비우고 다시 누르면 사본이 빈다
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: null } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([copy(tb.p.사본, tb.p.수량)])]))
    assert.equal(unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID())).status, 'success')
    const emptied = await cellOf(tb.row, tb.p.사본)
    assert.ok(emptied === null || (emptied as { number: unknown }).number === null, JSON.stringify(emptied))
  })
})

describe('③ 깨진 정의', () => {
  test('★ 원본 속성이 사라졌으면 실패 — 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('깨진 표')
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([now(tb.p.마감)]), edit([copy(tb.p.사본, tb.p.수량)])]))
    await query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [tb.p.수량])
    const run = unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID()))
    assert.equal(run.status, 'failed')
    assert.deepEqual(run.steps.at(-1), { index: 1, type: 'edit_property', status: 'failed', reason: 'unknown_property' })
    assert.equal(await cellOf(tb.row, tb.p.마감), null, '앞 액션도 되돌렸다')
  })
})

describe('④ 권한', () => {
  test('★ 일하는 행을 볼 수 없는 사람이 누르면 그 값을 읽지 않는다 — 건너뛴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('행을 못 보는 동료'), 'member')
    const tb = await table('가린 행 표')
    const other = await table('누구나 쓰는 표')
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 42 } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [
      { type: 'add_page_to', config: { v: 1, dataSourceId: other.ds, cells: [copy(other.p.수량, tb.p.수량)] } },
    ]))
    assert.equal((await stopInheriting(fx.owner.ctx, tb.row)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, tb.row, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    await revokeAccess(fx.owner.ctx, tb.row, { type: 'workspace_everyone' })
    const run = unwrap(await pressButton(mate.ctx, tb.row, tb.button, randomUUID()))
    assert.deepEqual(run.steps, [{ index: 0, type: 'add_page_to', status: 'skipped', reason: 'not_found' }])
    const leaked = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM page_property_value v JOIN page p ON p.id = v.page_id WHERE p.data_source_id = $1 AND v.property_id = $2`,
      [other.ds, other.p.수량],
    )
    assert.equal(leaked[0].n, 0, '가린 행의 값이 다른 표로 새지 않았다')
  })
})

describe('⑤ 현재 사용자(actor · VS-1)', () => {
  const actor = (propertyId: string) => ({ propertyId, from: { kind: 'actor' } })
  /** 사람 속성의 사람들 — 셀이 없거나 비었으면 []. */
  const peopleOf = async (row: string, property: string) => {
    const v = (await cellOf(row, property)) as { people?: { id: string }[] } | null
    return (v?.people ?? []).map((x) => x.id)
  }
  const withWho = async (name: string) => {
    const tb = await table(name)
    const who = unwrap(await addProperty(fx.owner.ctx, tb.ds, { name: '담당', type: 'people' })).properties.find((x) => x.name === '담당')!.id
    return { ...tb, who }
  }

  test('★ 저장 검사 — 사람 속성에만 · 다른 속성에 actor 는 invalid_dynamic', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await withWho('사람 검사 표')
    const bad = { ok: false, reason: 'invalid_action', problem: 'invalid_dynamic', index: 0 }
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([actor(tb.p.수량)])]), bad, '숫자에 actor')
    assert.deepEqual(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([actor(tb.p.메모)])]), bad, '글에 actor')
    assert.ok((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([actor(tb.who)])])).ok, '사람에 actor')
    // 사람 속성에 고정 값 · 다른 출처는 여전히 받지 않는다
    const fixed = edit([{ propertyId: tb.who, value: { type: 'people', people: [{ id: fx.owner.userId }] } }])
    assert.equal((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [fixed])).ok, false, '사람에 고정 값')
    assert.equal((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([copy(tb.who, tb.who)])])).ok, false, '사람에 속성 복사')
  })

  test('★ 버튼 — 누른 사람이 들어간다 · 다른 사람이 누르면 그 사람', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('누르는 동료'), 'member')
    const tb = await withWho('버튼 사람 표')
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([actor(tb.who)])]))
    assert.equal(unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID())).status, 'success')
    assert.deepEqual(await peopleOf(tb.row, tb.who), [fx.owner.userId])
    assert.equal(unwrap(await pressButton(mate.ctx, tb.row, tb.button, randomUUID())).status, 'success')
    assert.deepEqual(await peopleOf(tb.row, tb.who), [mate.userId], '동료가 누르면 동료')
  })

  test('★ DB 자동화 — 트리거한 사람(위임된 만든 사람이 아니다) · 창 안에서 두 사람이 바꾸면 마지막 사람', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('바꾸는 동료'), 'member')
    const tb = await withWho('트리거 사람 표')
    const make = async (name: string) =>
      unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, { name, triggers: [{ type: 'property_edited', propertyId: tb.p.수량, condition: null }], actions: [edit([actor(tb.who)])] }))
    const auto = await make('바꾼 사람 적기')
    const dispatch = () => runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
    const setQty = (who: { ctx: typeof fx.owner.ctx }, n: number) =>
      updateCells(who.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: n } }] })
    unwrap(await setQty(mate, 1))
    await dispatch()
    assert.deepEqual(await peopleOf(tb.row, tb.who), [mate.userId], '동료가 바꿨다 — 만든 사람(소유자)이 아니다')
    // 같은 창 안에서 동료 다음에 소유자 — 마지막 사람
    unwrap(await setQty(mate, 2))
    unwrap(await setQty(fx.owner, 3))
    const [ev] = await query<{ actor_user_id: string }>(`SELECT actor_user_id FROM automation_event WHERE automation_id = $1`, [auto.id])
    assert.equal(ev.actor_user_id, fx.owner.userId, '창이 겹치면 마지막으로 바꾼 사람으로 덮는다')
    await dispatch()
    assert.deepEqual(await peopleOf(tb.row, tb.who), [fx.owner.userId])
  })

  test('★ 그 사람이 내보내졌으면 빈 값 — 오류가 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const gone = await joinAs(fx.workspaceId, await createUser('곧 나가는 동료'), 'member')
    const tb = await withWho('내보낸 사람 표')
    const auto = unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '바꾼 사람 적기',
      triggers: [{ type: 'property_edited', propertyId: tb.p.수량, condition: null }],
      actions: [edit([actor(tb.who)])],
    }))
    // 먼저 소유자 이름을 적어 두고(빈 값으로 덮이는지 보려고) 그 뒤 나갈 사람이 바꾼다
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.who, value: { type: 'people', people: [{ id: fx.owner.userId }] } }], noShift: true }))
    unwrap(await updateCells(gone.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 9 } }] }))
    await query(`UPDATE workspace_member SET status = 'removed', removed_at = now() WHERE workspace_id = $1 AND user_id = $2`, [fx.workspaceId, gone.userId])
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
    assert.deepEqual(await peopleOf(tb.row, tb.who), [], '내보내진 사람은 넣지 않는다 — 빈 값')
    const runs = await query<{ status: string }>(`SELECT status FROM automation_run WHERE automation_id = $1`, [auto.id])
    assert.deepEqual(runs.map((r) => r.status), ['success'])
  })
})

describe('⑥ 수식(formula · VS-2)', () => {
  const formula = (propertyId: string, expression: string) => ({ propertyId, from: { kind: 'formula', expression } })
  const bad = { ok: false, reason: 'invalid_action', problem: 'invalid_dynamic', index: 0 }
  const withCheck = async (name: string) => {
    const tb = await table(name)
    const check = unwrap(await addProperty(fx.owner.ctx, tb.ds, { name: '확인', type: 'checkbox' })).properties.find((x) => x.name === '확인')!.id
    return { ...tb, check }
  }

  test('★ 저장 검사 — 컴파일 오류 · 결과 타입이 다르면 · 받을 수 없는 속성(선택)이면 invalid_dynamic', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await withCheck('수식 검사 표')
    const save = (cell: unknown) => setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([cell])])
    assert.ok((await save(formula(tb.p.사본, 'prop("수량") * 2'))).ok, '수 → 수')
    assert.ok((await save(formula(tb.p.메모, '"총 " + format(prop("수량"))'))).ok, '글 → 글')
    assert.ok((await save(formula(tb.check, 'prop("수량") > 5'))).ok, '참거짓 → 체크박스')
    assert.ok((await save(formula(tb.p.마감, 'dateAdd(now(), 1, "days")'))).ok, '날짜 → 날짜')
    assert.deepEqual(await save(formula(tb.p.메모, 'prop("수량") * 2')), bad, '수를 글 칸에')
    assert.deepEqual(await save(formula(tb.p.사본, '"가나다"')), bad, '글을 수 칸에')
    assert.deepEqual(await save(formula(tb.p.사본, 'prop("수량" *')), bad, '문법 오류')
    assert.deepEqual(await save(formula(tb.p.사본, 'prop("없는 속성")')), bad, '없는 속성')
    assert.deepEqual(await save(formula(tb.p.단계, '"a"')), bad, '선택을 받는 칸')
    assert.equal((await save(formula(tb.p.사본, '   '))).ok, false, '빈 식')
    // 앞뒤 공백은 뗀 채 저장된다
    assert.ok((await save(formula(tb.p.사본, '  prop("수량") + 1  '))).ok)  })

  test('★ 실행 — 수 · 글 · 체크박스 · 날짜가 그 칸에 계산값으로 들어간다 · 빈 값 전파 · 계산 오류는 빈 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await withCheck('수식 실행 표')
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 7 } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [
      edit([
        formula(tb.p.사본, 'prop("수량") * 2'),
        formula(tb.p.메모, '"총 " + format(prop("수량"))'),
        formula(tb.check, 'prop("수량") > 5'),
        formula(tb.p.마감, 'dateAdd(now(), 1, "days")'),
      ]),
    ]))
    const before = Date.now()
    const run = unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID()))
    const after = Date.now()
    assert.equal(run.status, 'success', JSON.stringify(run))
    assert.deepEqual(await cellOf(tb.row, tb.p.사본), { type: 'number', number: 14 })
    assert.equal(JSON.stringify(await cellOf(tb.row, tb.p.메모)).includes('총 7'), true, JSON.stringify(await cellOf(tb.row, tb.p.메모)))
    assert.deepEqual(await cellOf(tb.row, tb.check), { type: 'checkbox', checkbox: true })
    const due = (await cellOf(tb.row, tb.p.마감)) as { date: { start: string } } | null
    const at = Date.parse(due?.date.start ?? '')
    const day = 24 * 3600 * 1000
    assert.ok(at >= before + day - 2000 && at <= after + day + 2000, `now()+1일 — ${due?.date.start}`)

    // 수량을 비우면(빈 값 전파) 사본은 빈 값 — 오류가 아니다
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: null } }] }))
    assert.equal(unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID())).status, 'success')
    const emptied = await cellOf(tb.row, tb.p.사본)
    assert.ok(emptied === null || (emptied as { number: unknown }).number === null, JSON.stringify(emptied))
  })

  test('★ 일하는 행을 볼 수 없는 사람이 누르면 건너뛴다 · 참조한 속성을 지우면 실패한다(앞 액션도 되돌린다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('수식 행을 못 보는 동료'), 'member')
    const tb = await table('수식 가린 표')
    const other = await table('수식 받는 표')
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 5 } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [
      { type: 'add_page_to', config: { v: 1, dataSourceId: other.ds, cells: [formula(other.p.수량, 'prop("수량") * 10')] } },
    ]))
    // 다른 표에 행 추가 — 받는 속성은 그 표의 것, 식은 이 표의 속성으로
    const first = unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID()))
    assert.equal(first.status, 'success', JSON.stringify(first))
    assert.deepEqual(await cellOf(first.steps[0].pageId!, other.p.수량), { type: 'number', number: 50 })

    assert.equal((await stopInheriting(fx.owner.ctx, tb.row)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, tb.row, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    await revokeAccess(fx.owner.ctx, tb.row, { type: 'workspace_everyone' })
    const run = unwrap(await pressButton(mate.ctx, tb.row, tb.button, randomUUID()))
    assert.deepEqual(run.steps, [{ index: 0, type: 'add_page_to', status: 'skipped', reason: 'not_found' }])

    // 참조한 속성을 지웠다 — 정의가 깨졌다(실패 · 앞 액션도 되돌린다)
    const tb2 = await table('수식 깨진 표')
    unwrap(await setButtonActions(fx.owner.ctx, tb2.ds, tb2.button, [edit([now(tb2.p.마감)]), edit([formula(tb2.p.사본, 'prop("수량") * 2')])]))
    await query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [tb2.p.수량])
    const broken = unwrap(await pressButton(fx.owner.ctx, tb2.row, tb2.button, randomUUID()))
    assert.equal(broken.status, 'failed')
    assert.deepEqual(broken.steps.at(-1), { index: 1, type: 'edit_property', status: 'failed', reason: 'invalid_formula' })
    assert.equal(await cellOf(tb2.row, tb2.p.마감), null, '앞 액션도 되돌렸다')
  })

  test('★ 식은 ⟦id⟧ 로 저장된다 · 속성 이름을 바꿔도 같은 값 · 편집기용 읽기는 바뀐 이름 · 지우면 실패', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('수식 이름 표')
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 6 } }] }))
    unwrap(await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([formula(tb.p.사본, 'prop("수량") * 2')])]))
    const saved = await query<{ config: { cells: { from: { expression: string } }[] } }>(
      `SELECT x.config FROM automation_action x JOIN automation a ON a.id = x.automation_id WHERE a.host_property_id = $1`,
      [tb.button],
    )
    const expression = saved[0].config.cells[0].from.expression
    assert.ok(expression.includes(`⟦${tb.p.수량}⟧`) && !expression.includes('수량'), expression)
    // 이름을 바꾼다 — 같은 값을 쓴다
    unwrap(await updateProperty(fx.owner.ctx, tb.ds, tb.p.수량, { name: '개수' }))
    assert.equal(unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID())).status, 'success')
    assert.deepEqual(await cellOf(tb.row, tb.p.사본), { type: 'number', number: 12 })
    // 편집기가 받는 읽기는 바뀐 이름 · 그것을 그대로 다시 저장해도 된다
    const read = unwrap(await readButtonActions(fx.owner.ctx, tb.ds, tb.button))
    const shown = JSON.stringify(read.actions)
    assert.ok(shown.includes('prop(\\"개수\\")') && !shown.includes('⟦'), shown)
    assert.ok((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, read.actions as unknown[])).ok, '읽은 모양으로 다시 저장')
    // ⟦id⟧ 그대로 와도 읽힌다
    assert.ok((await setButtonActions(fx.owner.ctx, tb.ds, tb.button, [edit([formula(tb.p.사본, `⟦${tb.p.수량}⟧ + 1`)])])).ok, '⟦id⟧ 식')
    // 지우면 실패
    await query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [tb.p.수량])
    const run = unwrap(await pressButton(fx.owner.ctx, tb.row, tb.button, randomUUID()))
    assert.equal(run.status, 'failed')
    assert.equal(run.steps.at(-1)?.reason, 'invalid_formula')
  })

  test('★ DB 자동화도 트리거된 행의 속성으로 계산한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('수식 자동화 표')
    unwrap(await createDbAutomation(fx.owner.ctx, tb.ds, {
      name: '두 배로 적기',
      triggers: [{ type: 'property_edited', propertyId: tb.p.수량, condition: null }],
      actions: [edit([formula(tb.p.사본, 'prop("수량") * 2')])],
    }))
    unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.p.수량, value: { type: 'number', number: 4 } }] }))
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
    assert.deepEqual(await cellOf(tb.row, tb.p.사본), { type: 'number', number: 8 })
  })
})