/**
 * 본문 안의 표들 중 구독할 하나 — 고르는 규칙과 바꾸는 때 (IB-1c · F-04-24 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IB-1] ⑪ ~ ⑬
 *
 *   ① ★ 규칙 — 든 표가 이긴다 · 없으면 보이는 맨 위 · 화면 밖은 빠진다 · 치는 중이면 화면 밖이어도 남는다 · 하나도 없으면 없음
 *   ② ★ 든 표는 곧바로 · 굴려서 바뀐 답은 머문 뒤에 · 빠르게 굴리는 동안은 바꾸지 않는다
 *   ③ 켜진 표가 내려가면 곧바로 꺼지고 다음 표가 이어받는다
 *   ④ 치던 표는 화면 밖에서도 남고, 치기가 끝나면 넘어간다
 *   ⑤ ★ 신호는 같은 소스를 보는 다른 표에만 간다
 */

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'

import { chooseLive, createLiveChooser, LIVE_DWELL_MS, type LiveSeat } from './inline-live.ts'

const at = (key: string, visible = true, editing = false) => ({ key, visible, editing })

test('① ★ 고르는 규칙', () => {
  assert.equal(chooseLive([at('가'), at('나'), at('다')], '나'), '나', '마지막으로 든 표가 이긴다')
  assert.equal(chooseLive([at('가', false), at('나'), at('다')], null), '나', '든 표가 없으면 보이는 것 중 맨 위')
  assert.equal(chooseLive([at('가'), at('나', false)], '나'), '가', '든 표라도 화면 밖이면 빠진다')
  assert.equal(chooseLive([at('가'), at('나')], '없는 표'), '가', '내려간 표를 기억하고 있어도')
  assert.equal(chooseLive([at('가'), at('나', false, true)], '나'), '나', '치는 중이면 화면 밖이어도 남는다')
  assert.equal(chooseLive([at('가', false), at('나', false)], '나'), null, '보이는 것이 없으면 없음')
  assert.equal(chooseLive([], null), null)
})

const seat = (patch: Partial<LiveSeat> = {}): LiveSeat => ({ source: 'S', visible: true, editing: () => false, onSignal: () => undefined, ...patch })

/** 자리는 숫자(위에서 아래) — 바뀔 때마다 적는다. */
function chooser(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made = createLiveChooser<number>((a, b) => a - b)
  const turns: (number | null)[] = []
  made.subscribe(() => turns.push(made.live()))
  return { ...made, turns, pass: (ms: number) => t.mock.timers.tick(ms) }
}

test('② ★ 처음은 머문 뒤 맨 위 하나만 켠다 — 선 차례가 아니다', (t) => {
  const c = chooser(t)
  c.seat(3, seat())
  c.seat(1, seat())
  c.seat(2, seat())
  assert.equal(c.live(), null)
  c.pass(LIVE_DWELL_MS)
  assert.deepEqual(c.turns, [1])
})

test('② ★ 든 표는 곧바로 켠다 — 화면 밖의 것은 아니다', (t) => {
  const c = chooser(t)
  c.seat(1, seat())
  c.seat(2, seat())
  c.pass(LIVE_DWELL_MS)
  c.touch(2)
  assert.deepEqual(c.turns, [1, 2])
  c.touch(2)
  assert.deepEqual(c.turns, [1, 2], '이미 켜진 표를 또 눌러도 알리지 않는다')
  c.seat(1, seat({ visible: false }))
  c.touch(1)
  c.pass(LIVE_DWELL_MS)
  assert.equal(c.live(), 2)
})

test('② ★ 빠르게 굴리는 동안은 바꾸지 않고, 멈추면 한 번만 바꾼다', (t) => {
  const c = chooser(t)
  for (const key of [1, 2, 3, 4]) c.seat(key, seat({ visible: key === 1 }))
  c.pass(LIVE_DWELL_MS)
  for (const key of [2, 3, 4]) {
    c.seat(key - 1, seat({ visible: false }))
    c.seat(key, seat())
    c.pass(LIVE_DWELL_MS - 100)
  }
  assert.deepEqual(c.turns, [1])
  c.pass(100)
  assert.deepEqual(c.turns, [1, 4])
  // 잠깐 나갔다 돌아오면 그대로다
  c.seat(4, seat({ visible: false }))
  c.pass(LIVE_DWELL_MS - 1)
  c.seat(4, seat())
  c.pass(LIVE_DWELL_MS * 2)
  assert.deepEqual(c.turns, [1, 4])
})

test('② 같은 답을 거듭 물어도 시계를 다시 감지 않는다', (t) => {
  const c = chooser(t)
  c.seat(1, seat())
  c.pass(LIVE_DWELL_MS - 100)
  c.review()
  c.pass(100)
  assert.equal(c.live(), 1)
})

test('③ 켜진 표가 내려가면 곧바로 꺼지고 다음 표가 이어받는다', (t) => {
  const c = chooser(t)
  c.seat(1, seat())
  c.seat(2, seat())
  c.touch(2)
  c.leave(2)
  assert.deepEqual(c.turns, [2, null])
  c.pass(LIVE_DWELL_MS)
  assert.deepEqual(c.turns, [2, null, 1])
  c.leave(1)
  c.pass(LIVE_DWELL_MS)
  assert.equal(c.live(), null)
})

test('④ 치던 표는 화면 밖에서도 남고, 치기가 끝나면 넘어간다', (t) => {
  const c = chooser(t)
  let typing = true
  const editing = () => typing
  c.seat(1, seat({ editing }))
  c.seat(2, seat())
  c.touch(1)
  c.seat(1, seat({ visible: false, editing }))
  c.pass(LIVE_DWELL_MS * 2)
  assert.equal(c.live(), 1)
  typing = false
  c.review()
  c.pass(LIVE_DWELL_MS)
  assert.equal(c.live(), 2)
})

test('⑤ ★ 신호는 같은 소스를 보는 다른 표에만 간다', (t) => {
  const c = chooser(t)
  const heard: number[] = []
  const on = (key: number, source: string) => c.seat(key, seat({ source, onSignal: () => heard.push(key) }))
  on(1, 'S')
  on(2, 'S')
  on(3, 'T')
  on(4, 'S')
  c.signal(1)
  assert.deepEqual(heard, [2, 4])
  heard.length = 0
  c.leave(4)
  c.signal(2)
  c.signal(3)
  assert.deepEqual(heard, [1])
})
