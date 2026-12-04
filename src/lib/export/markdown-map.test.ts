/**
 * 구간 맵 — 글은 맵 없이 그린 것과 한 글자도 다르지 않고, 구간이 블록의 글을 정확히 가리킨다 (MD-2 · 정본 [보강 MD-2] ③)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { pageToMarkdown, type MarkdownLinks } from './markdown.ts'

let n = 0
const b = (type: string, title: string, extra: Partial<Omit<EditorBlock, 'id' | 'type' | 'title'>> = {}): EditorBlock =>
  ({ id: `b${++n}`, type: type as EditorBlock['type'], title: title === '' ? [] : [textRun(title)], ...extra })

const links: MarkdownLinks = { page: () => null, image: () => null }

const doc = (blocks: EditorBlock[]) => ({ title: [], doc: { blocks } })

test('★ 맵이 있어도 글이 같다 — 목록 · 중첩 · 인용 · 토글 · 콜아웃 · 펴지는 자식 · 빈 문단 · 번호', () => {
  const blocks = [
    b('heading_1', '제목'),
    b('paragraph', '문단 하나'),
    b('paragraph', ''),
    b('bulleted_list_item', '항목 가', { children: [b('bulleted_list_item', '아이 하나'), b('paragraph', '아이 문단')] }),
    b('numbered_list_item', '번호 하나'),
    b('numbered_list_item', '번호 둘', { children: [b('numbered_list_item', '안쪽')] }),
    b('quote', '인용', { children: [b('paragraph', '인용 안'), b('bulleted_list_item', '인용 목록')] }),
    b('toggle', '토글', { children: [b('paragraph', '토글 안'), b('to_do', '할 일', { properties: { checked: true } })] }),
    b('callout', '콜아웃', { children: [b('paragraph', '안')] }),
    b('paragraph', '부모 문단', { children: [b('paragraph', '펴진 자식 하나'), b('paragraph', '펴진 자식 둘')] }),
    b('divider', ''),
    b('code', 'const a = 1', { properties: { language: 'typescript' } }),
  ]
  const plain = pageToMarkdown(doc(blocks), links, { untitled: '', heading: false })
  const mapped = pageToMarkdown(doc(blocks), links, { untitled: '', heading: false, map: true })
  assert.equal(mapped.markdown, plain.markdown)
  assert.deepEqual(mapped.losses, plain.losses)
  assert.ok(!mapped.markdown.includes('\u0001'))
  const withHeading = pageToMarkdown(doc(blocks), links, { untitled: '제목 없음', map: true })
  assert.equal(withHeading.markdown, pageToMarkdown(doc(blocks), links, { untitled: '제목 없음' }).markdown)
})

test('★ 구간 — 블록의 글을 가리키고 · 부모가 자식을 품고(펴진 자식도) · 접두가 맞고 · 빈 문단은 구간이 없다', () => {
  const kid = b('bulleted_list_item', '아이 하나')
  const parent = b('bulleted_list_item', '항목 가', { children: [kid] })
  const lifter = b('paragraph', '부모 문단', { children: [b('paragraph', '펴진 자식')] })
  const quote = b('quote', '인용', { children: [b('paragraph', '인용 안')] })
  const empty = b('paragraph', '')
  const blocks = [parent, empty, lifter, quote]
  const { markdown, spans } = pageToMarkdown(doc(blocks), links, { untitled: '', heading: false, map: true })
  const at = (id: string) => spans!.find((s) => s.id === id)!
  const slice = (id: string) => markdown.slice(at(id).start, at(id).end)
  assert.equal(at(empty.id), undefined)
  assert.equal(slice(parent.id), '- 항목 가\n  - 아이 하나')
  assert.equal(slice(kid.id), '  - 아이 하나')
  assert.equal(at(kid.id).prefix, '  ')
  assert.ok(at(parent.id).start <= at(kid.id).start && at(kid.id).end <= at(parent.id).end)
  // 펴진 자식은 부모 문단의 구간 안에 든다
  const flat = lifter.children![0]!
  assert.equal(slice(lifter.id), '부모 문단\n\n펴진 자식')
  assert.ok(at(lifter.id).start <= at(flat.id).start && at(flat.id).end <= at(lifter.id).end)
  // 인용 안의 문단 — 접두 `> `
  const inner = quote.children![0]!
  assert.equal(at(inner.id).prefix, '> ')
  assert.equal(slice(inner.id), '> 인용 안')
})

test('자리 표시 주석 한 줄뿐인 블록은 opaque 로 표시된다', () => {
  const odd = b('unsupported', '', { properties: { original_type: 'future_widget' } })
  const { spans } = pageToMarkdown(doc([b('paragraph', '앞'), odd]), links, { untitled: '', heading: false, map: true })
  assert.equal(spans!.find((s) => s.id === odd.id)!.opaque, true)
  assert.equal(spans!.filter((s) => s.opaque).length, 1)
})
