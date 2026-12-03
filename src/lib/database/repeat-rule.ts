/**
 * 반복 템플릿의 규칙 — 매일 · 매주 · 매월 · 매년 + 간격 + 시작일 + 시각 + 시간대 (65번 트랙 RP-1 · F-08-04 · 순수 · 화면과 서버가 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ②
 *
 * 노션의 반복 템플릿은 *"daily / weekly / monthly / yearly"* · *"how many weeks, months, or years in between"* · 시작 날짜 · 시각을 받는다. 여러
 * 요일 · n번째 요일 · 평일만 · 끝나는 날은 노션 문서에 없다 — 받지 않는다. 그래서 규칙은 다섯 칸이다:
 *
 *   { frequency: daily | weekly | monthly | yearly, interval(1 ~ 상한), startDate: 'YYYY-MM-DD'(그 시간대의 날), time: 'HH:MM'(24시간), timeZone(IANA) }
 *
 * k 번째 회차(k = 0, 1, 2 …)의 **그 시간대의 날**:
 *
 *   · daily    시작일 + k × 간격 일
 *   · weekly   시작일 + 7 × k × 간격 일 — 요일은 **시작일의 요일**이다(여러 요일은 받지 않는다)
 *   · monthly  시작 달 + k × 간격 달 · 날은 시작일의 날을 **그 달의 마지막 날로 자른다**(31일 → 2월 28 · 29일 · 4월 30일). 한 달을 건너뛰지
 *              않는다 — 자른 날은 그 회차에서만이다(3월은 다시 31일)
 *   · yearly   시작 해 + k × 간격 해 · 같은 달 · 2월 29일은 평년에 2월 28일
 *
 * 그날의 그 시각을 **그 시간대의 벽시계**로 UTC 순간에 옮긴다(`settings/wall-clock.ts` — 서머타임의 없는 시각은 틈의 길이만큼 뒤 · 두 번 있는
 * 시각은 앞의 것). UTC 로 고정하지 않는 까닭: "매주 월요일 오전 9시" 는 서머타임이 바뀌어도 오전 9시다.
 *
 * 회차의 순간은 k 가 늘면 늘 늘어난다(날이 하루 이상 벌어지고 서머타임은 몇 시간만 민다) — 그래서 "다음 회차" 는 대략의 k 에서 앞뒤로 몇 걸음이다
 * (해를 하루씩 세지 않는다).
 */

import { normalizeTimeZone } from '../settings/time-zone.ts'
import { daysInMonth, instantOf, wallAt } from '../settings/wall-clock.ts'

export const REPEAT_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const
export type RepeatFrequency = (typeof REPEAT_FREQUENCIES)[number]

/**
 * 간격의 상한 — 빈도마다(정본 [보강 RP-0] ① · 0175 의 CHECK 과 같다). 한 해 남짓이면 쓸모의 끝이다: 365일 · 52주 · 12달 · 10년.
 * 더 긴 것은 한 번짜리 리마인더의 일이다.
 */
export const REPEAT_INTERVAL_MAX: Readonly<Record<RepeatFrequency, number>> = { daily: 365, weekly: 52, monthly: 12, yearly: 10 }

/** 워크스페이스마다 반복의 수(`template-repeat.ts` 머리말 · 정본 ⑩) — 화면이 409 를 말할 때도 읽어 여기 둔다(순수). */
export const REPEAT_WORKSPACE_MAX = 200

/** 시작일의 범위 — 0175 의 CHECK 과 같다. */
export const REPEAT_START_MIN = '2000-01-01'
export const REPEAT_START_MAX = '2999-12-31'

export type RepeatRule = {
  readonly frequency: RepeatFrequency
  /** 몇 일 · 주 · 달 · 해마다(1 ~ `REPEAT_INTERVAL_MAX`). */
  readonly interval: number
  /** 첫 회차의 날 — 그 시간대의 날(`YYYY-MM-DD`). 매주의 요일 · 매월의 날 · 매년의 달과 날이 여기서 온다. */
  readonly startDate: string
  /** `HH:MM`(24시간) — 그 시간대의 벽시계. */
  readonly time: string
  /** IANA 시간대 — 정한 사람의 것(화면이 보낸다). */
  readonly timeZone: string
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 24 * 60 * 60_000

type Day = { readonly y: number; readonly mo: number; readonly d: number }

/** `YYYY-MM-DD` → 날(달력에 없는 날이면 null — 2월 30일 · 13월). */
function dayOf(text: string): Day | null {
  const m = DATE.exec(text)
  if (m === null) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null
  return { y, mo, d }
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
const dayText = (day: Day) => `${pad(day.y, 4)}-${pad(day.mo)}-${pad(day.d)}`

/** 분(0 ~ 1439) ↔ `HH:MM` — 저장은 분이다(0175 `time_of_day`). */
export const minutesOfTime = (time: string): number => {
  const m = TIME.exec(time)
  return m === null ? 0 : Number(m[1]) * 60 + Number(m[2])
}
export const timeOfMinutes = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

/**
 * 받은 규칙(요청)을 엄격히 본다 — 모르는 빈도 · 정수가 아니거나 범위 밖의 간격 · 달력에 없는 날 · 범위 밖의 시작일 · 틀린 시각 · 모르는 시간대면
 * null. 모르는 시간대를 UTC 로 바꾸지 않는다(받기는 엄격 — 사람이 고른 시간대가 아닌 때에 만들지 않게 · AF-4 와 같다).
 */
export function parseRepeatRule(raw: unknown): RepeatRule | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const b = raw as Record<string, unknown>
  if (!(REPEAT_FREQUENCIES as readonly unknown[]).includes(b.frequency)) return null
  const frequency = b.frequency as RepeatFrequency
  const interval = b.interval
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1 || interval > REPEAT_INTERVAL_MAX[frequency]) return null
  if (typeof b.startDate !== 'string' || dayOf(b.startDate) === null) return null
  if (b.startDate < REPEAT_START_MIN || b.startDate > REPEAT_START_MAX) return null
  if (typeof b.time !== 'string' || !TIME.test(b.time)) return null
  if (typeof b.timeZone !== 'string' || normalizeTimeZone(b.timeZone) !== b.timeZone) return null
  return { frequency, interval, startDate: b.startDate, time: b.time, timeZone: b.timeZone }
}

/** k 번째 회차의 그 시간대의 날(머리말의 표). */
function occurrenceDay(rule: RepeatRule, start: Day, k: number): Day {
  switch (rule.frequency) {
    case 'daily':
    case 'weekly': {
      const step = rule.frequency === 'daily' ? rule.interval : 7 * rule.interval
      const at = new Date(Date.UTC(start.y, start.mo - 1, start.d + k * step))
      return { y: at.getUTCFullYear(), mo: at.getUTCMonth() + 1, d: at.getUTCDate() }
    }
    case 'monthly': {
      const total = start.mo - 1 + k * rule.interval
      const y = start.y + Math.floor(total / 12)
      const mo = (total % 12) + 1
      return { y, mo, d: Math.min(start.d, daysInMonth(y, mo)) }
    }
    case 'yearly': {
      const y = start.y + k * rule.interval
      return { y, mo: start.mo, d: Math.min(start.d, daysInMonth(y, start.mo)) }
    }
  }
}

/** 규칙의 몸 — 시간대는 관대하게 읽는다(받기가 이미 걸렀다 · 저장된 이름을 Intl 이 더는 모르면 UTC). */
type Compiled = { readonly rule: RepeatRule; readonly start: Day; readonly h: number; readonly mi: number; readonly timeZone: string }

function compile(rule: RepeatRule): Compiled {
  const start = dayOf(rule.startDate) ?? { y: 2000, mo: 1, d: 1 }
  const minutes = minutesOfTime(rule.time)
  return { rule, start, h: Math.floor(minutes / 60), mi: minutes % 60, timeZone: normalizeTimeZone(rule.timeZone) }
}

/** k 번째 회차의 순간(밀리초). */
function instantAt(c: Compiled, k: number): number {
  const day = occurrenceDay(c.rule, c.start, k)
  return instantOf({ ...day, h: c.h, mi: c.mi }, c.timeZone)
}

/** `after` 보다 **뒤의** 첫 회차의 번호 — 대략의 k(그 시간대의 날 차이)에서 앞뒤로 걸어 맞춘다. */
function firstIndexAfter(c: Compiled, after: number): number {
  const now = wallAt(after, c.timeZone)
  let guess: number
  switch (c.rule.frequency) {
    case 'daily':
    case 'weekly': {
      const step = c.rule.frequency === 'daily' ? c.rule.interval : 7 * c.rule.interval
      const days = Math.round((Date.UTC(now.y, now.mo - 1, now.d) - Date.UTC(c.start.y, c.start.mo - 1, c.start.d)) / DAY_MS)
      guess = Math.floor(days / step)
      break
    }
    case 'monthly':
      guess = Math.floor(((now.y - c.start.y) * 12 + (now.mo - c.start.mo)) / c.rule.interval)
      break
    case 'yearly':
      guess = Math.floor((now.y - c.start.y) / c.rule.interval)
      break
  }
  let k = Math.max(0, guess)
  // 회차의 순간은 k 와 함께 늘어난다(머리말) — 앞으로 물러났다가 넘을 때까지 나아간다. 걸음은 한둘이다
  while (k > 0 && instantAt(c, k - 1) > after) k -= 1
  while (instantAt(c, k) <= after) k += 1
  return k
}

/** 다음 회차 — `after` 보다 **뒤의** 첫 회차의 순간. 시작일 전이면 첫 회차다. */
export function nextOccurrence(rule: RepeatRule, after: Date): Date {
  const c = compile(rule)
  return new Date(instantAt(c, firstIndexAfter(c, after.getTime())))
}

/** `at` 과 같거나 앞의 **마지막** 회차 — 없으면(첫 회차 전) null. 워커가 만드는 페이지의 회차다(놓친 것은 하나로 접힌다 · [보강 RP-0] ④). */
export function latestOccurrence(rule: RepeatRule, at: Date): Date | null {
  const c = compile(rule)
  const k = firstIndexAfter(c, at.getTime())
  return k === 0 ? null : new Date(instantAt(c, k - 1))
}

/** `after` 보다 뒤의 회차 n 개 — 화면의 "다음: …" (RP-2). */
export function upcomingOccurrences(rule: RepeatRule, after: Date, n: number): Date[] {
  const c = compile(rule)
  const first = firstIndexAfter(c, after.getTime())
  return Array.from({ length: Math.max(0, n) }, (_, i) => new Date(instantAt(c, first + i)))
}

/** 그 순간의 그 시간대의 날과 시각 — 화면이 "12월 7일 오전 9:00" 을 그 시간대로 그린다(서머타임의 틈이면 밀린 시각이 보인다). */
export function localOf(at: Date, timeZone: string): { readonly date: string; readonly time: string } {
  const w = wallAt(at.getTime(), normalizeTimeZone(timeZone))
  return { date: dayText(w), time: `${pad(w.h)}:${pad(w.mi)}` }
}
