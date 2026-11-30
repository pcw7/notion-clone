/**
 * 날마다의 그래프 — 모양 · 날짜 글자 · 가리킨 날 · 키 (61번 트랙 조회 분석 VA-2 · VA-3 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑪ ⑤ [VA-2] · [VA-3] ④
 *
 * VA-2 의 페이지 분석 탭에서 옮겼다 — 워크스페이스 분석(VA-3)이 선 없는 그래프 · 넓은 틀로 함께 쓴다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { barPath, chartShape, dayIndexAt, formatDay, nextDayIndex, niceMax, PANEL_CHART, type ChartPoint } from './chart.ts'

const week = (bars: readonly number[], lines: readonly (number | null)[] = bars): ChartPoint[] =>
  bars.map((bar, i) => ({ day: `2026-11-${String(24 + i).padStart(2, '0')}`, bar, line: lines[i] ?? null }))

test('★ 날짜 글자 — 오늘 · 올해는 월일 · 다른 해는 연도까지', () => {
  assert.equal(formatDay('2026-11-30', '2026-11-30'), '오늘')
  assert.equal(formatDay('2026-11-03', '2026-11-30'), '11월 3일')
  assert.equal(formatDay('2025-12-31', '2026-01-02'), '2025년 12월 31일')
})

test('축의 위 끝 — 1 · 2 · 5 × 10ⁿ 으로 올린다 · 0 이면 1', () => {
  assert.deepEqual([0, 1, 2, 3, 6, 10, 12, 99, 101, 4500].map(niceMax), [1, 1, 2, 5, 10, 10, 20, 100, 200, 5000])
})

test('★ 그래프의 모양 — 0 인 날은 막대가 없다 · 가장 큰 날이 위 끝 아래 · 7일은 24px 막대 · 선은 칸의 가운데', () => {
  const { width, height } = PANEL_CHART
  const shape = chartShape(week([0, 1, 3, 0, 2, 5, 4], [0, 1, 2, 0, 2, 3, 4]))
  assert.equal(shape.max, 5)
  assert.equal(shape.bars.length, 7)
  assert.equal(shape.bars[0]?.path, null, '0 인 날은 그리지 않는다')
  assert.equal(shape.bars[3]?.path, null)
  assert.ok(shape.bars.every((b, i) => i === 0 || i === 3 || b.path !== null))
  // 막대의 굵기는 칸 - 2px 이되 24px 를 넘지 않는다 — 7일이면 칸이 41px 라 24
  const barWidth = (d: string | null) => {
    const xs = [...(d ?? '').matchAll(/[MHQ]([\d.]+)/g)].map((m) => Number(m[1]))
    return Math.max(...xs) - Math.min(...xs)
  }
  assert.equal(Math.round(barWidth(shape.bars[5]?.path ?? null)), 24)
  assert.ok(Math.abs((shape.bars[6]?.cx ?? 0) - (width - width / 14)) < 1e-9)
  assert.ok((shape.bars[6]?.lineY ?? 0) < (shape.bars[1]?.lineY ?? 0), '선의 수가 클수록 위(작은 y)')
  assert.equal(shape.bars[0]?.lineY, height, '0 은 바닥')
  assert.equal(shape.line.split(' ').length, 7)

  // 1년 — 칸이 좁으면 칸의 3/4 · 1 도 1.5px 는 선다
  const year = chartShape(Array.from({ length: 365 }, (_, i) => ({ day: `d${i}`, bar: i === 0 ? 1 : i === 364 ? 1000 : 0, line: 0 })))
  assert.equal(year.bars.length, 365)
  assert.ok(year.bars[0]?.path?.includes(` ${height - 1.5}H`) === true, year.bars[0]?.path ?? '')
  assert.ok(year.slot < 1)
})

test('★ [VA-3] 선 없는 그래프 · 넓은 틀 — 선 글이 비고 점도 없다 · 틀의 폭 · 높이로 그린다', () => {
  const frame = { width: 600, height: 120 }
  const shape = chartShape(week([2, 0, 3], [null, null, null]), frame)
  assert.equal(shape.line, '', '선이 없으면 빈 글')
  assert.ok(shape.bars.every((b) => b.lineY === null))
  assert.equal(shape.slot, 200)
  assert.equal(shape.max, 5)
  assert.ok(shape.bars[0]?.path?.startsWith('M88 120V') === true, shape.bars[0]?.path ?? '')
  // 365일을 넓은 틀에 — 칸이 1px 보다 넓다(VA-2 의 패널에서는 0.79px)
  const year = chartShape(Array.from({ length: 365 }, (_, i) => ({ day: `d${i}`, bar: 1, line: null })), frame)
  assert.ok(year.slot > 1.6 && year.slot < 1.7, String(year.slot))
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
