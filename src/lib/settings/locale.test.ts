/**
 * 언어와 지역 — 시간대 · 주 시작의 순수 규칙 (75번 트랙 LR-1 · 정본 §3.1 [보강 LR-1])
 *
 *   ① 시간대 설정의 검증 — `auto` 이거나 진짜 IANA 이름만
 *   ② 시간대 해석 순서 — 계정 설정(이름) > 기기 쿠키 > UTC
 *   ③ 주 시작 우선순위 — 뷰가 명시한 값 > 사용자 설정 > 그 자리의 기본값
 *   ④ 레지스트리가 두 키를 선언하고 값의 모양을 거른다
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { isKnownTimeZone, isTimeZoneSetting, resolveClientTimeZone, resolveTimeZone } from './time-zone.ts'
import { followWeekStartLabel, isWeekStartSetting, resolveWeekStart } from './week-start.ts'
import { normalizeSettingValue, settingDefinition } from './registry.ts'

describe('① 시간대 설정의 검증', () => {
  test('★ auto 와 진짜 이름만 — 모르는 이름 · 오프셋 · 이상한 모양은 거부', () => {
    assert.ok(isTimeZoneSetting('auto'))
    assert.ok(isTimeZoneSetting('Asia/Seoul'))
    assert.ok(isTimeZoneSetting('America/Argentina/Buenos_Aires'))
    assert.ok(isTimeZoneSetting('UTC'))
    for (const bad of ['Nowhere/Fake', '+09:00', 'Asia/Seoul; x', '', ' ', 'Seoul Time', 'x'.repeat(65), 3, null, undefined]) {
      assert.equal(isTimeZoneSetting(bad), false, String(bad))
    }
    assert.equal(isKnownTimeZone('auto'), false, 'auto 는 이름이 아니다')
  })
})

describe('② 시간대 해석 순서', () => {
  test('★ 설정이 이름이면 쿠키보다 이긴다', () => {
    assert.equal(resolveTimeZone('Asia/Tokyo', 'America/New_York'), 'Asia/Tokyo')
    assert.equal(resolveTimeZone('Asia/Tokyo', undefined), 'Asia/Tokyo')
  })
  test('★ auto(또는 모르는 값)면 쿠키 · 쿠키가 없거나 틀리면 UTC', () => {
    assert.equal(resolveTimeZone('auto', 'America/New_York'), 'America/New_York')
    assert.equal(resolveTimeZone(undefined, 'Europe/Berlin'), 'Europe/Berlin')
    assert.equal(resolveTimeZone('Nowhere/Fake', 'Europe/Berlin'), 'Europe/Berlin', '깨진 설정은 쿠키로')
    assert.equal(resolveTimeZone('auto', undefined), 'UTC')
    assert.equal(resolveTimeZone('auto', 'Nowhere/Fake'), 'UTC')
  })
})

describe('③ 주 시작 우선순위', () => {
  test('★ 뷰가 명시한 값이 설정보다 이긴다', () => {
    assert.equal(resolveWeekStart('sunday', 'monday', 'monday'), 'sunday')
    assert.equal(resolveWeekStart('monday', 'sunday', 'sunday'), 'monday')
  })
  test('★ 뷰의 값이 없으면 설정 · 설정이 auto 면 그 자리의 기본값', () => {
    assert.equal(resolveWeekStart(null, 'sunday', 'monday'), 'sunday')
    assert.equal(resolveWeekStart(undefined, 'monday', 'sunday'), 'monday')
    assert.equal(resolveWeekStart(null, 'auto', 'monday'), 'monday', '그룹 · 이번 주의 기본')
    assert.equal(resolveWeekStart(null, 'auto', 'sunday'), 'sunday', '캘린더의 기본')
    assert.equal(resolveWeekStart(null, null, 'sunday'), 'sunday')
  })
  test('설정 값의 모양', () => {
    assert.ok(isWeekStartSetting('auto') && isWeekStartSetting('sunday') && isWeekStartSetting('monday'))
    assert.equal(isWeekStartSetting('saturday'), false)
    assert.equal(isWeekStartSetting(1), false)
  })
})

describe('④ 레지스트리', () => {
  test('★ 두 키는 계정 · 환경설정 절 · 누구나 보고 고친다', () => {
    for (const key of ['account.time_zone', 'account.week_start'] as const) {
      const d = settingDefinition(key)
      assert.ok(d !== null, key)
      assert.equal(d.scope, 'account')
      assert.equal(d.section, 'account.preferences')
      assert.equal(d.viewers, 'everyone')
      assert.equal(d.editors, 'everyone')
    }
  })
  test('★ 시간대 값 — auto · 진짜 이름만 · 앞뒤 공백은 정리 · 모르면 null(invalid_value)', () => {
    const d = settingDefinition('account.time_zone')!
    assert.equal(normalizeSettingValue(d, 'auto'), 'auto')
    assert.equal(normalizeSettingValue(d, ' Asia/Seoul '), 'Asia/Seoul')
    assert.equal(normalizeSettingValue(d, 'Nowhere/Fake'), null)
    assert.equal(normalizeSettingValue(d, ''), null)
    assert.equal(normalizeSettingValue(d, 7), null)
  })
  test('★ 주 시작 값 — auto · sunday · monday 만', () => {
    const d = settingDefinition('account.week_start')!
    for (const ok of ['auto', 'sunday', 'monday']) assert.equal(normalizeSettingValue(d, ok), ok)
    assert.equal(normalizeSettingValue(d, 'saturday'), null)
  })
})

describe('⑤ 클라이언트 해석 (LR-2)', () => {
  test('★ 설정의 이름 > 기기 > UTC — 서버의 resolveTimeZone 과 같은 순서', () => {
    assert.equal(resolveClientTimeZone('Pacific/Kiritimati', 'Asia/Seoul'), 'Pacific/Kiritimati', '설정이 이름이면 기기보다 이긴다')
    assert.equal(resolveClientTimeZone('auto', 'Asia/Seoul'), 'Asia/Seoul', '자동이면 기기')
    assert.equal(resolveClientTimeZone('Nowhere/Fake', 'Asia/Seoul'), 'Asia/Seoul', '모르는 설정은 자동으로')
    assert.equal(resolveClientTimeZone('auto', undefined), 'UTC')
    assert.equal(resolveClientTimeZone('auto', 'Nowhere/Fake'), 'UTC')
    for (const [setting, device] of [['Asia/Tokyo', 'Asia/Seoul'], ['auto', 'America/New_York'], ['auto', null]] as const) {
      assert.equal(resolveClientTimeZone(setting, device), resolveTimeZone(setting, device), '두 쪽이 어긋나지 않는다')
    }
  })

  test('"설정을 따름(지금: …)" — 설정이 있으면 그 요일 · 자동이면 그 자리의 기본값', () => {
    assert.equal(followWeekStartLabel('monday', 'sunday'), '설정을 따름(지금: 월요일)')
    assert.equal(followWeekStartLabel('sunday', 'monday'), '설정을 따름(지금: 일요일)')
    assert.equal(followWeekStartLabel('auto', 'sunday'), '설정을 따름(지금: 일요일)', '캘린더의 기본')
    assert.equal(followWeekStartLabel('auto', 'monday'), '설정을 따름(지금: 월요일)', '그룹의 기본')
    assert.equal(followWeekStartLabel(null, 'monday'), '설정을 따름(지금: 월요일)')
  })
})
