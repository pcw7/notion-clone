/**
 * 워크스페이스 분석 — 검색 탭의 CSV (61번 트랙 조회 분석 VA-5 · F-17-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ③
 *
 * 줄은 읽기가 준 차례 그대로(많이 찾은 차례 — 화면과 같다) · **기준을 넘은 말만**(읽기의 HAVING 이 이미 걸렀다 — 여기서 넓히지 않는다).
 * 모든 칸에 수식 막기(`textTableToCsv` — 검색어는 남이 친 글자다 · `=` `+` `-` `@` 로 시작하면 `'` 를 붙인다). 클릭률은 화면과 같은 정수 %.
 */

import { textTableToCsv } from '../export/csv.ts'
import type { SearchQueryRow } from './search-log.ts'
import { clickRatePercent } from './search-shared.ts'

export const SEARCH_CSV_HEADER = ['검색어', '검색', '검색한 사람', '결과를 연 검색', '클릭률(%)'] as const

export function searchCsv(queries: readonly SearchQueryRow[]): string {
  return textTableToCsv(
    SEARCH_CSV_HEADER,
    queries.map((q) => [q.query, String(q.searches), String(q.searchers), String(q.opened), String(clickRatePercent(q.opened, q.searches))]),
  )
}

/** 내려받는 파일 이름 — 기간을 붙인다(`search-analytics-90d.csv`). */
export function searchCsvFilename(days: number): string {
  return `search-analytics-${days}d.csv`
}
