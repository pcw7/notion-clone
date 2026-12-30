/**
 * 본문 안의 표에 줄 데이터 — 순수 (IB-1a · IB-2b · IB-3 · IB-5 · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 *   ① 화면이 표에 넘기며 하던 손질(보이는 컬럼의 목록 모양 · 행의 JSON · 고정 경계)이 한 함수다
 *   ② 결과는 `JSON.stringify` → `JSON.parse` 로 같다 — Map · Set · Date · bigint · undefined 열쇠가 없다(relation · 사람 · rollup · 수식 · 빈 값 · 하위 항목 본보기)
 *   ③ 타입: 표의 props 와 맞물린다 — 표에 필수 props 가 늘면(이 Pick 에 없으면) 아래 컴파일 검사가 떨어진다
 *   ④ 그룹 덩이 — 재료는 평평한 표와 같은 것 하나 · 행과 커서는 그룹마다 · 왕복이 같다 · ⑤ 그룹으로 그릴 것이 아니면 null
 *   ⑥ 도구줄의 값(IB-3) — 숨긴 컬럼까지 · 왕복이 같다 · 뷰 종류마다 있어야 할 패널의 값만
 *   ⑦ 카드 뷰(IB-5a) — 보드(하위 그룹까지) · 갤러리 · 그룹마다의 갤러리: 카드의 재료는 하나 · 왕복이 같다 · 그룹 속성이 지워지면 null
 *   ⑧ 날짜 · 그림 뷰(IB-5b) — 캘린더(청한 달 · 주) · 타임라인(처음 창) · 차트 · 지도: 왕복이 같다 · 그릴 속성이 지워지면 null
 *
 * 반사실: 타임라인의 `canEditContent` 를 그릇의 것으로 하거나 캘린더의 `datePropertyName` 을 늘 실으면 ⑧ 이, `rows` 를 `rowJson` 없이 그대로 두면 ② 가(Date), `frozenEdge` 를 빼면 ① 이, `peekBase` 같은 주소를 싣는 순간 ③ 이 실패한다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { DatabaseTable } from '@/app/w/[workspaceId]/db/[databaseId]/database-table'
import {
  boardJson,
  calendarJson,
  chartJson,
  galleryJson,
  groupedGalleryJson,
  inlineGroupedJson,
  inlineScreenJson,
  mapJson,
  timelineJson,
  toolbarJson,
  type InlineTableProps,
} from './inline-screen.ts'

// ── ③ 타입 시험 — 컴파일에서만 돈다(`npm run typecheck`) ──
type TableProps = Parameters<typeof DatabaseTable>[0]
/** 표가 필수로 받는 것은 이 Pick + 화면이 채우는 넷(검색어 · 주소 · 시각 · 칸 부품 `chrome`)으로 다 채워진다 — 표에 필수 props 가 늘면 여기서 떨어진다. */
export const _fillsTable = (props: InlineTableProps, rest: Pick<TableProps, 'search' | 'peekBase' | 'renderedAt' | 'chrome'>): TableProps => ({ ...props, ...rest })
/** 데이터가 아닌 것(주소 · 검색어 · 시각 · 칸 부품 · 콜백)은 싣지 않는다. */
export const _noUiKeys: Extract<keyof InlineTableProps, 'search' | 'peekBase' | 'renderedAt' | 'chrome' | 'onRowChange' | 'onOutOfView' | 'onLateFailure' | 'liveTick'> extends never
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

// ── ⑦ 카드 뷰 (IB-5a) ──
const cardView = { ...view, gallery: { cover: 'page_cover', cover_property_id: null, cover_size: 'medium', cover_aspect: 'cover' } }
const cardScreen = {
  ...groupedScreen,
  isGroupedRows: false,
  isGroupedGallery: false,
  board: { ok: true, value: { manualOrder: true } },
  groupBy: { property_id: 'p_stage', hidden: ['none'] },
  subProperty: null,
  lanes: [],
  columns,
  galleryCovers: { r1: '/a.png' },
  sorts: [],
}
const CARD_KEYS = [
  'access', 'columns', 'covers', 'dataSourceId', 'defaultTemplate', 'formulaPlan', 'layout', 'manualOrder', 'peopleNames', 'relationIcons', 'relationLabels',
  'rollupValues', 'tableName', 'viewAccess', 'viewId', 'workspaceId',
]
const roundTrip = (value: unknown) => assert.deepEqual(JSON.parse(JSON.stringify(value)), value)

test('⑦ ★ 보드 — 카드의 재료 + 열(행 · 커서는 열마다) · 하위 그룹이 있으면 가로줄까지 · 왕복이 같다', () => {
  const out = boardJson('ws1', cardView as never, cardScreen as never)
  assert.ok(out !== null)
  assert.deepEqual(Object.keys(out).sort(), [...CARD_KEYS, 'calculation', 'groupBy', 'groups', 'property', 'sub'].sort())
  assert.deepEqual([out.sub, out.manualOrder, out.layout], [null, true, cardView.gallery])
  assert.deepEqual(out.covers, cardScreen.galleryCovers)
  assert.deepEqual(out.groups.map((g) => [g.key, g.rows.length, g.nextCursor]), [['o1', 1, 'g1'], ['none', 0, null]])
  roundTrip(out)

  const lanes = [{ key: 'l1', label: '높음', hidden: false, count: 1, cells: { o1: { count: 1, rows: [{ id: 'r1', title: '부모', properties: {} }], hasMore: false, nextCursor: null } } }]
  const subProperty = { id: 'p_level', name: '우선순위', type: 'select', canAdd: true }
  const sub = boardJson('ws1', cardView as never, { ...cardScreen, subProperty, lanes } as never)
  assert.deepEqual(sub?.sub, { property: subProperty, lanes })
  roundTrip(sub)

  // MR-2 — 숨긴 묶는 속성(가로줄 속성까지)은 "속성 바꾸기" 의 목록에 더한다. 보이거나 묶는 것이 아니면 싣지 않는다
  const axis = (propertyId: string, visible: boolean) => ({ propertyId, name: propertyId, type: 'select', visible, options: [] })
  const hidden = [...columns, axis('p_stage', false), axis('p_level', false), axis('p_other', false)]
  const withAxes = boardJson('ws1', cardView as never, { ...cardScreen, columns: hidden, groupProperty: { id: 'p_stage', name: '단계', type: 'select' }, subProperty, lanes } as never)
  assert.deepEqual(withAxes?.bulkColumns?.map((c) => c.propertyId), [...columns.filter((c: { visible: boolean }) => c.visible).map((c: { propertyId: string }) => c.propertyId), 'p_stage', 'p_level'])
  roundTrip(withAxes)
})

test('⑦ 그룹 속성이 지워진 보드는 null — 화면이 "그룹 기준을 고르라"를 그린다', () => {
  assert.equal(boardJson('ws1', cardView as never, { ...cardScreen, board: { ok: false, reason: 'not_grouped' }, groupProperty: null, groups: [] } as never), null)
})

test('⑦ ★ 갤러리 — 재료는 보드와 같은 것 하나 · 행은 JSON 으로 · 정렬이 있으면 손으로 둔 차례가 아니다', () => {
  const out = galleryJson('ws1', cardView as never, pageOf(true, 'c1'), cardScreen as never)
  assert.deepEqual(Object.keys(out).sort(), [...CARD_KEYS, 'hasMore', 'nextCursor', 'rows'].sort())
  assert.equal(out.rows[0]!.createdAt, '2026-12-01T00:00:00.000Z')
  assert.equal(out.manualOrder, true)
  assert.equal(galleryJson('ws1', cardView as never, pageOf(true, 'c1'), { ...cardScreen, sorts: [{ property_id: 'p_title', direction: 'asc' }] } as never).manualOrder, false)
  roundTrip(out)
})

test('⑦ 그룹마다의 갤러리 — 덩이가 함께 쓰는 재료는 갤러리의 것 · 그룹으로 그릴 것이 아니면 null(평평한 갤러리로 선다)', () => {
  const out = groupedGalleryJson('ws1', cardView as never, { ...cardScreen, isGroupedGallery: true } as never)
  assert.ok(out !== null)
  assert.deepEqual(Object.keys(out).sort(), ['calculation', 'gallery', 'groups', 'property'])
  assert.deepEqual(Object.keys(out.gallery).sort(), CARD_KEYS)
  roundTrip(out)
  assert.equal(groupedGalleryJson('ws1', cardView as never, cardScreen as never), null)
  const gone = { ...cardScreen, isGroupedGallery: true, board: { ok: false, reason: 'not_grouped' }, groupProperty: null, groups: [] }
  assert.equal(groupedGalleryJson('ws1', cardView as never, gone as never), null)
})

// ── ⑧ 날짜 · 그림 뷰 (IB-5b) ── 부품의 필수 props 가 다 채워지는가는 부르는 두 곳(`page.tsx` · `inline-database.tsx`)의 타입검사가 본다
const dated = [
  ...columns,
  { propertyId: 'p_due', name: '마감', type: 'date', visible: true },
  { propertyId: 'p_stage', name: '단계', type: 'select', visible: true, options: [{ id: 'o1', name: '진행', color: 'blue' }] },
]
const windowPage = { ok: true, value: { datePropertyId: 'p_due', rows, undated: 2, truncated: false, dependencies: [{ from: 'r1', to: 'r2' }], dependencyShift: null } }
const windowView = {
  ...view,
  calendar: { date_property_id: null, week_start: 'monday', show_weekends: false, view_range: 'week' },
  timeline: { date_property_id: 'p_due', zoom: 'week', show_table: true, color_by: 'p_stage' },
  chart: { kind: 'line', data_labels: true, cumulative: false, color: 'auto', x_axis_name: true, y_axis_name: false, legend: 'top', grid_lines: 'both' },
  map: { map_by: null, height: 720 },
}
const windowScreen = {
  ...(screen as object),
  columns: dated,
  calendarPage: windowPage,
  calendarMonth: '2026-12',
  calendarWeek: '2026-12-14',
  timelinePage: windowPage,
  timelineWindow: { from: '2026-12-01', to: '2027-01-31' },
  viewerToday: '2026-12-20',
  access: { canEditContent: false, canEditStructure: true },
}

test('⑧ ★ 캘린더 — 청한 달 · 주 · 뷰의 설정 · 원본의 권한 · 왕복이 같다 · 날짜 속성이 지워졌으면 null', () => {
  const out = calendarJson('ws1', windowView as never, windowScreen as never)
  assert.ok(out !== null)
  assert.deepEqual([out.month, out.week, out.range, out.weekStart, out.showWeekends], ['2026-12', '2026-12-14', 'week', 'monday', false])
  assert.deepEqual([out.datePropertyId, out.datePropertyName, out.titlePropertyId, out.undated], ['p_due', '마감', 'p_title', 2])
  assert.equal(out.access.canEditContent, true, '칸 · 행은 원본의 권한이다')
  assert.ok(!out.columns.some((c) => c.propertyId === 'p_hidden'), '카드에는 보이는 속성만')
  roundTrip(out)
  // 이름을 모르면 열쇠째 없다 — undefined 는 왕복에서 사라진다
  roundTrip(calendarJson('ws1', windowView as never, { ...windowScreen, columns } as never))
  for (const calendarPage of [null, { ok: false, reason: 'no_date_property' }]) {
    assert.equal(calendarJson('ws1', windowView as never, { ...windowScreen, calendarPage } as never), null)
  }
})

test('⑧ ★ 타임라인 — 처음 창 · 막대 색의 재료 · 설정은 그릇의 권한, 막대 끌기는 원본의 권한 · 왕복이 같다 · 날짜 속성이 지워졌으면 null', () => {
  const out = timelineJson('ws1', windowView as never, windowScreen as never)
  assert.ok(out !== null)
  assert.deepEqual([out.from, out.to, out.today, out.zoom, out.showTable, out.colorBy], ['2026-12-01', '2027-01-31', '2026-12-20', 'week', true, 'p_stage'])
  assert.deepEqual(out.colorProperties, [{ id: 'p_stage', name: '단계', options: [{ id: 'o1', color: 'blue' }] }])
  assert.deepEqual(out.dateProperties, [{ id: 'p_due', name: '마감' }])
  assert.deepEqual([out.canEditStructure, out.canEditDependencies, out.canEditContent], [true, true, true])
  // 막대의 속성(DP-1) — 캘린더의 카드와 같은 재료 · 같은 권한(원본의 것)
  const calendar = calendarJson('ws1', windowView as never, windowScreen as never)!
  assert.deepEqual(out.columns, calendar.columns, '보이는 속성은 캘린더의 카드와 같다')
  assert.ok(!out.columns.some((c) => c.propertyId === 'p_hidden'))
  assert.deepEqual(
    [out.relationLabels, out.relationIcons, out.peopleNames, out.rollupValues, out.formulaPlan],
    [calendar.relationLabels, calendar.relationIcons, calendar.peopleNames, calendar.rollupValues, calendar.formulaPlan],
  )
  assert.deepEqual(out.access, calendar.access)
  const mirrored = {
    ...windowScreen,
    access: { canEditStructure: false, canEditContent: true },
    viewAccess: { canEditStructure: false, canEditContent: true },
    contentAccess: { canEditStructure: true, canEditContent: false },
  }
  const other = timelineJson('ws1', windowView as never, mirrored as never)!
  assert.deepEqual([other.canEditStructure, other.canEditDependencies, other.canEditContent], [false, false, false], '서로의 것을 쓰지 않는다')
  // ★ 내 나만 보는 뷰(OV-2) — 이 뷰의 설정(줌 · 표 · 날짜 속성)은 열리고 표의 구조(날짜 이동 방식 · 주말 피하기)는 닫힌 채다
  const mine = timelineJson('ws1', windowView as never, { ...mirrored, viewAccess: { canEditStructure: true, canEditContent: true } } as never)!
  assert.deepEqual([mine.canEditStructure, mine.canEditDependencies], [true, false])
  roundTrip(out)
  for (const gone of [{ timelinePage: null }, { timelinePage: { ok: false, reason: 'no_date_property' } }, { timelineWindow: null }]) {
    assert.equal(timelineJson('ws1', windowView as never, { ...windowScreen, ...gone } as never), null)
  }
})

test('⑧ ★ 차트 · 지도 — 왕복이 같다 · 지도의 타일 주소는 받은 것 그대로(없으면 null) · X축 · 장소 속성이 없으면 null', () => {
  const summary = { propertyType: 'select', propertyName: '단계', calculation: null, calculationName: null, dateUnit: null, numberSize: null, textMode: null, groups: [], sub: null }
  const chart = chartJson('ws1', windowView as never, { chartSummary: summary, groupBy: { property_id: 'p_stage', sort: 'desc' } } as never)
  assert.deepEqual(chart, {
    workspaceId: 'ws1', dataSourceId: 'ds1', kind: 'line', dataLabels: true, cumulative: false, groupSort: 'desc', summary,
    look: { color: 'auto', x_axis_name: true, y_axis_name: false, legend: 'top', grid_lines: 'both' },
  })
  roundTrip(chart)
  assert.equal(chartJson('ws1', windowView as never, { chartSummary: summary, groupBy: null } as never)?.groupSort, null)
  assert.equal(chartJson('ws1', windowView as never, { chartSummary: null, groupBy: null } as never), null)

  const pins = [{ rowId: 'r1', title: '부모', name: '서울역', address: '', lat: 37.5, lng: 127 }]
  const mapPage = { ok: true, value: { mapBy: 'p_place', pins, truncated: true } }
  const map = mapJson('ws1', windowView as never, { mapPage } as never, null)
  assert.deepEqual(map, { workspaceId: 'ws1', dataSourceId: 'ds1', mapBy: 'p_place', pins, truncated: true, height: 720, tileUrl: null })
  roundTrip(map)
  assert.equal(mapJson('ws1', windowView as never, { mapPage } as never, 'https://tile/{z}/{x}/{y}.png')?.tileUrl, 'https://tile/{z}/{x}/{y}.png')
  for (const gone of [null, { ok: true, value: { mapBy: null, pins: [], truncated: false } }]) assert.equal(mapJson('ws1', windowView as never, { mapPage: gone } as never, null), null)
})

// ── ⑥ 도구줄 (IB-3) ── 필수 props 가 다 채워지는가는 부르는 두 곳(`page.tsx` · `inline-toolbar.tsx`)의 타입검사가 본다
const toolbarView = {
  id: 'v1', dataSourceId: 'ds1', type: 'table', effectiveFilter: { op: 'and', children: [{ property_id: 'p_people', operator: 'contains', value: 'u1' }] },
  openPagesIn: 'side_peek', subItemFilterScope: 'parents', subItemDisplay: 'nested', personal: { filter: true, sorts: false }, gallery: { cover: 'none' }, calendar: { date_property_id: null }, rowColors: [],
}
const toolbarScreen = {
  columns, sorts: [{ property_id: 'p_title', direction: 'asc' }], access: { canEditStructure: true }, viewAccess: { canEditContent: true, canEditStructure: true },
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

test('⑥ ★ 도구줄의 두 권한 — 이 뷰의 설정(canEdit)은 viewAccess 에서, 표의 구조(canEditStructure)는 access 에서 온다(OV-2)', () => {
  const shared = toolbarOf({}, {})
  assert.deepEqual([shared.canEdit, shared.canEditStructure], [true, true])
  // 볼 수만 있는 사람의 내 나만 보는 뷰 — 설정은 열리고 구조는 닫힌다
  const mine = toolbarOf({}, { access: { canEditStructure: false }, viewAccess: { canEditContent: true, canEditStructure: true } })
  assert.deepEqual([mine.canEdit, mine.canEditStructure], [true, false])
  // 볼 수만 있는 사람의 공유 뷰 — 둘 다 닫힌다
  const viewer = toolbarOf({}, { access: { canEditStructure: false }, viewAccess: { canEditContent: false, canEditStructure: false } })
  assert.deepEqual([viewer.canEdit, viewer.canEditStructure], [false, false])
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
