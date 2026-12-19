'use client'

/**
 * 상대 날짜 그룹의 오늘을 보는 사람의 오늘에 맞춘다 (그룹 버킷 트랙 B-3 · 정본 [보강 B-3] ① · LR-2)
 *
 * 서버는 **계정 설정(이름) > 기기 쿠키 > UTC** 로 오늘을 셈한다(`readViewerToday`). 클라이언트는 같은 순서(설정 > 기기)로 푼 시간대의 오늘과
 * 서버의 오늘을 견준다 — 쿠키가 처음이거나(서버는 UTC 로 셈했다) 시간대가 바뀌었으면 다를 수 있고, 그때만 화면을 한 번 새로 받는다.
 * 쿠키는 "이 기기의 시간대" 라는 사실이라 설정과 상관없이 맞춰 둔다(계정이 이름이어도 쿠키는 기기의 것 · 판정은 서버의 한 곳이 이미 가른다).
 * 자식의 효과가 부모(레이아웃의 `TimeZoneCookie`)보다 먼저 돌므로 쿠키도 여기서 쓴다. 한 번만 — 쿠키가 막힌 브라우저에서 서버는 늘 UTC 라
 * 계속 다르다.
 */

import { useEffect, useRef } from 'react'
import { useScreenRouter as useRouter } from './screen-router'

import { browserTimeZone } from '@/lib/analytics/time-zone'
import { todayIn } from '@/lib/database/date-group'
import { timeZoneCookie, timeZoneFromCookieHeader } from '@/lib/settings/time-zone'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'

/** `serverToday` — 그룹 결과가 실은 서버의 오늘(상대 날짜로 묶었을 때만 · 그 밖은 null 이라 아무것도 하지 않는다). */
export function useViewerToday(serverToday: string | null | undefined): void {
  const router = useRouter()
  const refreshed = useRef(false)
  const zone = useViewerTimeZone()
  useEffect(() => {
    if (!serverToday || refreshed.current) return
    const device = browserTimeZone()
    if (timeZoneFromCookieHeader(document.cookie) !== device) document.cookie = timeZoneCookie(device)
    if (todayIn(zone) === serverToday) return
    refreshed.current = true
    router.refresh()
  }, [serverToday, router, zone])
}
