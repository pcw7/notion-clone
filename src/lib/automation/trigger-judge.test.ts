/**
 * DB automation 트리거 판정 — 순수 함수 (DA-1)
 *
 * 정본 §3.10 [보강 DA-1]. 반사실: `all` 이 `some` 으로 판정하면 둘 중 하나만 맞은 경우가 실패하고, 빈 트리거를 참으로 두면 마지막 경우가 실패한다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { conditionLeaves, isOrCondition, isTriggerMode, judgeTriggers } from './trigger-judge.ts'

describe('judgeTriggers', () => {
  test('any — 하나라도 맞으면 실행한다', () => {
    assert.equal(judgeTriggers('any', [false, true]), true)
    assert.equal(judgeTriggers('any', [false, false]), false)
  })
  test('★ all — 모두 맞아야 실행한다(둘 중 하나만 맞으면 아니다)', () => {
    assert.equal(judgeTriggers('all', [true, true, true]), true)
    assert.equal(judgeTriggers('all', [true, false]), false)
    assert.equal(judgeTriggers('all', [false, true]), false)
  })
  test('트리거가 하나면 any 와 all 이 같다', () => {
    for (const hit of [true, false]) assert.equal(judgeTriggers('any', [hit]), judgeTriggers('all', [hit]))
  })
  test('트리거가 없으면 어느 모드에서도 실행하지 않는다', () => {
    assert.equal(judgeTriggers('any', []), false)
    assert.equal(judgeTriggers('all', []), false)
  })
})

describe('모드 · 조건 모양', () => {
  test('isTriggerMode — any · all 만', () => {
    assert.equal(isTriggerMode('any'), true)
    assert.equal(isTriggerMode('all'), true)
    assert.equal(isTriggerMode('both'), false)
    assert.equal(isTriggerMode(undefined), false)
  })
  test('conditionLeaves — 잎 하나는 그 하나 · or 는 잎들', () => {
    const a = { property_id: 'p', operator: 'equals', value: 'a' }
    const b = { property_id: 'p', operator: 'equals', value: 'b' }
    assert.deepEqual(conditionLeaves(a), [a])
    assert.equal(isOrCondition(a), false)
    assert.deepEqual(conditionLeaves({ or: [a, b] }), [a, b])
    assert.equal(isOrCondition({ or: [a, b] }), true)
  })
})
