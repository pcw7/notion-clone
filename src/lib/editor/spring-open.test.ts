/**
 * 끌어다 머무르면 펼친다 — 머무름 판정 (TG-1 · F-01-13)
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { SPRING_MS, createSpringOpen } from './spring-open.ts'

function harness() {
  let now = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let next = 1
  const log: string[] = []
  const spring = createSpringOpen({
    expand: (id) => log.push(`open ${id}`),
    collapse: (id) => log.push(`close ${id}`),
    onOpened: () => log.push('measure'),
    setTimer: (fn, ms) => {
      timers.set(next, { at: now + ms, fn })
      return next++
    },
    clearTimer: (handle) => void timers.delete(handle as number),
  })
  const tick = (ms: number) => {
    now += ms
    for (const [id, t] of [...timers]) {
      if (t.at > now) continue
      timers.delete(id)
      t.fn()
    }
  }
  return { spring, log, tick }
}

describe('머무름', () => {
  test('600ms 머무르면 펼친다 — 같은 줄의 움직임은 셈을 잇는다', () => {
    const { spring, log, tick } = harness()
    spring.hover('a')
    tick(SPRING_MS - 100)
    spring.hover('a')
    assert.deepEqual(log, [])
    tick(100)
    assert.deepEqual(log, ['open a', 'measure'])
  })

  test('줄을 벗어나거나 바꾸면 셈을 버린다', () => {
    const { spring, log, tick } = harness()
    spring.hover('a')
    tick(400)
    spring.hover(null)
    tick(400)
    spring.hover('a')
    tick(400)
    spring.hover('b')
    tick(400)
    assert.deepEqual(log, [])
    tick(200)
    assert.deepEqual(log, ['open b', 'measure'])
  })

  test('취소하면 펼친 것을 안쪽부터 다시 접는다 · 대기 중인 것은 펼치지 않는다', () => {
    const { spring, log, tick } = harness()
    spring.hover('a')
    tick(SPRING_MS)
    spring.hover('b')
    tick(SPRING_MS)
    spring.hover('c')
    spring.cancel()
    tick(SPRING_MS)
    assert.deepEqual(log, ['open a', 'measure', 'open b', 'measure', 'close b', 'close a'])
    log.length = 0
    spring.cancel()
    assert.deepEqual(log, [])
  })

  test('놓으면 놓은 자리의 조상만 남긴다', () => {
    const { spring, log, tick } = harness()
    spring.hover('a')
    tick(SPRING_MS)
    spring.hover('b')
    tick(SPRING_MS)
    log.length = 0
    spring.drop(new Set(['a']))
    assert.deepEqual(log, ['close b'])
    spring.cancel()
    assert.deepEqual(log, ['close b'])
  })
})
