/**
 * 버튼 블록의 "어디서 왔나" 표시 — 복제 · 붙여넣기 (BB-1 · F-08-06)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BB-1]
 *
 *   ① 붙여넣기(`withFreshBlockIds`) — 버튼에만 옛 id 가 붙는다 · 다른 블록에는 붙지 않고 묻어 온 표시도 빠진다 · 남긴 id(잘라 붙이기)에는 붙지 않는다
 *   ② ⋮⋮ 복제(`duplicateBlockSelectionCommand`) — 버튼에만 붙는다 · 자식으로 든 버튼도
 *   ③ 겹친 id 를 새로 받을 때(`findBlockIdFixes`) — 버튼이면 옛 id 를 들고 간다 · 비어 있던 id 에는 없다
 *   ④ 정화(`sanitizeBlockAttrs`) — 버튼 아닌 타입의 표시는 지운다 · uuid 가 아니면 지운다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EditorState, type Command } from '@tiptap/pm/state'

import { textRun } from '../contracts/rich-text.ts'
import { COPIED_FROM_KEY, copiedFromOf } from '../block/button.ts'
import { sanitizeBlockAttrs } from '../block/props.ts'
import type { BlockType } from '../block/types.ts'
import { blockSchema } from './schema.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findBlockIdFixes } from './block-id-plugin.ts'
import { withFreshBlockIds } from './block-clipboard.ts'
import { BlockSelection, duplicateBlockSelectionCommand } from './block-selection.ts'
import { findContainerById } from './pm-blocks.ts'
import type { EditorBlock } from './document.ts'

const blk = (id: string, type: BlockType = 'paragraph', properties: Record<string, unknown> = {}, children: EditorBlock[] = []): EditorBlock => ({
  id,
  type,
  title: type === 'button' ? [] : [textRun('글')],
  properties,
  format: {},
  children,
})

describe('① 붙여넣기 — withFreshBlockIds', () => {
  test('★ 버튼에만 옛 id 가 붙는다 — 문단 · 자식으로 든 버튼 · 묻어 온 표시', () => {
    const [b, p, inner, stale] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const fresh = withFreshBlockIds([
      blk(b, 'button', { label: '눌러' }),
      blk(p, 'paragraph', { [COPIED_FROM_KEY]: stale }),
      blk(randomUUID(), 'toggle', {}, [blk(inner, 'button')]),
    ])
    assert.equal(copiedFromOf(fresh[0].properties), b)
    assert.equal(fresh[0].properties?.label, '눌러', '다른 속성은 그대로')
    assert.notEqual(fresh[0].id, b)
    assert.equal(fresh[1].properties !== undefined && COPIED_FROM_KEY in fresh[1].properties, false, '문단에는 표시가 없다 · 묻어 온 것도 빠진다')
    assert.equal(copiedFromOf(fresh[2].children?.[0].properties), inner)
  })

  test('남긴 id(같은 페이지의 잘라 붙이기)는 새 블록이 아니므로 표시하지 않는다', () => {
    const b = randomUUID()
    const fresh = withFreshBlockIds([blk(b, 'button')], undefined, new Set([b]))
    assert.equal(fresh[0].id, b)
    assert.equal(copiedFromOf(fresh[0].properties), null)
  })
})

describe('② ⋮⋮ 복제 — duplicateBlockSelectionCommand', () => {
  const run = (state: EditorState, command: Command): EditorState => {
    let next: EditorState | null = null
    assert.ok(command(state, (tr) => (next = state.apply(tr))))
    return next as unknown as EditorState
  }

  test('★ 사본의 버튼에만 표시가 붙는다 — 원본 · 문단은 그대로', () => {
    const [b, p] = [randomUUID(), randomUUID()]
    const state0 = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [blk(b, 'button', { label: '액션' }), blk(p, 'paragraph')] }) })
    const at = (s: EditorState, id: string) => findContainerById(s.doc, id)!.pos
    const state = state0.apply(state0.tr.setSelection(BlockSelection.create(state0.doc, at(state0, b), at(state0, p))))
    const next = run(state, duplicateBlockSelectionCommand({ isCollapsed: () => false }))
    const blocks = pmToDoc(next.doc).blocks
    assert.deepEqual(blocks.map((x) => x.type), ['button', 'button', 'paragraph', 'paragraph'])
    assert.equal(copiedFromOf(blocks[0].properties), null, '원본에는 표시가 없다')
    assert.equal(copiedFromOf(blocks[1].properties), b)
    assert.equal(blocks[1].properties?.label, '액션')
    assert.notEqual(blocks[1].id, b)
    assert.equal(blocks[3].properties !== undefined && COPIED_FROM_KEY in blocks[3].properties, false)
  })
})

describe('③ 겹친 id — findBlockIdFixes', () => {
  test('★ 겹쳐서 새 id 를 받는 버튼은 옛 id 를 든다 · 문단과 비어 있던 id 는 아니다', () => {
    const [dupButton, dupPara] = [randomUUID(), randomUUID()]
    const doc = docToPm({
      blocks: [blk(dupButton, 'button'), blk(dupButton, 'button'), blk(dupPara, 'paragraph'), blk(dupPara, 'paragraph'), blk('', 'button')],
    })
    const fixes = findBlockIdFixes(doc)
    assert.equal(fixes.length, 3)
    assert.equal(fixes[0].copiedFrom, dupButton)
    assert.equal(fixes[1].copiedFrom, undefined, '문단')
    assert.equal(fixes[2].copiedFrom, undefined, '비어 있던 id')
  })
})

describe('④ 정화 — sanitizeBlockAttrs', () => {
  const old = randomUUID().toUpperCase()

  test('버튼은 uuid 표시를 소문자로 남기고 · 모양이 틀리면 지운다', () => {
    assert.equal(sanitizeBlockAttrs('button', { [COPIED_FROM_KEY]: old }, {}).props[COPIED_FROM_KEY], old.toLowerCase())
    assert.equal(COPIED_FROM_KEY in sanitizeBlockAttrs('button', { [COPIED_FROM_KEY]: '아무거나' }, {}).props, false)
    assert.equal(COPIED_FROM_KEY in sanitizeBlockAttrs('button', { [COPIED_FROM_KEY]: 7 }, {}).props, false)
  })

  test('★ 버튼이 아닌 타입에서는 표시를 지운다', () => {
    for (const type of ['paragraph', 'toggle', 'callout', 'code'] as const) {
      const clean = sanitizeBlockAttrs(type, { [COPIED_FROM_KEY]: old.toLowerCase() }, {})
      assert.equal(COPIED_FROM_KEY in clean.props, false, type)
      assert.equal(clean.changed, true, type)
    }
  })
})
