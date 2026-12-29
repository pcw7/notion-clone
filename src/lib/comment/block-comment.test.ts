/** 블록 통째에 코멘트의 순수 규칙 — 부르는 글 · 단축키가 고르는 길 · 말풍선 · 블록 칠(KM-1 · F-05-07). DB · DOM 없음. */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'

import { createBodyYDoc } from '../collab/ydoc.ts'
import { textRun } from '../contracts/rich-text.ts'
import { BlockSelection } from '../editor/block-selection.ts'
import type { EditorBlock } from '../editor/document.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import { findContainerById } from '../editor/pm-blocks.ts'
import { blockSchema } from '../editor/schema.ts'
import { blockLabelIn, commentShortcutTarget } from './block-comment.ts'
import { BLOCK_COMMENT_ATTR, blockCommentMarks, commentDecorations, type AnchoredThread } from './highlight.ts'

const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'bbbbbbbb-1111-4111-8111-111111111111'
const C = 'cccccccc-1111-4111-8111-111111111111'

const blk = (id: string, type: EditorBlock['type'], text = '', children: EditorBlock[] = []): EditorBlock => ({
  id,
  type,
  title: text === '' ? [] : [textRun(text)],
  properties: {},
  format: {},
  children,
})

const stateOf = (blocks: EditorBlock[]): EditorState => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }) })
const inside = (state: EditorState, id: string): number => findContainerById(state.doc, id)!.contentPos + 1
const selectText = (state: EditorState, from: number, to = from): EditorState =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))

describe('블록을 부르는 글', () => {
  test('글이 있으면 따옴표 안의 앞부분 — 길면 40자에서 자른다', () => {
    const state = stateOf([blk(A, 'paragraph', '짧은 글'), blk(B, 'heading_1', '가'.repeat(60))])
    assert.equal(blockLabelIn(state.doc, A), '“짧은 글”')
    assert.equal(blockLabelIn(state.doc, B), `“${'가'.repeat(40)}…”`)
  })

  test('★ 글이 없으면 종류 이름 · 없는 블록은 null', () => {
    const state = stateOf([blk(A, 'divider'), blk(B, 'image'), blk(C, 'paragraph')])
    assert.equal(blockLabelIn(state.doc, A), '구분선')
    assert.equal(blockLabelIn(state.doc, B), '이미지')
    assert.equal(blockLabelIn(state.doc, C), '텍스트')
    assert.equal(blockLabelIn(state.doc, 'dddddddd-1111-4111-8111-111111111111'), null)
  })
})

describe('Mod+Shift+M 이 여는 것', () => {
  const state = stateOf([blk(A, 'paragraph', '가나다라'), blk(B, 'divider'), blk(C, 'paragraph', '마바')])

  test('캐럿만 있으면 그 블록 · 글을 골랐으면 글자 코멘트', () => {
    assert.deepEqual(commentShortcutTarget(selectText(state, inside(state, A) + 2)), { kind: 'block', blockId: A })
    assert.deepEqual(commentShortcutTarget(selectText(state, inside(state, A), inside(state, A) + 2)), { kind: 'text' })
  })

  test('★ 블록을 넘는 글 선택 · 블록 여럿은 아무것도 열지 않는다', () => {
    assert.equal(commentShortcutTarget(selectText(state, inside(state, A), inside(state, C) + 1)), null)
    const a = findContainerById(state.doc, A)!.pos
    const c = findContainerById(state.doc, C)!.pos
    assert.equal(commentShortcutTarget(state.apply(state.tr.setSelection(BlockSelection.create(state.doc, a, c)))), null)
  })

  test('블록 하나를 골랐으면 그 블록 — 블록 선택 · 노드 선택', () => {
    const at = findContainerById(state.doc, B)!
    const block = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, at.pos, at.pos)))
    assert.deepEqual(commentShortcutTarget(block), { kind: 'block', blockId: B })
    const node = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, at.contentPos)))
    assert.deepEqual(commentShortcutTarget(node), { kind: 'block', blockId: B })
  })
})

describe('말풍선', () => {
  const comment = { deleted: false }
  const thread = (id: string, blockId: string, over: Record<string, unknown> = {}) => ({
    id,
    blockId,
    anchor: null,
    onPage: false,
    comments: [comment],
    ...over,
  })

  test('★ 블록마다 하나 — 수는 살아 있는 코멘트의 합 · 누르면 가장 새 스레드', () => {
    const marks = blockCommentMarks([thread('d1', A, { comments: [comment, comment, { deleted: true }] }), thread('d2', B), thread('d3', A)])
    assert.deepEqual(marks, [
      { blockId: A, discussionId: 'd3', count: 3 },
      { blockId: B, discussionId: 'd2', count: 1 },
    ])
  })

  test('글자 스레드 · 페이지 스레드는 세지 않는다', () => {
    assert.deepEqual(blockCommentMarks([thread('d1', A, { anchor: {} }), thread('d2', B, { onPage: true })]), [])
  })
})

describe('블록 칠', () => {
  const threads: AnchoredThread[] = [
    { discussionId: 'd1', blockId: A, anchor: null },
    { discussionId: 'd2', blockId: A, anchor: null },
  ]
  const painted = (state: EditorState): string[] => {
    const ydoc = createBodyYDoc({ blocks: [] })
    return commentDecorations(state.doc, ydoc, threads).map((d) => {
      const attrs = (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs
      assert.equal(attrs[BLOCK_COMMENT_ATTR], 'true')
      return state.doc.textBetween(d.from, d.to)
    })
  }

  test('★ 스레드가 여럿이어도 한 번 · 자식은 칠하지 않는다', () => {
    assert.deepEqual(painted(stateOf([blk(A, 'paragraph', '부모', [blk(B, 'paragraph', '자식')])])), ['부모'])
  })

  test('★ 블록이 옮겨져도 따라가고 지워지면 사라진다', () => {
    assert.deepEqual(painted(stateOf([blk(B, 'paragraph', '앞'), blk(C, 'toggle', '토글', [blk(A, 'paragraph', '옮긴 글')])])), ['옮긴 글'])
    assert.deepEqual(painted(stateOf([blk(B, 'paragraph', '남은 글')])), [])
  })
})
