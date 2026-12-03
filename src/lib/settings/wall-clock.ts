/**
 * 시간대의 벽시계 ↔ UTC 순간 — 순수 · `Intl` 만(라이브러리 없음)
 *
 * AI 자동 채우기 에이전트의 예약(AF-4 · `ai/autofill-schedule.ts`)에서 떼어 냈다 — 반복 템플릿(RP-1 · `database/repeat-rule.ts`)이 같은 계산을
 * 한다. 두 벌이면 서머타임 규칙이 갈라진다.
 *
 *   · `wallAt` — 그 순간의 그 시간대 벽시계
 *   · `instantOf` — 그 시간대의 벽시계 → UTC 순간. **없는 시각**(봄에 건너뛰는 02:30)은 틈 **앞의 오프셋**으로 읽는다 — 틈의 길이만큼 뒤로
 *     밀린다(뉴욕 02:30 → 03:30 · RFC 5545 · Temporal 의 `compatible` 과 같다). **두 번 있는 시각**(가을)은 **앞의 것**이다.
 *   · `daysInMonth` — 그 달의 날 수(윤년 포함)
 *
 * 두 번 있는 시각을 찾을 때 오프셋을 **하루 앞 · 하루 뒤** 두 점에서 읽는다. 추측한 순간 한 점에서 읽으면 UTC 의 동쪽 시간대(베를린의 10월
 * 02:30 — 00:30Z 와 01:30Z)에서 뒤의 것만 찾았다(AF-4 의 첫 판 — RP-1 의 시험이 잡았다). 전환이 하루에 두 번 있는 시간대는 없다.
 */

/** 그 시간대의 벽시계(분까지). `mo` 는 1 ~ 12. */
export type Wall = { readonly y: number; readonly mo: number; readonly d: number; readonly h: number; readonly mi: number }

const DAY_MS = 24 * 60 * 60_000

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

/** 그 순간의 그 시간대 벽시계(초는 따로 준다 — 오프셋 계산이 쓴다). */
export function wallAt(ms: number, timeZone: string): Wall & { readonly s: number } {
  const parts: Record<string, number> = {}
  for (const p of formatterOf(timeZone).formatToParts(new Date(ms))) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  return { y: parts.year!, mo: parts.month!, d: parts.day!, h: parts.hour! % 24, mi: parts.minute!, s: parts.second! }
}

/** 그 순간에 그 시간대가 UTC 보다 앞선 밀리초(서울은 +9시간). */
function offsetAt(ms: number, timeZone: string): number {
  const w = wallAt(ms, timeZone)
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - (ms - (((ms % 1000) + 1000) % 1000))
}

/** 그 시간대의 벽시계 → UTC 순간(밀리초). 없는 시각은 틈 앞의 오프셋으로 · 두 번 있는 시각은 앞의 것(머리말). */
export function instantOf(w: Wall, timeZone: string): number {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi)
  const before = guess - offsetAt(guess - DAY_MS, timeZone)
  const after = guess - offsetAt(guess + DAY_MS, timeZone)
  const fits = (t: number) => {
    const at = wallAt(t, timeZone)
    return at.y === w.y && at.mo === w.mo && at.d === w.d && at.h === w.h && at.mi === w.mi
  }
  const hits = [before, after].filter(fits)
  if (hits.length > 0) return Math.min(...hits)
  // 틈(서머타임이 시작하는 밤) — 틈 앞의 오프셋으로 읽으면 틈의 길이만큼 뒤의 벽시계가 된다
  return before
}

/** 그 달의 날 수 — `mo` 는 1 ~ 12(2월은 윤년이면 29). */
export const daysInMonth = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate()
