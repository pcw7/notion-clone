/** 날짜 고르개의 초안 · 오프셋 · 달력의 셈(DE-1 · F-03-06 · 정본 [보강 DE-1]) — 순수 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { readDateText } from './date-input.ts'
import {
  applyRead,
  calendarKey,
  openPicker,
  pickDay,
  pickerMeaning,
  pickerResult,
  pickerText,
  setEndOn,
  setTimeOn,
  zonedIso,
  type PickerState,
} from './date-picker.ts'
import type { DateValue } from './property-types.ts'

const SEOUL = 'Asia/Seoul'
const open = (value: DateValue | null = null) => openPicker(value, SEOUL)
const saved = (original: DateValue | null, change: (s: PickerState) => PickerState) => {
  const initial = open(original)
  return pickerResult(initial, change(initial), original)
}
const date = (original: DateValue | null, change: (s: PickerState) => PickerState) => {
  const r = saved(original, change)
  assert.equal(r.kind, 'value', JSON.stringify(r))
  return r.kind === 'value' ? r.date : null
}

describe('오프셋 — 그 날 그 시각의 것', () => {
  test('서울 · UTC · 30분 · 45분 단위', () => {
    assert.equal(zonedIso('2026-10-15', '15:00', SEOUL), '2026-10-15T15:00:00+09:00')
    assert.equal(zonedIso('2026-10-15', '15:00', 'UTC'), '2026-10-15T15:00:00+00:00')
    assert.equal(zonedIso('2026-10-15', '00:00', 'Asia/Kolkata'), '2026-10-15T00:00:00+05:30')
    assert.equal(zonedIso('2026-10-15', '00:00', 'Asia/Kathmandu'), '2026-10-15T00:00:00+05:45')
    assert.equal(zonedIso('2026-01-15', '12:00', 'America/St_Johns'), '2026-01-15T12:00:00-03:30')
  })

  test('뉴욕 — 봄의 없는 시각은 뒤로 민다', () => {
    assert.equal(zonedIso('2026-03-08', '01:59', 'America/New_York'), '2026-03-08T01:59:00-05:00')
    assert.equal(zonedIso('2026-03-08', '02:30', 'America/New_York'), '2026-03-08T03:30:00-04:00')
    assert.equal(zonedIso('2026-03-08', '03:00', 'America/New_York'), '2026-03-08T03:00:00-04:00')
  })

  test('뉴욕 — 가을의 두 번 있는 시각은 앞의 것', () => {
    assert.equal(zonedIso('2026-11-01', '00:30', 'America/New_York'), '2026-11-01T00:30:00-04:00')
    assert.equal(zonedIso('2026-11-01', '01:30', 'America/New_York'), '2026-11-01T01:30:00-04:00')
    assert.equal(zonedIso('2026-11-01', '02:00', 'America/New_York'), '2026-11-01T02:00:00-05:00')
  })

  test('지구 반대편 · 큰 오프셋', () => {
    assert.equal(zonedIso('2026-10-15', '23:30', 'Pacific/Kiritimati'), '2026-10-15T23:30:00+14:00')
    assert.equal(zonedIso('2026-10-15', '00:30', 'Pacific/Pago_Pago'), '2026-10-15T00:30:00-11:00')
  })
})

describe('범위를 달력으로', () => {
  test('끝을 켜면 같은 날이고 다음 클릭이 끝이다', () => {
    let s = setEndOn(open({ start: '2026-10-15' }), true)
    assert.deepEqual([s.end, s.pickingEnd], ['2026-10-15', true])
    s = pickDay(s, '2026-10-20')
    assert.deepEqual([s.start, s.end, s.pickingEnd], ['2026-10-15', '2026-10-20', false])
    // 둘 다 정해진 뒤의 클릭은 새 시작이고 끝은 다시 고른다
    s = pickDay(s, '2026-10-05')
    assert.deepEqual([s.start, s.end, s.pickingEnd], ['2026-10-05', '2026-10-05', true])
  })

  test('시작보다 앞을 끝으로 누르면 서로 바꾼다', () => {
    const s = pickDay(setEndOn(open({ start: '2026-10-15' }), true), '2026-10-10')
    assert.deepEqual([s.start, s.end], ['2026-10-10', '2026-10-15'])
  })

  test('빈 칸에서 켜면 첫 클릭이 시작, 둘째가 끝', () => {
    let s = pickDay(setEndOn(open(), true), '2026-10-15')
    s = pickDay(s, '2026-10-18')
    assert.deepEqual([s.start, s.end], ['2026-10-15', '2026-10-18'])
  })

  test('같은 날의 끝은 시각이 없으면 저장할 때 뺀다', () => {
    assert.deepEqual(
      date(null, (s) => pickDay(pickDay(setEndOn(s, true), '2026-10-15'), '2026-10-15')),
      { start: '2026-10-15' },
    )
  })

  test('끝을 껐다 켜면 아까 끝이 돌아온다 · 끈 채로 저장하면 빠진다', () => {
    const value = { start: '2026-10-15', end: '2026-10-20' }
    assert.deepEqual(setEndOn(setEndOn(open(value), false), true).end, '2026-10-20')
    assert.equal(saved(value, (s) => setEndOn(setEndOn(s, false), true)).kind, 'unchanged')
    assert.deepEqual(date(value, (s) => setEndOn(s, false)), { start: '2026-10-15' })
  })
})

describe('시각', () => {
  test('처음 켜면 다음 정시 · 끝은 한 시간 뒤 · 오프셋과 시간대를 적는다', () => {
    assert.deepEqual(date({ start: '2026-10-15' }, (s) => setTimeOn(s, true, '14:20')), {
      start: '2026-10-15T15:00:00+09:00',
      time_zone: SEOUL,
    })
    assert.deepEqual(date({ start: '2026-10-15', end: '2026-10-16' }, (s) => setTimeOn(s, true, '14:00')), {
      start: '2026-10-15T15:00:00+09:00',
      end: '2026-10-16T16:00:00+09:00',
      time_zone: SEOUL,
    })
    // 같은 날의 범위 — 끝을 켜면 시작 + 1시간
    assert.deepEqual(date({ start: '2026-10-15' }, (s) => setEndOn(setTimeOn(s, true, '14:00'), true)), {
      start: '2026-10-15T15:00:00+09:00',
      end: '2026-10-15T16:00:00+09:00',
      time_zone: SEOUL,
    })
  })

  test('밤 11시의 끝은 날을 넘어 앞서지 않는다', () => {
    const s = setEndOn(setTimeOn(open({ start: '2026-10-15' }), true, '22:10'), true)
    assert.deepEqual([s.startTime, s.endTime], ['23:00', '23:59'])
  })

  test('끄면 날짜만 · 시간대도 뺀다 · 다시 켜면 아까 시각', () => {
    const value = { start: '2026-10-15T15:30:00+09:00', time_zone: SEOUL }
    assert.deepEqual(date(value, (s) => setTimeOn(s, false, '09:00')), { start: '2026-10-15' })
    assert.equal(saved(value, (s) => setTimeOn(setTimeOn(s, false, '09:00'), true, '09:00')).kind, 'unchanged')
  })

  test('시간대를 바꾸면 적힌 시각은 그대로 · 오프셋만 다시', () => {
    assert.deepEqual(date({ start: '2026-10-15T15:00:00+09:00', time_zone: SEOUL }, (s) => ({ ...s, zone: 'America/New_York' })), {
      start: '2026-10-15T15:00:00-04:00',
      time_zone: 'America/New_York',
    })
  })

  test('서머타임 — 시작과 끝의 오프셋이 다르다', () => {
    const value = { start: '2026-03-07T12:00:00-05:00', end: '2026-03-09T12:00:00-04:00', time_zone: 'America/New_York' }
    assert.deepEqual(date(value, (s) => ({ ...s, startTime: '13:00' })), {
      start: '2026-03-07T13:00:00-05:00',
      end: '2026-03-09T12:00:00-04:00',
      time_zone: 'America/New_York',
    })
  })

  test('★ 초가 적힌 값 · 오프셋 없는 값 — 바꾸지 않으면 저장하지 않고, 손대지 않은 쪽의 초는 남는다', () => {
    const value = { start: '2026-10-15T15:00:42+09:00', end: '2026-10-16T09:00:07.5+09:00', time_zone: SEOUL }
    assert.equal(saved(value, (s) => s).kind, 'unchanged')
    assert.equal(saved({ start: '2026-10-15T15:00:00' }, (s) => s).kind, 'unchanged')
    assert.equal(saved({ start: '2026-10-15', end: '2026-10-15' }, (s) => s).kind, 'unchanged')
    assert.equal(date(value, (s) => ({ ...s, endTime: '10:00' }))?.start, '2026-10-15T15:00:42+09:00')
    assert.equal(date(value, (s) => ({ ...s, endTime: '10:00' }))?.end, '2026-10-16T10:00:00+09:00')
  })

  test('끝이 시작보다 앞 · 빈 시각은 까닭을 말한다', () => {
    const value = { start: '2026-10-15T15:00:00+09:00', end: '2026-10-15T16:00:00+09:00', time_zone: SEOUL }
    const back = saved(value, (s) => ({ ...s, endTime: '14:00' }))
    assert.equal(back.kind, 'error')
    assert.match(back.kind === 'error' ? back.message : '', /끝이 시작보다 앞설 수 없습니다/)
    assert.equal(saved(value, (s) => ({ ...s, startTime: '' })).kind, 'error')
  })

  test('비우기', () => {
    assert.equal(date({ start: '2026-10-15' }, (s) => ({ ...s, start: null })), null)
    assert.equal(saved(null, (s) => s).kind, 'unchanged')
  })
})

describe('글', () => {
  const typed = (value: DateValue | null, text: string) => {
    const read = readDateText(text, { today: '2026-10-15', weekStart: 'monday' })
    assert.ok(read !== null, text)
    return date(value, (s) => applyRead(s, read, '2026-10-15'))
  }

  test('값 전체를 갈아 끼운다', () => {
    const value = { start: '2026-10-01T09:00:00+09:00', end: '2026-10-02T09:00:00+09:00', time_zone: SEOUL }
    assert.deepEqual(typed(value, '2026-10-20'), { start: '2026-10-20' })
    assert.deepEqual(typed(value, '10/15 ~ 10/20'), { start: '2026-10-15', end: '2026-10-20' })
    assert.deepEqual(typed(null, '내일 오후 3시'), { start: '2026-10-16T15:00:00+09:00', time_zone: SEOUL })
    assert.deepEqual(typed(null, '10/15 15:00 ~ 17:00'), {
      start: '2026-10-15T15:00:00+09:00',
      end: '2026-10-15T17:00:00+09:00',
      time_zone: SEOUL,
    })
  })

  test('시각만 치면 지금 초안의 날(없으면 오늘)', () => {
    assert.equal(typed({ start: '2026-11-03' }, '오후 3시')?.start, '2026-11-03T15:00:00+09:00')
    assert.equal(typed(null, '15:00')?.start, '2026-10-15T15:00:00+09:00')
  })

  test('글 칸의 글과 읽은 뜻', () => {
    const s = open({ start: '2026-10-16T15:00:00+09:00', end: '2027-01-02T09:30:00+09:00', time_zone: SEOUL })
    assert.equal(pickerText(s), '2026-10-16 15:00 → 2027-01-02 09:30')
    assert.equal(pickerMeaning(s, '2026-10-15'), '10월 16일 (금) 오후 3:00 → 2027년 1월 2일 (토) 오전 9:30')
    assert.equal(pickerText(open()), '')
    assert.equal(pickerText(open({ start: '2026-10-15', end: '2026-10-20' })), '2026-10-15 → 2026-10-20')
  })
})

describe('달력의 키', () => {
  test('화살표 · 주의 처음과 끝 · 달 넘기기', () => {
    assert.equal(calendarKey('2026-10-01', 'ArrowLeft', 'sunday'), '2026-09-30')
    assert.equal(calendarKey('2026-12-31', 'ArrowRight', 'sunday'), '2027-01-01')
    assert.equal(calendarKey('2026-10-15', 'ArrowUp', 'sunday'), '2026-10-08')
    assert.equal(calendarKey('2026-10-15', 'ArrowDown', 'sunday'), '2026-10-22')
    assert.equal(calendarKey('2026-10-15', 'Home', 'sunday'), '2026-10-11')
    assert.equal(calendarKey('2026-10-15', 'End', 'sunday'), '2026-10-17')
    assert.equal(calendarKey('2026-10-15', 'Home', 'monday'), '2026-10-12')
    assert.equal(calendarKey('2026-10-15', 'End', 'monday'), '2026-10-18')
    assert.equal(calendarKey('2027-03-31', 'PageUp', 'sunday'), '2027-02-28')
    assert.equal(calendarKey('2027-12-31', 'PageDown', 'sunday'), '2028-01-31')
    assert.equal(calendarKey('2026-10-15', 'a', 'sunday'), null)
  })
})
