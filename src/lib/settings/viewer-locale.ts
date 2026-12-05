/**
 * 보는 사람의 시간대 · 주 시작 — 해석 한 곳 (언어와 지역 트랙 LR-1 · 정본 §3.1 [보강 LR-1])
 *
 * 쿠키를 읽는 쪽(`time-zone-cookie.ts` — next/headers)과 나눠 둔 까닭: 이 모듈은 쿠키 값을 **인자로** 받으므로 DB 시험이 요청 없이 우선순위를
 * 본다. 우선순위의 진실은 두 곳이다 — 시간대는 `resolveTimeZone`(순수), 주 시작은 `resolveWeekStart`(순수). 여기는 설정을 읽어 그 둘에 넣는다.
 *
 *   시간대 = 계정 설정(이름) > 기기 쿠키 > UTC            (설정이 `auto` · 없음이면 쿠키)
 *   주 시작 = 뷰가 명시한 값 > 계정 설정 > 그 자리의 기본값
 *
 * 세션이 없는 길(공개 화면 등)은 `ctx` 가 null 이다 — 설정이 없으니 지금처럼 쿠키뿐이다.
 */

import { cache } from 'react'

import type { SessionContext } from '../auth/session-context.ts'
import { readViewerLocalePreferences, type ViewerLocalePreferences } from './settings.ts'
import { resolveTimeZone } from './time-zone.ts'
import { resolveWeekStart, type WeekDay, type WeekStartSetting } from './week-start.ts'

const AUTO: ViewerLocalePreferences = { timeZone: 'auto', weekStart: 'auto' }

/** 요청 하나에 한 번 — 같은 `ctx` 로 거듭 물어도 읽기는 한 번이다(React `cache`). */
const preferencesOf = cache((ctx: SessionContext): Promise<ViewerLocalePreferences> => readViewerLocalePreferences(ctx))

/** 이 사람의 지역 설정 — `ctx` 가 없으면 둘 다 `auto`. */
export async function viewerLocalePreferences(ctx: SessionContext | null | undefined): Promise<ViewerLocalePreferences> {
  return ctx === null || ctx === undefined ? AUTO : preferencesOf(ctx)
}

/** 보는 사람의 시간대 — 설정 > 쿠키 값(`cookie` — 이미 디코딩한 글자) > UTC. */
export async function resolveViewerTimeZoneWith(ctx: SessionContext | null | undefined, cookie: string | undefined): Promise<string> {
  return resolveTimeZone((await viewerLocalePreferences(ctx)).timeZone, cookie)
}

/** 보는 사람의 주 시작 설정(`auto` · `sunday` · `monday`). */
export async function viewerWeekStartSetting(ctx: SessionContext | null | undefined): Promise<WeekStartSetting> {
  return (await viewerLocalePreferences(ctx)).weekStart
}

/** 그 자리의 기본값 · 뷰의 명시값으로 주 시작을 정한다 — 순수 `resolveWeekStart` 에 설정을 읽어 넣는다. */
export async function viewerWeekStart(ctx: SessionContext | null | undefined, explicit: WeekDay | null | undefined, fallback: WeekDay): Promise<WeekDay> {
  return resolveWeekStart(explicit, await viewerWeekStartSetting(ctx), fallback)
}
