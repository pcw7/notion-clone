import assert from 'node:assert/strict'
import { test } from 'node:test'

import { OUTLINE_MAX_LINES, outlineTabStop, outlineWindow } from './toc-outline.ts'

test('줄의 창 — 40개까지는 전부', () => {
  assert.equal(OUTLINE_MAX_LINES, 40)
  assert.deepEqual(outlineWindow(2, -1), { start: 0, end: 2 })
  assert.deepEqual(outlineWindow(40, 39), { start: 0, end: 40 })
})

test('줄의 창 — 앞 · 가운데 · 뒤', () => {
  // 앞 — 지금 위치가 없거나 앞쪽이면 처음부터
  assert.deepEqual(outlineWindow(100, -1), { start: 0, end: 40 })
  assert.deepEqual(outlineWindow(100, 5), { start: 0, end: 40 })
  // 가운데 — 지금 위치를 가운데 둔다
  assert.deepEqual(outlineWindow(100, 50), { start: 30, end: 70 })
  // 뒤 — 끝을 넘지 않는다
  assert.deepEqual(outlineWindow(100, 99), { start: 60, end: 100 })
  assert.deepEqual(outlineWindow(41, 40), { start: 1, end: 41 })
})

test('로빙 자리 — 옮긴 자리 > 지금 위치 > 첫 줄', () => {
  assert.equal(outlineTabStop(null, -1, 5), 0)
  assert.equal(outlineTabStop(null, 3, 5), 3)
  assert.equal(outlineTabStop(1, 3, 5), 1)
  // 줄이 줄었으면 마지막 줄
  assert.equal(outlineTabStop(7, -1, 3), 2)
  assert.equal(outlineTabStop(null, 0, 0), 0)
})
