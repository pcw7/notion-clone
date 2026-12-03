/**
 * 반복 템플릿의 글자 — 요약 · 다음 회차 · 멈춘 까닭 · 오류 (65번 트랙 RP-2 · F-08-04 · 순수 · 화면이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ⑧ ⑨
 *
 * 노션은 반복이 걸린 템플릿에 🔁 와 한 줄 요약을 보인다. 요약은 **규칙의 다섯 칸**에서 나온다(`repeat-rule.ts` — 매주의 요일 · 매월의 날 ·
 * 매년의 달과 날이 시작일에서 온다). 규칙의 계산(다음 회차)은 여기서 하지 않는다 — `repeat-rule.ts` 하나다. 이 모듈은 말만 짓는다.
 *
 *   매일 오전 9:00 · 3일마다 오후 6:30
 *   매주 월요일 오전 9:00 · 2주마다 월요일 오전 9:00
 *   매월 15일 오전 9:00 · 매월 31일(없는 달은 말일) 오전 9:00 — 29 · 30 · 31일은 그 날이 없는 달에 말일로 접힌다(규칙 ①)
 *   매년 3월 5일 오전 9:00 · 매년 2월 29일(평년은 2월 28일) 오전 9:00
 *
 * 시각은 앱의 12시간 표기(`Intl` ko-KR — "오전 12:00" 이 자정 · "오후 12:00" 이 정오 · `history/format.ts` · `ask-client.ts` 와 같다).
 * 규칙의 시각은 **정한 사람의 시간대의 벽시계**다 — 보는 사람의 시간대가 다르면 요약 뒤에 그 시간대를 붙인다(같은 "오전 9:00" 이 다른 때다).
 */

// 타입만 — 이 모듈은 목록의 🔁 줄과 함께 첫 JS 에 실린다. 규칙 계산(벽시계 · 시간대)을 값으로 끌어오지 않는다(상한을 읽는 문구는
// `repeat-messages.ts` — 정하는 화면만 쓴다)
import type { RepeatFrequency, RepeatRule } from './repeat-rule.ts'
import type { RepeatPauseReason } from './template-repeat.ts'

/** 목록 · API 의 반복(규칙 다섯 칸 + 멈춘 까닭) — `GET …/templates` 의 `repeat` · `GET …/repeat` 의 앞부분. */
export type TemplateRepeatBriefJson = RepeatRule & { readonly pausedReason: RepeatPauseReason | null }

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const

/** 간격이 1 이면 "매…". */
export const REPEAT_FREQUENCY_LABEL: Readonly<Record<RepeatFrequency, string>> = { daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' }

/** 간격의 단위 — "N일마다 · N주마다 · N개월마다 · N년마다". */
export const REPEAT_INTERVAL_UNIT: Readonly<Record<RepeatFrequency, string>> = { daily: '일', weekly: '주', monthly: '개월', yearly: '년' }

const CLOCK = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })

/** `HH:MM`(24시간) → "오전 9:00" · "오후 3:30" · "오전 12:00"(자정). 모양이 틀리면 그대로. */
export function repeatClockText(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time)
  if (m === null) return time
  return CLOCK.format(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])))
}

type Ymd = { readonly y: number; readonly mo: number; readonly d: number; readonly weekday: string }

/** `YYYY-MM-DD` → 날과 요일(모양이 틀리면 null — 입력 중인 초안). */
function ymdOf(date: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (m === null) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const at = new Date(Date.UTC(y, mo - 1, d))
  if (at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return null
  return { y, mo, d, weekday: WEEKDAY[at.getUTCDay()] }
}

/** 간격 — "매주" · "2주마다". */
function everyText(frequency: RepeatFrequency, interval: number): string {
  return interval > 1 ? `${interval}${REPEAT_INTERVAL_UNIT[frequency]}마다` : REPEAT_FREQUENCY_LABEL[frequency]
}

/**
 * 한 줄 요약 — "매주 월요일 오전 9:00"(머리말의 표). `viewerTimeZone` 을 주고 그것이 규칙의 시간대와 다르면 " · Asia/Seoul" 처럼 붙인다.
 * 시작일이 아직 날이 아니면(입력 중) 날 없이 "매주 오전 9:00".
 */
export function repeatSummary(
  rule: Pick<RepeatRule, 'frequency' | 'interval' | 'startDate' | 'time'> & { readonly timeZone?: string },
  viewerTimeZone?: string,
): string {
  const every = everyText(rule.frequency, rule.interval)
  const clock = repeatClockText(rule.time)
  const day = ymdOf(rule.startDate)
  const zone = rule.timeZone !== undefined && viewerTimeZone !== undefined && rule.timeZone !== viewerTimeZone ? ` · ${rule.timeZone}` : ''
  if (day === null) return `${every} ${clock}${zone}`
  switch (rule.frequency) {
    case 'daily':
      return `${every} ${clock}${zone}`
    case 'weekly':
      return `${every} ${day.weekday}요일 ${clock}${zone}`
    case 'monthly':
      return `${every} ${day.d}일${day.d > 28 ? '(없는 달은 말일)' : ''} ${clock}${zone}`
    case 'yearly':
      return `${every} ${day.mo}월 ${day.d}일${day.mo === 2 && day.d === 29 ? '(평년은 2월 28일)' : ''} ${clock}${zone}`
  }
}

/** 회차 하나 — "12월 8일 (월) 오전 9:00". 올해(`thisYear` — 그 시간대의 해)가 아니면 해를 앞에 붙인다. */
export function occurrenceText(o: { readonly date: string; readonly time: string }, thisYear: number): string {
  const day = ymdOf(o.date)
  if (day === null) return `${o.date} ${repeatClockText(o.time)}`
  return `${day.y === thisYear ? '' : `${day.y}년 `}${day.mo}월 ${day.d}일 (${day.weekday}) ${repeatClockText(o.time)}`
}

/** "다음: 12월 8일 (월) 오전 9:00 · 12월 15일 (월) 오전 9:00 · …" — 없으면 빈 글. */
export function upcomingText(list: readonly { readonly date: string; readonly time: string }[], thisYear: number): string {
  return list.length === 0 ? '' : `다음: ${list.map((o) => occurrenceText(o, thisYear)).join(' · ')}`
}

/** 멈춘 까닭(정본 ⑧) — 워커가 멈춘다. 다시 정하면 풀린다. */
export const REPEAT_PAUSE_TEXT: Readonly<Record<RepeatPauseReason, string>> = {
  creator_left: '정한 사람이 워크스페이스를 떠났습니다',
  no_permission: '정한 사람에게 이 표에 행을 만들 권한이 없습니다',
  template_broken: '템플릿을 복제할 수 없습니다',
  failing: '여러 번 연달아 실패했습니다',
}

export const REPEAT_RESUME_HINT = '다시 정하면 이어집니다'

/** "멈춤 — 정한 사람이 워크스페이스를 떠났습니다. 다시 정하면 이어집니다." */
export function repeatPausedText(reason: RepeatPauseReason): string {
  return `멈춤 — ${REPEAT_PAUSE_TEXT[reason]}. ${REPEAT_RESUME_HINT}.`
}
