/**
 * 번호 목록 — 단축 입력 · 데코레이션 · 머리 물려받기 (LN-1 · DOM 없음)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import * as Y from 'yjs'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'

import { listFormatOf, listStartOf, withListKeys } from '../block/list-marker.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createCollabEditorState } from '../collab/collab-editor.ts'
import { BODY_FRAGMENT, createBodyYDoc, readBodyYDoc } from '../collab/ydoc.ts'
import { exchange, headless, peer } from '../testing/collab-peers.ts'
import { blockIdPlugin } from './block-id-plugin.ts'
import { plainTextForBlocks, serializeBlocks } from './block-clipboard.ts'
import { splitBlockCommand } from './commands.ts'
import type { EditorDeps } from './create-editor.ts'
import type { EditorBlock } from './document.ts'
import { inputRulesPlugin } from './input-rules.ts'
import { decorateListMarkers, listItemsOf, listMarkerPlugin, listMarkerPluginKey } from './list-marker-plugin.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

let counter = 0
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const blk = (type: string, text: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = []): EditorBlock => ({
  id: id(),
  type: type as EditorBlock['type'],
  title: text === '' ? [] : [textRun(text)],
  properties,
  format: {},
  children,
})
const num = (text: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = []) => blk('numbered_list_item', text, properties, children)
const para = (text: string) => blk('paragraph', text)

const stateOf = (blocks: EditorBlock[]): EditorState =>
  EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [inputRulesPlugin(), blockIdPlugin(), listMarkerPlugin(), history()] })

/** `글:모양/시작`(저장한 값) 을 문서 차례로 — 번호 항목이 아니면 글만. */
function stored(state: EditorState): string {
  const out: string[] = []
  state.doc.descendants((node) => {
    if (node.type.name === 'blockContainer') return true
    if (node.type.name === 'blockGroup') return true
    const props = node.attrs.props as Record<string, unknown>
    const keys = [listFormatOf(props), listStartOf(props)].map((v) => v ?? '').join('/')
    out.push(`${node.textContent}${node.type.name === 'numbered_list_item' ? '' : '¶'}${keys === '/' ? '' : `:${keys}`}`)
    return false
  })
  return out.join(' ')
}

const posOf = (state: EditorState, blockId: string) => findContainerById(state.doc, blockId)!
const remove = (state: EditorState, blockId: string): EditorState => {
  const { pos, node } = posOf(state, blockId)
  return state.apply(state.tr.delete(pos, pos + node.nodeSize))
}
const turn = (state: EditorState, blockId: string, type: string): EditorState => {
  const { contentPos } = posOf(state, blockId)
  return state.apply(state.tr.setNodeMarkup(contentPos, blockSchema.nodes[type], { props: {}, format: {} }))
}
const insertAt = (state: EditorState, pos: number, block: EditorBlock): EditorState =>
  state.apply(state.tr.insert(pos, docToPm({ blocks: [block] }).firstChild!.firstChild!))

function typeInto(state: EditorState, blockId: string, text: string): EditorState {
  let current = state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, blockId).contentPos + 1)))
  const plugin = current.plugins.find((p) => p.props.handleTextInput)!
  for (const char of text) {
    const { from, to } = current.selection
    const view = { get state() { return current }, dispatch: (tr: Transaction) => { current = current.apply(tr) }, composing: false }
    if (!plugin.props.handleTextInput?.call(plugin, view as never, from, to, char, () => null as never)) current = current.apply(current.tr.insertText(char, from, to))
  }
  return current
}

describe('단축 입력', () => {
  const typed = (blocks: EditorBlock[], target: string, text: string) => stored(typeInto(stateOf(blocks), target, text))

  test('★ 새 목록 — `5. ` 는 시작 5 · `a. ` · `i. ` 는 모양 · `1. ` 은 아무것도', () => {
    for (const [prefix, expected] of [['5. ', ':/5'], ['0. ', ':/0'], ['a. ', ':letters/'], ['i. ', ':roman/'], ['1. ', '']] as const) {
      const empty = para('')
      assert.equal(typed([empty], empty.id, prefix), expected, prefix)
    }
  })

  test('★ 앞 형제가 번호 목록이면 이어 붙고 저장하지 않는다 · 자동 모양과 같으면 저장하지 않는다', () => {
    const empty = para('')
    assert.equal(typed([num('x'), empty], empty.id, '5. '), 'x ')
    const child = para('')
    assert.equal(typed([num('x', {}, [child])], child.id, 'a. '), 'x ')
    const other = para('')
    assert.equal(typed([num('x', {}, [other])], other.id, 'i. '), 'x :roman/')
  })

  test('네 자리(날짜의 해) · `b. ` 는 글자로 남는다', () => {
    for (const prefix of ['2026. ', '10000. ', 'b. ']) {
      const empty = para('')
      assert.equal(typed([empty], empty.id, prefix), `${prefix}¶`, prefix)
    }
  })
})

describe('데코레이션', () => {
  const attrs = (blocks: EditorBlock[]) => {
    const doc = docToPm({ blocks })
    return decorateListMarkers(doc)
      .find()
      .map((d) => `${doc.nodeAt(d.from)!.textContent}${JSON.stringify((d as unknown as { type: { attrs: unknown } }).type.attrs)}`)
  }

  test('★ 끊긴 목록의 머리와 시작 번호에만 counter-set · 숫자가 아닌 모양에 속성', () => {
    assert.deepEqual(attrs([num('a'), num('b'), para('p'), num('c'), num('d')]), ['c{"style":"counter-set: blk-number 1"}'])
    assert.deepEqual(attrs([num('a', { list_start_index: 7 }), num('b')]), ['a{"style":"counter-set: blk-number 7"}'])
    assert.deepEqual(attrs([num('a', {}, [num('b'), num('c')])]), ['b{"data-list-format":"letters"}', 'c{"data-list-format":"letters"}'])
  })

  test('★ 중첩 글머리 기호는 • → ◦ → ▪ 로 돌고, 사이에 다른 타입이 끼면 처음부터다', () => {
    const bullet = (text: string, children: EditorBlock[] = []) => blk('bulleted_list_item', text, {}, children)
    assert.deepEqual(attrs([bullet('a', [bullet('b', [bullet('c', [bullet('d')])])]), blk('toggle', 't', {}, [bullet('e')])]), [
      'b{"data-bullet":"1"}',
      'c{"data-bullet":"2"}',
    ])
  })

  test('글자만 친 트랜잭션은 다시 계산하지 않고 옮긴다', () => {
    const [a, b] = [num('a'), num('b', {}, [num('c')])]
    const state = stateOf([a, para('p'), b])
    const next = state.apply(state.tr.insertText('!', posOf(state, a.id).contentPos + 1))
    assert.deepEqual(
      listMarkerPluginKey.getState(next)!.find().map((d) => d.from),
      decorateListMarkers(next.doc).find().map((d) => d.from),
    )
  })
})

describe('머리 물려받기', () => {
  const head = () => num('a', { list_format: 'letters', list_start_index: 3 })

  test('★ 머리를 지우면 · 타입을 바꾸면 새 머리가 두 키를 받는다 — 되돌리기 한 번', () => {
    const [a, b, c] = [head(), num('b'), num('c')]
    let state = remove(stateOf([a, b, c]), a.id)
    assert.equal(stored(state), 'b:letters/3 c')
    assert.equal(undo(state, (tr) => (state = state.apply(tr))), true)
    assert.equal(stored(state), 'a:letters/3 b c')
    assert.equal(stored(turn(stateOf([a, b, c]), a.id, 'paragraph')), 'a¶ b:letters/3 c')
  })

  test('★ 머리를 목록 밖 · 끝으로 옮기면 남은 머리가 받는다', () => {
    const [a, b, c, p, x] = [head(), num('b'), num('c'), para('p'), para('x')]
    const state = stateOf([a, b, c, p, x])
    const from = posOf(state, a.id)
    const tr = state.tr.delete(from.pos, from.pos + from.node.nodeSize)
    tr.insert(tr.mapping.map(posOf(state, x.id).pos + posOf(state, x.id).node.nodeSize), from.node)
    assert.equal(stored(state.apply(tr)), 'b:letters/3 c p¶ x¶ a:letters/3')
  })

  test('★ 머리 앞에 새 항목이 끼면 받는다 · 맨 앞의 Enter 도', () => {
    const [a, b] = [head(), num('b')]
    const state = stateOf([a, b])
    assert.equal(stored(insertAt(state, posOf(state, a.id).pos, num('n'))), 'n:letters/3 a:letters/3 b')
    let split = state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, a.id).contentPos + 1)))
    splitBlockCommand()(split, (tr) => (split = split.apply(tr)))
    const items = [...listItemsOf(split.doc).values()]
    assert.equal(listStartOf(items[0]!.node.attrs.props as Record<string, unknown>), 3, stored(split))
    assert.equal(items[0]!.marker.number, 3)
  })

  test('끝에서 Enter 로 나눈 뒤 항목은 키를 받지 않는다', () => {
    const a = head()
    let state = stateOf([a])
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, a.id).contentPos + 2)))
    splitBlockCommand()(state, (tr) => (state = state.apply(tr)))
    assert.equal(stored(state), 'a:letters/3 ')
  })

  test('★ 가운데에 문단이 끼어 쪼개지면 뒤 조각은 모양만 — 머리 바로 뒤에서 쪼개도', () => {
    const [a, b, c] = [head(), num('b'), num('c')]
    const state = stateOf([a, b, c])
    assert.equal(stored(insertAt(state, posOf(state, c.id).pos, para('p'))), 'a:letters/3 b p¶ c:letters/')
    assert.equal(stored(insertAt(state, posOf(state, b.id).pos, para('p'))), 'a:letters/3 p¶ b:letters/ c')
  })

  test('★ 사이의 문단을 지워 앞 목록에 합쳐지면 아무것도 하지 않는다', () => {
    const [x, p, a, b] = [num('x'), para('p'), head(), num('b')]
    assert.equal(stored(remove(stateOf([x, p, a, b]), p.id)), 'x a:letters/3 b')
  })

  test('붙여넣은 새 머리가 자기 값을 들면 그것을 둔다', () => {
    const a = head()
    const state = stateOf([a])
    assert.equal(stored(insertAt(state, posOf(state, a.id).pos, num('n', { list_start_index: 9 }))), 'n:/9 a:letters/3')
  })

  test('★ 남의 트랜잭션에는 하지 않는다', () => {
    const [a, b] = [head(), num('b')]
    const state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [a, b] }), plugins: [listMarkerPlugin((tr) => tr.getMeta('remote') === true)] })
    const { pos, node } = posOf(state, a.id)
    assert.equal(stored(state.apply(state.tr.delete(pos, pos + node.nodeSize).setMeta('remote', true))), 'b')
  })
})

describe('두 참여자', () => {
  const PAGE = '11111111-1111-4111-8111-111111111111'
  const DEPS = { isCollapsed: () => false, toggleCollapsed: () => undefined } as unknown as EditorDeps

  test('★ 한쪽이 머리를 지우는 동안 다른 쪽이 모양을 바꿔도 두 문서가 같고 멈춘다', () => {
    const [a, b, c] = [num('a', { list_format: 'letters' }), num('b'), num('c')]
    const base = createBodyYDoc({ blocks: [a, b, c] })
    const [one, two] = [10, 11].map((client) => {
      const ydoc = peer(base, client)
      const { state } = createCollabEditorState(ydoc.getXmlFragment(BODY_FRAGMENT), DEPS)
      return { ydoc, editor: headless(state) }
    })
    const gone = findContainerById(one!.editor.state.doc, a.id)!
    one!.editor.dispatch(one!.editor.state.tr.delete(gone.pos, gone.pos + gone.node.nodeSize))
    const kept = findContainerById(two!.editor.state.doc, a.id)!
    two!.editor.dispatch(two!.editor.state.tr.setNodeMarkup(kept.contentPos, undefined, { ...kept.contentNode.attrs, props: withListKeys({}, 'roman', null) }))
    exchange(one!.ydoc, two!.ydoc)
    const settled = [one!, two!].map((p) => Y.encodeStateVector(p.ydoc))
    exchange(one!.ydoc, two!.ydoc)
    assert.deepEqual([one!, two!].map((p) => Y.encodeStateVector(p.ydoc)), settled, '원격 반영이 새 쓰기를 만든다 — 서로 고쳐 쓴다')
    assert.deepEqual(readBodyYDoc(one!.ydoc, PAGE).doc, readBodyYDoc(two!.ydoc, PAGE).doc)
    // y-prosemirror 가 지운 머리의 Y 요소를 다음 항목에 다시 쓰면 다른 쪽이 바꾼 모양이 그 위에 얹힌다 — 물려받은 값이든 바꾼 값이든 모양은 남는다
    const merged = readBodyYDoc(one!.ydoc, PAGE).doc.blocks
    assert.deepEqual(merged.map((block) => block.title[0]?.plain_text), ['b', 'c'])
    assert.ok(['letters', 'roman'].includes(String(merged[0]!.properties?.list_format)), JSON.stringify(merged[0]!.properties))
  })
})

describe('글자 복사', () => {
  test('★ 실제 번호(숫자)로 — 가운데 항목만 골라도', () => {
    const [a, b, c] = [num('a', { list_start_index: 4 }), num('b'), num('c')]
    const doc = docToPm({ blocks: [a, b, c] })
    const out = serializeBlocks(doc, [findContainerById(doc, b.id)!.pos, findContainerById(doc, c.id)!.pos])!
    assert.equal(out.text, '5. b\n6. c')
    assert.equal(plainTextForBlocks(pmToDoc(doc).blocks.slice(0, 1)), '1. a', '번호를 주지 않는 부름(AI 프롬프트)은 지금 그대로')
  })
})
