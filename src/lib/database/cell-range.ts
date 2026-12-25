/**
 * 칸 범위의 규칙 — CB-1 (F-03-16 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1] ①
 *
 * 범위는 **닻**(처음 고른 칸)과 **끝**(지금 고른 칸 — `GridMode` 의 `at`)의 직사각형이다. 닻 · 끝은 자리가 아니라 행 id · 속성 id 로 붙든다 — 남의
 * 변경으로 행이 늘고 줄어도 같은 칸을 가리킨다.
 *
 * `grid-nav.ts` 에 두지 않는다 — 그 파일은 표의 처음 받는 JS 에 실리고, 범위는 표 페이지만 쓴다.
 */

import { clampPos, type CellPos, type GridSize } from './grid-nav.ts'

export type CellRect = { readonly top: number; readonly left: number; readonly bottom: number; readonly right: number }
export type CellId = { readonly rowId: string; readonly propertyId: string }
export type CellSpan = { readonly anchor: CellId; readonly end: CellId }

export function rectOf(a: CellPos, b: CellPos): CellRect {
  return { top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col) }
}

export const inRect = (rect: CellRect, row: number, col: number): boolean => row >= rect.top && row <= rect.bottom && col >= rect.left && col <= rect.right

export const rectSize = (rect: CellRect): { readonly rows: number; readonly cols: number } => ({
  rows: rect.bottom - rect.top + 1,
  cols: rect.right - rect.left + 1,
})

/** `Shift+화살표` — 끝이 한 칸 움직인다(격자 안에서). 화살표가 아니면 `null`. */
export function extendTo(at: CellPos, key: string, size: GridSize): CellPos | null {
  const step = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[key]
  return step === undefined ? null : clampPos({ row: at.row + step[0], col: at.col + step[1] }, size)
}

/** 채울 행의 닫힌 구간 — FH-1. */
export type FillSpan = { readonly from: number; readonly to: number }

/** `Mod+D`(FH-1) — 첫 행이 원본, 그 아래가 채울 자리. 한 행이면 `null`(채울 곳이 없다 — 키를 원래 일에 넘긴다). */
export const downFill = (rect: CellRect): { readonly source: CellRect; readonly span: FillSpan } | null =>
  rect.bottom > rect.top ? { source: { ...rect, bottom: rect.top }, span: { from: rect.top + 1, to: rect.bottom } } : null

/** 붙든 칸의 지금 자리. 그 행이나 열이 없으면 `null`. */
export function posOfCell(id: CellId, rowIds: readonly string[], propertyIds: readonly string[]): CellPos | null {
  const row = rowIds.indexOf(id.rowId)
  const col = propertyIds.indexOf(id.propertyId)
  return row < 0 || col < 0 ? null : { row, col }
}

/**
 * 지금의 범위 — 끝이 지금 고른 칸(`at`) 그대로이고 닻이 살아 있을 때만. 다른 길로 고른 칸이 옮겨 갔거나 닻이 사라졌으면 `null`(한 칸).
 */
export function spanRect(span: CellSpan | null, at: CellPos | null, rowIds: readonly string[], propertyIds: readonly string[]): CellRect | null {
  if (span === null || at === null) return null
  if (rowIds[at.row] !== span.end.rowId || propertyIds[at.col] !== span.end.propertyId) return null
  const anchor = posOfCell(span.anchor, rowIds, propertyIds)
  return anchor === null || (anchor.row === at.row && anchor.col === at.col) ? null : rectOf(anchor, at)
}
