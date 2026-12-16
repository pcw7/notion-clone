/**
 * 트리 실시간의 창 이벤트 이름 · 판정 (ST-4 · F-07-16)
 *
 * 연결 모듈(`tree-live-connect.ts` — 지연 로드)이 트리 신호를 받으면 **화면 전체를 다시 읽지 않고**(`router.refresh()` 가 아니다 — 표 편집이
 * 깨진다 · 정본 [보강 ST-4]) 두 가지를 알린다.
 *
 *   `nc:tree-changed`  트리가 바뀌었다(상세 없음) — 편집기가 자기 이름 맵만 다시 받는다
 *   `nc:sidebar-live`  사이드바가 새로 받은 데이터(`detail` = `SidebarLive`) — 사이드바가 그것으로 바꾼다
 *
 * 사이드바는 모든 `/w/` 화면의 처음 받는 JS 라 이 파일은 상수와 한 줄짜리 판정만 둔다.
 */

import type { SidebarLive } from '@/lib/nav/sidebar-data'

export const TREE_CHANGED_EVENT = 'nc:tree-changed'
export const SIDEBAR_LIVE_EVENT = 'nc:sidebar-live'
/** 열린 페이지의 경로가 새로 왔다(ST-5 · `detail` = `{ pageId, trail }`) — 머리 경로 부품이 알리고 편집기의 breadcrumb 블록이 받는다. */
export const PAGE_TRAIL_EVENT = 'nc:page-trail'

/**
 * 서버 렌더가 준 값(props)과 실시간으로 받은 값 중 **더 새로 읽은 것**을 고른다 — 둘 다 읽기 전의 서버 시각(`at` · `renderedAt`)을 갖는다.
 * 실시간이 렌더보다 새로울 때만 실시간이 이긴다(이동 · 다른 다시 읽기가 새 props 를 주면 그쪽이 이긴다). 같으면 props.
 */
export function newerSidebar<T extends { readonly at: number }>(live: T | null, renderedAt: number): T | null {
  return live !== null && live.at > renderedAt ? live : null
}

export type { SidebarLive }
