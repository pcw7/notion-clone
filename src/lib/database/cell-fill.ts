/**
 * 칸 채우기의 셈 — 채울 자리 · 무늬 되풀이 (FH-1 · F-03-16 · 순수 · DOM 을 모른다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 FH-1]
 *
 * 칸을 고른 때 받는 조각(`cell-clipboard-actions.ts`)만 쓴다 — 표의 처음 받는 JS 에 싣지 않는다(`Mod+D` 의 자리는 `cell-range.ts` 의 `downFill`).
 */

import type { CellRect, FillSpan } from './cell-range.ts'

/** 끌어 닿은 행까지의 채울 자리 — 세로로만. 처음 범위 안이면 `null`(줄여서 지우지 않는다). 표 밖의 행은 끝 행으로. */
export function fillSpan(source: CellRect, row: number, rowCount: number): FillSpan | null {
  const at = Math.min(Math.max(row, 0), rowCount - 1)
  if (at > source.bottom) return { from: source.bottom + 1, to: at }
  return at < source.top ? { from: at, to: source.top - 1 } : null
}

/**
 * 채울 행이 받는 원본 행 — 무늬를 차례로: 아래로는 첫 행부터, 위로는 마지막 행부터 거꾸로(엑셀의 복사 채우기). 숫자 · 날짜를 늘리지 않는다.
 */
export function fillSourceRow(source: CellRect, target: number): number {
  const height = source.bottom - source.top + 1
  return target > source.bottom ? source.top + ((target - source.bottom - 1) % height) : source.bottom - ((source.top - 1 - target) % height)
}

/** 원본 범위의 줄들(위에서부터)을 채울 자리의 줄들로. */
export function fillRows<T>(rows: readonly T[], source: CellRect, span: FillSpan): T[] {
  return Array.from({ length: span.to - span.from + 1 }, (_, i) => rows[fillSourceRow(source, span.from + i) - source.top]!)
}

/** 채운 뒤에 고르는 범위 — 원래 범위와 채운 자리. */
export const fillUnion = (source: CellRect, span: FillSpan): CellRect => ({
  left: source.left,
  right: source.right,
  top: Math.min(source.top, span.from),
  bottom: Math.max(source.bottom, span.to),
})
