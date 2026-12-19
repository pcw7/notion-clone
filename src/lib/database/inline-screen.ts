/**
 * 본문 안의 표에 줄 데이터 — 화면 부품의 props 중 **데이터인 것** (IB-1a · IB-2b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * `readViewScreen`(뷰 하나를 그릴 준비)의 결과에서 표(`<DatabaseTable>`)와 그룹 덩이(`<GroupedRows>`)가 받는 props 를 같은 이름 · 같은 모양으로 고른다.
 * 주소(`peekBase`) · 검색어(`search`) · 읽은 시각(`renderedAt`) · 콜백은 데이터가 아니라 화면이 채운다(IB-1b). 화면이 넘기며 하던 손질(보이는 컬럼의
 * 목록 모양 · 행의 JSON · 고정 경계 · 그룹으로 그릴 수 있나)도 **여기 한 곳**이다 — 데이터베이스 화면과 `GET …/databases/{id}/screen` 이 같은 함수를
 * 부른다(따로 손질하면 어긋난다).
 *
 * 돌려주는 값은 `JSON.stringify` → `JSON.parse` 로 같아야 한다(Map · Set · Date · undefined 열쇠 · bigint 가 없다) — `inline-screen.test.ts`.
 * props 의 타입은 부품의 것을 `Pick` 으로 물고 있어 부품의 props 가 바뀌면 타입검사가 먼저 떨어진다.
 */

import type { DatabaseTable } from '@/app/w/[workspaceId]/db/[databaseId]/database-table'
import type { GroupedRows } from '@/app/w/[workspaceId]/db/[databaseId]/grouped-rows'
import { frozenEdge } from './frozen-columns.ts'
import { rowJson } from './http.ts'
import { listColumns } from './list-layout.ts'
import type { ViewDetail } from './view.ts'
import type { ViewScreen } from './view-screen.ts'

type TableProps = Parameters<typeof DatabaseTable>[0]
type GroupedProps = Parameters<typeof GroupedRows>[0]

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

type MaterialView = Pick<ViewDetail, 'id' | 'dataSourceId' | 'columns' | 'frozenUptoPropertyId'>
type MaterialScreen = Pick<
  ViewScreen,
  | 'tableName'
  | 'variant'
  | 'visibleColumns'
  | 'relation'
  | 'peopleNames'
  | 'rollupValues'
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
    formulaPlan: screen.formulaPlan,
    access: screen.contentAccess,
    viewAccess: screen.viewAccess,
    sorts: screen.sorts,
    defaultTemplate: screen.defaultTemplate,
    frozenEdge: frozenEdge(view.columns, view.frozenUptoPropertyId),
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
