/**
 * 표의 행 · 열 색 (TB-2 · F-01-18 · F-01-21 · DOM · DB 없음)
 *
 *   ① ★ 겹침 규칙 · 정화 · 정규화
 *   ② ★ 명령 — 한 트랜잭션 · 실행 취소 한 번 · 같은 색이면 안 씀 · 기본이면 키가 없다 · 제안 모드는 막는다
 *   ③ ★ 열 넣기 · 지우기 · 옮기기 · 복제 — 열 색이 따라간다 · 행 색은 행과 함께
 *   ④ ★ 장식 — 색이 있는 칸만 · 색 없는 문서는 0 · 고친 뒤에도 문서를 처음부터 센 것과 같다
 *   ⑤ ★ 메뉴 — 블록의 '색' 과 같은 목록 · 지금 색 표시 · 둘째 하위 메뉴의 키
 *   ⑥ ★ 동시 편집 · 내보내기 · 복사
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Command, type Plugin } from '@tiptap/pm/state'
import { addColumnAfter } from '@tiptap/pm/tables'

import { sanitizeBlockAttrs } from '../block/props.ts'
import { cellColorOf, COLUMN_COLORS_KEY, COLUMN_WIDTHS_KEY, ROW_COLOR_KEY, TABLE_CELLS_KEY } from '../block/table.ts'
import type { BlockType } from '../block/types.ts'
import { COLORS, textRun, type Color, type RichTextRun } from '../contracts/rich-text.ts'
import { createBodyYDoc, readBodyYDoc } from '../collab/ydoc.ts'
import { CELL_COLOR_HEX, pageToHtml } from '../export/html.ts'
import { bind, exchange, peer } from '../testing/collab-peers.ts'
import { BlockSelection } from './block-selection.ts'
import { blockMenuItems, navigateMenu, type MenuItem } from './block-menu.ts'
import { clipboardJson, parseClipboardBlocks } from './block-clipboard.ts'
import { validateDoc, type EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { setSuggestionMode, suggestionModePlugin, suggestTransaction } from './suggestion-mode.ts'
import { tableColorsKey, tableColorsPlugin } from './table-colors.ts'
import { editTableStructureCommand, tableAxisMenuItems, withTableStructureItems } from './table-structure.ts'
import { tableCellMemoryPlugin, type AnyTableEdit } from './table.ts'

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
const row = (cells: string[], color?: string) =>
  blk('table_row', '', [], { [TABLE_CELLS_KEY]: cells.map((c): RichTextRun[] => (c === '' ? [] : [textRun(c)])), ...(color === undefined ? {} : { [ROW_COLOR_KEY]: color }) })
const table = (rows: EditorBlock[], properties: Record<string, unknown> = {}) => blk('table', '', rows, properties)

const stateOf = (blocks: EditorBlock[], plugins: Plugin[] = [tableCellMemoryPlugin(), tableColorsPlugin()]) =>
  EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins })
const tableOf = (state: EditorState) => pmToDoc(state.doc).blocks.find((b) => b.type === 'table')!
const columnColorsOf = (state: EditorState) => tableOf(state).properties?.[COLUMN_COLORS_KEY] ?? null
const rowColorsOf = (state: EditorState) => (tableOf(state).children ?? []).map((r) => r.properties?.[ROW_COLOR_KEY] ?? null)

function run(state: EditorState, command: Command): { handled: boolean; state: EditorState; dispatched: number } {
  let next = state
  let dispatched = 0
  const handled = command(state, (tr) => {
    dispatched += 1
    next = state.apply(tr)
  })
  return { handled, state: next, dispatched }
}
const apply = (state: EditorState, id: string, change: AnyTableEdit) => run(state, editTableStructureCommand(id, change, nextId))

/** 칸마다의 장식 — `행:열 글자색/바탕색`. */
function painted(state: EditorState): string[] {
  const found = tableColorsKey.getState(state)!.find()
  return found
    .map((d) => {
      const $pos = state.doc.resolve(d.from)
      const attrs = (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs
      return `${$pos.index($pos.depth - 1)}:${$pos.index()} ${attrs['data-cell-text'] ?? '-'}/${attrs['data-cell-bg'] ?? '-'}`
    })
    .sort()
}

/** 처음부터 센 장식 — 고친 뒤의 것과 같아야 한다. */
const fresh = (state: EditorState): string[] => painted(EditorState.create({ schema: blockSchema, doc: state.doc, plugins: [tableColorsPlugin()] }))

describe('① 규칙 · 정화 · 정규화', () => {
  test('★ 겹침 — 바탕도 글자색도 행이 먼저, 없으면 열. 두 축은 따로 정한다', () => {
    assert.deepEqual(cellColorOf('red_background', 'blue_background'), { text: null, background: 'red_background' })
    assert.deepEqual(cellColorOf('red', 'blue_background'), { text: 'red', background: 'blue_background' })
    assert.deepEqual(cellColorOf(undefined, 'blue'), { text: 'blue', background: null })
    assert.deepEqual(cellColorOf('red', 'blue'), { text: 'red', background: null })
    assert.deepEqual(cellColorOf('default', 'nope'), { text: null, background: null })
  })

  test('★ 속성 정화 — 모르는 열 색은 null · 모두 null 이면 키를 뺀다 · 행의 모르는 색 · default 는 키를 뺀다', () => {
    assert.deepEqual(sanitizeBlockAttrs('table', { [COLUMN_COLORS_KEY]: ['red', 'x', 'default'] }, {}).props[COLUMN_COLORS_KEY], ['red', null, null])
    for (const bad of [['x'], [null], 'red', {}]) assert.ok(!(COLUMN_COLORS_KEY in sanitizeBlockAttrs('table', { [COLUMN_COLORS_KEY]: bad }, {}).props), JSON.stringify(bad))
    for (const bad of ['x', 'default', 3]) assert.ok(!(ROW_COLOR_KEY in sanitizeBlockAttrs('table_row', { [ROW_COLOR_KEY]: bad }, {}).props), String(bad))
    const clean = { [ROW_COLOR_KEY]: 'red' }
    assert.equal(sanitizeBlockAttrs('table_row', clean, {}).props, clean)
  })

  test('★ 읽기 — 배열을 열 수에 맞춘다 · 행의 모르는 색은 뺀다', () => {
    const t = table([row(['a', 'b'], 'nope'), row(['c', 'd'], 'red')], { [COLUMN_COLORS_KEY]: ['blue', null, 'green'] })
    const read = readBodyYDoc(createBodyYDoc({ blocks: [t] }), nextId())
    const got = read.doc.blocks[0]!
    assert.deepEqual(got.properties?.[COLUMN_COLORS_KEY], ['blue', null])
    assert.deepEqual((got.children ?? []).map((r) => r.properties?.[ROW_COLOR_KEY] ?? null), [null, 'red'])
    assert.deepEqual(validateDoc(pmToDoc(docToPm(read.doc))), [])
  })
})

describe('② 명령', () => {
  const setup = () => {
    const t = table([row(['a', 'b']), row(['c', 'd'])])
    return { t, state: stateOf([t], [history(), tableCellMemoryPlugin(), tableColorsPlugin()]) }
  }

  test('★ 한 트랜잭션 · 실행 취소 한 번 · 같은 색이면 안 씀 · 기본이면 키가 없다', () => {
    const { t, state } = setup()
    for (const [change, read] of [
      [{ kind: 'row_color', index: 1, color: 'red_background' }, rowColorsOf],
      [{ kind: 'column_color', index: 0, color: 'blue' }, columnColorsOf],
    ] as const) {
      const r = apply(state, t.id, change)
      assert.equal(r.dispatched, 1)
      assert.ok(JSON.stringify(read(r.state)).includes(change.color))
      assert.equal(apply(r.state, t.id, change).handled, false, '같은 색')
      const back = apply(r.state, t.id, { ...change, color: 'default' })
      assert.ok(!JSON.stringify(pmToDoc(back.state.doc)).includes('_color'), '키가 없다')
      const undone = run(r.state, undo)
      assert.deepEqual(pmToDoc(undone.state.doc), pmToDoc(state.doc))
      assert.deepEqual(painted(undone.state), [])
    }
    assert.equal(apply(state, t.id, { kind: 'row_color', index: 0, color: 'default' }).handled, false)
    assert.equal(apply(state, t.id, { kind: 'row_color', index: 2, color: 'red' }).handled, false)
    assert.equal(apply(state, t.id, { kind: 'column_color', index: -1, color: 'red' }).handled, false)
  })

  test('★ 제안 모드는 구조 편집으로 막는다(행 넣기와 같이)', () => {
    const t = table([row(['a', 'b'])])
    let state = stateOf([t], [suggestionModePlugin()])
    state = state.apply(setSuggestionMode(state.tr, 'u1'))
    for (const change of [{ kind: 'row_color', index: 0, color: 'red' }, { kind: 'column_color', index: 0, color: 'red' }, { kind: 'add_row', at: 1 }] as const) {
      let outcome: unknown
      editTableStructureCommand(t.id, change, nextId)(state, (tr) => {
        outcome = suggestTransaction(state, tr)
      })
      assert.deepEqual(outcome, { blocked: 'structure' }, change.kind)
    }
  })

  test('★ 블록 메뉴에서 고르면 캐럿이 있던 셀로 돌아간다', () => {
    const { t, state } = setup()
    const info = findContainerById(state.doc, t.id)!
    const at = info.contentPos + 1 + info.contentNode.child(0).nodeSize + 1 + info.contentNode.child(1).child(0).nodeSize + 1
    const typed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))
    const picked = typed.apply(typed.tr.setSelection(BlockSelection.create(typed.doc, [info.pos])))
    const r = apply(picked, t.id, { kind: 'row_color', index: 1, color: 'red' })
    assert.equal(r.state.selection.$from.parent.textContent, 'd')
  })
})

describe('③ 열 · 행과 함께 움직인다', () => {
  const setup = () => {
    const t = table([row(['a', 'b', 'c'], 'red'), row(['d', 'e', 'f'])], { [COLUMN_COLORS_KEY]: ['gray', null, 'blue_background'], [COLUMN_WIDTHS_KEY]: [100, null, 300] })
    return { t, state: stateOf([t]) }
  }
  const cases: [string, AnyTableEdit, unknown, unknown][] = [
    ['넣기', { kind: 'add_column', at: 1 }, ['gray', null, null, 'blue_background'], [100, null, null, 300]],
    ['지우기', { kind: 'remove_column', index: 0 }, [null, 'blue_background'], [null, 300]],
    ['옮기기', { kind: 'move_column', from: 2, to: 0 }, ['blue_background', 'gray', null], [300, 100, null]],
    ['복제', { kind: 'duplicate_column', index: 2 }, ['gray', null, 'blue_background', 'blue_background'], [100, null, 300, 300]],
    ['내용 지우기는 그대로', { kind: 'clear_column', index: 0 }, ['gray', null, 'blue_background'], [100, null, 300]],
  ]
  for (const [name, change, colors, widths] of cases) {
    test(`★ 열 ${name}`, () => {
      const { t, state } = setup()
      const next = apply(state, t.id, change).state
      assert.deepEqual(columnColorsOf(next), colors)
      assert.deepEqual(tableOf(next).properties?.[COLUMN_WIDTHS_KEY], widths)
      assert.deepEqual(painted(next), fresh(next))
    })
  }

  test('★ 마지막 색이 있는 열을 지우면 키가 없다', () => {
    const t = table([row(['a', 'b'])], { [COLUMN_COLORS_KEY]: ['red', null] })
    const next = apply(stateOf([t]), t.id, { kind: 'remove_column', index: 0 }).state
    assert.ok(!(COLUMN_COLORS_KEY in (tableOf(next).properties ?? {})))
  })

  test('★ 행 — 옮기기 · 복제는 색을 들고 가고 · 새 행은 색이 없다 · 지우면 함께 사라진다', () => {
    const { t, state } = setup()
    const after = (change: AnyTableEdit) => {
      const next = apply(state, t.id, change).state
      assert.deepEqual(painted(next), fresh(next), change.kind)
      return rowColorsOf(next)
    }
    assert.deepEqual(after({ kind: 'move_row', from: 0, to: 1 }), [null, 'red'])
    assert.deepEqual(after({ kind: 'duplicate_row', index: 0 }), ['red', 'red', null])
    assert.deepEqual(after({ kind: 'add_row', at: 0 }), [null, 'red', null])
    assert.deepEqual(after({ kind: 'add_row', at: 2 }), ['red', null, null])
    assert.deepEqual(after({ kind: 'remove_row', index: 0 }), [null])
    assert.deepEqual(after({ kind: 'clear_row', index: 0 }), ['red', null])
  })
})

describe('④ 장식', () => {
  test('★ 색이 있는 칸만 · 색 없는 표는 0', () => {
    assert.deepEqual(painted(stateOf([table([row(['a', 'b'])])])), [])
    const t = table([row(['a', 'b'], 'red'), row(['c', 'd'])], { [COLUMN_COLORS_KEY]: [null, 'blue_background'] })
    assert.deepEqual(painted(stateOf([t])), ['0:0 red/-', '0:1 red/blue_background', '1:1 -/blue_background'])
  })

  test('★ 글자를 쳐도 · 표 밖을 고쳐도 · 문서를 통째로 갈아 끼워도 처음부터 센 것과 같다', () => {
    const t = table([row(['a', 'b'], 'red'), row(['c', 'd'])])
    const other = table([row(['x'])], { [COLUMN_COLORS_KEY]: ['gray'] })
    let state = stateOf([t, blk('paragraph', '글'), other])
    const info = findContainerById(state.doc, t.id)!
    const set = tableColorsKey.getState(state)!
    state = state.apply(state.tr.insertText('새', info.contentPos + 3))
    assert.deepEqual(painted(state), fresh(state))
    assert.equal(tableColorsKey.getState(state)!.find().length, set.find().length)
    state = state.apply(state.tr.insert(0, docToPm({ blocks: [blk('paragraph', '앞')] }).firstChild!.firstChild!))
    assert.deepEqual(painted(state), fresh(state))
    // 협업 반영은 문서를 통째로 바꾼다
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, state.doc.content))
    assert.deepEqual(painted(state), fresh(state))
    assert.equal(painted(state).length, 3)
  })
})

describe('⑤ 메뉴', () => {
  const t = table([row(['a', 'b'], 'red')], { [COLUMN_COLORS_KEY]: [null, 'blue_background'] })
  // 앞에 문단을 둔다 — 첫 선택이 셀 안이면 "캐럿이 있던 셀"이 생긴다
  const state = stateOf([blk('paragraph', '앞'), t])
  const colorsIn = (items: readonly MenuItem[]) => items.map((i) => i.label)

  test('★ 손잡이 메뉴의 "색" — 블록의 색과 같은 목록 · 지금 색에 표시', () => {
    const info = findContainerById(state.doc, t.id)!
    const picked = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [info.pos])))
    const block = blockMenuItems(picked, { isCollapsed: () => false, newId: nextId }).find((i) => i.id === 'color')!.children!
    const rows = tableAxisMenuItems(state, t.id, 'row', 0).find((i) => i.id === 'row:color')!.children!
    const columns = tableAxisMenuItems(state, t.id, 'column', 0).find((i) => i.id === 'column:color')!.children!
    assert.deepEqual(colorsIn(rows), colorsIn(block))
    assert.equal(rows.length, COLORS.length)
    assert.deepEqual(rows.filter((i) => i.checked).map((i) => i.id), ['row-color:red'])
    assert.deepEqual(columns.filter((i) => i.checked).map((i) => i.id), ['column-color:default'])
    assert.deepEqual(rows[1]!.action, { kind: 'table_edit', blockId: t.id, change: { kind: 'row_color', index: 0, color: 'gray' as Color } })
  })

  test('★ 블록 메뉴의 표 → 행 색 · 열 색 — 셀을 모르면 꺼진다 · 둘째 하위 메뉴의 키', () => {
    const info = findContainerById(state.doc, t.id)!
    const tableMenu = (s: EditorState) => withTableStructureItems(s, blockMenuItems(s, { isCollapsed: () => false, newId: nextId }))
    const cold = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, [info.pos])))
    assert.deepEqual(tableMenu(cold).find((i) => i.id === 'table')!.children!.filter((i) => i.id.endsWith('_color')).map((i) => [i.label, i.enabled]), [['행 색', false], ['열 색', false]])
    const typed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 3)))
    const items = tableMenu(typed.apply(typed.tr.setSelection(BlockSelection.create(typed.doc, [info.pos]))))
    const index = items.findIndex((i) => i.id === 'table')
    const sub = items[index]!.children!.findIndex((i) => i.id === 'table:row_color')
    assert.equal(items[index]!.children![sub]!.enabled, true)
    for (const key of ['ArrowRight', 'Enter', ' ']) {
      assert.deepEqual(navigateMenu(items, { index, sub }, key), { kind: 'move', cursor: { index, sub, leaf: 0 } }, key)
    }
    assert.deepEqual(navigateMenu(items, { index, sub, leaf: 0 }, 'ArrowDown'), { kind: 'move', cursor: { index, sub, leaf: 1 } })
    assert.deepEqual(navigateMenu(items, { index, sub, leaf: 0 }, 'End'), { kind: 'move', cursor: { index, sub, leaf: COLORS.length - 1 } })
    for (const key of ['ArrowLeft', 'Escape']) assert.deepEqual(navigateMenu(items, { index, sub, leaf: 3 }, key), { kind: 'move', cursor: { index, sub } }, key)
    const chosen = navigateMenu(items, { index, sub, leaf: 1 }, 'Enter')
    assert.equal(chosen.kind === 'activate' && chosen.item.id, 'row-color:gray')
    assert.deepEqual(navigateMenu(items, { index, sub, leaf: 1 }, 'Tab'), { kind: 'close' })
  })
})

describe('⑥ 동시 편집 · 드나들기', () => {
  test('★ 한쪽이 열을 넣고 한쪽이 열 색을 쓰면 — 격자와 배열 길이가 맞는다', () => {
    const t = table([row(['a', 'b'])])
    const base = createBodyYDoc({ blocks: [t] })
    const [a, b] = [peer(base, 1), peer(base, 2)]
    const [ea, eb] = [bind(a), bind(b)]
    const s = ea.state.apply(ea.state.tr.setSelection(TextSelection.create(ea.state.doc, findContainerById(ea.state.doc, t.id)!.contentPos + 3)))
    addColumnAfter(s, (tr) => ea.dispatch(ea.state.tr.step(tr.steps[0]!)))
    editTableStructureCommand(t.id, { kind: 'column_color', index: 1, color: 'red' }, nextId)(eb.state, (tr) => eb.dispatch(tr))
    exchange(a, b)
    const read = readBodyYDoc(a, 'p')
    const got = read.doc.blocks[0]!
    const colors = got.properties?.[COLUMN_COLORS_KEY] as unknown[]
    assert.equal(colors.length, ((got.children![0]!.properties?.[TABLE_CELLS_KEY]) as unknown[]).length)
    assert.ok(colors.includes('red'))
    assert.deepEqual(readBodyYDoc(b, 'p').doc, read.doc)
  })

  test('★ 다른 행에 색을 주면 둘 다 남는다', () => {
    const t = table([row(['a']), row(['b'])])
    const base = createBodyYDoc({ blocks: [t] })
    const [a, b] = [peer(base, 1), peer(base, 2)]
    const [ea, eb] = [bind(a), bind(b)]
    editTableStructureCommand(t.id, { kind: 'row_color', index: 0, color: 'red' }, nextId)(ea.state, (tr) => ea.dispatch(tr))
    editTableStructureCommand(t.id, { kind: 'row_color', index: 1, color: 'blue' }, nextId)(eb.state, (tr) => eb.dispatch(tr))
    exchange(a, b)
    const got = readBodyYDoc(a, 'p').doc.blocks[0]!
    assert.deepEqual(got.children!.map((r) => r.properties?.[ROW_COLOR_KEY]), ['red', 'blue'])
  })

  test('★ HTML 내보내기는 칠한다 · 색이 없으면 style 이 없다', () => {
    const t = table([row(['a', 'b'], 'red'), row(['c', 'd'])], { [COLUMN_COLORS_KEY]: [null, 'blue_background'] })
    const html = pageToHtml({ title: [textRun('x')], doc: { blocks: [t] } }, { page: () => null, image: () => null }, { untitled: '제목 없음' }).html
    assert.ok(html.includes(`<td style="color:${CELL_COLOR_HEX.red}">a</td>`), html)
    assert.ok(html.includes(`<td style="color:${CELL_COLOR_HEX.red};background:${CELL_COLOR_HEX.blue_background}">b</td>`), html)
    assert.ok(html.includes('<td>c</td>'), html)
    assert.ok(html.includes(`<td style="background:${CELL_COLOR_HEX.blue_background}">d</td>`), html)
  })

  test('★ 내보내기의 색 값은 편집기의 밝은 테마와 같다', () => {
    const css = readFileSync(new URL('../../app/editor.css', import.meta.url), 'utf8')
    for (const [color, hex] of Object.entries(CELL_COLOR_HEX)) {
      const rule = color.endsWith('_background') ? new RegExp(`\\[data-color='${color}'\\]\\s*\\{ background: ${hex}; \\}`) : new RegExp(`--block-text-${color}: ${hex};`)
      assert.match(css, rule, color)
    }
  })

  test('★ 우리 편집기 사이 복사 — 열 색 · 행 색이 그대로', () => {
    const t = table([row(['a'], 'red')], { [COLUMN_COLORS_KEY]: ['blue_background'] })
    const parsed = parseClipboardBlocks(clipboardJson([t], null, false))
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.blocks[0]!.properties?.[COLUMN_COLORS_KEY], ['blue_background'])
    assert.equal(parsed.blocks[0]!.children![0]!.properties?.[ROW_COLOR_KEY], 'red')
  })
})
