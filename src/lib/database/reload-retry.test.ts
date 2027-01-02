import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createReloadRetry } from './reload-retry.ts'

function harness() {
  const timers = new Map<number, { run: () => void; ms: number }>()
  let next = 0
  let runs = 0
  const retry = createReloadRetry({
    schedule: (run, ms) => {
      timers.set(++next, { run, ms })
      return next
    },
    unschedule: (h) => void timers.delete(h as number),
    run: () => void (runs += 1),
  })
  /** 예약된 것을 돌린다 — 기다린 시간(ms). 없으면 null. */
  const fire = (): number | null => {
    const [id, t] = [...timers][0] ?? []
    if (id === undefined || t === undefined) return null
    timers.delete(id)
    t.run()
    return t.ms
  }
  return { retry, fire, pending: () => timers.size, runs: () => runs }
}

test('실패하면 1 · 3 · 10초 뒤 세 번까지 묻고 멈춘다 · 그 뒤의 실패는 다시 처음부터', () => {
  const h = harness()
  const waited: (number | null)[] = []
  for (let i = 0; i < 3; i += 1) {
    h.retry.failed(503)
    waited.push(h.fire())
  }
  h.retry.failed(503)
  assert.deepEqual([waited, h.pending(), h.runs()], [[1000, 3000, 10_000], 0, 3])
  h.retry.failed(undefined)
  assert.equal(h.fire(), 1000)
})

test('4xx 는 다시 묻지 않는다 · 걸린 예약도 거둔다', () => {
  const h = harness()
  for (const status of [403, 404, 429]) h.retry.failed(status)
  assert.equal(h.pending(), 0)
  h.retry.failed(undefined)
  h.retry.failed(404)
  assert.equal(h.pending(), 0)
})

test('예약은 하나뿐 · 성공과 떠남이 거둔다', () => {
  const h = harness()
  h.retry.failed(500)
  h.retry.failed(500)
  assert.equal(h.pending(), 1)
  h.retry.succeeded()
  assert.equal(h.pending(), 0)
  h.retry.failed(500)
  assert.equal(h.fire(), 1000, '성공 뒤에는 처음부터 센다')
  h.retry.failed(500)
  h.retry.cancel()
  assert.deepEqual([h.pending(), h.runs()], [0, 1])
})
