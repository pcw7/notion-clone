/**
 * 표의 행 · 열 옮기기 · 복제 · 내용 지우기 · 폭 맞춤 (TB-1 · F-01-18 · DOM · DB 없음)
 *
 *   ① ★ 옮기기 — 첫 · 끝 · 제자리 · 범위 밖 · 행 id · 행 속성 · 서식 · 멘션이 따라간다 · 머리는 자리의 것 · 열 폭이 따라간다 · 캐럿
 *   ② ★ 복제 · 내용 지우기
 *   ③ ★ 폭 맞춤의 셈 — 합이 정확하다 · 최소 32px · 남은 px 는 마지막 열
 *   ④ ★ 실행 취소 한 번 · 제안 모드는 막는다
 *   ⑤ ★ 메뉴 — 캐럿이 있던 셀 기준(블록 선택으로 바뀐 뒤에도)
 *   ⑥ ★ 동시 편집 — 다른 행의 글 · 같은 열을 다른 자리로
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Command, type Plugin } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'

import { COLUMN_WIDTHS_KEY, TABLE_CELLS_KEY } from '../block/table.ts'
import type { BlockType } from '../block/types.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { createBodyYDoc, readBodyYDoc } from '../collab/ydoc.ts'
import { resolveTextRangeAnchor, textRangeAnchor } from '../comment/anchor.ts'
import { bind, exchange, peer } from '../testing/collab-peers.ts'
import { findBlockIdFixes } from './block-id-plugin.ts'
import { BlockSelection } from './block-selection.ts'
import { blockMenuItems, type MenuItem } from './block-menu.ts'
import { validateDoc, type EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { setSuggestionMode, suggestionModePlugin, suggestTransaction } from './suggestion-mode.ts'
import { editTableStructureCommand as editTableCommand, fitWidthsToPx, tableAxisMenuItems, tableCaretCell, tableMoveMessage, withTableStructureItems } from './table-structure.ts'
import { tableCellMemoryPlugin, type AnyTableEdit as TableEdit } from './table.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const blk = (type: string, text = '', children: EditorBlock[] = [], properties: Record<string, unknown> = {}): EditorBlock => ({
  id: nextId(),
  type: type as BlockType,
  title: text === '' ? [] : [textRun(text)],
  properties,
  format: {},
  children,
})
const run_ = (cell: string | RichTextRun[]): RichTextRun[] => (typeof cell !== 'string' ? cell : cell === '' ? [] : [textRun(cell)])
const row = (...cells: (string | RichTextRun[])[]) => blk('table_row', '', [], { [TABLE_CELLS_KEY]: cells.map(run_) })
const table = (rows: EditorBlock[], properties: Record<string, unknown> = {}) => blk('table', '', rows, properties)

const stateOf = (blocks: EditorBlock[], plugins: Plugin[] = [tableCellMemoryPlugin()]) =>
  EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins })
const tableOf = (state: EditorState) => pmToDoc(state.doc).blocks.find((b) => b.type === 'table')!
const gridOf = (block: EditorBlock): string[][] =>
  (block.children ?? []).map((r) => ((r.properties?.[TABLE_CELLS_KEY] ?? []) as RichTextRun[][]).map((c) => toPlainText(c)))
const idsOf = (block: EditorBlock): string[] => (block.children ?? []).map((r) => r.id)
const widthsOf = (state: EditorState) => tableOf(state).properties?.[COLUMN_WIDTHS_KEY] ?? null

function run(state: EditorState, command: Command): { handled: boolean; state: EditorState; dispatched: number } {
  let next = state
  let dispatched = 0
  const handled = command(state, (tr) => {
    dispatched += 1
    next = state.apply(tr)
  })
  return { handled, state: next, dispatched }
}
const apply = (state: EditorState, id: string, change: TableEdit) => run(state, editTableCommand(id, change, nextId))

/** (행, 열) 셀 안 `offset` 의 자리. */
function textPos(state: EditorState, tableId: string, rowIndex: number, column: number, offset = 0): number {
  const info = findContainerById(state.doc, tableId)!
  let pos = info.contentPos + 1
  for (let r = 0; r < rowIndex; r += 1) pos += info.contentNode.child(r).nodeSize
  const rowNode = info.contentNode.child(rowIndex)
  pos += 1
  for (let c = 0; c < column; c += 1) pos += rowNode.child(c).nodeSize
  return pos + 1 + offset
}
const caret = (state: EditorState, id: string, r: number, c: number, offset = 0) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, textPos(state, id, r, c, offset))))
/** 캐럿 앞뒤의 셀 글과 셀 안 자리. */
const caretAt = (state: EditorState): [string, number] => [state.selection.$head.parent.textContent, state.selection.$head.parentOffset]

const bold: RichTextRun[] = [{ ...textRun('굵게'), annotations: { ...textRun('').annotations, bold: true } }]
const mention: RichTextRun[] = [
  { type: 'mention', mention: { type: 'page', page: { id: '11111111-1111-4111-8111-111111111111' } }, annotations: textRun('').annotations, plain_text: '페이지', href: null },
]
const setup = (properties: Record<string, unknown> = {}) => {
  const rows = [row('a', 'b', 'c'), row(bold, mention, 'f'), row('g', 'h', 'i')]
  Object.assign(rows[1]!, { properties: { ...rows[1]!.properties, future: 1 } })
  const t = table(rows, properties)
  return { t, state: stateOf([blk('paragraph', '앞'), t]) }
}
const A = ['a', 'b', 'c']
const B = ['굵게', '페이지', 'f']
const C = ['g', 'h', 'i']

describe('① 옮기기', () => {
  test('★ 행 — 첫 · 끝 · 사이 · 행 id · 행 속성 · 서식 · 멘션이 따라간다 · 트랜잭션 하나', () => {
    const { t, state } = setup({ has_column_header: true })
    const before = tableOf(state)
    const [ra, rb, rc] = idsOf(before)
    for (const [from, to, ids] of [
      [0, 2, [rb, rc, ra]],
      [2, 0, [rc, ra, rb]],
      [1, 0, [rb, ra, rc]],
      [1, 2, [ra, rc, rb]],
    ] as const) {
      const r = apply(state, t.id, { kind: 'move_row', from, to })
      assert.equal(r.handled, true)
      assert.equal(r.dispatched, 1)
      r.state.doc.check()
      const after = tableOf(r.state)
      assert.deepEqual(idsOf(after), ids, `${from}→${to}`)
      for (const moved of after.children!) assert.deepEqual(moved.properties, before.children!.find((o) => o.id === moved.id)!.properties)
      assert.deepEqual(after.properties, { has_column_header: true }, '머리 플래그는 자리의 것')
      assert.equal(findBlockIdFixes(r.state.doc).length, 0)
      assert.deepEqual(validateDoc(pmToDoc(r.state.doc)), [])
    }
  })

  test('★ 열 — 모든 행에서 같은 칸 · 폭이 따라간다 · 행 id 그대로', () => {
    const { t, state } = setup({ [COLUMN_WIDTHS_KEY]: [100, null, 300] })
    const ids = idsOf(tableOf(state))
    const r = apply(state, t.id, { kind: 'move_column', from: 0, to: 2 })
    assert.deepEqual(gridOf(tableOf(r.state)), [['b', 'c', 'a'], ['페이지', 'f', '굵게'], ['h', 'i', 'g']])
    assert.deepEqual(widthsOf(r.state), [null, 300, 100])
    assert.deepEqual(idsOf(tableOf(r.state)), ids)
    assert.deepEqual(tableOf(r.state).children![1]!.properties?.[TABLE_CELLS_KEY], [mention, [textRun('f')], bold])
    assert.equal(r.dispatched, 1)
    assert.deepEqual(widthsOf(apply(state, t.id, { kind: 'move_column', from: 2, to: 0 }).state), [300, 100, null])
    const plain = setup()
    assert.equal(COLUMN_WIDTHS_KEY in (tableOf(apply(plain.state, plain.t.id, { kind: 'move_column', from: 0, to: 1 }).state).properties ?? {}), false)
  })

  test('★ 제자리 · 범위 밖 · 정수가 아닌 자리는 아무것도 쓰지 않는다', () => {
    const { t, state } = setup()
    for (const kind of ['move_row', 'move_column'] as const) {
      for (const [from, to] of [[1, 1], [-1, 0], [0, 3], [3, 0], [0, 0.5]] as const) {
        const r = apply(state, t.id, { kind, from, to })
        assert.equal(r.handled, false, `${kind} ${from}→${to}`)
        assert.equal(r.dispatched, 0)
      }
    }
    assert.equal(apply(state, nextId(), { kind: 'move_row', from: 0, to: 1 }).handled, false, '없는 표')
  })

  test('★ 캐럿은 옮긴 셀 안의 제자리에 남는다 — 옮긴 행 · 밀린 행 · 열 · 표 밖', () => {
    const { t, state } = setup()
    const at = caret(state, t.id, 0, 1, 1)
    assert.deepEqual(caretAt(apply(at, t.id, { kind: 'move_row', from: 0, to: 2 }).state), ['b', 1])
    assert.deepEqual(caretAt(apply(at, t.id, { kind: 'move_row', from: 2, to: 0 }).state), ['b', 1])
    assert.deepEqual(caretAt(apply(at, t.id, { kind: 'move_column', from: 1, to: 0 }).state), ['b', 1])
    assert.deepEqual(caretAt(apply(at, t.id, { kind: 'move_column', from: 2, to: 0 }).state), ['b', 1])
    const outside = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
    assert.deepEqual(caretAt(apply(outside, t.id, { kind: 'move_row', from: 0, to: 2 }).state), ['앞', outside.selection.$head.parentOffset])
  })

  test('칸 선택(CellSelection)도 고른 칸을 따라간다', () => {
    const { t, state } = setup()
    const cellStart = (s: EditorState, r: number, c: number) => textPos(s, t.id, r, c) - 1
    const picked = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellStart(state, 0, 0), cellStart(state, 0, 1))))
    const moved = apply(picked, t.id, { kind: 'move_row', from: 0, to: 2 }).state
    assert.ok(moved.selection instanceof CellSelection)
    assert.equal(moved.selection.$anchorCell.pos, cellStart(moved, 2, 0))
    assert.equal(moved.selection.$headCell.pos, cellStart(moved, 2, 1))
  })

  test('알리는 말', () => {
    assert.equal(tableMoveMessage({ kind: 'move_row', from: 0, to: 1 }), '2번째 행으로 옮겼습니다')
    assert.equal(tableMoveMessage({ kind: 'move_column', from: 1, to: 0 }), '1번째 열로 옮겼습니다')
    assert.equal(tableMoveMessage({ kind: 'clear_row', index: 0 }), null)
  })
})

describe('② 복제 · 내용 지우기', () => {
  test('★ 행 복제 — 바로 아래 · 새 id · 셀의 글과 행 속성 그대로', () => {
    const { t, state } = setup({ has_row_header: true })
    const ids = idsOf(tableOf(state))
    const r = apply(state, t.id, { kind: 'duplicate_row', index: 1 })
    assert.equal(r.dispatched, 1)
    r.state.doc.check()
    const after = tableOf(r.state)
    assert.deepEqual(gridOf(after), [A, B, B, C])
    assert.equal(after.children![1]!.id, ids[1])
    assert.ok(!ids.includes(after.children![2]!.id), '사본은 새 id')
    assert.deepEqual(after.children![2]!.properties, after.children![1]!.properties)
    assert.equal(findBlockIdFixes(r.state.doc).length, 0)
    assert.deepEqual(gridOf(tableOf(apply(state, t.id, { kind: 'duplicate_row', index: 2 }).state)), [A, B, C, C], '마지막 행')
    assert.equal(apply(state, t.id, { kind: 'duplicate_row', index: 3 }).handled, false)
  })

  test('★ 열 복제 — 바로 오른쪽 · 폭도', () => {
    const { t, state } = setup({ [COLUMN_WIDTHS_KEY]: [100, null, 300] })
    const r = apply(state, t.id, { kind: 'duplicate_column', index: 2 })
    assert.deepEqual(gridOf(tableOf(r.state)), [['a', 'b', 'c', 'c'], ['굵게', '페이지', 'f', 'f'], ['g', 'h', 'i', 'i']])
    assert.deepEqual(widthsOf(r.state), [100, null, 300, 300])
    r.state.doc.check()
    assert.deepEqual(widthsOf(apply(state, t.id, { kind: 'duplicate_column', index: 0 }).state), [100, 100, null, 300])
    assert.equal(apply(state, t.id, { kind: 'duplicate_column', index: -1 }).handled, false)
  })

  test('★ 내용 지우기 — 그 행 · 열의 글만 · 행 id · 폭은 그대로 · 비어 있으면 하지 않는다', () => {
    const { t, state } = setup({ [COLUMN_WIDTHS_KEY]: [100, null, 300] })
    const ids = idsOf(tableOf(state))
    const rows = apply(state, t.id, { kind: 'clear_row', index: 1 })
    assert.equal(rows.dispatched, 1)
    assert.deepEqual(gridOf(tableOf(rows.state)), [A, ['', '', ''], C])
    assert.deepEqual(idsOf(tableOf(rows.state)), ids)
    assert.deepEqual(widthsOf(rows.state), [100, null, 300])
    assert.equal(apply(rows.state, t.id, { kind: 'clear_row', index: 1 }).handled, false, '비울 것이 없다')
    const columns = apply(state, t.id, { kind: 'clear_column', index: 1 })
    assert.deepEqual(gridOf(tableOf(columns.state)), [['a', '', 'c'], ['굵게', '', 'f'], ['g', '', 'i']])
    columns.state.doc.check()
    assert.equal(apply(state, t.id, { kind: 'clear_column', index: 3 }).handled, false)
  })
})

describe('③ 폭 맞춤의 셈', () => {
  const sum = (w: (number | null)[] | null) => (w ?? []).reduce<number>((a, b) => a + (b ?? 0), 0)

  test('★ 폭이 없으면 똑같이 · 남은 px 는 마지막 열', () => {
    assert.deepEqual(fitWidthsToPx(undefined, 3, 700), [233, 233, 234])
    assert.deepEqual(fitWidthsToPx(undefined, 1, 708), [708])
    assert.deepEqual(fitWidthsToPx(undefined, 4, 400.9), [100, 100, 100, 100])
  })

  test('★ 비율을 지킨다 · null 은 기본 폭(120)', () => {
    assert.deepEqual(fitWidthsToPx([100, 300], 2, 800), [200, 600])
    assert.deepEqual(fitWidthsToPx([240, null, null], 3, 720), [360, 180, 180])
    for (const px of [333, 511, 640, 708, 901]) assert.equal(sum(fitWidthsToPx([97, 211, null, 33], 4, px)), px, String(px))
  })

  test('★ 최소 32px — 좁은 열은 바닥에 두고 남은 폭을 나머지가 비율로', () => {
    const out = fitWidthsToPx([32, 600, 600], 3, 300)!
    assert.deepEqual(out, [32, 134, 134])
    assert.equal(sum(out), 300)
    assert.deepEqual(fitWidthsToPx(undefined, 5, 100), [32, 32, 32, 32, 32], '바닥만으로 넘치면 모두 바닥')
    assert.equal(fitWidthsToPx(undefined, 0, 300), null)
    assert.equal(fitWidthsToPx(undefined, 2, Number.NaN), null)
  })

  test('★ 명령 — 한 번 쓰고 · 같은 폭이면 하지 않는다', () => {
    const { t, state } = setup({ [COLUMN_WIDTHS_KEY]: [100, null, 300] })
    const r = apply(state, t.id, { kind: 'fit_width', px: 1040 })
    assert.equal(r.dispatched, 1)
    assert.deepEqual(widthsOf(r.state), [200, 240, 600])
    assert.equal(apply(r.state, t.id, { kind: 'fit_width', px: 1040 }).handled, false)
    assert.deepEqual(gridOf(tableOf(r.state)), [A, B, C])
  })
})

const ALL: TableEdit[] = [
  { kind: 'move_row', from: 0, to: 2 },
  { kind: 'move_column', from: 0, to: 2 },
  { kind: 'duplicate_row', index: 1 },
  { kind: 'duplicate_column', index: 1 },
  { kind: 'clear_row', index: 1 },
  { kind: 'clear_column', index: 1 },
  { kind: 'fit_width', px: 700 },
]

describe('④ 실행 취소 · 제안 모드', () => {
  test('★ 명령마다 실행 취소 한 번에 원래대로', () => {
    for (const change of ALL) {
      const { t } = setup({ [COLUMN_WIDTHS_KEY]: [100, null, 300] })
      const state = stateOf([blk('paragraph', '앞'), t], [history()])
      const r = apply(state, t.id, change)
      assert.equal(r.dispatched, 1, change.kind)
      let back = r.state
      assert.equal(undo(back, (tr) => void (back = back.apply(tr))), true)
      assert.ok(back.doc.eq(state.doc), change.kind)
    }
  })

  test('★ 제안 모드는 막는다 — 한 칸만 비우거나 한 칸만 다른 옮기기가 글 제안으로 새지 않는다', () => {
    const one = table([row('가', '')])
    const same = table([row('x'), row('y')])
    for (const [t, change] of [
      [one, { kind: 'clear_row', index: 0 }],
      [one, { kind: 'move_column', from: 0, to: 1 }],
      [same, { kind: 'clear_column', index: 0 }],
      [same, { kind: 'move_row', from: 0, to: 1 }],
      [same, { kind: 'duplicate_row', index: 0 }],
    ] as const) {
      let state = stateOf([t], [suggestionModePlugin()])
      state = state.apply(setSuggestionMode(state.tr, 'user-1'))
      let outcome: unknown = null
      editTableCommand(t.id, change, nextId)(state, (tr) => {
        outcome = suggestTransaction(state, tr)
      })
      assert.deepEqual(outcome, { blocked: 'structure' }, change.kind)
    }
  })
})

describe('⑤ 메뉴', () => {
  const tableMenu = (state: EditorState): readonly MenuItem[] =>
    withTableStructureItems(state, blockMenuItems(state, { isCollapsed: () => false })).find((i) => i.id === 'table')!.children!
  const moves = (items: readonly MenuItem[]) => items.filter((i) => i.id.startsWith('table:move_')).map((i) => [i.label, i.enabled])
  const select = (state: EditorState, id: string) => state.apply(state.tr.setSelection(BlockSelection.create(state.doc, findContainerById(state.doc, id)!.pos)))

  test('★ 블록 메뉴 — 캐럿이 있던 셀 기준 · 끝에서는 꺼진다 · 셀이 없으면 모두 꺼진다', () => {
    const { t, state } = setup()
    const from00 = select(caret(state, t.id, 0, 0), t.id)
    assert.deepEqual(moves(tableMenu(from00)), [['행을 위로 옮기기', false], ['행을 아래로 옮기기', true], ['열을 왼쪽으로 옮기기', false], ['열을 오른쪽으로 옮기기', true]])
    const from22 = select(caret(state, t.id, 2, 2), t.id)
    assert.deepEqual(moves(tableMenu(from22)), [['행을 위로 옮기기', true], ['행을 아래로 옮기기', false], ['열을 왼쪽으로 옮기기', true], ['열을 오른쪽으로 옮기기', false]])
    const cold = select(state, t.id)
    assert.deepEqual(moves(tableMenu(cold)).map((m) => m[1]), [false, false, false, false])
    // 밖으로 나갔다 오면 잊는다
    const left = select(caret(state, t.id, 1, 1), t.id)
    const out = left.apply(left.tr.setSelection(TextSelection.create(left.doc, 3)))
    assert.equal(tableCaretCell(select(out, t.id), t.id), null)
    assert.ok(tableMenu(cold).some((i) => i.id === 'table:fit_width' && i.enabled && i.label === '페이지 폭에 맞추기'))
  })

  test('★ 블록 메뉴로 옮기면 캐럿이 옮긴 셀로 돌아온다 — 다시 열어 잇따라 옮긴다', () => {
    const { t, state } = setup()
    const picked = select(caret(state, t.id, 0, 1, 1), t.id)
    const down = tableMenu(picked).find((i) => i.id === 'table:move_down')!
    assert.equal(down.action?.kind, 'table_edit')
    const first = apply(picked, t.id, (down.action as { change: TableEdit }).change).state
    assert.ok(first.selection instanceof TextSelection)
    assert.deepEqual(caretAt(first), ['b', 1])
    assert.equal(tableCaretCell(first, t.id)?.row, 1)
    const again = apply(select(first, t.id), t.id, { kind: 'move_row', from: 1, to: 2 }).state
    assert.deepEqual(gridOf(tableOf(again)), [B, C, A])
    assert.deepEqual(caretAt(again), ['b', 1])
  })

  test('★ 손잡이 메뉴 — 옮기기 · 복제 · 내용 지우기 · 끝에서는 꺼진다', () => {
    const { t, state } = setup()
    const labels = (axis: 'row' | 'column', index: number) => tableAxisMenuItems(state, t.id, axis, index).map((i) => `${i.label}${i.enabled ? '' : '(꺼짐)'}`)
    assert.deepEqual(labels('row', 0), ['위에 행 넣기', '아래에 행 넣기', '위로 옮기기(꺼짐)', '아래로 옮기기', '행 복제', '내용 지우기', '색', '행 지우기'])
    assert.deepEqual(labels('column', 2), ['왼쪽에 열 넣기', '오른쪽에 열 넣기', '왼쪽으로 옮기기', '오른쪽으로 옮기기(꺼짐)', '열 복제', '내용 지우기', '색', '열 지우기'])
  })
})

describe('⑥ 동시 편집', () => {
  const typeAt = (editor: ReturnType<typeof bind>, id: string, r: number, c: number, text: string) =>
    editor.dispatch(editor.state.tr.insertText(text, textPos(editor.state, id, r, c, 0)))
  const moveOn = (editor: ReturnType<typeof bind>, id: string, change: TableEdit) =>
    editTableCommand(id, change, nextId)(editor.state, (tr) => editor.dispatch(tr))
  const scene = (rows: EditorBlock[]) => {
    const t = table(rows)
    const base = createBodyYDoc({ blocks: [t] })
    const [a, b] = [peer(base, 1), peer(base, 2)]
    return { t, a, b, ea: bind(a), eb: bind(b) }
  }

  test('★ 한쪽이 행을 옮기고 한쪽이 옮긴 범위 밖의 행에 친다 — 둘 다 남는다', () => {
    const { t, a, b, ea, eb } = scene([row('a', 'b'), row('c', 'd'), row('e', 'f')])
    moveOn(ea, t.id, { kind: 'move_row', from: 0, to: 1 })
    typeAt(eb, t.id, 2, 0, '새')
    exchange(a, b)
    const read = readBodyYDoc(a, 'p')
    assert.deepEqual(gridOf(read.doc.blocks[0]!), [['c', 'd'], ['a', 'b'], ['새e', 'f']])
    assert.deepEqual(readBodyYDoc(b, 'p').doc, read.doc)
    assert.deepEqual(read.fixes, [])
  })

  test('한계 — 옮긴 범위 안의 다른 행에 친 글은 자리(Y 요소)에 남는다 · 두 화면은 같다', () => {
    // y-prosemirror 는 옮기기를 모른다 — 범위 안의 행 요소를 자리째 고쳐 쓴다(정본 [보강 TB-1] ⑧). 글은 잃지 않지만 다른 행에 붙는다.
    const { t, a, b, ea, eb } = scene([row('a', 'b'), row('c', 'd'), row('e', 'f')])
    moveOn(ea, t.id, { kind: 'move_row', from: 0, to: 2 })
    typeAt(eb, t.id, 1, 0, '새')
    exchange(a, b)
    const read = readBodyYDoc(a, 'p')
    assert.deepEqual(readBodyYDoc(b, 'p').doc, read.doc, '두 화면의 격자가 같다')
    const grid = gridOf(read.doc.blocks[0]!)
    assert.equal(grid.length, 3)
    assert.ok(grid.every((cells) => cells.length === 2), JSON.stringify(grid))
    assert.ok(grid.flat().join('').includes('새'), `친 글이 남는다: ${JSON.stringify(grid)}`)
    assert.ok(grid[1]![0]!.includes('새'), `친 글은 그 자리(2번째 행)에 남는다: ${JSON.stringify(grid)}`)
  })

  test('블록 옮기기도 같은 한계다 — 옮긴 문단들 사이에 친 글은 자리에 남는다', () => {
    const blocks = [blk('paragraph', 'a'), blk('paragraph', 'c'), blk('paragraph', 'e')]
    const base = createBodyYDoc({ blocks })
    const [a, b] = [peer(base, 1), peer(base, 2)]
    const [ea, eb] = [bind(a), bind(b)]
    const first = findContainerById(ea.state.doc, blocks[0]!.id)!
    const last = findContainerById(ea.state.doc, blocks[2]!.id)!
    const tr = ea.state.tr.delete(first.pos, first.pos + first.node.nodeSize)
    ea.dispatch(tr.insert(tr.mapping.map(last.pos + last.node.nodeSize), first.node))
    eb.dispatch(eb.state.tr.insertText('새', findContainerById(eb.state.doc, blocks[1]!.id)!.pos + 2))
    exchange(a, b)
    const texts = readBodyYDoc(a, 'p').doc.blocks.map((block) => toPlainText(block.title))
    assert.ok(texts[1]!.includes('새'), `친 글은 2번째 자리에 남는다: ${JSON.stringify(texts)}`)
  })

  test('한계 — 옮긴 행의 글자 범위 코멘트 앵커는 글자를 따라가지 않는다', () => {
    const t = table([row('앵커글', ''), row('다른', ''), row('셋째', '')])
    const ydoc = createBodyYDoc({ blocks: [t] })
    const editor = bind(ydoc)
    const info = findContainerById(editor.state.doc, t.id)!
    // 앵커의 자리는 블록 내용의 첫 칸부터 센다.
    const start = textPos(editor.state, t.id, 0, 0) - (info.contentPos + 1)
    const anchor = textRangeAnchor(ydoc, t.id, start, start + 3)!
    assert.equal(resolveTextRangeAnchor(ydoc, t.id, anchor)?.text, '앵커글')
    moveOn(editor, t.id, { kind: 'move_row', from: 0, to: 2 })
    assert.notEqual(resolveTextRangeAnchor(ydoc, t.id, anchor)?.text ?? null, '앵커글')
  })

  test('★ 둘이 같은 열을 다른 자리로 옮겨도 격자가 깨지지 않는다 — 행마다 칸 수가 같고 두 화면이 같다', () => {
    const { t, a, b, ea, eb } = scene([row('a', 'b', 'c'), row('d', 'e', 'f')])
    moveOn(ea, t.id, { kind: 'move_column', from: 0, to: 1 })
    moveOn(eb, t.id, { kind: 'move_column', from: 0, to: 2 })
    exchange(a, b)
    const read = readBodyYDoc(a, 'p')
    const grid = gridOf(read.doc.blocks[0]!)
    assert.equal(grid.length, 2)
    assert.ok(grid.every((cells) => cells.length === grid[0]!.length), JSON.stringify(grid))
    assert.deepEqual(readBodyYDoc(b, 'p').doc, read.doc)
  })
})
