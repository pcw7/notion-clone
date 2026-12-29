/**
 * 조건부 색의 판정 · 저장 (RC-1 · F-03-16 · 정본 §3.6 [보강 RC-1] · DB)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, createUser, createBareWorkspace, joinAs, type Actor } from '../testing/db-fixtures.ts'
import { grantAccess } from '../permissions/acl.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from './database.ts'
import { addProperty, deleteProperty, restoreProperty } from './property.ts'
import { addSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { convertProperty } from './property-convert.ts'
import { addFormulaProperty } from './formula-property.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { createRow } from './row.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { updateView } from './view.ts'
import { duplicateView } from './view-tabs.ts'
import { getView, listViews } from './view-read.ts'
import { computeRowColors, readRowColors } from './row-colors.ts'
import type { CellValue } from './property-types.ts'
import type { RowColorRule } from './row-color-rules.ts'
import type { FilterLeaf } from './filter.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
const workspaces: string[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (skipReason) return
  const { query, closePool } = await import('../db/pool.ts')
  // 이 파일이 만든 워크스페이스만 지운다(앱의 지우기와 같은 `deleted_at`)
  for (const id of workspaces) await query(`UPDATE workspace SET deleted_at = now() WHERE id = $1`, [id])
  await closePool()
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

const rule = (condition: FilterLeaf, over: Partial<RowColorRule> = {}): RowColorRule => ({
  id: randomUUID(),
  condition,
  color: 'red_background',
  apply: 'row',
  ...over,
})

async function setup() {
  const workspaceId = await createBareWorkspace('조건부 색')
  workspaces.push(workspaceId)
  const owner: Actor = await joinAs(workspaceId, await createUser('주인'), 'owner')
  const other = await joinAs(workspaceId, await createUser('동료'), 'member')
  // 주인만 보는 곳에 — 다른 사람에게는 따로 준다
  const db = unwrap(await createDatabase(owner.ctx, { name: `색 ${randomUUID().slice(0, 8)}`, privateTop: true }))
  const ds = db.dataSourceId
  for (const [name, type] of [
    ['단계', 'select'],
    ['태그', 'multi_select'],
    ['상태', 'status'],
    ['메모', 'rich_text'],
    ['점수', 'number'],
    ['마감', 'date'],
    ['담당', 'people'],
    ['끝남', 'checkbox'],
  ] as const) {
    unwrap(await addProperty(owner.ctx, ds, { name, type }))
  }
  const scoreId = unwrap(await getSchema(owner.ctx, ds)).properties.find((p) => p.name === '점수')!.id
  unwrap(await addFormulaProperty(owner.ctx, ds, { name: '두 배', expression: 'prop("점수") * 2' }))
  unwrap(await addRelationProperty(owner.ctx, ds, { name: '관련', targetDataSourceId: ds }))
  const stage = unwrap(await getSchema(owner.ctx, ds)).properties.find((p) => p.name === '단계')!.id
  const tag = unwrap(await getSchema(owner.ctx, ds)).properties.find((p) => p.name === '태그')!.id
  const doing = unwrap(await addSelectOption(owner.ctx, ds, stage, { name: '진행' })).option.id
  const hot = unwrap(await addSelectOption(owner.ctx, ds, tag, { name: '급함' })).option.id
  const schema = unwrap(await getSchema(owner.ctx, ds))
  const prop = (name: string) => schema.properties.find((p) => p.name === name)!
  const id = (name: string) => prop(name).id
  const title = schema.properties.find((p) => p.type === 'title')!.id
  // 새 행은 상태의 기본값(첫 선택지)을 갖는다 — 다른 것을 고른다
  const statusOption = prop('상태').options![1]!.id

  const cell = (name: string, value: CellValue) => ({ propertyId: name === '제목' ? title : id(name), value })
  // 다 채운 행 · 빈 행
  const full = unwrap(
    await createRow(owner.ctx, ds, {
      cells: [
        cell('제목', { type: 'title', title: [textRun('보고서')] }),
        cell('단계', { type: 'select', select: { id: doing } }),
        cell('태그', { type: 'multi_select', multi_select: [{ id: hot }] }),
        cell('상태', { type: 'status', status: { id: statusOption } }),
        cell('메모', { type: 'rich_text', rich_text: [textRun('검토 필요')] }),
        cell('점수', { type: 'number', number: 10 }),
        cell('마감', { type: 'date', date: { start: '2026-03-10' } }),
        cell('담당', { type: 'people', people: [{ id: owner.userId }] }),
        cell('끝남', { type: 'checkbox', checkbox: true }),
      ],
    }),
  ).id
  const empty = unwrap(await createRow(owner.ctx, ds, { cells: [cell('제목', { type: 'title', title: [textRun('빈 것')] })] })).id
  unwrap(await linkRows(owner.ctx, full, id('관련'), { add: [empty] }))
  const view = db.defaultViewId
  const save = async (rules: RowColorRule[]) => updateView(owner.ctx, view, { rowColors: rules })
  const colors = async (actor: Actor = owner, today = '2026-03-11', ids = [full, empty]) =>
    unwrap(await readRowColors(actor.ctx, view, ids, { today }))
  return { workspaceId, owner, other, db, ds, id, title, doing, hot, statusOption, scoreId, full, empty, view, save, colors }
}

describe('판정', () => {
  test('유형마다 맞음과 안 맞음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const cases: [string, FilterLeaf][] = [
      ['선택', { property_id: s.id('단계'), operator: 'equals', value: s.doing }],
      ['다중 선택', { property_id: s.id('태그'), operator: 'contains', value: s.hot }],
      ['상태', { property_id: s.id('상태'), operator: 'equals', value: s.statusOption }],
      ['제목', { property_id: s.title, operator: 'contains', value: '보고' }],
      ['글', { property_id: s.id('메모'), operator: 'contains', value: '검토' }],
      ['숫자', { property_id: s.id('점수'), operator: 'greater_than', value: 5 }],
      ['날짜', { property_id: s.id('마감'), operator: 'before', value: '2026-03-11' }],
      ['사람', { property_id: s.id('담당'), operator: 'contains', value: s.owner.userId }],
      ['체크박스', { property_id: s.id('끝남'), operator: 'equals', value: true }],
      ['수식', { property_id: s.id('두 배'), operator: 'greater_than', value: 15 }],
      ['관계', { property_id: s.id('관련'), operator: 'contains', value: s.empty }],
    ]
    for (const [name, condition] of cases) {
      const r = rule(condition)
      const saved = await s.save([r])
      assert.ok(saved.ok, `${name}: ${JSON.stringify(saved)}`)
      assert.deepEqual(await s.colors(), { [s.full]: { row: 'red_background' } }, name)
    }
  })

  test('겹치면 위의 것 · 행 색과 칸 색 함께', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const score: FilterLeaf = { property_id: s.id('점수'), operator: 'greater_than', value: 5 }
    const done: FilterLeaf = { property_id: s.id('끝남'), operator: 'equals', value: true }
    assert.ok((await s.save([rule(score, { color: 'blue_background' }), rule(done, { color: 'green_background' }), rule(score, { color: 'pink_background', apply: 'property' })])).ok)
    assert.deepEqual((await s.colors())[s.full], { row: 'blue_background', cells: { [s.id('점수')]: 'pink_background' } })
    assert.ok((await s.save([rule(done, { color: 'green_background' }), rule(score, { color: 'blue_background' })])).ok)
    assert.deepEqual((await s.colors())[s.full], { row: 'green_background' })
  })

  test('지워진 속성의 규칙은 아무 행도 칠하지 않고 · 되살리면 다시 · 옛 규칙이 남은 채 다른 규칙을 고친다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const dead = rule({ property_id: s.id('점수'), operator: 'greater_than', value: 5 })
    const live = rule({ property_id: s.id('끝남'), operator: 'equals', value: true }, { color: 'green_background' })
    assert.ok((await s.save([dead])).ok)
    unwrap(await deleteProperty(s.owner.ctx, s.ds, s.id('점수')))
    assert.deepEqual(await s.colors(), {}, '지워진 속성의 규칙은 맞지 않는다')
    const saved = await s.save([dead, live])
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.deepEqual(saved.ok && saved.value.rowColors.map((r) => r.id), [dead.id, live.id])
    assert.deepEqual((await s.colors())[s.full], { row: 'green_background' })
    // 지워진 속성으로 새 규칙은 거부
    const rejected = await s.save([rule(dead.condition)])
    assert.equal(!rejected.ok && rejected.reason, 'invalid_filter')
    unwrap(await restoreProperty(s.owner.ctx, s.ds, s.id('점수')))
    assert.deepEqual((await s.colors())[s.full], { row: 'red_background' })
  })

  test('타입을 바꾼 속성의 옛 값은 던지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await s.save([rule({ property_id: s.id('단계'), operator: 'equals', value: s.doing })])).ok)
    const converted = await convertProperty(s.owner.ctx, s.ds, s.id('단계'), { type: 'number', confirmLoss: true })
    assert.ok(converted.ok, JSON.stringify(converted))
    assert.deepEqual(await s.colors(), {})
  })

  test('볼 수 없는 행은 답에 없다 · "나" 는 보는 사람마다 · 오늘에 따라', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await s.save([rule({ property_id: s.id('담당'), operator: 'contains', value: { $context: 'me' } })])).ok)
    assert.deepEqual(await s.colors(s.owner), { [s.full]: { row: 'red_background' } })
    assert.ok((await grantAccess(s.owner.ctx, s.db.id, { type: 'user', id: s.other.userId }, 'view')).ok)
    assert.deepEqual(await s.colors(s.other), {})

    assert.ok((await s.save([rule({ property_id: s.id('마감'), operator: 'past_week' })])).ok)
    assert.deepEqual(await s.colors(s.owner, '2026-03-12'), { [s.full]: { row: 'red_background' } })
    assert.deepEqual(await s.colors(s.owner, '2026-05-01'), {})

    // "만들기만" 인 사람은 남의 행을 모른다
    const maker = await joinAs(s.workspaceId, await createUser('제출자'), 'member')
    assert.ok((await grantAccess(s.owner.ctx, s.db.id, { type: 'user', id: maker.userId }, 'create')).ok)
    assert.ok((await s.save([rule({ property_id: s.title, operator: 'is_not_empty' })])).ok)
    const private_ = await computeRowColors(maker.ctx, unwrap(await getView(s.owner.ctx, s.view)), [s.full, s.empty], {})
    assert.deepEqual(private_, {})
  })
})

describe('저장 · 따라가기', () => {
  test('권한 없는 저장은 거부 · 다른 설정 키는 그대로 · 21개는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const viewer = await joinAs(s.workspaceId, await createUser('보기만'), 'member')
    assert.ok((await grantAccess(s.owner.ctx, s.db.id, { type: 'user', id: viewer.userId }, 'view')).ok)
    const one = rule({ property_id: s.title, operator: 'is_not_empty' })
    const refused = await updateView(viewer.ctx, s.view, { rowColors: [one] })
    assert.equal(refused.ok, false)
    unwrap(await updateView(s.owner.ctx, s.view, { gallery: { cover_size: 'large' } }))
    const saved = unwrap(await updateView(s.owner.ctx, s.view, { rowColors: [one] }))
    assert.equal(saved.rowColors.length, 1)
    assert.equal(saved.gallery.cover_size, 'large', '다른 configuration 키는 그대로')
    const many = Array.from({ length: 21 }, () => rule(one.condition))
    const tooMany = await updateView(s.owner.ctx, s.view, { rowColors: many })
    assert.equal(!tooMany.ok && tooMany.reason, 'invalid_layout')
    assert.equal(unwrap(await getView(s.owner.ctx, s.view)).rowColors.length, 1)
  })

  test('칠하는 뷰(RC-2) — 뷰 종류를 바꿔도 칸 규칙은 저장에 남고 표에서만 칠한다 · 갤러리는 아무것도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const cellRule = rule({ property_id: s.id('끝남'), operator: 'equals', value: true }, { apply: 'property' })
    const rowRule = rule({ property_id: s.id('점수'), operator: 'greater_than', value: 5 }, { color: 'blue_background' })
    assert.ok((await s.save([cellRule, rowRule])).ok)
    const stage = s.id('단계')
    for (const patch of [
      { type: 'list' },
      { type: 'board', groupBy: { property_id: stage } },
      { type: 'calendar', calendar: { date_property_id: s.id('마감') } },
      { type: 'timeline', timeline: { date_property_id: s.id('마감') } },
    ] as const) {
      unwrap(await updateView(s.owner.ctx, s.view, patch))
      assert.deepEqual(await s.colors(), { [s.full]: { row: 'blue_background' } }, patch.type)
    }
    unwrap(await updateView(s.owner.ctx, s.view, { type: 'gallery' }))
    assert.deepEqual(await s.colors(), {})
    unwrap(await updateView(s.owner.ctx, s.view, { type: 'table' }))
    assert.deepEqual(unwrap(await getView(s.owner.ctx, s.view)).rowColors.map((r) => r.apply), ['property', 'row'])
    assert.deepEqual(await s.colors(), { [s.full]: { row: 'blue_background', cells: { [s.id('끝남')]: 'red_background' } } })
  })

  test('뷰 복제 · 데이터베이스 복제 — 사본의 속성 · 선택지를 가리키고 칠한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await s.save([rule({ property_id: s.id('단계'), operator: 'equals', value: s.doing }, { apply: 'property' })])).ok)
    const copyView = unwrap(await duplicateView(s.owner.ctx, s.view, { personal: false }))
    assert.equal(copyView.rowColors.length, 1)
    assert.deepEqual(unwrap(await readRowColors(s.owner.ctx, copyView.id, [s.full])), { [s.full]: { cells: { [s.id('단계')]: 'red_background' } } })

    const copied = unwrap(await duplicateDatabase(s.owner.ctx, s.db.id, { content: true }))
    const views = unwrap(await listViews(s.owner.ctx, copied.id))
    const first = unwrap(await getView(s.owner.ctx, views[0]!.id))
    const stored = first.rowColors[0]!
    assert.notEqual(stored.condition.property_id, s.id('단계'))
    assert.notEqual(stored.condition.value, s.doing)
    const copyColumns = new Set(first.columns.map((c) => c.propertyId))
    assert.ok(copyColumns.has(stored.condition.property_id))
    const { queryRows } = await import('./query.ts')
    const rows = await queryRows(s.owner.ctx, first.dataSourceId)
    assert.ok(rows.ok)
    const painted = unwrap(await readRowColors(s.owner.ctx, first.id, rows.value.rows.map((r) => r.id as string)))
    assert.equal(Object.keys(painted).length, 1)
  })
})
