/**
 * 떠 있는 목차의 고르기 — 접힌 줄의 창 · 탭 자리 (TOC-1 · F-01-16 · F-02-07 · 순수 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 TOC-1]. 무엇을 싣는가는 목차 블록과 같다(`toc.ts`).
 */

/** 이름이 있는 제목이 이만큼은 있어야 선다. */
export const OUTLINE_MIN_ENTRIES = 2

/** 접힌 모양의 가로줄은 이만큼까지 그린다. */
export const OUTLINE_MAX_LINES = 40

/** 접힌 모양에 그릴 줄의 구간 `[start, end)` — 넘치면 지금 위치를 가운데 둔다. 지금 위치가 없으면(-1) 앞에서부터. */
export function outlineWindow(count: number, current: number, max: number = OUTLINE_MAX_LINES): { start: number; end: number } {
  if (count <= max) return { start: 0, end: count }
  const start = Math.min(Math.max(0, current - Math.floor(max / 2)), count - max)
  return { start, end: start + max }
}

/** 탭 자리(로빙 `tabindex`) — 옮겨 둔 자리가 있으면 그것, 없으면 지금 위치, 그것도 없으면 첫 줄. 줄 수를 벗어나지 않는다. */
export function outlineTabStop(focused: number | null, current: number, count: number): number {
  return Math.min(Math.max(0, focused ?? current), Math.max(0, count - 1))
}
