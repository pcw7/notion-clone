/**
 * 워크스페이스 분석 · 콘텐츠 탭의 순수 부분 — 조건 · 주소 · 쪽 잇기 · 글 (61번 트랙 조회 분석 VA-4 · F-17-02 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4]
 *
 * 거르기 · 정렬 · 쪽 나누기는 전부 서버가 한다(`analytics/workspace-content.ts` — 권한이 필터보다 먼저다). 여기는 화면이 고른 조건을 주소로
 * 옮기고, "더 보기" 로 받은 쪽을 잇고, 글로 옮길 뿐이다. 화면(클라이언트)이 받으므로 서버 모듈의 값을 가져오지 않는다(타입만 — 쪽 크기 ·
 * 정렬 이름이 서버와 같다는 것은 시험이 묶는다).
 */

import type { ContentPage, ContentSortKey } from '@/lib/analytics/workspace-content'
import type { TableSort } from './analytics-messages'

/** 표 머리의 차례 · 이름 — 수 · 날짜 칸만 정렬된다. */
export const CONTENT_SORT_KEYS_SHOWN: readonly ContentSortKey[] = ['views', 'viewers', 'lastEdited', 'created']
export const CONTENT_SORT_LABEL: Readonly<Record<ContentSortKey, string>> = {
  views: '조회',
  viewers: '고유 조회자',
  lastEdited: '마지막 편집',
  created: '만든 때',
}
/** 처음 정렬 — 서버의 기본(조회가 많은 차례)과 같다. 조회 오름차순이면 쓰이지 않는 페이지가 맨 앞이다. */
export const DEFAULT_CONTENT_SORT: TableSort<ContentSortKey> = { key: 'views', dir: 'desc' }
/** "더 보기" 한 번 — 서버의 `CONTENT_PAGE_SIZE` 와 같다. */
export const CONTENT_PAGE = 50
/** 만든 사람의 "나" — 서버의 `CONTENT_ME` 와 같다(보는 사람으로 읽는다). */
export const CONTENT_ME = 'me'

/** 화면이 고른 조건 — 날짜 칸은 입력의 값 그대로(빈 글 = 없음 · YYYY-MM-DD). */
export type ContentConditions = {
  readonly days: number
  readonly timeZone: string
  readonly query: string
  readonly createdFrom: string
  readonly createdTo: string
  readonly createdBy: string | null
  readonly teamspace: string | null
  readonly sort: TableSort<ContentSortKey>
}

/** 만든 때의 양끝이 거꾸로면 바꿔 놓는다(서버는 거꾸로 된 범위를 400 으로 거절한다 — 화면이 먼저 바로잡는다). */
export function orderedCreatedRange(from: string, to: string): { readonly createdFrom: string; readonly createdTo: string } {
  return from !== '' && to !== '' && from > to ? { createdFrom: to, createdTo: from } : { createdFrom: from, createdTo: to }
}

/** 읽기 · CSV 의 주소 — 비어 있는 조건은 싣지 않는다. 읽기는 쪽(`offset` · `limit`)을 붙이고, CSV 는 붙이지 않는다(걸러진 줄 전부). */
export function contentUrl(workspaceId: string, c: ContentConditions, page: { readonly offset: number; readonly limit: number } | 'csv'): string {
  const params = new URLSearchParams({ days: String(c.days), tz: c.timeZone })
  const query = c.query.replace(/\s+/g, ' ').trim()
  if (query !== '') params.set('q', query)
  const range = orderedCreatedRange(c.createdFrom, c.createdTo)
  if (range.createdFrom !== '') params.set('from', range.createdFrom)
  if (range.createdTo !== '') params.set('to', range.createdTo)
  if (c.createdBy !== null) params.set('by', c.createdBy)
  if (c.teamspace !== null) params.set('ts', c.teamspace)
  params.set('sort', c.sort.key)
  params.set('dir', c.sort.dir)
  if (page !== 'csv') {
    params.set('offset', String(page.offset))
    params.set('limit', String(page.limit))
  }
  return `/api/workspaces/${workspaceId}/analytics/content${page === 'csv' ? '/csv' : ''}?${params.toString()}`
}

/** 고른 필터의 수(검색어 · 만든 때 · 만든 사람 · 팀스페이스) — "필터 풀기" 를 세울지 · 빈 목록의 말. */
export function activeContentFilters(c: Pick<ContentConditions, 'query' | 'createdFrom' | 'createdTo' | 'createdBy' | 'teamspace'>): number {
  return (
    (c.query.trim() !== '' ? 1 : 0) +
    (c.createdFrom !== '' || c.createdTo !== '' ? 1 : 0) +
    (c.createdBy !== null ? 1 : 0) +
    (c.teamspace !== null ? 1 : 0)
  )
}

/** "더 보기" 로 받은 쪽을 잇는다 — 그 사이 목록이 바뀌어 앞 쪽의 줄이 다시 와도 한 번만. */
export function appendContentPages(shown: readonly ContentPage[], next: readonly ContentPage[]): ContentPage[] {
  const seen = new Set(shown.map((p) => p.pageId))
  return [...shown, ...next.filter((p) => !seen.has(p.pageId))]
}

/** 빈 목록의 말 — 필터가 있으면 그 탓, 없으면 볼 수 있는 페이지가 없다. */
export function emptyContentLabel(filters: number): string {
  return filters > 0 ? '조건에 맞는 페이지가 없습니다.' : '이 기간에 볼 수 있는 페이지가 없습니다.'
}

/** 페이지 수의 머리 — 받은 줄이 전체보다 적으면 "N개 중 M개". */
export function contentCountLabel(total: number, shown: number): string {
  return shown < total ? `페이지 ${total}개 중 ${shown}개` : `페이지 ${total}개`
}

/** 줄의 제목 — 없으면 "제목 없음"(사이드바 · 검색과 같은 말). */
export function contentTitle(title: string): string {
  return title.trim() === '' ? '제목 없음' : title
}
