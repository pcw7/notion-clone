/**
 * AI DB 시험의 "아무도 안 쓴 먼 날" — 하루 카운터(`ai_daily_usage`)는 앱 전체의 것이다.
 *
 * DB 는 판마다 비우지 않는다. 그래서 무작위로 고른 먼 날이 지난 판이 이미 쓴 날과 겹치면 처음 센 값이 0 이
 * 아니다(`1 !== 0`) — 날 수가 쌓일수록 확률이 는다. 여기서는 고른 날의 줄을 **먼저 넣어 차지**하고(`ON CONFLICT DO
 * NOTHING` 이 비었을 때만 한 줄을 돌려준다) 이미 줄이 있으면 다른 날을 다시 고른다. 차지가 원자적이라 시험 파일을
 * 병렬로 돌려도 같은 날을 둘이 가져가지 않는다. 차지한 줄은 `responses = 0` 이라 예약이 그대로 이어 쓴다.
 *
 * 시험이 읽는 것은 날 카운터뿐이다 — `ai_usage` 원장은 시험마다 새 워크스페이스에 쌓여 날로 겹치지 않는다.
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
}

const MAX_ATTEMPTS = 200

const pick = (n: number): number => Math.floor(Math.random() * n)

/** 겹치지 않는 먼 UTC 날의 10:00(기본) — 그날의 카운터 줄은 이 호출이 막 만들었다(0). */
export async function freshAiDay(options: FreshAiDayOptions = {}): Promise<Date> {
  const [fromYear, toYear] = options.years ?? [2200, 2899]
  const hour = options.hour ?? 10
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const at = new Date(
      Date.UTC(fromYear + pick(toYear - fromYear + 1), options.month ?? pick(12), options.day ?? 1 + pick(28), hour),
    )
    const claimed = await query<{ day: string }>(
      `INSERT INTO ai_daily_usage (day, responses) VALUES ($1::date, 0) ON CONFLICT (day) DO NOTHING RETURNING day`,
      [at.toISOString().slice(0, 10)],
    )
    if (claimed.length === 1) return at
  }
  throw new Error(`freshAiDay: ${MAX_ATTEMPTS}번 골라도 비어 있는 날이 없다(${JSON.stringify(options)}) — 범위를 넓히거나 ai_daily_usage 의 먼 날을 정리한다`)
}
