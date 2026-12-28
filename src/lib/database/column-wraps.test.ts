/** WR-1 — "모든 열 줄바꿈" 의 켜짐 · 섞임 판정과 알림. 순수 시험. */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { announceColumnWraps, onColumnWraps, withWraps, wrapAllState, wrapsOf } from './column-wraps.ts'

const column = (propertyId: string, wrap: boolean, visible = true) => ({ propertyId, wrap, visible })

describe('모든 열 줄바꿈의 켜짐(WR-1)', () => {
  test('보이는 열이 모두 켜지면 켜짐 · 모두 꺼지면 꺼짐 · 섞이면 mixed', () => {
    assert.equal(wrapAllState([column('a', true), column('b', true)]), true)
    assert.equal(wrapAllState([column('a', false), column('b', false)]), false)
    assert.equal(wrapAllState([column('a', true), column('b', false)]), 'mixed')
  })

  test('숨긴 열은 세지 않는다 · 보이는 열이 없으면 꺼짐', () => {
    assert.equal(wrapAllState([column('a', true), column('b', false, false)]), true)
    assert.equal(wrapAllState([column('a', false), column('b', true, false)]), false)
    assert.equal(wrapAllState([column('a', true, false)]), false)
    assert.equal(wrapAllState([]), false)
  })

  test('withWraps — 준 열만 바꾼다 · 달라진 것이 없으면 같은 배열', () => {
    const before = [column('a', false), column('b', true)]
    assert.equal(withWraps(before, { a: false, c: true }), before)
    const after = withWraps(before, { a: true })
    assert.deepEqual(wrapsOf(after), { a: true, b: true })
    assert.equal(after[1], before[1])
  })

  test('알림은 그 뷰를 듣는 쪽에만 · 그만 들으면 오지 않는다', () => {
    const heard: unknown[] = []
    const stop = onColumnWraps('v1', (wraps) => heard.push(wraps))
    announceColumnWraps('v2', { a: true })
    announceColumnWraps('v1', { a: true })
    stop()
    announceColumnWraps('v1', { a: false })
    assert.deepEqual(heard, [{ a: true }])
  })
})
