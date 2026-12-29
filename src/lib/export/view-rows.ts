/**
 * 한 뷰의 "행 + 열" — 뷰 CSV(VE-1)와 ZIP 의 뷰 선택(VE-2)이 같이 쓰는 한 길 (F-04-26 · 정본 §3.6 [보강 VE-0])
 *
 * 행은 화면이 읽는 길(`queryRows` + keyset 커서)로 읽는다 — 04 F-04-26 *"별도 조회 경로를 만들면 필터·권한 로직이 두 벌이 된다"*.
 * 규칙(개인 필터 · 정렬 · 수동 순서 · 하위 항목 · 상한)은 `view-csv.ts` 머리말 · 정본 [보강 VE-0] ③ 이다. 열은 `viewCsvColumns`.
 *
 * 뷰를 여는 것(`getView`) · 정책(`allow_export`) · 뷰 종류 판정은 **부르는 쪽 몫**이다 — 이 파일은 `download.ts` 를 import 하지 않는다
 * (`download.ts` 가 이 파일을 쓴다 — 돌고 도는 import 를 만들지 않는다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { MAX_QUERY_LIMIT } from '../database/limits.ts'
import { queryRows, type QueriedRow, type QueryRowsInput } from '../database/query.ts'
import type { ViewDetail } from '../database/view-read.ts'
import { cardParentsOnlyPair, nestsSubItems, showsParentsOnly, subItemPairOf } from '../database/view-columns.ts'
import type { CsvColumn } from './csv.ts'
import { viewCsvColumns } from './view-csv-columns.ts'

/** 동기 응답 한 번으로 만드는 행 수의 상한. 넘으면 `too_large` — 잘린 파일을 보내지 않는다. */
export const MAX_VIEW_EXPORT_ROWS = 10_000

export type ViewRowsOptions = {
  /** 행 수 상한 — 시험이 작게 줄이는 데 쓴다. 없으면 `MAX_VIEW_EXPORT_ROWS`. */
  readonly maxRows?: number
  /** 보는 사람의 오늘(`YYYY-MM-DD`) — 상대 날짜 필터가 이것으로 범위를 편다. */
  readonly today?: string | null
}

export type ViewRowsResult =
  | { readonly ok: true; readonly value: { readonly rows: QueriedRow[]; readonly columns: CsvColumn[] } }
  | { readonly ok: false; readonly reason: 'not_found' | 'forbidden' | 'too_large' }

/**
 * 이 뷰가 이 사람에게 보여 주는 행의 질의 옵션(쪽 크기 · 커서 제외) — 전부 읽는 길(`readViewRows`)과 한 쪽만 읽는 길(`readViewRowsPage`)이 같이 쓴다.
 * 하위 항목: 화면이 들이는 행과 같게(행 라우트와 같은 판정) — 펴는 표 · 목록은 평평한 포함 규칙, 부모만 그리는 카드 뷰는 최상위만.
 */
export function viewQueryOptions(view: ViewDetail, today?: string | null): QueryRowsInput {
  const nest = nestsSubItems(view.type) ? subItemPairOf(view.columns) : null
  const parentsOnly = showsParentsOnly(view.type) ? cardParentsOnlyPair(view.columns, view.subItemDisplay) : null
  return {
    filter: view.effectiveFilter,
    sorts: view.effectiveSorts,
    manualOrderViewId: view.id,
    ...(nest === null ? {} : { flatScope: { parentPropertyId: nest.parentPropertyId, scope: view.subItemFilterScope } }),
    ...(parentsOnly === null ? {} : { tree: { parentPropertyId: parentsOnly.parentPropertyId, under: null } }),
    ...(today === undefined ? {} : { today }),
  }
}

export type ViewRowsPageResult =
  | {
      readonly ok: true
      readonly value: { readonly rows: QueriedRow[]; readonly columns: CsvColumn[]; readonly nextCursor: string | null; readonly hasMore: boolean }
    }
  | { readonly ok: false; readonly reason: 'not_found' | 'forbidden' }

/** 이 뷰의 행을 keyset 커서로 **한 쪽만** — 쪽마다 처음부터 읽지 않는다 · 행 수 상한이 없다(쪽 크기만). 한 쪽 안의 겹침은 뺀다. */
export async function readViewRowsPage(
  ctx: SessionContext,
  view: ViewDetail,
  options: { readonly cursor?: string | null; readonly limit?: number; readonly today?: string | null } = {},
): Promise<ViewRowsPageResult> {
  const page = await queryRows(ctx, view.dataSourceId, {
    ...viewQueryOptions(view, options.today),
    limit: options.limit ?? MAX_QUERY_LIMIT,
    cursor: options.cursor ?? null,
  })
  if (!page.ok) return { ok: false, reason: page.reason === 'forbidden' ? 'forbidden' : 'not_found' }
  const seen = new Set<string>()
  const rows = page.value.rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
  return { ok: true, value: { rows, columns: viewCsvColumns(view.columns), nextCursor: page.value.nextCursor, hasMore: page.value.hasMore } }
}

/** 이 사람이 이 뷰에서 지금 보는 행 전부(평평하게 · 한 번씩)와 파일의 열. */
export async function readViewRows(ctx: SessionContext, view: ViewDetail, options: ViewRowsOptions = {}): Promise<ViewRowsResult> {
  const maxRows = options.maxRows ?? MAX_VIEW_EXPORT_ROWS

  const base = viewQueryOptions(view, options.today)
  const rows: QueriedRow[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (;;) {
    const page = await queryRows(ctx, view.dataSourceId, { ...base, limit: MAX_QUERY_LIMIT, cursor })
    if (!page.ok) return { ok: false, reason: page.reason === 'forbidden' ? 'forbidden' : 'not_found' }
    for (const row of page.value.rows) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
    if (rows.length > maxRows) return { ok: false, reason: 'too_large' }
    if (!page.value.hasMore || page.value.nextCursor === null) break
    cursor = page.value.nextCursor
  }

  return { ok: true, value: { rows, columns: viewCsvColumns(view.columns) } }
}
