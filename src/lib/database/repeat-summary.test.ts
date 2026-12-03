/**
 * 반복 템플릿의 글자 — 요약 · 회차 · 멈춤(`repeat-summary.ts`) · 안내 · 거부(`repeat-messages.ts`) (65번 트랙 RP-2 · F-08-04)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { localOf, upcomingOccurrences, type RepeatRule } from './repeat-rule.ts'
import { intervalRangeText, repeatErrorMessage } from './repeat-messages.ts'
import { REPEAT_RESUME_HINT, occurrenceText, repeatClockText, repeatPausedText, repeatSummary, upcomingText } from './repeat-summary.ts'

const rule = (patch: Partial<RepeatRule>): RepeatRule => ({
  frequency: 'weekly',
  interval: 1,
  startDate: '2026-12-07', // 월요일
  time: '09:00',
  timeZone: 'Asia/Seoul',
  ...patch,
})

test('시각은 앱의 12시간 표기 — 오전 · 오후 · 자정은 오전 12:00 · 정오는 오후 12:00', () => {
  assert.deepEqual(
    ['00:00', '09:00', '12:00', '15:30', '23:59'].map(repeatClockText),
    ['오전 12:00', '오전 9:00', '오후 12:00', '오후 3:30', '오후 11:59'],
  )
  assert.equal(repeatClockText('9시'), '9시', '모양이 틀리면 그대로')
})

test('매일 — 간격이 1 이면 "매일", 넘으면 "N일마다"', () => {
  assert.equal(repeatSummary(rule({ frequency: 'daily' })), '매일 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'daily', interval: 3, time: '18:30' })), '3일마다 오후 6:30')
})

test('매주 — 시작일의 요일 · "N주마다"', () => {
  assert.equal(repeatSummary(rule({})), '매주 월요일 오전 9:00')
  assert.equal(repeatSummary(rule({ interval: 2 })), '2주마다 월요일 오전 9:00')
  assert.equal(repeatSummary(rule({ startDate: '2026-12-13', time: '00:00' })), '매주 일요일 오전 12:00')
})

test('매월 — 시작일의 날 · 29 ~ 31일은 "(없는 달은 말일)" · "N개월마다"', () => {
  assert.equal(repeatSummary(rule({ frequency: 'monthly', startDate: '2026-12-15' })), '매월 15일 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'monthly', startDate: '2027-02-28' })), '매월 28일 오전 9:00', '28일은 모든 달에 있다')
  assert.equal(repeatSummary(rule({ frequency: 'monthly', startDate: '2026-12-31' })), '매월 31일(없는 달은 말일) 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'monthly', startDate: '2027-01-29' })), '매월 29일(없는 달은 말일) 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'monthly', interval: 3, startDate: '2027-01-30', time: '12:00' })), '3개월마다 30일(없는 달은 말일) 오후 12:00')
})

test('매년 — 시작일의 달과 날 · 2월 29일은 "(평년은 2월 28일)" · "N년마다"', () => {
  assert.equal(repeatSummary(rule({ frequency: 'yearly', startDate: '2027-03-05' })), '매년 3월 5일 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'yearly', startDate: '2028-02-29' })), '매년 2월 29일(평년은 2월 28일) 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'yearly', interval: 2, startDate: '2028-02-29', time: '07:05' })), '2년마다 2월 29일(평년은 2월 28일) 오전 7:05')
  assert.equal(repeatSummary(rule({ frequency: 'yearly', startDate: '2027-02-28' })), '매년 2월 28일 오전 9:00')
})

test('보는 사람의 시간대가 다르면 규칙의 시간대를 붙인다 · 같으면 붙이지 않는다', () => {
  assert.equal(repeatSummary(rule({ timeZone: 'America/New_York' }), 'Asia/Seoul'), '매주 월요일 오전 9:00 · America/New_York')
  assert.equal(repeatSummary(rule({}), 'Asia/Seoul'), '매주 월요일 오전 9:00')
})

test('입력 중이라 시작일이 날이 아니면 날 없이', () => {
  assert.equal(repeatSummary(rule({ startDate: '' })), '매주 오전 9:00')
  assert.equal(repeatSummary(rule({ frequency: 'monthly', startDate: '2027-02-30' })), '매월 오전 9:00')
})

test('회차 — "12월 7일 (월) 오전 9:00" · 올해가 아니면 해를 붙인다 · "다음: …" 은 셋을 잇는다', () => {
  assert.equal(occurrenceText({ date: '2026-12-07', time: '09:00' }, 2026), '12월 7일 (월) 오전 9:00')
  assert.equal(occurrenceText({ date: '2027-01-04', time: '21:00' }, 2026), '2027년 1월 4일 (월) 오후 9:00')
  assert.equal(upcomingText([], 2026), '')
  // 규칙의 계산은 repeat-rule.ts 하나 — 그 결과를 그대로 말한다(시작일이 지난 매주 · 지금 = 2026-12-03 목요일 서울 14시)
  const weekly = rule({ startDate: '2026-11-02' })
  const next = upcomingOccurrences(weekly, new Date('2026-12-03T05:00:00Z'), 3).map((at) => localOf(at, weekly.timeZone))
  assert.equal(upcomingText(next, 2026), '다음: 12월 7일 (월) 오전 9:00 · 12월 14일 (월) 오전 9:00 · 12월 21일 (월) 오전 9:00')
  // 매월 31일 — 말일로 접힌 회차가 그대로 보인다
  const monthly = rule({ frequency: 'monthly', startDate: '2026-12-31' })
  const folded = upcomingOccurrences(monthly, new Date('2026-12-03T05:00:00Z'), 3).map((at) => localOf(at, monthly.timeZone))
  assert.equal(upcomingText(folded, 2026), '다음: 12월 31일 (목) 오전 9:00 · 2027년 1월 31일 (일) 오전 9:00 · 2027년 2월 28일 (일) 오전 9:00')
})

test('멈춘 까닭 — 셋 모두 사람의 말 · "다시 정하면 이어집니다"', () => {
  assert.equal(repeatPausedText('creator_left'), '멈춤 — 정한 사람이 워크스페이스를 떠났습니다. 다시 정하면 이어집니다.')
  assert.equal(repeatPausedText('no_permission'), '멈춤 — 정한 사람에게 이 표에 행을 만들 권한이 없습니다. 다시 정하면 이어집니다.')
  assert.equal(repeatPausedText('template_broken'), '멈춤 — 템플릿을 복제할 수 없습니다. 다시 정하면 이어집니다.')
  assert.equal(repeatPausedText('failing'), '멈춤 — 여러 번 연달아 실패했습니다. 다시 정하면 이어집니다.')
  assert.ok(repeatPausedText('template_broken').includes(REPEAT_RESUME_HINT))
})

test('간격의 범위 안내 — 빈도마다의 상한', () => {
  assert.deepEqual(
    (['daily', 'weekly', 'monthly', 'yearly'] as const).map(intervalRangeText),
    ['1 ~ 365일', '1 ~ 52주', '1 ~ 12개월', '1 ~ 10년'],
  )
})

test('서버의 거부 — 400 틀린 규칙 · 403 · 404 · 409 잠김 · 409 상한(200개) · 그 밖', () => {
  assert.match(repeatErrorMessage(400, 'invalid_value'), /^반복 규칙을 확인하세요 — 간격은 365일 · 52주 · 12개월 · 10년까지, 시작일은 2000 ~ 2999년입니다\.$/)
  assert.match(repeatErrorMessage(403, 'forbidden'), /권한이 없습니다/)
  assert.match(repeatErrorMessage(404, 'not_found'), /찾을 수 없습니다/)
  assert.match(repeatErrorMessage(409, 'locked'), /잠겨/)
  assert.equal(repeatErrorMessage(409, 'too_many'), '이 워크스페이스의 반복이 200개로 가득 찼습니다. 다른 반복을 끈 뒤 다시 하세요.')
  assert.match(repeatErrorMessage(401, 'unauthorized'), /로그인/)
  assert.match(repeatErrorMessage(502, undefined), /서버/)
  assert.equal(repeatErrorMessage(418, undefined), '반복을 저장하지 못했습니다.')
})
