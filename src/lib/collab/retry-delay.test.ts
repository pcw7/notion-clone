import assert from 'node:assert/strict'
import { test } from 'node:test'

import { jitteredDelay } from './retry-delay.ts'

test('RJ-1 — 간격의 절반 ~ 전부 사이에서 고른다', () => {
  assert.equal(jitteredDelay(1000, () => 0), 500)
  assert.equal(jitteredDelay(1000, () => 0.5), 750)
  assert.equal(jitteredDelay(1000, () => 0.999999), 1000)
  assert.equal(jitteredDelay(30_000, () => 0), 15_000)
})

test('RJ-1 — 같은 간격의 연결들이 같은 순간에 몰리지 않는다(실제 난수)', () => {
  const picks = Array.from({ length: 200 }, () => jitteredDelay(4000))
  for (const p of picks) assert.ok(p >= 2000 && p <= 4000, `범위 밖: ${p}`)
  // 200개가 고르게 흩어진다 — 서로 다른 값이 많다(모두 같은 값이면 흩뜨림이 없다)
  assert.ok(new Set(picks).size > 100, `서로 다른 값이 너무 적다: ${new Set(picks).size}`)
})

test('RJ-1 — 이상한 입력에도 던지지 않고 범위를 지킨다', () => {
  assert.equal(jitteredDelay(0), 0)
  assert.equal(jitteredDelay(-5), 0)
  assert.equal(jitteredDelay(Number.NaN), 0)
  assert.equal(jitteredDelay(Number.POSITIVE_INFINITY), 0)
  assert.equal(jitteredDelay(1000, () => Number.NaN), 1000)
  assert.equal(jitteredDelay(1000, () => -1), 500)
  assert.equal(jitteredDelay(1000, () => 7), 1000)
})
