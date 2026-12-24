/** 제목에서 본문 첫머리로 — HT-1 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { EditorState } from '@tiptap/pm/state'

import type { BlockType } from '../block/types.ts'
import { textRun } from '../contracts/rich-text.ts'
import { caretAtHead } from './body-head.ts'
import type { EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { blockSchema } from './schema.ts'
import { setSuggestionMode, suggestionModePlugin } from './suggestion-mode.ts'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NEW = id(99)

function blk(n: number, type: BlockType, text = '', children: EditorBlock[] = []): EditorBlock {
  return { id: id(n), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

function run(blocks: EditorBlock[], { create = true, suggesting = false } = {}) {
  let state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [suggestionModePlugin()] })
  if (suggesting) state = state.apply(setSuggestionMode(state.tr, id(7)))
  const next = state.apply(caretAtHead(state, create, NEW))
  next.doc.check()
  const { $from } = next.selection
  return { ids: pmToDoc(next.doc).blocks.map((b) => b.id), caretIn: $from.node(-1).attrs.id ?? $from.node(-1).attrs.blockId, offset: $from.parentOffset }
}

describe('caretAtHead', () => {
  test('★ 첫 블록이 빈 문단이면 늘리지 않는다', () => {
    assert.deepEqual(run([blk(1, 'paragraph'), blk(2, 'paragraph', '가')]), { ids: [id(1), id(2)], caretIn: id(1), offset: 0 })
  })

  test('★ 첫 블록에 글이 있으면 그 앞에 새 문단', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가')]), { ids: [NEW, id(1)], caretIn: NEW, offset: 0 })
  })

  test('글을 담지 않는 블록 · 빈 제목 · 자식이 있는 빈 문단 앞에도 새 문단', () => {
    for (const first of [blk(1, 'image'), blk(1, 'divider'), blk(1, 'heading_1'), blk(1, 'paragraph', '', [blk(3, 'paragraph', '자식')])]) {
      assert.deepEqual(run([first, blk(2, 'paragraph', '가')]), { ids: [NEW, id(1), id(2)], caretIn: NEW, offset: 0 }, first.type)
    }
  })

  test('★ ↓ 는 만들지 않고 첫 글자 앞에 캐럿만', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가나')], { create: false }), { ids: [id(1)], caretIn: id(1), offset: 0 })
  })

  test('★ 제안 모드에서는 만들지 않는다', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가나')], { suggesting: true }), { ids: [id(1)], caretIn: id(1), offset: 0 })
  })
})
