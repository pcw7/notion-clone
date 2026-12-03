/**
 * 본문 글 바꾸기 — 순수 시험 (MC-2 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2] ②
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { replaceTextInDoc } from './text-replace.ts'

const block = (title: RichTextRun[], extra: Partial<EditorBlock> = {}): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title, ...extra })
const doc = (...blocks: EditorBlock[]) => ({ blocks })
const textOf = (r: ReturnType<typeof replaceTextInDoc>, id: string): string => {
  assert.equal(r.ok, true, JSON.stringify(r))
  if (!r.ok) throw new Error('unreachable')
  return toPlainText(r.changes.get(id) as RichTextRun[])
}

describe('replaceTextInDoc', () => {
  test('★ 한 곳 — 바뀐 블록만 돌려준다(델타) · 나머지는 건드리지 않는다', () => {
    const a = block([textRun('안녕 세계')])
    const b = block([textRun('다른 글')])
    const r = replaceTextInDoc(doc(a, b), '세계', '우주', false)
    assert.equal(textOf(r, a.id), '안녕 우주')
    assert.ok(r.ok && r.changes.size === 1 && !r.changes.has(b.id))
    assert.ok(r.ok && r.count === 1)
  })

  test('★ 0건 → not_found · 빈 find → empty_find', () => {
    assert.deepEqual(replaceTextInDoc(doc(block([textRun('가나다')])), '없는 글', 'x', false), { ok: false, reason: 'not_found' })
    assert.deepEqual(replaceTextInDoc(doc(block([textRun('가나다')])), '', 'x', true), { ok: false, reason: 'empty_find' })
  })

  test('★ 여러 건인데 all 이 아니면 거부(몇 건인지) · all 이면 모두 — 같은 블록의 둘 · 다른 블록의 하나', () => {
    const a = block([textRun('foo and foo')])
    const b = block([textRun('foo')])
    assert.deepEqual(replaceTextInDoc(doc(a, b), 'foo', 'bar', false), { ok: false, reason: 'many', count: 3 })
    const all = replaceTextInDoc(doc(a, b), 'foo', 'bar', true)
    assert.equal(textOf(all, a.id), 'bar and bar')
    assert.equal(textOf(all, b.id), 'bar')
    assert.ok(all.ok && all.count === 3)
    // 한 블록 안의 둘도 all 이 아니면 거부
    assert.deepEqual(replaceTextInDoc(doc(a), 'foo', 'bar', false), { ok: false, reason: 'many', count: 2 })
  })

  test('★ 서식이 같은 조각 안이면 서식을 이어받는다 · 지우기(빈 replace)', () => {
    const bold = textRun('굵은 글', { bold: true })
    const r = replaceTextInDoc(doc(block([textRun('앞 '), bold, textRun(' 뒤')])), '굵은', '진한', false)
    assert.ok(r.ok)
    const runs = [...(r.ok ? r.changes.values() : [])][0]
    assert.deepEqual(runs.map((x) => [x.plain_text, x.annotations.bold]), [['앞 ', false], ['진한 글', true], [' 뒤', false]])
    const gone = replaceTextInDoc(doc(block([textRun('가나다')])), '나', '', false)
    assert.equal(textOf(gone, [...(gone.ok ? gone.changes.keys() : [])][0]), '가다')
  })

  test('★ 서식이 다른 조각에 걸치면 거부한다(굵게 · 링크 · 코드)', () => {
    const mixed = block([textRun('hello '), textRun('world', { bold: true })])
    const r = replaceTextInDoc(doc(mixed), 'lo wor', 'XX', false)
    assert.equal(r.ok, false)
    assert.ok(!r.ok && r.reason === 'spans_format')
    const link = { ...textRun('링크'), text: { content: '링크', link: { url: 'https://example.com' } } } satisfies RichTextRun
    assert.equal(replaceTextInDoc(doc(block([textRun('앞'), link])), '앞링', 'x', false).ok, false)
  })

  test('★ 블록 경계를 넘는 글은 찾지 않는다 · 멘션 위를 지나지 않는다', () => {
    const r = replaceTextInDoc(doc(block([textRun('가나')]), block([textRun('다라')])), '나다', 'x', false)
    assert.deepEqual(r, { ok: false, reason: 'not_found' })
    const mention: RichTextRun = { type: 'mention', annotations: textRun('').annotations, plain_text: '@누구', href: null, mention: { type: 'user' } }
    assert.deepEqual(replaceTextInDoc(doc(block([textRun('앞'), mention, textRun('뒤')])), '앞뒤', 'x', false), { ok: false, reason: 'not_found' })
  })

  test('★ 글이 없는 블록(하위 페이지 참조 · 표의 행 · 수식)은 보지 않는다 · 자식 블록은 본다', () => {
    const page = block([textRun('목표')], { type: 'page' })
    const child = block([textRun('목표 달성')])
    const parent = block([textRun('위')], { type: 'toggle', children: [child] })
    const r = replaceTextInDoc(doc(page, parent), '목표', '계획', false)
    assert.ok(r.ok && r.changes.has(child.id) && !r.changes.has(page.id))
  })

  test('겹치지 않는 연속 매치 · 앞 뒤가 바뀌어도 위치가 흔들리지 않는다', () => {
    const r = replaceTextInDoc(doc(block([textRun('aaaa')])), 'aa', 'b', true)
    assert.equal(textOf(r, [...(r.ok ? r.changes.keys() : [])][0]), 'bb')
  })
})
