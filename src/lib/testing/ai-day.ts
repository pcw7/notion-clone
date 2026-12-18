/**
 * AI DB 시험의 "아무도 안 쓴 먼 날" — 하루 카운터(`ai_daily_usage`)는 앱 전체의 것이다.
 *
 * DB 는 판마다 비우지 않는다. 그래서 무작위로 고른 먼 날이 지난 판이 이미 쓴 날과 겹치면 처음 센 값이 0 이
 * 아니다(`1 !== 0`) — 날 수가 쌓일수록 확률이 는다. 여기서는 고른 날의 줄을 **먼저 넣어 차지**하고(`ON CONFLICT DO
 * NOTHING` 이 비었을 때만 한 줄을 돌려준다) 이미 줄이 있으면 다른 날을 다시 고른다. 차지가 원자적이라 시험 파일을
 * 병렬로 돌려도 같은 날을 둘이 가져가지 않는다. 차지한 줄은 `responses = 0` 이라 예약이 그대로 이어 쓴다.
 *
 * 시험이 읽는 것은 날 카운터뿐이다 — `ai_usage` 원장은 시험마다 새 워크스페이스에 쌓여 날로 겹치지 않는다.
 *
 * **고른 날 말고 다른 날의 칸도 읽는 시험**(어제 예약한 것이 오늘 실패하면 어제의 자리를 돌려준다)은 그 날도 차지해야 한다 —
 * `previousDays`. 고른 날만 차지하면 "어제" 가 지난 판이 쓴 날과 겹쳐 `2 !== 1` 로 떨어진다(FX-18 · 2026-12-18 하루에 두 번).
 */

import { query } from '../db/pool.ts'

export type FreshAiDayOptions = {
  /** 고르는 해의 범위(포함 · 앞 · 뒤). 기본 2200~2899. */
  years?: readonly [number, number]
  /** 달(0 = 1월)을 못 박는다. 없으면 무작위. */
  month?: number
  /** 그 달의 날(1~28)을 못 박는다. 없으면 무작위. */
  day?: number
  /** UTC 시(기본 10). */
  hour?: number
  /** 고른 날 **앞의** 이만큼의 날도 함께 비어 있어야 한다(차지한다) — 그 날 칸도 읽는 시험. 하나라도 이미 쓰였으면 다시 고른다. 기본 0. */
  previousDays?: number
}

const MAX_ATTEMPTS = 200
const DAY_MS = 24 * 60 * 60 * 1000

/** 그 날의 카운터 줄을 차지한다 — 비어 있었으면(이 호출이 막 만들었으면) true. */
async function claimDay(at: Date): Promise<boolean> {
  const claimed = await query<{ day: string }>(
    `INSERT INTO ai_daily_usage (day, responses) VALUES ($1::date, 0) ON CONFLICT (day) DO NOTHING RETURNING day`,
    [at.toISOString().slice(0, 10)],
  )
  return claimed.length === 1
}

const pick = (n: number): number => Math.floor(Math.random() * n)

/** 겹치지 않는 먼 UTC 날의 10:00(기본) — 그날의 카운터 줄은 이 호출이 막 만들었다(0). */
export async function freshAiDay(options: FreshAiDayOptions = {}): Promise<Date> {
  const [fromYear, toYear] = options.years ?? [2200, 2899]
  const hour = options.hour ?? 10
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const at = new Date(
      Date.UTC(fromYear + pick(toYear - fromYear + 1), options.month ?? pick(12), options.day ?? 1 + pick(28), hour),
    )
    if (!(await claimDay(at))) continue
    // 앞의 날들도 — 하나라도 이미 쓰였으면 다시 고른다(차지한 줄은 responses = 0 이라 남아도 해가 없다)
    let previousFree = true
    for (let back = 1; back <= (options.previousDays ?? 0) && previousFree; back++) {
      previousFree = await claimDay(new Date(at.getTime() - back * DAY_MS))
    }
    if (previousFree) return at
  }
  throw new Error(`freshAiDay: ${MAX_ATTEMPTS}번 골라도 비어 있는 날이 없다(${JSON.stringify(options)}) — 범위를 넓히거나 ai_daily_usage 의 먼 날을 정리한다`)
}
