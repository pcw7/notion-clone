/**
 * `@` 메뉴의 날짜 후보(RM-1) — 친 글을 날짜로 읽는다 (순수 · DOM 없음 · 새 의존성 없음)
 *
 * 해석하는 꼴(공백은 무시한다):
 *   · 말 — `오늘` `내일` `어제` `today` `tomorrow` `yesterday` · **앞부분만 쳐도 맞는다**(`내` → 내일 · `to` → today · tomorrow)
 *   · `2026-12-25` (월 · 일은 한 자리도 된다) · `12/25` · `12-25` · `12.25` (올해) · `12월 25일` · `12월25` (올해) · `25일` (이번 달)
 *   · 그 달에 없는 날(2월 30일)은 거부한다 — 다음 달로 굴리지 않는다(`parseDate` 와 같은 규칙).
 * 못 읽으면 빈 배열. 후보는 최대 3개.
 *
 * `today` 는 **브라우저의 로컬 날짜**다(`localDateString`) — 이 함수는 시계를 보지 않는다(시험이 날짜를 줄 수 있게).
 * 멘션 메뉴는 공백에서 닫히므로(`mention-menu.ts`) 실제로 `12월 25일` 처럼 띄어 칠 수는 없다 — 붙여 친 `12월25일` 이 그 길이다.
 */

import { parseDate } from '../contracts/date-value.ts'
import { addDays, dateLabel } from './date-mention.ts'

export const MAX_DATE_CANDIDATES = 3

export type DateCandidate = {
  /** 목록에 보일 글자 — 칩의 라벨과 같은 규칙(`dateLabel`). */
  readonly label: string
  /** 넣을 날짜 `YYYY-MM-DD`. */
  readonly start: string
}

const WORDS: readonly { readonly word: string; readonly offset: number }[] = [
  { word: '오늘', offset: 0 },
  { word: '내일', offset: 1 },
  { word: '어제', offset: -1 },
  { word: 'today', offset: 0 },
  { word: 'tomorrow', offset: 1 },
  { word: 'yesterday', offset: -1 },
]

const pad = (n: number): string => String(n).padStart(2, '0')

/** 년 · 월 · 일이 실제 달력에 있으면 `YYYY-MM-DD`, 아니면 null. */
function ymdOf(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null
  const text = `${year}-${pad(month)}-${pad(day)}`
  return parseDate(text) === null ? null : text
}

/**
 * `@` 메뉴의 리마인더 후보(RM-2) — 쿼리가 `remind` · `reminder` · `리마인더` · `알림` 으로 시작하면 **뒤의 글을 날짜로 읽는다**(`dateMentionCandidates` 와
 * 같은 규칙). 메뉴가 공백에서 닫히므로 띄어 쓸 수 없다 — `remind내일` · `리마인더내일` · `알림12월25일` 꼴이다(앞머리와 날짜 사이의 `:` 는 받는다).
 * 후보는 리드 0 · 날짜만이다(오전 9시 — 서버의 `reminder_target_at`). 뒤가 비었거나 날짜가 아니면 빈 배열.
 */
const REMINDER_WORDS = ['reminder', 'remind', '리마인더', '알림'] as const

export function reminderMentionCandidates(query: string, today: string): DateCandidate[] {
  const q = query.replace(/\s+/g, '').toLowerCase()
  const word = REMINDER_WORDS.find((w) => q.startsWith(w))
  if (word === undefined) return []
  const rest = q.slice(word.length).replace(/^[:：]/, '')
  if (rest === '') return []
  return dateMentionCandidates(rest, today).map((c) => ({ label: `리마인더: ${c.label} 오전 9시`, start: c.start }))
}

export function dateMentionCandidates(query: string, today: string): DateCandidate[] {
  const q = query.replace(/\s+/g, '').toLowerCase()
  if (q === '') return []

  const make = (start: string | null): DateCandidate[] => (start === null ? [] : [{ label: dateLabel(start, today), start }])

  // 말 — 앞부분 일치. 같은 날은 한 번(`오늘` 과 `today`).
  const byWord: DateCandidate[] = []
  for (const { word, offset } of WORDS) {
    if (!word.startsWith(q)) continue
    const start = addDays(today, offset)
    if (!byWord.some((c) => c.start === start)) byWord.push({ label: dateLabel(start, today), start })
  }
  if (byWord.length > 0) return byWord.slice(0, MAX_DATE_CANDIDATES)

  return make(numericDay(q, today))
}

/**
 * 숫자로 적은 날(공백 없는 글) → `YYYY-MM-DD` · 읽지 못하면 null. 날짜 고르개의 글 읽기(DE-1 · `database/date-input.ts`)가 같이 쓴다.
 */
export function numericDay(q: string, today: string): string | null {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))

  const full = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q)
  if (full !== null) return ymdOf(Number(full[1]), Number(full[2]), Number(full[3]))

  const monthDay = /^(\d{1,2})(?:[/.-]|월)(\d{1,2})일?$/.exec(q)
  if (monthDay !== null) return ymdOf(year, Number(monthDay[1]), Number(monthDay[2]))

  const dayOnly = /^(\d{1,2})일$/.exec(q)
  if (dayOnly !== null) return ymdOf(year, month, Number(dayOnly[1]))

  return null
}
