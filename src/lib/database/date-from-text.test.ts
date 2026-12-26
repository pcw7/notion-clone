/** 글 → 날짜 값 하나(DE-2 · F-03-06 · F-09-12 · 정본 [보강 DE-2]) — 순수 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { dateFromText, type DateTextContext } from './date-from-text.ts'
import { DATE_FORMATS, TIME_FORMATS, formatDateAs } from './date-format.ts'
import type { DateValue } from './property-types.ts'

/** 2026-10-15 는 목요일이다. */
const SEOUL: DateTextContext = { today: '2026-10-15', weekStart: 'monday', zone: 'Asia/Seoul', words: true }
const CSV: DateTextContext = { ...SEOUL, words: false }
const in_ = (zone: string): DateTextContext => ({ ...SEOUL, zone })

const reads = (cases: Readonly<Record<string, DateValue | null>>, context: DateTextContext = SEOUL) => {
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(dateFromText(text, context), want, text)
}

const AT = (start: string, end?: string, zone = 'Asia/Seoul'): DateValue => ({ start, ...(end === undefined ? {} : { end }), time_zone: zone })

describe('꼴', () => {
  test('해가 적힌 날 — 말을 꺼도 읽는다', () => {
    const day = { start: '2026-10-15' }
    for (const context of [SEOUL, CSV]) {
      reads(
        {
          '2026-10-15': day,
          '2026/10/15': day,
          '2026.10.15': day,
          '2026. 10. 15.': day,
          '2026년 10월 15일': day,
          'October 15, 2026': day,
          'october 15 2026': day,
          'Oct 15, 2026': day,
          'Oct. 15, 2026': day,
          '15 October 2026': day,
          '10/15/2026': day,
          '15/10/2026': day,
          '04/04/2026': { start: '2026-04-04' },
        },
        context,
      )
    }
  })

  test('시각 — 그 사람의 시간대의 시각이다', () => {
    const three = AT('2026-10-15T15:00:00+09:00')
    reads(
      {
        '2026. 10. 15. 오후 3:00': three,
        '2026. 10. 15. 15:00': three,
        'October 15, 2026 3:00 PM': three,
        'Oct 15, 2026 3:00pm': three,
        '2026년 10월 15일 오후 3시': three,
        '2026-10-15 15:00': three,
        '2026-10-15T15:00': three,
        '2026-10-15T15:00:30': AT('2026-10-15T15:00:30+09:00'),
      },
      CSV,
    )
  })

  test('적힌 오프셋은 그대로 — 시간대를 지어내지 않는다', () => {
    reads({
      '2026-10-15T15:00:00+05:00': { start: '2026-10-15T15:00:00+05:00' },
      '2026-10-15T15:00Z': { start: '2026-10-15T15:00Z' },
      '2026-10-15T15:00:00-04:00 → 2026-10-16T09:00:00-04:00': { start: '2026-10-15T15:00:00-04:00', end: '2026-10-16T09:00:00-04:00' },
      // 한쪽에만 있으면 없는 쪽에 오프셋만 붙인다
      '2026-10-15T15:00:00+09:00 → 2026-10-15T17:00': { start: '2026-10-15T15:00:00+09:00', end: '2026-10-15T17:00:00+09:00' },
    })
  })

  test('범위', () => {
    reads(
      {
        '2026-10-15 → 2026-10-20': { start: '2026-10-15', end: '2026-10-20' },
        '2026. 10. 15. ~ 2026. 10. 20.': { start: '2026-10-15', end: '2026-10-20' },
        'October 15, 2026 → October 20, 2026': { start: '2026-10-15', end: '2026-10-20' },
        'October 15, 2026 3:00 PM → 5:00 PM': AT('2026-10-15T15:00:00+09:00', '2026-10-15T17:00:00+09:00'),
        '2026. 10. 15. 15:00 → 2026. 10. 16. 9:00': AT('2026-10-15T15:00:00+09:00', '2026-10-16T09:00:00+09:00'),
        '2026-10-15 15:00 → 2026-10-15 17:00': AT('2026-10-15T15:00:00+09:00', '2026-10-15T17:00:00+09:00'),
        // 시각 없는 같은 날의 끝은 버린다(말의 길 — ISO 는 적힌 그대로)
        '2026. 10. 15. → 2026. 10. 15.': { start: '2026-10-15' },
      },
      CSV,
    )
  })

  test('읽지 않는 것 — 거꾸로 · 없는 날 · 없는 시각 · 애매한 것', () => {
    for (const context of [SEOUL, CSV]) {
      reads(
        {
          '2026-10-20 → 2026-10-15': null,
          '2026. 10. 20. ~ 2026. 10. 15.': null,
          '2026. 10. 15. 17:00 → 15:00': null,
          '2026-10-15T17:00 → 2026-10-15T15:00': null,
          '2026-02-30': null,
          '2026. 2. 30.': null,
          'February 30, 2026': null,
          '30/02/2026': null,
          '2026-10-15 25:00': null,
          '2026. 10. 15. 25:00': null,
          '2026-10-15T25:00': null,
          '03/04/2026': null,
          '0000-01-01': null,
          'Octember 15, 2026': null,
          '2026.1': null,
          '2026': null,
          '010-1234-5678': null,
          '': null,
        },
        context,
      )
    }
  })
})

describe('words', () => {
  test('켜면 말 · 요일 · 상대 · 해 없는 날 · 시각만', () => {
    reads({
      오늘: { start: '2026-10-15' },
      '내일 오후 3시': AT('2026-10-16T15:00:00+09:00'),
      '다음 주 금요일': { start: '2026-10-23' },
      '10/15': { start: '2026-10-15' },
      '15일': { start: '2026-10-15' },
      '15:00': AT('2026-10-15T15:00:00+09:00'),
      '3일 뒤': { start: '2026-10-18' },
    })
  })

  test('끄면 해가 적힌 것만', () => {
    for (const text of ['오늘', '내일', '금요일', '3일 뒤', '10/15', '10월 15일', '15일', '15:00', 'tomorrow', '내일 오후 3시', '2026-10-15 ~ 내일']) {
      assert.equal(dateFromText(text, CSV), null, text)
    }
  })
})

describe('시간대', () => {
  test('뉴욕의 서머타임 경계 양쪽 · UTC', () => {
    const ny = 'America/New_York'
    // 2026-03-08 에 앞당기고 11-01 에 되돌린다
    reads(
      {
        '2026. 3. 7. 12:00': AT('2026-03-07T12:00:00-05:00', undefined, ny),
        '2026. 3. 9. 12:00': AT('2026-03-09T12:00:00-04:00', undefined, ny),
        '2026-10-31 12:00 → 2026-11-02 12:00': AT('2026-10-31T12:00:00-04:00', '2026-11-02T12:00:00-05:00', ny),
        // 없는 시각은 뒤로
        '2026. 3. 8. 02:30': AT('2026-03-08T03:30:00-04:00', undefined, ny),
      },
      in_(ny),
    )
    reads({ '2026. 10. 15. 오후 3:00': AT('2026-10-15T15:00:00+00:00', undefined, 'UTC') }, in_('UTC'))
  })
})

describe('표시 형식 왕복(DF-1)', () => {
  // 월 · 일이 뒤바뀔 수 없는 날(15일)과 상대 표기가 닿는 날 · 닿지 않는 날
  const values: readonly DateValue[] = [
    { start: '2026-10-15' },
    { start: '2026-10-16' },
    { start: '2026-10-20' },
    { start: '2027-01-25', end: '2027-02-28' },
    AT('2026-10-15T15:05:00+09:00'),
    AT('2026-10-15T00:30:00+09:00', '2026-10-16T12:00:00+09:00'),
  ]

  test('형식 여섯 × 시간 형식 셋 — 모두 되읽는다(시각을 숨기면 날만)', () => {
    for (const date of DATE_FORMATS) {
      for (const time of TIME_FORMATS) {
        for (const value of values) {
          const text = formatDateAs(value, { date, time, today: SEOUL.today })
          const day = (iso: string) => iso.slice(0, 10)
          const want = time === 'hidden' && value.time_zone !== undefined ? { start: day(value.start), ...(value.end && day(value.end) !== day(value.start) ? { end: day(value.end) } : {}) } : value
          assert.deepEqual(dateFromText(text, SEOUL), want, `${date} · ${time} · ${text}`)
        }
      }
    }
  })

  test('월 · 일 형식은 둘 다 12 이하이고 다르면 읽지 않는다(애매하다)', () => {
    for (const date of ['month_day_year', 'day_month_year'] as const) {
      assert.equal(dateFromText(formatDateAs({ start: '2026-03-04' }, { date }), SEOUL), null, date)
    }
  })
})
