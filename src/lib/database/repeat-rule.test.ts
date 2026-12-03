/**
 * 반복 템플릿의 규칙 — 받기 · 다음 회차 (65번 트랙 RP-1 · F-08-04 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ②
 *
 *   ① 받기 — 네 빈도 · 빈도마다의 간격 상한 · 달력에 있는 날 · 시작일 범위 · 24시간 시각 · 아는 시간대만(UTC 로 바꾸지 않는다)
 *   ② 다음 회차 — 시작일 전이면 시작일 · 회차와 같은 순간이면 그다음(뒤의 것만) · 간격 > 1 · 매주는 시작일의 요일
 *   ③ 월말 — 31일은 짧은 달의 마지막 날(2월 28 · 29일 · 4월 30일) · 다음 달은 다시 31일 · 2월 29일 매년은 평년에 28일
 *   ④ 서머타임 — 뉴욕 봄(없는 02:30 → 03:30) · 가을(두 번 있는 01:30 → 앞의 것) · 오전 9시는 오프셋이 바뀌어도 오전 9시 · 베를린 가을(UTC 의
 *      동쪽에서도 앞의 것) · 서울(서머타임 없음)
 *   ⑤ 마지막 회차 · 다음 셋 · 그 시간대의 날과 시각 · 오래전 시작일도 걸음이 몇 안 된다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  REPEAT_INTERVAL_MAX,
  latestOccurrence,
  localOf,
  minutesOfTime,
  nextOccurrence,
  parseRepeatRule,
  timeOfMinutes,
  upcomingOccurrences,
  type RepeatRule,
} from './repeat-rule.ts'

const rule = (over: Partial<RepeatRule> = {}): RepeatRule => ({
  frequency: 'daily',
  interval: 1,
  startDate: '2027-01-04',
  time: '09:00',
  timeZone: 'Asia/Seoul',
  ...over,
})
const at = (iso: string) => new Date(iso)
const iso = (d: Date | null) => d?.toISOString() ?? null
const next = (r: RepeatRule, after: string) => iso(nextOccurrence(r, at(after)))
const upcoming = (r: RepeatRule, after: string, n = 3) => upcomingOccurrences(r, at(after), n).map((d) => d.toISOString())

describe('① 받기', () => {
  test('네 빈도 · 정상 규칙은 그대로', () => {
    for (const frequency of ['daily', 'weekly', 'monthly', 'yearly'] as const) {
      assert.deepEqual(parseRepeatRule({ ...rule(), frequency }), { ...rule(), frequency })
    }
    assert.deepEqual(parseRepeatRule({ ...rule(), timeZone: 'UTC' })?.timeZone, 'UTC')
    // 모르는 칸은 버린다(그대로 싣지 않는다)
    assert.deepEqual(parseRepeatRule({ ...rule(), extra: 1 }), rule())
  })

  test('★ 간격 — 정수 · 1 이상 · 빈도마다의 상한(365일 · 52주 · 12달 · 10년)', () => {
    assert.deepEqual(REPEAT_INTERVAL_MAX, { daily: 365, weekly: 52, monthly: 12, yearly: 10 })
    for (const [frequency, max] of Object.entries(REPEAT_INTERVAL_MAX)) {
      assert.notEqual(parseRepeatRule({ ...rule(), frequency, interval: max }), null, `${frequency} ${max}`)
      assert.equal(parseRepeatRule({ ...rule(), frequency, interval: max + 1 }), null, `${frequency} ${max + 1}`)
    }
    for (const interval of [0, -1, 1.5, '2', null, undefined, Number.NaN]) {
      assert.equal(parseRepeatRule({ ...rule(), interval }), null, String(interval))
    }
  })

  test('★ 날 · 시각 · 시간대 — 달력에 없는 날 · 범위 밖 · 틀린 시각 · 모르는 시간대는 거부', () => {
    for (const startDate of ['2027-02-29', '2027-13-01', '2027-04-31', '2027-1-4', '1999-12-31', '3000-01-01', '']) {
      assert.equal(parseRepeatRule({ ...rule(), startDate }), null, startDate)
    }
    assert.notEqual(parseRepeatRule({ ...rule(), startDate: '2028-02-29' }), null, '윤년의 2월 29일은 있다')
    for (const time of ['24:00', '9:00', '09:60', '0900', '09:00:00']) {
      assert.equal(parseRepeatRule({ ...rule(), time }), null, time)
    }
    for (const timeZone of ['Mars/Olympus', 'Asia/Seoul; DROP', '', 'asia seoul']) {
      assert.equal(parseRepeatRule({ ...rule(), timeZone }), null, timeZone)
    }
    for (const raw of [null, 'daily', [], 3]) assert.equal(parseRepeatRule(raw), null)
    assert.equal(parseRepeatRule({ ...rule(), frequency: 'hourly' }), null)
  })

  test('시각 ↔ 분', () => {
    assert.equal(minutesOfTime('00:00'), 0)
    assert.equal(minutesOfTime('23:59'), 1439)
    assert.equal(timeOfMinutes(9 * 60 + 5), '09:05')
    assert.equal(timeOfMinutes(1439), '23:59')
  })
})

describe('② 다음 회차', () => {
  test('★ 시작일 전이면 첫 회차 · 회차와 같은 순간이면 그다음 — 뒤의 것만', () => {
    const r = rule() // 서울 매일 09:00 = 00:00Z
    assert.equal(next(r, '2026-12-03T05:00:00Z'), '2027-01-04T00:00:00.000Z')
    assert.equal(next(r, '2027-01-04T00:00:00.000Z'), '2027-01-05T00:00:00.000Z', '같은 순간은 지난 것이다')
    assert.equal(next(r, '2027-01-03T23:59:59.999Z'), '2027-01-04T00:00:00.000Z')
    assert.equal(next(r, '2027-01-10T03:00:00Z'), '2027-01-11T00:00:00.000Z')
  })

  test('★ 간격 > 1 — 사흘마다 · 2주마다(시작일의 요일) · 5달마다(해를 넘는다)', () => {
    assert.deepEqual(upcoming(rule({ interval: 3 }), '2027-01-04T01:00:00Z'), [
      '2027-01-07T00:00:00.000Z',
      '2027-01-10T00:00:00.000Z',
      '2027-01-13T00:00:00.000Z',
    ])
    // 2027-01-04 은 월요일 — 2주마다 월요일
    const biweekly = upcomingOccurrences(rule({ frequency: 'weekly', interval: 2 }), at('2027-01-05T00:00:00Z'), 3)
    assert.deepEqual(biweekly.map((d) => d.toISOString()), ['2027-01-18T00:00:00.000Z', '2027-02-01T00:00:00.000Z', '2027-02-15T00:00:00.000Z'])
    assert.ok(biweekly.every((d) => localOf(d, 'Asia/Seoul').date && new Date(`${localOf(d, 'Asia/Seoul').date}T00:00:00Z`).getUTCDay() === 1), '모두 월요일')
    assert.deepEqual(upcoming(rule({ frequency: 'monthly', interval: 5, startDate: '2027-10-15' }), '2027-10-15T00:00:00Z'), [
      '2028-03-15T00:00:00.000Z',
      '2028-08-15T00:00:00.000Z',
      '2029-01-15T00:00:00.000Z',
    ])
  })

  test('매년 · 간격 2 — 같은 달 같은 날', () => {
    assert.deepEqual(upcoming(rule({ frequency: 'yearly', interval: 2, startDate: '2027-06-10' }), '2027-01-01T00:00:00Z'), [
      '2027-06-10T00:00:00.000Z',
      '2029-06-10T00:00:00.000Z',
      '2031-06-10T00:00:00.000Z',
    ])
  })
})

describe('③ 월말 · 윤년', () => {
  test('★ 매월 31일 — 짧은 달은 마지막 날, 다음 달은 다시 31일 · 윤년의 2월은 29일', () => {
    const r = rule({ frequency: 'monthly', startDate: '2027-01-31', time: '00:00', timeZone: 'UTC' })
    assert.deepEqual(upcoming(r, '2027-01-01T00:00:00Z', 5), [
      '2027-01-31T00:00:00.000Z',
      '2027-02-28T00:00:00.000Z',
      '2027-03-31T00:00:00.000Z',
      '2027-04-30T00:00:00.000Z',
      '2027-05-31T00:00:00.000Z',
    ])
    const leap = rule({ frequency: 'monthly', startDate: '2028-01-31', time: '00:00', timeZone: 'UTC' })
    assert.equal(next(leap, '2028-02-01T00:00:00Z'), '2028-02-29T00:00:00.000Z')
    // 30일 시작 — 2월만 자른다
    const thirtieth = rule({ frequency: 'monthly', startDate: '2027-01-30', time: '00:00', timeZone: 'UTC' })
    assert.deepEqual(upcoming(thirtieth, '2027-02-01T00:00:00Z', 2), ['2027-02-28T00:00:00.000Z', '2027-03-30T00:00:00.000Z'])
  })

  test('★ 매년 2월 29일 — 평년은 2월 28일 · 윤년은 29일 · 4년마다면 늘 29일', () => {
    const r = rule({ frequency: 'yearly', startDate: '2028-02-29', time: '00:00', timeZone: 'UTC' })
    assert.deepEqual(upcoming(r, '2028-03-01T00:00:00Z', 4), [
      '2029-02-28T00:00:00.000Z',
      '2030-02-28T00:00:00.000Z',
      '2031-02-28T00:00:00.000Z',
      '2032-02-29T00:00:00.000Z',
    ])
    const quad = rule({ frequency: 'yearly', interval: 4, startDate: '2028-02-29', time: '00:00', timeZone: 'UTC' })
    assert.deepEqual(upcoming(quad, '2028-03-01T00:00:00Z', 2), ['2032-02-29T00:00:00.000Z', '2036-02-29T00:00:00.000Z'])
    // 2100 년은 평년(400 의 배수가 아니다)
    const far = rule({ frequency: 'yearly', interval: 4, startDate: '2096-02-29', time: '00:00', timeZone: 'UTC' })
    assert.equal(next(far, '2096-03-01T00:00:00Z'), '2100-02-28T00:00:00.000Z')
  })
})

describe('④ 서머타임 — 그 시간대의 벽시계', () => {
  const ny = (over: Partial<RepeatRule> = {}) => rule({ timeZone: 'America/New_York', startDate: '2027-03-12', ...over })

  test('★ 뉴욕 봄 — 없는 02:30 은 틈의 길이만큼 뒤(03:30 EDT) · 앞뒤 날은 그대로 02:30', () => {
    // 2027-03-14 (일) 02:00 EST → 03:00 EDT
    assert.deepEqual(upcoming(ny({ time: '02:30' }), '2027-03-12T12:00:00Z'), [
      '2027-03-13T07:30:00.000Z', // 02:30 EST
      '2027-03-14T07:30:00.000Z', // 02:30 이 없다 → 03:30 EDT
      '2027-03-15T06:30:00.000Z', // 02:30 EDT
    ])
    assert.deepEqual(localOf(at('2027-03-14T07:30:00Z'), 'America/New_York'), { date: '2027-03-14', time: '03:30' }, '화면에는 밀린 시각')
  })

  test('★ 뉴욕 가을 — 두 번 있는 01:30 은 앞의 것(EDT) · 그 순간 뒤의 다음 회차는 다음 날(둘째 01:30 이 아니다)', () => {
    // 2027-11-07 (일) 02:00 EDT → 01:00 EST
    const r = ny({ time: '01:30', startDate: '2027-11-05' })
    assert.deepEqual(upcoming(r, '2027-11-05T12:00:00Z'), [
      '2027-11-06T05:30:00.000Z', // 01:30 EDT
      '2027-11-07T05:30:00.000Z', // 두 번 있다 — 앞의 것(EDT)
      '2027-11-08T06:30:00.000Z', // 01:30 EST
    ])
    assert.equal(next(r, '2027-11-07T05:30:00Z'), '2027-11-08T06:30:00.000Z', '둘째 01:30(06:30Z)에 다시 만들지 않는다')
  })

  test('★ 오전 9시는 오프셋이 바뀌어도 오전 9시 — UTC 로 고정하지 않는다', () => {
    const weekly = ny({ frequency: 'weekly', startDate: '2027-03-08' }) // 월요일
    assert.deepEqual(upcoming(weekly, '2027-03-07T00:00:00Z'), [
      '2027-03-08T14:00:00.000Z', // EST
      '2027-03-15T13:00:00.000Z', // EDT
      '2027-03-22T13:00:00.000Z',
    ])
  })

  test('★ 베를린 가을 — UTC 의 동쪽에서도 두 번 있는 시각은 앞의 것 · 봄의 없는 시각은 뒤로', () => {
    const berlin = rule({ timeZone: 'Europe/Berlin', time: '02:30', startDate: '2027-10-30' })
    // 2027-10-31 (일) 03:00 CEST → 02:00 CET — 02:30 은 00:30Z(CEST) 와 01:30Z(CET)
    assert.equal(next(berlin, '2027-10-30T12:00:00Z'), '2027-10-31T00:30:00.000Z')
    // 2027-03-28 (일) 02:00 CET → 03:00 CEST — 02:30 이 없다 → 03:30 CEST = 01:30Z
    const spring = rule({ timeZone: 'Europe/Berlin', time: '02:30', startDate: '2027-03-27' })
    assert.equal(next(spring, '2027-03-27T12:00:00Z'), '2027-03-28T01:30:00.000Z')
  })

  test('서울 — 서머타임이 없다 · 늘 같은 UTC', () => {
    const r = rule({ startDate: '2027-03-10' })
    assert.deepEqual(upcoming(r, '2027-03-13T00:00:00Z'), ['2027-03-14T00:00:00.000Z', '2027-03-15T00:00:00.000Z', '2027-03-16T00:00:00.000Z'])
  })
})

describe('⑤ 마지막 회차 · 다음 셋 · 날과 시각', () => {
  test('★ 마지막 회차 — 첫 회차 전이면 없다 · 세 번 놓쳤으면 셋째(가장 늦은 것)', () => {
    const r = rule()
    assert.equal(iso(latestOccurrence(r, at('2027-01-03T00:00:00Z'))), null)
    assert.equal(iso(latestOccurrence(r, at('2027-01-04T00:00:00Z'))), '2027-01-04T00:00:00.000Z', '그 순간이면 그 회차')
    assert.equal(iso(latestOccurrence(r, at('2027-01-07T00:01:00Z'))), '2027-01-07T00:00:00.000Z')
    assert.equal(iso(latestOccurrence(rule({ frequency: 'weekly' }), at('2027-01-30T00:00:00Z'))), '2027-01-25T00:00:00.000Z')
  })

  test('그 시간대의 날과 시각', () => {
    assert.deepEqual(localOf(at('2027-01-04T00:00:00Z'), 'Asia/Seoul'), { date: '2027-01-04', time: '09:00' })
    assert.deepEqual(localOf(at('2027-01-04T00:00:00Z'), 'America/New_York'), { date: '2027-01-03', time: '19:00' })
  })

  test('오래전 시작일도 맞다 — 2000년부터 매일 · 매월 31일', () => {
    assert.equal(next(rule({ startDate: '2000-01-01' }), '2026-12-03T05:00:00Z'), '2026-12-04T00:00:00.000Z')
    assert.equal(
      next(rule({ frequency: 'monthly', startDate: '2000-01-31', time: '00:00', timeZone: 'UTC' }), '2027-02-01T00:00:00Z'),
      '2027-02-28T00:00:00.000Z',
    )
  })
})
