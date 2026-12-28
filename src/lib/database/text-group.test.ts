/**
 * 글자로 묶기 — 버킷 규칙 (그룹 버킷 트랙 B-2b · F-04-11)
 *
 *   ① 첫 글자를 뽑는 것은 서버의 SQL 이다 — `text-group.db.test.ts`
 *   ② 첫 글자 키인가 · 그룹 순서(ㄱ ~ ㅎ · A ~ Z · #) · 글 그대로는 한국어 순서
 *   ③ 머리의 이름
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { FOLDED_CHOSEONG, compareTextKeys, isInitialKey, isTextMode, textGroupLabel } from './text-group.ts'

describe('글자로 묶기 (B-2b)', () => {
  test('② 키 · 순서', () => {
    assert.equal(FOLDED_CHOSEONG.length, 19)
    assert.equal(isInitialKey('ㄱ'), true)
    assert.equal(isInitialKey('ㄲ'), false, '접힌 키만')
    assert.equal(isInitialKey('A'), true)
    assert.equal(isInitialKey('a'), false)
    assert.equal(isInitialKey('#'), true)
    assert.equal(isInitialKey(''), false)
    assert.deepEqual(['#', 'Z', 'ㅅ', 'A', 'ㄱ'].sort((a, b) => compareTextKeys(a, b, 'first')), ['ㄱ', 'ㅅ', 'A', 'Z', '#'])
    assert.deepEqual(['사과', '가지', '바나나'].sort((a, b) => compareTextKeys(a, b, 'exact')), ['가지', '바나나', '사과'])
    assert.equal(isTextMode('first'), true)
    assert.equal(isTextMode('alphabet_prefix'), false)
  })

  test('③ 머리의 이름', () => {
    assert.equal(textGroupLabel('#', 'first'), '그 밖')
    assert.equal(textGroupLabel('ㅅ', 'first'), 'ㅅ')
    assert.equal(textGroupLabel('#', 'exact'), '#', '글 그대로면 그 글')
  })
})
