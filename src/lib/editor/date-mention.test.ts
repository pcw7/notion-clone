/**
 * 본문의 날짜 멘션 — 후보 해석 · 칩 라벨 · 로컬 날짜 · 고르개의 값 (RM-1 · 순수)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { dateMentionCandidates, reminderMentionCandidates } from './date-mention-candidates.ts'
import {
  addDays,
  chipReminderOf,
  chipReminderPast,
  dateChip,
  dateLabel,
  dateMentionLabel,
  dateMentionTitle,
  localDateString,
  readChipReminder,
  readDateMention,
  withNewStart,
} from './date-mention.ts'

const TODAY = '2026-12-09'
const starts = (query: string, today = TODAY): string[] => dateMentionCandidates(query, today).map((c) => c.start)

describe('후보 해석 (dateMentionCandidates)', () => {
  test('★ 말 — 오늘 · 내일 · 어제 · today · tomorrow · yesterday', () => {
    assert.deepEqual(dateMentionCandidates('오늘', TODAY), [{ label: '오늘', start: '2026-12-09' }])
    assert.deepEqual(dateMentionCandidates('내일', TODAY), [{ label: '내일', start: '2026-12-10' }])
    assert.deepEqual(dateMentionCandidates('어제', TODAY), [{ label: '어제', start: '2026-12-08' }])
    assert.deepEqual(starts('today'), ['2026-12-09'])
    assert.deepEqual(starts('tomorrow'), ['2026-12-10'])
    assert.deepEqual(starts('YESTERDAY'), ['2026-12-08'], '대소문자는 가리지 않는다')
  })

  test('★ 앞부분만 쳐도 맞는다 — `내` → 내일 · `t` → today 와 tomorrow', () => {
    assert.deepEqual(starts('내'), ['2026-12-10'])
    assert.deepEqual(starts('오'), ['2026-12-09'])
    assert.deepEqual(starts('어'), ['2026-12-08'])
    assert.deepEqual(starts('t'), ['2026-12-09', '2026-12-10'])
    assert.deepEqual(starts('tom'), ['2026-12-10'])
    assert.deepEqual(starts('y'), ['2026-12-08'])
  })

  test('★ 날짜 꼴 — 2026-12-25 · 12/25 · 12월 25일 · 25일(이번 달)', () => {
    assert.deepEqual(dateMentionCandidates('2026-12-25', TODAY), [{ label: '12월 25일', start: '2026-12-25' }])
    assert.deepEqual(starts('2027-1-3'), ['2027-01-03'], '월 · 일은 한 자리도 된다')
    assert.deepEqual(dateMentionCandidates('2027-01-03', TODAY), [{ label: '2027년 1월 3일', start: '2027-01-03' }])
    assert.deepEqual(starts('12/25'), ['2026-12-25'])
    assert.deepEqual(starts('12-25'), ['2026-12-25'])
    assert.deepEqual(starts('12.25'), ['2026-12-25'])
    assert.deepEqual(starts('12월 25일'), ['2026-12-25'], '공백은 무시한다')
    assert.deepEqual(starts('12월25일'), ['2026-12-25'])
    assert.deepEqual(starts('12월25'), ['2026-12-25'])
    assert.deepEqual(starts('25일'), ['2026-12-25'])
    assert.deepEqual(starts('5일'), ['2026-12-05'])
    assert.deepEqual(starts('25일', '2026-02-10'), ['2026-02-25'], '이번 달 = today 의 달')
  })

  test('★ 그 달에 없는 날은 거부한다 — 2월 30일 · 4월 31일 · 13월 · 0일', () => {
    assert.deepEqual(starts('2/30'), [])
    assert.deepEqual(starts('2월 30일'), [])
    assert.deepEqual(starts('2026-02-30'), [])
    assert.deepEqual(starts('4/31'), [])
    assert.deepEqual(starts('13/1'), [])
    assert.deepEqual(starts('12/0'), [])
    assert.deepEqual(starts('31일', '2026-11-10'), [], '11월에는 31일이 없다')
    assert.deepEqual(starts('2/29'), [], '2026 은 윤년이 아니다')
    assert.deepEqual(starts('2/29', '2028-01-01'), ['2028-02-29'])
  })

  test('빈 쿼리 · 해석되지 않는 글은 빈 배열', () => {
    assert.deepEqual(dateMentionCandidates('', TODAY), [])
    assert.deepEqual(dateMentionCandidates('   ', TODAY), [])
    assert.deepEqual(dateMentionCandidates('회의록', TODAY), [])
    assert.deepEqual(dateMentionCandidates('내일모레', TODAY), [])
    assert.deepEqual(dateMentionCandidates('12', TODAY), [], '숫자만으로는 날짜가 아니다(사람 · 페이지 이름과 겹친다)')
    assert.deepEqual(dateMentionCandidates('12/', TODAY), [])
    assert.deepEqual(dateMentionCandidates('a@b.com', TODAY), [])
  })

  test('후보는 3개를 넘지 않는다', () => {
    for (const q of ['t', 'to', 'y', '오', '내', '12/25']) assert.ok(dateMentionCandidates(q, TODAY).length <= 3)
  })

  test('연말 · 연초를 넘는 어제 · 내일', () => {
    assert.deepEqual(starts('내일', '2026-12-31'), ['2027-01-01'])
    assert.deepEqual(starts('어제', '2027-01-01'), ['2026-12-31'])
    assert.deepEqual(starts('내일', '2028-02-28'), ['2028-02-29'])
  })
})

describe('로컬 날짜 (localDateString)', () => {
  test('★ 자정 근처에도 로컬 기준 — 컴포넌트로 만든 시각은 어느 타임존에서도 같은 날', () => {
    // `new Date(y, m, d, h, min)` 은 로컬 시각이다 — 시험 머신의 타임존과 무관하게 적힌 날짜가 나와야 한다(`toISOString()` 이면 어긋난다)
    assert.equal(localDateString(new Date(2026, 11, 9, 0, 5)), '2026-12-09')
    assert.equal(localDateString(new Date(2026, 11, 9, 23, 59)), '2026-12-09')
    assert.equal(localDateString(new Date(2026, 0, 1, 0, 0)), '2026-01-01')
    assert.equal(localDateString(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31')
  })

  test('addDays — 달 · 해 경계', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.equal(addDays('2026-03-01', -1), '2026-02-28')
    assert.equal(addDays('2026-12-09', 0), '2026-12-09')
    assert.equal(addDays('엉터리', 1), '엉터리')
  })
})

describe('칩 라벨 (dateLabel · dateMentionLabel)', () => {
  test('★ 오늘 · 내일 · 어제는 그 말로, 올해는 `12월 25일`, 다른 해는 `2027년 1월 3일`', () => {
    assert.equal(dateLabel('2026-12-09', TODAY), '오늘')
    assert.equal(dateLabel('2026-12-10', TODAY), '내일')
    assert.equal(dateLabel('2026-12-08', TODAY), '어제')
    assert.equal(dateLabel('2026-12-25', TODAY), '12월 25일')
    assert.equal(dateLabel('2026-01-03', TODAY), '1월 3일')
    assert.equal(dateLabel('2027-01-03', TODAY), '2027년 1월 3일')
    assert.equal(dateLabel('2025-12-25', TODAY), '2025년 12월 25일')
  })

  test('★ today 가 null 이면 절대 날짜(공개 페이지) — 오늘 · 내일이 없다', () => {
    assert.equal(dateLabel('2026-12-09', null), '2026년 12월 9일')
    assert.equal(dateLabel('2026-12-10', null), '2026년 12월 10일')
  })

  test('범위 · 시각', () => {
    const range = readDateMention({ type: 'date', date: { start: '2026-12-09', end: '2026-12-12', time_zone: null } })!
    assert.equal(dateMentionLabel(range, TODAY), '오늘 → 12월 12일')
    assert.equal(dateMentionLabel(range, null), '2026년 12월 9일 → 2026년 12월 12일')
    const timed = readDateMention({ type: 'date', date: { start: '2026-12-10T09:30:00+09:00', end: null, time_zone: 'Asia/Seoul' } })!
    assert.equal(dateMentionLabel(timed, TODAY), '내일 09:30')
    assert.equal(dateMentionTitle(timed), '2026년 12월 10일 09:30 (Asia/Seoul)')
    assert.equal(dateMentionTitle(range), '2026년 12월 9일 → 2026년 12월 12일')
  })
})

describe('칩이 그릴 것 (dateChip) · 망가진 attr', () => {
  test('★ 맞는 attr — `@` + 라벨 · title 은 전체 날짜 · data-date 는 start', () => {
    const chip = dateChip({ type: 'date', date: { start: '2026-12-10', end: null, time_zone: null } }, '2026-12-10', TODAY)
    assert.deepEqual(chip, { text: '@내일', title: '2026년 12월 10일', start: '2026-12-10' })
  })

  test('★ 적대적 attr — 던지지 않고 plainText 나 "날짜" 로 그린다', () => {
    const hostile: unknown[] = [
      null,
      undefined,
      7,
      'date',
      [],
      {},
      { type: 'date' },
      { type: 'date', date: null },
      { type: 'date', date: [] },
      { type: 'date', date: { start: 5 } },
      { type: 'date', date: { start: '2026-02-30' } },
      { type: 'date', date: { start: '엉터리' } },
      { type: 'date', date: { start: 'x'.repeat(100000) } },
      { type: 'date', date: { toString: 1 } },
      { type: 'date', date: { start: { toString: 1 } } },
      { type: { toString: 1 }, date: { start: '2026-12-10' } },
    ]
    for (const attrs of hostile) {
      const withText = dateChip(attrs, '12월 25일', TODAY)
      assert.equal(withText.start, null)
      assert.equal(withText.text, '@12월 25일')
      assert.equal(dateChip(attrs, '', TODAY).text, '@날짜')
      assert.equal(dateChip(attrs, { toString: 1 }, TODAY).text, '@날짜', 'plainText 가 글이 아니어도')
      assert.ok(dateChip(attrs, 'x'.repeat(100000), TODAY).text.length <= 82, 'plainText 가 길어도 잘린다')
    }
  })

  test('end · time_zone 이 망가져도 start 는 그린다', () => {
    const date = readDateMention({ type: 'date', date: { start: '2026-12-10', end: '2026-02-30', time_zone: 7 } })
    assert.deepEqual(date, { start: '2026-12-10', end: null, timeZone: null })
  })
})

describe('칩의 리마인더 attr (RM-2)', () => {
  const SEOUL = { lead_minutes: 1440, time_zone: 'Asia/Seoul' }

  test('★ readChipReminder — 날짜만 0 · 1440 · 2880 · 10080 / 시각 0 · 5 · 10 · 15 · 30 · 60 · 120 · 1440 만', () => {
    for (const lead of [0, 1440, 2880, 10080]) assert.deepEqual(readChipReminder({ lead_minutes: lead, time_zone: 'Asia/Seoul' }, '2026-12-25'), { lead_minutes: lead, time_zone: 'Asia/Seoul' })
    for (const lead of [5, 30, 60, 120]) assert.equal(readChipReminder({ lead_minutes: lead, time_zone: 'Asia/Seoul' }, '2026-12-25'), null, '날짜만이면 분 단위가 없다')
    for (const lead of [0, 5, 10, 15, 30, 60, 120, 1440]) assert.notEqual(readChipReminder({ lead_minutes: lead, time_zone: 'Asia/Seoul' }, '2026-12-25T10:00'), null)
    assert.equal(readChipReminder({ lead_minutes: 2880, time_zone: 'Asia/Seoul' }, '2026-12-25T10:00'), null)
    assert.equal(readChipReminder(SEOUL, null), null, '날짜가 없으면 리마인더도 없다')
  })

  test('망가진 값은 null · 던지지 않는다 · 정규형은 두 키만', () => {
    for (const raw of [null, undefined, 1, 'x', [], { lead_minutes: '1440', time_zone: 'Asia/Seoul' }, { lead_minutes: 1440.5, time_zone: 'Asia/Seoul' }, { lead_minutes: 1440 }, { lead_minutes: 1440, time_zone: 7 }, { lead_minutes: 1440, time_zone: '../etc' }, { lead_minutes: 1440, time_zone: 'A'.repeat(65) }, { toString: 1 }]) {
      assert.equal(readChipReminder(raw, '2026-12-25'), null)
    }
    assert.deepEqual(readChipReminder({ ...SEOUL, id: 'x', extra: 1 }, '2026-12-25'), SEOUL, '여분의 키는 떨어진다(id 를 받지 않는다)')
  })

  test('날짜 멘션이 아니면 리마인더가 없다 (chipReminderOf)', () => {
    assert.deepEqual(chipReminderOf({ mention: { type: 'date', date: { start: '2026-12-25' } }, reminder: SEOUL }), SEOUL)
    assert.equal(chipReminderOf({ mention: { type: 'user', user: { id: 'u' } }, reminder: SEOUL }), null)
    assert.equal(chipReminderOf({ mention: { type: 'date', date: { start: 'nope' } }, reminder: SEOUL }), null)
    assert.equal(chipReminderOf({ mention: {}, reminder: SEOUL }), null)
  })

  test('지남 — 날짜만이면 그날 09:00(리마인더의 타임존) − 리드', () => {
    const date = { start: '2026-12-25', end: null, timeZone: null }
    const zero = { lead_minutes: 0, time_zone: 'Asia/Seoul' }
    // 서울 12-25 09:00 = 00:00Z
    assert.equal(chipReminderPast(date, zero, new Date('2026-12-24T23:59:00Z')), false)
    assert.equal(chipReminderPast(date, zero, new Date('2026-12-25T00:00:00Z')), true)
    // 하루 전이면 12-24 09:00 서울 = 12-24 00:00Z
    assert.equal(chipReminderPast(date, SEOUL, new Date('2026-12-23T23:59:00Z')), false)
    assert.equal(chipReminderPast(date, SEOUL, new Date('2026-12-24T00:00:00Z')), true)
    // 오프셋이 있는 시각은 그대로
    const timed = { start: '2026-12-25T10:00:00+09:00', end: null, timeZone: null }
    assert.equal(chipReminderPast(timed, { lead_minutes: 30, time_zone: 'Asia/Seoul' }, new Date('2026-12-25T00:29:00Z')), false)
    assert.equal(chipReminderPast(timed, { lead_minutes: 30, time_zone: 'Asia/Seoul' }, new Date('2026-12-25T00:30:00Z')), true)
  })
})

describe('@ 메뉴의 리마인더 후보 (reminderMentionCandidates · RM-2)', () => {
  const labels = (q: string): string[] => reminderMentionCandidates(q, TODAY).map((c) => c.label)

  test('★ remind · reminder · 리마인더 · 알림 으로 시작하면 뒤의 날짜를 읽는다', () => {
    assert.deepEqual(reminderMentionCandidates('remind내일', TODAY), [{ label: '리마인더: 내일 오전 9시', start: '2026-12-10' }])
    assert.deepEqual(labels('리마인더내일'), ['리마인더: 내일 오전 9시'])
    assert.deepEqual(labels('알림내일'), ['리마인더: 내일 오전 9시'])
    assert.deepEqual(labels('reminder12월25일'), ['리마인더: 12월 25일 오전 9시'])
    assert.deepEqual(labels('Remind:오늘'), ['리마인더: 오늘 오전 9시'])
  })

  test('뒤가 비었거나 날짜가 아니면 · 앞머리가 다르면 없다', () => {
    assert.deepEqual(labels('remind'), [])
    assert.deepEqual(labels('리마인더'), [])
    assert.deepEqual(labels('remind아무말'), [])
    assert.deepEqual(labels('내일'), [], '날짜만 친 것은 날짜 후보의 몫이다')
    assert.deepEqual(labels('알림장'), [])
  })
})

describe('고르개의 값 (withNewStart)', () => {
  test('날짜만 바꾼다 — 시각 꼬리 · 타임존은 그대로, 끝이 새 시작보다 앞서면 끝을 뗀다', () => {
    const plain = { start: '2026-12-10', end: null, timeZone: null }
    assert.deepEqual(withNewStart(plain, '2026-12-25'), { start: '2026-12-25', end: null, timeZone: null })
    const timed = { start: '2026-12-10T09:30:00+09:00', end: null, timeZone: 'Asia/Seoul' }
    assert.deepEqual(withNewStart(timed, '2026-12-25'), { start: '2026-12-25T09:30:00+09:00', end: null, timeZone: 'Asia/Seoul' })
    const ranged = { start: '2026-12-10', end: '2026-12-20', timeZone: null }
    assert.deepEqual(withNewStart(ranged, '2026-12-15'), { start: '2026-12-15', end: '2026-12-20', timeZone: null })
    assert.deepEqual(withNewStart(ranged, '2026-12-21'), { start: '2026-12-21', end: null, timeZone: null })
  })

  test('날짜가 아니면 null', () => {
    const plain = { start: '2026-12-10', end: null, timeZone: null }
    assert.equal(withNewStart(plain, ''), null)
    assert.equal(withNewStart(plain, '2026-02-30'), null)
    assert.equal(withNewStart(plain, '12/25'), null)
  })
})
