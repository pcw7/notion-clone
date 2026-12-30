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

test('친 말을 아직 그리지 못했으면 보이는 줄을 고르지 않고 기억한다(FX-37)', () => {
  assert.equal(enterAction('ki', { for: 'ki' }, false, 'kim'), 'hold')
  assert.equal(enterAction('', { for: '' }, false, 'kim'), 'hold')
  // 앞 목록에서 ↑↓ 로 고른 줄도 친 말의 것이 아니다
  assert.equal(enterAction('ki', { for: 'ki' }, true, 'kim'), 'hold')
  assert.equal(enterAction('k', { for: 'k' }, false, ''), 'ignore')
})

test('기억한 Enter 는 그린 말이 친 말을 따라올 때까지 기다린다(FX-37)', () => {
  assert.equal(heldAction('kim', 'ki', { for: 'ki' }, 'kim'), 'wait')
  assert.equal(heldAction('kim', 'kim', { for: 'ki' }, 'kim'), 'wait')
  assert.equal(heldAction('kim', 'kim', { for: 'kim' }, 'kim'), 'run')
  // 그 사이 더 쳤거나 닫혔다 — 그린 말이 아직 앞의 것이어도
  assert.equal(heldAction('kim', 'kim', { for: 'kim' }, 'kimm'), 'drop')
  assert.equal(heldAction('kim', 'ki', { for: 'ki' }, null), 'drop')
})

test('옛 목록인가', () => {
  assert.equal(isStaleList('kim', { for: 'ki' }), true)
  assert.equal(isStaleList('kim', null), true)
  assert.equal(isStaleList('kim', { for: 'kim', failed: true }), false)
})
