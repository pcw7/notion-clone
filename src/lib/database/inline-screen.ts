/**
 * 본문 안의 표에 줄 데이터 — 화면 부품의 props 중 **데이터인 것** (IB-1a · IB-2b · IB-3 · IB-5 · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * `readViewScreen`(뷰 하나를 그릴 준비)의 결과에서 표(`<DatabaseTable>`) · 그룹 덩이(`<GroupedRows>`) · 보드(`<BoardView>`) · 갤러리(`<DatabaseGallery>`) ·
 * 캘린더 · 타임라인 · 차트 · 지도 · 도구줄(`<ViewToolbar>`)이 받는 props 를 같은 이름 · 같은 모양으로 고른다. 주소(`peekBase`) · 검색어(`search`) · 읽은
 * 시각(`renderedAt`) · 콜백은 데이터가 아니라 화면이 채운다(IB-1b). 화면이 넘기며 하던 손질(보이는 컬럼의 목록 모양 · 행의 JSON · 고정 경계 · 그룹으로
 * 그릴 수 있나 · 뷰 종류마다의 패널)도 **여기 한 곳**이다 — 데이터베이스 화면과 `GET …/databases/{id}/screen` 이 같은 함수를 부른다(따로 손질하면 어긋난다).
 *
 * 돌려주는 값은 `JSON.stringify` → `JSON.parse` 로 같아야 한다(Map · Set · Date · undefined 열쇠 · bigint 가 없다) — `inline-screen.test.ts`.
 * props 의 타입은 부품의 것을 `Pick` 으로 물고 있어 부품의 props 가 바뀌면 타입검사가 먼저 떨어진다.
 */

import type { BoardView } from '@/app/w/[workspaceId]/db/[databaseId]/board-view'
import type { DatabaseCalendar } from '@/app/w/[workspaceId]/db/[databaseId]/database-calendar'
import type { DatabaseChart } from '@/app/w/[workspaceId]/db/[databaseId]/database-chart'
import type { DatabaseGallery } from '@/app/w/[workspaceId]/db/[databaseId]/database-gallery'
import type { DatabaseMap } from '@/app/w/[workspaceId]/db/[databaseId]/database-map'
import type { TableWithChrome } from '@/app/w/[workspaceId]/db/[databaseId]/database-table-full'
import type { DatabaseTimeline } from '@/app/w/[workspaceId]/db/[databaseId]/database-timeline'
import type { GroupedRows } from '@/app/w/[workspaceId]/db/[databaseId]/grouped-rows'
import type { ViewToolbar } from '@/app/w/[workspaceId]/db/[databaseId]/view-toolbar'
import { frozenEdge } from './frozen-columns.ts'
import { rowJson } from './http.ts'
import { listColumns } from './list-layout.ts'
import { paintsRowColors } from './row-color-rules.ts'
import type { ViewDetail } from './view-read.ts'
import { isCardView, nestsSubItems } from './view-columns.ts'
import type { ViewScreen } from './view-screen.ts'

type TableProps = Parameters<typeof TableWithChrome>[0]
type GroupedProps = Parameters<typeof GroupedRows>[0]
type ToolbarProps = Parameters<typeof ViewToolbar>[0]

/** 행과 무관한 재료 — 평평한 표도 그룹의 덩이도 같은 것을 받는다. */
type TableMaterial = Pick<
  TableProps,
  | 'workspaceId'
  | 'viewId'
  | 'dataSourceId'
  | 'tableName'
  | 'variant'
  | 'columns'
  | 'relationLabels'
  | 'peopleNames'
  | 'relationIcons'
  | 'rollupValues'
  | 'rowColors'
  | 'formulaPlan'
  | 'access'
  | 'viewAccess'
  | 'sorts'
  | 'defaultTemplate'
  | 'frozenEdge'
>

/** 표의 props 중 데이터 — 주소 · 검색어 · 시각 · 콜백(`peekBase` · `search` · `renderedAt` · `on*`)은 뺀다. */
export type InlineTableProps = TableMaterial & Pick<TableProps, 'rows' | 'hasMore' | 'nextCursor' | 'subItems' | 'calculations'>

/** 그룹 덩이의 props 중 데이터(IB-2b) — 행 · 커서는 그룹마다(`groups`), 덩이가 함께 쓰는 재료는 `table` 하나다. */
export type InlineGroupedProps = Pick<GroupedProps, 'property' | 'groups' | 'calculation' | 'columnCalculations'> & { readonly table: TableMaterial }

type MaterialView = Pick<ViewDetail, 'id' | 'dataSourceId' | 'columns' | 'frozenUptoPropertyId' | 'showVerticalLines'>
type MaterialScreen = Pick<
  ViewScreen,
  | 'tableName'
  | 'variant'
  | 'visibleColumns'
  | 'relation'
  | 'peopleNames'
  | 'rollupValues'
  | 'rowColors'
  | 'formulaPlan'
  | 'contentAccess'
  | 'viewAccess'
  | 'sorts'
  | 'defaultTemplate'
>

function tableMaterial(workspaceId: string, view: MaterialView, screen: MaterialScreen): TableMaterial {
  return {
    workspaceId,
    viewId: view.id,
    dataSourceId: view.dataSourceId,
    tableName: screen.tableName,
    variant: screen.variant,
    columns: listColumns(screen.variant, screen.visibleColumns),
    relationLabels: screen.relation.labels,
    peopleNames: screen.peopleNames,
    relationIcons: screen.relation.icons,
    rollupValues: screen.rollupValues,
    // 조건부 색(RC-1) — 규칙이 없으면 열쇠째 없다
    ...(screen.rowColors === undefined ? {} : { rowColors: screen.rowColors }),
    formulaPlan: screen.formulaPlan,
    access: screen.contentAccess,
    viewAccess: screen.viewAccess,
    sorts: screen.sorts,
    defaultTemplate: screen.defaultTemplate,
    frozenEdge: frozenEdge(view.columns, view.frozenUptoPropertyId),
    // 세로 구분선(VL-1) — 끈 뷰만 싣는다
    ...(view.showVerticalLines === false ? { verticalLines: false } : {}),
  }
}

/**
 * `tablePage` 는 행을 읽은 화면(표 · 목록 · 갤러리)만 갖는다 — 부르는 쪽이 `null` 을 먼저 거른다(표 하나가 설 자리인지는 그쪽이 안다).
 */
export function inlineScreenJson(
  workspaceId: string,
  view: MaterialView,
  tablePage: NonNullable<ViewScreen['tablePage']>,
  screen: MaterialScreen & Pick<ViewScreen, 'subItems' | 'calculations'>,
): InlineTableProps {
  return {
    ...tableMaterial(workspaceId, view, screen),
    rows: tablePage.value.rows.map(rowJson),
    hasMore: tablePage.value.hasMore,
    nextCursor: tablePage.value.nextCursor,
    subItems: screen.subItems,
    calculations: screen.calculations,
  }
}

/**
 * 그룹이 걸린 표 · 목록의 덩이들 — 그룹으로 그릴 것이 아니면 null 이다: 그룹이 없다 · 그룹 속성이 지워졌다(`not_grouped` — 설정은 남고 평평한 표로
 * 그린다).
 */
export function inlineGroupedJson(
  workspaceId: string,
  view: MaterialView,
  screen: MaterialScreen & Pick<ViewScreen, 'isGroupedRows' | 'board' | 'groupProperty' | 'groups' | 'groupCalculation' | 'groupColumnCalculations'>,
): InlineGroupedProps | null {
  if (!screen.isGroupedRows || screen.groupProperty === null || screen.board?.ok !== true) return null
  return {
    property: screen.groupProperty,
    groups: screen.groups,
    calculation: screen.groupCalculation,
    columnCalculations: screen.groupColumnCalculations,
    table: tableMaterial(workspaceId, view, screen),
  }
}

// ── 카드 뷰(IB-5a) ── 보드 · 갤러리

type BoardProps = Parameters<typeof BoardView>[0]
type GalleryProps = Parameters<typeof DatabaseGallery>[0]

/** 행과 무관한 재료 — 보드도 갤러리도 같은 것을 받는다(`covers` 만 처음 그려질 카드들의 것이다). `manualOrder` 는 손으로 둔 차례로 서는가. */
type CardMaterial = Pick<
  GalleryProps,
  | 'workspaceId'
  | 'viewId'
  | 'dataSourceId'
  | 'tableName'
  | 'columns'
  | 'relationLabels'
  | 'peopleNames'
  | 'relationIcons'
  | 'access'
  | 'viewAccess'
  | 'defaultTemplate'
  | 'rollupValues'
  | 'formulaPlan'
  | 'layout'
  | 'covers'
> & { readonly manualOrder: boolean }

export type InlineBoardProps = CardMaterial & Pick<BoardProps, 'property' | 'groupBy' | 'groups' | 'calculation' | 'sub' | 'bulkColumns' | 'rowColors'>
export type InlineGalleryProps = CardMaterial & Pick<GalleryProps, 'rows' | 'hasMore' | 'nextCursor'>
/** 갤러리의 그룹 — 표의 덩이와 같은 부품(`<GroupedRows>`)이고 덩이가 함께 쓰는 재료가 `gallery` 다. */
export type InlineGroupedGalleryProps = Pick<GroupedProps, 'property' | 'groups' | 'calculation'> & { readonly gallery: CardMaterial }

type CardView = Pick<ViewDetail, 'id' | 'dataSourceId' | 'gallery'>
type CardScreen = Pick<
  ViewScreen,
  'tableName' | 'visibleColumns' | 'relation' | 'peopleNames' | 'rollupValues' | 'formulaPlan' | 'contentAccess' | 'viewAccess' | 'defaultTemplate' | 'galleryCovers'
>

const cardMaterial = (workspaceId: string, view: CardView, screen: CardScreen, manualOrder: boolean): CardMaterial => ({
  workspaceId,
  viewId: view.id,
  dataSourceId: view.dataSourceId,
  tableName: screen.tableName,
  columns: screen.visibleColumns,
  relationLabels: screen.relation.labels,
  peopleNames: screen.peopleNames,
  relationIcons: screen.relation.icons,
  access: screen.contentAccess,
  viewAccess: screen.viewAccess,
  defaultTemplate: screen.defaultTemplate,
  rollupValues: screen.rollupValues,
  formulaPlan: screen.formulaPlan,
  layout: view.gallery,
  covers: screen.galleryCovers,
  manualOrder,
})

/** 보드(하위 그룹이 있으면 `sub` 에 가로줄들) — 그룹 속성이 지워졌으면(`not_grouped`) null: 화면은 "그룹 기준을 고르라"를 그린다. */
export function boardJson(
  workspaceId: string,
  view: CardView,
  screen: CardScreen & Pick<ViewScreen, 'board' | 'groupBy' | 'groupProperty' | 'groups' | 'groupCalculation' | 'subProperty' | 'lanes' | 'columns' | 'rowColors'>,
): InlineBoardProps | null {
  if (screen.groupBy === null || screen.groupProperty === null || screen.board?.ok !== true) return null
  // 고른 카드의 "속성 바꾸기" 에는 묶는 속성이 늘 오른다(MR-2 — 다른 열 · 가로줄로 한 번에 옮기는 길) — 숨긴 것만 더한다
  const axes = [screen.groupProperty.id, screen.subProperty?.id]
  const hiddenAxes = screen.columns.filter((c) => !c.visible && axes.includes(c.propertyId))
  return {
    ...(hiddenAxes.length === 0 ? {} : { bulkColumns: [...screen.visibleColumns, ...hiddenAxes] }),
    ...cardMaterial(workspaceId, view, screen, screen.board.value.manualOrder),
    // 조건부 색(RC-2) — 규칙이 없으면 열쇠째 없다
    ...(screen.rowColors === undefined ? {} : { rowColors: screen.rowColors }),
    property: screen.groupProperty,
    groupBy: screen.groupBy,
    groups: screen.groups,
    calculation: screen.groupCalculation,
    sub: screen.subProperty === null ? null : { property: screen.subProperty, lanes: screen.lanes },
  }
}

export function galleryJson(
  workspaceId: string,
  view: CardView,
  tablePage: NonNullable<ViewScreen['tablePage']>,
  screen: CardScreen & Pick<ViewScreen, 'sorts'>,
): InlineGalleryProps {
  return {
    // 살아 있는 정렬이 없으면 손으로 둔 차례 — 카드 끌기를 연다(10n-61)
    ...cardMaterial(workspaceId, view, screen, screen.sorts.length === 0),
    rows: tablePage.value.rows.map(rowJson),
    hasMore: tablePage.value.hasMore,
    nextCursor: tablePage.value.nextCursor,
  }
}

/** 갤러리의 그룹(G-3a) — 그룹으로 그릴 것이 아니면(그룹이 없다 · 그룹 속성이 지워졌다) null: 평평한 갤러리로 그린다(설정은 남는다). */
export function groupedGalleryJson(
  workspaceId: string,
  view: CardView,
  screen: CardScreen & Pick<ViewScreen, 'isGroupedGallery' | 'board' | 'groupProperty' | 'groups' | 'groupCalculation'>,
): InlineGroupedGalleryProps | null {
  if (!screen.isGroupedGallery || screen.groupProperty === null || screen.board?.ok !== true) return null
  return {
    property: screen.groupProperty,
    groups: screen.groups,
    calculation: screen.groupCalculation,
    // 덩이 안의 차례는 보드 열의 자리다 — 살아 있는 정렬이 없을 때
    gallery: cardMaterial(workspaceId, view, screen, screen.board.value.manualOrder),
  }
}

// ── 날짜 · 그림 뷰(IB-5b) ── 캘린더 · 타임라인 · 차트 · 지도. 그릴 속성(날짜 · X축 · 장소)이 지워졌으면 null 이다 — 화면은 그 속성을 다시 고르라는 안내를
// 그린다(`group-tools.tsx`). 저절로 다른 속성을 고르지 않는다.

type CalendarProps = Parameters<typeof DatabaseCalendar>[0]
type TimelineProps = Parameters<typeof DatabaseTimeline>[0]
type ChartProps = Parameters<typeof DatabaseChart>[0]
type MapProps = Parameters<typeof DatabaseMap>[0]

/** 보이는 달(`month` · 주소의 `m`)과 주(`week` · 주소의 `w`)도 데이터다 — 본문에서는 페이지의 주소가 아니라 그 자리가 든다. */
export type InlineCalendarProps = Required<
  Pick<
    CalendarProps,
    | 'workspaceId'
    | 'dataSourceId'
    | 'viewId'
    | 'tableName'
    | 'month'
    | 'range'
    | 'week'
    | 'weekStart'
    | 'showWeekends'
    | 'datePropertyId'
    | 'titlePropertyId'
    | 'rows'
    | 'columns'
    | 'relationLabels'
    | 'relationIcons'
    | 'peopleNames'
    | 'rollupValues'
    | 'formulaPlan'
    | 'undated'
    | 'truncated'
    | 'access'
  >
> &
  Pick<CalendarProps, 'datePropertyName' | 'rowColors'>

export function calendarJson(
  workspaceId: string,
  view: Pick<ViewDetail, 'id' | 'dataSourceId' | 'calendar'>,
  screen: Pick<
    ViewScreen,
    | 'calendarPage'
    | 'calendarMonth'
    | 'calendarWeek'
    | 'tableName'
    | 'columns'
    | 'visibleColumns'
    | 'relation'
    | 'peopleNames'
    | 'rollupValues'
    | 'formulaPlan'
    | 'contentAccess'
    | 'rowColors'
  >,
): InlineCalendarProps | null {
  if (screen.calendarPage?.ok !== true) return null
  const { datePropertyId, rows, undated, truncated } = screen.calendarPage.value
  const datePropertyName = screen.columns.find((c) => c.propertyId === datePropertyId)?.name
  return {
    workspaceId,
    dataSourceId: view.dataSourceId,
    viewId: view.id,
    tableName: screen.tableName,
    month: screen.calendarMonth,
    range: view.calendar.view_range,
    week: screen.calendarWeek,
    weekStart: view.calendar.week_start,
    showWeekends: view.calendar.show_weekends,
    datePropertyId,
    ...(datePropertyName === undefined ? {} : { datePropertyName }),
    titlePropertyId: screen.columns.find((c) => c.type === 'title')?.propertyId ?? null,
    rows: rows.map(rowJson),
    columns: screen.visibleColumns,
    relationLabels: screen.relation.labels,
    relationIcons: screen.relation.icons,
    peopleNames: screen.peopleNames,
    rollupValues: screen.rollupValues,
    formulaPlan: screen.formulaPlan,
    undated,
    truncated,
    access: screen.contentAccess,
    ...(screen.rowColors === undefined ? {} : { rowColors: screen.rowColors }),
  }
}

/** 처음 창(`from` · `to`)의 것이다 — 그 뒤의 창은 부품이 스스로 묻는다(`GET …/views/{id}/timeline`). */
export type InlineTimelineProps = Required<
  Pick<
    TimelineProps,
    | 'workspaceId'
    | 'dataSourceId'
    | 'viewId'
    | 'today'
    | 'from'
    | 'to'
    | 'zoom'
    | 'showTable'
    | 'colorBy'
    | 'colorProperties'
    | 'datePropertyId'
    | 'dateProperties'
    | 'rows'
    | 'undated'
    | 'truncated'
    | 'dependencies'
    | 'dependencyShift'
    | 'canEditStructure'
    | 'canEditDependencies'
    | 'canEditContent'
    | 'columns'
    | 'relationLabels'
    | 'relationIcons'
    | 'peopleNames'
    | 'rollupValues'
    | 'formulaPlan'
    | 'access'
  >
> &
  Pick<TimelineProps, 'rowColors'>

export function timelineJson(
  workspaceId: string,
  view: Pick<ViewDetail, 'id' | 'dataSourceId' | 'timeline'>,
  screen: Pick<
    ViewScreen,
    | 'timelinePage'
    | 'timelineWindow'
    | 'viewerToday'
    | 'columns'
    | 'visibleColumns'
    | 'relation'
    | 'peopleNames'
    | 'rollupValues'
    | 'formulaPlan'
    | 'access'
    | 'viewAccess'
    | 'contentAccess'
    | 'rowColors'
  >,
): InlineTimelineProps | null {
  if (screen.timelinePage?.ok !== true || screen.timelineWindow === null) return null
  const { datePropertyId, rows, undated, truncated, dependencies, dependencyShift } = screen.timelinePage.value
  return {
    workspaceId,
    dataSourceId: view.dataSourceId,
    viewId: view.id,
    today: screen.viewerToday,
    from: screen.timelineWindow.from,
    to: screen.timelineWindow.to,
    zoom: view.timeline.zoom,
    showTable: view.timeline.show_table,
    colorBy: view.timeline.color_by,
    colorProperties: screen.columns
      .filter((c) => c.type === 'select' || c.type === 'status')
      .map((c) => ({ id: c.propertyId, name: c.name, options: c.options.map((o) => ({ id: o.id, color: o.color })) })),
    datePropertyId,
    dateProperties: screen.columns.filter((c) => c.type === 'date').map((c) => ({ id: c.propertyId, name: c.name })),
    rows: rows.map(rowJson),
    undated,
    truncated,
    dependencies,
    dependencyShift,
    // 줌 · 표 보이기 · 날짜 속성 · 막대 색은 뷰의 설정이라 이 뷰의 설정 권한(공유 뷰는 그릇의 구조 권한 · 내 나만 보는 뷰는 볼 수 있으면 — OV-2), 막대 끌기는 셀 쓰기라
    // 원본의 권한이다(N-2 — 캘린더의 카드와 같다). 날짜 이동 방식 · 주말 피하기는 데이터베이스의 설정(`PATCH …/databases/{id}`)이라 구조 권한이다(OV-2)
    canEditStructure: screen.viewAccess.canEditStructure,
    canEditDependencies: screen.access.canEditStructure,
    canEditContent: screen.contentAccess.canEditContent,
    // 막대의 속성(DP-1) — 첫 창의 이름 · 값. 다음 창의 것은 화면의 훅이 같은 길로 묻는다(캘린더 · 보드와 같다)
    columns: screen.visibleColumns,
    relationLabels: screen.relation.labels,
    relationIcons: screen.relation.icons,
    peopleNames: screen.peopleNames,
    rollupValues: screen.rollupValues,
    formulaPlan: screen.formulaPlan,
    access: screen.contentAccess,
    ...(screen.rowColors === undefined ? {} : { rowColors: screen.rowColors }),
  }
}

export type InlineChartProps = Pick<ChartProps, 'workspaceId' | 'dataSourceId' | 'kind' | 'dataLabels' | 'cumulative' | 'groupSort' | 'look' | 'summary'>

export function chartJson(
  workspaceId: string,
  view: Pick<ViewDetail, 'dataSourceId' | 'chart'>,
  screen: Pick<ViewScreen, 'chartSummary' | 'groupBy'>,
): InlineChartProps | null {
  if (screen.chartSummary === null) return null
  const { kind, data_labels, cumulative, color, x_axis_name, y_axis_name, legend, grid_lines } = view.chart
  return {
    workspaceId,
    dataSourceId: view.dataSourceId,
    kind,
    dataLabels: data_labels,
    cumulative,
    groupSort: screen.groupBy?.sort ?? null,
    look: { color, x_axis_name, y_axis_name, legend, grid_lines },
    summary: screen.chartSummary,
  }
}

/** `mapBy` 는 부품의 `key` 에 쓴다(장소 속성이 바뀌면 새로 그린다). `truncated` 면 "처음 몇 개까지" 안내가 선다. */
export type InlineMapProps = Pick<MapProps, 'workspaceId' | 'dataSourceId' | 'pins' | 'height' | 'tileUrl'> & { readonly mapBy: string; readonly truncated: boolean }

/** `tileUrl` 은 서버가 환경 변수에서 읽어 넘긴다(`mapTileUrl`) — 빌드에 박지 않는다. null 이면 타일 없이 핀만이다. */
export function mapJson(
  workspaceId: string,
  view: Pick<ViewDetail, 'dataSourceId' | 'map'>,
  screen: Pick<ViewScreen, 'mapPage'>,
  tileUrl: string | null,
): InlineMapProps | null {
  if (screen.mapPage?.ok !== true || screen.mapPage.value.mapBy === null) return null
  const { mapBy, pins, truncated } = screen.mapPage.value
  return { workspaceId, dataSourceId: view.dataSourceId, mapBy, pins, truncated, height: view.map.height, tileUrl }
}

/**
 * 도구줄의 props 중 데이터(IB-3). 연산자 목록(`catalog`)은 없다 — 뷰와 상관없이 같고 평평한 묶음 하나보다 크다. 데이터베이스 화면은 읽은 것을 곁에
 * 넘기고 본문은 따로 한 번만 받는다(`GET …/filter-operators`).
 */
export type ToolbarData = Pick<
  ToolbarProps,
  | 'workspaceId'
  | 'viewId'
  | 'dataSourceId'
  | 'columns'
  | 'tableView'
  | 'verticalLines'
  | 'filter'
  | 'sorts'
  | 'canEdit'
  | 'canEditStructure'
  | 'board'
  | 'search'
  | 'gallery'
  | 'calendar'
  | 'chart'
  | 'map'
  | 'personal'
  | 'peopleNames'
  | 'rowTitles'
  | 'openPagesIn'
  | 'subItemFilterScope'
  | 'subItemDisplay'
  | 'subItemCardView'
  | 'rollupColumns'
>

/** `search` 는 다듬은 검색어(`normalizeSearch`) — 이 준비가 실제로 쓴 것이다. 뷰 종류에 없는 패널의 값은 열쇠째 싣지 않는다. */
export function toolbarJson(
  workspaceId: string,
  view: Pick<
    ViewDetail,
    | 'id'
    | 'dataSourceId'
    | 'type'
    | 'ownFilter'
    | 'openPagesIn'
    | 'subItemFilterScope'
    | 'subItemDisplay'
    | 'personal'
    | 'gallery'
    | 'calendar'
    | 'rowColors'
    | 'showVerticalLines'
  >,
  screen: Pick<
    ViewScreen,
    | 'columns'
    | 'sorts'
    | 'access'
    | 'viewAccess'
    | 'boardSettings'
    | 'chartSettings'
    | 'mapSettings'
    | 'filterPeopleNames'
    | 'filterRowTitles'
    | 'isGroupedRows'
    | 'isGallery'
    | 'isBoard'
    | 'isCalendar'
    | 'rollupValues'
  >,
  search: string | null,
): ToolbarData {
  const rollupColumns = screen.rollupValues?.columns ?? {}
  return {
    workspaceId,
    viewId: view.id,
    dataSourceId: view.dataSourceId,
    // 숨긴 컬럼도 — 숨긴 것으로도 거르고 정렬한다
    columns: [...screen.columns],
    // 표 모양에만 서는 설정(WR-1 — 모든 열 줄바꿈 · VL-1 — 세로 구분선)
    ...(view.type === 'table' ? { tableView: true, verticalLines: view.showVerticalLines !== false } : {}),
    // 이 사람이 실제로 보는 필터 · 정렬(2h-1 — 개인 것이 공유 것을 대체한다). 위젯의 전체 필터(DG-1)는 칩 · 패널에 섞지 않는다
    filter: view.ownFilter,
    sorts: screen.sorts,
    // 이 뷰의 설정(필터 · 정렬 · 그룹 · 속성 보이기 · 카드 · 달력 · 차트 · 지도 · 열기)을 고치는 권한 — 공유 뷰는 그릇의 구조 권한(잠그면 닫힌다), 내 나만 보는 뷰는 볼
    // 수 있으면 열린다(OV-2 · `linked-access.ts`)
    canEdit: screen.viewAccess.canEditStructure,
    // 모두에게 닿는 표의 구조(하위 항목 켜기 · 종속 관계 · 지운 속성 되살리기) — 지금 그대로 구조 권한이다
    canEditStructure: screen.access.canEditStructure,
    search,
    personal: view.personal,
    peopleNames: screen.filterPeopleNames,
    rowTitles: screen.filterRowTitles,
    // 행을 여는 방식(8n-2) — 행을 그리는 뷰에만(폼은 도구막대가 없다)
    openPagesIn: view.openPagesIn,
    // 조건부 색(RC-1 · RC-2) — 칠하는 뷰에만. 칸 하나를 고르는 것은 표에서만
    ...(paintsRowColors(view.type) ? { rowColors: { rules: view.rowColors, table: view.type === 'table' } } : {}),
    // 하위 항목의 표시 범위 · 방식(P-2 · P-3) — 하위 항목을 펴는 표 · 목록에만(그룹이 걸린 표는 부모만 평평하게라 없다). 카드 뷰(K-1)는 표시 방식만
    // (카드 속성 · 평평한 목록 — 범위 고르개는 없다)
    ...(nestsSubItems(view.type) && !screen.isGroupedRows
      ? { subItemFilterScope: view.subItemFilterScope, subItemDisplay: view.subItemDisplay }
      : isCardView(view.type)
        ? { subItemDisplay: view.subItemDisplay, subItemCardView: true }
        : {}),
    ...(screen.boardSettings !== undefined ? { board: screen.boardSettings } : {}),
    ...(screen.isGallery || screen.isBoard ? { gallery: view.gallery } : {}),
    ...(screen.isCalendar ? { calendar: view.calendar } : {}),
    ...(screen.chartSettings !== undefined ? { chart: screen.chartSettings } : {}),
    ...(screen.mapSettings !== undefined ? { map: screen.mapSettings } : {}),
    // 롤업의 상태(DF-2) — "속성" 패널이 숫자 · 날짜 형식을 세울지 정한다. 롤업이 없으면 열쇠째 없다
    ...(Object.keys(rollupColumns).length > 0 ? { rollupColumns } : {}),
  }
}
