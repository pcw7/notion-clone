/**
 * 날짜 고르개의 초안 · 시간대의 오프셋 · 달력의 셈 — DE-1 (F-03-06 · 정본 [보강 DE-1]) · 순수 · DOM 없음
 *
 * 초안은 "적힌 벽시계"로 든다(날 `YYYY-MM-DD` · 시각 `HH:mm` · 시간대 이름). 저장할 때만 ISO 로 만들고 오프셋은 **그 날 그 시각**의 것이다
 * (서머타임). 아무것도 바꾸지 않았으면 값을 다시 만들지 않는다 — 초나 오프셋 없는 값이 여닫는 것만으로 달라지지 않게.
 */

import { validateDateObject } from '../contracts/date-value.ts'
import { addDays } from '../editor/date-words.ts'
import { timeZoneOffsetMinutes, offsetText } from '../settings/time-zone-list.ts'
import type { WeekDay } from '../settings/week-start.ts'
import { shiftMonth, weekStartOf } from './calendar.ts'
import type { ReadDate } from './date-input.ts'
import type { DateValue } from './property-types.ts'

export type PickerState = {
  readonly start: string | null
  /** 끝의 날 — 끝을 꺼도 남겨 둔다(다시 켜면 돌아온다). */
  readonly end: string | null
  readonly endOn: boolean
  readonly timeOn: boolean
  /** `HH:mm` · 아직 없으면 빈 글. 시각을 꺼도 남겨 둔다. */
  readonly startTime: string
  readonly endTime: string
  readonly zone: string
  /** 다음에 달력에서 누르는 날이 끝인가. */
  readonly pickingEnd: boolean
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function isTimeZoneName(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** 그 순간의 그 시간대의 벽시계. */
export function wallClock(zone: string, at: Date): { readonly day: string; readonly time: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at)
  const of = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00'
  return { day: `${of('year')}-${of('month')}-${of('day')}`, time: `${of('hour')}:${of('minute')}` }
}

function offsetAt(zone: string, instant: number): number {
  const known = timeZoneOffsetMinutes(zone, new Date(instant))
  if (known !== null) return known
  // 초 단위 오프셋(표준시 전의 지방시) — 벽시계를 견줘 분으로 맞춘다
  const wall = wallClock(zone, new Date(instant))
  return Math.round((Date.parse(`${wall.day}T${wall.time}:00Z`) - instant) / 60_000)
}

/**
 * 그 시간대의 벽시계 → `YYYY-MM-DDTHH:mm:ss±HH:MM`. 서머타임으로 **없는 시각은 뒤로 밀고**(넘어간 만큼) **두 번 있는 시각은 앞의 것**이다.
 *
 * @param seconds 원래 값에 적혀 있던 초(`:30` · `:30.5`) — 없으면 `:00`.
 */
export function zonedIso(day: string, time: string, zone: string, seconds = ':00'): string {
  const wall = Date.parse(`${day}T${time}:00Z`)
  // 하루 앞 · 뒤의 오프셋이 그 근처의 두 후보다(전환은 하루에 한 번뿐)
  const before = offsetAt(zone, wall - 86_400_000)
  const after = offsetAt(zone, wall + 86_400_000)
  const valid = [before, after].filter((o) => offsetAt(zone, wall - o * 60_000) === o)
  if (valid.length > 0) {
    // 오프셋이 큰 쪽이 이른 순간이다
    return `${day}T${time}${seconds}${offsetText(Math.max(...valid))}`
  }
  const instant = wall - before * 60_000
  const offset = offsetAt(zone, instant)
  const shifted = new Date(instant + offset * 60_000).toISOString()
  return `${shifted.slice(0, 16)}${seconds}${offsetText(offset)}`
}

const timeOf = (iso: string | null | undefined): string => (typeof iso === 'string' && iso.length >= 16 && iso[10] === 'T' ? iso.slice(11, 16) : '')

/** 값을 연다 — 적힌 벽시계 그대로. 시간대는 값의 것, 없으면 보는 사람의 것. */
export function openPicker(value: DateValue | null, viewerZone: string): PickerState {
  const endText = typeof value?.end === 'string' ? value.end : null
  return {
    start: value?.start.slice(0, 10) ?? null,
    end: endText?.slice(0, 10) ?? null,
    endOn: endText !== null,
    timeOn: timeOf(value?.start) !== '',
    startTime: timeOf(value?.start),
    endTime: timeOf(endText),
    zone: value?.time_zone && isTimeZoneName(value.time_zone) ? value.time_zone : viewerZone,
    pickingEnd: false,
  }
}

/** 한 시간 뒤 — 같은 날의 끝이 자정을 넘어 앞서게 되면 23:59. */
function hourAfter(time: string, sameDay: boolean): string {
  if (time === '') return ''
  const hour = Number(time.slice(0, 2))
  if (hour === 23 && sameDay) return '23:59'
  return `${pad((hour + 1) % 24)}${time.slice(2)}`
}

const sameDay = (s: PickerState): boolean => s.end === null || s.end === s.start

export function pickDay(state: PickerState, day: string): PickerState {
  if (!state.endOn) return { ...state, start: day }
  if (state.start !== null && state.pickingEnd) {
    // 시작보다 앞을 누르면 서로 바꾼다
    return day < state.start ? { ...state, start: day, end: state.start, pickingEnd: false } : { ...state, end: day, pickingEnd: false }
  }
  // 첫 클릭(또는 둘 다 정해진 뒤의 클릭)은 새 시작 — 끝은 다시 고른다
  return { ...state, start: day, end: day, pickingEnd: true }
}

export function setEndOn(state: PickerState, on: boolean): PickerState {
  if (!on) return { ...state, endOn: false, pickingEnd: false }
  const kept = state.start !== null && state.end !== null && state.end >= state.start ? state.end : null
  const end = kept ?? state.start
  const next = { ...state, endOn: true, end, pickingEnd: state.start !== null && end === state.start }
  return next.timeOn && next.endTime === '' ? { ...next, endTime: hourAfter(next.startTime, sameDay(next)) } : next
}

/** @param now 보는 사람의 지금 `HH:mm` — 처음 켜면 시작은 다음 정시, 끝은 한 시간 뒤. */
export function setTimeOn(state: PickerState, on: boolean, now: string): PickerState {
  if (!on) return { ...state, timeOn: false }
  const startTime = state.startTime || `${pad((Number(now.slice(0, 2)) + 1) % 24)}:00`
  return { ...state, timeOn: true, startTime, endTime: state.endTime || hourAfter(startTime, sameDay(state)) }
}

/** 읽은 글을 초안에 넣는다 — 시각만 쳤으면 지금 초안의 날(없으면 오늘)의 시각이고, 그 밖은 값 전체를 갈아 끼운다. */
export function applyRead(state: PickerState, read: ReadDate, today: string): PickerState {
  const start = read.start.day ?? state.start ?? today
  if (read.start.day === null && read.end === null) {
    const next = { ...state, start, timeOn: true, startTime: read.start.time!, pickingEnd: false }
    return next.endTime === '' ? { ...next, endTime: hourAfter(next.startTime, sameDay(next)) } : next
  }
  return {
    ...state,
    start,
    timeOn: read.start.time !== null,
    startTime: read.start.time ?? state.startTime,
    ...(read.end === null ? { endOn: false } : { endOn: true, end: read.end.day ?? start, endTime: read.end.time ?? state.endTime }),
    pickingEnd: false,
  }
}

/** 저장될 끝의 날 — 꺼 두었거나, 시각 없이 시작과 같은 날이면 없다. */
const savedEnd = (s: PickerState): string | null => (s.endOn && s.end !== null && (s.timeOn || s.end !== s.start) ? s.end : null)

/** 글 칸에 적는 글. */
export function pickerText(state: PickerState): string {
  if (state.start === null) return ''
  const one = (day: string, time: string): string => (state.timeOn && time !== '' ? `${day} ${time}` : day)
  const end = savedEnd(state)
  return end === null ? one(state.start, state.startTime) : `${one(state.start, state.startTime)} → ${one(end, state.endTime)}`
}

const WEEKDAYS = '일월화수목금토'

/** `10월 16일 (금)` — 올해가 아니면 해를 붙인다. */
function dayLine(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]
  return `${day.slice(0, 4) === today.slice(0, 4) ? '' : `${y}년 `}${m}월 ${d}일 (${weekday})`
}

function timeLine(time: string): string {
  if (time === '') return ''
  const hour = Number(time.slice(0, 2))
  return ` ${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}:${time.slice(3)}`
}

/** 친 글을 읽은 뜻 — "10월 16일 (금) 오후 3:00". */
export function pickerMeaning(state: PickerState, today: string): string {
  if (state.start === null) return '비움'
  const one = (day: string, time: string): string => `${dayLine(day, today)}${state.timeOn ? timeLine(time) : ''}`
  const end = savedEnd(state)
  return end === null ? one(state.start, state.startTime) : `${one(state.start, state.startTime)} → ${one(end, state.endTime)}`
}

const fingerprint = (s: PickerState): string => {
  const end = savedEnd(s)
  return JSON.stringify([s.start, end, s.timeOn, s.timeOn ? [s.startTime, end === null ? '' : s.endTime, s.zone] : null])
}

export type PickerResult =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'value'; readonly date: DateValue | null }
  | { readonly kind: 'error'; readonly message: string }

/** 저장할 것. `initial` 은 열 때의 초안 · `original` 은 그때의 값(초를 지킨다). */
export function pickerResult(initial: PickerState, state: PickerState, original: DateValue | null): PickerResult {
  if (fingerprint(initial) === fingerprint(state)) return { kind: 'unchanged' }
  if (state.start === null) return { kind: 'value', date: null }
  const end = savedEnd(state)
  if (state.timeOn && (state.startTime === '' || (end !== null && state.endTime === ''))) return { kind: 'error', message: '시각을 입력하세요' }
  const stamp = (day: string, time: string, before: string | null | undefined): string => {
    if (!state.timeOn) return day
    const seconds = before?.startsWith(`${day}T${time}`) ? /^.{16}(:\d{2}(?:\.\d+)?)/.exec(before)?.[1] : undefined
    return zonedIso(day, time, state.zone, seconds)
  }
  const date: DateValue = {
    start: stamp(state.start, state.startTime, original?.start),
    ...(end === null ? {} : { end: stamp(end, state.endTime, original?.end) }),
    ...(state.timeOn ? { time_zone: state.zone } : {}),
  }
  const issues = validateDateObject(date as unknown as Record<string, unknown>, 'date')
  return issues.length === 0 ? { kind: 'value', date } : { kind: 'error', message: issues[0]!.message }
}

/** 달력 격자에서 키가 가리키는 날 — 격자의 키가 아니면 null. */
export function calendarKey(day: string, key: string, weekStart: WeekDay): string | null {
  switch (key) {
    case 'ArrowLeft':
      return addDays(day, -1)
    case 'ArrowRight':
      return addDays(day, 1)
    case 'ArrowUp':
      return addDays(day, -7)
    case 'ArrowDown':
      return addDays(day, 7)
    case 'Home':
      return weekStartOf(day, weekStart)
    case 'End':
      return addDays(weekStartOf(day, weekStart), 6)
    case 'PageUp':
      return inMonth(day, shiftMonth(day.slice(0, 7), -1))
    case 'PageDown':
      return inMonth(day, shiftMonth(day.slice(0, 7), 1))
    default:
      return null
  }
}

/** 그 달의 같은 날 — 없으면 그 달의 끝. */
export function inMonth(day: string, month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${pad(Math.min(Number(day.slice(8, 10)), last))}`
}
