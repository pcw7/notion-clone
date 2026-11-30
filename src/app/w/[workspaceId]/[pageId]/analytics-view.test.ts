/**
 * 페이지 분석 탭의 순수 부분 — 기간 · 날짜 글자 · 그래프의 모양 · 키 · 안내 · 익명 (61번 트랙 조회 분석 VA-2 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ ⑧ ⑩ [VA-2]
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chartShape, formatDay, PANEL_CHART } from '../../../../lib/analytics/chart.ts'
import { ANALYTICS_DEFAULT_DAYS, analyticsOptionsOf, VIEW_GATE_LAYERS } from '../../../../lib/analytics/page-view.ts'
import {
  anonymousLine,
  DEFAULT_RANGE_DAYS,
  dayReadout,
  myHistoryNotice,
  pageChartPoints,
  peopleViewed,
  personLabel,
  RANGE_CHOICES,
} from './analytics-view.ts'

const week = (totals: readonly number[], uniques = totals) =>
  totals.map((total, i) => ({ day: `2026-11-${String(24 + i).padStart(2, '0')}`, total, unique: uniques[i] ?? 0 }))

test('★ 기간 — 화면의 넷은 모두 서버가 받는다 · 처음 기간은 서버의 기본과 같다', () => {
  assert.deepEqual(RANGE_CHOICES.map((c) => c.days), [7, 30, 90, 365])
  for (const { days } of RANGE_CHOICES) assert.deepEqual(analyticsOptionsOf({ days: String(days), tz: 'Asia/Seoul' }), { days, timeZone: 'Asia/Seoul' })
  assert.equal(DEFAULT_RANGE_DAYS, ANALYTICS_DEFAULT_DAYS, 'API 로 부르는 쪽과 화면이 같은 기본 기간을 본다')
  assert.ok(RANGE_CHOICES.some((c) => c.days === DEFAULT_RANGE_DAYS))
})

test('★ 날짜 글자 — 오늘 · 올해는 월일 · 다른 해는 연도까지 · 한 줄은 "날짜 · 조회 N · 고유 M"', () => {
  assert.equal(formatDay('2026-11-30', '2026-11-30'), '오늘')
  assert.equal(formatDay('2026-11-03', '2026-11-30'), '11월 3일')
  assert.equal(formatDay('2025-12-31', '2026-01-02'), '2025년 12월 31일')
  assert.equal(dayReadout({ day: '2026-11-30', total: 3, unique: 2 }, '2026-11-30'), '오늘 · 조회 3 · 고유 2')
  assert.equal(dayReadout({ day: '2026-11-29', total: 0, unique: 0 }, '2026-11-30'), '11월 29일 · 조회 0 · 고유 0')
})

test('★ 그래프의 계열 — 막대는 총 · 선은 고유(모양 · 키는 `analytics/chart.test.ts` 가 지킨다)', () => {
  const shape = chartShape(pageChartPoints(week([0, 1, 3, 0, 2, 5, 4], [0, 1, 2, 0, 2, 3, 4])))
  assert.equal(shape.max, 5)
  assert.equal(shape.bars[0]?.path, null, '0 인 날은 그리지 않는다')
  // 고유 선은 칸의 가운데를 지난다 · 고유가 클수록 위(작은 y)
  assert.ok((shape.bars[6]?.lineY ?? 0) < (shape.bars[1]?.lineY ?? 0))
  assert.equal(shape.bars[0]?.lineY, PANEL_CHART.height, '0 은 바닥')
  assert.equal(shape.line.split(' ').length, 7)
})

test('★ 내 조회가 남지 않는 까닭 — 어느 층인지 말한다 · 남으면 없다 · 분석 탭은 워크스페이스 층을 따로 말한다', () => {
  assert.equal(myHistoryNotice(null), null)
  const said = VIEW_GATE_LAYERS.map((layer) => myHistoryNotice(layer))
  assert.ok(said.every((s) => typeof s === 'string' && s.length > 0))
  assert.equal(new Set(said).size, VIEW_GATE_LAYERS.length, '층마다 다른 말')
  assert.match(myHistoryNotice('account') ?? '', /계정 설정/)
  assert.match(myHistoryNotice('page') ?? '', /이 페이지에서/)
  assert.match(myHistoryNotice('workspace') ?? '', /이 워크스페이스는 조회 분석을 끄고 있습니다/)
  assert.equal(myHistoryNotice('workspace', false), null)
})

test('★ 익명 방문자는 수로만 — 이름 없는 한 줄 · 0 이면 없다 · 본 사람의 수는 고유에서 익명을 뺀 것', () => {
  assert.equal(anonymousLine(0), null)
  assert.equal(anonymousLine(3), '익명 방문자 3명')
  assert.equal(peopleViewed({ unique: 5, anonymous: 2 }), 3)
  assert.equal(peopleViewed({ unique: 0, anonymous: 0 }), 0)
})

test('사람의 이름 — 없으면 시스템 · 빈 이름은 이름 없음 · 개인 토큰이면 (API 로)', () => {
  const ann = { userId: 'u1', name: '앤', avatarUrl: null }
  assert.equal(personLabel(null), '시스템')
  assert.equal(personLabel({ ...ann, name: '' }), '이름 없음')
  assert.equal(personLabel(ann), '앤')
  assert.equal(personLabel(ann, true), '앤 (API 로)')
})
