/**
 * 단어 수 · 글자 수 (CN-1 · 정본 §3.4 [보강 CN-1]) — 순수 · DOM 없음
 *
 *   ① 셈 — 어절 · 영어 · 한자 · 가나 · 이모지 · 문장부호 · 숫자 · 나누개가 없는 브라우저
 *   ② 문서에서 세는 것 — 표 · 코드 · 캡션 · 멘션 · 지운 제안 · 수식 · 고른 부분
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { blockSchema, SUGGESTION_DELETE_MARK } from './schema.ts'
import { countPieces, docPieces, formatCount } from './word-count.ts'

const count = (...pieces: string[]) => countPieces(pieces)
const NONE = { word: null, grapheme: null }

describe('① 셈', () => {
  test('한국어는 어절 · 글자는 공백을 뺀다', () => {
    assert.deepEqual(count('나는 학교에 간다.'), { words: 3, chars: 8 })
  })
  test('영어 · 섞인 글 · 숫자', () => {
    assert.deepEqual(count("don't stop"), { words: 2, chars: 9 })
    assert.deepEqual(count('iPhone을 3.14 개 샀다'), { words: 4, chars: 14 })
    assert.deepEqual(count('2026 1,000'), { words: 2, chars: 9 })
  })
  test('빈 글 · 공백만 · 문장부호만', () => {
    assert.deepEqual(count(), { words: 0, chars: 0 })
    assert.deepEqual(count('', '  \n\t '), { words: 0, chars: 0 })
    assert.deepEqual(count('- — ... !? 。、'), { words: 0, chars: 9 })
  })
  test('중국어 · 일본어는 낱말로 나눈다', () => {
    const zh = count('我喜欢学习中文。')
    assert.ok(zh.words >= 3 && zh.words <= 6, String(zh.words))
    assert.equal(zh.chars, 8)
    const ja = count('私は東京に住んでいます')
    assert.ok(ja.words >= 4 && ja.words <= 8, String(ja.words))
    assert.equal(ja.chars, 11)
    assert.equal(count('コーヒー').words, 1)
  })
  test('가운뎃점은 한국어 어절을 가르지 않는다 · 괄호 속 한자', () => {
    assert.equal(count('사과·배').words, 1)
    assert.equal(count('「안녕」').words, 1)
  })
  test('이모지(가족 · 국기)는 글자 하나 · 단어는 아니다', () => {
    assert.deepEqual(count('👨‍👩‍👧‍👦 🇰🇷'), { words: 0, chars: 2 })
    assert.deepEqual(count('좋아👍'), { words: 1, chars: 3 })
  })
  test('나누개가 없으면 — 한자 · 가나는 글자 하나가 한 단어 · 글자는 코드 포인트', () => {
    assert.deepEqual(countPieces(['中文 한글'], NONE), { words: 3, chars: 4 })
    assert.deepEqual(countPieces(['👨‍👩‍👧'], NONE), { words: 0, chars: 5 })
  })
  test('표시 — 천 자리 쉼표', () => {
    assert.equal(formatCount({ words: 1234, chars: 5678 }), '단어 1,234개 · 글자 5,678자')
  })
})

const s = blockSchema
const container = (content: ReturnType<typeof s.node>) => s.node('blockContainer', null, [content])
const docOf = (...contents: ReturnType<typeof s.node>[]) => s.node('doc', null, [s.node('blockGroup', null, contents.map(container))])
const run = (doc: ReturnType<typeof docOf>, from = 0, to = doc.content.size) => docPieces(doc, from, to, () => '@홍길동')

describe('② 문서에서 세는 것', () => {
  test('문단 · 표의 칸 · 코드와 캡션 · 캡션이 있는 원자 · 하위 페이지의 제목은 아니다', () => {
    const cell = (text: string) => s.node('table_cell', null, [s.text(text)])
    const doc = docOf(
      s.node('paragraph', null, [s.text('첫 문단')]),
      s.node('table', null, [s.node('table_row', null, [cell('왼쪽'), cell('오른쪽')])]),
      s.node('code_block', { props: { caption: [{ plain_text: '설명' }] } }, [s.text('a = 1\nb = 2')]),
      s.node('image', { props: { caption: [{ plain_text: '그림 설명' }] } }),
      s.node('page_ref', { props: { title: [{ plain_text: '하위 제목' }] } }),
    )
    assert.deepEqual(run(doc), ['첫 문단', '왼쪽', '오른쪽', '설명', 'a = 1\nb = 2', '그림 설명'])
  })
  test('멘션은 보이는 이름 · 인라인 수식은 빠지고 단어를 가른다', () => {
    const doc = docOf(
      s.node('paragraph', null, [s.text('안녕 '), s.node('mention'), s.text(' 님')]),
      s.node('paragraph', null, [s.text('앞'), s.node('equation', { expression: 'x^2' }), s.text('뒤')]),
    )
    assert.deepEqual(run(doc), ['안녕 @홍길동 님', '앞 뒤'])
  })
  test('제안 편집의 지운 글자(멘션도)는 세지 않고 · 더한 글자는 센다', () => {
    const del = s.mark(SUGGESTION_DELETE_MARK,{ sid: 'a', author_id: 'u' })
    const ins = s.mark('suggestion_insert', { sid: 'b', author_id: 'u' })
    const doc = docOf(
      s.node('paragraph', null, [s.text('남는 '), s.text('지운 ', [del]), s.text('더한', [ins]), s.node('mention', null, undefined, [del])]),
    )
    assert.deepEqual(run(doc), ['남는 더한'])
  })
  test('고른 부분 — 걸친 글만 · 통째로 들지 않은 블록의 캡션은 빠진다', () => {
    const doc = docOf(s.node('paragraph', null, [s.text('하나 둘')]), s.node('code_block', { props: { caption: [{ plain_text: '설명' }] } }, [s.text('셋 넷')]))
    // 첫 문단의 글은 3 에서 시작한다
    assert.deepEqual(run(doc, 6, 7), ['둘'])
    const second = doc.child(0).child(0).nodeSize + 3
    assert.deepEqual(run(doc, 6, second + 1), ['둘', '셋'])
  })
})
