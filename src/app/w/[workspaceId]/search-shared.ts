/**
 * 검색 오버레이의 가벼운 공유 자리 (BD-7) — 여는 신호 · 몸 받기 · 껍데기와 몸이 함께 쓰는 타입.
 *
 * 사이드바(여는 단추)와 껍데기(`search-overlay.tsx`)가 여기서 가져간다. 여기에 몸(`search-overlay-body.tsx`)이나 그 말 · 규칙을 **정적으로**
 * 들이지 않는다(타입만) — 들이면 모든 `/w` 화면의 처음 받는 JS 에 다시 실린다.
 */

import type { PageIcon } from '@/lib/block/page-icon'
import type { SearchFilters } from '@/lib/search/search-filters'
import type { SearchSort } from '@/lib/search/sort'
import type { PeopleNames } from './db/[databaseId]/cell-view'
import type { SearchOverlayBody } from './search-overlay-body'

/** 사이드바 버튼처럼 오버레이 밖에서 여는 경로. */
export const SEARCH_OPEN_EVENT = 'nc:open-search'

/**
 * 오버레이를 연다.
 *
 * 모듈 스토어를 두지 않고 DOM 이벤트로 알린다 — 여는 쪽(사이드바)과 그리는 쪽
 * (레이아웃)이 서로를 모르는 것이 이 한 기능에는 충분하고, 상태를 둘로 두지 않는다.
 */
export function openSearchOverlay(): void {
  window.dispatchEvent(new CustomEvent(SEARCH_OPEN_EVENT))
}

export type SearchHitRow = {
  pageId: string
  /** 페이지 · 데이터베이스(10p-2) — 데이터베이스는 자기 주소로 연다. 최근 방문은 페이지뿐이다. */
  kind: 'page' | 'database'
  title: string
  /** 페이지 아이콘(8c-2) — 없으면 null(기본 글리프). */
  icon: PageIcon | null
  snippet: string
  breadcrumb: { id: string; title: string }[]
  lastEditedAt: string
  titleHit: boolean
  /** 검증 배지(VF-4) — 최근 방문 줄에는 없다. */
  verification?: 'verified' | 'expired' | null
}

export type RecentRow = { id: string; title: string; icon: PageIcon | null }

/** 팀스페이스 필터의 후보(10a-3b) — 내가 멤버인 보관되지 않은 팀스페이스. */
export type SearchTeamspace = { id: string; name: string }

/** 창을 닫았다 열어도 기억하는 것(같은 문서 동안) — 정렬(8l-2) · 필터(10a-2) · 고른 사람의 이름(10a-3b). 껍데기의 ref 에 두고 몸이 읽고 쓴다. */
export type SearchMemory = { sort: SearchSort; chosen: SearchFilters; names: PeopleNames }

// ── 몸 받기 ────────────────────────────────────────────────────────────
// `next/dynamic`(= `React.lazy`)을 쓰지 않는다 — 한 번 실패한 것을 영영 붙들고, 실패가 오류 경계(화면 전체)로 넘어간다. 여기서는 실패하면
// 약속을 버려 다음에 다시 받는다. 받아 둔 뒤에는 창이 열리는 그 그림에서 몸이 함께 선다(열고 곧바로 치는 Enter · 화살표).
let pending: Promise<void> | null = null

/** 받아 둔 몸 — 아직이면 null. 살아 있는 내보내기라 껍데기는 그리는 순간의 것을 본다. */
export let loadedSearchBody: typeof SearchOverlayBody | null = null

export function loadSearchBody(): Promise<void> {
  pending ??= import('./search-overlay-body').then(
    (m) => {
      loadedSearchBody = m.SearchOverlayBody
    },
    (error: unknown) => {
      pending = null
      throw error
    },
  )
  return pending
}

/** 미리 받기 — 실패는 조용히 넘긴다(열 때 다시 받는다). */
export function prefetchSearchBody(): void {
  void loadSearchBody().catch(() => undefined)
}
