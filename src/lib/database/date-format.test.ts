/**
 * 날짜 표시 형식 — DF-1 (04 F-04-12 · 정본 [보강 DF-1])
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { formatDate, formatAutoMetaTime, wallClockOf } from './cell-format.ts'
import { DATE_FORMATS, TIME_FORMATS, dateLookOf, dateTitleOf, formatDateAs, withDateLooks, type DateFormat, type TimeFormat } from './date-format.ts'
import { inlinePreviewOf } from './inline-preview-rows.ts'
import type { ViewColumn } from './view-columns.ts'
import { publicCell } from '../../app/p/public-cells.ts'
import type { PublicColumn } from '../publish/public-database.ts'
import { todayIn } from './date-group.ts'

// 오늘은 2026-12-25 — 값의 날은 2026-09-13(7일 밖이라 상대 표기가 `short` 로 물러난다)
const TODAY = '2026-12-25'
const DAY: Readonly<Record<DateFormat, string>> = {
  full: '2026년 9월 13일',
  short: '2026. 9. 13.',
  year_month_day: '2026/09/13',
  month_day_year: '09/13/2026',
  day_month_year: '13/09/2026',
  relative: '2026. 9. 13.',
}
const AT_1521: Readonly<Record<TimeFormat, string>> = { '24_hour': ' 15:21', '12_hour': ' 오후 3:21', hidden: '' }
const AT_0905: Readonly<Record<TimeFormat, string>> = { '24_hour': ' 09:05', '12_hour': ' 오전 9:05', hidden: '' }

describe('날짜 형식 × 시간 형식 × 모양', () => {
  test('★ 여섯 × 셋 × (시각 없음 · 있음 · 범위)', () => {
    for (const date of DATE_FORMATS) {
      for (const time of TIME_FORMATS) {
        const how = { date, time, today: TODAY }
        const label = `${date}/${time}`
        assert.equal(formatDateAs({ start: '2026-09-13' }, how), DAY[date], label)
        assert.equal(formatDateAs({ start: '2026-09-13T15:21:00+09:00' }, how), `${DAY[date]}${AT_1521[time]}`, label)
        assert.equal(
          formatDateAs({ start: '2026-09-13T09:05', end: '2026-09-13T15:21' }, how),
          `${DAY[date]}${AT_0905[time]} → ${DAY[date]}${AT_1521[time]}`,
          label,
        )
      }
    }
  })

  test('★ 기본이면 formatDate 와 글자까지 같다', () => {
    assert.equal(formatDateAs({ start: '2026-09-03' }), '2026년 9월 3일')
    for (const value of [{ start: '2026-09-03' }, { start: '2026-09-03T00:07' }, { start: '2026-09-03', end: '2026-10-01T23:59' }, { start: '엉뚱' }]) {
      assert.equal(formatDateAs(value, { date: 'full', time: '24_hour', today: TODAY }), formatDate(value))
    }
    assert.equal(formatDate({ start: '2026-09-03T00:07' }), '2026년 9월 3일 00:07')
  })

  test('★ 정오와 자정의 12시간 표기', () => {
    const at = (time: string) => formatDateAs({ start: `2026-09-13T${time}` }, { date: 'short', time: '12_hour' })
    assert.equal(at('00:00'), '2026. 9. 13. 오전 12:00')
    assert.equal(at('00:30'), '2026. 9. 13. 오전 12:30')
    assert.equal(at('11:59'), '2026. 9. 13. 오전 11:59')
    assert.equal(at('12:00'), '2026. 9. 13. 오후 12:00')
    assert.equal(at('23:59'), '2026. 9. 13. 오후 11:59')
  })

  test('★ 읽을 수 없는 값은 적힌 그대로', () => {
    for (const date of DATE_FORMATS) assert.equal(formatDateAs({ start: '내일쯤' }, { date, today: TODAY }), '내일쯤')
  })
})

describe('상대 표기의 경계', () => {
  const rel = (day: string, today: string | null = TODAY) => formatDateAs({ start: day }, { date: 'relative', today })

  test('★ 오늘 · ±1 · ±2 · ±7 · ±8', () => {
    assert.equal(rel('2026-12-25'), '오늘')
    assert.equal(rel('2026-12-26'), '내일')
    assert.equal(rel('2026-12-24'), '어제')
    assert.equal(rel('2026-12-27'), '2일 뒤')
    assert.equal(rel('2026-12-23'), '2일 전')
    assert.equal(rel('2027-01-01'), '7일 뒤')
    assert.equal(rel('2026-12-18'), '7일 전')
    assert.equal(rel('2027-01-02'), '2027. 1. 2.')
    assert.equal(rel('2026-12-17'), '2026. 12. 17.')
  })

  test('★ 달과 해를 넘긴다', () => {
    assert.equal(rel('2027-01-02', '2026-12-31'), '2일 뒤')
    assert.equal(rel('2026-12-31', '2027-01-01'), '어제')
    assert.equal(rel('2026-03-01', '2026-02-28'), '내일')
    assert.equal(rel('2028-02-29', '2028-03-01'), '어제')
  })

  test('★ 시각은 뒤에 · 범위는 끝마다 · 오늘을 모르면 짧은 날짜', () => {
    assert.equal(formatDateAs({ start: '2026-12-26T15:21' }, { date: 'relative', time: '12_hour', today: TODAY }), '내일 오후 3:21')
    assert.equal(formatDateAs({ start: '2026-12-25', end: '2026-12-28' }, { date: 'relative', today: TODAY }), '오늘 → 3일 뒤')
    assert.equal(rel('2026-12-25', null), '2026. 12. 25.')
  })

  test('★ 오늘은 그 시간대의 날이다 — UTC 의 날과 갈리는 순간', () => {
    const now = new Date('2026-12-25T20:00:00Z')
    assert.equal(rel('2026-12-26', todayIn('Asia/Seoul', now)), '오늘')
    assert.equal(rel('2026-12-26', todayIn('America/Los_Angeles', now)), '내일')
  })
})

describe('title · 만든 시각 · 저장 모양', () => {
  test('★ 상대 · 짧은 형식만 전체 날짜가 title', () => {
    const value = { start: '2026-09-13T15:21' }
    assert.equal(dateTitleOf(value, { dateFormat: 'relative' }), '2026년 9월 13일 15:21')
    assert.equal(dateTitleOf(value, { dateFormat: 'short', timeFormat: 'hidden' }), '2026년 9월 13일 15:21')
    assert.equal(dateTitleOf(value, { dateFormat: 'short', timeFormat: '12_hour' }), '2026년 9월 13일 오후 3:21')
    assert.equal(dateTitleOf(value, { dateFormat: 'day_month_year' }), undefined)
    assert.equal(dateTitleOf(value, {}), undefined)
  })

  test('★ 만든 시각 — 기본은 전과 같고, 형식은 보는 사람의 시간대의 벽시계에', () => {
    const iso = '2026-09-13T06:21:00Z'
    assert.equal(formatAutoMetaTime(iso, 'Asia/Seoul'), '2026년 9월 13일 15:21')
    const seoul = { start: wallClockOf(iso, 'Asia/Seoul')! }
    assert.equal(formatDateAs(seoul, { date: 'month_day_year', time: '12_hour' }), '09/13/2026 오후 3:21')
    const la = { start: wallClockOf(iso, 'America/Los_Angeles')! }
    assert.equal(formatDateAs(la, { date: 'relative', today: '2026-09-13' }), '어제 23:21')
    assert.equal(wallClockOf('엉뚱', 'UTC'), null)
    assert.equal(wallClockOf(iso, 'Nowhere/Nothing'), '2026-09-13T06:21', '모르는 시간대는 UTC')
  })

  test('기본 · 모르는 이름은 열쇠가 없다', () => {
    assert.deepEqual(dateLookOf('full', '24_hour'), {})
    assert.deepEqual(dateLookOf(null, undefined), {})
    assert.deepEqual(dateLookOf('iso', 'pm'), {})
    assert.deepEqual(dateLookOf('relative', 'hidden'), { dateFormat: 'relative', timeFormat: 'hidden' })
  })

  test('화면의 열에 옮긴다 — 달라진 것이 없으면 같은 배열', () => {
    const current: { propertyId: string; dateFormat?: DateFormat; width: number }[] = [{ propertyId: 'a', dateFormat: 'short', width: 10 }]
    assert.equal(withDateLooks(current, [{ propertyId: 'a', dateFormat: 'short' }]), current)
    assert.deepEqual(withDateLooks(current, [{ propertyId: 'a' }]), [{ propertyId: 'a', dateFormat: undefined, timeFormat: undefined, width: 10 }])
  })
})

describe('본문 안의 표 · 공개 표', () => {
  test('★ 미리보기는 뷰의 형식 — 상대는 보는 사람의 시간대의 오늘', () => {
    const today = todayIn('Pacific/Kiritimati')
    const column = (extra: object) => ({ propertyId: 'd', name: '날', type: 'date', visible: true, options: [], ...extra }) as unknown as ViewColumn
    const row = { id: 'r', title: '', properties: { d: { type: 'date', date: { start: today } } } }
    const cells = (extra: object) => inlinePreviewOf([column(extra)], [row as never], false, 'Pacific/Kiritimati').rows[0]!.cells
    assert.deepEqual(cells({ dateFormat: 'relative' }), ['오늘'])
    assert.deepEqual(cells({}), [formatDate({ start: today })])
  })

  const publicColumn = (extra: object) => ({ id: 'd', name: '날', type: 'date', options: [], prefix: null, ...extra }) as PublicColumn
  const dateValue = (start: string, end?: string) => ({ type: 'date', date: { start, ...(end === undefined ? {} : { end }) } })

  test('★ 공개 표 — 형식이 없으면 전과 같은 `YYYY-MM-DD`', () => {
    assert.deepEqual(publicCell(publicColumn({}), dateValue('2026-09-13T15:21:00', '2026-09-14'), null), { kind: 'text', text: '2026-09-13 15:21 → 2026-09-14' })
  })

  test('★ 공개 표의 상대는 오늘 날짜여도 짧은 날짜다 — 방문자의 오늘을 모른다', () => {
    // 어느 시간대의 "오늘" 로 셈해도 말로 바뀌는 날
    const today = todayIn('UTC')
    const [y, m, d] = today.split('-').map(Number)
    assert.deepEqual(publicCell(publicColumn({ dateFormat: 'relative' }), dateValue(today), null), {
      kind: 'text',
      text: `${y}. ${m}. ${d}.`,
      title: `${y}년 ${m}월 ${d}일`,
    })
  })

  test('★ 공개 표 — 고른 형식 · 시간 형식만 고른 것 · 읽을 수 없는 끝', () => {
    assert.deepEqual(publicCell(publicColumn({ dateFormat: 'year_month_day', timeFormat: '12_hour' }), dateValue('2026-09-13T15:21', '엉뚱'), null), {
      kind: 'text',
      text: '2026/09/13 오후 3:21',
    })
    assert.deepEqual(publicCell(publicColumn({ timeFormat: 'hidden' }), dateValue('2026-09-13T15:21'), null), { kind: 'text', text: '2026년 9월 13일' })
    assert.deepEqual(publicCell(publicColumn({ dateFormat: 'short' }), dateValue('엉뚱'), null), { kind: 'empty' })
  })

  test('★ 공개 표의 만든 시각 — UTC 라고 밝힌다', () => {
    const cell = { type: 'created_time', created_time: '2026-09-13T15:21:00.000Z' }
    assert.deepEqual(publicCell(publicColumn({ type: 'created_time' }), cell, null), { kind: 'text', text: '2026-09-13 15:21 UTC' })
    assert.deepEqual(publicCell(publicColumn({ type: 'created_time', dateFormat: 'short', timeFormat: '12_hour' }), cell, null), {
      kind: 'text',
      text: '2026. 9. 13. 오후 3:21 UTC',
      title: '2026년 9월 13일 오후 3:21 UTC',
    })
  })
})
