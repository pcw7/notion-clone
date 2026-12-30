/**
 * 빈 토글 안내 — 어디에 서는가 · 눌렀을 때 · 바뀐 블록만 다시 셈한다 (TG-1 · F-01-13)
 *
 * 보이는 것(읽기 전용 · 접힘에서 숨기기)은 CSS 라 `scripts/e2e-editor.mjs` 가 본다.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@tiptap/pm/state'
import { history, undo } from '@tiptap/pm/history'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import type { EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { emptyTogglePlugin, emptyTogglePluginKey, emptyTogglesIn, emptyTogglesOf, fillEmptyToggleCommand } from './empty-toggle-plugin.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const blk = (id: string, type: BlockType, children: EditorBlock[] = [], properties: Record<string, unknown> = {}): EditorBlock => ({
  id, type, title: [textRun('글')], properties, format: {}, children,
})
const stateOf = (blocks: EditorBlock[]) =>
  EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [history(), emptyTogglePlugin()] })
const idsOf = (state: EditorState) =>
  emptyTogglePluginKey.getState(state)!.find().map((d) => (d.spec as { blockId: string }).blockId)

describe('어디에 서는가', () => {
  test('자식 없는 토글 · 토글 제목만 — 중첩까지 · 자리는 내용 바로 뒤', () => {
    const empty = nextId()
    const heading = nextId()
    const full = nextId()
    const nested = nextId()
    const state = stateOf([
      blk(empty, 'toggle'),
      blk(nextId(), 'paragraph'),
      blk(heading, 'heading_2', [], { is_toggleable: true }),
      blk(nextId(), 'heading_2'),
      blk(full, 'toggle', [blk(nested, 'toggle')]),
    ])
    assert.deepEqual(idsOf(state), [empty, heading, nested])
    for (const { offset, blockId } of emptyTogglesOf(state.doc)) {
      const info = findContainerById(state.doc, blockId)!
      assert.equal(offset, info.pos + 1 + info.node.child(0).nodeSize)
    }
  })

  test('맨 위 노드가 블록 묶음이어도(동기화 블록 사본의 중첩 편집기) 토글 안에 선다', () => {
    const empty = nextId()
    const nested = nextId()
    const group = docToPm({ blocks: [blk(empty, 'toggle'), blk(nextId(), 'toggle', [blk(nested, 'toggle')])] }).child(0)
    assert.equal(group.type.name, 'blockGroup')
    const state = EditorState.create({ schema: blockSchema, doc: group, plugins: [emptyTogglePlugin()] })
    const widgets = emptyTogglePluginKey.getState(state)!.find()
    assert.deepEqual(idsOf(state), [empty, nested])
    for (const w of widgets) {
      const parent = state.doc.resolve(w.from).parent
      assert.equal(parent.type.name, 'blockContainer')
      assert.equal(parent.attrs.blockId, (w.spec as { blockId: string }).blockId)
    }
  })

  test('바뀌지 않은 블록은 다시 셈하지 않는다', () => {
    const a = nextId()
    const state = stateOf([blk(a, 'toggle', [blk(nextId(), 'toggle')]), blk(nextId(), 'paragraph')])
    const before = emptyTogglesIn(state.doc.child(0).child(0))
    const typed = state.apply(state.tr.insertText('x', state.doc.content.size - 3))
    assert.notEqual(typed.doc, state.doc)
    assert.equal(emptyTogglesIn(typed.doc.child(0).child(0)), before)
    assert.equal(idsOf(typed).length, 1)
  })
})

describe('위젯 집합', () => {
  test('글자를 치면 옮겨 쓰고 · 통째 갈아 끼우기에는 다시 만든다', () => {
    const a = nextId()
    const b = nextId()
    let state = stateOf([blk(a, 'toggle'), blk(b, 'toggle'), blk(nextId(), 'paragraph')])
    state = state.apply(state.tr.insertText('x', state.doc.content.size - 3))
    assert.deepEqual(idsOf(state), [a, b])
    // 협업 바인딩처럼 문서 전체를 같은 노드로 갈아 끼운다 — 자리 옮기기로는 위젯이 떨어진다
    const whole = state.apply(state.tr.replaceWith(0, state.doc.content.size, state.doc.content))
    assert.deepEqual(idsOf(whole), [a, b])
  })
})

describe('누르면', () => {
  test('빈 문단 자식 하나 · 캐럿은 그 안 · 되돌리기 한 번', () => {
    const t = nextId()
    const child = nextId()
    let state = stateOf([blk(t, 'toggle')])
    const dispatch = (tr: Parameters<EditorState['apply']>[0]) => {
      state = state.apply(tr)
    }
    assert.ok(fillEmptyToggleCommand(t, () => child)(state, dispatch))
    const [toggle] = pmToDoc(state.doc).blocks
    assert.deepEqual(toggle.children!.map((c) => [c.id, c.type]), [[child, 'paragraph']])
    assert.equal(state.selection.$from.parent.type.name, 'paragraph')
    assert.equal(state.selection.$from.node(-1).attrs.blockId, child)
    assert.deepEqual(idsOf(state), [])
    assert.equal(fillEmptyToggleCommand(t)(state), false)
    undo(state, dispatch)
    assert.equal(pmToDoc(state.doc).blocks[0].children!.length, 0)
    assert.deepEqual(idsOf(state), [t])
  })
})
