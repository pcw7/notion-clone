/**
 * MCP 쓰기 도구의 평평한 속성 값 · 인자 — 순수 시험 (MC-2 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2] ①
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { ApiProperty } from '../api/property-values.ts'
import type { SelectOption } from '../database/property-types.ts'
import { parseCreateCommentArgs, parseCreatePagesArgs, parseUpdatePageArgs, markdownToBlocks, MAX_APPENDED_BLOCKS } from './write-tools.ts'
import { flatToApiProperties } from './write-values.ts'

const prop = (id: string, name: string, type: string): ApiProperty => ({ id, name, type, config: null })
const opt = (name: string): SelectOption => ({ id: randomUUID(), name, color: 'default' })

const SCHEMA = [
  prop('p-title', '이름', 'title'),
  prop('p-text', '메모', 'rich_text'),
  prop('p-num', '수량', 'number'),
  prop('p-sel', '단계', 'select'),
  prop('p-multi', '태그', 'multi_select'),
  prop('p-status', '상태', 'status'),
  prop('p-date', '마감', 'date'),
  prop('p-check', '완료', 'checkbox'),
  prop('p-url', '링크', 'url'),
  prop('p-mail', '메일', 'email'),
  prop('p-tel', '전화', 'phone_number'),
  prop('p-people', '담당', 'people'),
  prop('p-rel', '관련', 'relation'),
  prop('p-files', '첨부', 'files'),
  prop('p-formula', '계산', 'formula'),
]
const OPTIONS = new Map<string, SelectOption[]>([
  ['p-sel', [opt('초안'), opt('검토')]],
  ['p-multi', [opt('a'), opt('b')]],
  ['p-status', [opt('시작 전'), opt('완료')]],
])

describe('평평한 값 → 공개 API 의 값', () => {
  test('★ 종류마다 — 글 · 숫자 · 선택 · 다중 선택 · 상태 · 날짜(하루 · 시각 · 기간) · 체크 · URL · 메일 · 전화', () => {
    const r = flatToApiProperties(
      SCHEMA,
      OPTIONS,
      { 메모: '긴 글', 수량: 3, 단계: '검토', 태그: ['a', 'b'], 상태: '완료', 마감: { start: '2026-12-25', end: '2026-12-28' }, 완료: true, 링크: 'https://example.com', 메일: 'a@b.co', 전화: '010-1234-5678' },
      '제목',
    )
    assert.ok(r.ok, JSON.stringify(r))
    assert.deepEqual(r.properties['이름'], { title: [{ type: 'text', text: { content: '제목' } }] })
    assert.deepEqual(r.properties['단계'], { select: { name: '검토' } })
    assert.deepEqual(r.properties['태그'], { multi_select: [{ name: 'a' }, { name: 'b' }] })
    assert.deepEqual(r.properties['상태'], { status: { name: '완료' } })
    assert.deepEqual(r.properties['마감'], { date: { start: '2026-12-25', end: '2026-12-28' } })
    assert.deepEqual(r.properties['수량'], { number: 3 })
    for (const date of ['2026-12-25', '2026-12-25T09:00:00+09:00', '2026-12-25T09:00Z']) {
      assert.ok(flatToApiProperties(SCHEMA, OPTIONS, { 마감: date }, undefined).ok, date)
    }
  })

  test('★ 없는 옵션은 거부 — 있는 옵션 이름을 알려 준다 · 대소문자만 다르면 있는 쪽으로', () => {
    const r = flatToApiProperties(SCHEMA, OPTIONS, { 단계: '없는 단계' }, undefined)
    assert.ok(!r.ok)
    assert.match(r.message, /no option named "없는 단계"/)
    assert.match(r.message, /"초안", "검토"/)
    assert.ok(!flatToApiProperties(SCHEMA, OPTIONS, { 태그: ['a', 'zzz'] }, undefined).ok)
    assert.ok(flatToApiProperties(SCHEMA, OPTIONS, { 태그: ['A'] }, undefined).ok)
  })

  test('★ 못 받는 종류(사람 · relation · 파일 · 계산)는 무엇을 못 하는지와 대신 할 일을 말한다', () => {
    const people = flatToApiProperties(SCHEMA, OPTIONS, { 담당: ['x'] }, undefined)
    assert.ok(!people.ok)
    assert.match(people.message, /person property.*can't set.*ask a person to assign people in the app/)
    const rel = flatToApiProperties(SCHEMA, OPTIONS, { 관련: [] }, undefined)
    assert.ok(!rel.ok && /relation property.*ask a person to link pages/.test(rel.message))
    const files = flatToApiProperties(SCHEMA, OPTIONS, { 첨부: [] }, undefined)
    assert.ok(!files.ok && /files property.*ask a person to attach files/.test(files.message))
    const formula = flatToApiProperties(SCHEMA, OPTIONS, { 계산: 1 }, undefined)
    assert.ok(!formula.ok && /computed property \(formula\).*Leave it out/.test(formula.message))
    for (const r of [people, rel, files, formula]) assert.match(r.ok ? '' : r.message.replace(/"[^"]*"/, ''), /^[\x20-\x7e]+$/, '영어 문장(속성 이름만 빼고)')
  })

  test('잘못된 값 · 모르는 이름 · 제목 두 번 · 날짜 모양 — 모델이 고칠 수 있는 글', () => {
    for (const bad of [{ 수량: '3' }, { 완료: 'yes' }, { 마감: '12/25' }, { 마감: '2026-02-30' }, { 태그: 'a' }, { 링크: 5 }]) {
      const r = flatToApiProperties(SCHEMA, OPTIONS, bad, undefined)
      assert.ok(!r.ok, JSON.stringify(bad))
      assert.match(r.message, /^Property "/)
    }
    const unknown = flatToApiProperties(SCHEMA, OPTIONS, { 없는칸: 1 }, undefined)
    assert.ok(!unknown.ok && /Available properties: .*"이름" \(title\)/.test(unknown.message))
    const twice = flatToApiProperties(SCHEMA, OPTIONS, { 이름: 'x' }, '제목')
    assert.ok(!twice.ok && /given twice/.test(twice.message))
    assert.ok(!flatToApiProperties(SCHEMA, OPTIONS, [] as never, undefined).ok)
  })

  test('null 은 비운다(숫자 · 선택 · 날짜 · URL) · 긴 글은 2000자 조각으로', () => {
    const r = flatToApiProperties(SCHEMA, OPTIONS, { 수량: null, 단계: null, 마감: null, 링크: null }, undefined)
    assert.ok(r.ok)
    assert.deepEqual(r.properties['단계'], { select: null })
    const long = flatToApiProperties(SCHEMA, OPTIONS, { 메모: 'x'.repeat(4500) }, undefined)
    assert.ok(long.ok)
    assert.equal((long.properties['메모'] as { rich_text: unknown[] }).rich_text.length, 3)
  })

  test('페이지(행이 아님)는 제목 하나뿐 — 다른 이름은 거부', () => {
    const only = [prop('title', 'title', 'title')]
    assert.ok(flatToApiProperties(only, new Map(), undefined, '제목').ok)
    assert.ok(!flatToApiProperties(only, new Map(), { 상태: '완료' }, '제목').ok)
  })
})

describe('도구 인자', () => {
  const uuid = '11111111-1111-4111-8111-111111111111'

  test('★ create-pages — 부모는 둘 중 하나 · 20개 상한 · 모르는 필드 거부', () => {
    assert.ok(parseCreatePagesArgs({ parent: { page_id: uuid }, pages: [{ title: 'a' }] }).ok)
    assert.ok(parseCreatePagesArgs({ parent: { data_source_id: uuid.replaceAll('-', '') }, pages: [{ title: 'a', properties: { x: 1 } }] }).ok)
    for (const bad of [
      {},
      { parent: {}, pages: [{}] },
      { parent: { page_id: uuid, data_source_id: uuid }, pages: [{}] },
      { parent: { page_id: 'nope' }, pages: [{}] },
      { parent: { page_id: uuid }, pages: [] },
      { parent: { page_id: uuid }, pages: Array.from({ length: 21 }, () => ({})) },
      { parent: { page_id: uuid }, pages: [{ icon: 'x' }] },
      { parent: { page_id: uuid }, pages: [{ title: 5 }] },
    ]) {
      assert.equal(parseCreatePagesArgs(bad).ok, false, JSON.stringify(bad))
    }
    assert.ok(parseCreatePagesArgs({ parent: { page_id: uuid }, pages: Array.from({ length: 20 }, () => ({})) }).ok)
  })

  test('★ update-page — 델타 둘만(append · replace_text) · 전체 치환 없음 · 빈 요청 거부 · 앱 주소도 받는다', () => {
    const ok = parseUpdatePageArgs({ page_id: `https://app.example/w/${uuid}/${uuid}`, content: [{ op: 'append', markdown: '글' }, { op: 'replace_text', find: 'a', replace: '' }] })
    assert.ok(ok.ok && ok.content.length === 2 && ok.pageId === uuid)
    for (const bad of [
      { page_id: uuid },
      { page_id: uuid, content: [{ op: 'replace_all', markdown: 'x' }] },
      { page_id: uuid, content: [{ op: 'replace_page', markdown: 'x' }] },
      { page_id: uuid, content: [{ op: 'append', markdown: '  ' }] },
      { page_id: uuid, content: [{ op: 'replace_text', find: '', replace: 'x' }] },
      { page_id: uuid, content: [{ op: 'replace_text', find: 'a' }] },
      { page_id: uuid, content: [{ op: 'replace_text', find: 'a', replace: 'b', all: 'yes' }] },
      { page_id: uuid, content: 'x' },
      { page_id: 'nope', title: 'x' },
      { page_id: uuid, title: 'x', in_trash: true },
    ]) {
      assert.equal(parseUpdatePageArgs(bad).ok, false, JSON.stringify(bad))
    }
    const whole = parseUpdatePageArgs({ page_id: uuid, content: [{ op: 'replace_page', markdown: 'x' }] })
    assert.ok(!whole.ok && /no operation that replaces the whole page/.test(whole.message))
  })

  test('create-comment — 글자 상한 · 빈 글', () => {
    assert.ok(parseCreateCommentArgs({ page_id: uuid, text: '안녕' }).ok)
    assert.ok(!parseCreateCommentArgs({ page_id: uuid, text: ' ' }).ok)
    assert.ok(!parseCreateCommentArgs({ page_id: uuid, text: 'x'.repeat(2001) }).ok)
    assert.ok(!parseCreateCommentArgs({ page_id: 'x', text: 'a' }).ok)
  })

  test('★ Markdown → 블록 — 우리 내보내기 문법을 읽는다 · 제목 헤딩은 본문에 남는다 · 블록 상한', () => {
    const md = markdownToBlocks('# 제목\n\n문단 **굵게**\n\n- 하나\n- 둘\n\n```ts\nconst a = 1\n```\n')
    assert.ok(md.ok)
    assert.deepEqual(md.blocks.map((b) => b.type), ['heading_1', 'paragraph', 'bulleted_list_item', 'bulleted_list_item', 'code'])
    const many = markdownToBlocks(Array.from({ length: MAX_APPENDED_BLOCKS + 1 }, (_, i) => `줄 ${i}`).join('\n\n'))
    assert.ok(!many.ok && /at most 1000/.test(many.message))
  })
})
