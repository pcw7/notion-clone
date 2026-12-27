/**
 * 심플 테이블의 값 — Phase 2 1d (F-01-18 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 심플 테이블 · 01-block-editor.md F-01-18
 *
 *   · 표(`type='table'`)의 `properties` 는 머리 플래그 둘(`has_column_header` · `has_row_header` — 공개 API 이름)과 열 폭(`column_widths`
 *     — TW-1) · 열 색(`column_colors` — TB-2). 열 수
 *     (`table_width`)는 저장하지 않는다 — 행의 셀 수가 정한다(모든 행이 같다)
 *   · 행(`type='table_row'`)의 `properties.cells` 는 **RichText[][]**(가로 표시 순서) — 셀은 rich text 만 담는다(블록 없음).
 *     글(title) · 자식이 없다. 행 색은 `properties.row_color`(TB-2)
 *   · 편집기 · Y.Doc 에서는 행이 표의 내용 노드 안에 산다(`editor/schema.ts` · `pm-adapter.ts`) — 이 파일은 저장 모양만 다룬다
 */

import { isColor, validateRichText, type Color, type RichTextRun } from '../contracts/rich-text.ts'

export const TABLE_TYPE = 'table' as const
export const TABLE_ROW_TYPE = 'table_row' as const

/** 행의 셀들이 사는 키. */
export const TABLE_CELLS_KEY = 'cells'
/** 첫 행을 머리 줄로 그린다(굵게 · 배경). */
export const COLUMN_HEADER_KEY = 'has_column_header'
/** 첫 열을 머리 열로 그린다. */
export const ROW_HEADER_KEY = 'has_row_header'

/** `/표` 가 만드는 크기 — 열 · 행. */
export const NEW_TABLE_COLUMNS = 3
export const NEW_TABLE_ROWS = 2

// ── 열 폭(TW-1 · 정본 [보강 TW-1]) ───────────────────────────────────

/** 표의 `properties` 에 사는 열 폭 — 열마다 px 정수 또는 `null`(기본 폭) 의 배열. 모두 null 이면 키가 없다. */
export const COLUMN_WIDTHS_KEY = 'column_widths'
/** 열 폭의 바닥 · 천장(px) — 밖이면 null(기본 폭)로 읽는다. 노션의 최소(약 32px)와 맞춘다. */
export const MIN_COLUMN_WIDTH_PX = 32
export const MAX_COLUMN_WIDTH_PX = 1200
/** 기본 폭(px) — 폭을 가진 표(고정 배치)에서 null 열이 그리는 폭. 폭이 없는 표의 셀 최소 폭(`7.5rem`)과 같다. */
export const DEFAULT_COLUMN_WIDTH_PX = 120
/** 배열이 이보다 길면 자른다(열 수의 상한이 따로 없어 입력을 묶는 안전장치). */
const MAX_COLUMN_WIDTH_ENTRIES = 500

export type ColumnWidths = (number | null)[]

function cleanColumnWidth(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const px = Math.round(raw)
  return px >= MIN_COLUMN_WIDTH_PX && px <= MAX_COLUMN_WIDTH_PX ? px : null
}

/**
 * 열 폭의 모양만 고친다(열 수를 모르는 곳 — 속성 정화) — 배열이 아니면 · 모두 null 이면 `null`(키를 뺀다), 아니면 칸마다 범위 안의
 * 정수 또는 null.
 */
export function cleanColumnWidths(raw: unknown): ColumnWidths | null {
  if (!Array.isArray(raw)) return null
  const clean = raw.slice(0, MAX_COLUMN_WIDTH_ENTRIES).map(cleanColumnWidth)
  return clean.some((w) => w !== null) ? clean : null
}

/** 열 폭을 열 수에 맞춘다 — 길면 자르고 모자라면 null 로 채운다. 읽을 때 고친다(동시 편집으로 열 수와 어긋날 수 있다). 모두 null 이면 `null`. */
export function fitColumnWidths(raw: unknown, columns: number): ColumnWidths | null {
  const clean = cleanColumnWidths(raw)
  if (clean === null) return null
  const fit = Array.from({ length: Math.max(0, columns) }, (_, i) => clean[i] ?? null)
  return fit.some((w) => w !== null) ? fit : null
}

/** 저장된 값이 `list`(열 폭 · 열 색)와 같은 배열인가(키를 다시 쓸지 정한다). */
export function sameColumnList(raw: unknown, list: readonly unknown[]): boolean {
  return Array.isArray(raw) && raw.length === list.length && raw.every((w, i) => w === list[i])
}

/** 표 속성에 열마다의 배열(열 폭 · 열 색)을 쓴다 — `null` 이거나 모두 null 이면 키를 뺀다. 새 객체. */
export function withColumnList(props: Readonly<Record<string, unknown>>, key: string, list: readonly unknown[] | null): Record<string, unknown> {
  const next: Record<string, unknown> = { ...props }
  if (list === null || list.every((v) => v === null)) delete next[key]
  else next[key] = [...list]
  return next
}

// ── 행 · 열 색(TB-2 · 정본 [보강 TB-2]) ──────────────────────────────

/** 표의 `properties` 에 사는 열 색 — 열마다 색 이름 또는 `null` 의 배열. 모두 null 이면 키가 없다. */
export const COLUMN_COLORS_KEY = 'column_colors'
/** 행의 `properties` 에 사는 행 색 — 색 이름. 기본이면 키가 없다. */
export const ROW_COLOR_KEY = 'row_color'

export type TableColor = Exclude<Color, 'default'>
export type ColumnColors = (TableColor | null)[]

/** 저장할 수 있는 색이면 그 이름 — 모르는 값 · `default` 는 null. */
export function tableColorOf(raw: unknown): TableColor | null {
  return isColor(raw) && raw !== 'default' ? raw : null
}

/** 모양만 — 배열이 아니거나 모두 null 이면 null. 모르는 색은 null. */
export function cleanColumnColors(raw: unknown): ColumnColors | null {
  if (!Array.isArray(raw)) return null
  const clean = raw.slice(0, MAX_COLUMN_WIDTH_ENTRIES).map(tableColorOf)
  return clean.some((c) => c !== null) ? clean : null
}

/** 열 색을 열 수에 맞춘다(`fitColumnWidths` 와 같은 규칙). */
export function fitColumnColors(raw: unknown, columns: number): ColumnColors | null {
  const clean = cleanColumnColors(raw)
  if (clean === null) return null
  const fit = Array.from({ length: Math.max(0, columns) }, (_, i) => clean[i] ?? null)
  return fit.some((c) => c !== null) ? fit : null
}

/**
 * 칸의 색 — 축마다 행이 먼저, 없으면 열. 글자색과 바탕색은 따로 정한다(행은 글자색 · 열은 바탕색이면 둘 다 보인다).
 * 편집기 · 게시 화면 · 내보내기가 함께 쓴다.
 */
export function cellColorOf(rowColor: unknown, columnColor: unknown): { text: TableColor | null; background: TableColor | null } {
  const row = tableColorOf(rowColor)
  const column = tableColorOf(columnColor)
  const pick = (background: boolean): TableColor | null =>
    row !== null && row.endsWith('_background') === background
      ? row
      : column !== null && column.endsWith('_background') === background
        ? column
        : null
  return { text: pick(false), background: pick(true) }
}

// ── 열을 넣고 · 지우고 · 옮길 때 함께 움직이기 ───────────────────────

/** 열마다의 배열 하나를 새 차례로 바꾸는 것 — 열 폭 · 열 색에 같이 쓴다. */
export type ColumnReshape = <T>(list: readonly (T | null)[]) => (T | null)[]

/** 열 넣기 — 넣은 칸은 null · 나머지는 그 열을 따라간다. */
export const insertColumnSlot =
  (at: number): ColumnReshape =>
  <T>(list: readonly (T | null)[]) => {
    const next = [...list]
    next.splice(Math.min(Math.max(at, 0), next.length), 0, null)
    return next
  }

export const removeColumnSlot =
  (index: number): ColumnReshape =>
  <T>(list: readonly (T | null)[]) => list.filter((_, i) => i !== index)

/**
 * 표 속성의 열마다의 배열(열 폭 · 열 색)을 함께 바꾼다. `columns` 는 바꾸기 전의 열 수. 두 키가 모두 없으면 **같은 객체**(헛 스텝을 만들지
 * 않는다). 남은 것이 모두 null 이면 그 키를 뺀다.
 */
export function reshapeColumnProps(props: Record<string, unknown>, columns: number, reshape: ColumnReshape): Record<string, unknown> {
  let next = props
  if (COLUMN_WIDTHS_KEY in props) {
    const widths = fitColumnWidths(props[COLUMN_WIDTHS_KEY], columns)
    next = withColumnList(next, COLUMN_WIDTHS_KEY, widths === null ? null : reshape(widths))
  }
  if (COLUMN_COLORS_KEY in props) {
    const colors = fitColumnColors(props[COLUMN_COLORS_KEY], columns)
    next = withColumnList(next, COLUMN_COLORS_KEY, colors === null ? null : reshape(colors))
  }
  return next
}

/**
 * 폭을 가진 표의 그리기 — `<table>` 의 style 과 열마다 `<col>` 의 style. 폭이 하나라도 있으면 고정 배치(`table-layout: fixed`) ·
 * 표 폭은 열 폭의 합(null 은 기본 폭)이다 — 편집기 폭보다 넓으면 감싸개가 가로로 스크롤한다. 없으면 null(지금의 자동 배치).
 */
export function columnWidthsStyle(
  widths: readonly (number | null)[] | null,
): { table: string; cols: string[]; px: number[]; total: number } | null {
  if (widths === null) return null
  const px = widths.map((w) => w ?? DEFAULT_COLUMN_WIDTH_PX)
  const total = px.reduce((a, b) => a + b, 0)
  return { table: `table-layout: fixed; width: ${total}px`, cols: px.map((w) => `width: ${w}px`), px, total }
}

/** 행의 셀들 — 배열이 아닌 것은 빈 셀로 읽는다(검증은 `validateTableRow`). */
export function cellsOf(properties: Readonly<Record<string, unknown>> | undefined): RichTextRun[][] {
  const raw = properties?.[TABLE_CELLS_KEY]
  if (!Array.isArray(raw)) return []
  return raw.map((cell) => (Array.isArray(cell) ? (cell as RichTextRun[]) : []))
}

/** 행 속성에서 셀을 뺀 나머지 — 편집기는 셀을 노드로 들고 나머지만 attr 로 싣는다. */
export function rowPropsWithoutCells(properties: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...(properties ?? {}) }
  delete rest[TABLE_CELLS_KEY]
  return rest
}

type Issue = { path: string; message: string }

/** 행 하나의 셀 — 배열의 배열 · 하나 이상 · 셀마다 RichText 계약. 열 수가 행마다 같은지는 표가 본다(`validateTableWidths`). */
export function validateTableRow(properties: unknown, path: string): Issue[] {
  const cells = (properties as Record<string, unknown> | undefined)?.[TABLE_CELLS_KEY]
  if (!Array.isArray(cells)) return [{ path: `${path}.${TABLE_CELLS_KEY}`, message: '셀의 배열이어야 합니다' }]
  if (cells.length === 0) return [{ path: `${path}.${TABLE_CELLS_KEY}`, message: '셀이 하나 이상이어야 합니다' }]
  return cells.flatMap((cell, i) => validateRichText(cell, `${path}.${TABLE_CELLS_KEY}[${i}]`))
}

/** 표의 행들 — 하나 이상 · 모든 행의 셀 수가 같다. */
export function validateTableWidths(rows: readonly { properties?: Record<string, unknown> }[], path: string): Issue[] {
  if (rows.length === 0) return [{ path, message: '표에는 행이 하나 이상 있어야 합니다' }]
  const widths = rows.map((row) => {
    const cells = row.properties?.[TABLE_CELLS_KEY]
    return Array.isArray(cells) ? cells.length : -1
  })
  return widths.every((w) => w === widths[0]) ? [] : [{ path, message: `행마다 셀 수가 같아야 합니다: ${widths.join(' · ')}` }]
}
