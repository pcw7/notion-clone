/**
 * 언어와 지역 — 사용자 시간대 · 주 시작 요일, 서버 (75번 트랙 LR-1 · 정본 §3.1 [보강 LR-1])
 *
 * 이 파일이 지키는 것.
 *
 *   ① 설정 쓰기 — 모르는 시간대 · 모르는 주 시작은 invalid_value · auto 로 되돌린다 · 행이 없으면 auto
 *   ② ★ 시간대 해석 — 설정(이름) > 쿠키 > UTC · 세션이 없으면(ctx null) 쿠키뿐
 *   ③ ★ 같은 순간에 시간대가 다른 두 사람의 "오늘" 필터가 다르다
 *   ④ ★ 주 시작 설정이 "이번 주" 필터에 먹는다 · auto 면 월요일
 *   ⑤ ★ 날짜 그룹(주) — 뷰 값이 없을 때만 설정 · 뷰가 고른 값이 설정보다 이긴다
 *   ⑥ ★ 캘린더 — 저장된 월요일이 없으면 설정 · 있으면 그것
 *   ⑦ ★ 리마인더를 시간대 없이 걸면 사용자 시간대 · 설정이 auto 면 거부 · 보낸 값이 먼저
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { todayIn } from '../database/date-group.ts'
import { queryGroups } from '../database/group.ts'
import { queryRows } from '../database/query.ts'
import { addProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { setDateReminder } from '../database/reminder.ts'
import { createRow, updateCells } from '../database/row.ts'
import { createView, updateView } from '../database/view.ts'
import { getView } from '../database/view-read.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { readSettings, updateSetting } from './settings.ts'
import { resolveViewerTimeZoneWith, viewerWeekStartSetting } from './viewer-locale.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

const set = async (key: 'account.time_zone' | 'account.week_start', value: unknown) => updateSetting(fx.owner.ctx, key, value)
const setOk = async (key: 'account.time_zone' | 'account.week_start', value: unknown) => assert.equal((await set(key, value)).ok, true, `${key}=${String(value)}`)
const valueOf = async (key: string) => (await readSettings(fx.owner.ctx)).find((item) => item.key === key)?.value

/** 이 테스트가 만지는 두 설정을 처음(auto)으로 — 한 사용자(소유자)가 여러 테스트에서 쓰므로 매번 되돌린다. */
async function reset() {
  await setOk('account.time_zone', 'auto')
  await setOk('account.week_start', 'auto')
}

describe('① 설정 쓰기', () => {
  test('★ 모르는 시간대 · 주 시작은 거부 · 아무것도 쓰지 않는다 · auto 로 되돌린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    assert.equal(await valueOf('account.time_zone'), 'auto')
    assert.equal(await valueOf('account.week_start'), 'auto')
    for (const bad of ['Nowhere/Fake', '+09:00', 'Asia/Seoul; x', '', 3, null]) {
      assert.deepEqual(await set('account.time_zone', bad), { ok: false, reason: 'invalid_value' }, String(bad))
    }
    for (const bad of ['saturday', 'Monday', '', 1, true]) {
      assert.deepEqual(await set('account.week_start', bad), { ok: false, reason: 'invalid_value' }, String(bad))
    }
    assert.equal(await valueOf('account.time_zone'), 'auto', '거부는 아무것도 쓰지 않는다')
    assert.deepEqual(await set('account.time_zone', ' Asia/Seoul '), { ok: true, value: 'Asia/Seoul' })
    assert.deepEqual(await set('account.week_start', 'sunday'), { ok: true, value: 'sunday' })
    await reset()
    assert.deepEqual([await valueOf('account.time_zone'), await valueOf('account.week_start')], ['auto', 'auto'])
  })

  test('행이 없으면 auto · 값이 깨졌으면(옛 선택지) auto 로 읽는다 — 행은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    await query(`UPDATE setting_value SET value = '"Nowhere/Fake"'::jsonb WHERE scope = 'account' AND user_id = $1 AND key = 'account.time_zone'`, [fx.owner.userId])
    assert.equal(await valueOf('account.time_zone'), 'auto')
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, 'Europe/Berlin'), 'Europe/Berlin', '깨진 설정은 쿠키로')
    await reset()
  })
})

describe('② 시간대 해석', () => {
  test('★ 설정 > 쿠키 > UTC · 세션이 없으면 쿠키뿐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, 'America/New_York'), 'America/New_York', 'auto → 쿠키')
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, undefined), 'UTC', 'auto · 쿠키 없음 → UTC')
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, 'Nowhere/Fake'), 'UTC', '틀린 쿠키 → UTC')
    await setOk('account.time_zone', 'Asia/Tokyo')
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, 'America/New_York'), 'Asia/Tokyo', '★ 설정이 쿠키보다 이긴다')
    assert.equal(await resolveViewerTimeZoneWith(fx.owner.ctx, undefined), 'Asia/Tokyo', '쿠키가 없어도 설정')
    assert.equal(await resolveViewerTimeZoneWith(null, 'America/New_York'), 'America/New_York', '세션이 없으면 쿠키 — 설정이 있어도 모른다')
    assert.equal(await resolveViewerTimeZoneWith(null, undefined), 'UTC')
    await reset()
  })
})

const DATED = [
  ['월요일', '2026-03-16'],
  ['일요일', '2026-03-22'],
  ['다음월요일', '2026-03-23'],
  ['토요일', '2026-03-21'],
] as const

/** 표 하나 — 날짜 속성 '마감' · 행 몇 개(이름 → 날짜). */
async function table(rows: readonly (readonly [string, string])[]) {
  const made = unwrap(await createDatabase(fx.owner.ctx, { name: `지역 ${Date.now()}` }))
  const ds = made.dataSourceId
  const due = unwrap(await addProperty(fx.owner.ctx, ds, { name: '마감', type: 'date' })).properties.find((p) => p.name === '마감')!.id
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const ids: Record<string, string> = {}
  for (const [title, date] of rows) {
    ids[title] = unwrap(
      await createRow(fx.owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: { type: 'title', title: [textRun(title)] } },
          { propertyId: due, value: { type: 'date' as const, date: { start: date } } },
        ],
      }),
    ).id
  }
  const titles = async (operator: string, today: string) =>
    unwrap(await queryRows(fx.owner.ctx, ds, { filter: { property_id: due, operator } as never, limit: 100, today })).rows.map((r) => r.title).sort()
  return { databaseId: made.id, ds, due, ids, titles }
}

describe('③ 같은 순간에 시간대가 다르면 오늘이 다르다', () => {
  test('★ +14 시와 −11 시 — 두 사람의 지난 1주 필터가 다른 행을 고른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const now = new Date()
    const east = todayIn('Pacific/Kiritimati', now) // UTC+14
    const west = todayIn('Pacific/Pago_Pago', now) // UTC−11 — 둘은 25시간 차이라 날짜가 늘 다르다
    assert.notEqual(east, west)
    const w = await table([['동쪽의오늘', east]])

    await setOk('account.time_zone', 'Pacific/Kiritimati')
    const eastToday = todayIn(await resolveViewerTimeZoneWith(fx.owner.ctx, undefined), now)
    assert.equal(eastToday, east)
    assert.deepEqual(await w.titles('past_week', eastToday), ['동쪽의오늘'], '동쪽 사람에게는 오늘 — 지난 1주 안')

    await setOk('account.time_zone', 'Pacific/Pago_Pago')
    const westToday = todayIn(await resolveViewerTimeZoneWith(fx.owner.ctx, undefined), now)
    assert.equal(westToday, west)
    assert.deepEqual(await w.titles('past_week', westToday), [], '서쪽 사람에게는 내일 — 지난 1주(오늘까지) 밖')
    await reset()
  })
})

describe('④ "이번 주" 필터와 주 시작 설정', () => {
  test('★ auto · monday 는 월 ~ 일 · sunday 는 일 ~ 토 — 같은 오늘(일요일 2026-03-22)에서', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const w = await table(DATED)
    const SUNDAY_TODAY = '2026-03-22'
    assert.deepEqual(await w.titles('this_week', SUNDAY_TODAY), ['월요일', '일요일', '토요일'].sort(), 'auto — 월요일 시작(3/16 ~ 3/22)')
    await setOk('account.week_start', 'monday')
    assert.deepEqual(await w.titles('this_week', SUNDAY_TODAY), ['월요일', '일요일', '토요일'].sort())
    await setOk('account.week_start', 'sunday')
    assert.deepEqual(await w.titles('this_week', SUNDAY_TODAY), ['다음월요일', '일요일'].sort(), 'sunday — 3/22 ~ 3/28')
    assert.deepEqual(await w.titles('past_week', SUNDAY_TODAY), ['월요일', '일요일', '토요일'].sort(), '지난 1주는 주 시작과 상관없다')
    await reset()
  })
})

describe('⑤ 날짜 그룹(주)', () => {
  test('★ 뷰 값이 없으면 설정 · 뷰가 고른 값이 설정보다 이긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const w = await table([
      ['일', '2026-10-25'],
      ['월', '2026-10-26'],
      ['토', '2026-10-31'],
    ])
    const view = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'table' }))
    unwrap(await updateView(fx.owner.ctx, view.id, { groupBy: { property_id: w.due, date_unit: 'week' } }))
    const keys = async () => unwrap(await queryGroups(fx.owner.ctx, view.id)).groups.map((g) => [g.key, g.count])

    assert.deepEqual(await keys(), [['', 0], ['2026-10-19', 1], ['2026-10-26', 2]], 'auto — 월요일 시작')
    await setOk('account.week_start', 'sunday')
    assert.deepEqual(await keys(), [['', 0], ['2026-10-25', 3]], '설정 sunday — 뷰에 값이 없으니 설정')
    await setOk('account.week_start', 'monday')
    assert.deepEqual(await keys(), [['', 0], ['2026-10-19', 1], ['2026-10-26', 2]], '설정 monday')

    // 뷰가 일요일을 골랐다(저장된다) — 설정이 monday 여도 뷰의 값
    unwrap(await updateView(fx.owner.ctx, view.id, { groupBy: { property_id: w.due, date_unit: 'week', week_start: 'sunday' } }))
    assert.deepEqual(await keys(), [['', 0], ['2026-10-25', 3]], '★ 뷰가 명시한 sunday 가 설정 monday 보다 이긴다')
    await reset()
  })
})

describe('⑥ 캘린더', () => {
  test('★ 저장된 월요일이 없으면 설정 · 있으면 그것 · 읽기는 저장값을 바꾸지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const w = await table([['월요일', '2026-03-16']])
    const view = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'calendar' }))
    const weekStart = async () => unwrap(await getView(fx.owner.ctx, view.id)).calendar.week_start
    const stored = async () =>
      (await query<{ configuration: { calendar?: Record<string, unknown> } }>(`SELECT configuration FROM view WHERE id = $1`, [view.id]))[0]!.configuration.calendar

    assert.equal(await weekStart(), 'sunday', 'auto — 캘린더의 기본(일요일)')
    await setOk('account.week_start', 'monday')
    assert.equal(await weekStart(), 'monday', '설정 monday — 뷰에 고른 값이 없다')
    await setOk('account.week_start', 'sunday')
    assert.equal(await weekStart(), 'sunday')

    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { week_start: 'monday' } }))
    assert.equal(await weekStart(), 'monday', '★ 뷰가 월요일을 골랐다 — 설정 sunday 보다 먼저')
    // 다른 키를 바꿔 저장해도 설정의 기본값이 뷰의 저장값으로 새지 않는다 — 없던 키를 만들지 않는다(LR-2)
    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { week_start: null } }))
    assert.equal((await stored())?.week_start, undefined, 'null 은 키를 지운다("설정을 따름")')
    await setOk('account.week_start', 'monday')
    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { show_weekends: false } }))
    assert.equal((await stored())?.week_start, undefined, '설정(monday)이 저장값으로 새지 않았다')
    await reset()
  })

  test('★ LR-2 일요일을 명시 저장하면 설정이 월요일이어도 일요일 · 키를 지우면 설정', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const w = await table([['월요일', '2026-03-16']])
    const view = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'calendar' }))
    const weekStart = async () => unwrap(await getView(fx.owner.ctx, view.id)).calendar
    const stored = async () =>
      (await query<{ configuration: { calendar?: Record<string, unknown> } }>(`SELECT configuration FROM view WHERE id = $1`, [view.id]))[0]!.configuration.calendar

    assert.equal((await stored())?.week_start, undefined, '새 캘린더 뷰는 고른 값이 없다')
    await setOk('account.week_start', 'monday')
    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { week_start: 'sunday' } }))
    assert.equal((await stored())?.week_start, 'sunday', '일요일도 그대로 저장한다(기본값이어도)')
    const chosen = await weekStart()
    assert.deepEqual([chosen.week_start, chosen.week_start_chosen], ['sunday', true], '★ 설정 monday 여도 뷰가 명시한 일요일')

    // 다른 키를 바꿔도 명시한 값은 남는다
    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { show_weekends: false } }))
    assert.equal((await stored())?.week_start, 'sunday')

    unwrap(await updateView(fx.owner.ctx, view.id, { calendar: { week_start: null } }))
    assert.equal((await stored())?.week_start, undefined, 'null — 키를 지운다')
    const followed = await weekStart()
    assert.deepEqual([followed.week_start, followed.week_start_chosen], ['monday', false], '★ 키가 없으면 설정을 따른다')
    await reset()
  })
})

describe('⑤b 그룹의 주 시작 — 명시 저장 (LR-2)', () => {
  test('★ 월요일을 명시 저장하면 설정이 일요일이어도 월요일 · 키를 지우면 설정', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const w = await table([
      ['일', '2026-10-25'],
      ['월', '2026-10-26'],
      ['토', '2026-10-31'],
    ])
    const view = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'table' }))
    const keys = async () => unwrap(await queryGroups(fx.owner.ctx, view.id)).groups.map((g) => [g.key, g.count])
    const storedWeek = async () =>
      (await query<{ group_by: { week_start?: string } | null }>(`SELECT group_by FROM view WHERE id = $1`, [view.id]))[0]!.group_by?.week_start

    await setOk('account.week_start', 'sunday')
    unwrap(await updateView(fx.owner.ctx, view.id, { groupBy: { property_id: w.due, date_unit: 'week', week_start: 'monday' } }))
    assert.equal(await storedWeek(), 'monday', '월요일도 그대로 저장한다(기본값이어도)')
    assert.deepEqual(await keys(), [['', 0], ['2026-10-19', 1], ['2026-10-26', 2]], '★ 설정 sunday 여도 뷰가 명시한 월요일')

    unwrap(await updateView(fx.owner.ctx, view.id, { groupBy: { property_id: w.due, date_unit: 'week' } }))
    assert.equal(await storedWeek(), undefined, '키를 지운다("설정을 따름")')
    assert.deepEqual(await keys(), [['', 0], ['2026-10-25', 3]], '★ 키가 없으면 설정 sunday')
    await reset()
  })
})

describe('⑦ 리마인더의 기본 시간대', () => {
  test('★ 시간대 없이 걸면 사용자 시간대 · auto 면 거부 · 보낸 값이 먼저 · 저장된 것은 옮기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    const made = unwrap(await createDatabase(fx.owner.ctx, { name: `리마인더 시간대 ${Date.now()}` }))
    const due = unwrap(await addProperty(fx.owner.ctx, made.dataSourceId, { name: '마감', type: 'date' })).properties.find((p) => p.name === '마감')!.id
    const row = unwrap(await createRow(fx.owner.ctx, made.dataSourceId)).id
    unwrap(await updateCells(fx.owner.ctx, row, { cells: [{ propertyId: due, value: { type: 'date', date: { start: '2030-05-01' } } }] }))
    const fire = (timeZone?: unknown) => setDateReminder(fx.owner.ctx, row, due, { leadMinutes: 0, timeZone })

    const none = await fire(undefined)
    assert.deepEqual(none, { ok: false, reason: 'invalid_time_zone' }, '설정 auto · 시간대 없음 → 거부(서버가 채울 사용자 시간대가 없다)')

    await setOk('account.time_zone', 'Asia/Seoul')
    const seoul = unwrap(await fire(undefined))
    assert.equal(seoul.timeZone, 'Asia/Seoul', '시간대 없이 걸었다 → 사용자 시간대')
    assert.equal(seoul.targetAt.toISOString(), '2030-05-01T00:00:00.000Z', '그날 09:00 서울')

    const given = unwrap(await fire('America/New_York'))
    assert.equal(given.timeZone, 'America/New_York', '보낸 값이 먼저')
    assert.equal((await fire('Nowhere/Fake')).ok, false, '보낸 값이 틀리면 설정으로 덮지 않고 거부')

    // 설정을 바꿔도 이미 저장된 리마인더는 옮기지 않는다
    await setOk('account.time_zone', 'Asia/Tokyo')
    const savedZone = (await query<{ timezone: string }>(`SELECT timezone FROM reminder WHERE page_id = $1`, [row]))[0]!.timezone
    assert.equal(savedZone, 'America/New_York')
    await reset()
  })
})

describe('⑧ 주 시작 설정 읽기', () => {
  test('viewerWeekStartSetting — ctx 가 없으면 auto', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await reset()
    assert.equal(await viewerWeekStartSetting(null), 'auto')
    await setOk('account.week_start', 'sunday')
    assert.equal(await viewerWeekStartSetting(fx.owner.ctx), 'sunday')
    assert.equal(await viewerWeekStartSetting(null), 'auto')
    await reset()
  })
})
