/**
 * 페이지 링크 블록 — F-02-13 (LB-1 · DB 없음)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { EditorState } from '@tiptap/pm/state'

import { pageMentionRun, mentionTarget } from '../contracts/rich-text.ts'
import { validateDoc, type EditorBlock } from '../editor/document.ts'
import { docToPm, pmToDoc } from '../editor/pm-adapter.ts'
import { blockSchema } from '../editor/schema.ts'
import { BlockSelection } from '../editor/block-selection.ts'
import { findContainerById } from '../editor/pm-blocks.ts'
import { plainTextForBlocks, serializeBlocks } from '../editor/block-clipboard.ts'
import { blockMenuItems } from '../editor/block-menu.ts'
import { insertLinkToPage, setLinkedPage } from '../editor/link-to-page.ts'
import { mentionIdsOf } from './mention-candidates.ts'
import { mentionsOf } from './link-edges.ts'
import { remapBody } from './duplicate-remap.ts'
import { sanitizeBlockAttrs } from './props.ts'
import { linkBlocksAsMentions, linkedPageIdOf } from './link-to-page-block.ts'
import { remapPublicDoc, type PublicRefs } from '../publish/duplicate-public-remap.ts'

const TARGET = '11111111-1111-4111-8111-111111111111'
const COPY = '22222222-2222-4222-8222-222222222222'
const A = '33333333-3333-4333-8333-333333333333'
const B = '44444444-4444-4444-8444-444444444444'

const link = (id = A, pageId: string = TARGET): EditorBlock => ({ id, type: 'link_to_page', title: [], properties: { page_id: pageId }, format: {}, children: [] })
const para = (id: string, children: EditorBlock[] = []): EditorBlock => ({ id, type: 'paragraph', title: [], properties: {}, format: {}, children })
const stateOf = (blocks: EditorBlock[]): EditorState => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }) })
const blocksOf = (state: EditorState): EditorBlock[] => [...pmToDoc(state.doc).blocks]

test('스키마를 왕복해도 타입 · 대상이 그대로다', () => {
  const [back] = blocksOf(stateOf([link()]))
  assert.equal(back?.type, 'link_to_page')
  assert.equal(linkedPageIdOf(back?.properties), TARGET)
  assert.deepEqual(back?.title, [])
})

test('정규화 — uuid 가 아닌 대상은 지우고 대문자는 소문자로 · 저장 검증은 거절한다', () => {
  assert.equal('page_id' in sanitizeBlockAttrs('link_to_page', { page_id: 'nope' }, {}).props, false)
  assert.equal(sanitizeBlockAttrs('link_to_page', { page_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' }, {}).props.page_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  assert.ok(validateDoc({ blocks: [link(A, 'nope')] }).some((i) => i.path.endsWith('page_id')))
  assert.deepEqual(validateDoc({ blocks: [link()] }), [])
})

test('빈 문단에 넣으면 그 자리(같은 id)에 서고 뒤에 빈 문단이 온다', () => {
  let next = stateOf([para(A)])
  assert.equal(insertLinkToPage(next, (tr) => { next = next.apply(tr) }, A, TARGET, () => B), A)
  const out = blocksOf(next)
  assert.deepEqual(out.map((b) => b.type), ['link_to_page', 'paragraph'])
  assert.equal(out[0]?.id, A)
})

test('글이 있는 줄에서는 그 뒤에 넣는다 · 사라진 블록이면 null 이고 문서는 그대로', () => {
  let next = stateOf([{ ...para(A), title: [{ ...pageMentionRun(TARGET) }] }])
  let counter = 0
  insertLinkToPage(next, (tr) => { next = next.apply(tr) }, A, TARGET, () => `55555555-5555-4555-8555-55555555555${++counter}`)
  assert.deepEqual(blocksOf(next).map((b) => b.type).slice(0, 2), ['paragraph', 'link_to_page'])
  assert.equal(insertLinkToPage(next, () => assert.fail('dispatch'), B, TARGET), null)
})

test('페이지 바꾸기 — 대상만 바꾼다 · 같은 대상이거나 링크 블록이 아니면 false', () => {
  let next = stateOf([link(), para(B)])
  assert.equal(setLinkedPage(next, (tr) => { next = next.apply(tr) }, A, COPY), true)
  assert.equal(linkedPageIdOf(blocksOf(next)[0]?.properties), COPY)
  assert.equal(setLinkedPage(next, undefined, A, COPY), false)
  assert.equal(setLinkedPage(next, undefined, B, TARGET), false)
})

test('블록 메뉴 — "페이지 바꾸기"는 페이지 링크 하나를 골랐을 때만', () => {
  const ids = (blocks: EditorBlock[], from: string, to = from): string[] => {
    const state = stateOf(blocks)
    const a = findContainerById(state.doc, from)
    const h = findContainerById(state.doc, to)
    assert.ok(a && h)
    const selected = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, a.pos, h.pos)))
    return blockMenuItems(selected, { isCollapsed: () => false }).map((i) => i.id)
  }
  assert.ok(ids([link()], A).includes('link_swap'))
  assert.ok(!ids([para(A)], A).includes('link_swap'))
  assert.ok(!ids([link(), link(B)], A, B).includes('link_swap'))
})

test('이름을 물을 id · 백링크 엣지 — 자식 속의 링크도', () => {
  assert.deepEqual(mentionIdsOf({ blocks: [para(B, [link()])] }).pageIds, [TARGET])
  assert.deepEqual(mentionsOf([{ id: A, type: 'link_to_page', properties: { page_id: TARGET } }]), [{ blockId: A, target: { kind: 'page', id: TARGET } }])
  assert.deepEqual(mentionsOf([{ id: A, type: 'link_to_page', properties: {} }]), [])
})

test('클립보드 — 안에서는 블록 그대로 · 바깥에는 링크 한 줄', () => {
  const state = stateOf([link()])
  const out = serializeBlocks(state.doc, [findContainerById(state.doc, A)!.pos], { workspaceId: 'ws', pageId: B })
  assert.ok(out)
  assert.equal(out.text, `[페이지 링크](/w/ws/${TARGET})`)
  assert.equal(linkedPageIdOf((JSON.parse(out.json) as { blocks: EditorBlock[] }).blocks[0]?.properties), TARGET)
  assert.equal(plainTextForBlocks([link()]), '[페이지 링크]()')
})

test('글로 옮길 때 — 멘션 하나짜리 문단(같은 id) · 대상이 없으면 빈 문단 · 자식 속도', () => {
  const [outer] = linkBlocksAsMentions([para(B, [link()])])
  const inner = outer?.children?.[0]
  assert.equal(inner?.type, 'paragraph')
  assert.equal(inner?.id, A)
  assert.deepEqual(mentionTarget(inner!.title[0]!), { kind: 'page', id: TARGET })
  assert.deepEqual(linkBlocksAsMentions([{ ...link(), properties: {} }])[0]?.title, [])
})

test('복제 — 사본 안의 대상이면 사본으로 · 바깥이면 원본 그대로', () => {
  const ids = (pages: Map<string, string>) => linkedPageIdOf(remapBody({ blocks: [link()] }, pages, () => B).blocks[0]?.properties)
  assert.equal(ids(new Map([[TARGET, COPY]])), COPY)
  assert.equal(ids(new Map()), TARGET)
})

test('공개 복제 — 사본 안의 대상만 링크로 남고 밖의 대상은 원본 id 없이 글이 된다', () => {
  const refs = (pages: Map<string, string>, titles = new Map<string, never[]>()): PublicRefs => ({
    pages,
    children: new Map(),
    titles,
    people: new Map(),
    groups: new Map(),
    emoji: new Map(),
    files: new Map(),
    sourceIds: new Set(),
    newBlockId: () => B,
  })
  const [inside] = remapPublicDoc({ blocks: [link()] }, refs(new Map([[TARGET, COPY]]))).doc.blocks
  assert.equal(inside?.type, 'link_to_page')
  assert.equal(linkedPageIdOf(inside?.properties), COPY)
  const outside = remapPublicDoc({ blocks: [link()] }, refs(new Map())).doc.blocks
  assert.equal(outside[0]?.type, 'paragraph')
  assert.ok(!JSON.stringify(outside).includes(TARGET))
})
