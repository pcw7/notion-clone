/**
 * 되돌리기 · 다시 하기의 캐럿 — FX-42 (DB 없음 · EditorView 없음)
 *
 *   ① ★ 편집마다 — 캐럿을 두고 편집하고 되돌리면 그 블록의 그 자리, 다시 하면 편집 직후의 자리
 *   ② ★ 두 사람 — 되돌리는 사이 남이 같은 블록 · 다른 블록에 친다 · 블록이 남에게 지워졌다
 *   ③ ★ 잇따라 세 번 되돌리고 세 번 다시 하기
 *   ④ ★ 되돌린 뒤 온 남의 편집은 캐럿을 옮기지 않는다 — 라이브러리가 남긴 선택이 다음 갱신에 얹히지 않는다
 *   ⑤ ★ 플러그인 값이 앞의 `EditorState` 를 붙들지 않는다 — 붙들면 문서를 연 뒤의 상태가 모두 사슬로 남는다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import * as Y from 'yjs'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { yUndoPluginKey } from 'y-prosemirror'

import { TABLE_CELLS_KEY } from '../block/table.ts'
import type { BlockType } from '../block/types.ts'
import { textRun } from '../contracts/rich-text.ts'
import { isBlockSelection } from '../editor/block-selection.ts'
import type { EditorDeps } from '../editor/create-editor.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createEditorKeymap } from '../editor/keymap.ts'
import { containerAt, findContainerById, inTableCell } from '../editor/pm-blocks.ts'
import { editTableStructureCommand } from '../editor/table-structure.ts'
import { changesSince, exchange, headless, peer, type BoundEditor } from '../testing/collab-peers.ts'
import { createCollabEditorState } from './collab-editor.ts'
import { BODY_FRAGMENT, createBodyYDoc } from './ydoc.ts'

/** 노드 뷰 · 업로드는 이 검사에 닿지 않는다. */
const DEPS = {
  isCollapsed: () => false,
  toggleCollapsed: () => undefined,
  openPage: () => undefined,
  pageRefTitle: () => undefined,
  pageIcon: () => null,
  mentionLabel: () => undefined,
  emojiLabel: () => undefined,
  workspaceId: 'ws',
  uploadImage: () => Promise.reject(new Error('검사에서 올리지 않는다')),
} as unknown as EditorDeps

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
const p = (text: string, children: EditorBlock[] = []) => blk('paragraph', text, children)

type Participant = { readonly ydoc: Y.Doc; readonly editor: BoundEditor; readonly deps: EditorDeps }

function participant(base: Y.Doc, clientId: number): Participant {
  const ydoc = peer(base, clientId)
  const { state, deps } = createCollabEditorState(ydoc.getXmlFragment(BODY_FRAGMENT), DEPS)
  return { ydoc, editor: headless(state), deps }
}

function press({ editor, deps }: Participant, key: string): boolean {
  const command = createEditorKeymap(deps)[key]
  assert.ok(command !== undefined, `키맵에 ${key} 가 없다`)
  return command(editor.state, editor.dispatch)
}

/** 되돌리기 한 칸을 끊는다 — UndoManager 는 500ms 안의 편집을 한 칸으로 묶는다. */
const separate = ({ editor }: Participant): void => yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing()

function textStart({ editor }: Participant, blockId: string): number {
  const info = findContainerById(editor.state.doc, blockId)
  assert.ok(info !== null, `블록이 없다: ${blockId}`)
  return info.contentPos + 1
}

function caret(who: Participant, blockId: string, offset: number): void {
  const at = textStart(who, blockId) + offset
  who.editor.dispatch(who.editor.state.tr.setSelection(TextSelection.create(who.editor.state.doc, at)))
}

function type(who: Participant, text: string): void {
  who.editor.dispatch(who.editor.state.tr.insertText(text))
}

/** 캐럿이 있는 곳 — `블록의 글|글 안의 자리`. 표 칸 안이면 `칸의 글|칸 안의 자리`. */
function at({ editor }: Participant): string {
  const { $head } = editor.state.selection
  if (!inTableCell($head)) assert.ok(containerAt($head) !== null, '캐럿이 블록 밖이다')
  return `${$head.parent.textContent}|${$head.parentOffset}`
}

/** 편집을 하고, 되돌리고, 다시 한다 — 각 단계의 캐럿. */
function cycle(me: Participant, edit: () => void): { edited: string; undone: string; redone: string } {
  separate(me)
  edit()
  const edited = at(me)
  assert.equal(press(me, 'Mod-z'), true, '되돌릴 것이 없다')
  const undone = at(me)
  assert.equal(press(me, 'Mod-Shift-z'), true, '다시 할 것이 없다')
  return { edited, undone, redone: at(me) }
}

/** 문단 넷 — 글과 길이가 서로 다르다(자리가 섞이면 드러난다). */
function four(): { me: Participant; base: Y.Doc; ids: string[] } {
  const blocks = [p('첫째 문단'), p('둘째'), p('셋째 문단이다'), p('넷째 문단 끝')]
  const base = createBodyYDoc({ blocks })
  return { me: participant(base, 100), base, ids: blocks.map((b) => b.id) }
}

describe('① 편집마다 — 되돌리면 캐럿이 제자리', () => {
  /** 되돌린 뒤의 기대는 "편집 전에 캐럿을 둔 곳", 다시 한 뒤의 기대는 "편집 직후의 곳". */
  function check(me: Participant, edit: () => void): void {
    const before = at(me)
    const { edited, undone, redone } = cycle(me, edit)
    assert.deepEqual({ undone, redone }, { undone: before, redone: edited })
  }

  test('★ 글 치기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => type(me, '가나'))
  })

  test('★ 블록 나누기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => assert.equal(press(me, 'Enter'), true))
  })

  test('★ 블록 합치기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 0)
    check(me, () => assert.equal(press(me, 'Backspace'), true))
  })

  test('★ 위로 옮기기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => assert.equal(press(me, 'Mod-Shift-ArrowUp'), true))
  })

  test('★ 아래로 옮기기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => assert.equal(press(me, 'Mod-Shift-ArrowDown'), true))
  })

  test('★ 들여쓰기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => assert.equal(press(me, 'Tab'), true))
  })

  test('★ 내어쓰기 — 뒤 형제가 있다', () => {
    const child = p('가운데 자식')
    const blocks = [p('부모', [p('앞 자식'), child, p('뒤 자식 글')]), p('마지막')]
    const me = participant(createBodyYDoc({ blocks }), 101)
    caret(me, child.id, 3)
    check(me, () => assert.equal(press(me, 'Shift-Tab'), true))
  })

  test('★ 타입 바꾸기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => assert.equal(press(me, 'Mod-Alt-1'), true))
  })

  test('★ 블록 지우기', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    check(me, () => {
      const info = findContainerById(me.editor.state.doc, ids[2]!)!
      me.editor.dispatch(me.editor.state.tr.delete(info.pos, info.pos + info.node.nodeSize))
    })
  })

  test('★ 여러 블록에 걸친 글 선택을 들여쓰기 — 앵커 · 헤드가 각각 제자리', () => {
    const { me, ids } = four()
    const from = textStart(me, ids[1]!) + 1
    const to = textStart(me, ids[2]!) + 3
    me.editor.dispatch(me.editor.state.tr.setSelection(TextSelection.create(me.editor.state.doc, from, to)))
    const picked = () => {
      const { $anchor, $head } = me.editor.state.selection
      return [`${$anchor.parent.textContent}|${$anchor.parentOffset}`, `${$head.parent.textContent}|${$head.parentOffset}`]
    }
    const before = picked()
    separate(me)
    assert.equal(press(me, 'Tab'), true)
    assert.equal(press(me, 'Mod-z'), true)
    assert.deepEqual(picked(), before)
    assert.equal(press(me, 'Mod-Shift-z'), true)
    assert.deepEqual(picked(), before)
  })

  const row = (...cells: string[]) => blk('table_row', '', [], { [TABLE_CELLS_KEY]: cells.map((c) => [textRun(c)]) })
  function grid(): { me: Participant; tableId: string; cell: (r: number, c: number, offset: number) => void } {
    const t = blk('table', '', [row('가일', '나일이', '다일'), row('가이', '나이', '다이'), row('가삼', '나삼이다', '다삼')])
    const me = participant(createBodyYDoc({ blocks: [p('위'), t, p('아래')] }), 102)
    const cell = (r: number, c: number, offset: number) => {
      const info = findContainerById(me.editor.state.doc, t.id)!
      let pos = info.contentPos + 1
      for (let i = 0; i < r; i += 1) pos += info.contentNode.child(i).nodeSize
      pos += 1
      for (let i = 0; i < c; i += 1) pos += info.contentNode.child(r).child(i).nodeSize
      me.editor.dispatch(me.editor.state.tr.setSelection(TextSelection.create(me.editor.state.doc, pos + 1 + offset)))
    }
    return { me, tableId: t.id, cell }
  }

  for (const change of [
    { kind: 'move_row', from: 2, to: 0 },
    { kind: 'move_row', from: 0, to: 2 },
    { kind: 'move_column', from: 1, to: 0 },
    { kind: 'move_column', from: 0, to: 2 },
  ] as const) {
    test(`★ 표 — ${change.kind} ${change.from}→${change.to}`, () => {
      const { me, tableId, cell } = grid()
      cell(change.kind === 'move_row' ? change.from : 2, change.kind === 'move_row' ? 1 : change.from, 1)
      check(me, () => assert.equal(editTableStructureCommand(tableId, change, nextId)(me.editor.state, me.editor.dispatch), true))
    })
  }

  test('★ 표 — 블록 메뉴에서 옮기면(표를 통째로 고른 채) 되돌린 캐럿은 적어 둔 칸으로', () => {
    const { me, tableId, cell } = grid()
    cell(2, 1, 1)
    const before = at(me)
    assert.equal(press(me, 'Escape'), true)
    assert.ok(isBlockSelection(me.editor.state.selection), '전제: 표를 통째로 골랐다')
    separate(me)
    assert.equal(editTableStructureCommand(tableId, { kind: 'move_row', from: 2, to: 1 }, nextId)(me.editor.state, me.editor.dispatch), true)
    assert.equal(at(me), before, '전제: 명령이 캐럿을 옮긴 칸에 둔다')
    assert.equal(press(me, 'Mod-z'), true)
    assert.equal(at(me), before)
    assert.equal(press(me, 'Mod-Shift-z'), true)
    assert.equal(at(me), before)
  })

  test('★ 표 — 캐럿이 옮기는 행 밖에 있다', () => {
    const { me, tableId, cell } = grid()
    cell(1, 1, 1)
    check(me, () =>
      assert.equal(editTableStructureCommand(tableId, { kind: 'move_row', from: 2, to: 0 }, nextId)(me.editor.state, me.editor.dispatch), true),
    )
  })
})

describe('② 두 사람', () => {
  test('★ 같은 블록 앞쪽에 남이 친 글이 있으면 상대 위치를 따른다 — 적어 둔 자리(글자 수)가 아니다', () => {
    const { me, base, ids } = four()
    const other = participant(base, 200)
    caret(me, ids[2]!, 3)
    separate(me)
    type(me, '나')
    exchange(me.ydoc, other.ydoc)
    caret(other, ids[2]!, 0)
    type(other, '남이 ')
    exchange(me.ydoc, other.ydoc)
    assert.equal(press(me, 'Mod-z'), true)
    assert.equal(at(me), '남이 셋째 문단이다|6')
  })

  test('★ 남이 다른 블록에 친 뒤에도 옮기기를 되돌리면 옮겼던 블록의 그 자리', () => {
    const { me, base, ids } = four()
    const other = participant(base, 201)
    caret(me, ids[2]!, 3)
    separate(me)
    assert.equal(press(me, 'Mod-Shift-ArrowUp'), true)
    exchange(me.ydoc, other.ydoc)
    caret(other, ids[3]!, 0)
    type(other, '남 ')
    exchange(me.ydoc, other.ydoc)
    assert.equal(press(me, 'Mod-z'), true)
    assert.equal(at(me), '셋째 문단이다|3')
  })

  test('★ 적어 둔 블록을 남이 지웠으면 던지지 않고 지금 길에 맡긴다', () => {
    const { me, base, ids } = four()
    const other = participant(base, 202)
    caret(me, ids[2]!, 3)
    separate(me)
    type(me, '나')
    exchange(me.ydoc, other.ydoc)
    const info = findContainerById(other.editor.state.doc, ids[2]!)!
    other.editor.dispatch(other.editor.state.tr.delete(info.pos, info.pos + info.node.nodeSize))
    exchange(me.ydoc, other.ydoc)
    caret(me, ids[0]!, 1)
    press(me, 'Mod-z')
    assert.equal(at(me), '첫째 문단|1')
  })

  test('★ 옮긴 뒤 캐럿을 다른 블록에 두고 되돌리면 옮겼던 블록으로 온다', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    separate(me)
    assert.equal(press(me, 'Tab'), true)
    caret(me, ids[0]!, 1)
    assert.equal(press(me, 'Mod-z'), true)
    assert.equal(at(me), '셋째 문단이다|3')
  })
})

describe('③ 잇따라', () => {
  test('★ 세 번 되돌리고 세 번 다시 하기 — 걸음마다 그 편집의 블록에 캐럿', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    const before: string[] = []
    const after: string[] = []
    for (const key of ['Mod-Shift-ArrowUp', 'Tab', 'Mod-Shift-ArrowUp'] as const) {
      // 셋째 편집은 다른 블록에서
      if (before.length === 2) caret(me, ids[3]!, 5)
      separate(me)
      before.push(at(me))
      assert.equal(press(me, key), true, key)
      after.push(at(me))
    }
    const undone = [2, 1, 0].map(() => {
      assert.equal(press(me, 'Mod-z'), true)
      return at(me)
    })
    assert.deepEqual(undone, [...before].reverse())
    const redone = [0, 1, 2].map(() => {
      assert.equal(press(me, 'Mod-Shift-z'), true)
      return at(me)
    })
    // 사이에 캐럿을 다른 블록으로 옮겼어도 다시 하기는 그 편집 직후의 블록으로
    assert.deepEqual(redone, after)
  })

  test('★ 500ms 안에 묶인 글 치기 — 다시 하면 마지막 글자 뒤', () => {
    const { me, ids } = four()
    caret(me, ids[2]!, 3)
    separate(me)
    type(me, '가')
    type(me, '나')
    const edited = at(me)
    assert.equal(press(me, 'Mod-z'), true)
    caret(me, ids[0]!, 1)
    assert.equal(press(me, 'Mod-Shift-z'), true)
    assert.equal(at(me), edited)
  })
})

describe('④ 되돌린 뒤의 남의 편집', () => {
  test('★ 되돌리고 곧바로 남의 편집이 와도 캐럿은 그대로다', () => {
    const { me, base, ids } = four()
    const other = participant(base, 203)
    caret(me, ids[0]!, 2)
    separate(me)
    type(me, '가')
    // 같은 블록의 다른 자리에 둔다 — 상대 위치를 그대로 두는 장면이라 라이브러리가 남긴 자리(2)와 갈린다
    caret(me, ids[0]!, 0)
    assert.equal(press(me, 'Mod-z'), true)
    const settled = at(me)
    assert.equal(settled, '첫째 문단|0')
    // 남의 것만 받는다(`exchange` 는 빈 갱신을 먼저 얹어 남은 선택이 지워진다)
    Y.applyUpdate(other.ydoc, Y.encodeStateAsUpdate(me.ydoc))
    caret(other, ids[3]!, 0)
    type(other, '남 ')
    Y.applyUpdate(me.ydoc, changesSince(other.ydoc, me.ydoc))
    assert.equal(at(me), settled)
  })
})

describe('⑤ 메모리', () => {
  test('★ 어느 플러그인의 값도 앞의 EditorState 를 들지 않는다', () => {
    const { me, ids } = four()
    caret(me, ids[1]!, 1)
    type(me, '가')
    type(me, '나')
    const { state } = me.editor
    const holders = state.plugins.flatMap((plugin) => {
      const value: unknown = plugin.getState(state)
      const fields = typeof value === 'object' && value !== null ? [value, ...Object.values(value)] : []
      return fields.some((field) => field instanceof EditorState) ? [(plugin as unknown as { key: string }).key] : []
    })
    assert.deepEqual(holders, [])
  })
})
