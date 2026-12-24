'use client'

/**
 * 날짜 칸의 상대 표기(DF-1)가 쓰는 오늘. 서버 렌더와 하이드레이션 동안은 서버가 셈한 오늘(`ViewerTodayProvider` — 두 화면이 같은 글),
 * 그 뒤로는 보는 사람의 시간대의 지금 날이고 자정을 넘기면 따라간다. 맥락이 없는 화면(본문 안의 표 — 브라우저에서만 선다)은 바로 지금 날이다.
 */

import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react'

import { todayIn } from '@/lib/database/date-group'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'

const ViewerTodayContext = createContext<string | null>(null)

export function ViewerTodayProvider({ today, children }: { today: string; children?: ReactNode }) {
  return createElement(ViewerTodayContext, { value: today }, children)
}

const clockListeners = new Set<() => void>()
let clockTimer: ReturnType<typeof setInterval> | null = null
const tick = () => clockListeners.forEach((listener) => listener())

/** 칸이 몇 개든 타이머는 하나다. */
function subscribeClock(listener: () => void): () => void {
  clockListeners.add(listener)
  if (clockTimer === null) {
    clockTimer = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
  }
  return () => {
    clockListeners.delete(listener)
    if (clockListeners.size > 0 || clockTimer === null) return
    clearInterval(clockTimer)
    clockTimer = null
    document.removeEventListener('visibilitychange', tick)
  }
}

const subscribeNever = () => () => {}

/** `wanted` 가 아니면(상대 표기가 아니다) 셈도 구독도 하지 않고 null. */
export function useViewerTodayValue(wanted: boolean): string | null {
  const zone = useViewerTimeZone()
  const server = useContext(ViewerTodayContext)
  return useSyncExternalStore(
    wanted ? subscribeClock : subscribeNever,
    () => (wanted ? todayIn(zone) : null),
    () => (wanted ? server : null),
  )
}
