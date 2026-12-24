/**
 * 날짜 표시 형식 — DF-1 (04 F-04-12 · 03 F-03-06 · 정본 [보강 DF-1])
 *
 * 형식은 **뷰의 것**이다(`view_property.date_format` · `time_format`). 보이는 글만 바꾼다 — 정렬 · 필터 · 수식 · CSV · 클립보드 · API 의 값은
 * 적힌 그대로다. 값에 적힌 벽시계 시각을 그대로 쓰고(시간대를 옮기지 않는다) `Intl` 의 기본 로캘에 기대지 않는다.
 *
 * 타입 · 열 헬퍼는 `date-look.ts` — 화면의 첫 JS 는 그쪽만 쓴다. 기본 모양의 글은 `cell-format.ts` 의 `formatDate` 이고 여기의 기본과
 * 같아야 한다(`date-format.test.ts` 가 지킨다). 이름의 목록은 여기 하나다 — 마이그레이션 0212 의 CHECK 가 같은 목록이다.
 */

import { addDays, nearDayWord } from '../editor/date-mention.ts'
import type { DateFormat, DateLook, TimeFormat } from './date-look.ts'
import type { DateValue } from './property-types.ts'

export * from './date-look.ts'

export const DATE_FORMATS: readonly DateFormat[] = ['full', 'short', 'year_month_day', 'month_day_year', 'day_month_year', 'relative']
export const TIME_FORMATS: readonly TimeFormat[] = ['24_hour', '12_hour', 'hidden']

export const isDateFormat = (v: unknown): v is DateFormat => (DATE_FORMATS as readonly unknown[]).includes(v)
export const isTimeFormat = (v: unknown): v is TimeFormat => (TIME_FORMATS as readonly unknown[]).includes(v)

/** 저장값 → 열의 모양. 기본 · 빈 값 · 모르는 이름은 싣지 않는다. */
export function dateLookOf(dateFormat: unknown, timeFormat: unknown): DateLook {
  return {
    ...(isDateFormat(dateFormat) && dateFormat !== 'full' ? { dateFormat } : {}),
    ...(isTimeFormat(timeFormat) && timeFormat !== '24_hour' ? { timeFormat } : {}),
  }
}

const DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/

function dayText(y: string, m: string, d: string, format: DateFormat, today: string | null): string {
  switch (format) {
    case 'full':
      return `${Number(y)}년 ${Number(m)}월 ${Number(d)}일`
    case 'year_month_day':
      return `${y}/${m}/${d}`
    case 'month_day_year':
      return `${m}/${d}/${y}`
    case 'day_month_year':
      return `${d}/${m}/${y}`
    case 'relative': {
      if (today === null) break
      const day = `${y}-${m}-${d}`
      const word = nearDayWord(day, today)
      if (word !== null) return word
      for (let n = 2; n <= 7; n += 1) {
        if (day === addDays(today, n)) return `${n}일 뒤`
        if (day === addDays(today, -n)) return `${n}일 전`
      }
      break
    }
    case 'short':
      break
  }
  // `short` — 상대 표기가 닿지 않는 날(7일 밖 · 오늘을 모른다)도 이 모양이다
  return `${Number(y)}. ${Number(m)}. ${Number(d)}.`
}

function timeText(hour: string, minute: string, format: TimeFormat): string {
  if (format === 'hidden') return ''
  if (format === '24_hour') return ` ${hour}:${minute}`
  const h = Number(hour)
  return ` ${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${minute}`
}

/**
 * 날짜 값의 글. 범위는 `→` 로 잇는다. 읽을 수 없는 값은 적힌 그대로.
 *
 * `today`(`YYYY-MM-DD` — 보는 사람의 오늘)는 `relative` 만 읽는다. 없으면(공개 화면 · 서버가 모른다) `short` 로 적는다.
 */
export function formatDateAs(value: DateValue, how: { readonly date?: DateFormat; readonly time?: TimeFormat; readonly today?: string | null } = {}): string {
  const one = (raw: string): string => {
    const m = DATE_PARTS.exec(raw)
    if (m === null) return raw
    const day = dayText(m[1]!, m[2]!, m[3]!, how.date ?? 'full', how.today ?? null)
    return m[4] === undefined ? day : `${day}${timeText(m[4], m[5]!, how.time ?? '24_hour')}`
  }
  return value.end ? `${one(value.start)} → ${one(value.end)}` : one(value.start)
}

/** 칸의 `title` — 상대 · 짧은 형식일 때만 전체 날짜(시각을 숨겼어도 여기에는 선다). 그 밖은 없다. */
export function dateTitleOf(value: DateValue, look: DateLook): string | undefined {
  if (look.dateFormat !== 'relative' && look.dateFormat !== 'short') return undefined
  return formatDateAs(value, { time: look.timeFormat === '12_hour' ? '12_hour' : '24_hour' })
}
