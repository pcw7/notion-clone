/**
 * 칸 채우기의 셈 — 채울 자리 · 무늬 되풀이 · `Mod+D` 의 자리 (FH-1 · 순수)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { fillRows, fillSourceRow, fillSpan, fillUnion } from './cell-fill.ts'
import { downFill, type CellRect } from './cell-range.ts'

const rect = (top: number, bottom: number): CellRect => ({ top, bottom, left: 1, right: 2 })

describe('채울 자리', () => {
  test('아래 · 위로만 늘고, 처음 범위 안이면 없다', () => {
    assert.deepEqual(fillSpan(rect(2, 3), 6, 10), { from: 4, to: 6 })
    assert.deepEqual(fillSpan(rect(2, 3), 0, 10), { from: 0, to: 1 })
    assert.equal(fillSpan(rect(2, 3), 2, 10), null)
    assert.equal(fillSpan(rect(2, 3), 3, 10), null)
  })

  test('표의 끝을 넘지 않는다', () => {
    assert.deepEqual(fillSpan(rect(0, 0), 99, 5), { from: 1, to: 4 })
    assert.deepEqual(fillSpan(rect(4, 4), -3, 5), { from: 0, to: 3 })
    assert.equal(fillSpan(rect(4, 4), 99, 5), null)
  })
})

describe('무늬 되풀이', () => {
  test('한 행은 그 값', () => {
    assert.deepEqual(fillRows(['가'], rect(0, 0), { from: 1, to: 3 }), ['가', '가', '가'])
  })

  test('세 행 무늬를 아래 7행에 — 첫 행부터', () => {
    assert.deepEqual(fillRows(['가', '나', '다'], rect(0, 2), { from: 3, to: 9 }), ['가', '나', '다', '가', '나', '다', '가'])
  })

  test('위 4행에 — 마지막 행부터 거꾸로 이어진다', () => {
    // 위에서부터 읽으면: 다 가 나 다 | 가 나 다(원본)
    assert.deepEqual(fillRows(['가', '나', '다'], rect(4, 6), { from: 0, to: 3 }), ['다', '가', '나', '다'])
    assert.equal(fillSourceRow(rect(4, 6), 3), 6)
  })

  test('채운 뒤의 범위는 원래 범위와 채운 자리', () => {
    assert.deepEqual(fillUnion(rect(2, 3), { from: 4, to: 6 }), rect(2, 6))
    assert.deepEqual(fillUnion(rect(2, 3), { from: 0, to: 1 }), rect(0, 3))
  })
})

describe('Mod+D 의 자리', () => {
  test('두 행 이상이면 첫 행이 원본 · 그 아래가 자리', () => {
    assert.deepEqual(downFill(rect(1, 4)), { source: rect(1, 1), span: { from: 2, to: 4 } })
  })

  test('한 행이면 채울 곳이 없다', () => {
    assert.equal(downFill(rect(2, 2)), null)
  })
})
