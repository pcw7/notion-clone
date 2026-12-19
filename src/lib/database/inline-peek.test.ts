/**
 * 본문 위에 뜬 행 피크의 표 · 이웃 (IB-4 · F-04-14 · F-02-20 · 순수)
 *
 *   ① ★ 보이는 차례의 이웃 — 끝에서 돌지 않는다 · 어느 표에도 없으면 없다(표가 아직 서지 않았다)
 *   ② ★ 같은 행이 여러 표에 — 마지막으로 든 표 · 그 표에 없으면 본문에서 먼저 나오는 표
 *   ③ ★ 여러 그룹에 든 행 — 한 번만 센다(맴돌지 않는다) · 바깥 페이지 자신은 건너뛴다
 *
 * 반사실: `new Set` 을 빼면 ③ 이, `last` 를 보지 않으면 ② 가 떨어진다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { findPeekSpot } from './inline-peek.ts'

const one = { key: 'one', rows: ['a', 'b', 'c'] }
const two = { key: 'two', rows: ['c', 'x', 'b'] }

test('① ★ 보이는 차례의 이웃', () => {
  assert.deepEqual(findPeekSpot([one], null, 'b', 'page'), { key: 'one', prev: 'a', next: 'c' })
  assert.deepEqual(findPeekSpot([one], null, 'a', 'page'), { key: 'one', prev: null, next: 'b' })
  assert.deepEqual(findPeekSpot([one], null, 'c', 'page'), { key: 'one', prev: 'b', next: null })
  assert.equal(findPeekSpot([one, two], 'one', 'z', 'page'), null)
  assert.equal(findPeekSpot([], null, 'a', 'page'), null)
})

test('② ★ 같은 행이 여러 표에 — 마지막으로 든 표', () => {
  assert.deepEqual(findPeekSpot([one, two], 'two', 'b', 'page'), { key: 'two', prev: 'x', next: null })
  assert.deepEqual(findPeekSpot([one, two], null, 'b', 'page'), { key: 'one', prev: 'a', next: 'c' })
  assert.deepEqual(findPeekSpot([one, two], 'one', 'x', 'page'), { key: 'two', prev: 'c', next: 'b' }, '든 표에 없으면 있는 표')
})

test('③ ★ 여러 그룹에 든 행 · 바깥 페이지 자신', () => {
  const grouped = { key: 'g', rows: ['a', 'b', 'c', 'b', 'd'] }
  assert.deepEqual(findPeekSpot([grouped], null, 'b', 'page'), { key: 'g', prev: 'a', next: 'c' })
  assert.deepEqual(findPeekSpot([grouped], null, 'c', 'page'), { key: 'g', prev: 'b', next: 'd' }, '맴돌지 않는다')
  assert.deepEqual(findPeekSpot([one], null, 'a', 'b'), { key: 'one', prev: null, next: 'c' }, '행 페이지 자신(b)은 건너뛴다')
})
