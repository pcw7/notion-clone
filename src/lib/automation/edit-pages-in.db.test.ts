/**
 * 자동화 액션 `edit_pages_in` — 조건에 맞는 행들 고치기 (EP-1 · F-08-07, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 EP-1]. 지키는 것:
 *
 *   ① 조건에 맞는 행만 · "이 페이지" 는 연결된 행만 · 템플릿 · 휴지통은 그대로
 *   ② 볼 수 없는 행은 세지도 고치지도 않는다 · 볼 수만 있는 행은 건너뛰고 센다
 *   ③ ★ 조건은 넓어지지 않는다 — 속성을 지우거나 타입을 바꾸거나 선택지를 지우면 한 행도 안 바뀌고 앞 단계까지 되돌린다
 *   ④ 200행까지 · 201행이면 거부
 *   ⑤ 버튼이 고친 행은 대상 표의 자동화를 깨우고 자동화가 고친 행은 깨우지 않는다 · 같은 멱등 키는 한 번
 *   ⑥ 저장할 때의 거절 · 데이터베이스를 복제하면 사본의 버튼이 사본의 행을 고친다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { createDatabase } from '../database/database.ts'
import { addFormulaProperty } from '../database/formula-property.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { addProperty, deleteProperty } from '../database/property.ts'
import { convertProperty } from '../database/property-convert.ts'
import { addSelectOption, deleteSelectOption } from '../database/property-options.ts'
import { addRelationProperty, linkRows } from '../database/relation.ts'
import { createRow, trashRow, updateCells, type RowCell } from '../database/row.ts'
import { todayIn } from '../database/date-group.ts'
import { createTemplate } from '../database/template.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { pressButton, readButtonActions, setButtonActions } from './button-property.ts'
import { createDbAutomation } from './db-automation.ts'
import { runAutomationDispatch } from './dispatch.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('함께 누르는 사람'), 'member')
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

const idOf = (props: readonly { id: string; name: string }[], n: string) => props.find((p) => p.name === n)!.id
const add = async (ds: string, name: string, type: 'number' | 'checkbox' | 'rich_text' | 'select' | 'button' | 'people' | 'date') =>
  idOf(unwrap(await addProperty(fx.owner.ctx, ds, { name, type })).properties, name)
const num = (propertyId: string, n: number) => ({ propertyId, value: { type: 'number' as const, number: n } })
const check = (propertyId: string) => ({ propertyId, value: { type: 'checkbox' as const, checkbox: true } })
const text = (propertyId: string, s: string) =>
  ({ propertyId, value: { type: 'rich_text', rich_text: [{ type: 'text', plain_text: s, text: { content: s, link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, href: null }] } }) as unknown as RowCell
const row = async (ds: string, cells: RowCell[] = []) => unwrap(await createRow(fx.owner.ctx, ds, { cells })).id

type World = { p: string; pDb: string; t: string; tDb: string; button: string; project: string; done: string; qty: string; rel: string }

/** 프로젝트 표(버튼)와 할 일 표(완료 · 수량 · "프로젝트" 관계). */
async function world(name: string): Promise<World> {
  const p = unwrap(await createDatabase(fx.owner.ctx, { name: `${name} 프로젝트` }))
  const t = unwrap(await createDatabase(fx.owner.ctx, { name: `${name} 할 일` }))
  const button = await add(p.dataSourceId, '끝내기', 'button')
  const done = await add(t.dataSourceId, '완료', 'checkbox')
  const qty = await add(t.dataSourceId, '수량', 'number')
  const rel = unwrap(await addRelationProperty(fx.owner.ctx, t.dataSourceId, { name: '프로젝트', targetDataSourceId: p.dataSourceId })).propertyId
  const project = await row(p.dataSourceId)
  return { p: p.dataSourceId, pDb: p.id, t: t.dataSourceId, tDb: t.id, button, project, done, qty, rel }
}

const editRows = (ds: string, filter: unknown, cells: unknown[]) => ({ type: 'edit_pages_in', config: { v: 1, dataSourceId: ds, filter, cells } })
const linked = (rel: string) => ({ property_id: rel, operator: 'contains', value: { $context: 'current_page' } })
const leaf = (property_id: string, operator: string, value?: unknown) => (value === undefined ? { property_id, operator } : { property_id, operator, value })
const link = async (from: string, rel: string, to: string) => unwrap(await linkRows(fx.owner.ctx, from, rel, { add: [to] }))
const setActions = async (w: { p: string; button: string }, actions: unknown[]) => unwrap(await setButtonActions(fx.owner.ctx, w.p, w.button, actions))
const press = async (w: { project: string; button: string }, who: Actor = fx.owner, key: string = randomUUID()) =>
  unwrap(await pressButton(who.ctx, w.project, w.button, key))

/** 그 표에서 체크된 행 — 한 행도 안 바뀌었는지 본다. */
const checked = async (ds: string, done: string) =>
  (
    await query<{ id: string }>(
      `SELECT p.id FROM page p JOIN page_property_value v ON v.page_id = p.id AND v.property_id = $2 AND v.bool_value
        WHERE p.data_source_id = $1 ORDER BY p.id`,
      [ds, done],
    )
  ).map((r) => r.id)
const filledBy = async (page: string, property: string) =>
  (await query<{ filled_by: string | null }>(`SELECT filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [page, property]))[0]?.filled_by
const sorted = (ids: string[]) => [...ids].sort()

describe('① 조건에 맞는 행만', () => {
  test('★ "이 페이지" 와 이어진 행만 · filled_by automation · 템플릿 · 휴지통은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('연결')
    const mine = [await row(w.t), await row(w.t)]
    const other = await row(w.t)
    const otherProject = await row(w.p)
    for (const id of mine) await link(id, w.rel, w.project)
    await link(other, w.rel, otherProject)
    const trashed = await row(w.t)
    await link(trashed, w.rel, w.project)
    unwrap(await trashRow(fx.owner.ctx, trashed))
    const template = unwrap(await createTemplate(fx.owner.ctx, w.t, { title: '본보기' })).id
    await link(template, w.rel, w.project)

    await setActions(w, [editRows(w.t, linked(w.rel), [check(w.done)])])
    const run = await press(w)
    assert.deepEqual([run.status, run.steps], ['success', [{ index: 0, type: 'edit_pages_in', status: 'done', edited: 2 }]])
    assert.deepEqual(await checked(w.t, w.done), sorted(mine))
    assert.equal(await filledBy(mine[0], w.done), 'automation')

    // 조건 없음(null) — 그 표의 살아 있는 행 모두 · 같은 키는 한 번
    await setActions(w, [editRows(w.t, null, [num(w.qty, 7)])])
    const key = randomUUID()
    const all = await press(w, fx.owner, key)
    assert.equal(all.steps[0].edited, 3)
    const again = await press(w, fx.owner, key)
    assert.deepEqual([again.duplicate, again.runId], [true, all.runId])
    assert.equal((await query(`SELECT 1 FROM automation_run WHERE id = $1`, [all.runId])).length, 1)

    // 맞는 행이 없으면 done 0
    await setActions(w, [editRows(w.t, leaf(w.qty, 'greater_than', 100), [check(w.done)])])
    assert.deepEqual((await press(w)).steps, [{ index: 0, type: 'edit_pages_in', status: 'done', edited: 0 }])
  })

  test('수식 조건 — 캐시가 없던 행도 지금 값으로 거른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('수식')
    const big = await row(w.t, [num(w.qty, 10)])
    const small = await row(w.t, [num(w.qty, 1)])
    const double = unwrap(await addFormulaProperty(fx.owner.ctx, w.t, { name: '두 배', expression: 'prop("수량") * 2' })).propertyId
    await setActions(w, [editRows(w.t, leaf(double, 'does_not_equal', 2), [check(w.done)])])
    const run = await press(w)
    assert.equal(run.steps[0].edited, 1)
    assert.deepEqual(await checked(w.t, w.done), [big])
    assert.notEqual(big, small)
  })
})

describe('② 권한', () => {
  test('★ 볼 수 없는 행은 세지 않고 · 볼 수만 있는 행은 건너뛰고 센다 · 전부 못 고치면 skipped', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('권한')
    const open = await row(w.t)
    const viewOnly = await row(w.t)
    const hidden = await row(w.t)
    for (const [page, level] of [[viewOnly, 'view'], [hidden, null]] as const) {
      assert.equal((await stopInheriting(fx.owner.ctx, page)).ok, true)
      assert.equal((await grantAccess(fx.owner.ctx, page, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
      if (level !== null) assert.equal((await grantAccess(fx.owner.ctx, page, { type: 'user', id: mate.userId }, level)).ok, true)
      await revokeAccess(fx.owner.ctx, page, { type: 'workspace_everyone' })
    }
    await setActions(w, [editRows(w.t, null, [check(w.done)])])
    const run = await press(w, mate)
    assert.deepEqual(run.steps, [{ index: 0, type: 'edit_pages_in', status: 'done', edited: 1, omitted: 1 }])
    assert.deepEqual(await checked(w.t, w.done), [open])

    // 맞는 행이 모두 볼 수만 있는 것이면 건너뛴 단계
    await setActions(w, [editRows(w.t, leaf(w.qty, 'equals', 5), [check(w.done)])])
    await query(`SELECT 1`)
    assert.equal((await press(w, mate)).steps[0].edited, 0, '맞는 행이 없다')
    const locked = await row(w.t, [num(w.qty, 5)])
    assert.equal((await stopInheriting(fx.owner.ctx, locked)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, locked, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, locked, { type: 'user', id: mate.userId }, 'view')).ok, true)
    await revokeAccess(fx.owner.ctx, locked, { type: 'workspace_everyone' })
    const skipped = await press(w, mate)
    assert.deepEqual([skipped.status, skipped.steps], ['partial', [{ index: 0, type: 'edit_pages_in', status: 'skipped', reason: 'forbidden' }]])
    assert.ok(hidden !== open)
  })
})

describe('②-2 "나" 와 "오늘"', () => {
  test('★ 사람 조건 "나" — 버튼은 누른 사람 · DB 자동화는 만든 사람', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('나')
    const who = await add(w.t, '담당', 'people')
    const owned = (userId: string) => ({ propertyId: who, value: { type: 'people', people: [{ id: userId }] } }) as unknown as RowCell
    const ownerRow = await row(w.t, [owned(fx.owner.userId)])
    const mateRow = await row(w.t, [owned(mate.userId)])
    const mine = leaf(who, 'contains', { $context: 'me' })

    await setActions(w, [editRows(w.t, mine, [check(w.done)])])
    assert.equal((await press(w, mate)).steps[0].edited, 1)
    assert.deepEqual(await checked(w.t, w.done), [mateRow])

    const start = await add(w.p, '시작', 'checkbox')
    unwrap(
      await createDbAutomation(fx.owner.ctx, w.p, { name: '내 것', triggers: [{ type: 'property_edited', propertyId: start, condition: null }], actions: [editRows(w.t, mine, [num(w.qty, 3)])] }),
    )
    unwrap(await updateCells(mate.ctx, w.project, { cells: [check(start)] }))
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
    assert.equal(await filledBy(ownerRow, w.qty), 'automation', '칸을 켠 사람이 아니라 만든 사람의 행')
    assert.equal(await filledBy(mateRow, w.qty), undefined)
  })

  test('★ 상대 날짜의 "오늘" 은 넘긴 시간대의 날짜다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 두 시간대는 25시간 떨어져 날짜가 언제나 다르다
    const [west, east] = ['Pacific/Pago_Pago', 'Pacific/Kiritimati']
    const w = await world('오늘')
    const due = await add(w.t, '마감', 'date')
    const dated = await row(w.t, [{ propertyId: due, value: { type: 'date', date: { start: todayIn(west), end: null } } } as unknown as RowCell])
    await setActions(w, [editRows(w.t, leaf(due, 'next_week'), [check(w.done)])])
    const pressIn = async (zone: string) => unwrap(await pressButton(fx.owner.ctx, w.project, w.button, randomUUID(), undefined, zone)).steps[0].edited
    assert.equal(await pressIn(east), 0, '동쪽에서는 어제라 "다음 1주" 에 들지 않는다')
    assert.equal(await pressIn(west), 1)
    assert.deepEqual(await checked(w.t, w.done), [dated])
  })
})

describe('③ ★ 조건은 넓어지지 않는다', () => {
  /** 저장한 뒤 `change` 로 스키마를 바꾸고 누른다 — 앞 단계(첫 표에 수량 쓰기)까지 한 행도 안 바뀌어야 한다. */
  async function refuses(name: string, build: (w: World) => Promise<{ filter: unknown; change: () => Promise<unknown> }>) {
    const w = await world(name)
    const rows = [await row(w.t), await row(w.t)]
    await link(rows[0], w.rel, w.project)
    const { filter, change } = await build(w)
    // 앞 단계는 아무도 바꾸지 않는 속성에 쓴다 — 되돌렸는지 보는 표지다.
    const mark = await add(w.t, '표지', 'number')
    await setActions(w, [editRows(w.t, null, [num(mark, 1)]), editRows(w.t, filter, [check(w.done)])])
    await change()
    const run = await press(w)
    assert.deepEqual([run.status, run.steps.at(-1)], ['failed', { index: 1, type: 'edit_pages_in', status: 'failed', reason: 'invalid_filter' }], name)
    assert.deepEqual(await checked(w.t, w.done), [], name)
    assert.equal((await query(`SELECT 1 FROM page_property_value WHERE property_id = $1`, [mark])).length, 0, `${name} — 앞 단계도 되돌린다`)
  }
  const drop = (ds: string, property: string) => async () => unwrap(await deleteProperty(fx.owner.ctx, ds, property))

  const withMemo = (filterOf: (w: World, memo: string) => unknown) => async (w: World) => {
    const memo = await add(w.t, '메모', 'rich_text')
    return { filter: filterOf(w, memo), change: drop(w.t, memo) }
  }
  const dropped: [string, (w: World) => Promise<{ filter: unknown; change: () => Promise<unknown> }>][] = [
    ['혼자', withMemo((_, memo) => leaf(memo, 'equals', 'x'))],
    ['AND 안', withMemo((w, memo) => ({ op: 'and', children: [leaf(w.done, 'equals', false), leaf(memo, 'equals', 'x')] }))],
    ['OR 묶음', withMemo((w, memo) => ({ op: 'or', children: [leaf(w.done, 'equals', false), leaf(memo, 'equals', 'x')] }))],
    [
      '중첩 묶음',
      withMemo((w, memo) => ({ op: 'and', children: [leaf(w.done, 'equals', false), { op: 'or', children: [{ op: 'and', children: [leaf(memo, 'is_empty')] }] }] })),
    ],
    ['관계 속성', async (w) => ({ filter: linked(w.rel), change: drop(w.t, w.rel) })],
    [
      '수식이 읽는 속성',
      async (w) => {
        const double = unwrap(await addFormulaProperty(fx.owner.ctx, w.t, { name: '두 배', expression: 'prop("수량") * 2' })).propertyId
        return { filter: leaf(double, 'does_not_equal', 5), change: drop(w.t, w.qty) }
      },
    ],
  ]
  for (const [name, build] of dropped) {
    test(`★ 지운 속성 — ${name}`, async (t) => {
      if (skipReason) return t.skip(skipReason)
      await refuses(name, build)
    })
  }

  test('★ 타입을 바꾼 속성 — 연산자 이름이 겹쳐도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await refuses('수 → 글', async (w) => ({
      filter: leaf(w.qty, 'does_not_equal', 5),
      change: async () => unwrap(await convertProperty(fx.owner.ctx, w.t, w.qty, { type: 'rich_text', confirmLoss: true })),
    }))
    await refuses('글 → 선택', async (w) => {
      const memo = await add(w.t, '메모', 'rich_text')
      return {
        filter: leaf(memo, 'does_not_equal', 'abc'),
        change: async () => unwrap(await convertProperty(fx.owner.ctx, w.t, memo, { type: 'select', confirmLoss: true })),
      }
    })
    await refuses('빈 칸 규칙의 타입', async (w) => {
      const memo = await add(w.t, '메모', 'rich_text')
      return { filter: leaf(memo, 'is_empty'), change: async () => unwrap(await convertProperty(fx.owner.ctx, w.t, memo, { type: 'number', confirmLoss: true })) }
    })
  })

  test('★ 지운 선택지 — "같지 않음" 이 모든 행이 되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await refuses('선택지', async (w) => {
      const kind = await add(w.t, '종류', 'select')
      const option = unwrap(await addSelectOption(fx.owner.ctx, w.t, kind, { name: '가' })).option.id
      return { filter: leaf(kind, 'does_not_equal', option), change: async () => unwrap(await deleteSelectOption(fx.owner.ctx, w.t, kind, option)) }
    })
  })
})

describe('③-2 ★ 검사와 고르기는 표를 쥔 채', () => {
  /** 다른 연결의 트랜잭션에서 `take` 를 하고 쥔 채로 둔다 — `release` 로 커밋한다. */
  async function hold(take: (tx: Tx) => Promise<unknown>) {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let taken = () => {}
    const ready = new Promise<void>((resolve) => (taken = resolve))
    const done = withTransaction(async (tx) => {
      await take(tx)
      taken()
      await held
    })
    await Promise.race([ready, done])
    return async () => {
      release()
      await done
    }
  }
  const settledWithin = async (work: Promise<unknown>, ms: number) => {
    let settled = false
    void work.finally(() => (settled = true)).catch(() => {})
    await sleep(ms)
    return settled
  }
  async function memoWorld(name: string) {
    const w = await world(name)
    const memo = await add(w.t, '메모', 'rich_text')
    const rows = [await row(w.t), await row(w.t, [text(memo, '남길 행')])]
    await setActions(w, [editRows(w.t, leaf(memo, 'is_empty'), [check(w.done)])])
    return { w, memo, rows }
  }

  test('★ 속성 지우기가 커밋되기 전에 누르면 기다렸다가 invalid_filter — 한 행도 안 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { w, memo } = await memoWorld('틈')
    const commit = await hold(async (tx) => {
      await tx.query(`SELECT 1 FROM data_source WHERE id = $1 FOR UPDATE`, [w.t])
      await tx.query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [memo])
    })
    const running = press(w)
    const early = await settledWithin(running, 500)
    await commit()
    const run = await running
    assert.equal(early, false, '실행은 스키마 명령을 기다린다')
    assert.deepEqual([run.status, run.steps[0].reason], ['failed', 'invalid_filter'])
    assert.deepEqual(await checked(w.t, w.done), [])
  })

  test('★ 실행이 표를 쥔 동안에는 속성 지우기가 기다린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { w, memo, rows } = await memoWorld('반대 순서')
    // 고를 행을 다른 연결이 쥐면 실행은 표를 쥔 채 행 잠금에서 선다
    const commit = await hold((tx) => tx.query(`SELECT 1 FROM block WHERE id = $1 FOR UPDATE`, [rows[0]]))
    const running = press(w)
    await sleep(300)
    const dropping = deleteProperty(fx.owner.ctx, w.t, memo)
    const early = await settledWithin(dropping, 500)
    await commit()
    const run = await running
    unwrap(await dropping)
    assert.equal(early, false, '지우기는 실행을 기다린다')
    assert.equal(run.steps[0].edited, 1)
    assert.deepEqual(await checked(w.t, w.done), [rows[0]])
  })

  test('★ 앞 단계가 칸을 쓴 뒤에도 타입 바꾸기와 교착하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('교착')
    const button = await add(w.t, '누르기', 'button')
    const mark = await add(w.t, '표지', 'number')
    const flag = await add(w.p, '깃발', 'checkbox')
    const mine = await row(w.t, [num(mark, 0)])
    unwrap(
      await setButtonActions(fx.owner.ctx, w.t, button, [
        { type: 'edit_property', config: { v: 1, cells: [num(mark, 1)] } },
        editRows(w.p, null, [check(flag)]),
        editRows(w.t, null, [check(w.done)]),
      ]),
    )
    // 둘째 단계의 행을 쥐어 첫 단계가 칸을 쓴 채로 세운다
    const commit = await hold((tx) => tx.query(`SELECT 1 FROM block WHERE id = $1 FOR UPDATE`, [w.project]))
    const running = pressButton(fx.owner.ctx, mine, button, randomUUID())
    await sleep(300)
    const converting = convertProperty(fx.owner.ctx, w.t, mark, { type: 'rich_text', confirmLoss: true })
    await sleep(300)
    await commit()
    const [run, converted] = await Promise.all([running, converting])
    assert.equal(unwrap(run).status, 'success')
    unwrap(converted)
    assert.deepEqual(await checked(w.t, w.done), [mine])
  })
})

describe('④ 상한', () => {
  test('★ 200행은 고치고 201행이면 앞 단계까지 되돌리고 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('상한')
    for (let i = 0; i < 200; i += 1) await row(w.t)
    await setActions(w, [editRows(w.t, null, [check(w.done)])])
    assert.equal((await press(w)).steps[0].edited, 200)
    await row(w.t)
    await setActions(w, [editRows(w.t, null, [num(w.qty, 1)])])
    const first = await add(w.p, '표시', 'checkbox')
    await setActions(w, [{ type: 'edit_property', config: { v: 1, cells: [check(first)] } }, editRows(w.t, null, [num(w.qty, 1)])])
    const run = await press(w)
    assert.deepEqual([run.status, run.steps.at(-1)?.reason], ['failed', 'too_many_rows'])
    assert.equal((await query(`SELECT 1 FROM page_property_value WHERE property_id = ANY($1::text[])`, [[w.qty, first]])).length, 0)
  })
})

describe('⑤ 다른 자동화 · DB 자동화', () => {
  const eventCount = async (automationId: string) =>
    (await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation_event WHERE automation_id = $1`, [automationId]))[0].n

  test('★ 버튼이 고친 행은 대상 표의 자동화를 깨우고 자동화가 고친 행은 깨우지 않는다 · "이 페이지" 는 트리거된 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('깨움')
    const mine = await row(w.t)
    const other = await row(w.t)
    await link(mine, w.rel, w.project)
    const watcher = unwrap(
      await createDbAutomation(fx.owner.ctx, w.t, { name: '지켜보기', triggers: [{ type: 'property_edited', propertyId: w.done, condition: null }], actions: [] }),
    )
    await setActions(w, [editRows(w.t, linked(w.rel), [check(w.done)])])
    await press(w)
    assert.equal(await eventCount(watcher.id), 1)
    await query(`DELETE FROM automation_event WHERE automation_id = $1`, [watcher.id])

    const flag = await add(w.p, '시작', 'checkbox')
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, w.p, {
        name: '연결된 할 일',
        triggers: [{ type: 'property_edited', propertyId: flag, condition: null }],
        actions: [editRows(w.t, linked(w.rel), [num(w.qty, 9)])],
      }),
    )
    unwrap(await updateCells(fx.owner.ctx, w.project, { cells: [check(flag)] }))
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
    const [run] = await query<{ status: string; steps: unknown }>(`SELECT status, steps FROM automation_run WHERE automation_id = $1`, [auto.id])
    assert.deepEqual([run.status, run.steps], ['success', [{ index: 0, type: 'edit_pages_in', status: 'done', edited: 1 }]])
    assert.equal(await filledBy(mine, w.qty), 'automation')
    assert.equal(await filledBy(other, w.qty), undefined)
    assert.equal(await eventCount(watcher.id), 0, '자동화가 고친 행은 깨우지 않는다')
  })
})

describe('⑥ 저장 · 복제', () => {
  test('★ 저장할 때의 거절 · 읽을 때 filterTypes 를 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world('거절')
    const secret = unwrap(await createDatabase(fx.owner.ctx, { name: '비밀 표' }))
    assert.equal((await stopInheriting(fx.owner.ctx, secret.id)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, secret.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    await revokeAccess(fx.owner.ctx, secret.id, { type: 'workspace_everyone' })
    const kind = await add(w.t, '종류', 'select')
    const save = (who: Actor, action: unknown) => setButtonActions(who.ctx, w.p, w.button, [action])
    const refused = async (action: unknown, problem: string, who: Actor = fx.owner) => {
      const r = await save(who, action)
      assert.deepEqual(r.ok ? 'ok' : r.problem, problem, JSON.stringify(action))
    }
    await refused(editRows(w.t, null, []), 'empty_cells')
    await refused(editRows(w.t, leaf('없는속성', 'equals', 1), [check(w.done)]), 'invalid_filter')
    await refused(editRows(w.t, { ...linked(w.rel), operator: 'does_not_contain' }, [check(w.done)]), 'invalid_filter')
    await refused(editRows(w.t, leaf(kind, 'equals', randomUUID()), [check(w.done)]), 'invalid_filter')
    await refused(editRows(w.t, leaf(w.qty, 'equals', '많이'), [check(w.done)]), 'invalid_filter')
    await refused(editRows(w.t, null, [check(w.button)]), 'unknown_property')
    await refused(editRows(secret.dataSourceId, null, [check(w.done)]), 'unknown_data_source', mate)
    const scheduled = await createDbAutomation(fx.owner.ctx, w.p, {
      name: '정한 시각',
      triggers: [{ type: 'schedule', rule: { frequency: 'daily', interval: 1, startDate: '2030-01-01', time: '09:00', timeZone: 'Asia/Seoul' } }],
      actions: [editRows(w.t, { op: 'and', children: [{ op: 'or', children: [linked(w.rel)] }] }, [check(w.done)])],
    })
    assert.deepEqual(scheduled.ok ? 'ok' : [scheduled.reason, scheduled.problem], ['invalid_action', 'needs_row'])

    unwrap(await save(fx.owner, editRows(w.t, linked(w.rel), [check(w.done)])))
    const read = unwrap(await readButtonActions(fx.owner.ctx, w.p, w.button))
    assert.deepEqual(read.actions, [editRows(w.t, linked(w.rel), [check(w.done)])])
  })

  test('★ 데이터베이스를 복제하면 사본의 버튼이 사본의 행을 고친다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '원본' }))
    const ds = db.dataSourceId
    const button = await add(ds, '끝내기', 'button')
    const done = await add(ds, '완료', 'checkbox')
    const parent = unwrap(await addRelationProperty(fx.owner.ctx, ds, { name: '상위', targetDataSourceId: ds })).propertyId
    const top = await row(ds)
    const child = await row(ds)
    await link(child, parent, top)
    unwrap(await setButtonActions(fx.owner.ctx, ds, button, [editRows(ds, linked(parent), [check(done)])]))
    const copy = unwrap(await duplicateDatabase(fx.owner.ctx, db.id, { content: true }))
    const [source] = await query<{ id: string }>(`SELECT id FROM data_source WHERE owner_database_id = $1`, [copy.id])
    const props = await query<{ id: string; name: string }>(`SELECT id, name FROM property WHERE data_source_id = $1 AND deleted_at IS NULL`, [source.id])
    const rows = await query<{ id: string }>(
      `SELECT p.id FROM page p WHERE p.data_source_id = $1 AND EXISTS (SELECT 1 FROM relation_edge e WHERE e.to_page_id = p.id AND e.property_id = $2)`,
      [source.id, idOf(props, '상위')],
    )
    const run = unwrap(await pressButton(fx.owner.ctx, rows[0].id, idOf(props, '끝내기'), randomUUID()))
    assert.deepEqual([run.status, run.steps[0].edited], ['success', 1])
    assert.equal((await checked(source.id, idOf(props, '완료'))).length, 1)
    assert.deepEqual(await checked(ds, done), [])
    assert.notEqual(top, rows[0].id)
  })
})
