/**
 * 평문 주소를 링크로 그리기 (CF-1)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { splitLinks } from './comment-links.ts'

const hrefs = (text: string): string[] => splitLinks(text).flatMap((p) => (p.href === null ? [] : [p.href]))

describe('splitLinks', () => {
  test('주소가 없으면 조각 하나 · 빈 글은 없음', () => {
    assert.deepEqual(splitLinks('그냥 글'), [{ text: '그냥 글', href: null }])
    assert.deepEqual(splitLinks(''), [])
  })

  test('글을 잃지 않고 주소만 가른다', () => {
    const text = '보세요 https://example.com/a?b=1&c=%20#d 그리고 http://localhost:3000/x'
    assert.equal(splitLinks(text).map((p) => p.text).join(''), text)
    assert.deepEqual(hrefs(text), ['https://example.com/a?b=1&c=%20#d', 'http://localhost:3000/x'])
  })

  test('끝의 문장 부호는 링크 밖이다', () => {
    for (const tail of ['.', ',', ')', '」', '!', '?', '...', ').', '。', '"', '>', ']', ':']) {
      assert.deepEqual(hrefs(`(https://example.com/a${tail}`), ['https://example.com/a'], tail)
    }
  })

  test('주소 안에 짝이 있는 괄호는 남는다', () => {
    assert.deepEqual(hrefs('(https://en.wikipedia.org/wiki/A_(b))'), ['https://en.wikipedia.org/wiki/A_(b)'])
  })

  test('http · https 만 — 다른 스킴 · 주소 없는 머리는 링크가 아니다', () => {
    assert.deepEqual(hrefs('javascript:alert(1) ftp://x.y mailto:a@b.c https:// 끝'), [])
    assert.deepEqual(hrefs('HTTPS://EXAMPLE.COM'), ['HTTPS://EXAMPLE.COM'])
  })
})
