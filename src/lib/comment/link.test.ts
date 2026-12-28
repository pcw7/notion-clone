import assert from 'node:assert/strict'
import { test } from 'node:test'

import { commentLinkPath, withoutCommentParam } from './link.ts'

test('댓글 링크는 페이지 주소에 d 를 붙인다', () => {
  assert.equal(commentLinkPath('w', 'p', 't'), '/w/w/p?d=t')
})

test('잘못된 id 도 주소를 깨지 않는다', () => {
  assert.equal(new URL(commentLinkPath('w', 'p', 'a&share=1#x'), 'http://h').searchParams.get('d'), 'a&share=1#x')
})

test('d 만 지운다 — 다른 매개변수와 #블록 은 남는다', () => {
  assert.equal(withoutCommentParam('http://h:3000/w/w/p?d=t'), '/w/w/p')
  assert.equal(withoutCommentParam('http://h/w/w/p?share=1&d=t#b1'), '/w/w/p?share=1#b1')
  assert.equal(withoutCommentParam('http://h/w/w/p#b1'), '/w/w/p#b1')
})
