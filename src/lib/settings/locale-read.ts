/**
 * 지역 설정 읽기 — 한 줄짜리 트랜잭션 안의 읽기 (언어와 지역 트랙 LR-1 · 정본 §3.1 [보강 LR-1])
 *
 * 질의 · 뷰 읽기처럼 **이미 트랜잭션 안에 있고 `userId` 만 있는** 길이 쓴다(`settings.ts` 는 설정 화면 · 쓰기 전체라 무겁고 순환하기 쉽다).
 * 값이 없거나 지금의 모양에 맞지 않으면 `auto` — 쓰기는 `settings.ts` 의 `account.time_zone` · `account.week_start` 다(여기는 읽기만).
 */

import type { Tx } from '../db/tx.ts'
import { TIME_ZONE_AUTO, isTimeZoneSetting } from './time-zone.ts'
import { DEFAULT_WEEK_START_SETTING, isWeekStartSetting, resolveWeekStart, type WeekDay, type WeekStartSetting } from './week-start.ts'
import type { FilterNode } from '../database/filter.ts'
import { usesThisWeek } from '../database/relative-date.ts'

async function readAccountValue(tx: Tx, userId: string, key: string): Promise<unknown> {
  const row = await tx.queryMaybe<{ value: unknown }>(`SELECT value FROM setting_value WHERE scope = 'account' AND user_id = $1 AND key = $2`, [userId, key])
  return row === null ? undefined : row.value
}

/** 그 사람의 `account.week_start` — 없으면 `auto`. */
export async function readWeekStartSettingFor(tx: Tx, userId: string): Promise<WeekStartSetting> {
  const value = await readAccountValue(tx, userId, 'account.week_start')
  return isWeekStartSetting(value) ? value : DEFAULT_WEEK_START_SETTING
}

/**
 * 이 필터를 컴파일할 때 쓸 주 시작(`FilterContext.weekStart`) — "이번 주" 규칙이 없으면 설정을 읽지 않는다(질의마다 한 줄 더 읽지 않는다).
 * 필터에는 뷰가 고른 주 시작이 없다 — 사용자 설정(`sunday` · `monday`) > 월요일(지금의 기본값).
 */
export async function weekStartForFilter(tx: Tx, userId: string | null, filter: FilterNode | null | undefined): Promise<WeekDay> {
  if (userId === null || !usesThisWeek(filter)) return 'monday'
  return resolveWeekStart(null, await readWeekStartSettingFor(tx, userId), 'monday')
}

/** 그 사람의 `account.time_zone` — 없으면 `auto`. */
export async function readTimeZoneSettingFor(tx: Tx, userId: string): Promise<string> {
  const value = await readAccountValue(tx, userId, 'account.time_zone')
  return isTimeZoneSetting(value) ? value : TIME_ZONE_AUTO
}
