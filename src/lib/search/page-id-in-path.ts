/**
 * 지금 주소가 페이지 화면인가 (순수)
 *
 * `search-filters.ts` 에서 떼었다(BD-7) — 검색 창의 껍데기(모든 `/w` 화면의 처음 받는 JS)가 링크 복사에 쓰는 것은 이 함수 하나다.
 */

/** 이 화면이 페이지 화면이면 그 페이지 id(`/w/{ws}/{page}`) — "이 페이지 안에서" 의 페이지. 아니면 null. */
export function pageIdInPath(pathname: string | null): string | null {
  const match = /^\/w\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(pathname ?? '')
  return match === null ? null : match[1]!.toLowerCase()
}
