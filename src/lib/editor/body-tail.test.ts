/** 본문 아래 빈 자리를 누르면 이어 쓴다 — BE-1 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { EditorState } from '@tiptap/pm/state'

import type { BlockType } from '../block/types.ts'
import { textRun } from '../contracts/rich-text.ts'
import { caretAtTail } from './body-tail.ts'
import type { EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { blockSchema } from './schema.ts'
import { setSuggestionMode, suggestionModePlugin } from './suggestion-mode.ts'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NEW = id(99)

function blk(n: number, type: BlockType, text = '', children: EditorBlock[] = []): EditorBlock {
  return { id: id(n), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

function run(blocks: EditorBlock[], suggesting = false) {
  let state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [suggestionModePlugin()] })
  if (suggesting) state = state.apply(setSuggestionMode(state.tr, id(7)))
  const next = state.apply(caretAtTail(state, NEW))
  next.doc.check()
  const { $from } = next.selection
  return { ids: pmToDoc(next.doc).blocks.map((b) => b.id), caretIn: $from.node(-1).attrs.id ?? $from.node(-1).attrs.blockId, offset: $from.parentOffset }
}

describe('caretAtTail', () => {
  test('★ 마지막에 글이 있으면 그 뒤에 새 문단을 만들고 캐럿을 둔다', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가')]), { ids: [id(1), NEW], caretIn: NEW, offset: 0 })
  })

  test('★ 마지막이 빈 문단이면 늘리지 않는다', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가'), blk(2, 'paragraph')]), { ids: [id(1), id(2)], caretIn: id(2), offset: 0 })
  })

  test('글을 담지 않는 블록 · 빈 제목 · 자식이 있는 빈 문단 뒤에는 새 문단', () => {
    for (const last of [blk(2, 'divider'), blk(2, 'heading_1'), blk(2, 'paragraph', '', [blk(3, 'paragraph', '자식')])]) {
      assert.deepEqual(run([blk(1, 'paragraph', '가'), last]), { ids: [id(1), id(2), NEW], caretIn: NEW, offset: 0 }, last.type)
    }
  })

  test('★ 제안 모드에서는 만들지 않는다 — 마지막 글자 뒤에 캐럿만', () => {
    assert.deepEqual(run([blk(1, 'paragraph', '가나')], true), { ids: [id(1)], caretIn: id(1), offset: 2 })
  })
})
