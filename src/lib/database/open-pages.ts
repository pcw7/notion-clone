/**
 * 페이지 열기 모드 — 뷰의 열기 방식 · 행 링크 (게시 · 공유 8n-1 · F-02-20 · F-04-21 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 페이지 열기 모드
 *
 * 피크는 데이터베이스 화면의 쿼리(`?peek={행}`)다 — 가로채기 경로를 쓰지 않는다(정본 ①). 행 링크는 뷰의 열기 방식을 따른다: `full_page`
 * 면 행 화면으로, 그 밖이면 지금 화면의 주소(뷰 · 검색 · 달)에 `peek` 을 더한다. 서버(데이터베이스 화면)와 브라우저(표 · 보드 · 갤러리 ·
 * 캘린더)가 함께 쓴다 — DB · 서버 모듈을 가져오지 않는다.
 *
 * 본문 안의 표(IB-4)는 그 페이지의 주소에 같은 `peek` 을 싣는다 — `pagePeekBase` 가 만들고 페이지 화면이 `readPagePeek` 로 읽는다.
 */

import { isUuid } from '../ids.ts'

/** 뷰의 열기 방식 — 정본 `view.open_pages_in` 의 CHECK 과 같다. 기본은 사이드 피크. */
export const OPEN_PAGES_IN = ['side_peek', 'center_peek', 'full_page'] as const
export type OpenPagesIn = (typeof OPEN_PAGES_IN)[number]
export const DEFAULT_OPEN_PAGES_IN: OpenPagesIn = 'side_peek'

/** 고르개의 이름(8n-2) — 무엇이 열리는지까지. */
const OPEN_PAGES_IN_LABEL: Readonly<Record<OpenPagesIn, string>> = {
  side_peek: '사이드 피크 — 오른쪽 패널(뒤의 표를 그대로 보며)',
  center_peek: '가운데 피크 — 가운데 상자',
  full_page: '전체 페이지 — 행 화면으로 옮겨 간다',
}

export function openPagesInLabel(mode: OpenPagesIn): string {
  return OPEN_PAGES_IN_LABEL[mode]
}

export function isOpenPagesIn(value: unknown): value is OpenPagesIn {
  return typeof value === 'string' && (OPEN_PAGES_IN as readonly string[]).includes(value)
}

/**
 * 데이터베이스 화면의 주소 — 지금 보는 뷰 · 검색 · 달을 지닌 채(`peek` 은 빼고). 피크를 닫는 주소이자 피크를 여는 주소의 바탕.
 * `view` 는 전체로 연 대시보드 위젯(DB-2 · 정본 [보강 DB-1] ④ — 탭 뷰의 `v` 와 따로다).
 */
export function databaseHref(
  workspaceId: string,
  databaseId: string,
  params: { readonly v?: string | null; readonly view?: string | null; readonly q?: string | null; readonly m?: string | null },
): string {
  const query = new URLSearchParams()
  for (const key of ['v', 'view', 'q', 'm'] as const) {
    const value = params[key]
    if (typeof value === 'string' && value !== '') query.set(key, value)
  }
  const text = query.toString()
  return `/w/${workspaceId}/db/${databaseId}${text === '' ? '' : `?${text}`}`
}

/**
 * 이 데이터베이스 화면의 뷰를 고르는 주소인가 — 그 뷰 id, `?v=` 없이면 null(첫 뷰), 다른 주소면 undefined(IB-2a · 본문 안의 표는 이런 주소로의 이동을
 * 자기 뷰 바꾸기로 받는다). 다른 값(`view` · `q` · `peek` …)이 함께면 이 화면의 다른 자리라 뷰 고르기가 아니다.
 */
export function pickedViewOf(href: string, workspaceId: string, databaseId: string): string | null | undefined {
  const [path, search = ''] = href.split('?')
  if (path !== databaseHref(workspaceId, databaseId, {})) return undefined
  const query = [...new URLSearchParams(search)]
  if (query.length === 0) return null
  return query.length === 1 && query[0]![0] === 'v' && query[0]![1] !== '' ? query[0]![1] : undefined
}

/**
 * 행을 여는 주소 — `peekBase` 가 null 이면(전체 페이지) 행 화면, 아니면 그 주소에 `peek` 을 더한다(이미 있으면 바꾼다 — 피크를 쌓지 않는다).
 */
export function rowOpenHref(workspaceId: string, rowId: string, peekBase: string | null): string {
  if (peekBase === null) return `/w/${workspaceId}/${rowId}`
  const [path, search = ''] = peekBase.split('?')
  const query = new URLSearchParams(search)
  query.set('peek', rowId)
  return `${path}?${query.toString()}`
}

/** 페이지 화면에 뜬 행 피크 — 주소의 `pm` 은 가운데 보기만 싣는다(옆 보기가 기본). */
export type PagePeek = { readonly rowId: string; readonly mode: 'side' | 'center' }

/**
 * 본문 안의 표에서 행을 여는 바탕(IB-4 · F-04-14) — 그 표가 든 페이지의 주소. 페이지는 표의 뷰를 주소에 지니지 않으므로(표마다 뷰가 다르고 · 본문에
 * 남기지 않는다) 여는 방식을 함께 싣는다. `full_page` 면 null — 행 화면으로.
 */
export function pagePeekBase(workspaceId: string, pageId: string, mode: OpenPagesIn): string | null {
  if (mode === 'full_page') return null
  return `/w/${workspaceId}/${pageId}${mode === 'center_peek' ? '?pm=center' : ''}`
}

/** 페이지 주소의 쿼리 → 피크(IB-4) — id 가 아니거나 그 페이지 자신이면 null(무시한다) · 모르는 방식은 옆 보기. */
export function readPagePeek(query: { readonly peek?: string | string[]; readonly pm?: string | string[] }, pageId: string): PagePeek | null {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
  const rowId = first(query.peek)?.toLowerCase()
  if (rowId === undefined || !isUuid(rowId) || rowId === pageId.toLowerCase()) return null
  return { rowId, mode: first(query.pm) === 'center' ? 'center' : 'side' }
}

/**
 * 피크의 이전 · 다음 행(8n-3a · 정본 ⑦) — 이 화면이 그린 행의 순서에서 이웃. 끝에서 돌아 감지 않는다 · 그 순서에 없으면 둘 다 없다(화면이
 * 보여 준 적 없는 순서를 지어내지 않는다).
 */
export function peekNeighbors(order: readonly string[], current: string): { readonly prev: string | null; readonly next: string | null } {
  const at = order.indexOf(current)
  if (at === -1) return { prev: null, next: null }
  return { prev: at > 0 ? order[at - 1]! : null, next: at < order.length - 1 ? order[at + 1]! : null }
}
