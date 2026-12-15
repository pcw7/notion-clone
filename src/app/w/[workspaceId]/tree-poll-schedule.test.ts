/**
 * 트리 묻기의 일정 (FX-15) — 정상은 5초 · 실패는 두 배씩 60초까지 · 숨었거나 얼면 묻지 않는다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { TREE_POLL_MAX_MS, TREE_POLL_MS, pollDelayMs, shouldPoll } from './tree-poll-schedule.ts'

test('정상이면 5초', () => {
  assert.equal(TREE_POLL_MS, 5000)
  assert.equal(pollDelayMs(0), 5000)
})

test('실패하면 두 배씩 물러서고 60초에서 멈춘다', () => {
  assert.deepEqual([1, 2, 3, 4].map(pollDelayMs), [10_000, 20_000, 40_000, 60_000])
  assert.equal(pollDelayMs(5), TREE_POLL_MAX_MS)
  assert.equal(pollDelayMs(10_000), TREE_POLL_MAX_MS)
})

test('이상한 입력은 정상으로', () => {
  assert.equal(pollDelayMs(-3), 5000)
  assert.equal(pollDelayMs(Number.NaN), 5000)
  assert.equal(pollDelayMs(Number.POSITIVE_INFINITY), 5000)
})

test('★ 숨은 탭 · 얼어 있는 탭 · 끝난 연결은 묻지 않는다', () => {
  assert.equal(shouldPoll({ visible: true, frozen: false, stopped: false }), true)
  assert.equal(shouldPoll({ visible: false, frozen: false, stopped: false }), false)
  assert.equal(shouldPoll({ visible: true, frozen: true, stopped: false }), false)
  assert.equal(shouldPoll({ visible: true, frozen: false, stopped: true }), false)
})
