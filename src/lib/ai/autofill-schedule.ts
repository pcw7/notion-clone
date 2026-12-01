/**
 * AI 자동 채우기 에이전트의 예약 — 매일 · 매주(요일) · 매월(날) · 시각 · 시간대 (62번 트랙 AF-4 · F-10-05 · 순수 · 화면과 서버가 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [AF-4] ③
 *
 * 노션의 Custom Agent 는 "every day, week, month" 를 정한 시각 · 시간대에 돈다. 우리도 같은 셋이다:
 *
 *   { every: day | week | month, weekday?(매주 — 0 = 일요일 … 6 = 토요일), monthday?(매월 — 1 ~ 31), time: 'HH:MM'(24시간), timeZone(IANA) }
 *
 *   · 다음 실행(`nextAutofillRun`) — `after` 보다 **뒤의** 가장 이른 때. 그 시간대의 달력에서 날을 하루씩 넘기며 맞는 날의 그 시각을 UTC 로
 *     바꾼다(Intl 만 — 라이브러리 없음).
 *   · 매월 31일처럼 그 달에 없는 날은 **그 달의 마지막 날**에 돈다(2월이면 28 · 29일 — 한 달을 건너뛰지 않는다).
 *   · 서머타임으로 없는 시각(봄에 건너뛰는 02:30)은 **건너뛴 뒤의 시각**에, 두 번 있는 시각(가을)은 **앞의 것**에 돈다.
 *   · 놓친 예약(워커가 내려가 있었다)은 하나로 접힌다 — 부르는 쪽이 다음 시각을 "지금" 뒤에서 센다(예약마다 응답을 쓰므로 밀린 것을 다
 *     되풀이하지 않는다).
 *
 * 저장 모양(`config.ai_autofill.schedule`)은 snake(`time_zone`) · 이 모듈의 모양은 camel(`timeZone`)이다.
 */

import { normalizeTimeZone } from '../settings/time-zone.ts'

export const AUTOFILL_SCHEDULE_EVERY = ['day', 'week', 'month'] as const
export type AutofillScheduleEvery = (typeof AUTOFILL_SCHEDULE_EVERY)[number]

export type AutofillSchedule = {
  readonly every: AutofillScheduleEvery
  /** 매주만 — 0(일) ~ 6(토). 아니면 null. */
  readonly weekday: number | null
  /** 매월만 — 1 ~ 31(그 달에 없으면 마지막 날). 아니면 null. */
  readonly monthday: number | null
  /** `HH:MM`(24시간). */
  readonly time: string
  /** IANA 시간대(`Asia/Seoul` · `UTC`). */
  readonly timeZone: string
}

export const AUTOFILL_WEEKDAY_LABEL = ['일', '월', '화', '수', '목', '금', '토'] as const

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** 받은 예약(요청 · 화면)을 엄격히 본다 — 모르는 주기 · 범위 밖 요일 · 날 · 틀린 시각 · 모르는 시간대면 null. */
export function parseAutofillSchedule(raw: unknown): AutofillSchedule | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const b = raw as Record<string, unknown>
  if (!(AUTOFILL_SCHEDULE_EVERY as readonly unknown[]).includes(b.every)) return null
  const every = b.every as AutofillScheduleEvery
  if (typeof b.time !== 'string' || !TIME.test(b.time)) return null
  // 모르는 이름은 UTC 로 바꾸지 않고 거부한다(받기는 엄격 — 사람이 고른 시간대가 아닌 때에 돌지 않게)
  if (typeof b.timeZone !== 'string' || normalizeTimeZone(b.timeZone) !== b.timeZone) return null
  if (every === 'week' && !isInt(b.weekday, 0, 6)) return null
  if (every === 'month' && !isInt(b.monthday, 1, 31)) return null
  return {
    every,
    weekday: every === 'week' ? (b.weekday as number) : null,
    monthday: every === 'month' ? (b.monthday as number) : null,
    time: b.time,
    timeZone: b.timeZone,
  }
}

/** 예약 → 저장 모양. */
export function storedAutofillSchedule(s: AutofillSchedule): Record<string, unknown> {
  return {
    every: s.every,
    ...(s.weekday === null ? {} : { weekday: s.weekday }),
    ...(s.monthday === null ? {} : { monthday: s.monthday }),
    time: s.time,
    time_zone: s.timeZone,
  }
}

/** 저장 모양 → 예약(틀리면 null). */
export function readStoredAutofillSchedule(raw: unknown): AutofillSchedule | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const s = raw as Record<string, unknown>
  return parseAutofillSchedule({ every: s.every, weekday: s.weekday, monthday: s.monthday, time: s.time, timeZone: s.time_zone })
}

// ── 시간대의 벽시계 ↔ UTC ────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formatters.set(timeZone, f)
  }
  return f
}

type Wall = { readonly y: number; readonly mo: number; readonly d: number; readonly h: number; readonly mi: number }

/** 그 순간의 그 시간대 벽시계(초는 버린다). */
function wallAt(ms: number, timeZone: string): Wall & { readonly s: number } {
  const parts: Record<string, number> = {}
  for (const p of formatterOf(timeZone).formatToParts(new Date(ms))) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  return { y: parts.year!, mo: parts.month!, d: parts.day!, h: parts.hour! % 24, mi: parts.minute!, s: parts.second! }
}

/** 그 순간에 그 시간대가 UTC 보다 앞선 밀리초(서울은 +9시간). */
function offsetAt(ms: number, timeZone: string): number {
  const w = wallAt(ms, timeZone)
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - (ms - (((ms % 1000) + 1000) % 1000))
}

/** 그 시간대의 벽시계 → UTC 순간. 없는 시각(서머타임의 틈)은 틈 뒤 · 두 번 있는 시각은 앞의 것(머리말). */
function instantOf(w: Wall, timeZone: string): number {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi)
  const a = guess - offsetAt(guess, timeZone)
  const b = guess - offsetAt(a, timeZone)
  const fits = (t: number) => {
    const at = wallAt(t, timeZone)
    return at.y === w.y && at.mo === w.mo && at.d === w.d && at.h === w.h && at.mi === w.mi
  }
  const hits = [a, b].filter(fits)
  if (hits.length > 0) return Math.min(...hits)
  return Math.max(a, b)
}

const daysInMonth = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate()

/** 그 날이 예약의 날인가(매월 31일은 짧은 달의 마지막 날). */
function isRunDay(s: AutofillSchedule, y: number, mo: number, d: number): boolean {
  if (s.every === 'day') return true
  if (s.every === 'week') return new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === s.weekday
  return d === Math.min(s.monthday ?? 1, daysInMonth(y, mo))
}

/**
 * 다음 실행 — `after` 보다 뒤의 가장 이른 예약 시각. 그 시간대의 오늘부터 하루씩(한 해 남짓까지 — 매월이면 늦어도 31일 안에 맞는다).
 * 모르는 시간대면 UTC 로 센다(읽기는 관대 — 받기가 이미 거른다).
 */
export function nextAutofillRun(s: AutofillSchedule, after: Date): Date {
  const timeZone = normalizeTimeZone(s.timeZone)
  const [, hh, mm] = TIME.exec(s.time) ?? [null, '09', '00']
  const h = Number(hh)
  const mi = Number(mm)
  const today = wallAt(after.getTime(), timeZone)
  for (let i = 0; i <= 400; i += 1) {
    const day = new Date(Date.UTC(today.y, today.mo - 1, today.d + i))
    const y = day.getUTCFullYear()
    const mo = day.getUTCMonth() + 1
    const d = day.getUTCDate()
    if (!isRunDay(s, y, mo, d)) continue
    const at = instantOf({ y, mo, d, h, mi }, timeZone)
    if (at > after.getTime()) return new Date(at)
  }
  // 닿지 않는다(맞는 날이 늘 있다) — 하루 뒤
  return new Date(after.getTime() + 24 * 60 * 60_000)
}

/** 사람이 읽는 한 줄 — "매일 09:00" · "매주 월요일 09:00" · "매월 31일 09:00(짧은 달은 마지막 날)" + 시간대. */
export function autofillScheduleText(s: AutofillSchedule): string {
  const when =
    s.every === 'day'
      ? '매일'
      : s.every === 'week'
        ? `매주 ${AUTOFILL_WEEKDAY_LABEL[s.weekday ?? 0]}요일`
        : `매월 ${s.monthday ?? 1}일${(s.monthday ?? 1) > 28 ? '(없는 달은 마지막 날)' : ''}`
  return `${when} ${s.time} · ${s.timeZone}`
}
