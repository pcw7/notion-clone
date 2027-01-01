/**
 * 표의 행 · 열 옮기기 · 복제 · 내용 지우기 · 폭 맞춤 (TB-1 · F-01-18 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 TB-1]
 *
 * `table.ts` 에서 갈라 둔다 — 부르는 곳(손잡이 · 블록 메뉴)이 모두 늦게 받는 조각이라 편집기의 첫 JS 에 싣지 않는다(템플릿 편집 화면의
 * 번들 예산). 화면은 `editTableStructureCommand` 하나를 부른다 — 넣기 · 지우기 · 머리는 `table.ts` 의 `editTableCommand` 로 넘긴다.
 */

import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model'
import { TextSelection, type Command, type EditorState, type Selection, type Transaction } from '@tiptap/pm/state'
import { CellSelection, TableMap, type TableRect } from '@tiptap/pm/tables'

import {
  COLUMN_COLORS_KEY,
  COLUMN_WIDTHS_KEY,
  DEFAULT_COLUMN_WIDTH_PX,
  fitColumnColors,
  fitColumnWidths,
  MAX_COLUMN_WIDTH_PX,
  MIN_COLUMN_WIDTH_PX,
  ROW_COLOR_KEY,
  tableColorOf,
  type ColumnWidths,
} from '../block/table.ts'
import { attrString, blockIdOf } from './attr-read.ts'
import { colorMenuItems, type BlockMenuAction, type MenuItem } from './block-menu.ts'
import { isBlockSelection } from './block-selection.ts'
import { newBlockId } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { TABLE_CELL_NODE } from './schema.ts'
import { SUGGESTION_STRUCTURE_META } from './suggestion-mode.ts'
import {
  applyTableEdit,
  cellTextPos,
  editTableCommand,
  propsOf,
  reshapeColumns,
  rowPosAt,
  tableCellKey,
  tableShape,
  wholeTable,
  writeColumnWidths,
  type AnyTableEdit,
  type TableEdit,
  type TableStructureEdit,
} from './table.ts'

/** 셀 하나를 가리키는 자리 — 행은 id 로(동료가 행을 넣어도 같은 행), 열은 번호로. `offset` 은 셀 안의 캐럿 자리. */
export type TableCellPlace = { readonly blockId: string; readonly rowId: string; readonly row: number; readonly column: number; readonly offset: number }

/** `$pos` 가 셀 안이면 그 셀 — 아니면 null. */
function cellPlaceAt($pos: ResolvedPos): TableCellPlace | null {
  const d = $pos.depth
  if (d < 3 || $pos.parent.type.name !== TABLE_CELL_NODE) return null
  return {
    blockId: blockIdOf($pos.node(d - 3)),
    rowId: attrString($pos.node(d - 1), 'rowId'),
    row: $pos.index(d - 2),
    column: $pos.index(d - 1),
    offset: $pos.parentOffset,
  }
}

function placeOfSelection(selection: Selection): TableCellPlace | null {
  if (selection instanceof CellSelection) {
    const cell = selection.$headCell.nodeAfter
    return cell === null ? null : cellPlaceAt(selection.$headCell.doc.resolve(selection.$headCell.pos + 1))
  }
  return selection instanceof TextSelection ? cellPlaceAt(selection.$head) : null
}

/**
 * 표 `blockId` 의 "캐럿이 있는 셀" — 셀 안의 선택이거나, 블록 선택이면 그 직전의 셀(행은 id 로 다시 찾는다). 없으면 null.
 */
export function tableCaretCell(state: EditorState, blockId: string): TableCellPlace | null {
  const remembered = isBlockSelection(state.selection) ? tableCellKey.getState(state) : state.selection
  const place = remembered === undefined ? null : placeOfSelection(remembered)
  if (place === null || place.blockId !== blockId) return null
  const info = findContainerById(state.doc, blockId)
  if (!info || tableShape(state.doc, blockId) === null) return null
  for (let row = 0; row < info.contentNode.childCount; row += 1) {
    if (info.contentNode.child(row).attrs.rowId !== place.rowId) continue
    return place.column < info.contentNode.child(row).childCount ? { ...place, row } : null
  }
  return null
}

/** 행 · 열 색의 고르기 목록(TB-2) — 블록의 '색' 과 같은 19값. 지금 색에 표시가 선다. */
function axisColorItems(state: EditorState, blockId: string, axis: 'row' | 'column', index: number): MenuItem[] {
  const rect = wholeTable(state.doc, blockId)
  const raw =
    rect === null || index < 0
      ? null
      : axis === 'row'
        ? (rect.table.maybeChild(index)?.attrs.props as Record<string, unknown> | undefined)?.[ROW_COLOR_KEY]
        : fitColumnColors(propsOf(rect.table)[COLUMN_COLORS_KEY], rect.map.width)?.[index]
  const current = tableColorOf(raw) ?? 'default'
  return colorMenuItems(
    `${axis}-color`,
    true,
    (color) => color === current,
    (color) => ({ kind: 'table_edit', blockId, change: { kind: axis === 'row' ? 'row_color' : 'column_color', index, color } }),
  )
}

/**
 * 블록 메뉴의 '표' 하위 메뉴에 옮기기 · 행 색 · 열 색(캐럿이 있던 셀 기준 — 셀이 없거나 끝이면 꺼짐)과 폭 맞춤을 "데이터베이스로 바꾸기" 앞에 더한다.
 * 블록 메뉴를 그리는 곳이 `blockMenuItems` 의 결과에 씌운다.
 */
export function withTableStructureItems(state: EditorState, items: MenuItem[]): MenuItem[] {
  return items.map((item) => {
    const at = item.id === 'table' ? (item.children?.findIndex((c) => c.id === 'table:to_database') ?? -1) : -1
    if (at < 0) return item
    const children = item.children!
    const action = children[at]!.action
    const tableId = action?.kind === 'table_to_database' ? action.blockId : ''
    const shape = tableShape(state.doc, tableId)
    const cell = shape === null ? null : tableCaretCell(state, tableId)
    const move = (id: string, label: string, axis: 'row' | 'column', step: 1 | -1): MenuItem => {
      const from = cell === null ? 0 : axis === 'row' ? cell.row : cell.column
      const to = from + step
      return {
        id: `table:${id}`,
        label,
        enabled: cell !== null && shape !== null && to >= 0 && to < (axis === 'row' ? shape.rows : shape.columns),
        action: { kind: 'table_edit', blockId: tableId, change: { kind: axis === 'row' ? 'move_row' : 'move_column', from, to } },
      }
    }
    const added: MenuItem[] = [
      move('move_up', '행을 위로 옮기기', 'row', -1),
      move('move_down', '행을 아래로 옮기기', 'row', 1),
      move('move_left', '열을 왼쪽으로 옮기기', 'column', -1),
      move('move_right', '열을 오른쪽으로 옮기기', 'column', 1),
      { id: 'table:row_color', label: '행 색', enabled: cell !== null, children: axisColorItems(state, tableId, 'row', cell?.row ?? -1) },
      { id: 'table:column_color', label: '열 색', enabled: cell !== null, children: axisColorItems(state, tableId, 'column', cell?.column ?? -1) },
      { id: 'table:fit_width', label: '페이지 폭에 맞추기', enabled: shape !== null, action: { kind: 'table_fit_width', blockId: tableId } },
    ]
    return { ...item, children: [...children.slice(0, at), ...added, ...children.slice(at)] }
  })
}

/**
 * 셀 위 손잡이의 메뉴(1d-2) — 행이면 위 · 아래에 넣기 · 옮기기 · 복제 · 내용 지우기 · 지우기, 열이면 왼쪽 · 오른쪽으로 같은 것. 마지막 남은
 * 행 · 열의 지우기는 꺼 둔다(표를 지우는 것은 블록 지우기다). 표가 아니면 빈 목록.
 */
export function tableAxisMenuItems(state: EditorState, blockId: string, axis: 'row' | 'column', index: number): MenuItem[] {
  const shape = tableShape(state.doc, blockId)
  if (shape === null) return []
  const edit = (change: AnyTableEdit): BlockMenuAction => ({ kind: 'table_edit', blockId, change })
  if (axis === 'row') {
    return [
      { id: 'row:above', label: '위에 행 넣기', enabled: true, action: edit({ kind: 'add_row', at: index }) },
      { id: 'row:below', label: '아래에 행 넣기', enabled: true, action: edit({ kind: 'add_row', at: index + 1 }) },
      { id: 'row:up', label: '위로 옮기기', enabled: index > 0, action: edit({ kind: 'move_row', from: index, to: index - 1 }) },
      { id: 'row:down', label: '아래로 옮기기', enabled: index < shape.rows - 1, action: edit({ kind: 'move_row', from: index, to: index + 1 }) },
      { id: 'row:duplicate', label: '행 복제', enabled: true, action: edit({ kind: 'duplicate_row', index }) },
      { id: 'row:clear', label: '내용 지우기', enabled: true, action: edit({ kind: 'clear_row', index }) },
      { id: 'row:color', label: '색', enabled: true, children: axisColorItems(state, blockId, 'row', index) },
      { id: 'row:remove', label: '행 지우기', enabled: shape.rows > 1, action: edit({ kind: 'remove_row', index }) },
    ]
  }
  return [
    { id: 'column:left', label: '왼쪽에 열 넣기', enabled: true, action: edit({ kind: 'add_column', at: index }) },
    { id: 'column:right', label: '오른쪽에 열 넣기', enabled: true, action: edit({ kind: 'add_column', at: index + 1 }) },
    { id: 'column:move_left', label: '왼쪽으로 옮기기', enabled: index > 0, action: edit({ kind: 'move_column', from: index, to: index - 1 }) },
    { id: 'column:move_right', label: '오른쪽으로 옮기기', enabled: index < shape.columns - 1, action: edit({ kind: 'move_column', from: index, to: index + 1 }) },
    { id: 'column:duplicate', label: '열 복제', enabled: true, action: edit({ kind: 'duplicate_column', index }) },
    { id: 'column:clear', label: '내용 지우기', enabled: true, action: edit({ kind: 'clear_column', index }) },
    { id: 'column:color', label: '색', enabled: true, children: axisColorItems(state, blockId, 'column', index) },
    { id: 'column:remove', label: '열 지우기', enabled: shape.columns > 1, action: edit({ kind: 'remove_column', index }) },
  ]
}

/** 화면 낭독기 알림의 DOM 이벤트 — 편집기 DOM 에서 올려 보내고 `table-controls.tsx` 의 라이브 영역이 읽는다. `detail` 은 말. */
export const TABLE_ANNOUNCE_EVENT = 'blk-table-announce'

/** 옮긴 뒤 화면 낭독기에 알릴 말 — 옮기기가 아니면 null. */
export function tableMoveMessage(change: AnyTableEdit): string | null {
  if (change.kind === 'move_row') return `${change.to + 1}번째 행으로 옮겼습니다`
  if (change.kind === 'move_column') return `${change.to + 1}번째 열로 옮겼습니다`
  return null
}

/** 표의 행 id 들(차례대로) — 끌기가 끄는 행을 다시 찾는다. 표가 아니면 null. */
export function tableRowIds(doc: PmNode, blockId: string): string[] | null {
  const rect = wholeTable(doc, blockId)
  return rect === null ? null : childrenOf(rect.table).map((row) => attrString(row, 'rowId'))
}

// ── 폭 맞춤의 셈 ─────────────────────────────────────────────────────

/**
 * 열 폭을 `px`(본문 폭)에 맞춘다 — 지금의 비율을 지키며 열마다 정수 px · 합이 `px`. 폭이 하나도 없으면 똑같이 나누고, 일부만 null 이면 그
 * 열은 기본 폭(`DEFAULT_COLUMN_WIDTH_PX` — 고정 배치가 그리는 폭)으로 센다. 비율대로 내면 바닥(32px)보다 좁은 열은 바닥에 두고 남은 폭을
 * 나머지가 비율로 나눈다. 반올림으로 남은 px 는 마지막 열이 갖는다. 열이 너무 많아 바닥만으로 `px` 를 넘으면 모두 바닥이다(표가 가로로
 * 스크롤한다). 천장(1200)을 넘는 열은 천장이다(그러면 합이 `px` 보다 작다).
 */
export function fitWidthsToPx(raw: unknown, columns: number, px: number): ColumnWidths | null {
  if (!Number.isInteger(columns) || columns <= 0 || !Number.isFinite(px)) return null
  const total = Math.max(0, Math.floor(px))
  const clamp = (w: number): number => Math.min(Math.max(w, MIN_COLUMN_WIDTH_PX), MAX_COLUMN_WIDTH_PX)
  const fit = fitColumnWidths(raw, columns)
  const base: number[] = fit === null ? new Array<number>(columns).fill(1) : fit.map((w) => w ?? DEFAULT_COLUMN_WIDTH_PX)
  const floored = new Set<number>()
  const share = (i: number): number => {
    let weight = 0
    for (let j = 0; j < columns; j += 1) if (!floored.has(j)) weight += base[j]!
    return (base[i]! * (total - floored.size * MIN_COLUMN_WIDTH_PX)) / weight
  }
  for (;;) {
    const narrow = base.map((_, i) => i).filter((i) => !floored.has(i) && share(i) < MIN_COLUMN_WIDTH_PX)
    if (narrow.length === 0) break
    for (const i of narrow) floored.add(i)
  }
  const out = base.map((_, i) => (floored.has(i) ? MIN_COLUMN_WIDTH_PX : clamp(Math.floor(share(i)))))
  const rest = total - out.reduce((a, b) => a + b, 0)
  if (rest > 0) out[columns - 1] = clamp(out[columns - 1]! + rest)
  return out
}

// ── 옮기기 · 복제 · 지우기 ───────────────────────────────────────────

type Rect = TableRect & { readonly contentPos: number }

/** `items[from]` 을 `to` 로 옮긴 새 배열. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  return next
}

/** 옮긴 뒤 옛 자리 `index` 가 가는 자리. */
function movedIndex(index: number, from: number, to: number): number {
  return moved(Array.from({ length: Math.max(index, from, to) + 1 }, (_, i) => i), from, to).indexOf(index)
}

const childrenOf = (node: PmNode): PmNode[] => Array.from({ length: node.childCount }, (_, i) => node.child(i))

/**
 * 행 · 열 옮기기 — 행은 노드째(행 id · 행 속성 · 셀의 글), 열은 모든 행에서 같은 칸 · 열 폭도 따라간다. 머리 플래그는 자리의 것이라 그대로.
 * 캐럿이 표 안이면 그 셀을 따라간다.
 *
 * `prosemirror-tables` 의 `moveTableRow` 는 행의 속성(rowId · props)을 **자리에** 남겨 쓰지 않는다.
 */
function applyTableMove(tr: Transaction, rect: Rect, axis: 'row' | 'column', from: number, to: number): boolean {
  const { map, table, contentPos } = rect
  const length = axis === 'row' ? map.height : map.width
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || from < 0 || to < 0 || from >= length || to >= length) return false

  const selection = tr.selection
  const blockId = blockIdOf(tr.doc.resolve(contentPos).parent)
  const inside = (place: TableCellPlace | null): TableCellPlace | null => (place !== null && place.blockId === blockId ? place : null)
  const cellSelection = selection instanceof CellSelection ? { anchor: selection.$anchorCell, head: selection.$headCell } : null
  const anchor = inside(selection instanceof TextSelection ? cellPlaceAt(selection.$anchor) : null)
  const head = inside(selection instanceof TextSelection ? cellPlaceAt(selection.$head) : null)
  const cells = cellSelection === null ? null : [cellSelection.anchor, cellSelection.head].map(($cell) => inside(cellPlaceAt($cell.doc.resolve($cell.pos + 1))))

  if (axis === 'row') {
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const rows = moved(childrenOf(table), from, to).slice(lo, hi + 1)
    tr.replaceWith(rowPosAt(table, contentPos, lo), rowPosAt(table, contentPos, hi + 1), rows)
  } else {
    // 뒤 행부터 — 앞 자리가 밀리지 않는다.
    for (let r = map.height - 1; r >= 0; r -= 1) {
      const row = table.child(r)
      const pos = rowPosAt(table, contentPos, r)
      tr.replaceWith(pos + 1, pos + row.nodeSize - 1, moved(childrenOf(row), from, to))
    }
    reshapeColumns(tr, contentPos, map.width, <T,>(list: readonly (T | null)[]) => moved(list, from, to))
  }

  const next = tr.doc.nodeAt(contentPos)
  if (next === null) return false
  const posOf = (place: TableCellPlace): { cell: number; text: number } => {
    const row = axis === 'row' ? movedIndex(place.row, from, to) : place.row
    const column = axis === 'column' ? movedIndex(place.column, from, to) : place.column
    const nextMap = TableMap.get(next)
    const cell = contentPos + 1 + nextMap.map[row * nextMap.width + column]!
    return { cell, text: cell + 1 + place.offset }
  }
  if (anchor !== null && head !== null) tr.setSelection(TextSelection.create(tr.doc, posOf(anchor).text, posOf(head).text))
  else if (cells !== null && cells[0] && cells[1]) tr.setSelection(CellSelection.create(tr.doc, posOf(cells[0]).cell, posOf(cells[1]).cell))
  return true
}

/** 행 복제 — 바로 아래에 · 새 행 id · 셀의 글 그대로(블록 복제와 같이 — 코멘트는 문서 밖에 있어 따라오지 않는다). */
function duplicateRowAt(tr: Transaction, rect: Rect, index: number, newId: () => string): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= rect.map.height) return false
  const row = rect.table.child(index)
  const copy = row.type.create({ ...row.attrs, rowId: newId() }, row.content, row.marks)
  tr.insert(rowPosAt(rect.table, rect.contentPos, index + 1), copy)
  return true
}

/** 열 복제 — 바로 오른쪽에 · 폭도. */
function duplicateColumnAt(tr: Transaction, rect: Rect, index: number): boolean {
  const { map, table, contentPos } = rect
  if (!Number.isInteger(index) || index < 0 || index >= map.width) return false
  // 뒤 행부터 — 앞 자리가 밀리지 않는다.
  for (let r = map.height - 1; r >= 0; r -= 1) {
    const row = table.child(r)
    let pos = rowPosAt(table, contentPos, r) + 1
    for (let c = 0; c <= index; c += 1) pos += row.child(c).nodeSize
    const cell = row.child(index)
    tr.insert(pos, cell.type.create(cell.attrs, cell.content, cell.marks))
  }
  // 열 폭 · 열 색도 — 새 열은 원본과 같다.
  reshapeColumns(tr, contentPos, map.width, <T,>(list: readonly (T | null)[]) => [...list.slice(0, index + 1), list[index]!, ...list.slice(index + 1)])
  return true
}

/** 행 · 열의 셀에서 글만 비운다 — 비울 것이 없으면 false. */
function clearCells(tr: Transaction, rect: Rect, axis: 'row' | 'column', index: number): boolean {
  const { map, table, contentPos } = rect
  const length = axis === 'row' ? map.height : map.width
  if (!Number.isInteger(index) || index < 0 || index >= length) return false
  let cleared = false
  // 뒤 셀부터 — 앞 자리가 밀리지 않는다.
  for (let r = map.height - 1; r >= 0; r -= 1) {
    for (let c = map.width - 1; c >= 0; c -= 1) {
      if ((axis === 'row' ? r : c) !== index) continue
      const cellPos = contentPos + 1 + map.map[r * map.width + c]!
      const size = table.child(r).child(c).content.size
      if (size === 0) continue
      tr.delete(cellPos + 1, cellPos + 1 + size)
      cleared = true
    }
  }
  return cleared
}

const isStructureEdit = (change: AnyTableEdit): change is TableStructureEdit =>
  /^(move|duplicate|clear|fit)_/.test(change.kind)

/** 트랜잭션에 표 편집을(모든 종류) — 할 수 없으면 false 이고 아무것도 쓰지 않는다. */
export function applyTableStructureEdit(tr: Transaction, blockId: string, change: AnyTableEdit, newId: () => string = newBlockId): boolean {
  if (!isStructureEdit(change)) return applyTableEdit(tr, blockId, change as TableEdit, newId)
  const rect = wholeTable(tr.doc, blockId)
  if (rect === null) return false
  switch (change.kind) {
    case 'move_row':
      return applyTableMove(tr, rect, 'row', change.from, change.to)
    case 'move_column':
      return applyTableMove(tr, rect, 'column', change.from, change.to)
    case 'duplicate_row':
      return duplicateRowAt(tr, rect, change.index, newId)
    case 'duplicate_column':
      return duplicateColumnAt(tr, rect, change.index)
    case 'clear_row':
      return clearCells(tr, rect, 'row', change.index)
    case 'clear_column':
      return clearCells(tr, rect, 'column', change.index)
    case 'fit_width': {
      const current = fitColumnWidths(propsOf(rect.table)[COLUMN_WIDTHS_KEY], rect.map.width)
      const next = fitWidthsToPx(current, rect.map.width, change.px)
      if (next === null || JSON.stringify(next) === JSON.stringify(current)) return false
      writeColumnWidths(tr, rect.contentPos, next, true)
      return true
    }
  }
}

/**
 * 표 편집 명령(모든 종류) — 블록 id 와 자리로. 옮기기 · 복제 · 내용 지우기 · 폭 맞춤은 화면을 캐럿으로 굴리지 않고(손잡이를 끈 자리에
 * 머문다), 제안 모드는 구조 편집으로 막는다.
 */
export function editTableStructureCommand(blockId: string, change: AnyTableEdit, newId: () => string = newBlockId): Command {
  // 색(TB-2)도 옮기기처럼 — 화면을 굴리지 않고 캐럿을 적어 둔 셀로 되돌린다.
  if (!isStructureEdit(change) && change.kind !== 'row_color' && change.kind !== 'column_color') return editTableCommand(blockId, change, newId)
  return (state, dispatch) => {
    const tr = state.tr
    // 블록 메뉴에서 옮기면 적어 둔 셀로 캐럿을 되돌린다(열려 있는 동안 선택은 표 블록 통째였다).
    const remembered = isBlockSelection(state.selection) ? tableCaretCell(state, blockId) : null
    if (!applyTableStructureEdit(tr, blockId, change, newId)) return false
    if (remembered !== null && /^(move_|row_color|column_color)/.test(change.kind)) {
      const info = findContainerById(tr.doc, blockId)
      if (info) {
        const row = change.kind === 'move_row' ? movedIndex(remembered.row, change.from, change.to) : remembered.row
        const column = change.kind === 'move_column' ? movedIndex(remembered.column, change.from, change.to) : remembered.column
        tr.setSelection(TextSelection.create(tr.doc, cellTextPos(info.contentNode, info.contentPos, row, column) + remembered.offset))
      }
    }
    tr.setMeta(SUGGESTION_STRUCTURE_META, true)
    if (dispatch) dispatch(tr)
    return true
  }
}
