/**
 * 큰 인용(BQ-1 · 정본 §3.4 [보강 BQ-1]) — 저장 규칙 · 블록 메뉴 · 전환 · 분할 · 병합 · 내보내기 · 공개 API. 화면(크기)은 e2e `bq-1` 이 본다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'

import { parseApiBlockUpdate } from '../api/block-json.ts'
import { sanitizeBlockAttrs } from '../block/props.ts'
import { normalizeFormat, type BlockType } from '../block/types.ts'
import { textRun, toPlainText } from '../contracts/rich-text.ts'
import { pageToHtml } from '../export/html.ts'
import { pageToMarkdown, type MarkdownLinks } from '../export/markdown.ts'
import { blockMenuItems, setQuoteSizeSelectionCommand } from './block-menu.ts'
import { BlockSelection } from './block-selection.ts'
import { mergeBackwardCommand, splitBlockCommand, turnIntoCommand } from './commands.ts'
import type { EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const deps = { isCollapsed: () => false, newId: nextId }

function blk(type: BlockType, text: string, format: Record<string, unknown> = {}, children: EditorBlock[] = []): EditorBlock {
  return { id: nextId(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format, children }
}
const large = (text: string, children: EditorBlock[] = []) => blk('quote', text, { quote_size: 'large' }, children)

const stateOf = (blocks: EditorBlock[]) => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }) })

function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null
  const handled = command(state, (tr) => {
    next = state.apply(tr)
  })
  return handled ? next : null
}

const formatOf = (state: EditorState, id: string) => findContainerById(state.doc, id)?.contentNode.attrs.format as Record<string, unknown>

function select(state: EditorState, fromId: string, toId = fromId): EditorState {
  const from = findContainerById(state.doc, fromId)
  const to = findContainerById(state.doc, toId)
  assert.ok(from && to)
  return state.apply(state.tr.setSelection(BlockSelection.create(state.doc, from.pos, to.pos)))
}

const caretAt = (state: EditorState, id: string, offset: number): EditorState => {
  const info = findContainerById(state.doc, id)
  assert.ok(info)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1 + offset)))
}

const sizeItem = (state: EditorState) => blockMenuItems(state, deps).find((i) => i.id === 'quote_size')

describe('저장 규칙', () => {
  test('★ 인용의 large 만 남는다 — 기본 · 모르는 값 · 다른 타입의 키는 지운다', () => {
    assert.deepEqual(normalizeFormat('quote', { quote_size: 'large', block_color: 'red' }), { quote_size: 'large', block_color: 'red' })
    for (const bad of ['default', 'huge', true, 1, null, ['large']]) assert.deepEqual(normalizeFormat('quote', { quote_size: bad }), {}, String(bad))
    for (const type of ['paragraph', 'callout', 'toggle', 'heading_1', 'code'] as const) assert.deepEqual(normalizeFormat(type, { quote_size: 'large' }), {}, type)
  })

  test('★ 정화(협업 참여자가 쓴 값) — 고쳤다고 알린다 · 옳으면 그대로', () => {
    const bad = sanitizeBlockAttrs('quote', {}, { quote_size: 'default' })
    assert.equal(bad.changed, true)
    assert.deepEqual(bad.format, {})
    const other = sanitizeBlockAttrs('paragraph', {}, { quote_size: 'large' })
    assert.equal(other.changed, true)
    assert.deepEqual(other.format, {})
    assert.equal(sanitizeBlockAttrs('quote', {}, { quote_size: 'large' }).changed, false)
  })

  test('편집기 문서를 오가도 남는다(복사 · 복제 · 템플릿이 쓰는 길)', () => {
    const q = large('큰', [blk('paragraph', '자식')])
    const back = pmToDoc(docToPm({ blocks: [q] })).blocks
    assert.deepEqual(back[0]!.format, { quote_size: 'large' })
    assert.deepEqual(back[0]!.children?.[0]?.format ?? {}, {})
  })

  test('DOM — 큰 인용만 large 클래스를 단다', () => {
    const toDom = blockSchema.nodes.quote!.spec.toDOM!
    const classOf = (format: Record<string, unknown>) => (toDom(blockSchema.nodes.quote!.create({ props: {}, format })) as unknown as [string, { class: string }])[1].class
    assert.equal(classOf({ quote_size: 'large' }), 'blk blk-quote large')
    assert.equal(classOf({}), 'blk blk-quote')
  })
})

describe('블록 메뉴', () => {
  test('★ 고른 것이 모두 인용일 때만 선다 · 지금 것에 체크', () => {
    const [a, b, p] = [blk('quote', '가'), large('나'), blk('paragraph', '다')]
    const state = stateOf([a, b, p])

    const one = sizeItem(select(state, a.id))
    assert.ok(one)
    assert.equal(one.label, '인용 크기')
    assert.deepEqual(one.children?.map((c) => [c.label, c.checked]), [['기본', true], ['크게', false]])
    assert.deepEqual(sizeItem(select(state, b.id))?.children?.map((c) => c.checked), [false, true])
    // 섞인 크기 — 어느 것에도 체크가 없다
    assert.deepEqual(sizeItem(select(state, a.id, b.id))?.children?.map((c) => c.checked), [false, false])

    assert.equal(sizeItem(select(state, p.id)), undefined)
    assert.equal(sizeItem(select(state, b.id, p.id)), undefined, '문단이 섞였는데 항목이 섰다')
  })

  test('★ 여러 인용을 한 트랜잭션으로 · 기본은 키를 지운다 · 다른 키는 남는다', () => {
    const [a, b] = [blk('quote', '가', { block_color: 'red' }), blk('quote', '나')]
    const state = select(stateOf([a, b]), a.id, b.id)
    const on = run(state, setQuoteSizeSelectionCommand(true))
    assert.ok(on)
    assert.deepEqual(formatOf(on, a.id), { block_color: 'red', quote_size: 'large' })
    assert.deepEqual(formatOf(on, b.id), { quote_size: 'large' })
    const off = run(on, setQuoteSizeSelectionCommand(false))
    assert.ok(off)
    assert.deepEqual(formatOf(off, a.id), { block_color: 'red' })
    assert.deepEqual(formatOf(off, b.id), {})
  })
})

describe('전환 · 분할 · 병합', () => {
  test('★ 다른 타입으로 바꾸면 크기를 버린다 · 다시 인용은 기본', () => {
    const q = large('글')
    const para = run(caretAt(stateOf([q]), q.id, 0), turnIntoCommand('paragraph', deps))
    assert.ok(para)
    assert.deepEqual(formatOf(para, q.id), {})
    const again = run(para, turnIntoCommand('quote', deps))
    assert.ok(again)
    assert.deepEqual(formatOf(again, q.id), {})
  })

  test('큰 인용에서 Enter — 앞은 크게 그대로 · 새 줄은 지금 규칙대로 문단(크기 없음)', () => {
    const q = large('앞뒤')
    const next = run(caretAt(stateOf([q]), q.id, 1), splitBlockCommand(deps))
    assert.ok(next)
    const blocks = pmToDoc(next.doc).blocks
    assert.deepEqual(blocks.map((b) => [b.type, b.format ?? {}]), [['quote', { quote_size: 'large' }], ['paragraph', {}]])
  })

  test('★ 두 인용을 합치면 앞의 것이 이긴다', () => {
    for (const [first, second, want] of [
      [large('가'), blk('quote', '나'), { quote_size: 'large' }],
      [blk('quote', '가'), large('나'), {}],
    ] as const) {
      const merged = run(caretAt(stateOf([first, second]), second.id, 0), mergeBackwardCommand(deps))
      assert.ok(merged)
      const blocks = pmToDoc(merged.doc).blocks
      assert.equal(blocks.length, 1)
      assert.equal(toPlainText(blocks[0]!.title), '가나')
      assert.deepEqual(blocks[0]!.format ?? {}, want)
    }
  })
})

describe('내보내기 · 공개 API', () => {
  const NO_LINKS: MarkdownLinks = { page: () => null, image: () => null }
  const page = (blocks: readonly EditorBlock[]) => ({ title: [textRun('T')], doc: { blocks } })

  test('★ HTML — blockquote.large 와 글만 키우는 규칙 · 자식 문단은 표시가 없다', () => {
    const html = pageToHtml(page([large('큰', [blk('paragraph', '자식')]), blk('quote', '보통')]), NO_LINKS, { untitled: '제목 없음' }).html
    assert.ok(html.includes('<blockquote class="large">\n<p class="quote-text">큰</p>\n<p>자식</p>\n</blockquote>'), html)
    assert.ok(html.includes('<blockquote>\n<p>보통</p>\n</blockquote>'), html)
    assert.ok(html.includes('blockquote.large>.quote-text{font-size:1.2em}'))
  })

  test('마크다운은 크기를 버린다', () => {
    const md = (q: EditorBlock) => pageToMarkdown(page([q]), NO_LINKS, { untitled: '제목 없음' }).markdown
    assert.equal(md(large('글')), md(blk('quote', '글')))
  })

  test('★ 공개 API 로 글 · 색을 고쳐도 크기가 남는다', () => {
    const out = parseApiBlockUpdate(large('글'), { rich_text: [{ text: { content: '새 글' } }], color: 'red' }, 'body.quote')
    assert.ok(out.ok)
    assert.deepEqual(out.next.format, { quote_size: 'large', block_color: 'red' })
    const back = parseApiBlockUpdate(out.next, { color: 'default' }, 'body.quote')
    assert.ok(back.ok)
    assert.deepEqual(back.next.format, { quote_size: 'large' })
  })
})
