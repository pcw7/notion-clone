import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { moveOption, optionDropAt, stepPlace, type OptionSpan } from './option-order.ts'

type Opt = { id: string; name: string; color: 'default'; group?: 'todo' | 'in_progress' | 'complete' }
const o = (id: string, group?: Opt['group']): Opt => ({ id, name: id, color: 'default', ...(group !== undefined ? { group } : {}) })

const plain = [o('A'), o('B'), o('C')]
// 상태 — 그룹 → 순서
const status = [o('t1', 'todo'), o('t2', 'todo'), o('p1', 'in_progress'), o('c1', 'complete'), o('c2', 'complete')]
const ids = (list: readonly { id: string }[]) => list.map((x) => x.id).join('')

describe('moveOption', () => {
  test('앞 · 뒤 · 맨 앞 · 맨 뒤로 옮긴다', () => {
    assert.equal(ids(moveOption(plain, 'A', { afterOptionId: 'B' })), 'BAC')
    assert.equal(ids(moveOption(plain, 'C', { beforeOptionId: 'B' })), 'ACB')
    assert.equal(ids(moveOption(plain, 'C', { beforeOptionId: 'A' })), 'CAB')
    assert.equal(ids(moveOption(plain, 'A', { afterOptionId: 'C' })), 'BCA')
  })
  test('제자리 · 자기 자신 기준 · 모르는 id 는 같은 배열이다', () => {
    assert.equal(moveOption(plain, 'B', { beforeOptionId: 'C' }), plain)
    assert.equal(moveOption(plain, 'B', { afterOptionId: 'A' }), plain)
    assert.equal(moveOption(plain, 'B', { beforeOptionId: 'B' }), plain)
    assert.equal(moveOption(plain, 'B', { beforeOptionId: 'X' }), plain)
    assert.equal(moveOption(plain, 'X', { beforeOptionId: 'A' }), plain)
  })
  test('status 는 같은 그룹 안에서만 — 다른 그룹 기준은 거부(같은 배열)', () => {
    assert.equal(ids(moveOption(status, 't2', { beforeOptionId: 't1' })), 't2t1p1c1c2')
    assert.equal(moveOption(status, 't1', { afterOptionId: 'p1' }), status)
    assert.equal(ids(moveOption(status, 'c1', { afterOptionId: 'c2' })), 't1t2p1c2c1')
  })
})

describe('stepPlace', () => {
  test('위 · 아래 한 칸 — 맨 위 · 맨 아래에선 없다', () => {
    assert.deepEqual(stepPlace(plain, 'B', 'up'), { beforeOptionId: 'A' })
    assert.deepEqual(stepPlace(plain, 'B', 'down'), { afterOptionId: 'C' })
    assert.equal(stepPlace(plain, 'A', 'up'), undefined)
    assert.equal(stepPlace(plain, 'C', 'down'), undefined)
    assert.equal(stepPlace(plain, 'X', 'down'), undefined)
  })
  test('status — 그룹의 끝에서 멈춘다(다음 그룹으로 넘어가지 않는다)', () => {
    assert.equal(stepPlace(status, 't2', 'down'), undefined)
    assert.equal(stepPlace(status, 'c1', 'up'), undefined)
    assert.equal(stepPlace(status, 'p1', 'up'), undefined)
    assert.deepEqual(stepPlace(status, 't1', 'down'), { afterOptionId: 't2' })
  })
})

describe('optionDropAt', () => {
  // A [0,20) · B [20,40) · C [40,60)
  const spans: OptionSpan[] = [
    { id: 'A', top: 0, bottom: 20 },
    { id: 'B', top: 20, bottom: 40 },
    { id: 'C', top: 40, bottom: 60 },
  ]
  test('줄의 윗절반은 앞 · 아랫절반은 뒤', () => {
    assert.deepEqual(optionDropAt(plain, spans, 'C', 5), { place: { beforeOptionId: 'A' }, markId: 'A', side: 'before' })
    // 윗절반이 아닌 곳은 다음 줄의 앞이다(B 의 아랫절반 = C 의 앞)
    assert.deepEqual(optionDropAt(plain, spans, 'A', 35), { place: { beforeOptionId: 'C' }, markId: 'C', side: 'before' })
  })
  test('맨 위보다 위는 맨 앞 · 맨 아래보다 아래는 맨 뒤', () => {
    assert.deepEqual(optionDropAt(plain, spans, 'C', -50)?.place, { beforeOptionId: 'A' })
    assert.deepEqual(optionDropAt(plain, spans, 'A', 500)?.place, { afterOptionId: 'C' })
  })
  test('제자리 · 자기 위는 null', () => {
    assert.equal(optionDropAt(plain, spans, 'B', 30), null)
    assert.equal(optionDropAt(plain, spans, 'B', 25), null)
    assert.equal(optionDropAt(plain, spans, 'B', 5 + 20 + 1), null)
    assert.equal(optionDropAt(plain, spans, 'B', 15), null) // A 의 아랫절반 = B 의 앞 = 제자리
  })
  test('status — 다른 그룹의 줄에 놓으면 그 그룹의 끝 · 처음으로 접힌다, 그룹이 하나뿐이면 null', () => {
    const s: OptionSpan[] = status.map((x, i) => ({ id: x.id, top: i * 20, bottom: i * 20 + 20 }))
    // t1 을 완료 그룹 쪽(아래)으로 끌어도 같은 그룹(todo) 안의 맨 뒤
    assert.deepEqual(optionDropAt(status, s, 't1', 90)?.place, { afterOptionId: 't2' })
    // 혼자인 그룹은 옮길 곳이 없다
    assert.equal(optionDropAt(status, s, 'p1', 50), null)
  })
})
