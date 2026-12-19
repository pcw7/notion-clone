/**
 * 본문 안의 표에 줄 데이터 — `<DatabaseTable>` 의 props 중 **데이터인 것** (IB-1a · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * `readViewScreen`(뷰 하나를 그릴 준비)의 결과에서 표가 받는 props 를 같은 이름 · 같은 모양으로 고른다. 주소(`peekBase`) · 검색어(`search`) ·
 * 읽은 시각(`renderedAt`) · 콜백은 데이터가 아니라 화면이 채운다(IB-1b). 화면이 표에 넘기며 하던 손질(보이는 컬럼의 목록 모양 ·
 * 행의 JSON · 고정 경계)도 **여기 한 곳**이다 — 데이터베이스 화면과 `GET …/databases/{id}/screen` 이 같은 함수를 부른다(따로 손질하면 어긋난다).
 *
 * 돌려주는 값은 `JSON.stringify` → `JSON.parse` 로 같아야 한다(Map · Set · Date · undefined 열쇠 · bigint 가 없다) — `inline-screen.test.ts`.
 * props 의 타입은 표의 것을 `Pick` 으로 물고 있어 표의 props 가 바뀌면 타입검사가 먼저 떨어진다.
 */

import type { DatabaseTable } from '@/app/w/[workspaceId]/db/[databaseId]/database-table'
import { frozenEdge } from './frozen-columns.ts'
import { rowJson } from './http.ts'
import { listColumns } from './list-layout.ts'
import type { ViewDetail } from './view.ts'
import type { ViewScreen } from './view-screen.ts'

type TableProps = Parameters<typeof DatabaseTable>[0]

/** 표의 props 중 데이터 — 주소 · 검색어 · 시각 · 콜백(`peekBase` · `search` · `renderedAt` · `on*`)은 뺀다. */
export type InlineTableProps = Pick<
  TableProps,
  | 'workspaceId'
  | 'viewId'
  | 'dataSourceId'
  | 'tableName'
  | 'variant'
  | 'columns'
  | 'rows'
  | 'hasMore'
  | 'nextCursor'
  | 'relationLabels'
  | 'peopleNames'
  | 'relationIcons'
  | 'rollupValues'
  | 'formulaPlan'
  | 'access'
  | 'viewAccess'
  | 'sorts'
  | 'defaultTemplate'
  | 'subItems'
  | 'calculations'
  | 'frozenEdge'
>

/**
 * `tablePage` 는 행을 읽은 화면(표 · 목록 · 갤러리)만 갖는다 — 부르는 쪽이 `null` 을 먼저 거른다(표 하나가 설 자리인지는 그쪽이 안다).
 */
export function inlineScreenJson(
  workspaceId: string,
  view: Pick<ViewDetail, 'id' | 'dataSourceId' | 'columns' | 'frozenUptoPropertyId'>,
  tablePage: NonNullable<ViewScreen['tablePage']>,
  screen: Pick<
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
    | 'subItems'
    | 'calculations'
  >,
): InlineTableProps {
  return {
    workspaceId,
    viewId: view.id,
    dataSourceId: view.dataSourceId,
    tableName: screen.tableName,
    variant: screen.variant,
    columns: listColumns(screen.variant, screen.visibleColumns),
    rows: tablePage.value.rows.map(rowJson),
    hasMore: tablePage.value.hasMore,
    nextCursor: tablePage.value.nextCursor,
    relationLabels: screen.relation.labels,
    peopleNames: screen.peopleNames,
    relationIcons: screen.relation.icons,
    rollupValues: screen.rollupValues,
    formulaPlan: screen.formulaPlan,
    access: screen.contentAccess,
    viewAccess: screen.viewAccess,
    sorts: screen.sorts,
    defaultTemplate: screen.defaultTemplate,
    subItems: screen.subItems,
    calculations: screen.calculations,
    frozenEdge: frozenEdge(view.columns, view.frozenUptoPropertyId),
  }
}
