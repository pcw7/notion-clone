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

export function dateMentionCandidates(query: string, today: string): DateCandidate[] {
  const q = query.replace(/\s+/g, '').toLowerCase()
  if (q === '') return []
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))

  const make = (start: string | null): DateCandidate[] => (start === null ? [] : [{ label: dateLabel(start, today), start }])

  // 말 — 앞부분 일치. 같은 날은 한 번(`오늘` 과 `today`).
  const byWord: DateCandidate[] = []
  for (const { word, offset } of WORDS) {
    if (!word.startsWith(q)) continue
    const start = addDays(today, offset)
    if (!byWord.some((c) => c.start === start)) byWord.push({ label: dateLabel(start, today), start })
  }
  if (byWord.length > 0) return byWord.slice(0, MAX_DATE_CANDIDATES)

  const full = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q)
  if (full !== null) return make(ymdOf(Number(full[1]), Number(full[2]), Number(full[3])))

  const monthDay = /^(\d{1,2})(?:[/.-]|월)(\d{1,2})일?$/.exec(q)
  if (monthDay !== null) return make(ymdOf(year, Number(monthDay[1]), Number(monthDay[2])))

  const dayOnly = /^(\d{1,2})일$/.exec(q)
  if (dayOnly !== null) return make(ymdOf(year, month, Number(dayOnly[1])))

  return []
}
