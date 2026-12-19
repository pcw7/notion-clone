/**
 * 가장자리 자동 스크롤의 순수 부분 — SD-3 · AS-1 (DOM 없음 · `scrollerOf` 는 e2e 가 본다)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { contentPoint, edgeScrollDelta } from './edge-scroll.ts'

describe('가로 가장자리 자동 스크롤 속도 (AS-1)', () => {
  const opt = { zone: 40, max: 20 }
  test('가로도 같은 값 — x 를 left · right 에', () => {
    assert.equal(edgeScrollDelta(300, 100, 500, opt), 0)
    assert.equal(edgeScrollDelta(120, 100, 500, opt), -10)
    assert.equal(edgeScrollDelta(480, 100, 500, opt), 10)
    assert.equal(edgeScrollDelta(-900, 100, 500, opt), -20)
    assert.equal(edgeScrollDelta(9000, 100, 500, opt), 20)
  })
  test('상자가 영역의 두 배보다 좁으면 영역을 반으로', () => {
    assert.equal(edgeScrollDelta(50, 0, 100, { zone: 80, max: 20 }), 0)
    assert.ok(edgeScrollDelta(10, 0, 100, { zone: 80, max: 20 }) < 0)
  })
})

describe('굴린 만큼 포인터를 시작 좌표계로 (AS-1)', () => {
  test('굴리지 않았으면 그대로', () => {
    assert.deepEqual(contentPoint({ x: 10, y: 20 }, { left: 5, top: 7 }, { left: 5, top: 7 }), { x: 10, y: 20 })
  })
  test('오른쪽 · 아래로 굴렀으면 그만큼 더한다', () => {
    assert.deepEqual(contentPoint({ x: 10, y: 20 }, { left: 0, top: 0 }, { left: 300, top: 40 }), { x: 310, y: 60 })
  })
  test('되돌려 굴렀으면 뺀다', () => {
    assert.deepEqual(contentPoint({ x: 310, y: 60 }, { left: 300, top: 40 }, { left: 0, top: 0 }), { x: 10, y: 20 })
  })
})
