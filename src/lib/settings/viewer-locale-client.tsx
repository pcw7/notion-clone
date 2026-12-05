'use client'

/**
 * 보는 사람의 시간대 · 주 시작 — 클라이언트의 한 곳 (언어와 지역 트랙 LR-2 · 정본 §3.1 [보강 LR-1] 화면)
 *
 * 서버가 워크스페이스 레이아웃에서 계정 설정(`account.time_zone` · `account.week_start`)을 읽어 `ViewerLocaleProvider` 로 내려준다. 클라이언트의
 * 시각 · 날 계산은 모두 이 훅으로 푼다 — `Intl...resolvedOptions().timeZone` 을 직접 부르지 않는다.
 *
 *   시간대 = 계정 설정(이름) > 기기(브라우저) > UTC     (서버와 같은 순서 — `resolveClientTimeZone`)
 *   주 시작 = 뷰가 명시한 값 > 계정 설정 > 그 자리의 기본값  (`resolveWeekStart`)
 *
 * 설정을 바꾸면 설정 화면이 `router.refresh()` 를 부르고, 레이아웃이 새 값을 다시 내려준다 — 새로 고침 없이 반영된다.
 */

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'

import { browserTimeZone } from '../analytics/time-zone'
import { resolveClientTimeZone } from './time-zone'
import { resolveWeekStart, type WeekDay, type WeekStartSetting } from './week-start'

/** `timeZone` — `'auto'` 이거나 IANA 이름. */
export type ViewerLocaleValue = { readonly timeZone: string; readonly weekStart: WeekStartSetting }

const AUTO: ViewerLocaleValue = { timeZone: 'auto', weekStart: 'auto' }
const ViewerLocaleContext = createContext<ViewerLocaleValue>(AUTO)

export function ViewerLocaleProvider({ timeZone, weekStart, children }: { timeZone: string; weekStart: WeekStartSetting; children: ReactNode }) {
  return <ViewerLocaleContext.Provider value={{ timeZone, weekStart }}>{children}</ViewerLocaleContext.Provider>
}

/** 계정 설정의 시간대(`auto` 이거나 이름) — 화면이 "자동(지금 기기: …)" 을 말할 때. */
export function useViewerTimeZoneSetting(): string {
  return useContext(ViewerLocaleContext).timeZone
}

/**
 * 보는 사람의 시간대 — 설정의 이름 > 기기 > UTC. 렌더에서 글자로 찍으면 서버 렌더와 어긋날 수 있다(서버는 기기를 모른다) — 그런 자리는
 * `useViewerTimeZoneAfterMount` 를 쓴다. 이벤트 · 효과(요청을 보낼 때)에서는 이 값이 늘 맞다.
 */
export function useViewerTimeZone(): string {
  return resolveClientTimeZone(useContext(ViewerLocaleContext).timeZone, browserTimeZone())
}

const subscribeNothing = () => () => {}
const noServerZone = () => null

/** 기기의 시간대 — 서버 렌더 · 하이드레이션 동안은 null, 마운트 뒤 값. */
export function useDeviceTimeZoneAfterMount(): string | null {
  return useSyncExternalStore(subscribeNothing, browserTimeZone, noServerZone)
}

/**
 * `useViewerTimeZone` 의 하이드레이션 안전판 — 설정이 이름이면 서버도 아는 값이라 바로, `auto` 면 기기를 아는 마운트 뒤에야 값이 선다(그 전은
 * null). 렌더가 시각을 글자로 찍는 칸이 쓴다.
 */
export function useViewerTimeZoneAfterMount(): string | null {
  const setting = useContext(ViewerLocaleContext).timeZone
  const device = useDeviceTimeZoneAfterMount()
  if (setting !== 'auto') return resolveClientTimeZone(setting, device)
  return device === null ? null : resolveClientTimeZone(setting, device)
}

/** 계정 설정의 주 시작(`auto` · `sunday` · `monday`). */
export function useViewerWeekStartSetting(): WeekStartSetting {
  return useContext(ViewerLocaleContext).weekStart
}

/** 주 시작 — 뷰가 명시한 값(있으면) > 계정 설정 > 그 자리의 기본값. */
export function useViewerWeekStart(explicit: WeekDay | null | undefined, fallback: WeekDay): WeekDay {
  return resolveWeekStart(explicit, useContext(ViewerLocaleContext).weekStart, fallback)
}
