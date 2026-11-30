/**
 * 페이지 분석 탭의 순수 부분 — 기간 · 날짜 글자 · 그래프의 모양 · 키 · 안내 · 익명 (61번 트랙 조회 분석 VA-2 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ ⑧ ⑩ [VA-2]
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ANALYTICS_DEFAULT_DAYS, analyticsOptionsOf, VIEW_GATE_LAYERS } from '../../../../lib/analytics/page-view.ts'
import {
  anonymousLine,
  barPath,
  CHART_HEIGHT,
  CHART_WIDTH,
  chartShape,
  DEFAULT_RANGE_DAYS,
  dayIndexAt,
  dayReadout,
  formatDay,
  myHistoryNotice,
  nextDayIndex,
  niceMax,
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

test('축의 위 끝 — 1 · 2 · 5 × 10ⁿ 으로 올린다 · 0 이면 1', () => {
  assert.deepEqual([0, 1, 2, 3, 6, 10, 12, 99, 101, 4500].map(niceMax), [1, 1, 2, 5, 10, 10, 20, 100, 200, 5000])
})

test('★ 그래프의 모양 — 막대는 총 · 선은 고유 · 0 인 날은 막대가 없다 · 가장 큰 날이 위 끝 아래 · 7일은 24px 막대', () => {
  const shape = chartShape(week([0, 1, 3, 0, 2, 5, 4], [0, 1, 2, 0, 2, 3, 4]))
  assert.equal(shape.max, 5)
  assert.equal(shape.bars.length, 7)
  assert.equal(shape.bars[0]?.path, null, '0 인 날은 그리지 않는다')
  assert.equal(shape.bars[3]?.path, null)
  assert.ok(shape.bars.every((b, i) => i === 0 || i === 3 || b.path !== null))
  // 막대의 굵기는 칸 - 2px 이되 24px 를 넘지 않는다 — 7일이면 칸이 41px 라 24
  const width = (d: string | null) => {
    const xs = [...(d ?? '').matchAll(/[MHQ]([\d.]+)/g)].map((m) => Number(m[1]))
    return Math.max(...xs) - Math.min(...xs)
  }
  assert.equal(Math.round(width(shape.bars[5]?.path ?? null)), 24)
  // 고유 선은 칸의 가운데를 지난다 · 고유가 클수록 위(작은 y)
  assert.ok(Math.abs((shape.bars[6]?.cx ?? 0) - (CHART_WIDTH - CHART_WIDTH / 14)) < 1e-9)
  assert.ok((shape.bars[6]?.uniqueY ?? 0) < (shape.bars[1]?.uniqueY ?? 0))
  assert.equal(shape.bars[0]?.uniqueY, CHART_HEIGHT, '0 은 바닥')
  assert.equal(shape.uniqueLine.split(' ').length, 7)

  // 1년 — 칸이 좁으면 칸의 3/4 · 조회 1 도 1.5px 는 선다
  const year = chartShape(Array.from({ length: 365 }, (_, i) => ({ day: `d${i}`, total: i === 0 ? 1 : i === 364 ? 1000 : 0, unique: 0 })))
  assert.equal(year.bars.length, 365)
  assert.ok(year.bars[0]?.path?.includes(` ${CHART_HEIGHT - 1.5}H`) === true, year.bars[0]?.path ?? '')
  assert.ok(year.slot < 1)
})

test('위만 둥근 막대 — 반지름 4 · 좁거나 낮으면 줄인다', () => {
  assert.equal(barPath(0, 10, 8, 10), 'M0 10V4Q0 0 4 0H4Q8 0 8 4V10Z')
  assert.equal(barPath(0, 10, 2, 10), 'M0 10V1Q0 0 1 0H1Q2 0 2 1V10Z', '굵기 2 면 반지름 1')
  assert.equal(barPath(0, 10, 8, 1), 'M0 10V10Q0 9 1 9H7Q8 9 8 10V10Z', '높이 1 이면 반지름 1')
})

test('★ 가리킨 자리 · 키 — 칸 안 어디든 그날 · 화살표 하루 · Page 일주일 · Home/End 처음 · 오늘 · 끝에서 멈춘다', () => {
  assert.equal(dayIndexAt(0, 7), 0)
  assert.equal(dayIndexAt(0.999, 7), 6)
  assert.equal(dayIndexAt(1.2, 7), 6, '오른쪽 밖은 마지막 날')
  assert.equal(dayIndexAt(-0.1, 7), 0)
  assert.equal(dayIndexAt(3 / 7 + 0.01, 7), 3)
  assert.equal(nextDayIndex('ArrowLeft', 3, 7), 2)
  assert.equal(nextDayIndex('ArrowRight', 3, 7), 4)
  assert.equal(nextDayIndex('ArrowRight', 6, 7), 6, '오늘에서 멈춘다')
  assert.equal(nextDayIndex('ArrowLeft', 0, 7), 0)
  assert.equal(nextDayIndex('PageDown', 20, 30), 13)
  assert.equal(nextDayIndex('PageUp', 25, 30), 29)
  assert.equal(nextDayIndex('Home', 5, 30), 0)
  assert.equal(nextDayIndex('End', 5, 30), 29)
  assert.equal(nextDayIndex('Enter', 5, 30), null, '다른 키는 그래프가 먹지 않는다')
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
