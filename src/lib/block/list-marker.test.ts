/**
 * 번호 목록의 모양 — LN-1 (DB · DOM 없음): 목록의 경계 · 중첩 순환 · 시작 번호 · 글자/로마의 경계 · 정화 · 내보내기 · 가져오기 · API
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { blockContentToApi, columnWidthsOf, listHeadsOf, parseApiChildren } from '../api/block-json.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { pageToHtml } from '../export/html.ts'
import { pageToMarkdown, type MarkdownLinks } from '../export/markdown.ts'
import { markdownToDoc } from '../import/markdown.ts'
import { formatListNumber, treeListMarkers } from './list-marker.ts'
import { sanitizeBlockAttrs } from './props.ts'

let counter = 0
const block = (type: string, text: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = []): EditorBlock => ({
  id: `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  type: type as EditorBlock['type'],
  title: text === '' ? [] : [textRun(text)],
  properties,
  format: {},
  children,
})
const num = (text: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = []) => block('numbered_list_item', text, properties, children)

/** `글=번호.모양` 을 문서 차례로. */
function shown(blocks: readonly EditorBlock[]): string[] {
  const markers = treeListMarkers(blocks)
  const out: string[] = []
  const walk = (list: readonly EditorBlock[]): void => {
    for (const b of list) {
      const m = markers.get(b)
      if (m) out.push(`${b.title[0]?.plain_text}=${formatListNumber(m.number, m.format)}`)
      walk(b.children ?? [])
    }
  }
  walk(blocks)
  return out
}

describe('규칙', () => {
  test('★ 다른 타입이 끼면 끊기고 다시 1 부터다', () => {
    assert.deepEqual(shown([num('a'), num('b'), block('paragraph', 'p'), num('c')]), ['a=1', 'b=2', 'c=1'])
  })

  test('★ 중첩은 부모가 보이는 모양의 다음(숫자 → 글자 → 로마 → 숫자), 부모가 번호가 아니면 숫자', () => {
    const tree = [num('1', {}, [num('2', {}, [num('3', {}, [num('4')])])]), block('toggle', 't', {}, [num('5')])]
    assert.deepEqual(shown(tree), ['1=1', '2=a', '3=i', '4=1', '5=1'])
    assert.deepEqual(shown([num('x', { list_format: 'roman' }, [num('y')])]), ['x=i', 'y=1'])
  })

  test('★ 모양 · 시작 번호는 머리의 것만 본다', () => {
    assert.deepEqual(shown([num('a', { list_format: 'letters', list_start_index: 26 }), num('b', { list_format: 'roman', list_start_index: 9 })]), ['a=z', 'b=aa'])
  })

  test('글자 · 로마의 경계 — 0 · 26→27 · 702→703 · 3999→4000', () => {
    assert.deepEqual([26, 27, 52, 702, 703, 0].map((n) => formatListNumber(n, 'letters')), ['z', 'aa', 'az', 'zz', 'aaa', '0'])
    assert.deepEqual([1, 4, 1987, 3999, 4000, 0].map((n) => formatListNumber(n, 'roman')), ['i', 'iv', 'mcmlxxxvii', 'mmmcmxcix', '4000', '0'])
  })
})

describe('정화', () => {
  const clean = (type: 'numbered_list_item' | 'paragraph', props: Record<string, unknown>) => sanitizeBlockAttrs(type, props, {}).props

  test('★ 번호 목록에만, 허용 값만 남긴다 — 1 은 저장하지 않는다', () => {
    assert.deepEqual(clean('numbered_list_item', { list_format: 'letters', list_start_index: 0 }), { list_format: 'letters', list_start_index: 0 })
    for (const bad of [1, -1, 1.5, 10000, '3', null]) assert.deepEqual(clean('numbered_list_item', { list_start_index: bad }), {}, String(bad))
    assert.deepEqual(clean('numbered_list_item', { list_format: 'upper' }), {})
    assert.deepEqual(clean('paragraph', { list_format: 'letters', list_start_index: 3 }), {})
  })
})

const NO_LINKS = {
  page: () => null,
  image: () => null,
  file: () => null,
} as unknown as MarkdownLinks

const tree = (): EditorBlock[] => [
  num('하나', { list_start_index: 5 }, [num('안', { list_start_index: 3 })]),
  num('둘'),
  block('paragraph', ''),
  num('셋', { list_format: 'roman' }),
]

describe('밖으로 · 안으로', () => {
  test('★ 마크다운 — 시작 번호부터 세고 로마는 숫자(손실 1) · 다시 읽으면 시작 번호가 산다', () => {
    const blocks = tree().map((b) => (b.type === 'paragraph' ? block('paragraph', '글') : b))
    const { markdown, losses } = pageToMarkdown({ title: [textRun('T')], doc: { blocks } }, NO_LINKS, { untitled: 'u', heading: false })
    assert.equal(markdown, '5. 하나\n\n   3. 안\n6. 둘\n\n글\n\n1. 셋\n')
    assert.equal(losses.listFormat, 1)
    const { doc } = markdownToDoc(markdown, null, { keepTitle: true })
    // 안의 목록은 모양이 자동(글자)이라 c · 로마는 마크다운에 없어 숫자
    assert.deepEqual(shown(doc.blocks), ['하나=5', '안=c', '둘=6', '셋=1'])
  })

  test('★ HTML — `<ol>` 에 모양 · 시작 번호, 빈 문단 뒤의 목록은 새 `<ol>`', () => {
    const { html } = pageToHtml({ title: [textRun('T')], doc: { blocks: tree() } }, NO_LINKS, { untitled: 'u' })
    assert.deepEqual(html.match(/<ol[^>]*>/g), ['<ol start="5">', '<ol type="a" start="3">', '<ol type="i">'])
  })

  test('`5. ` 로 시작하는 마크다운은 시작 번호 5 — `1. ` 은 저장하지 않는다', () => {
    const { doc } = markdownToDoc('5. 가\n6. 나\n\n글\n\n1. 다\n', null, {})
    assert.deepEqual(doc.blocks.map((b) => b.properties?.list_start_index), [5, undefined, undefined, undefined])
  })

  test('★ API 읽기 — 머리에 값이 있을 때만 · 쓰기 — 두 키를 받고 틀리면 400', () => {
    const blocks = [num('a', { list_format: 'letters', list_start_index: 4 }), num('b', { list_format: 'roman' })]
    const read = { links: {} as never, refs: new Map(), fileNames: new Map(), columnWidths: columnWidthsOf({ blocks }), listHeads: listHeadsOf({ blocks }) }
    const [a, b] = blocks.map((item) => blockContentToApi({ ...item, title: [] }, read).payload)
    assert.deepEqual([a!.list_format, a!.list_start_index], ['letters', 4])
    assert.deepEqual(['list_format' in b!, 'list_start_index' in b!], [false, false])

    const write = (payload: Record<string, unknown>) =>
      parseApiChildren([{ type: 'numbered_list_item', numbered_list_item: { rich_text: [], ...payload } }], 'body.children', 'page', () => '00000000-0000-4000-8000-000000000999')
    const ok = write({ list_format: 'roman', list_start_index: 7 })
    assert.ok(ok.ok)
    assert.deepEqual(ok.blocks[0]!.properties, { list_format: 'roman', list_start_index: 7 })
    for (const bad of [{ list_format: 'greek' }, { list_start_index: -1 }, { list_start_index: '2' }]) assert.equal(write(bad).ok, false, JSON.stringify(bad))
  })
})
