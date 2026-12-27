import assert from 'node:assert/strict'
import { test } from 'node:test'

import { enterAction, heldAction, isStaleList } from './picker-enter.ts'

test('지금 검색어의 답이면 고른다', () => {
  assert.equal(enterAction('kim', { for: 'kim' }, false), 'pick')
  assert.equal(enterAction('', { for: '' }, false), 'pick')
})

test('옛 답이거나 답이 아직 없으면 기억한다', () => {
  assert.equal(enterAction('kim', { for: 'ki' }, false), 'hold')
  assert.equal(enterAction('kim', { for: '' }, false), 'hold')
  assert.equal(enterAction('kim', null, false), 'hold')
  assert.equal(enterAction('kim', { for: null }, false), 'hold')
})

test('묻기에 실패했으면 아무것도 하지 않는다', () => {
  assert.equal(enterAction('kim', { for: 'kim', failed: true }, false), 'ignore')
})

test('↑↓ 로 고른 줄은 기다리지 않는다', () => {
  assert.equal(enterAction('kim', { for: 'ki' }, true), 'pick')
})

test('빈 검색어는 기다리지 않는다', () => {
  assert.equal(enterAction('', null, false), 'ignore')
  assert.equal(enterAction('', { for: 'kim' }, false), 'ignore')
})

test('기억한 Enter — 답이 오면 고르고, 글자가 바뀌거나 닫히거나 실패하면 버린다', () => {
  assert.equal(heldAction('kim', 'kim', { for: 'ki' }), 'wait')
  assert.equal(heldAction('kim', 'kim', null), 'wait')
  assert.equal(heldAction('kim', 'kim', { for: 'kim' }), 'run')
  assert.equal(heldAction('kim', 'kimm', { for: 'kim' }), 'drop')
  assert.equal(heldAction('kim', null, { for: 'kim' }), 'drop')
  assert.equal(heldAction('kim', 'kim', { for: 'kim', failed: true }), 'drop')
})

test('옛 목록인가', () => {
  assert.equal(isStaleList('kim', { for: 'ki' }), true)
  assert.equal(isStaleList('kim', null), true)
  assert.equal(isStaleList('kim', { for: 'kim', failed: true }), false)
})
