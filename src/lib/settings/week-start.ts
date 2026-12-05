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

/** 뷰 도구막대의 "설정을 따름" 칸 값(LR-2) — 저장되는 값이 아니다(고르면 뷰의 `week_start` 키를 지운다). */
export const FOLLOW_WEEK_START = 'follow'

const WEEK_DAY_LABEL: Readonly<Record<WeekDay, string>> = { sunday: '일요일', monday: '월요일' }

/**
 * "설정을 따름(지금: 일요일)" — 뷰가 값을 고르지 않았을 때 실제로 쓰이는 요일을 함께 말한다(설정이 `auto` 면 그 자리의 기본값 `fallback`).
 */
export function followWeekStartLabel(setting: WeekStartSetting | null | undefined, fallback: WeekDay): string {
  return `설정을 따름(지금: ${WEEK_DAY_LABEL[resolveWeekStart(null, setting, fallback)]})`
}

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
