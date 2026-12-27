/**
 * 심플 테이블의 편집 — `/표` · 셀 안의 키 (Phase 2 1d-1 · F-01-18 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 심플 테이블 · 01-block-editor.md F-01-18
 *
 * 표는 블록 하나다 — 행 · 셀은 그 내용 노드 안의 노드다(`schema.ts`). 그래서 캐럿이 셀 안이어도 `containerAt` 은 표의 컨테이너를
 * 돌려주고, 블록을 다루는 명령(병합 · 분할 · 들여쓰기 · 바꾸기)은 셀 안에서 아무것도 하지 않는다(`inTableCell` 으로 물러선다 —
 * `commands.ts`). 셀 안의 키는 이 파일이 먼저 받는다(키맵의 앞자리).
 *
 *   · `/표` — 쳐 둔 `/쿼리` 를 지우고, 지금 블록이 빈 문단(자식 없음)이면 그 자리를 표로 바꾸고(블록 id 그대로 — `/수식` 과 같다)
 *     아니면 그 뒤에 넣는다. 크기는 `NEW_TABLE_COLUMNS` × `NEW_TABLE_ROWS` · 캐럿은 첫 셀
 *   · Tab — 다음 셀. 마지막 셀이면 행을 더하고 그 첫 셀(F-01-18 시나리오 3 · 노션 같은 동작)
 *   · Shift+Tab — 앞 셀. 첫 셀이면 그대로(내어쓰기로 새지 않는다)
 *   · Enter — 아래 셀(노션: *"Return moves to the next row"*). 마지막 행이면 표를 나간다 — 바로 뒤가 빈 문단이면 그리로, 아니면
 *     빈 문단을 만들어 그리로
 *   · Shift+Enter — 셀 안의 줄바꿈(글자 `\n` — 문단의 Shift+Enter 와 같다)
 *   · 셀 맨 앞의 Backspace · 맨 끝의 Delete — 키를 삼킨다(셀 경계를 넘어 지우거나 병합하지 않는다)
 *
 * 행 · 열 · 머리(1d-2) — `editTableCommand` 하나가 블록 id 와 자리로 고친다(캐럿이 어디 있든). 화면의 손잡이(`table-controls.tsx`) ·
 * 블록 메뉴의 '표' 가 부른다. 새 행은 곧바로 id 를 받는다 · 마지막 남은 행 · 열은 지우지 않는다(표를 지우는 것은 블록 지우기다) ·
 * 머리 플래그는 켜면 `true` · 끄면 키를 지운다(정화와 같은 모양).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Selection, type Transaction } from '@tiptap/pm/state'
import { addColumn, addRow, CellSelection, goToNextCell, isInTable, removeColumn, removeRow, selectedRect, TableMap, type TableRect } from '@tiptap/pm/tables'

import {
  COLUMN_HEADER_KEY,
  COLUMN_COLORS_KEY,
  COLUMN_WIDTHS_KEY,
  fitColumnColors,
  insertColumnSlot,
  removeColumnSlot,
  reshapeColumnProps,
  ROW_COLOR_KEY,
  tableColorOf,
  fitColumnWidths,
  NEW_TABLE_COLUMNS,
  NEW_TABLE_ROWS,
  ROW_HEADER_KEY,
  withColumnList,
  type ColumnReshape,
  type ColumnWidths,
} from '../block/table.ts'
import type { Color } from '../contracts/rich-text.ts'
import { isBlockSelection } from './block-selection.ts'
import { newBlockId } from './pm-adapter.ts'
import { containerAt, findContainerById, inTableCell } from './pm-blocks.ts'
import { blockSchema, TABLE_CELL_NODE, TABLE_NODE, TABLE_ROW_NODE } from './schema.ts'
import { closeSlashMenu, slashMenuState } from './slash-menu.ts'

const { blockContainer: CONTAINER, paragraph: PARAGRAPH } = blockSchema.nodes
const { [TABLE_NODE]: TABLE, [TABLE_ROW_NODE]: ROW, [TABLE_CELL_NODE]: CELL } = blockSchema.nodes

/** 빈 표의 내용 노드 — `columns` × `rows` 의 빈 셀. 행 id 는 새로. */
export function emptyTableNode(columns: number, rows: number, newId: () => string = newBlockId): PmNode {
  return TABLE!.create(
    { props: {}, format: {} },
    Array.from({ length: rows }, () => ROW!.create({ rowId: newId(), props: {} }, Array.from({ length: columns }, () => CELL!.create()))),
  )
}

/** 표의 내용 노드가 `contentPos` 에 있을 때 (행, 열) 셀의 글자 자리(셀 안 첫 칸). */
export function cellTextPos(table: PmNode, contentPos: number, row: number, column: number): number {
  const map = TableMap.get(table)
  return contentPos + 1 + map.map[row * map.width + column]! + 1
}

/**
 * 그 블록 자리에 표를 — 빈 문단(자식 없음)이면 그 블록을 표로 바꾸고(id 그대로), 아니면 그 뒤에 새 블록으로. 캐럿은 첫 셀. 블록이
 * 없으면 false.
 */
export function insertTableAt(tr: Transaction, blockId: string, newId: () => string = newBlockId): boolean {
  const info = findContainerById(tr.doc, blockId)
  if (!info) return false
  const table = emptyTableNode(NEW_TABLE_COLUMNS, NEW_TABLE_ROWS, newId)
  const blank = info.contentNode.type === PARAGRAPH && info.contentNode.content.size === 0 && info.groupNode === null
  let contentPos: number
  if (blank) {
    tr.replaceWith(info.contentPos, info.contentPos + info.contentNode.nodeSize, table)
    contentPos = info.contentPos
  } else {
    const at = info.pos + info.node.nodeSize
    tr.insert(at, CONTAINER!.create({ blockId: newId() }, [table]))
    contentPos = at + 1
  }
  tr.setSelection(TextSelection.create(tr.doc, cellTextPos(table, contentPos, 0, 0)))
  return true
}

/** `/표` — 쳐 둔 `/쿼리` 를 지우고 표를. 메뉴가 닫혀 있으면 false. */
export function runTableSlashCommand(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  newId: () => string = newBlockId,
): boolean {
  const menu = slashMenuState(state)
  if (!menu.active) return false
  const info = containerAt(state.selection.$from)
  if (!info) return false
  if (!dispatch) return true
  const tr = state.tr.delete(menu.from, state.selection.head)
  closeSlashMenu(tr)
  if (!insertTableAt(tr, info.id, newId)) return false
  dispatch(tr.scrollIntoView())
  return true
}

// ── 행 · 열 · 머리(1d-2) ─────────────────────────────────────────────

/** 표를 고치는 한 가지 — 자리는 0 부터. 넣기의 `at` 은 그 앞에 넣을 자리(행 수 · 열 수면 끝). */
export type TableEdit =
  | { readonly kind: 'add_row'; readonly at: number }
  | { readonly kind: 'add_column'; readonly at: number }
  | { readonly kind: 'remove_row'; readonly index: number }
  | { readonly kind: 'remove_column'; readonly index: number }
  | { readonly kind: 'header'; readonly key: typeof COLUMN_HEADER_KEY | typeof ROW_HEADER_KEY; readonly on: boolean }
  | { readonly kind: 'column_widths'; readonly widths: readonly (number | null)[] }
  /** 행 · 열의 색(TB-2) — `default` 면 지운다. */
  | { readonly kind: 'row_color'; readonly index: number; readonly color: Color }
  | { readonly kind: 'column_color'; readonly index: number; readonly color: Color }

/** 옮기기 · 복제 · 내용 지우기 · 폭 맞춤(TB-1) — 명령은 늦게 받는 `table-structure.ts`. */
export type TableStructureEdit =
  /** 옮기기 — `to` 는 옮긴 뒤의 자리(0 부터). */
  | { readonly kind: 'move_row'; readonly from: number; readonly to: number }
  | { readonly kind: 'move_column'; readonly from: number; readonly to: number }
  /** 복제 — 바로 아래 · 오른쪽에. */
  | { readonly kind: 'duplicate_row'; readonly index: number }
  | { readonly kind: 'duplicate_column'; readonly index: number }
  /** 내용 지우기 — 셀의 글만. 행 · 열 · 폭은 그대로. */
  | { readonly kind: 'clear_row'; readonly index: number }
  | { readonly kind: 'clear_column'; readonly index: number }
  /** 열 폭을 본문 폭 `px` 에 맞춘다 — 폭은 화면이 잰다. 모드가 아니라 한 번 쓰는 것이다. */
  | { readonly kind: 'fit_width'; readonly px: number }

/** 블록 메뉴 · 손잡이가 말하는 편집 전부. */
export type AnyTableEdit = TableEdit | TableStructureEdit

/** 표 블록 전체의 사각 — prosemirror-tables 의 저수준 함수(`addRow` …)가 받는 모양. 표가 아니면 null. */
export function wholeTable(doc: PmNode, blockId: string): (TableRect & { readonly contentPos: number }) | null {
  const info = findContainerById(doc, blockId)
  if (!info || info.contentNode.type !== TABLE) return null
  const map = TableMap.get(info.contentNode)
  return { map, table: info.contentNode, tableStart: info.contentPos + 1, left: 0, top: 0, right: map.width, bottom: map.height, contentPos: info.contentPos }
}

/** 표의 `index` 번째 행 노드의 자리. */
export function rowPosAt(table: PmNode, contentPos: number, index: number): number {
  let pos = contentPos + 1
  for (let i = 0; i < index; i += 1) pos += table.child(i).nodeSize
  return pos
}

export function propsOf(table: PmNode): Record<string, unknown> {
  return (table.attrs.props ?? {}) as Record<string, unknown>
}

/**
 * 표 노드(`contentPos`)의 속성에 열 폭을 쓴다 — 키가 이미 없고 쓸 것도 없으면(`force` 가 아니면) 건드리지 않는다(폭 없는 표에 헛 스텝을
 * 만들지 않는다). 모두 null 이면 키를 뺀다.
 */
export function writeColumnWidths(tr: Transaction, contentPos: number, widths: ColumnWidths | null, force = false): void {
  const table = tr.doc.nodeAt(contentPos)
  if (table === null) return
  const props = propsOf(table)
  if (!force && !(COLUMN_WIDTHS_KEY in props) && widths === null) return
  tr.setNodeMarkup(contentPos, undefined, { ...table.attrs, props: withColumnList(props, COLUMN_WIDTHS_KEY, widths) })
}

/** 열을 넣고 · 지우고 · 옮긴 뒤 — 열 폭 · 열 색이 함께 열을 따라간다(TB-2). `columns` 는 바꾸기 전의 열 수. 키가 없는 표에는 아무것도 쓰지 않는다. */
export function reshapeColumns(tr: Transaction, contentPos: number, columns: number, reshape: ColumnReshape): void {
  const table = tr.doc.nodeAt(contentPos)
  if (table === null) return
  const props = propsOf(table)
  const next = reshapeColumnProps(props, columns, reshape)
  if (next !== props) tr.setNodeMarkup(contentPos, undefined, { ...table.attrs, props: next })
}

// ── 캐럿이 있던 셀(TB-1) ─────────────────────────────────────────────

/**
 * 블록 메뉴는 열리며 선택을 표 블록 통째(`BlockSelection`)로 바꿔 캐럿이 있던 셀을 잊는다 — 블록 선택이 아니었던 마지막 선택을 적어 둔다.
 * 선택은 제 문서를 들고 있어 그 셀(행 id · 열)은 `table-structure.ts` 가 필요할 때 읽는다(첫 JS 에는 이만큼만 싣는다).
 */
export const tableCellKey = new PluginKey<Selection>('table-cell-memory')

export function tableCellMemoryPlugin(): Plugin<Selection> {
  return new Plugin<Selection>({
    key: tableCellKey,
    state: {
      init: (_config, state) => state.selection,
      apply: (_tr, value, _old, state) => (isBlockSelection(state.selection) ? value : state.selection),
    },
  })
}

/** 트랜잭션에 표 편집을 — 할 수 없으면(자리 밖 · 마지막 행 · 열 · 표가 아님) false 이고 아무것도 쓰지 않는다. */
export function applyTableEdit(tr: Transaction, blockId: string, change: TableEdit, newId: () => string = newBlockId): boolean {
  const rect = wholeTable(tr.doc, blockId)
  if (rect === null) return false
  const { map } = rect
  switch (change.kind) {
    case 'add_row': {
      if (change.at < 0 || change.at > map.height) return false
      addRow(tr, rect, change.at)
      // 새 행은 곧바로 id 를 받는다 — 찍기 플러그인을 기다리지 않는다(협업 · 검사가 같은 id 를 본다).
      const table = tr.doc.nodeAt(rect.contentPos)
      if (table === null) return false
      const pos = rowPosAt(table, rect.contentPos, change.at)
      tr.setNodeMarkup(pos, undefined, { ...table.child(change.at).attrs, rowId: newId() })
      return true
    }
    case 'add_column': {
      if (change.at < 0 || change.at > map.width) return false
      addColumn(tr, rect, change.at)
      // 열 폭(TW-1) — 넣은 열은 null(기본 폭) · 나머지 폭은 자기 열을 따라간다. 같은 트랜잭션이라 undo 한 번에 함께 돌아온다.
      reshapeColumns(tr, rect.contentPos, map.width, insertColumnSlot(change.at))
      return true
    }
    case 'remove_row':
      if (map.height <= 1 || change.index < 0 || change.index >= map.height) return false
      removeRow(tr, rect, change.index)
      return true
    case 'remove_column': {
      if (map.width <= 1 || change.index < 0 || change.index >= map.width) return false
      removeColumn(tr, rect, change.index)
      reshapeColumns(tr, rect.contentPos, map.width, removeColumnSlot(change.index))
      return true
    }
    case 'column_widths': {
      // 끌기가 끝났을 때(놓을 때 한 번 · TW-1) — 열 수에 맞추고 범위를 지킨다. 바뀐 것이 없으면 아무것도 쓰지 않는다.
      const next = fitColumnWidths(change.widths, map.width)
      const current = fitColumnWidths(propsOf(rect.table)[COLUMN_WIDTHS_KEY], map.width)
      if (JSON.stringify(next) === JSON.stringify(current)) return false
      writeColumnWidths(tr, rect.contentPos, next, true)
      return true
    }
    case 'row_color': {
      if (change.index < 0 || change.index >= map.height) return false
      const row = rect.table.child(change.index)
      const props = { ...(row.attrs.props as Record<string, unknown>) }
      const next = tableColorOf(change.color)
      if (tableColorOf(props[ROW_COLOR_KEY]) === next) return false
      if (next === null) delete props[ROW_COLOR_KEY]
      else props[ROW_COLOR_KEY] = next
      tr.setNodeMarkup(rowPosAt(rect.table, rect.contentPos, change.index), undefined, { ...row.attrs, props })
      return true
    }
    case 'column_color': {
      if (change.index < 0 || change.index >= map.width) return false
      const colors = fitColumnColors(propsOf(rect.table)[COLUMN_COLORS_KEY], map.width) ?? Array.from({ length: map.width }, () => null)
      const next = tableColorOf(change.color)
      if (colors[change.index] === next) return false
      colors[change.index] = next
      tr.setNodeMarkup(rect.contentPos, undefined, { ...rect.table.attrs, props: withColumnList(propsOf(rect.table), COLUMN_COLORS_KEY, colors) })
      return true
    }
    case 'header': {
      const props = { ...((rect.table.attrs.props ?? {}) as Record<string, unknown>) }
      if ((props[change.key] === true) === change.on) return false
      if (change.on) props[change.key] = true
      else delete props[change.key]
      tr.setNodeMarkup(rect.contentPos, undefined, { ...rect.table.attrs, props })
      return true
    }
  }
}

/** 표 편집 명령 — 블록 id 와 자리로(캐럿이 어디 있든). */
export function editTableCommand(blockId: string, change: TableEdit, newId: () => string = newBlockId): Command {
  return (state, dispatch) => {
    const tr = state.tr
    if (!applyTableEdit(tr, blockId, change, newId)) return false
    if (dispatch) dispatch(tr.scrollIntoView())
    return true
  }
}

/** 표의 크기 · 머리 플래그 — 메뉴가 켜짐을 정한다. 표가 아니면 null. */
export function tableShape(
  doc: PmNode,
  blockId: string,
): { rows: number; columns: number; columnHeader: boolean; rowHeader: boolean; columnWidths: ColumnWidths | null } | null {
  const rect = wholeTable(doc, blockId)
  if (rect === null) return null
  const props = (rect.table.attrs.props ?? {}) as Record<string, unknown>
  return {
    rows: rect.map.height,
    columns: rect.map.width,
    columnHeader: props[COLUMN_HEADER_KEY] === true,
    rowHeader: props[ROW_HEADER_KEY] === true,
    columnWidths: fitColumnWidths(props[COLUMN_WIDTHS_KEY], rect.map.width),
  }
}

/** Tab · Shift+Tab — 옆 셀. 마지막 셀의 Tab 은 행을 더하고 그 첫 셀, 첫 셀의 Shift+Tab 은 키만 삼킨다. 표 밖이면 false. */
export function tableTabCommand(direction: 1 | -1, newId: () => string = newBlockId): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false
    if (goToNextCell(direction)(state, dispatch)) return true
    if (direction === -1) return true
    if (!dispatch) return true
    const info = containerAt(state.selection.$from)
    if (!info) return true
    const rect = selectedRect(state)
    const tr = state.tr
    if (!applyTableEdit(tr, info.id, { kind: 'add_row', at: rect.bottom }, newId)) return true
    const table = tr.doc.nodeAt(info.contentPos)
    if (table === null) return true
    tr.setSelection(TextSelection.create(tr.doc, cellTextPos(table, info.contentPos, rect.bottom, 0)))
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Enter — 아래 셀의 끝. 마지막 행이면 표 뒤의 빈 문단으로(없으면 만든다). 셀 밖이면 false. */
export function tableEnterCommand(newId: () => string = newBlockId): Command {
  return (state, dispatch) => {
    if (!inTableCell(state.selection.$from) || !state.selection.$from.sameParent(state.selection.$to)) return false
    if (!dispatch) return true
    const rect = selectedRect(state)
    const tr = state.tr
    if (!state.selection.empty) tr.deleteSelection()
    if (rect.bottom < rect.map.height) {
      const below = tr.mapping.map(rect.tableStart + rect.map.map[rect.bottom * rect.map.width + rect.left]!)
      const cell = tr.doc.nodeAt(below)
      if (cell === null) return true
      tr.setSelection(TextSelection.create(tr.doc, below + cell.nodeSize - 1))
      dispatch(tr.scrollIntoView())
      return true
    }
    const info = containerAt(tr.selection.$from)
    if (!info) return true
    const after = info.pos + info.node.nodeSize
    const next = tr.doc.nodeAt(after)
    const nextIsBlank = next?.type === CONTAINER && next.childCount === 1 && next.firstChild?.type === PARAGRAPH && next.firstChild.content.size === 0
    if (!nextIsBlank) tr.insert(after, CONTAINER!.create({ blockId: newId() }, [PARAGRAPH!.create({ props: {}, format: {} })]))
    tr.setSelection(TextSelection.create(tr.doc, after + 2))
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Shift+Enter — 셀 안의 줄바꿈. 셀 밖이면 false. */
export function tableSoftBreakCommand(): Command {
  return (state, dispatch) => {
    if (!inTableCell(state.selection.$from) || !state.selection.$from.sameParent(state.selection.$to)) return false
    if (dispatch) dispatch(state.tr.insertText('\n').scrollIntoView())
    return true
  }
}

/**
 * 채우기 — `Mod+D`(아래로) · `Mod+R`(오른쪽으로) (KS-2 · F-12-01). **칸 선택(`CellSelection`)일 때만** — 그 밖은 false 라 키가 원래 일로 간다
 * (`Mod+D` 는 블록 복제). 고른 사각의 첫 행(아래로) · 첫 열(오른쪽으로) 칸의 내용을 나머지 칸에 복사한다 — 서식 · 인라인 원자 그대로.
 * 한 트랜잭션이라 undo 한 번으로 돌아온다. 고른 것이 한 줄뿐이면 채울 곳이 없어 키만 먹는다(`Mod+R` 이 새로고침이 되지 않게).
 */
export function tableFillCommand(direction: 'down' | 'right'): Command {
  return (state, dispatch) => {
    if (!(state.selection instanceof CellSelection)) return false
    if (!dispatch) return true
    const rect = selectedRect(state)
    const { map, tableStart, left, right, top, bottom } = rect
    const at = (row: number, column: number): number => tableStart + map.map[row * map.width + column]!
    const edits: { readonly from: number; readonly to: number; readonly content: PmNode['content'] }[] = []
    for (let row = top; row < bottom; row += 1) {
      for (let column = left; column < right; column += 1) {
        if (direction === 'down' ? row === top : column === left) continue
        const sourcePos = direction === 'down' ? at(top, column) : at(row, left)
        const targetPos = at(row, column)
        if (sourcePos === targetPos) continue // 병합된 칸이 겹친다
        const source = state.doc.nodeAt(sourcePos)
        const target = state.doc.nodeAt(targetPos)
        if (source === null || target === null || source.content.eq(target.content)) continue
        edits.push({ from: targetPos + 1, to: targetPos + 1 + target.content.size, content: source.content })
      }
    }
    if (edits.length === 0) return true
    const tr = state.tr
    // 뒤에서부터 — 앞 칸의 길이가 바뀌어도 뒤 칸의 자리가 밀리지 않는다.
    for (const edit of edits.sort((a, b) => b.from - a.from)) tr.replaceWith(edit.from, edit.to, edit.content)
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** 셀 맨 앞의 Backspace(`-1`) · 맨 끝의 Delete(`1`) — 키를 삼킨다. 그 밖(셀 안의 글자 지우기)은 false — 기본 동작으로. */
export function tableEdgeDeleteCommand(direction: 1 | -1): Command {
  return (state) => {
    const { $from, empty } = state.selection
    if (!empty || !inTableCell($from)) return false
    return direction === -1 ? $from.parentOffset === 0 : $from.parentOffset === $from.parent.content.size
  }
}
