/**
 * 주의 시작 요일 — 사용자 설정과 우선순위 (언어와 지역 트랙 LR-1 · 정본 §3.1 [보강 LR-1])
 *
 * 계정 설정 `account.week_start` 는 `auto`(기본) · `sunday` · `monday` 다. 순수 함수 — DOM · DB 없음.
 *
 * 우선순위: **뷰가 명시적으로 고른 값 > 사용자 설정(`sunday` · `monday`) > 그 자리의 지금 기본값**(캘린더 일요일 · 그룹 월요일 · 상대 날짜의
 * "이번 주" 월요일 · 타임라인 일요일). 설정이 `auto` 면 기본값 그대로다.
 */

export const WEEK_START_SETTINGS = ['auto', 'sunday', 'monday'] as const
export type WeekStartSetting = (typeof WEEK_START_SETTINGS)[number]
export type WeekDay = 'sunday' | 'monday'

export const DEFAULT_WEEK_START_SETTING: WeekStartSetting = 'auto'

export const isWeekStartSetting = (raw: unknown): raw is WeekStartSetting =>
  typeof raw === 'string' && (WEEK_START_SETTINGS as readonly string[]).includes(raw)

/**
 * 주 시작을 정한다.
 *
 * @param explicit 뷰가 **명시적으로** 고른 값 — 저장된 값이 있을 때만(없으면 null · undefined)
 * @param setting 보는 사람의 `account.week_start`(없으면 `auto`)
 * @param fallback 그 자리의 지금 기본값
 */
export function resolveWeekStart(explicit: WeekDay | null | undefined, setting: WeekStartSetting | null | undefined, fallback: WeekDay): WeekDay {
  if (explicit === 'sunday' || explicit === 'monday') return explicit
  if (setting === 'sunday' || setting === 'monday') return setting
  return fallback
}
