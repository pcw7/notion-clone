/**
 * 본문 안의 표에 줄 데이터 — 순수 (IB-1a · IB-2b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 *   ① 화면이 표에 넘기며 하던 손질(보이는 컬럼의 목록 모양 · 행의 JSON · 고정 경계)이 한 함수다
 *   ② 결과는 `JSON.stringify` → `JSON.parse` 로 같다 — Map · Set · Date · bigint · undefined 열쇠가 없다(relation · 사람 · rollup · 수식 · 빈 값 · 하위 항목 본보기)
 *   ③ 타입: 표의 props 와 맞물린다 — 표에 필수 props 가 늘면(이 Pick 에 없으면) 아래 컴파일 검사가 떨어진다
 *   ④ 그룹 덩이 — 재료는 평평한 표와 같은 것 하나 · 행과 커서는 그룹마다 · 왕복이 같다 · ⑤ 그룹으로 그릴 것이 아니면 null
 *   ⑥ 도구줄의 값(IB-3) — 숨긴 컬럼까지 · 왕복이 같다 · 뷰 종류마다 있어야 할 패널의 값만
 *
 * 반사실: `rows` 를 `rowJson` 없이 그대로 두면 ② 가(Date), `frozenEdge` 를 빼면 ① 이, `peekBase` 같은 주소를 싣는 순간 ③ 이 실패한다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { DatabaseTable } from '@/app/w/[workspaceId]/db/[databaseId]/database-table'
import { inlineGroupedJson, inlineScreenJson, toolbarJson, type InlineTableProps } from './inline-screen.ts'

// ── ③ 타입 시험 — 컴파일에서만 돈다(`npm run typecheck`) ──
type TableProps = Parameters<typeof DatabaseTable>[0]
/** 표가 필수로 받는 것은 이 Pick + 화면이 채우는 셋(검색어 · 주소 · 시각)으로 다 채워진다 — 표에 필수 props 가 늘면 여기서 떨어진다. */
export const _fillsTable = (props: InlineTableProps, rest: Pick<TableProps, 'search' | 'peekBase' | 'renderedAt'>): TableProps => ({ ...props, ...rest })
/** 데이터가 아닌 것(주소 · 검색어 · 시각 · 콜백)은 싣지 않는다. */
export const _noUiKeys: Extract<keyof InlineTableProps, 'search' | 'peekBase' | 'renderedAt' | 'onRowChange' | 'onOutOfView' | 'onLateFailure' | 'liveTick'> extends never
  ? true
  : never = true

const column = (propertyId: string, type: string, visible = true) => ({ propertyId, name: propertyId, type, visible }) as never

const columns = [
  column('p_title', 'title'),
  column('p_rel', 'relation'),
  column('p_people', 'people'),
  column('p_roll', 'rollup'),
  column('p_formula', 'formula'),
  column('p_empty', 'rich_text'),
  column('p_hidden', 'number', false),
]

const rows = [
  {
    id: 'r1',
    title: '부모',
    icon: { type: 'emoji', emoji: '📁' },
    orderKey: 'a0',
    properties: {
      p_rel: { relation: [{ id: 'r2' }] },
      p_people: { people: [{ id: 'u1' }] },
      p_empty: null,
    },
    uniqueSeq: 3,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    createdBy: 'u1',
    lastEditedAt: new Date('2026-12-02T03:04:05.678Z'),
    lastEditedBy: null,
    version: 'v1',
    treeMatch: { self: true, below: true },
  },
  {
    id: 'r2',
    title: '',
    icon: null,
    orderKey: 'a1',
    properties: {},
    uniqueSeq: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    createdBy: null,
    lastEditedAt: new Date('2026-12-01T00:00:00.000Z'),
    lastEditedBy: null,
    version: 'v2',
  },
] as never

const pageOf = (hasMore: boolean, nextCursor: string | null) => ({ ok: true, value: { rows, hasMore, nextCursor } }) as never

const view = { id: 'v1', dataSourceId: 'ds1', columns, frozenUptoPropertyId: 'p_rel' }

const screen = {
  tableName: '프로젝트',
  variant: 'table',
  visibleColumns: columns.filter((c: { visible: boolean }) => c.visible),
  relation: { labels: { r2: '자식', gone: null }, icons: { r2: { type: 'emoji', emoji: '🌱' } } },
  peopleNames: { u1: '홍길동' },
  rollupValues: { columns: { p_roll: { state: 'ok' } }, values: { r1: { p_roll: { type: 'number', number: 2 } } } },
  formulaPlan: { sources: [], optionNames: {}, now: '2026-12-19T00:00:00.000Z' },
  contentAccess: { canEditContent: true, canEditStructure: false },
  viewAccess: { canEditContent: false, canEditStructure: true },
  sorts: [{ property_id: 'p_title', direction: 'asc' }],
  defaultTemplate: { id: 't1', title: '기본' },
  subItems: { parentPropertyId: 'p_parent', childrenPropertyId: 'p_children' },
  calculations: { p_roll: { function: 'sum', value: 2 } },
} as never

test('① 같은 이름 · 같은 모양으로 고른다 — 행은 JSON 으로 · 보이는 컬럼만 · 고정 경계', () => {
  const out = inlineScreenJson('ws1', view as never, pageOf(true, 'c1'), screen)
  assert.equal(out.workspaceId, 'ws1')
  assert.equal(out.viewId, 'v1')
  assert.equal(out.dataSourceId, 'ds1')
  assert.equal(out.tableName, '프로젝트')
  assert.equal(out.variant, 'table')
  assert.deepEqual(out.columns.map((c) => c.propertyId), ['p_title', 'p_rel', 'p_people', 'p_roll', 'p_formula', 'p_empty'], '숨긴 컬럼이 없다')
  assert.deepEqual(out.rows.map((r) => r.id), ['r1', 'r2'])
  assert.equal(out.rows[0]!.createdAt, '2026-12-01T00:00:00.000Z', 'Date 가 아니라 글')
  assert.equal(out.hasMore, true)
  assert.equal(out.nextCursor, 'c1')
  assert.deepEqual(out.relationLabels, { r2: '자식', gone: null })
  assert.deepEqual(out.peopleNames, { u1: '홍길동' })
  assert.equal(out.access.canEditContent, true, '표의 access 는 원본의 권한')
  assert.equal(out.viewAccess?.canEditStructure, true, '뷰의 일은 그릇의 권한')
  assert.equal(out.frozenEdge, 'p_rel')
  assert.deepEqual(Object.keys(out).sort(), [
    'access', 'calculations', 'columns', 'dataSourceId', 'defaultTemplate', 'formulaPlan', 'frozenEdge', 'hasMore', 'nextCursor', 'peopleNames',
    'relationIcons', 'relationLabels', 'rollupValues', 'rows', 'sorts', 'subItems', 'tableName', 'variant', 'viewAccess', 'viewId', 'workspaceId',
  ])
  for (const ui of ['search', 'peekBase', 'renderedAt']) assert.ok(!(ui in out), `${ui} 는 데이터가 아니다`)
})

test('② JSON 왕복이 같다 — relation · 사람 · rollup · 수식 · 빈 값 · 하위 항목', () => {
  const out = inlineScreenJson('ws1', view as never, pageOf(false, null), screen)
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out)
  // 본보기가 정말 그 모양들을 담고 있다(빈 본보기가 통과하지 않게)
  assert.ok(out.subItems !== null && out.subItems !== undefined)
  assert.ok(JSON.stringify(out).includes('"p_people"') && JSON.stringify(out).includes('"p_roll"') && JSON.stringify(out).includes('"p_empty":null'))
})

const groupedScreen = {
  ...(screen as object),
  isGroupedRows: true,
  board: { ok: true, value: {} },
  groupProperty: { propertyId: 'p_stage', name: '단계', type: 'select', canAdd: true },
  groups: [
    { key: 'o1', label: '진행 중', color: 'blue', count: 12, hasMore: true, nextCursor: 'g1', calculation: 3, rows: [{ id: 'r1', title: '부모', properties: {} }] },
    { key: 'none', label: '값 없음', color: null, count: 0, hasMore: false, nextCursor: null, calculation: null, rows: [] },
  ],
  groupCalculation: { propertyId: 'p_roll', propertyName: '합', fn: 'sum' },
  groupColumnCalculations: { o1: { p_roll: { function: 'sum', value: 2 } } },
}

test('④ ★ 그룹 — 덩이의 재료는 평평한 표와 같은 것 하나이고, 행 · 커서는 그룹마다다 · 왕복이 같다', () => {
  const out = inlineGroupedJson('ws1', view as never, groupedScreen as never)
  assert.ok(out !== null)
  assert.deepEqual(Object.keys(out).sort(), ['calculation', 'columnCalculations', 'groups', 'property', 'table'])
  const flat = inlineScreenJson('ws1', view as never, pageOf(false, null), screen) as Record<string, unknown>
  // 평평한 표의 재료에서 행에 딸린 다섯을 뺀 것이 덩이의 재료다 — 한쪽만 늘면 여기서 떨어진다
  const material = Object.fromEntries(Object.entries(flat).filter(([key]) => !['rows', 'hasMore', 'nextCursor', 'subItems', 'calculations'].includes(key)))
  assert.deepEqual(out.table, material)
  assert.deepEqual(out.groups.map((g) => [g.key, g.rows.length, g.nextCursor]), [['o1', 1, 'g1'], ['none', 0, null]])
  assert.deepEqual(out.columnCalculations, { o1: { p_roll: { function: 'sum', value: 2 } } })
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out)
})

test('⑤ 그룹으로 그릴 것이 아니면 null — 그룹이 없다 · 그룹 속성이 지워졌다(not_grouped)', () => {
  const none = { ...groupedScreen, isGroupedRows: false, board: null, groupProperty: null, groups: [] }
  assert.equal(inlineGroupedJson('ws1', view as never, none as never), null)
  const gone = { ...groupedScreen, board: { ok: false, reason: 'not_grouped' }, groupProperty: null, groups: [] }
  assert.equal(inlineGroupedJson('ws1', view as never, gone as never), null)
})

// ── ⑥ 도구줄 (IB-3) ── 필수 props 가 다 채워지는가는 부르는 두 곳(`page.tsx` · `inline-toolbar.tsx`)의 타입검사가 본다
const toolbarView = {
  id: 'v1', dataSourceId: 'ds1', type: 'table', effectiveFilter: { op: 'and', children: [{ property_id: 'p_people', operator: 'contains', value: 'u1' }] },
  openPagesIn: 'side_peek', subItemFilterScope: 'parents', subItemDisplay: 'nested', personal: { filter: true, sorts: false }, gallery: { cover: 'none' }, calendar: { date_property_id: null },
}
const toolbarScreen = {
  columns, sorts: [{ property_id: 'p_title', direction: 'asc' }], access: { canEditStructure: true },
  boardSettings: { allowNone: true, groupBy: null, groups: [] }, chartSettings: undefined, mapSettings: undefined,
  filterPeopleNames: { u1: '홍길동' }, filterRowTitles: {}, isGroupedRows: false, isGallery: false, isBoard: false, isCalendar: false,
}
const toolbarOf = (view: object, screen: object, search: string | null = null) => toolbarJson('ws1', { ...toolbarView, ...view } as never, { ...toolbarScreen, ...screen } as never, search)

test('⑥ ★ 도구줄 — 숨긴 컬럼까지 · 실제로 보는 필터 · 왕복이 같다(없는 패널의 값은 열쇠째 없다)', () => {
  const out = toolbarOf({}, {}, '찾을 글')
  assert.ok(out.columns.some((c) => c.propertyId === 'p_hidden'), '숨긴 컬럼으로도 거르고 정렬한다')
  assert.deepEqual([out.filter, out.personal, out.search, out.canEdit], [toolbarView.effectiveFilter, { filter: true, sorts: false }, '찾을 글', true])
  assert.deepEqual([out.subItemFilterScope, out.subItemDisplay, out.board?.allowNone], ['parents', 'nested', true])
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out)
  for (const key of ['gallery', 'calendar', 'chart', 'map', 'catalog', 'subItemCardView']) assert.ok(!(key in out), `${key} 는 이 뷰의 것이 아니다`)
})

test('⑥ 뷰 종류마다의 패널 — 데이터베이스 화면이 넘기던 그대로(그룹이 걸리면 하위 항목의 범위가 없다 · 카드 뷰는 표시 방식만)', () => {
  const keys = (view: object, screen: object) => Object.keys(toolbarOf(view, screen)).filter((key) => /^(subItem|board$|gallery$|calendar$|chart$|map$)/.test(key)).sort()
  assert.deepEqual(keys({}, { isGroupedRows: true }), ['board'])
  assert.deepEqual(keys({ type: 'board' }, { isBoard: true }), ['board', 'gallery', 'subItemCardView', 'subItemDisplay'])
  assert.deepEqual(keys({ type: 'gallery' }, { isGallery: true }), ['board', 'gallery', 'subItemCardView', 'subItemDisplay'])
  assert.deepEqual(keys({ type: 'calendar' }, { isCalendar: true, boardSettings: undefined }), ['calendar', 'subItemCardView', 'subItemDisplay'])
  assert.deepEqual(keys({ type: 'chart' }, { boardSettings: undefined, chartSettings: {} }), ['chart'])
  assert.deepEqual(keys({ type: 'map' }, { boardSettings: undefined, mapSettings: {} }), ['map'])
})

test('③ Date 가 남으면 왕복이 깨진다 — 시험이 그것을 잡는다(반사실)', () => {
  const broken = { ...inlineScreenJson('ws1', view as never, pageOf(false, null), screen), rows: [{ at: new Date(0) }] }
  assert.notDeepEqual(JSON.parse(JSON.stringify(broken)), broken)
})
