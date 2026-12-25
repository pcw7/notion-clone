/**
 * 고친 글에 이전 서식 잇기 — ML-1 (DB 없음)
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_RICH_TEXT_RUNS,
  MAX_RUN_CONTENT,
  dateMentionRun,
  pageMentionRun,
  textRun,
  toPlainText,
  validateRichText,
  type Annotations,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import { editRuns } from './edit-runs.ts'

const bold = (content: string) => textRun(content, { bold: true })
const linked = (content: string, url = 'https://a.example', annotations: Partial<Annotations> = {}): RichTextRun => ({
  ...textRun(content, annotations),
  href: url,
  text: { content, link: { url } },
})
const equation = (expression: string): RichTextRun => ({
  type: 'equation',
  annotations: textRun('').annotations,
  plain_text: expression,
  href: null,
  equation: { expression },
})
/** 모양을 짧게 — [글, 굵게?, 링크?] */
const shape = (runs: RichTextRun[] | null) =>
  runs!.map((r) => [r.plain_text, r.annotations.bold ? 'b' : '', r.text?.link?.url ?? ''])
const edit = (previous: RichTextRun[], next: string): RichTextRun[] => {
  const runs = editRuns(previous, next)
  assert.ok(runs)
  assert.equal(toPlainText(runs), next)
  assert.deepEqual(validateRichText(runs), [])
  return runs
}

describe('editRuns', () => {
  test('앞 · 가운데 · 끝을 고친다', () => {
    const value = [textRun('앞 '), bold('가운데'), textRun(' 끝')]
    assert.deepEqual(shape(edit(value, '새 앞 가운데 끝')), [['새 앞 ', '', ''], ['가운데', 'b', ''], [' 끝', '', '']])
    assert.deepEqual(shape(edit(value, '앞 가운X데 끝')), [['앞 ', '', ''], ['가운X데', 'b', ''], [' 끝', '', '']])
    assert.deepEqual(shape(edit(value, '앞 가운데 끝!')), [['앞 ', '', ''], ['가운데', 'b', ''], [' 끝!', '', '']])
  })

  test('바뀌지 않은 조각은 같은 객체다', () => {
    const value = [textRun('앞 '), bold('가운데'), textRun(' 끝')]
    const next = edit(value, '앞 가운데 끝!')
    assert.equal(next[0], value[0])
    assert.equal(next[1], value[1])
  })

  test('전부 지우면 빈 배열', () => {
    assert.deepEqual(edit([bold('굵게'), pageMentionRun('11111111-1111-4111-8111-111111111111')], ''), [])
  })

  test('굵게 끝에 이어 쓰면 굵게 · 평문 뒤에 쓰면 평문', () => {
    assert.deepEqual(shape(edit([bold('굵게')], '굵게요')), [['굵게요', 'b', '']])
    assert.deepEqual(shape(edit([bold('굵게'), textRun(' 뒤')], '굵게 뒤에')), [['굵게', 'b', ''], [' 뒤에', '', '']])
  })

  test('링크 안을 고치면 링크 · 링크 끝에 이어 쓴 글은 링크가 아니다', () => {
    const value = [linked('홈페이지'), textRun(' 안내')]
    assert.deepEqual(shape(edit(value, '홈X페이지 안내')), [['홈X페이지', '', 'https://a.example'], [' 안내', '', '']])
    assert.deepEqual(shape(edit(value, '홈페이Z 안내')), [['홈페이Z', '', 'https://a.example'], [' 안내', '', '']])
    assert.deepEqual(shape(edit([linked('홈')], '홈!')), [['홈', '', 'https://a.example'], ['!', '', '']])
    assert.deepEqual(shape(edit([linked('홈')], '!홈')), [['!', '', ''], ['홈', '', 'https://a.example']])
  })

  test('링크 밖까지 걸친 고침은 링크를 잇지 않는다', () => {
    assert.deepEqual(shape(edit([linked('abcd'), textRun('efgh')], 'abXXgh')), [['ab', '', 'https://a.example'], ['XXgh', '', '']])
  })

  test('멘션 · 날짜 · 수식 — 앞뒤를 고쳐도 남고 · 걸리면 통째로 바뀐다', () => {
    const page = pageMentionRun('11111111-1111-4111-8111-111111111111')
    const date = dateMentionRun({ start: '2026-12-25' })
    const value = [textRun('가'), page, textRun('나'), date, textRun('다')]
    for (const next of [edit(value, '가가나2026-12-25다'), edit(value, '가나2026-12-25다라')]) {
      assert.ok(next.includes(page))
      assert.ok(next.includes(date))
    }
    // 날짜 안을 고치면 날짜 멘션은 평문이 된다
    const broken = edit(value, '가나2026-12-26다')
    assert.ok(!broken.includes(date))
    assert.ok(broken.includes(page))
    assert.ok(broken.every((r) => r !== date))
    // 날짜를 지운다
    assert.ok(!edit(value, '가나다').includes(date))
    // 글자 없는 멘션은 그 둘레를 함께 지워야 사라진다
    assert.ok(!edit([textRun('ab'), page, textRun('cd')], 'ad').includes(page))
    assert.ok(edit([textRun('ab'), page, textRun('cd')], 'abXcd').includes(page))
    assert.deepEqual(edit([equation('x+1')], 'x+12').map((r) => r.type), ['equation', 'text'])
    assert.deepEqual(edit([equation('x+1')], 'x+2').map((r) => r.type), ['text'])
  })

  test('이모지의 서로게이트 쌍을 가르지 않는다', () => {
    // 😀 · 😁 은 높은 서로게이트가 같다
    const next = edit([bold('😀'), textRun('끝')], '😁끝')
    assert.ok(next.every((r) => !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(r.plain_text)))
    assert.deepEqual(shape(next), [['😁', 'b', ''], ['끝', '', '']])
  })

  test('겹치는 글은 앞을 먼저 센다', () => {
    assert.deepEqual(shape(edit([bold('aaa'), textRun('b')], 'aaaab')), [['aaaa', 'b', ''], ['b', '', '']])
  })

  test('CRLF 는 LF 로 — 두 조각에 걸쳐 있어도 줄바꿈 하나', () => {
    assert.equal(toPlainText(edit([textRun('가\r\n나')], '가\n나!')), '가\n나!')
    assert.deepEqual(shape(edit([bold('가\r'), textRun('\n나')], '가\n나!')), [['가', 'b', ''], ['\n나!', '', '']])
  })

  test('긴 글은 2000자 조각 · 조각 수가 넘치면 합치고 · 못 합치면 null', () => {
    const long = edit([bold('앞')], `앞${'a'.repeat(5000)}`)
    assert.ok(long.every((r) => r.plain_text.length <= MAX_RUN_CONTENT && r.annotations.bold))
    const striped = Array.from({ length: MAX_RICH_TEXT_RUNS }, (_, i) => textRun('a', { bold: i % 2 === 0 }))
    assert.equal(editRuns(striped, `${'a'.repeat(MAX_RICH_TEXT_RUNS)}${'z'.repeat(5000)}`), null)
    const pieces = Array.from({ length: MAX_RICH_TEXT_RUNS }, () => textRun('a'))
    assert.ok(edit(pieces, `${'a'.repeat(MAX_RICH_TEXT_RUNS)}${'z'.repeat(5000)}`).length <= MAX_RICH_TEXT_RUNS)
  })

  test('무작위 500판 — 결과의 글은 새 글 · 계약을 지킨다 · 고치지 않은 앞의 서식은 그대로', () => {
    let seed = 7
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const letters = ['a', 'a', 'b', ' ', '\n', '가', '😀', '😁']
    const word = (): string => Array.from({ length: random(6) }, () => letters[random(letters.length)]!).join('')
    const run = (): RichTextRun => {
      const kind = random(6)
      if (kind === 0) return linked(word() || 'x', random(2) === 0 ? 'https://a.example' : 'https://b.example')
      if (kind === 1) return bold(word() || 'y')
      if (kind === 2) return pageMentionRun('11111111-1111-4111-8111-111111111111')
      if (kind === 3) return equation(word() || 'z')
      return textRun(word() || 'w')
    }
    for (let round = 0; round < 500; round += 1) {
      const previous = Array.from({ length: random(5) }, run)
      const old = [...toPlainText(previous)]
      const at = random(old.length + 1)
      const next = [...old.slice(0, at), ...word(), ...old.slice(at + random(4))].join('')
      const result = edit(previous, next)
      assert.ok(result.every((r) => r.type !== 'text' || r.plain_text === r.text!.content), String(round))
      // 고친 자리보다 앞의 글자는 굵기가 그대로다
      const flags = (runs: RichTextRun[]) => runs.flatMap((r) => [...r.plain_text].map(() => r.annotations.bold))
      let same = 0
      const chars = [...next]
      while (same < old.length && same < chars.length && old[same] === chars[same]) same += 1
      // 수식 안에 걸린 고침은 그 조각을 통째로 평문으로 바꾼다
      let start = 0
      for (const r of previous) {
        const end = start + [...r.plain_text].length
        if (r.type !== 'text' && start < same && same < end) same = start
        start = end
      }
      assert.deepEqual(flags(result).slice(0, same), flags(previous).slice(0, same), String(round))
    }
  })
})
