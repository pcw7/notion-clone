/**
 * 보는 사람의 시간대 · 오늘 — 계정 설정 > 요청의 쿠키 > UTC (그룹 버킷 트랙 B-3 · 언어와 지역 트랙 LR-1 · 정본 [보강 LR-1])
 *
 * 쿠키는 기기의 것이다(쓰는 것은 브라우저 — `time-zone.ts` 머리말). 계정 설정 `account.time_zone` 이 이름이면 그것이 기기보다 이긴다 — 해석은
 * `viewer-locale.ts` 한 곳이고 여기는 쿠키를 읽어 넘길 뿐이다. `ctx` 를 주지 않는 길(공개 화면 등 세션이 없는 곳)은 지금처럼 쿠키뿐이다.
 * next/headers 의 cookies() 는 요청 컨텍스트 안에서만 동작한다 — 서버 컴포넌트 · 라우트에서만 import 한다.
 */

import { cookies } from 'next/headers'

import type { SessionContext } from '../auth/session-context.ts'
import { todayIn } from '../database/date-group.ts'
import { TIME_ZONE_COOKIE } from './time-zone.ts'
import { resolveViewerTimeZoneWith } from './viewer-locale.ts'

/** 보는 사람의 시간대(A-1 · LR-1) — 설정 > 쿠키 > UTC. 자동화 · 리마인더를 저장할 때 그 사람의 날로 판정하려고 적는다. */
export async function resolveViewerTimeZone(ctx?: SessionContext | null): Promise<string> {
  const jar = await cookies()
  const raw = jar.get(TIME_ZONE_COOKIE)?.value
  return resolveViewerTimeZoneWith(ctx, raw === undefined ? undefined : safeDecode(raw))
}

/** 이전 이름 — `resolveViewerTimeZone` 과 같다. */
export const readViewerTimeZone = resolveViewerTimeZone

/** 보는 사람의 시간대의 오늘(`YYYY-MM-DD`) — 설정 > 쿠키 > UTC 의 오늘. */
export async function readViewerToday(ctx?: SessionContext | null): Promise<string> {
  return todayIn(await resolveViewerTimeZone(ctx))
}

function safeDecode(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw)
  } catch {
    return undefined
  }
}
