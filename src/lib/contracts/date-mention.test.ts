/**
 * 날짜 멘션의 계약 — 검증 · 공개 API 의 받기 / 내보내기 · 익스포트의 멘션 찾기 (RM-1 · 정본 §3.8 [보강 RM-1] · DB 없음)
 *
 * 검증은 DB 날짜 속성(`property-types.ts`)과 같은 함수다(`date-value.ts`) — 한쪽이 받은 날짜를 다른 쪽이 거부하지 않는다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { parseApiRichText, toApiRichText, type ApiLinks } from '../api/rich-text.ts'
import { collectMentions, rewriteMentions } from '../export/mentions.ts'
import { validateCellValue } from '../database/property-types.ts'
import { DEFAULT_ANNOTATIONS, dateMentionRun, textRun, validateRichText, type RichTextRun } from './rich-text.ts'

const mention = (date: unknown): RichTextRun => ({
  type: 'mention',
  annotations: { ...DEFAULT_ANNOTATIONS },
  plain_text: '',
  href: null,
  mention: { type: 'date', date } as never,
})

const issues = (date: unknown): string[] => validateRichText([mention(date)]).map((i) => `${i.path}: ${i.message}`)

describe('validateRichText — 날짜 멘션', () => {
  test('★ 맞는 값 — 날짜 · 범위 · 시각 · 타임존 · end/time_zone 없음 또는 null', () => {
    assert.deepEqual(issues({ start: '2026-12-25' }), [])
    assert.deepEqual(issues({ start: '2026-12-25', end: null, time_zone: null }), [])
    assert.deepEqual(issues({ start: '2026-12-25', end: '2026-12-28' }), [])
    assert.deepEqual(issues({ start: '2026-12-25', end: '2026-12-25' }), [], '같은 날 범위')
    assert.deepEqual(issues({ start: '2026-12-25T09:00:00+09:00', end: '2026-12-25T18:00:00+09:00', time_zone: 'Asia/Seoul' }), [])
    assert.deepEqual(validateRichText([dateMentionRun({ start: '2026-12-25' })]), [])
  })

  test('★ 틀린 날짜 — 그 달에 없는 날 · 글자 · 빠진 start · 객체가 아닌 date', () => {
    assert.match(issues({ start: '2026-02-30' })[0], /^rich_text\[0\]\.mention\.date\.start: 해석할 수 없는 날짜/)
    assert.match(issues({ start: '2026-13-01' })[0], /mention\.date\.start/)
    assert.match(issues({ start: '내일' })[0], /mention\.date\.start: ISO 8601/)
    assert.match(issues({})[0], /mention\.date\.start/)
    assert.match(issues({ start: 20261225 })[0], /mention\.date\.start/)
    for (const bad of [undefined, null, 'x', 7, []]) assert.match(issues(bad)[0], /^rich_text\[0\]\.mention\.date: 객체여야 합니다/)
  })

  test('★ end 가 start 보다 앞서면 거부 · end 가 틀려도 거부', () => {
    assert.match(issues({ start: '2026-12-25', end: '2026-12-24' })[0], /mention\.date: 끝이 시작보다 앞설 수 없습니다/)
    assert.match(issues({ start: '2026-12-25', end: '2026-02-30' })[0], /mention\.date\.end/)
    assert.match(issues({ start: '2026-12-25', end: 5 })[0], /mention\.date\.end/)
  })

  test('time_zone — 글이 아니거나 길면 거부', () => {
    assert.match(issues({ start: '2026-12-25', time_zone: 9 })[0], /mention\.date\.time_zone/)
    assert.match(issues({ start: '2026-12-25', time_zone: 'Asia/Seoul'.padEnd(65, 'x') })[0], /mention\.date\.time_zone/)
    assert.match(issues({ start: '2026-12-25', time_zone: '한국' })[0], /mention\.date\.time_zone/)
  })

  test('모르는 필드는 무시한다(다른 멘션과 같다) — 그리고 DB 날짜 속성과 같은 판정이다', () => {
    assert.deepEqual(issues({ start: '2026-12-25', extra: 1 }), [])
    for (const date of [{ start: '2026-02-30' }, { start: '2026-12-25', end: '2026-12-24' }, { start: '2026-12-25', time_zone: 3 }]) {
      const cell = validateCellValue('date', { type: 'date', date })
      assert.equal(cell.length > 0, issues(date).length > 0, JSON.stringify(date))
    }
    assert.deepEqual(validateCellValue('date', { type: 'date', date: { start: '2026-12-25' } }), [])
  })
})

const LINKS: ApiLinks = { pageUrl: (id: string) => `https://app.test/${id}` } as ApiLinks

describe('공개 API — 날짜 멘션 받기 · 내보내기', () => {
  const item = (date: unknown) => [{ type: 'mention', mention: { type: 'date', date } }]

  test('★ 블록 본문(allowDate)은 받는다 — 런이 노션 모양 · plain_text 는 start (범위면 `start → end`)', () => {
    const one = parseApiRichText(item({ start: '2026-12-25' }), 'p', { allowDate: true })
    assert.ok(one.ok)
    assert.equal(one.runs[0].plain_text, '2026-12-25')
    assert.deepEqual(one.runs[0].mention, { type: 'date', date: { start: '2026-12-25', end: null, time_zone: null } })
    const range = parseApiRichText(item({ start: '2026-12-25', end: '2026-12-28', time_zone: 'Asia/Seoul' }), 'p', { allowDate: true })
    assert.ok(range.ok)
    assert.equal(range.runs[0].plain_text, '2026-12-25 → 2026-12-28')
    // 내보내기 — 저장된 모양 그대로
    const out = toApiRichText(range.runs, LINKS)
    assert.deepEqual(out[0].mention, { type: 'date', date: { start: '2026-12-25', end: '2026-12-28', time_zone: 'Asia/Seoul' } })
    assert.equal(out[0].href, null)
  })

  test('★ 틀린 날짜는 400 말투로 그 자리를 말한다', () => {
    const bad = parseApiRichText(item({ start: '2026-02-30' }), 'children[0].paragraph.rich_text', { allowDate: true })
    assert.equal(bad.ok, false)
    assert.match(!bad.ok ? bad.message : '', /^children\[0\]\.paragraph\.rich_text\[0\]\.mention\.date\.start is invalid/)
    const backwards = parseApiRichText(item({ start: '2026-12-25', end: '2026-12-01' }), 'p', { allowDate: true })
    assert.equal(backwards.ok, false)
    assert.match(!backwards.ok ? backwards.message : '', /끝이 시작보다/)
    const notObject = parseApiRichText(item('2026-12-25'), 'p', { allowDate: true })
    assert.equal(notObject.ok, false)
    assert.match(!notObject.ok ? notObject.message : '', /mention\.date should be an object/)
  })

  test('★ 기본(코멘트 · 속성 값)은 그대로 거부한다 — "날짜 멘션은 앱에 없다" 규칙을 바꾸지 않는다', () => {
    const r = parseApiRichText(item({ start: '2026-12-25' }), 'p')
    assert.equal(r.ok, false)
    assert.match(!r.ok ? r.message : '', /mention\.type `"date"` is not supported/)
    const off = parseApiRichText(item({ start: '2026-12-25' }), 'p', { allowDate: false })
    assert.equal(off.ok, false)
  })
})

describe('익스포트 — 날짜 멘션은 페이지 · 데이터베이스 멘션이 아니다', () => {
  test('collectMentions 는 건너뛰고 rewriteMentions 는 그대로 둔다(plain_text 가 글자로 나간다)', () => {
    const date = dateMentionRun({ start: '2026-12-25' })
    const found = new Set<string>()
    collectMentions({ title: [textRun('a'), date] }, found)
    assert.equal(found.size, 0)
    const rewritten = rewriteMentions({ title: [date] }, () => {
      throw new Error('날짜 멘션은 바꾸지 않는다')
    })
    assert.deepEqual(rewritten, { title: [date] })
  })
})
