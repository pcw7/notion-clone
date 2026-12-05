/**
 * 빠진 에디터 단축키 — 토글 모두 열기 · 닫기 · 표 채우기 · 읽기 전용에서 문서를 바꾸는 키는 아무 일도 하지 않는다 (70번 트랙 KS-2 · F-12-01 · DOM 없음)
 *
 *   ① ★ `Mod+Alt+T` — 섞임 → 모두 열림 → 모두 닫힘 · 문서는 그대로(트랜잭션이 없다 = undo 에 쌓이지 않는다) · 중첩 토글 · 자식 없는 토글은 세지 않는다
 *   ② ★ 표 채우기 — 칸 선택에서 `Mod+D`(아래로) · `Mod+R`(오른쪽으로) = 첫 행 · 첫 열의 값 복사 · undo 한 번 · 칸 선택이 아니면 원래 일(블록 복제)
 *   ③ ★ 읽기 전용 — 같은 키 · 같은 문서가 `editable: false` 면 문서를 바꾸지 않는다 / 문서를 안 바꾸는 키(고르기 · 토글 모두)는 산다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { history, undo } from '@tiptap/pm/history'

import { TABLE_CELLS_KEY } from '../block/table.ts'
import type { BlockType } from '../block/types.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from './document.ts'
import { createEditorKeymap, createKeydownHandler } from './keymap.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { collapsibleToggleIds } from './toggle-all.ts'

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
const p = (text: string) => blk('paragraph', text)
const toggle = (text: string, children: EditorBlock[]) => blk('toggle', text, children)
const cellOf = (text: string): RichTextRun[] => (text === '' ? [] : [textRun(text)])
const row = (...cells: string[]) => blk('table_row', '', [], { [TABLE_CELLS_KEY]: cells.map(cellOf) })
const table = (...rows: EditorBlock[]) => blk('table', '', rows)
const gridOf = (block: EditorBlock): string[][] =>
  (block.children ?? []).map((r) => ((r.properties?.[TABLE_CELLS_KEY] ?? []) as RichTextRun[][]).map((c) => toPlainText(c)))
const tablesOf = (state: EditorState) => pmToDoc(state.doc).blocks.filter((b) => b.type === 'table')

const stateOf = (blocks: EditorBlock[]) => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [history()] })
function run(state: EditorState, command: Command): { handled: boolean; state: EditorState; steps: number } {
  let next = state
  let steps = 0
  const handled = command(state, (tr) => {
    next = state.apply(tr)
    steps += 1
  })
  return { handled, state: next, steps }
}

/** 접힘 집합을 가진 deps — 화면의 `collapsedRef` 의 구실. */
function collapseDeps(initial: readonly string[] = []) {
  const collapsed = new Set(initial)
  let calls = 0
  return {
    collapsed,
    calls: () => calls,
    deps: {
      isCollapsed: (id: string) => collapsed.has(id),
      setCollapsedAll: (ids: readonly string[], value: boolean) => {
        calls += 1
        for (const id of ids) {
          if (value) collapsed.add(id)
          else collapsed.delete(id)
        }
      },
      newId: nextId,
    },
  }
}

describe('① Mod+Alt+T — 토글 모두 열기 · 닫기', () => {
  const setup = () => {
    const inner = toggle('안쪽', [p('안쪽 자식')])
    const a = toggle('가', [p('가의 자식'), inner])
    const b = toggle('나', [p('나의 자식')])
    const empty = toggle('자식 없음', [])
    const state = stateOf([a, b, empty, p('끝')])
    return { a, b, inner, empty, state }
  }

  test('★ 섞임 → 모두 열림 → 모두 닫힘 — 하나라도 닫혀 있으면 연다(뒤집기가 아니다)', () => {
    const { a, b, inner, empty, state } = setup()
    const c = collapseDeps([a.id, inner.id]) // 가 · 안쪽은 닫힘 · 나는 열림
    const keys = createEditorKeymap(c.deps)
    assert.deepEqual(collapsibleToggleIds(state.doc), [a.id, inner.id, b.id], '자식 없는 토글은 세지 않고 중첩은 센다')

    const first = run(state, keys['Mod-Alt-t']!)
    assert.ok(first.handled)
    assert.deepEqual([...c.collapsed], [], '섞여 있으면 모두 열린다 — 열려 있던 "나" 가 닫히지 않는다')

    const second = run(state, keys['Mod-Alt-t']!)
    assert.ok(second.handled)
    assert.deepEqual([...c.collapsed].sort(), [a.id, inner.id, b.id].sort(), '모두 열려 있으면 모두 닫는다')
    assert.ok(!c.collapsed.has(empty.id))

    run(state, keys['Mod-Alt-t']!)
    assert.deepEqual([...c.collapsed], [], '다시 누르면 모두 열린다')
    assert.equal(c.calls(), 3, '한 번 누르면 접힘을 한 번에 고친다')
  })

  test('★ 문서를 바꾸지 않는다 — 트랜잭션이 없다(undo 에 쌓이지 않는다)', () => {
    const { a, state } = setup()
    const c = collapseDeps([a.id])
    const out = run(state, createEditorKeymap(c.deps)['Mod-Alt-t']!)
    assert.equal(out.steps, 0, '명령이 트랜잭션을 dispatch 하지 않는다')
    assert.ok(out.state.doc.eq(state.doc))
    assert.equal(undo(state, () => undefined), false, '되돌릴 기록이 없다')
  })

  test('토글이 없거나 화면이 접힘을 못 고치면 키를 넘긴다', () => {
    const none = stateOf([p('글'), toggle('빈 토글', [])])
    const c = collapseDeps()
    assert.equal(run(none, createEditorKeymap(c.deps)['Mod-Alt-t']!).handled, false)
    const { state } = setup()
    assert.equal(run(state, createEditorKeymap({ isCollapsed: () => false })['Mod-Alt-t']!).handled, false, 'setCollapsedAll 이 없다')
  })
})

describe('② 표 채우기 — Mod+D · Mod+R', () => {
  const grid = () => table(row('a', 'b', 'c'), row('d', 'e', 'f'), row('g', 'h', 'i'))
  const cellPos = (state: EditorState, tableId: string, r: number, c: number): number => {
    const info = findContainerById(state.doc, tableId)!
    let pos = info.contentPos + 2
    for (let i = 0; i < r; i += 1) pos += info.contentNode.child(i).nodeSize
    const rowNode = info.contentNode.child(r)
    for (let i = 0; i < c; i += 1) pos += rowNode.child(i).nodeSize
    return pos
  }
  const select = (state: EditorState, tableId: string, from: [number, number], to: [number, number]) =>
    state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellPos(state, tableId, ...from), cellPos(state, tableId, ...to))))
  const keys = createEditorKeymap({ isCollapsed: () => false, newId: nextId })

  test('★ Mod+D — 고른 사각의 첫 행 값을 아래로 · 사각 밖은 그대로', () => {
    const t = grid()
    const state = select(stateOf([t, p('뒤')]), t.id, [0, 0], [2, 1]) // 앞 두 열 · 세 행
    const out = run(state, keys['Mod-d']!)
    assert.ok(out.handled)
    assert.deepEqual(gridOf(tablesOf(out.state)[0]!), [['a', 'b', 'c'], ['a', 'b', 'f'], ['a', 'b', 'i']])
    assert.ok(out.state.selection instanceof CellSelection, '칸 선택이 남는다')
  })

  test('★ Mod+R — 첫 열 값을 오른쪽으로', () => {
    const t = grid()
    const state = select(stateOf([t]), t.id, [1, 0], [2, 2]) // 아래 두 행 · 세 열
    const out = run(state, keys['Mod-r']!)
    assert.ok(out.handled)
    assert.deepEqual(gridOf(tablesOf(out.state)[0]!), [['a', 'b', 'c'], ['d', 'd', 'd'], ['g', 'g', 'g']])
  })

  test('★ 한 번에 한 트랜잭션 — undo 한 번으로 돌아온다', () => {
    const t = grid()
    const state = select(stateOf([t]), t.id, [0, 0], [2, 2])
    const out = run(state, keys['Mod-d']!)
    assert.equal(out.steps, 1)
    assert.deepEqual(gridOf(tablesOf(out.state)[0]!), [['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'b', 'c']])
    let undone = out.state
    assert.ok(undo(out.state, (tr) => (undone = out.state.apply(tr))))
    assert.deepEqual(gridOf(tablesOf(undone)[0]!), gridOf(t))
  })

  test('한 줄만 골랐으면 채울 곳이 없다 — 문서는 그대로이고 키는 먹는다(Mod+R 이 새로고침이 되지 않게)', () => {
    const t = grid()
    const one = select(stateOf([t]), t.id, [1, 0], [1, 2])
    const down = run(one, keys['Mod-d']!)
    assert.ok(down.handled && down.steps === 0 && down.state.doc.eq(one.doc))
    const col = select(stateOf([t]), t.id, [0, 1], [2, 1])
    const right = run(col, keys['Mod-r']!)
    assert.ok(right.handled && right.steps === 0 && right.state.doc.eq(col.doc))
  })

  test('★ 칸 선택이 아니면 원래 일 — Mod+D 는 블록 복제 · Mod+R 은 넘긴다', () => {
    // 블록 선택(Esc 로 고른 문단) → Mod+D 가 복제다(채우기가 가로채지 않는다)
    const para = p('복제할 글')
    let state = stateOf([para, p('뒤')])
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)))
    state = run(state, keys.Escape!).state
    const dup = run(state, keys['Mod-d']!)
    assert.ok(dup.handled)
    assert.equal(pmToDoc(dup.state.doc).blocks.filter((b) => toPlainText(b.title) === '복제할 글').length, 2)
    // 표 안의 캐럿(칸 선택 아님)은 채우기가 아니다 — 표의 어떤 칸도 바뀌지 않는다
    const t = grid()
    const inCell = stateOf([t])
    const caret = inCell.apply(inCell.tr.setSelection(TextSelection.create(inCell.doc, cellPos(inCell, t.id, 0, 0) + 1)))
    assert.equal(run(caret, keys['Mod-r']!).handled, false)
    const after = run(caret, keys['Mod-d']!)
    assert.deepEqual(gridOf(tablesOf(after.state)[0]!), gridOf(t))
  })
})

describe('③ 읽기 전용 — 문서를 바꾸는 키는 아무 일도 하지 않는다', () => {
  const mac = process.platform === 'darwin'
  const event = (key: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}): KeyboardEvent =>
    ({
      key,
      keyCode: 0,
      ctrlKey: mods.mod === true && !mac,
      metaKey: mods.mod === true && mac,
      shiftKey: mods.shift === true,
      altKey: mods.alt === true,
      isComposing: false,
    }) as unknown as KeyboardEvent

  function press(state: EditorState, editable: boolean, ev: KeyboardEvent, deps = collapseDeps().deps) {
    let next = state
    let dispatched = 0
    const handler = createKeydownHandler(deps)
    const handled = handler(
      {
        composing: false,
        editable,
        get state() {
          return next
        },
        dispatch: (tr: Parameters<EditorState['apply']>[0]) => {
          dispatched += 1
          next = next.apply(tr)
        },
      },
      ev,
    )
    return { handled, state: next, dispatched }
  }

  const sample = () => {
    const first = p('첫째')
    const second = p('둘째')
    const state = stateOf([first, second])
    const info = findContainerById(state.doc, second.id)!
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1)))
  }

  test('★ 같은 키가 편집 가능이면 문서를 바꾸고 읽기 전용이면 바꾸지 않는다 — Tab · Mod+D · Backspace · Enter · Mod+Alt+7 · Mod+B', () => {
    const state = sample()
    const cases: [string, KeyboardEvent][] = [
      ['Tab', event('Tab')],
      ['Mod+Alt+7', event('7', { mod: true, alt: true })],
      ['Mod+B', event('b', { mod: true })],
      ['Enter', event('Enter')],
    ]
    for (const [name, ev] of cases) {
      const live = press(state, true, ev)
      assert.ok(live.dispatched > 0, `${name} — 편집 가능이면 문서를 고친다(이 시험의 전제)`)
      const ro = press(state, false, ev)
      assert.equal(ro.dispatched, 0, `${name} — 읽기 전용이면 아무것도 쓰지 않는다`)
      assert.ok(ro.state.doc.eq(state.doc), name)
    }
    // 맨 앞 Backspace(앞 블록과 합치기)도
    const info = findContainerById(state.doc, pmToDoc(state.doc).blocks[1]!.id)!
    const atStart = state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1)))
    assert.ok(press(atStart, true, event('Backspace')).dispatched > 0)
    assert.equal(press(atStart, false, event('Backspace')).dispatched, 0)
  })

  test('★ 문서를 안 바꾸는 키는 읽기 전용에서도 산다 — Mod+Alt+T(토글 모두) · Esc(블록 고르기)', () => {
    const a = toggle('토글', [p('자식')])
    const state = stateOf([a, p('끝')])
    const c = collapseDeps([a.id])
    const out = press(state, false, event('t', { mod: true, alt: true }), c.deps)
    assert.ok(out.handled)
    assert.deepEqual([...c.collapsed], [], '읽기 전용에서도 토글을 모두 연다(보는 사람의 화면 상태)')
    const esc = press(sample(), false, event('Escape'))
    assert.ok(esc.handled && esc.dispatched === 1, '블록 고르기는 문서를 바꾸지 않는다')
  })
})
