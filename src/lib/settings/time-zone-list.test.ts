/**
 * 시간대 고르기의 목록 (75번 트랙 LR-2 · 정본 §3.1 [보강 LR-1] 화면)
 *
 *   ① 표시 — `(UTC+09:00) Asia/Seoul` · 오프셋은 그 시각 기준(서머타임)
 *   ② 목록 — UTC 가 맨 앞 · 중복 없음 · 서울 · 키리바시가 있다
 *   ③ 검색 — 이름 조각 · 오프셋 · 밑줄은 공백
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { allTimeZones, offsetText, searchTimeZones, timeZoneLabel, timeZoneOffsetMinutes } from './time-zone-list.ts'

const WINTER = new Date('2026-01-15T12:00:00Z')
const SUMMER = new Date('2026-07-15T12:00:00Z')

describe('① 표시', () => {
  test('★ (UTC+09:00) Asia/Seoul 꼴', () => {
    assert.equal(timeZoneLabel('Asia/Seoul', WINTER), '(UTC+09:00) Asia/Seoul')
    assert.equal(timeZoneLabel('UTC', WINTER), '(UTC+00:00) UTC')
    assert.equal(timeZoneLabel('Pacific/Kiritimati', WINTER), '(UTC+14:00) Pacific/Kiritimati')
    assert.equal(timeZoneLabel('Asia/Kolkata', WINTER), '(UTC+05:30) Asia/Kolkata', '반 시간 오프셋')
    assert.equal(timeZoneLabel('America/St_Johns', WINTER), '(UTC-03:30) America/St_Johns', '음수 반 시간')
  })

  test('오프셋은 그 시각 기준 — 서머타임이 있는 곳은 철마다 다르다', () => {
    assert.equal(timeZoneOffsetMinutes('America/New_York', WINTER), -300)
    assert.equal(timeZoneOffsetMinutes('America/New_York', SUMMER), -240)
    assert.equal(timeZoneLabel('America/New_York', SUMMER), '(UTC-04:00) America/New_York')
  })

  test('모르는 이름은 오프셋 없이 이름만', () => {
    assert.equal(timeZoneOffsetMinutes('Nowhere/Fake', WINTER), null)
    assert.equal(timeZoneLabel('Nowhere/Fake', WINTER), 'Nowhere/Fake')
    assert.equal(offsetText(-570), '-09:30')
    assert.equal(offsetText(0), '+00:00')
  })
})

describe('② 목록', () => {
  test('UTC 가 맨 앞 · 중복 없음 · 이름순 · 서울과 키리바시가 있다', () => {
    const zones = allTimeZones()
    assert.equal(zones[0], 'UTC')
    assert.equal(new Set(zones).size, zones.length)
    assert.ok(zones.includes('Asia/Seoul'))
    assert.ok(zones.includes('Pacific/Kiritimati'))
    const rest = zones.slice(1)
    assert.deepEqual(rest, [...rest].sort())
  })
})

describe('③ 검색', () => {
  const zones = allTimeZones()

  test('★ 이름 조각 · 대소문자 · 밑줄은 공백', () => {
    assert.deepEqual(searchTimeZones(zones, 'seoul', WINTER), ['Asia/Seoul'])
    assert.deepEqual(searchTimeZones(zones, 'KIRITIMATI', WINTER), ['Pacific/Kiritimati'])
    assert.ok(searchTimeZones(zones, 'new york', WINTER).includes('America/New_York'), '공백으로 밑줄 이름을 찾는다')
    assert.ok(searchTimeZones(zones, 'asia seoul', WINTER).includes('Asia/Seoul'), '여러 조각은 모두 있어야 한다')
    assert.deepEqual(searchTimeZones(zones, 'asia nowhere', WINTER), [])
  })

  test('오프셋으로도 찾는다', () => {
    const plus14 = searchTimeZones(zones, '+14:00', WINTER, 200)
    assert.ok(plus14.includes('Pacific/Kiritimati'))
    assert.ok(!plus14.includes('Asia/Seoul'))
    assert.ok(searchTimeZones(zones, '+09:00', WINTER, 200).includes('Asia/Seoul'))
  })

  test('빈 말이면 앞에서부터 · 개수 상한', () => {
    assert.deepEqual(searchTimeZones(zones, '  ', WINTER, 3), zones.slice(0, 3))
    assert.equal(searchTimeZones(zones, 'a', WINTER, 5).length, 5)
  })
})
