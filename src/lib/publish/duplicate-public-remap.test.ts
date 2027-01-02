/**
 * 공개 본문 → 남의 워크스페이스의 본문 (DU-1 · 순수 · 정본 §3.3 끝 [보강 DU-1])
 *
 * 지키는 것: 원본의 사람 · 그룹 · 페이지 · 블록 · 파일 · 이모지 id 가 결과 어디에도 없다 · 공개 화면이 보이는 말 그대로 남는다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { pageMentionRun, textRun, userMentionRun, groupMentionRun, customEmojiMentionRun, DEFAULT_ANNOTATIONS, type RichTextRun } from '../contracts/rich-text.ts'
import { BODY_BLOCK_TYPES, LAYOUT_BLOCK_TYPES, TABLE_BLOCK_TYPES } from '../block/types.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { blockIds, childPageIds, COPIED_FORMAT_KEYS, countBlocks, databaseRefIds, fileRefsOf, portableUrl, remapPublicDoc, remapPublicRuns, sourceKey, type PublicRefs } from './duplicate-public-remap.ts'

const src = {
  ws: randomUUID(), child: randomUUID(), hidden: randomUUID(), other: randomUUID(), person: randomUUID(), group: randomUUID(),
  emoji: randomUUID(), file: randomUUID(), gone: randomUUID(), db: randomUUID(), synced: randomUUID(),
}
const copyChild = randomUUID()
const copyFile = randomUUID()

const block = (type: EditorBlock['type'], extra: Partial<EditorBlock> = {}): EditorBlock => ({ id: randomUUID(), type, title: [], ...extra })
const para = (...title: RichTextRun[]): EditorBlock => block('paragraph', { title })

function refs(overrides: Partial<PublicRefs> = {}): PublicRefs {
  return {
    pages: new Map([[src.child, copyChild]]),
    children: new Map([[src.child, copyChild]]),
    titles: new Map([[src.child, [textRun('하위')]], [src.other, [textRun('열린 다른 페이지')]]]),
    people: new Map([[src.person, '홍길동']]),
    groups: new Map([[src.group, '디자인']]),
    emoji: new Map([[src.emoji, { name: 'party' }]]),
    files: new Map([[src.file, copyFile]]),
    sourceIds: new Set(Object.values(src).map(sourceKey)),
    newBlockId: () => randomUUID(),
    ...overrides,
  }
}

const textOf = (blocks: readonly EditorBlock[]): string => blocks.map((b) => (b.title ?? []).map((r) => r.plain_text).join('')).join('|')

/** 결과를 통째로 글로 바꿔 원본 id 를 찾는다(하이픈 유무 모두). */
function assertNoSourceIds(value: unknown, ids: readonly string[]): void {
  const text = JSON.stringify(value).toLowerCase()
  for (const id of ids) {
    assert.ok(!text.includes(id.toLowerCase()), `원본 id 가 남았다: ${id}`)
    assert.ok(!text.includes(sourceKey(id)), `원본 id 가 남았다(하이픈 없이): ${id}`)
  }
}

test('블록 id 는 모두 새것이고 · 하위 페이지 참조는 사본 id · 사본이 없는 참조는 빠진다', () => {
  const doc: EditorDoc = { blocks: [para(textRun('가')), block('toggle', { children: [{ id: src.child, type: 'page', title: [] }] }), { id: src.hidden, type: 'page', title: [] }] }
  const out = remapPublicDoc(doc, refs()).doc
  for (const id of blockIds(doc)) assert.ok(!blockIds(out).includes(id))
  assert.deepEqual(childPageIds(out), [copyChild])
  assertNoSourceIds(out, [...blockIds(doc), src.hidden])
})

test('하위 페이지 참조는 이 문서의 자식만 · 한 번만', () => {
  const doc: EditorDoc = { blocks: [{ id: src.child, type: 'page', title: [] }, { id: src.child, type: 'page', title: [] }] }
  assert.deepEqual(childPageIds(remapPublicDoc(doc, refs()).doc), [copyChild])
  assert.deepEqual(childPageIds(remapPublicDoc(doc, refs({ children: new Map() })).doc), [])
})

test('페이지 멘션 — 사본이 있으면 사본 · 없으면 지도의 제목 · 지도에도 없으면 "비공개 페이지" · 빈 제목은 "제목 없음"', () => {
  const bold = { ...DEFAULT_ANNOTATIONS, bold: true }
  const runs = remapPublicRuns([pageMentionRun(src.child, bold), pageMentionRun(src.other), pageMentionRun(src.hidden)], refs())
  assert.deepEqual(runs[0]!.mention, { type: 'page', page: { id: copyChild } })
  assert.equal(runs[0]!.annotations.bold, true)
  assert.deepEqual(runs.slice(1).map((r) => [r.type, r.plain_text]), [['text', '열린 다른 페이지'], ['text', '비공개 페이지']])
  assert.equal(remapPublicRuns([pageMentionRun(src.other)], refs({ titles: new Map([[src.other, []]]) }))[0]!.plain_text, '제목 없음')
  assertNoSourceIds(runs, [src.child, src.other, src.hidden])
})

test('사람 · 그룹 멘션은 @이름 글 · 모르는 것은 공개 화면의 말', () => {
  const runs = remapPublicRuns([userMentionRun(src.person), groupMentionRun(src.group), userMentionRun(src.gone), groupMentionRun(src.gone)], refs())
  assert.deepEqual(runs.map((r) => [r.type, r.plain_text]), [['text', '@홍길동'], ['text', '@디자인'], ['text', '@알 수 없는 사람'], ['text', '@알 수 없는 그룹']])
  assertNoSourceIds(runs, [src.person, src.group, src.gone])
})

test('날짜 멘션은 그대로 · 알림은 뺀다', () => {
  const run: RichTextRun = {
    type: 'mention', annotations: DEFAULT_ANNOTATIONS, plain_text: '2026-03-01', href: null,
    mention: { type: 'date', date: { start: '2026-03-01', end: null, time_zone: null, remind: { id: src.person } }, reminder: { id: src.person } },
  }
  const [out] = remapPublicRuns([run], refs())
  assert.deepEqual(out!.mention, { type: 'date', date: { start: '2026-03-01', end: null, time_zone: null } })
  assertNoSourceIds(out, [src.person])
})

test('커스텀 이모지는 :이름: 글 · 모르는 것은 없다', () => {
  const runs = remapPublicRuns([customEmojiMentionRun(src.emoji), customEmojiMentionRun(src.gone)], refs())
  assert.deepEqual(runs.map((r) => r.plain_text), [':party:'])
  assertNoSourceIds(runs, [src.emoji, src.gone])
})

test('런의 모르는 칸(제안 자취 따위)은 옮기지 않는다', () => {
  const run = { ...textRun('남는 글'), suggestion: { by: src.person } } as unknown as RichTextRun
  const out = remapPublicRuns([run], refs())
  assert.equal(out[0]!.plain_text, '남는 글')
  assertNoSourceIds(out, [src.person])
})

test('동기화 블록 · AI 블록은 껍데기를 벗겨 내용만 · AI 지시는 옮기지 않는다', () => {
  const doc: EditorDoc = {
    blocks: [
      block('synced_block', { children: [para(textRun('원본'))] }),
      block('synced_block', { properties: { synced_from: src.synced }, children: [para(textRun('사본'))] }),
      block('ai_block', { properties: { kind: 'custom', instruction: '비밀 지시' }, children: [para(textRun('결과'))] }),
    ],
  }
  const out = remapPublicDoc(doc, refs()).doc
  assert.deepEqual(out.blocks.map((b) => b.type), ['paragraph', 'paragraph', 'paragraph'])
  assert.equal(textOf(out.blocks), '원본|사본|결과')
  assert.ok(!JSON.stringify(out).includes('비밀 지시'))
  assertNoSourceIds(out, [src.synced, ...blockIds(doc)])
})

test('버튼 · 모르는 블록은 없고 · 데이터베이스는 빼고 센다', () => {
  const doc: EditorDoc = {
    blocks: [
      block('button', { properties: { label: '누르기', copied_from: src.gone } }),
      block('unsupported', { properties: { original_type: 'x', original_properties: { who: src.person } } }),
      { id: src.db, type: 'database', title: [] },
      para(textRun('남음')),
    ],
  }
  const out = remapPublicDoc(doc, refs())
  assert.deepEqual(out.doc.blocks.map((b) => b.type), ['paragraph'])
  assert.equal(out.skippedDatabases, 1)
  assertNoSourceIds(out.doc, [src.gone, src.person, src.db])
})

test('데이터베이스 — 사본이 있으면 그 자리에 · 둘째 참조는 빼고 센다 · 옮기지 않는 블록 안의 것은 만들지 않는다', () => {
  const copy = randomUUID()
  const doc: EditorDoc = {
    blocks: [
      { id: src.db, type: 'database', title: [] },
      block('toggle', { children: [{ id: src.db, type: 'database', title: [] }] }),
      block('button', { children: [{ id: src.other, type: 'database', title: [] }] }),
    ],
  }
  const out = remapPublicDoc(doc, refs({ databases: new Map([[src.db, copy]]) }))
  assert.deepEqual(out.doc.blocks.map((b) => [b.type, b.id === copy]), [['database', true], ['toggle', false]])
  assert.equal(out.skippedDatabases, 1)
  assert.deepEqual(databaseRefIds(doc), [src.db, src.db])
})

test('아는 속성만 — 더해진 칸은 버린다 · 서식 색 · 표 셀 · 캡션', () => {
  const doc: EditorDoc = {
    blocks: [
      block('to_do', { title: [textRun('할 일')], properties: { checked: true, assignee: src.person }, format: { block_color: 'red', owner: src.person } }),
      block('table', { properties: { has_column_header: true }, children: [block('table_row', { properties: { cells: [[userMentionRun(src.person)]] } })] }),
      block('code', { title: [textRun('x')], properties: { language: 'javascript', caption: [pageMentionRun(src.hidden)] } }),
    ],
  }
  const out = remapPublicDoc(doc, refs()).doc
  assert.deepEqual(out.blocks[0]!.properties, { checked: true })
  assert.deepEqual(out.blocks[0]!.format, { block_color: 'red' })
  assert.equal(countBlocks(out), 4)
  assert.equal((out.blocks[1]!.children![0]!.properties!.cells as RichTextRun[][])[0]![0]!.plain_text, '@홍길동')
  assert.equal((out.blocks[2]!.properties!.caption as RichTextRun[])[0]!.plain_text, '비공개 페이지')
  assertNoSourceIds(out, [src.person, src.hidden])
})

test('파일 블록은 새 파일 id · 복사하지 못한 것은 블록째 빠진다', () => {
  const doc: EditorDoc = {
    blocks: [
      block('image', { properties: { source: { type: 'file', file_id: src.file } } }),
      block('file', { properties: { source: { type: 'file', file_id: src.gone } } }),
      block('pdf', { properties: { source: { type: 'external', url: 'https://example.com/a.pdf' }, height: 500 } }),
    ],
  }
  assert.deepEqual(fileRefsOf(doc).map((r) => [r.kind, r.fileId]), [['image', src.file], ['file', src.gone]])
  const out = remapPublicDoc(doc, refs()).doc
  assert.deepEqual(out.blocks.map((b) => b.type), ['image', 'pdf'])
  assert.deepEqual(out.blocks[0]!.properties, { source: { type: 'file', file_id: copyFile } })
  assert.equal(out.blocks[1]!.properties!.height, 500)
  assertNoSourceIds(out, [src.file, src.gone])
})

test('원본 id 가 든 주소 · 앱 안의 상대 주소는 옮기지 않는다', () => {
  const inside = `https://app.example/w/${src.ws}/${src.hidden}`
  const link = (url: string): RichTextRun => ({ ...textRun('링크'), href: url, text: { content: '링크', link: { url } } })
  const ids = new Set([src.ws, src.hidden].map(sourceKey))
  assert.equal(portableUrl('https://example.com/a', ids), true)
  assert.equal(portableUrl(`/w/${randomUUID()}`, ids), false)
  assert.equal(portableUrl(`https://app.example/p/${src.hidden.replaceAll('-', '')}`, ids), false)
  assert.equal(portableUrl(`https://x.example/?to=${encodeURIComponent(inside)}`, ids), false)
  const runs = remapPublicRuns([link(inside), link('https://example.com')], refs())
  assert.deepEqual(runs.map((r) => [r.plain_text, r.href]), [['링크', null], ['링크', 'https://example.com']])
  const out = remapPublicDoc({ blocks: [block('bookmark', { properties: { url: inside } }), block('embed', { properties: { url: inside } })] }, refs()).doc
  assert.deepEqual(out.blocks, [])
  assertNoSourceIds(runs, [src.ws, src.hidden])
})

test('컬럼에서 블록이 빠지면 빈 컬럼은 없애고 · 하나만 남으면 푼다', () => {
  const column = (...children: EditorBlock[]): EditorBlock => block('column', { format: { column_ratio: 0.33 }, children })
  const button = block('button')
  const two = remapPublicDoc({ blocks: [block('column_list', { children: [column(para(textRun('1'))), column(button), column(para(textRun('3')))] })] }, refs()).doc
  assert.equal(two.blocks[0]!.type, 'column_list')
  assert.equal(two.blocks[0]!.children!.length, 2)
  assert.equal(two.blocks[0]!.children![0]!.format?.column_ratio, undefined)
  const one = remapPublicDoc({ blocks: [block('column_list', { children: [column(para(textRun('1'))), column(button)] })] }, refs()).doc
  assert.deepEqual(one.blocks.map((b) => b.type), ['paragraph'])
})

// 허용 목록은 새 것을 더할 때 조용히 빠뜨린다 — 아래 둘이 정하게 만든다
test('★ 본문의 모든 블록 타입을 정했다 — 옮기거나, 옮기지 않는다고 적었거나', () => {
  // 'link_to_page' 는 대상이 없으면 버린다(대상이 있을 때의 옮기기는 `link-to-page-block.test.ts`)
  const left = new Set<string>(['page', 'button', 'link_to_page'])
  const inside = (type: string): EditorBlock[] => (type === 'column_list' ? [block('column', { children: [para()] }), block('column', { children: [para()] })] : [])
  const dropped = [...BODY_BLOCK_TYPES, ...LAYOUT_BLOCK_TYPES, ...TABLE_BLOCK_TYPES].filter(
    (type) => remapPublicDoc({ blocks: [block(type, { children: inside(type) })] }, refs()).doc.blocks[0]?.type !== type,
  )
  assert.deepEqual(dropped.filter((type) => !left.has(type)), [], '새 블록 타입이면 PLAIN_TYPES 와 propertiesOf 에 더한다(옮기지 않을 것이면 여기 left 에)')
})

test('★ 블록 서식의 모든 칸을 옮긴다 — normalizeFormat 이 아는 칸과 목록이 같다', () => {
  const source = readFileSync(new URL('../block/types.ts', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('export function normalizeFormat'))
  const cleaned = body.slice(0, body.indexOf('\n}\n'))
  // 상수로 적은 칸(`delete out[QUOTE_SIZE_KEY]`)은 그 상수의 값으로 · `PAGE_*` 는 페이지 행의 것이라 본문 블록에 없다
  const constants = [...cleaned.matchAll(/delete out\[(\w+)\]/g)].map((m) => m[1]!).filter((name) => name !== 'key' && !name.startsWith('PAGE_'))
  const values = constants.map((name) => source.match(new RegExp(`export const ${name} = '(\\w+)'`))?.[1] ?? name)
  const known = [...cleaned.matchAll(/delete out\.(\w+)/g)].map((m) => m[1]!).concat(values)
  assert.ok(known.length >= 8, `읽어 낸 칸이 너무 적다: ${known.join()}`)
  assert.deepEqual([...new Set(known)].sort(), [...COPIED_FORMAT_KEYS].sort())
})
