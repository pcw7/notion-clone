import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createPerfReporter, type OutgoingPerfEvent } from './perf-reporter.ts'
import { createPerfSignals } from './perf-signals.ts'

function reporterInto(sent: OutgoingPerfEvent[]) {
  return () => createPerfReporter({ sampleRate: 1, random: () => 0, navigation: 'navigate', send: (events) => sent.push(...events) })
}

const PAGE = '/w/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222'

test('수집기보다 먼저 온 시작 · 준비 신호를 넘긴다 — 시각 · 주소는 신호 때의 것 · 첫 준비만', () => {
  const sent: OutgoingPerfEvent[] = []
  const signals = createPerfSignals()
  assert.equal(signals.current(), null)
  signals.started()
  signals.ready(1200, PAGE)
  signals.ready(9999, '/w/x')
  const reporter = signals.attach(reporterInto(sent))
  reporter.flush()
  assert.deepEqual(sent.map((e) => [e.metric, e.value, e.route, e.completed]), [['editor_ready', 1200, '/w/[id]/[id]', true]])
})

test('먼저 온 시작만 있으면 떠날 때 끝나지 않은 측정으로 남는다', () => {
  const sent: OutgoingPerfEvent[] = []
  const signals = createPerfSignals()
  signals.started()
  signals.attach(reporterInto(sent)).pageHidden(3000, PAGE)
  assert.deepEqual(sent.map((e) => [e.metric, e.value, e.completed]), [['editor_ready', 3000, false]])
})

test('수집기가 선 뒤의 신호는 곧바로 · 다시 세우지 않는다', () => {
  const sent: OutgoingPerfEvent[] = []
  const signals = createPerfSignals()
  const first = signals.attach(reporterInto(sent))
  assert.equal(signals.attach(() => assert.fail('두 번 세우지 않는다')), first)
  signals.started()
  signals.ready(700, PAGE)
  first.flush()
  assert.deepEqual(sent.map((e) => [e.metric, e.value]), [['editor_ready', 700]])
})
