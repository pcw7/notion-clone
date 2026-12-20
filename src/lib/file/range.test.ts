// 부분 요청 머리 읽기 — AU-1 · 정본 §3.4 [보강 AU-1] ③ · RFC 9110 §14.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ifRangeMatches, parseRange } from './range.ts'

const partial = (start: number, end: number) => ({ kind: 'partial', start, end })
const FULL = { kind: 'full' }
const OUT = { kind: 'unsatisfiable' }

describe('parseRange — 한 범위만 · 그 밖은 전체', () => {
  test('머리가 없으면 전체', () => {
    assert.deepEqual(parseRange(null, 100), FULL)
  })

  test('★ a-b · a- · -n', () => {
    assert.deepEqual(parseRange('bytes=0-0', 100), partial(0, 0))
    assert.deepEqual(parseRange('bytes=10-19', 100), partial(10, 19))
    assert.deepEqual(parseRange('bytes=10-', 100), partial(10, 99))
    assert.deepEqual(parseRange('bytes=0-', 100), partial(0, 99))
    assert.deepEqual(parseRange('bytes=-10', 100), partial(90, 99))
  })

  test('★ 끝이 파일을 넘으면 끝까지로 줄인다', () => {
    assert.deepEqual(parseRange('bytes=90-1000', 100), partial(90, 99))
    assert.deepEqual(parseRange('bytes=99-99', 100), partial(99, 99))
    assert.deepEqual(parseRange('bytes=-1000', 100), partial(0, 99))
    assert.deepEqual(parseRange(`bytes=0-${'9'.repeat(400)}`, 100), partial(0, 99))
  })

  test('★ 파일 밖은 채울 수 없다 — 시작이 크기 이상 · 끝에서 0바이트', () => {
    assert.deepEqual(parseRange('bytes=100-', 100), OUT)
    assert.deepEqual(parseRange('bytes=100-200', 100), OUT)
    assert.deepEqual(parseRange('bytes=-0', 100), OUT)
    assert.deepEqual(parseRange(`bytes=${'9'.repeat(400)}-`, 100), OUT)
  })

  test('★ 모르는 단위 · 여러 범위 · 틀린 문법은 없는 것과 같다', () => {
    for (const header of [
      '', 'bytes', 'bytes=', 'bytes=-', 'bytes=a-b', 'bytes=1-2-3', 'bytes=1.5-3', 'bytes=0x1-5', 'bytes=+1-5', 'bytes 0-5', 'bytes=5 - 9',
      'items=0-5', 'bytes=0-1,5-6', 'bytes=0-1,', 'bytes=-5,-1',
    ]) {
      assert.deepEqual(parseRange(header, 100), FULL, header)
    }
  })

  test('거꾸로 된 범위는 416 이 아니라 무시한다 — 파일 밖이어도', () => {
    assert.deepEqual(parseRange('bytes=9-5', 100), FULL)
    assert.deepEqual(parseRange('bytes=900-500', 100), FULL)
  })

  test('단위의 대소문자 · 둘레의 빈칸은 봐준다', () => {
    assert.deepEqual(parseRange('Bytes=1-2', 100), partial(1, 2))
    assert.deepEqual(parseRange('  bytes= 1-2 ', 100), partial(1, 2))
  })

  test('빈 파일 — 시작을 말하면 밖이고 끝에서 세면 전체(빈 것)다', () => {
    assert.deepEqual(parseRange('bytes=0-', 0), OUT)
    assert.deepEqual(parseRange('bytes=-5', 0), FULL)
  })
})

describe('ifRangeMatches — 같은 파일일 때만 이어 준다', () => {
  const tag = '"abc"'
  test('머리가 없으면 묻지 않은 것', () => {
    assert.equal(ifRangeMatches(null, tag), true)
    assert.equal(ifRangeMatches(null, null), true)
  })
  test('★ 강한 비교 — 같은 표지만 · 약한 표지 · 날짜 · 표지 없는 파일은 아니다', () => {
    assert.equal(ifRangeMatches('"abc"', tag), true)
    assert.equal(ifRangeMatches('"abd"', tag), false)
    assert.equal(ifRangeMatches('W/"abc"', tag), false)
    assert.equal(ifRangeMatches('Sun, 20 Dec 2026 00:00:00 GMT', tag), false)
    assert.equal(ifRangeMatches('"abc"', null), false)
  })
})
