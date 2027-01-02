/**
 * 여러 블록 들여쓰기 · 내어쓰기와 이어진 블록 선택의 남의 편집 — BS-1 · F-01-08 (정본 §3.4 [보강 BS-1])
 *
 * 지키는 것: 고른 최상위 블록 모두가 움직이고 상대 구조가 남는다 · 붙은 형제는 한 덩이다 · 실행 취소는 한 번 · 못 움직이는 덩이는 그대로 ·
 * 남의 편집(문서 통째 갈기) 뒤에도 같은 블록들이 고른 채다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'
import { yUndoPluginKey } from 'y-prosemirror'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import { BODY_FRAGMENT, createBodyYDoc } from '../collab/ydoc.ts'
import { createCollabEditorState } from '../collab/collab-editor.ts'
import { edit, exchange, findBlock, headless, peer } from '../testing/collab-peers.ts'
import { BlockSelection, isBlockSelection, pickBlockCommand, deleteBlockSelectionCommand } from './block-selection.ts'
import { indentCommand, outdentCommand } from './block-indent.ts'
import { validateDoc, type EditorBlock } from './document.ts'
import type { EditorDeps } from './create-editor.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { setSuggestionMode, suggestionModePlugin, suggestTransaction } from './suggestion-mode.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

function blk(text: string, children: EditorBlock[] = [], type: BlockType = 'paragraph'): EditorBlock {
  return { id: nextId(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

const stateOf = (blocks: EditorBlock[]): EditorState => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [history()] })
const posOf = (state: EditorState, block: EditorBlock): number => findContainerById(state.doc, block.id)!.pos

const textOf = (b: EditorBlock): string => (b.title ?? []).map((r) => r.text?.content ?? '').join('')

/** 문서를 `글자(자식…)` 꼴로 — 틀은 타입 이름. */
function shape(state: EditorState): string {
  const walk = (list: readonly EditorBlock[]): string =>
    list
      .map((b) => {
        const name = b.type === 'column' ? 'col' : b.type === 'column_list' ? 'cols' : textOf(b)
        return b.children && b.children.length > 0 ? `${name}(${walk(b.children)})` : name
      })
      .join(' ')
  return walk(pmToDoc(state.doc).blocks)
}

/** 고른 블록들의 글. */
function selected(state: EditorState): string[] {
  assert.ok(isBlockSelection(state.selection), `블록 선택이 아니다: ${state.selection.constructor.name}`)
  return state.selection.rootPositions.map((pos) => state.doc.nodeAt(pos)!.firstChild!.textContent)
}

const range = (state: EditorState, a: EditorBlock, b: EditorBlock = a): EditorState =>
  state.apply(state.tr.setSelection(BlockSelection.create(state.doc, posOf(state, a), posOf(state, b))))

const pick = (state: EditorState, ...blocks: EditorBlock[]): EditorState =>
  blocks.reduce((s, block) => {
    let next = s
    assert.equal(pickBlockCommand(posOf(s, block))(s, (tr) => (next = s.apply(tr))), true)
    return next
  }, state)

const textSelect = (state: EditorState, a: EditorBlock, from: number, b: EditorBlock, to: number): EditorState =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, a) + 2 + from, posOf(state, b) + 2 + to)))

function press(state: EditorState, command: Command): { handled: boolean; state: EditorState; dispatched: number } {
  let next = state
  let dispatched = 0
  const handled = command(state, (tr) => {
    dispatched += 1
    next = state.apply(tr)
  })
  next.doc.check()
  assert.deepEqual(validateDoc(pmToDoc(next.doc)), [])
  return { handled, state: next, dispatched }
}

const DEPS = { isCollapsed: () => false }
const indent = (state: EditorState) => press(state, indentCommand(DEPS))
const outdent = (state: EditorState) => press(state, outdentCommand())

const undone = (state: EditorState): EditorState => press(state, undo).state

describe('들여쓰기 — 여러 블록', () => {
  test('★ 이어진 셋 — 앞 형제의 자식으로 차례 그대로 · 같은 블록이 고른 채 · 실행 취소 한 번', () => {
    const [p, a, b, c, d] = [blk('p'), blk('a'), blk('b'), blk('c'), blk('d')]
    const start = range(stateOf([p, a, b, c, d]), a, c)
    const out = indent(start)
    assert.equal(out.handled, true)
    assert.equal(out.dispatched, 1)
    assert.equal(shape(out.state), 'p(a b c) d')
    assert.deepEqual(selected(out.state), ['a', 'b', 'c'])
    assert.equal(shape(undone(out.state)), 'p a b c d')
  })

  test('★ 떨어진 둘 — 덩이 둘이 저마다 제 앞 형제 밑으로', () => {
    const [p, a, q, b, r] = [blk('p'), blk('a'), blk('q'), blk('b'), blk('r')]
    const out = indent(pick(stateOf([p, a, q, b, r]), a, b))
    assert.equal(shape(out.state), 'p(a) q(b) r')
    assert.deepEqual(selected(out.state), ['a', 'b'])
    assert.equal(shape(undone(out.state)), 'p a q b r')
  })

  test('자식이 있는 블록은 subtree 가 함께 가고, 앞 형제의 자식 뒤에 선다(상대 구조 유지)', () => {
    const [p, a, b] = [blk('p', [blk('x')]), blk('a', [blk('a1')]), blk('b')]
    const out = indent(range(stateOf([p, a, b]), a, b))
    assert.equal(shape(out.state), 'p(x a(a1) b)')
    assert.deepEqual(selected(out.state), ['a', 'b'])
  })

  test('★ 첫 블록이 든 범위는 그대로 — false · 문서 불변', () => {
    const [a, b, c] = [blk('a'), blk('b'), blk('c')]
    const out = indent(range(stateOf([a, b, c]), a, b))
    assert.equal(out.handled, false)
    assert.equal(out.dispatched, 0)
    assert.equal(shape(out.state), 'a b c')
  })

  test('★ 못 움직이는 덩이는 두고 움직일 수 있는 것만 — 첫 블록 · 앞 형제가 제목', () => {
    const [a, q, h, b, w, z] = [blk('a'), blk('q'), blk('h', [], 'heading_1'), blk('b'), blk('w'), blk('z')]
    const out = indent(pick(stateOf([a, q, h, b, w, z]), a, b, z))
    assert.equal(out.handled, true)
    assert.equal(shape(out.state), 'a q h b w(z)', 'a(첫) · b(앞이 제목)는 그대로')
    assert.deepEqual(selected(out.state), ['a', 'b', 'z'])
  })

  test('앞 형제가 제목뿐이면 아무것도 안 한다', () => {
    const [h, a, b] = [blk('h', [], 'heading_1'), blk('a'), blk('b')]
    const out = indent(range(stateOf([h, a, b]), a, b))
    assert.equal(out.handled, false)
  })

  test('컬럼 안 — 컬럼의 블록들끼리 · 컬럼의 첫 블록은 그대로', () => {
    const [x, y, z, w] = [blk('x'), blk('y'), blk('z'), blk('w')]
    const cols = blk('', [blk('', [x, y, z], 'column'), blk('', [w], 'column')], 'column_list')
    const out = indent(range(stateOf([cols]), y, z))
    assert.equal(shape(out.state), 'cols(col(x(y z)) col(w))')
    assert.deepEqual(selected(out.state), ['y', 'z'])
    assert.equal(indent(range(stateOf([cols]), x)).handled, false)
  })

  test('깊이가 다른 것 — 저마다 제 형제 밑으로', () => {
    const [a1, a2, b] = [blk('a1'), blk('a2'), blk('b')]
    const a = blk('a', [a1, a2])
    const out = indent(pick(stateOf([a, b]), a2, b))
    assert.equal(shape(out.state), 'a(a1(a2) b)')
    assert.deepEqual(selected(out.state), ['a2', 'b'])
  })

  test('★ 동기화 블록의 배제를 깨는 덩이만 빼고 옮긴다', () => {
    const [s, t] = [blk('', [blk('in')], 'synced_block'), blk('', [blk('in2')], 'synced_block')]
    const [q, b] = [blk('q'), blk('b')]
    const out = indent(pick(stateOf([s, t, q, b]), t, b))
    assert.equal(out.handled, true)
    const blocks = pmToDoc(out.state.doc).blocks
    assert.deepEqual(blocks.map((x) => x.id), [s.id, t.id, q.id])
    assert.deepEqual(blocks[2]!.children?.map((x) => x.id), [b.id])
  })

  test('★ 접힌 앞 형제는 펼친다', () => {
    const [p, a, q, b] = [blk('p', [blk('x')]), blk('a'), blk('q'), blk('b')]
    const expanded: string[] = []
    const state = pick(stateOf([p, a, q, b]), a, b)
    const out = press(state, indentCommand({ isCollapsed: (id) => id === p.id || id === q.id, expand: (id) => expanded.push(id) }))
    assert.equal(out.handled, true)
    assert.deepEqual(expanded.sort(), [p.id, q.id].sort())
  })

  test('★ 글 선택이 여러 블록에 걸치면 걸친 블록 모두 — 글 선택은 같은 글자에', () => {
    const [p, a, b, c] = [blk('p'), blk('abc'), blk('def'), blk('ghi')]
    const out = indent(textSelect(stateOf([p, a, b, c]), a, 1, c, 2))
    assert.equal(shape(out.state), 'p(abc def ghi)')
    const sel = out.state.selection
    assert.ok(sel instanceof TextSelection)
    assert.equal(out.state.doc.textBetween(sel.from, sel.to, '|'), 'bc|def|gh')
    assert.equal(shape(undone(out.state)), 'p abc def ghi')
  })

  test('글 선택이 부모에서 자식으로 걸치면 부모 하나(자손은 딸려 온다)', () => {
    const [p, b, c] = [blk('p'), blk('bb'), blk('cc')]
    const a = blk('aa', [b])
    const out = indent(textSelect(stateOf([p, a, c]), a, 1, b, 1))
    assert.equal(shape(out.state), 'p(aa(bb)) cc')
  })

  test('거꾸로 고른 글 선택의 방향이 남는다', () => {
    const [p, a, b] = [blk('p'), blk('abc'), blk('def')]
    const state = stateOf([p, a, b])
    const back = state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, b) + 4, posOf(state, a) + 3)))
    const sel = indent(back).state.selection
    assert.ok(sel instanceof TextSelection && sel.anchor > sel.head)
  })

  test('늘리던 방향(anchor · head)이 남는다', () => {
    const [p, a, b] = [blk('p'), blk('a'), blk('b')]
    const out = indent(range(stateOf([p, a, b]), b, a))
    const sel = out.state.selection
    assert.ok(isBlockSelection(sel) && sel.$anchorBlock.pos > sel.$headBlock.pos)
  })
})

describe('내어쓰기 — 여러 블록', () => {
  test('★ 끝의 이어진 둘 — 한 단 올라간다(한 블록씩 뒤에서 올린 것과 같다) · 실행 취소 한 번', () => {
    const [x, y, z] = [blk('x'), blk('y'), blk('z')]
    const start = [blk('p', [x, y, z]), blk('n')]
    const many = outdent(range(stateOf(start), y, z))
    assert.equal(many.handled, true)
    assert.equal(many.dispatched, 1)
    assert.equal(shape(many.state), 'p(x) y z n')
    assert.deepEqual(selected(many.state), ['y', 'z'])
    const one = outdent(range(outdent(range(stateOf(start), z)).state, y))
    assert.equal(shape(one.state), shape(many.state))
    assert.equal(shape(undone(many.state)), 'p(x y z) n')
  })

  /** 화면의 줄 차례 — 깊이를 뺀 블록 id 차례. */
  const lines = (state: EditorState): string[] => flat(pmToDoc(state.doc).blocks).map((b) => b.id)

  test('★ 가운데 하나 — 뒤 형제가 올라간 블록의 자식이 되고 줄 차례가 그대로 · 실행 취소 한 번', () => {
    const [x, y, z] = [blk('x'), blk('y'), blk('z')]
    const start = stateOf([blk('p', [x, y, z]), blk('n')])
    const out = outdent(range(start, y))
    assert.equal(out.handled, true)
    assert.equal(out.dispatched, 1)
    assert.equal(shape(out.state), 'p(x) y(z) n')
    assert.deepEqual(selected(out.state), ['y'])
    assert.deepEqual(lines(out.state), lines(start))
    assert.equal(shape(undone(out.state)), 'p(x y z) n')
  })

  test('★ 첫째 — 부모의 그룹이 비면 지운다', () => {
    const [x, y, z] = [blk('x'), blk('y'), blk('z')]
    const out = outdent(range(stateOf([blk('p', [x, y, z])]), x))
    assert.equal(shape(out.state), 'p x(y z)')
    assert.equal(pmToDoc(out.state.doc).blocks[0]!.children?.length ?? 0, 0)
  })

  test('★ 이어진 둘 뒤에 둘 — 마지막 블록이 넘겨받는다 · 이미 있는 자식들 뒤에', () => {
    const [a, b, c, d] = [blk('a'), blk('b', [blk('b1')]), blk('c'), blk('d')]
    const start = stateOf([blk('p', [a, b, c, d])])
    const out = outdent(range(start, a, b))
    assert.equal(shape(out.state), 'p a b(b1 c d)')
    assert.deepEqual(selected(out.state), ['a', 'b'])
    assert.deepEqual(lines(out.state), lines(start))
  })

  test('★ 자식을 못 받는 블록(제목)은 넘겨받지 않는다 — 뒤 형제는 옛 부모에', () => {
    const [h, y] = [blk('h', [], 'heading_1'), blk('y')]
    const out = outdent(range(stateOf([blk('p', [h, y])]), h))
    assert.equal(shape(out.state), 'p(y) h')
    assert.deepEqual(selected(out.state), ['h'])
  })

  test('★ 접힌 블록이 넘겨받으면 펼친다 · 넘겨받을 것이 없으면 그대로', () => {
    const [x, y, z] = [blk('x'), blk('y', [blk('y1')], 'toggle'), blk('z')]
    const expanded: string[] = []
    const deps = { isCollapsed: (id: string) => id === y.id, expand: (id: string) => expanded.push(id) }
    const out = press(range(stateOf([blk('p', [x, y, z])]), y), outdentCommand(deps))
    assert.equal(shape(out.state), 'p(x) y(y1 z)')
    assert.deepEqual(expanded, [y.id])
    press(range(stateOf([blk('p', [x, y])]), y), outdentCommand(deps))
    assert.deepEqual(expanded, [y.id])
  })

  test('★ 넘기면 동기화 블록의 배제를 깨는 뒤 형제는 옛 부모에', () => {
    const [s, t] = [blk('', [blk('in')], 'synced_block'), blk('', [blk('in2')], 'synced_block')]
    const out = outdent(range(stateOf([blk('p', [s, t])]), s))
    const blocks = pmToDoc(out.state.doc).blocks
    assert.deepEqual(blocks.map((x) => x.id).slice(1), [s.id])
    assert.deepEqual(blocks[0]!.children?.map((x) => x.id), [t.id])
    assert.deepEqual(blocks[1]!.children?.length, 1)
  })

  test('★ 컬럼 바로 안으로 컬럼 목록을 올리지 않는다', () => {
    const inner = blk('', [blk('', [blk('i')], 'column'), blk('', [blk('j')], 'column')], 'column_list')
    const cols = blk('', [blk('', [blk('p', [inner])], 'column'), blk('', [blk('w')], 'column')], 'column_list')
    const out = outdent(range(stateOf([cols]), inner))
    assert.equal(out.handled, false)
  })

  test('★ 두 단 깊이에서 거듭 내어쓰기 — 줄 차례가 그대로', () => {
    const [x, y, z, m] = [blk('x'), blk('y'), blk('z'), blk('m')]
    const start = stateOf([blk('p', [blk('q', [x, y, z]), m]), blk('n')])
    const once = outdent(range(start, y))
    assert.equal(shape(once.state), 'p(q(x) y(z) m) n')
    const twice = outdent(once.state)
    assert.equal(shape(twice.state), 'p(q(x)) y(z m) n')
    assert.deepEqual(lines(twice.state), lines(start))
    assert.deepEqual(selected(twice.state), ['y'])
  })

  test('★ 떨어진 덩이 · 깊이가 다른 것 — 올라갈 수 있는 것만', () => {
    const [x, m, y] = [blk('x'), blk('m'), blk('y')]
    const v = blk('v')
    const state = stateOf([blk('p', [x, m, y]), blk('q', [blk('w', [v])])])
    const out = outdent(pick(state, x, y, v))
    assert.equal(out.handled, true)
    assert.equal(shape(out.state), 'p x(m) y q(w v)')
    assert.deepEqual(selected(out.state), ['x', 'y', 'v'])
  })

  test('루트만 고르면 false · 컬럼 직속만 고르면 삼키고 문서 불변', () => {
    const [a, b] = [blk('a'), blk('b')]
    assert.equal(outdent(range(stateOf([a, b]), a, b)).handled, false)
    const [x, y] = [blk('x'), blk('y')]
    const cols = blk('', [blk('', [x, y], 'column'), blk('', [blk('w')], 'column')], 'column_list')
    const out = outdent(range(stateOf([cols]), x, y))
    assert.equal(out.handled, true)
    assert.equal(out.dispatched, 0)
  })

  test('★ 글 선택이 걸친 것을 내어쓰고 글 선택이 남는다', () => {
    const [x, y] = [blk('abc'), blk('def')]
    const out = outdent(textSelect(stateOf([blk('p', [x, y])]), x, 1, y, 2))
    assert.equal(shape(out.state), 'p abc def')
    const sel = out.state.selection
    assert.equal(out.state.doc.textBetween(sel.from, sel.to, '|'), 'bc|de')
  })
})

describe('제안 모드', () => {
  test('★ 여러 블록의 들여쓰기 · 내어쓰기도 한 블록처럼 구조 변경으로 막는다', () => {
    const [p, a, b] = [blk('p', [blk('x'), blk('y')]), blk('a'), blk('b')]
    let state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [p, a, b] }), plugins: [suggestionModePlugin()] })
    state = state.apply(setSuggestionMode(state.tr, '00000000-0000-4000-8000-000000000999'))
    const blocked = (selectionState: EditorState, command: Command): unknown => {
      let out: unknown = 'none'
      command(selectionState, (tr) => (out = suggestTransaction(selectionState, tr)))
      return out
    }
    assert.deepEqual(blocked(range(state, a), indentCommand(DEPS)), { blocked: 'structure' })
    assert.deepEqual(blocked(range(state, a, b), indentCommand(DEPS)), { blocked: 'structure' })
    assert.deepEqual(blocked(pick(state, p.children![1]!, b), indentCommand(DEPS)), { blocked: 'structure' })
    assert.deepEqual(blocked(range(state, p.children![0]!, p.children![1]!), outdentCommand()), { blocked: 'structure' })
  })
})

// ── 무작위 ────────────────────────────────────────────────────────────

function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomBlocks(next: () => number, depth: number): EditorBlock[] {
  const count = 1 + Math.floor(next() * 4)
  const out: EditorBlock[] = []
  for (let i = 0; i < count; i += 1) {
    const roll = next()
    const children = depth < 3 && next() < 0.35 ? randomBlocks(next, depth + 1) : []
    if (depth === 0 && roll > 0.92) {
      out.push(blk('', [blk('', randomBlocks(next, 2), 'column'), blk('', randomBlocks(next, 2), 'column')], 'column_list'))
    } else if (roll > 0.8) out.push(blk(`h${counter}`, [], 'heading_2'))
    else out.push(blk(`t${counter}`, children, roll > 0.6 ? 'toggle' : 'paragraph'))
  }
  return out
}

const flat = (list: readonly EditorBlock[]): EditorBlock[] => list.flatMap((b) => [b, ...flat(b.children ?? [])])
const signature = (state: EditorState): string[] => flat(pmToDoc(state.doc).blocks).map((b) => `${b.id}:${textOf(b)}`).sort()

describe('무작위 문서 200개', () => {
  test('★ 들여쓰고 내어써도 블록 · 글이 그대로이고 validateDoc 을 지난다', () => {
    let moved = 0
    let lifted = 0
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed)
      const blocks = randomBlocks(next, 0)
      let state = stateOf(blocks)
      const all = flat(blocks).filter((b) => b.type !== 'column' && b.type !== 'column_list')
      const one = (): EditorBlock => all[Math.floor(next() * all.length)]!
      const mode = Math.floor(next() * 3)
      if (mode === 0) state = range(state, one(), one())
      else if (mode === 1) state = pick(state, ...new Set([one(), one(), one()]))
      else {
        const texts = all.filter((b) => findContainerById(state.doc, b.id)!.contentNode.isTextblock)
        const a = texts[Math.floor(next() * texts.length)]!
        const b = texts[Math.floor(next() * texts.length)]!
        state = textSelect(state, a, 0, b, 1)
      }
      const before = signature(state)
      const first = indent(state)
      assert.deepEqual(signature(first.state), before, `들여쓰기 seed ${seed}`)
      if (first.handled) moved += 1
      const second = outdent(first.state)
      assert.deepEqual(signature(second.state), before, `내어쓰기 seed ${seed}`)
      const third = outdent(second.state)
      assert.deepEqual(signature(third.state), before, `두 번째 내어쓰기 seed ${seed}`)
      if (third.state.doc !== first.state.doc) lifted += 1
    }
    assert.ok(moved > 50 && lifted > 50, `움직인 문서가 너무 적다 — ${moved} · ${lifted}`)
  })

  /** 모두 자식을 받는 블록인 문서 — 내어쓰기가 줄 차례를 바꿀 까닭이 없다. */
  const nestable = (list: readonly EditorBlock[]): EditorBlock[] =>
    list.map((b) =>
      b.type === 'heading_2' || b.type === 'column_list' ? blk(`r${counter}`) : { ...b, children: nestable(b.children ?? []) },
    )
  const order = (state: EditorState): string[] => flat(pmToDoc(state.doc).blocks).map((b) => b.id)

  test('★ 내어쓴 뒤 화면의 줄 차례가 그대로 · Tab 뒤 Shift+Tab 이면 원래 모양', () => {
    let lifted = 0
    let round = 0
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed)
      const blocks = nestable(randomBlocks(next, 0))
      const all = flat(blocks)
      const one = (): EditorBlock => all[Math.floor(next() * all.length)]!
      const state = next() < 0.5 ? range(stateOf(blocks), one(), one()) : pick(stateOf(blocks), ...new Set([one(), one(), one()]))
      const out = outdent(state)
      assert.deepEqual(order(out.state), order(state), `내어쓰기 seed ${seed}`)
      if (out.state.doc !== state.doc) lifted += 1

      // 한 덩이(형제 하나에서 끝까지 중 이어진 둘)를 들여썼다가 내어쓴다
      const groups = [blocks, ...all.map((b) => b.children ?? [])].filter((g) => g.length > 1)
      if (groups.length === 0) continue
      const group = groups[Math.floor(next() * groups.length)]!
      const from = 1 + Math.floor(next() * (group.length - 1))
      const chosen = range(stateOf(blocks), group[from]!, group[Math.min(group.length - 1, from + 1)]!)
      const back = outdent(indent(chosen).state)
      assert.equal(shape(back.state), shape(chosen), `왕복 seed ${seed}`)
      round += 1
    }
    assert.ok(lifted > 50 && round > 50, `너무 적다 — ${lifted} · ${round}`)
  })
})

describe('500 블록', () => {
  test('500 블록을 골라 들여쓴다', () => {
    const head = blk('head')
    const blocks = Array.from({ length: 500 }, (_, i) => blk(`n${i}`))
    const state = stateOf([head, ...blocks])
    for (const [label, chosen] of [
      ['이어진 500', range(state, blocks[0]!, blocks[499]!)],
      ['떨어진 250', pick(state, ...blocks.filter((_, i) => i % 2 === 0))],
    ] as const) {
      const t0 = performance.now()
      let out = chosen
      indentCommand(DEPS)(chosen, (tr) => (out = chosen.apply(tr)))
      const t1 = performance.now()
      let back = out
      outdentCommand()(out, (tr) => (back = out.apply(tr)))
      const t2 = performance.now()
      console.log(`# ${label}: 들여쓰기 ${(t1 - t0).toFixed(1)}ms · 내어쓰기 ${(t2 - t1).toFixed(1)}ms`)
      assert.ok(t1 - t0 < 2000 && t2 - t1 < 2000, '2초를 넘는다')
      assert.equal(signature(back).length, 501)
    }
  })
})

// ── 남의 편집 ─────────────────────────────────────────────────────────

const EDITOR_DEPS = { isCollapsed: () => false } as unknown as EditorDeps

describe('이어진 선택 — 남의 편집(문서 통째 갈기)', () => {
  function session(blocks: EditorBlock[]) {
    const base = createBodyYDoc({ blocks })
    const [mine, theirs] = [peer(base, 1), peer(base, 2)]
    const editor = headless(createCollabEditorState(mine.getXmlFragment(BODY_FRAGMENT), EDITOR_DEPS).state)
    const select = (a: EditorBlock, b: EditorBlock) =>
      editor.dispatch(editor.state.tr.setSelection(BlockSelection.create(editor.state.doc, findBlock(editor.state.doc, a.id).pos, findBlock(editor.state.doc, b.id).pos)))
    const remote = (change: Parameters<typeof edit>[1]) => {
      edit(theirs, change)
      exchange(mine, theirs)
    }
    return { editor, select, remote, mine, theirs }
  }
  const type = (id: string, text: string): Parameters<typeof edit>[1] => (tr) => {
    tr.insertText(text, findBlock(tr.doc, id).pos + 2)
  }
  const insertAfter = (id: string, text: string): Parameters<typeof edit>[1] => (tr) => {
    const { pos, node } = findBlock(tr.doc, id)
    tr.insert(pos + node.nodeSize, blockSchema.nodes.blockContainer!.create({ blockId: nextId() }, [blockSchema.nodes.paragraph!.create({ props: {}, format: {} }, blockSchema.text(text))]))
  }
  const remove = (id: string): Parameters<typeof edit>[1] => (tr) => {
    const { pos, node } = findBlock(tr.doc, id)
    tr.delete(pos, pos + node.nodeSize)
  }
  const five = () => [blk('z'), blk('a'), blk('b'), blk('c'), blk('d')]

  test('★ 앞 · 사이 · 끝을 고치고 넣어도 같은 블록들이 고른 채 — 사이에 넣은 것은 든다', () => {
    const [z, a, b, c, d] = five()
    const s = session([z!, a!, b!, c!, d!])
    s.select(a!, c!)
    s.remote(type(z!.id, '앞'))
    assert.deepEqual(selected(s.editor.state), ['a', 'b', 'c'])
    s.remote(type(b!.id, '중'))
    assert.deepEqual(selected(s.editor.state), ['a', '중b', 'c'])
    s.remote(type(c!.id, '끝'))
    assert.deepEqual(selected(s.editor.state), ['a', '중b', '끝c'])
    s.remote(insertAfter(z!.id, '새앞'))
    assert.deepEqual(selected(s.editor.state), ['a', '중b', '끝c'])
    s.remote(insertAfter(a!.id, '새중'))
    assert.deepEqual(selected(s.editor.state), ['a', '새중', '중b', '끝c'])
    s.remote(insertAfter(c!.id, '새끝'))
    assert.deepEqual(selected(s.editor.state), ['a', '새중', '중b', '끝c'])
    s.remote(remove(b!.id))
    assert.deepEqual(selected(s.editor.state), ['a', '새중', '끝c'])
  })

  test('★ 한쪽 끝이 지워지면 남은 블록들의 범위 · 모두 지워지면 가까운 캐럿', () => {
    const [z, a, b, c, d] = five()
    const s = session([z!, a!, b!, c!, d!])
    s.select(a!, c!)
    s.remote(remove(a!.id))
    assert.deepEqual(selected(s.editor.state), ['b', 'c'])
    s.remote(remove(c!.id))
    assert.deepEqual(selected(s.editor.state), ['b'])
    s.remote(remove(b!.id))
    const sel = s.editor.state.selection
    assert.ok(!isBlockSelection(sel), '남은 것이 없다')
    assert.equal(sel.$from.parent.textContent, 'd', '지워진 자리의 다음 블록 — 문서 끝이 아니라 가까운 곳')
  })

  test('늘린 방향(anchor 가 아래)이 남의 편집 뒤에도 남고 Delete 는 고른 것만 지운다', () => {
    const [z, a, b, c, d] = five()
    const s = session([z!, a!, b!, c!, d!])
    s.select(c!, a!)
    s.remote(type(z!.id, '앞'))
    const sel = s.editor.state.selection
    assert.ok(isBlockSelection(sel) && sel.$anchorBlock.pos > sel.$headBlock.pos)
    deleteBlockSelectionCommand({ isCollapsed: () => false })(s.editor.state, s.editor.dispatch)
    assert.equal(shape(s.editor.state), '앞z d')
  })

  test('내 실행 취소 뒤에도 블록 선택이 남는다', () => {
    const [z, a, b] = [blk('z'), blk('a'), blk('b')]
    const s = session([z, a, b])
    s.select(a, b)
    indentCommand(DEPS)(s.editor.state, s.editor.dispatch)
    assert.equal(shape(s.editor.state), 'z(a b)')
    yUndoPluginKey.getState(s.editor.state)!.undoManager.undo()
    assert.equal(shape(s.editor.state), 'z a b')
    assert.deepEqual(selected(s.editor.state), ['a', 'b'])
  })
})

describe('이어진 선택 — 내가 친 것의 대응은 전과 같다', () => {
  test('★ 앞에 넣기 · 사이를 지우기 · 끝 블록 지우기는 매핑 그대로', () => {
    const [z, a, b, c, d] = [blk('z'), blk('a'), blk('b'), blk('c'), blk('d')]
    const state = range(stateOf([z, a, b, c, d]), a, c)
    const apply = (tr: ReturnType<typeof state.tr.insertText>) => state.apply(tr)
    const inserted = apply(state.tr.insertText('!', posOf(state, z) + 2))
    assert.deepEqual(selected(inserted), ['a', 'b', 'c'])
    const between = apply(state.tr.delete(posOf(state, b), posOf(state, b) + state.doc.nodeAt(posOf(state, b))!.nodeSize))
    assert.deepEqual(selected(between), ['a', 'c'])
    // 끝 블록을 내가 지우면 그 자리의 다음 블록까지 — 전부터의 동작 그대로
    const end = apply(state.tr.delete(posOf(state, c), posOf(state, c) + state.doc.nodeAt(posOf(state, c))!.nodeSize))
    assert.deepEqual(selected(end), ['a', 'b', 'd'])
  })
})
