/**
 * 사이드바 너비 — 쿠키 하나 (SW-1 · F-02-03 · 정본 [보강 SW-1])
 *
 * 서버(레이아웃)가 처음부터 맞는 폭으로 그리려면 `localStorage` 가 아니라 쿠키여야 한다. 기기마다 하나이고 워크스페이스마다 나누지 않는다.
 * 읽고 자르는 판단은 여기 하나다 — 브라우저 · 서버가 함께 읽는다(DOM · next/headers 없음).
 */

export const SIDEBAR_WIDTH_COOKIE = 'nc_sbw'
export const SIDEBAR_WIDTH_MIN = 200
export const SIDEBAR_WIDTH_MAX = 480
/** 고른 적이 없을 때 — `16rem`. */
export const SIDEBAR_WIDTH_DEFAULT = 256
/** ← → 한 번에 움직이는 폭. */
export const SIDEBAR_WIDTH_STEP = 16
const MAX_AGE = 60 * 60 * 24 * 365

/** 쿠키의 값 — 범위 안의 정수 글자만 쓴다. 없거나 망가졌으면 기본 폭. */
export function readSidebarWidth(raw: string | undefined | null): number {
  if (typeof raw !== 'string' || !/^\d{1,4}$/.test(raw)) return SIDEBAR_WIDTH_DEFAULT
  const px = Number(raw)
  return px >= SIDEBAR_WIDTH_MIN && px <= SIDEBAR_WIDTH_MAX ? px : SIDEBAR_WIDTH_DEFAULT
}

/** 끌기 · 키보드가 만든 폭을 범위 안의 정수로. */
export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_WIDTH_DEFAULT
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, px)))
}

/** 브라우저가 쓰는 쿠키 한 줄(`HttpOnly` 가 아니다 — 화면이 쓴다). */
export function sidebarWidthCookie(px: number): string {
  return `${SIDEBAR_WIDTH_COOKIE}=${clampSidebarWidth(px)}; path=/; max-age=${MAX_AGE}; SameSite=Lax`
}
