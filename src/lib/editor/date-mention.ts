/**
 * 본문의 날짜 멘션(RM-1 · F-01-19 · 정본 §3.8 [보강 RM-1]) — 읽기 · 라벨 · 로컬 날짜 (DOM 없음)
 *
 * 노드의 attr 은 노션 API 모양이다: `mention: { type: 'date', date: { start, end, time_zone } }` · `plainText` = `start`(범위면 `start → end`).
 * 사람 · 페이지 멘션과 달리 날짜는 **값 자체가 내용**이라 `plainText` 를 저장한다(익스포트 · 검색 · AI 읽기가 그대로 글자를 얻는다).
 *
 * **라벨은 그리는 쪽이 만든다** — 서버에 묻지 않는다. 오늘 · 내일 · 어제는 보는 사람의 "오늘" 기준이라 저장하지 않는다(내일 열면 어제가 된다).
 * 공개 페이지는 보는 사람마다 "오늘" 이 다르므로 절대 날짜로 그린다(`today` 를 `null` 로).
 *
 * 이 칩을 만드는 것은 날짜뿐이다(`YYYY-MM-DD` · `end` · `time_zone` 은 `null`). 읽는 쪽은 시각 · 범위가 든 값(API 로 들어올 수 있다)도 받아 그린다.
 */

import { datePlainText, parseDate } from '../contracts/date-value.ts'
import { leadsFor } from '../database/reminder-leads.ts'
import { asRecord, asString } from './attr-read.ts'

export type DateMention = {
  readonly start: string
  readonly end: string | null
  readonly timeZone: string | null
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})/
const TIME = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/

/**
 * 멘션 attr 에서 날짜를 읽는다 — 날짜 멘션이 아니거나 `start` 가 날짜가 아니면 null. **던지지 않는다**(적대적 attr · AT-1).
 * `end` 가 망가졌으면 없는 것으로 읽는다(읽기는 관대하게 — 그릴 수 있는 만큼 그린다).
 */
export function readDateMention(attrs: unknown): DateMention | null {
  const m = asRecord(attrs)
  if (m.type !== 'date') return null
  const d = asRecord(m.date)
  const start = asString(d.start)
  if (start === '' || start.length > 40 || parseDate(start) === null) return null
  const rawEnd = asString(d.end)
  const end = rawEnd !== '' && rawEnd.length <= 40 && parseDate(rawEnd) !== null ? rawEnd : null
  const tz = asString(d.time_zone)
  return { start, end, timeZone: tz === '' ? null : tz.slice(0, 64) }
}

/**
 * 칩의 리마인더(RM-2 · 정본 §3.8 [보강 RM-2]) — 노드의 **별도 attr** `reminder`(`mention.date` 는 API 모양 그대로다). id 는 없다:
 * 복사 · 붙여넣기가 id 를 겹치게 하고, 참여자가 남의 리마인더 id 를 적을 수 있다. 행은 투영이 (블록 · 날짜 · 리드 · 타임존) 집합으로 맞춘다.
 */
export type ChipReminder = { readonly lead_minutes: number; readonly time_zone: string }

/** IANA 이름의 모양(`Asia/Seoul` · `America/Argentina/Buenos_Aires` · `Etc/GMT+9`) — 아는 이름인지는 서버 함수가 본다(모르면 물러난다). */
const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/

/**
 * attr 에서 리마인더를 읽는다 — 정규형(`{ lead_minutes, time_zone }` 두 키만)이거나 null. **던지지 않는다**(적대적 attr · AT-1).
 * 리드는 그 날짜 값의 모양에 맞는 목록(`leadsFor` — 날짜만 0 · 1440 · 2880 · 10080 / 시각 0 · 5 · 10 · 15 · 30 · 60 · 120 · 1440)에서만 받는다.
 * `start` 가 null 이면(날짜 멘션이 아니다 · 망가졌다) 항상 null — 정규화가 그런 attr 을 지운다.
 */
export function readChipReminder(raw: unknown, start: string | null): ChipReminder | null {
  if (start === null) return null
  const r = asRecord(raw)
  const lead = r.lead_minutes
  const zone = r.time_zone
  if (typeof lead !== 'number' || !Number.isInteger(lead) || !leadsFor(start).includes(lead)) return null
  if (typeof zone !== 'string' || !TIME_ZONE_SHAPE.test(zone)) return null
  return { lead_minutes: lead, time_zone: zone }
}

/** 이 브라우저의 IANA 타임존 — 못 읽거나 모양이 아니면 `UTC`. 리마인더를 건 사람의 것이다(값에 타임존이 없을 때 날짜를 읽는 기준). */
export function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof zone === 'string' && TIME_ZONE_SHAPE.test(zone) ? zone : 'UTC'
  } catch {
    return 'UTC'
  }
}

/** 노드(멘션 attr 둘)의 리마인더 — 날짜 멘션이 아니면 null. */
export function chipReminderOf(attrs: { readonly mention?: unknown; readonly reminder?: unknown }): ChipReminder | null {
  const date = readDateMention(attrs.mention)
  return date === null ? null : readChipReminder(attrs.reminder, date.start)
}

/**
 * 칩의 날짜(+리드를 뺀 시각)가 지났는가 — 화면의 흐림 · 빨강(`data-reminder-past`)이 쓴다(클라이언트 계산 · 표를 읽지 않는다).
 * 날짜만이면 그날 09:00 을 기준으로 한다(서버의 `reminder_target_at` 과 같다). 어림이다 — 시각의 타임존은 값의 것 → 리마인더의 것 순서.
 */
export function chipReminderPast(date: DateMention, reminder: ChipReminder, now: Date = new Date()): boolean {
  const target = reminderTargetMs(date, reminder)
  return target === null ? false : target - reminder.lead_minutes * 60_000 <= now.getTime()
}

function reminderTargetMs(date: DateMention, reminder: ChipReminder): number | null {
  const start = date.start
  if (/(Z|[+-]\d{2}:\d{2})$/.test(start)) {
    const t = new Date(start).getTime()
    return Number.isNaN(t) ? null : t
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(start)
  if (m === null) return null
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] === undefined ? 9 : Number(m[4]), m[5] === undefined ? 0 : Number(m[5]))
  const zone = date.timeZone ?? reminder.time_zone
  return wall - zoneOffsetMs(wall, zone)
}

/** 그 시각(벽시계를 UTC 로 읽은 값)에 `zone` 이 UTC 보다 앞선 만큼(ms) — 모르는 이름이면 0. */
function zoneOffsetMs(wallAsUtc: number, zone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(wallAsUtc))
    const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
    return asUtc - wallAsUtc
  } catch {
    return 0
  }
}

/** 노드가 저장할 `mention` attr — 날짜만(`end` · `time_zone` 은 null). */
export function dateMentionAttr(start: string): { type: 'date'; date: { start: string; end: null; time_zone: null } } {
  return { type: 'date', date: { start, end: null, time_zone: null } }
}

/** 노드가 저장할 `plainText` — 계약의 `plain_text` 규칙과 같다(`datePlainText`). */
export function dateMentionPlainText(date: DateMention): string {
  return datePlainText(date.start, date.end)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * 브라우저의 **로컬** 날짜 `YYYY-MM-DD`. `toISOString()` 은 UTC 라 자정 근처에 하루 어긋난다(한국은 UTC+9 — 오전 9시 전에 어제가 된다).
 */
export function localDateString(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** `YYYY-MM-DD` 에 `days` 일을 더한다(음수 가능) — 달력으로 센다(UTC 로 굴려 서머타임에 흔들리지 않는다). */
export function addDays(ymd: string, days: number): string {
  const m = YMD.exec(ymd)
  if (m === null) return ymd
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** 하루의 글자 — `12월 25일`(`withYear` 거짓) · `2027년 1월 3일`(참). */
function dayText(ymd: string, withYear: boolean): string {
  const m = YMD.exec(ymd)
  if (m === null) return ymd
  const md = `${Number(m[2])}월 ${Number(m[3])}일`
  return withYear ? `${Number(m[1])}년 ${md}` : md
}

function timeText(value: string): string {
  const t = TIME.exec(value)
  return t === null ? '' : ` ${t[1]}:${t[2]}`
}

/** 오늘 · 내일 · 어제면 그 말, 아니면 null — 날짜 멘션과 날짜 칸의 상대 표기(DF-1)가 같이 쓴다. */
export function nearDayWord(day: string, today: string): '오늘' | '내일' | '어제' | null {
  if (day === today) return '오늘'
  if (day === addDays(today, 1)) return '내일'
  if (day === addDays(today, -1)) return '어제'
  return null
}

/**
 * 한 날짜의 라벨. `today`(로컬 `YYYY-MM-DD`)가 있으면 오늘 · 내일 · 어제는 그 말로, 올해는 `12월 25일`, 다른 해는 `2027년 1월 3일`.
 * `today` 가 `null` 이면 **절대 날짜**(`2026년 12월 25일`) — 공개 페이지(보는 사람의 오늘이 다르다). 시각이 든 값은 뒤에 `HH:mm`.
 */
export function dateLabel(value: string, today: string | null): string {
  const day = value.slice(0, 10)
  const time = timeText(value)
  const word = today === null ? null : nearDayWord(day, today)
  if (word !== null) return `${word}${time}`
  const sameYear = today !== null && day.slice(0, 4) === today.slice(0, 4)
  return `${dayText(day, !sameYear)}${time}`
}

/** 칩의 라벨 — 범위면 `시작 → 끝`. 앞의 `@` 는 붙이지 않는다(칩이 붙인다). */
export function dateMentionLabel(date: DateMention, today: string | null): string {
  const start = dateLabel(date.start, today)
  return date.end === null ? start : `${start} → ${dateLabel(date.end, today)}`
}

/**
 * 칩이 그릴 것 — 글자(앞에 `@`) · `title`(전체 날짜) · `data-date`(`start`의 날짜 부분). 망가진 attr 이면 던지지 않고 `plainText` 나 "날짜" 로 그린다
 * (`start` 는 null — 고르개를 열지 않는다). `today` 가 `null` 이면 절대 날짜.
 */
export function dateChip(
  attrs: unknown,
  plainText: unknown,
  today: string | null,
): { readonly text: string; readonly title: string | null; readonly start: string | null } {
  const date = readDateMention(attrs)
  if (date === null) {
    const fallback = asString(plainText).slice(0, 80)
    return { text: `@${fallback === '' ? '날짜' : fallback}`, title: null, start: null }
  }
  return { text: `@${dateMentionLabel(date, today)}`, title: dateMentionTitle(date), start: date.start.slice(0, 10) }
}

/**
 * 고르개에서 날짜를 바꾼 뒤의 값 — 시작의 시각 꼬리(`T09:00`)와 타임존은 그대로 두고 날짜만 바꾼다. 끝이 새 시작보다 앞서면 끝을 뗀다(거꾸로 된
 * 범위는 계약이 거부한다). `ymd` 가 날짜가 아니면 null.
 */
export function withNewStart(date: DateMention, ymd: string): DateMention | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || parseDate(ymd) === null) return null
  const tail = /^\d{4}-\d{2}-\d{2}(T.*)$/.exec(date.start)?.[1] ?? ''
  const end = date.end !== null && date.end.slice(0, 10) >= ymd ? date.end : null
  return { start: `${ymd}${tail}`, end, timeZone: date.timeZone }
}

/** 칩의 `title` — 전체 날짜(항상 절대 · 시각 · 타임존 포함). */
export function dateMentionTitle(date: DateMention): string {
  const full = (v: string): string => `${dayText(v.slice(0, 10), true)}${timeText(v)}`
  const range = date.end === null ? full(date.start) : `${full(date.start)} → ${full(date.end)}`
  return date.timeZone === null ? range : `${range} (${date.timeZone})`
}
