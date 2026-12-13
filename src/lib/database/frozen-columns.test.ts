import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FROZEN_MAX_SHARE, frozenEdge, frozenOffsets } from './frozen-columns.ts'

const cols = (spec: string) =>
  spec.split(' ').map((s) => ({ propertyId: s.replace('~', ''), visible: !s.startsWith('~') }))

test('frozenEdge — 경계가 보이는 컬럼이면 그 컬럼 자신', () => {
  assert.equal(frozenEdge(cols('a b c d'), 'b'), 'b')
  assert.equal(frozenEdge(cols('a b c d'), 'a'), 'a')
})

test('frozenEdge — 포인터가 없으면 고정 없음', () => {
  assert.equal(frozenEdge(cols('a b'), null), null)
})

test('frozenEdge — 경계가 숨겨져 있으면 그 자리 앞의 보이는 컬럼까지', () => {
  assert.equal(frozenEdge(cols('a b ~c d'), 'c'), 'b')
  assert.equal(frozenEdge(cols('a ~b ~c d'), 'c'), 'a')
})

test('frozenEdge — 앞이 모두 숨겨져 있으면 고정 없음', () => {
  assert.equal(frozenEdge(cols('~a ~b c'), 'b'), null)
})

test('frozenEdge — 지운 속성(뷰의 컬럼에 없다)이면 고정하지 않는다', () => {
  assert.equal(frozenEdge(cols('a b'), 'gone'), null)
})

test('frozenEdge — 컬럼을 옮기면 경계는 그 컬럼을 따른다', () => {
  assert.equal(frozenEdge(cols('a b c d'), 'b'), 'b')
  // b 를 맨 뒤로 옮긴 뒤 — 같은 포인터가 가리키는 자리는 이제 끝이다(앞 셋이 모두 고정)
  const moved = cols('a c d b')
  assert.equal(frozenEdge(moved, 'b'), 'b')
  assert.equal(moved.findIndex((c) => c.propertyId === frozenEdge(moved, 'b')) + 1, 4)
})

test('frozenOffsets — 앞 컬럼 폭의 합이 왼쪽 오프셋', () => {
  assert.deepEqual(frozenOffsets([200, 150, 120, 300], 3, 1280, true), [0, 200, 350])
  assert.deepEqual(frozenOffsets([200, 150, 120, 300], 1, 1280, true), [0])
})

test('frozenOffsets — 자동 폭(타입별 기본 폭)도 그 폭이 그대로 더해진다', () => {
  assert.deepEqual(frozenOffsets([320, 180, 180], 3, 2000, true), [0, 320, 500])
})

test('frozenOffsets — 0 이하 · 컬럼 없음이면 고정 없음', () => {
  assert.equal(frozenOffsets([200, 150], 0, 1280, true), null)
  assert.equal(frozenOffsets([200, 150], -3, 1280, true), null)
  assert.equal(frozenOffsets([], 2, 1280, true), null)
})

test('frozenOffsets — N 이 보이는 수보다 크면 보이는 수로 자른다(개수 상한은 없다)', () => {
  assert.deepEqual(frozenOffsets([200, 150], 5, 1280, true), [0, 200])
  assert.equal(frozenOffsets(Array.from({ length: 15 }, () => 20), 15, 10_000, true)?.length, 15)
})

test('frozenOffsets — 좁은 화면(md 미만)이면 고정하지 않는다', () => {
  assert.equal(frozenOffsets([200, 150], 2, 1280, false), null)
})

test('frozenOffsets — 고정한 폭의 합이 상자 폭의 60% 를 넘으면 고정하지 않는다(정확히 60% 는 그린다)', () => {
  assert.equal(FROZEN_MAX_SHARE, 0.6)
  assert.deepEqual(frozenOffsets([300, 300], 2, 1000, true), [0, 300])
  assert.equal(frozenOffsets([300, 301], 2, 1000, true), null)
  assert.deepEqual(frozenOffsets([400, 400], 1, 1000, true), [0])
  assert.equal(frozenOffsets([400, 400], 2, 1000, true), null)
})

test('frozenOffsets — 상자를 재지 못했으면(0 · NaN) 고정하지 않는다', () => {
  assert.equal(frozenOffsets([100], 1, 0, true), null)
  assert.equal(frozenOffsets([100], 1, NaN, true), null)
})
