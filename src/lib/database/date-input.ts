/**
 * 날짜 고르개의 글 읽기 — DE-1 (F-03-06 · 정본 [보강 DE-1]) · 순수 · DOM 없음
 *
 * 친 글 전체를 읽거나 아무것도 읽지 않는다 — 모르는 말이 하나라도 섞이면 null(어림해서 넣지 않는다). 숫자 꼴은 멘션 메뉴의 것(`numericDay`)을
 * 그대로 쓰고, 여기는 말 · 요일 · 상대 표기 · 시각 · 범위를 더한다.
 */

import { parseDate } from '../contracts/date-value.ts'
import { numericDay } from '../editor/date-mention-candidates.ts'
import { addDays } from '../editor/date-words.ts'
import type { WeekDay } from '../settings/week-start.ts'

/** 한쪽 — 날(`YYYY-MM-DD`)과 시각(`HH:mm`). `day` 가 null 이면 시각만 친 것이다. */
export type DatePoint = { readonly day: string | null; readonly time: string | null }
export type ReadDate = { readonly start: DatePoint; readonly end: DatePoint | null }
/** `absoluteOnly` — 해가 적힌 날만 읽는다(말 · 요일 · 상대 표기 · `10/15` · `15일` 은 null · DE-2). */
export type ReadContext = { readonly today: string; readonly weekStart: WeekDay; readonly absoluteOnly?: boolean }

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** `october` · `oct` · `sept` → 1~12. */
function monthOf(word: string): number | null {
  const at = MONTH_NAMES.findIndex((name) => name === word || name.slice(0, 3) === word || (word === 'sept' && name === 'september'))
  return at < 0 ? null : at + 1
}

/** 해가 적힌 날 — 꼴이 아니면 undefined · 꼴인데 없는 날이면 null. */
function absoluteDay(text: string): string | null | undefined {
  const day = (y: string, m: number, d: string): string | null => numericDay(`${y}-${m}-${Number(d)}`, `${y}-01-01`)

  // `2026. 10. 15.` — 표의 짧은 형식은 점으로 끝난다
  const ymd = /^(\d{4})\s*(?:[./-]|년)\s*(\d{1,2})\s*(?:[./-]|월)\s*(\d{1,2})\s*[일.]?$/.exec(text)
  if (ymd !== null) return day(ymd[1]!, Number(ymd[2]), ymd[3]!)

  const monthFirst = /^([a-z]+)\.? (\d{1,2}),? (\d{4})$/.exec(text)
  const dayFirst = /^(\d{1,2}) ([a-z]+)\.?,? (\d{4})$/.exec(text)
  if (monthFirst !== null || dayFirst !== null) {
    const month = monthOf(monthFirst?.[1] ?? dayFirst![2]!)
    return month === null ? null : day(monthFirst?.[3] ?? dayFirst![3]!, month, monthFirst?.[2] ?? dayFirst![1]!)
  }

  // `10/15/2026` · `15/10/2026` — 월 · 일의 차례가 갈리는 것만(`03/04/2026` 은 어림하지 않는다)
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  if (slash !== null) {
    const a = Number(slash[1])
    const b = Number(slash[2])
    if (a !== b && a <= 12 && b <= 12) return null
    return a > 12 ? day(slash[3]!, b, slash[1]!) : day(slash[3]!, a, slash[2]!)
  }
  return undefined
}

const WORDS: Readonly<Record<string, number>> = { 오늘: 0, 내일: 1, 모레: 2, 어제: -1, 그저께: -2, today: 0, tomorrow: 1, yesterday: -1 }
const KOREAN_WEEKDAYS = '일월화수목금토'
const ENGLISH_WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay()

/** 그 날이 든 주의 첫 날. */
const weekFirst = (day: string, weekStart: WeekDay): string => addDays(day, -((weekdayOf(day) - (weekStart === 'monday' ? 1 : 0) + 7) % 7))

/** 달을 더한다 — 그 달에 없는 날은 그 달의 끝으로. */
function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, last))
  return first.toISOString().slice(0, 10)
}

/** 셈한 날이 네 자리 해를 벗어나면 읽지 못한 것이다. */
const inRange = (day: string): string | null => (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) && parseDate(day) !== null ? day : null)

function shifted(today: string, amount: number, unit: 'day' | 'week' | 'month'): string | null {
  if (amount > 100_000) return null
  try {
    return inRange(unit === 'month' ? addMonths(today, amount) : addDays(today, unit === 'week' ? amount * 7 : amount))
  } catch {
    return null
  }
}

/** 날만 적은 글(소문자 · 앞뒤 공백 없음) → `YYYY-MM-DD` · null. */
function readDay(text: string, { today, weekStart, absoluteOnly }: ReadContext): string | null {
  const absolute = absoluteDay(text)
  if (absolute !== undefined) return absolute
  if (absoluteOnly === true) return null
  if (Object.hasOwn(WORDS, text)) return addDays(today, WORDS[text]!)

  const korean = /^(\d+)\s*(일|주|달|개월)\s*(뒤|후|전)$/.exec(text)
  if (korean !== null) {
    const unit = korean[2] === '일' ? 'day' : korean[2] === '주' ? 'week' : 'month'
    return shifted(today, Number(korean[1]) * (korean[3] === '전' ? -1 : 1), unit)
  }
  const english = /^in (\d+) (day|week|month)s?$/.exec(text)
  if (english !== null) return shifted(today, Number(english[1]), english[2] as 'day' | 'week' | 'month')

  // 요일 — 머리말이 없으면 오늘을 포함해 다가오는 그 요일 · 있으면 그 주의 그 요일
  const weekday = /^(?:(이번\s*주|다음\s*주|지난\s*주)\s*)?([일월화수목금토])요일$/.exec(text)
  if (weekday !== null) {
    const want = KOREAN_WEEKDAYS.indexOf(weekday[2]!)
    if (weekday[1] === undefined) return addDays(today, (want - weekdayOf(today) + 7) % 7)
    const week = weekday[1].startsWith('이번') ? 0 : weekday[1].startsWith('다음') ? 1 : -1
    const first = addDays(weekFirst(today, weekStart), week * 7)
    return addDays(first, (want - weekdayOf(first) + 7) % 7)
  }
  // `next friday` 는 `다음 주 금요일` 과 같다
  const next = /^next ([a-z]+)$/.exec(text)
  if (next !== null) {
    const want = ENGLISH_WEEKDAYS.indexOf(next[1]!)
    if (want < 0) return null
    const first = addDays(weekFirst(today, weekStart), 7)
    return addDays(first, (want - weekdayOf(first) + 7) % 7)
  }

  if (/^(?:\d{1,2}\s*(?:[/.-]|월)\s*\d{1,2}\s*일?|\d{1,2}\s*일)$/.test(text)) return numericDay(text.replace(/\s+/g, ''), today)
  return null
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** 12시간 표기 → `HH:mm` · 말이 안 되면 null. */
function halfDay(pm: boolean, hour: number, minute: number): string | null {
  return hour < 1 || hour > 12 || minute > 59 ? null : `${pad((hour % 12) + (pm ? 12 : 0))}:${pad(minute)}`
}

/** 끝에 붙은 시각을 뗀다 — 시각 꼴이 아니면 `time: null` · 시각 꼴인데 없는 시각이면 null. */
function splitTime(text: string): { readonly rest: string; readonly time: string | null } | null {
  const found = (match: RegExpExecArray, time: string | null) => {
    const rest = text.slice(0, match.index)
    // 날과 시각은 띄어 적는다(`10/1515:00` 을 읽지 않는다)
    if (time === null || (rest !== '' && !/\s$/.test(rest))) return null
    return { rest: rest.trim(), time }
  }
  let m = /(오전|오후)\s*(\d{1,2})(?:\s*시(?:\s*(\d{1,2})\s*분)?|:(\d{2}))$/.exec(text)
  if (m !== null) return found(m, halfDay(m[1] === '오후', Number(m[2]), Number(m[3] ?? m[4] ?? 0)))
  m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(text)
  if (m !== null) return found(m, halfDay(m[3] === 'pm', Number(m[1]), Number(m[2] ?? 0)))
  m = /(\d{1,2}):(\d{2})$/.exec(text)
  if (m !== null) return found(m, Number(m[1]) > 23 || Number(m[2]) > 59 ? null : `${pad(Number(m[1]))}:${m[2]}`)
  return { rest: text, time: null }
}

function readPoint(text: string, context: ReadContext): DatePoint | null {
  const split = splitTime(text.trim())
  if (split === null) return null
  if (split.rest === '') return split.time === null ? null : { day: null, time: split.time }
  const day = readDay(split.rest, context)
  return day === null ? null : { day, time: split.time }
}

/** 범위를 잇는 말 — `→` · `~` · 양옆에 공백이 있는 `-` · `부터 … 까지`. */
function splitRange(text: string): readonly string[] {
  const words = /^(.+?)\s*부터\s*(.+?)\s*까지$/.exec(text)
  return words !== null ? [words[1]!, words[2]!] : text.split(/\s*[→~]\s*|\s+-\s+/)
}

/**
 * 친 글을 읽는다. 범위의 뒤쪽이 시각만이면 앞쪽의 날이다(`10/15 15:00 ~ 17:00`). 범위의 한쪽만 시각이 있으면 읽지 않는다(어림하지 않는다).
 * 끝이 시작보다 앞인지는 여기서 보지 않는다 — 저장할 때 말한다.
 */
export function readDateText(text: string, context: ReadContext): ReadDate | null {
  const parts = splitRange(text.replace(/\s+/g, ' ').trim().toLowerCase())
  if (parts.length > 2) return null
  const start = readPoint(parts[0] ?? '', context)
  if (start === null) return null
  if (parts.length === 1) return { start, end: null }
  const end = readPoint(parts[1]!, context)
  if (end === null || (start.time === null) !== (end.time === null)) return null
  return { start, end }
}
