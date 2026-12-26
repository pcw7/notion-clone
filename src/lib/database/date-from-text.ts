/**
 * 글 → 날짜 값 하나 — DE-2 (F-03-06 · F-09-12 · 정본 [보강 DE-2]) · 순수
 *
 * 붙여넣기 · CSV(새 데이터베이스 · 합치기 · ZIP)가 읽는 길이다. 차례: ① ISO · 우리 내보내기의 `시작 → 끝` ② 날짜 고르개의 글 읽기(DE-1
 * `readDateText`). 시각이 있는데 오프셋이 없으면 **그 사람의 시간대**의 시각이다(`+09:00` + `time_zone` — DE-1 ④). 글에 적힌 오프셋은 그대로 두고
 * 시간대를 지어내지 않는다. 끝이 시작보다 앞이면 읽지 못한 것이다.
 */

import { validateDateObject } from '../contracts/date-value.ts'
import type { WeekDay } from '../settings/week-start.ts'
import { readDateText, type DatePoint } from './date-input.ts'
import { zonedIso } from './date-picker.ts'
import type { DateValue } from './property-types.ts'
import { parseDateText } from './type-conversion.ts'

export type DateTextContext = {
  readonly today: string
  readonly weekStart: WeekDay
  /** 오프셋 없는 시각이 속하는 시간대. */
  readonly zone: string
  /** false 면 **해가 적힌 날짜만** — 오늘 · 내일 · 요일 · `10/15` · `15일` 은 읽지 않는다(CSV). */
  readonly words: boolean
}

/** 해가 적힌 날짜만 · 시간대 UTC — 문맥을 주지 않은 길. `today` 는 쓰이지 않는다. */
export const ABSOLUTE_DATES: DateTextContext = { today: '2000-01-01', weekStart: 'sunday', zone: 'UTC', words: false }

const NO_OFFSET = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?$/

const valid = (date: DateValue): DateValue | null => (validateDateObject(date as unknown as Record<string, unknown>, 'date').length === 0 ? date : null)

/** ISO 로 읽은 값의 오프셋 없는 시각에 그 시간대의 오프셋을 붙인다. */
function localize(date: DateValue, zone: string): DateValue | null {
  const one = (text: string): string => {
    const m = NO_OFFSET.exec(text)
    return m === null ? text : zonedIso(m[1]!, m[2]!, zone, m[3])
  }
  const sides = [date.start, date.end].filter((side): side is string => typeof side === 'string' && side.includes('T'))
  if (!sides.some((side) => NO_OFFSET.test(side))) return date
  // 한쪽에만 오프셋이 적혀 있으면 시간대를 지어내지 않는다
  const named = sides.every((side) => NO_OFFSET.test(side))
  return valid({
    start: one(date.start),
    ...(typeof date.end === 'string' ? { end: one(date.end) } : {}),
    ...(named ? { time_zone: zone } : {}),
  })
}

export function dateFromText(text: string, context: DateTextContext): DateValue | null {
  const clean = text.replace(/\s+/g, ' ').trim()
  // 0000 년은 데이터베이스가 받지 않는다
  if (clean === '' || /(^|→\s*)0000-/.test(clean)) return null

  const iso = parseDateText(clean.replace(/(\d{4}-\d{2}-\d{2}) (?=\d{2}:\d{2})/g, '$1T'))
  if (iso !== null) {
    // `25:00` 같은 것은 오프셋을 셈하기 **전에** 거른다
    const checked = valid(iso)
    return checked === null ? null : localize(checked, context.zone)
  }

  const read = readDateText(clean, { today: context.today, weekStart: context.weekStart, absoluteOnly: !context.words })
  if (read === null) return null
  if (read.start.day === null && !context.words) return null
  const startDay = read.start.day ?? context.today
  const stamp = (point: DatePoint, day: string): string => (point.time === null ? day : zonedIso(day, point.time, context.zone))
  const start = stamp(read.start, startDay)
  const timed = read.start.time !== null
  let end: string | null = null
  if (read.end !== null) {
    const endDay = read.end.day ?? startDay
    end = stamp(read.end, endDay)
    if (timed ? Date.parse(end) < Date.parse(start) : end < start) return null
    // 시각 없는 같은 날의 끝은 저장하지 않는다(DE-1 ③)
    if (!timed && end === start) end = null
  }
  return valid({ start, ...(end === null ? {} : { end }), ...(timed ? { time_zone: context.zone } : {}) })
}
