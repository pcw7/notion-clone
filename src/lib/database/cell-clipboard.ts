/**
 * 칸 범위의 복사 · 붙여넣기 — 클립보드의 세 모양 · 붙일 자리 · 결과 글 (CB-1 · F-03-16 · 순수 · DOM 을 모른다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1] ② ③
 *
 * 화면이 처음 복사 · 붙여넣기를 할 때 받는다 — 표의 처음 받는 JS 에 싣지 않는다.
 */

import { parseCsv } from '../import/csv-parse.ts'
import { cellText, readCell } from './cell-format.ts'
import type { CellRect } from './cell-range.ts'
import { MAX_PASTE_CELLS, MAX_PASTE_ROWS } from './limits.ts'
import { isMvpPropertyType, readRelationValue, type SelectOption } from './property-types.ts'

export const CELLS_MIME = 'application/x-notion-cells+json'

export type CopyColumn = { readonly propertyId: string; readonly type: string; readonly options?: readonly SelectOption[] }
export type ClipCell = { readonly text: string; readonly value?: unknown }
export type Clip = {
  /** 우리 형식일 때만 — 어느 소스의 어느 열에서 왔는가. */
  readonly source: { readonly dataSourceId: string; readonly columns: readonly { readonly propertyId: string; readonly type: string }[] } | null
  readonly rows: readonly (readonly ClipCell[])[]
}

// ── 복사 ──────────────────────────────────────────────────────────────

/** 사용자가 쓴 글을 담는 타입 — CSV 내보내기(`export/csv.ts`)와 같이 수식으로 실행되지 않게 `'` 를 붙인다. */
const USER_TEXT = new Set(['title', 'rich_text', 'select', 'status', 'multi_select', 'people', 'relation', 'url', 'email', 'phone_number', 'files', 'place', 'created_by', 'last_edited_by'])
export const guardText = (text: string, type: string): string => (USER_TEXT.has(type) && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text)

/**
 * 칸 하나 — 글은 화면의 글이되 숫자는 서식 없는 값 · 체크박스는 `Yes`/`No` · 날짜는 ISO(CSV 내보내기와 같다). `shown` 은 셀이 아닌 칸(수식 ·
 * rollup · 고유 ID · 만든 것 …)의 화면 글이다.
 */
export function copyCell(
  column: CopyColumn,
  raw: unknown,
  lookup: { readonly names: ReadonlyMap<string, string>; readonly labels: Readonly<Record<string, string | null>>; readonly shown: string },
): ClipCell {
  if (column.type === 'relation') {
    const relation = readRelationValue(raw)
    const text = relation.relation.flatMap((r) => lookup.labels[r.id] ?? []).join(', ')
    // 볼 수 없는 연결이 섞였으면 값을 싣지 않는다 — 일부만 잇게 된다
    return relation.count === relation.relation.length ? { text, value: relation } : { text }
  }
  if (!isMvpPropertyType(column.type)) return { text: lookup.shown }
  const value = readCell(column.type, raw)
  switch (value.type) {
    case 'number':
      return { text: value.number === null ? '' : String(value.number), value }
    case 'checkbox':
      return { text: value.checkbox ? 'Yes' : 'No', value }
    case 'date':
      return { text: value.date === null ? '' : value.date.end ? `${value.date.start} → ${value.date.end}` : value.date.start, value }
    default:
      return { text: cellText(value, column.options, lookup.names), value }
  }
}

/** TSV 한 칸 — 탭 · 줄바꿈 · 따옴표가 든 글은 따옴표로 감싼다(엑셀이 그대로 읽는다). */
export const tsvField = (text: string): string => (/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)

export const toTsv = (rows: readonly (readonly string[])[]): string => rows.map((row) => row.map(tsvField).join('\t')).join('\n')

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function toHtml(rows: readonly (readonly { readonly text: string; readonly number: boolean }[])[]): string {
  const cell = (c: { text: string; number: boolean }): string =>
    // 숫자가 아닌 칸은 글 서식 — 엑셀이 `010…` 의 앞 0 을 떼지 않게. 칸 안의 줄바꿈은 같은 칸에 남게
    `<td${c.number ? '' : ` style="mso-number-format:'\\@'"`}>${escapeHtml(c.text).replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">')}</td>`
  return `<table>${rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}</table>`
}

/**
 * 범위 → 클립보드의 세 모양. **칸 하나는 보이는 글 그대로**이고 HTML 표도 싣지 않는다(`null`) — 채팅 · 메일에 붙이는 일이 더 많아, 전화번호
 * `+82-…` 앞에 `'` 가 붙거나 1칸짜리 표가 생기면 안 된다. 우리 표에 다시 붙이면 어차피 우리 형식을 읽는다.
 */
export function copyPayload(
  dataSourceId: string,
  columns: readonly CopyColumn[],
  rows: readonly (readonly ClipCell[])[],
): { readonly text: string; readonly html: string | null; readonly json: string } {
  const json = JSON.stringify({ v: 1, dataSourceId, columns: columns.map((c) => ({ propertyId: c.propertyId, type: c.type })), rows })
  if (rows.length === 1 && columns.length === 1) return { text: rows[0]![0]!.text, html: null, json }
  const shown = rows.map((row) => row.map((cell, i) => ({ text: guardText(cell.text, columns[i]!.type), number: columns[i]!.type === 'number' })))
  return {
    text: toTsv(shown.map((row) => row.map((c) => c.text))),
    html: toHtml(shown),
    json,
  }
}

// ── 읽기 ──────────────────────────────────────────────────────────────

/** 탭으로 나뉜 글 → 줄. 끝의 줄바꿈 **하나**는 버린다(그 앞의 빈 줄은 빈 칸이다). */
export function parseTsv(text: string): string[][] {
  const body = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  // 뒤에 보초 줄을 붙여 `parseCsv` 가 끝의 빈 줄을 모두 버리지 않게 한다
  const parsed = parseCsv(`${body}\nx`, '\t')
  // 닫히지 않은 따옴표 — 따옴표를 글로 보고 나눈다
  return parsed === null ? body.split('\n').map((line) => line.split('\t')) : parsed.slice(0, -1)
}

function ourClip(json: string): Clip | null {
  try {
    const data = JSON.parse(json) as { v?: unknown; dataSourceId?: unknown; columns?: unknown; rows?: unknown }
    if (data.v !== 1 || typeof data.dataSourceId !== 'string' || !Array.isArray(data.columns) || !Array.isArray(data.rows) || data.rows.length === 0) return null
    if (!data.rows.every((row) => Array.isArray(row) && row.every((cell) => typeof (cell as ClipCell | null)?.text === 'string'))) return null
    return { source: { dataSourceId: data.dataSourceId, columns: data.columns as { propertyId: string; type: string }[] }, rows: data.rows as ClipCell[][] }
  } catch {
    return null
  }
}

/** 우리 형식이 있으면 그것, 없으면 글을 TSV 로. 둘 다 없으면 null. */
export function readClipboard(json: string, plain: string): Clip | null {
  const ours = json === '' ? null : ourClip(json)
  if (ours !== null) return ours
  if (plain === '') return null
  return { source: null, rows: parseTsv(plain).map((row) => row.map((text) => ({ text }))) }
}

// ── 붙일 자리 ─────────────────────────────────────────────────────────

/** 붙여넣기가 쓰는 타입 — 그 밖(계산 · 자동 · 버튼 · 검증)은 열 자리만 차지한다. */
export const isPasteTarget = (type: string): boolean => type === 'relation' || isMvpPropertyType(type)
/** 값의 id 가 **그 속성**의 것인 타입 — 같은 속성으로 붙일 때만 값 그대로. */
const BOUND = new Set(['select', 'status', 'multi_select', 'relation'])

export type RequestCell = { readonly propertyId: string; readonly text?: string; readonly value?: unknown }
export type PastePlan =
  | {
      readonly ok: true
      readonly rows: readonly { readonly rowId: string; readonly cells: readonly RequestCell[] }[]
      readonly creates: readonly { readonly cells: readonly RequestCell[] }[]
      /** 표의 오른쪽 끝을 넘어 버린 열 · 새 행을 만들 수 없어 버린 줄. */
      readonly droppedCols: number
      readonly droppedRows: number
    }
  | { readonly ok: false; readonly message: string }

export const HAS_MORE_MESSAGE = '아래에 불러오지 않은 행이 있습니다 — 더 불러온 뒤 붙이세요.'
export const overLimitMessage = `한 번에 ${MAX_PASTE_ROWS.toLocaleString('ko-KR')}행 · ${MAX_PASTE_CELLS.toLocaleString('ko-KR')}칸까지 붙이거나 비울 수 있습니다.`

function withinLimits(rows: readonly { cells: readonly RequestCell[] }[]): boolean {
  return rows.length <= MAX_PASTE_ROWS && rows.reduce((sum, r) => sum + r.cells.length, 0) <= MAX_PASTE_CELLS
}

export function planPaste(input: {
  readonly clip: Clip
  readonly rect: CellRect
  readonly rowIds: readonly string[]
  readonly columns: readonly CopyColumn[]
  readonly dataSourceId: string
  readonly hasMore: boolean
  readonly canCreate: boolean
  /** 그룹 표면 그 그룹의 값 — 새 행이 받는다(붙인 글이 비어 있지 않으면 그것이 이긴다). */
  readonly groupCells: readonly RequestCell[]
}): PastePlan {
  const { clip, rect, rowIds, columns, hasMore, canCreate } = input
  const width = Math.max(0, ...clip.rows.map((r) => r.length))
  if (width === 0) return { ok: false, message: '붙일 것이 없습니다.' }
  // 한 칸을 여러 칸에 — 범위 전부를 그 값으로
  const fill = clip.rows.length === 1 && width === 1 && (rect.bottom > rect.top || rect.right > rect.left)
  const height = fill ? rect.bottom - rect.top + 1 : clip.rows.length
  const span = fill ? rect.right - rect.left + 1 : width
  const sameSource = clip.source?.dataSourceId === input.dataSourceId

  const rows: { rowId: string; cells: RequestCell[] }[] = []
  const creates: { cells: RequestCell[] }[] = []
  let droppedRows = 0
  for (let i = 0; i < height; i += 1) {
    const rowId = rowIds[rect.top + i]
    if (rowId === undefined) {
      if (!canCreate) {
        droppedRows += 1
        continue
      }
      if (hasMore) return { ok: false, message: HAS_MORE_MESSAGE }
    }
    // 상한을 넘으면 칸을 만들기 전에 — 큰 클립보드로 화면이 멈추지 않게
    if (i >= MAX_PASTE_ROWS) return { ok: false, message: overLimitMessage }
    const cells: RequestCell[] = []
    for (let j = 0; j < span; j += 1) {
      const column = columns[rect.left + j]
      if (column === undefined || !isPasteTarget(column.type)) continue
      const x = fill ? 0 : j
      const cell = clip.rows[fill ? 0 : i]![x]
      // 짧은 줄의 없는 칸은 건드리지 않는다
      if (cell === undefined) continue
      const from = clip.source?.columns[x]
      const asValue = sameSource && cell.value !== undefined && from?.type === column.type && (!BOUND.has(column.type) || from.propertyId === column.propertyId)
      cells.push(asValue ? { propertyId: column.propertyId, value: cell.value } : { propertyId: column.propertyId, text: cell.text })
    }
    if (rowId !== undefined) rows.push({ rowId, cells })
    else {
      const filled = new Set(cells.filter((c) => c.text === undefined || c.text.trim() !== '').map((c) => c.propertyId))
      const group = input.groupCells.filter((g) => !filled.has(g.propertyId))
      const taken = new Set(group.map((g) => g.propertyId))
      creates.push({ cells: [...cells.filter((c) => !taken.has(c.propertyId)), ...group] })
    }
  }
  if (!withinLimits([...rows, ...creates])) return { ok: false, message: overLimitMessage }
  const droppedCols = fill ? 0 : Math.max(0, width - (columns.length - rect.left))
  return { ok: true, rows: rows.filter((r) => r.cells.length > 0), creates, droppedCols, droppedRows }
}

/** 범위 비우기 — 쓸 수 있는 칸 전부에 빈 글. */
export function planClear(rect: CellRect, rowIds: readonly string[], columns: readonly CopyColumn[]): PastePlan {
  const cells: RequestCell[] = columns
    .slice(rect.left, rect.right + 1)
    .filter((c) => isPasteTarget(c.type))
    .map((c) => ({ propertyId: c.propertyId, text: '' }))
  const rows = rowIds.slice(rect.top, rect.bottom + 1).map((rowId) => ({ rowId, cells }))
  if (!withinLimits(rows)) return { ok: false, message: overLimitMessage }
  return { ok: true, rows: cells.length === 0 ? [] : rows, creates: [], droppedCols: 0, droppedRows: 0 }
}

// ── 결과 글 ───────────────────────────────────────────────────────────

const count = (n: number): string => n.toLocaleString('ko-KR')

export function pasteSummary(
  op: 'paste' | 'clear' | 'fill',
  r: { readonly pasted: number; readonly created: number; readonly unreadable: number; readonly droppedCols: number; readonly droppedRows: number; readonly skippedRows: number },
): string {
  return [
    op === 'fill' ? `${count(r.pasted)}개 칸을 채웠습니다` : `${count(r.pasted)}칸을 ${op === 'clear' ? '비웠습니다' : '붙였습니다'}`,
    r.created > 0 ? `새 행 ${count(r.created)}개` : '',
    r.unreadable > 0 ? `읽지 못한 값 ${count(r.unreadable)}칸` : '',
    r.droppedCols > 0 ? `넘친 열 ${count(r.droppedCols)}개` : '',
    r.droppedRows > 0 ? `새 행을 만들 수 없어 버린 줄 ${count(r.droppedRows)}개` : '',
    r.skippedRows > 0 ? `지워진 행 ${count(r.skippedRows)}개 건너뜀` : '',
  ]
    .filter((part) => part !== '')
    .join(' · ')
}

export function undoSummary(r: { readonly keptCells: number; readonly keptRows: number; readonly skippedRows: number }): string {
  return [
    '되돌렸습니다',
    r.keptCells > 0 ? `그 사이 바뀐 ${count(r.keptCells)}칸은 두었습니다` : '',
    r.keptRows > 0 ? `그 사이 바뀐 새 행 ${count(r.keptRows)}개는 두었습니다` : '',
    r.skippedRows > 0 ? `지워진 행 ${count(r.skippedRows)}개 건너뜀` : '',
  ]
    .filter((part) => part !== '')
    .join(' · ')
}
