/**
 * 코멘트 입력칸의 런 ↔ 문서 왕복 (CF-1) — 고치기만 해서는 런이 바뀌지 않는다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  customEmojiMentionRun,
  dateMentionRun,
  equationRun,
  groupMentionRun,
  pageMentionRun,
  textRun,
  toPlainText,
  userMentionRun,
  validateRichText,
  type Annotations,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import { commentDocToRuns, commentSchema, isBlankRuns, mentionText, plainTextLines, runsToCommentDoc, trimRuns } from './comment-schema.ts'

const A = '11111111-1111-4111-8111-111111111111'
const P = '33333333-3333-4333-8333-333333333333'
const G = '55555555-5555-4555-8555-555555555555'
const E = '66666666-6666-4666-8666-666666666666'

const names = { nameOf: (t: { id: string }) => (t.id === A ? '철수' : null), emojiOf: () => ({ name: 'party', deleted: false }) }

const linked = (content: string, url = 'https://example.com', annotations: Partial<Annotations> = {}): RichTextRun => ({
  ...textRun(content, annotations),
  href: url,
  text: { content, link: { url } },
})

const roundTrip = (runs: readonly RichTextRun[]): RichTextRun[] => commentDocToRuns(runsToCommentDoc(runs, names))

describe('왕복이 무손실이다', () => {
  const table: Record<string, RichTextRun[]> = {
    평문: [textRun('안녕')],
    굵게: [textRun('가 '), textRun('굵게', { bold: true }), textRun(' 나')],
    기울임_밑줄_취소선: [textRun('a', { italic: true }), textRun('b', { underline: true }), textRun('c', { strikethrough: true })],
    코드: [textRun('npm i', { code: true })],
    색_배경색: [textRun('빨강', { color: 'red' }), textRun('배경', { color: 'blue_background', bold: true })],
    링크: [textRun('보기 '), linked('여기'), linked('굵은 여기', 'https://example.com', { bold: true })],
    위험한_주소의_링크: [linked('x', 'javascript:alert(1)')],
    사람_페이지_그룹_멘션: [userMentionRun(A), textRun(' '), pageMentionRun(P), textRun(' '), groupMentionRun(G)],
    서식이_든_멘션: [userMentionRun(A, { bold: true, color: 'red' })],
    수식: [textRun('식 '), equationRun('e=mc^2', { bold: true })],
    날짜: [dateMentionRun({ start: '2026-01-02' })],
    커스텀_이모지: [customEmojiMentionRun(E)],
    줄바꿈: [textRun('첫 줄\n둘째 줄')],
    빈_줄: [textRun('첫\n\n\n넷')],
    앞뒤의_빈_줄: [textRun('\n\n가\n\n')],
    굵은_두_줄: [textRun('첫\n둘', { bold: true })],
    서식이_다른_줄바꿈: [textRun('첫\n', { bold: true }), textRun('둘')],
    줄바꿈에만_서식: [textRun('첫'), textRun('\n', { underline: true }), textRun('둘')],
    링크가_두_줄: [linked('첫\n둘')],
    멘션_사이의_줄바꿈: [userMentionRun(A), textRun('\n'), userMentionRun(A)],
  }
  for (const [name, runs] of Object.entries(table)) {
    test(name, () => {
      assert.deepEqual(validateRichText(runs), [])
      assert.deepEqual(roundTrip(runs), runs)
    })
  }

  test('칩의 리마인더가 남는다', () => {
    const run = dateMentionRun({ start: '2026-01-02' })
    const withReminder = { ...run, mention: { ...run.mention!, reminder: { lead_minutes: 0, time_zone: 'Asia/Seoul' } } } as RichTextRun
    assert.deepEqual(roundTrip([withReminder]), [withReminder])
  })

  test('2000자를 넘는 글은 여러 런이다', () => {
    const back = commentDocToRuns(commentSchema.nodes.doc.create(null, plainTextLines('가'.repeat(2500))))
    assert.equal(back.length, 2)
    assert.equal(toPlainText(back).length, 2500)
  })
})

describe('문서', () => {
  test('줄마다 line 이고 마크는 제안 마크가 없다', () => {
    const doc = runsToCommentDoc([textRun('가\n\n나')], names)
    assert.equal(doc.childCount, 3)
    assert.deepEqual(Object.keys(commentSchema.marks).filter((m) => m.startsWith('suggestion')), [])
  })

  test('새로 친 줄바꿈은 앞뒤 글에 함께 있는 서식을 잇는다', () => {
    const bold = commentSchema.marks.bold.create()
    const doc = commentSchema.nodes.doc.create(null, plainTextLines('첫\n둘', [bold]))
    assert.deepEqual(commentDocToRuns(doc), [textRun('첫\n둘', { bold: true })])
  })

  test('멘션 노드는 지금 이름을 보인다 — 런에는 싣지 않는다', () => {
    const node = runsToCommentDoc([userMentionRun(A)], names).firstChild!.firstChild!
    assert.equal(node.attrs.label, '@철수')
    assert.deepEqual(commentDocToRuns(runsToCommentDoc([userMentionRun(A)], names)), [userMentionRun(A)])
  })

  test('mentionText — 종류마다', () => {
    assert.equal(mentionText(userMentionRun(A), names), '@철수')
    assert.equal(mentionText(pageMentionRun(P), names), '@접근할 수 없는 페이지')
    assert.equal(mentionText(customEmojiMentionRun(E), names), ':party:')
    assert.match(mentionText(dateMentionRun({ start: '2001-01-02' }), names), /^@/)
  })
})

describe('빈 코멘트 · 앞뒤 공백', () => {
  test('isBlankRuns', () => {
    assert.equal(isBlankRuns([]), true)
    assert.equal(isBlankRuns([textRun('  \n ')]), true)
    assert.equal(isBlankRuns([userMentionRun(A)]), false)
    assert.equal(isBlankRuns([textRun('가')]), false)
  })

  test('trimRuns — 앞뒤만 · 가운데와 서식은 그대로', () => {
    assert.deepEqual(trimRuns([textRun('  \n'), textRun(' 가 ', { bold: true }), textRun('\n\n')]), [textRun('가', { bold: true })])
    assert.deepEqual(trimRuns([textRun(' '), userMentionRun(A), textRun(' 끝 ')]), [userMentionRun(A), textRun(' 끝')])
    assert.deepEqual(trimRuns([textRun('   ')]), [])
  })
})
