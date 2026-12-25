'use client'

/**
 * 성능 계측 — 워크스페이스 화면의 수집기 (플랫폼 잔여 10e-1b · F-12-18)
 *
 * 정본: 00-canonical-data-model.md §3.10 끝 [보강] 성능 계측 ⑤
 *
 * 규칙은 `perf-reporter.ts`(표본 · 모으기 · `editor_ready`)가 갖고, 여기는 브라우저의 길만 잇는다 — 웹 바이탈(`useReportWebVitals`) · 이동의
 * 종류(`PerformanceNavigationTiming`) · 시각(`performance.now()`) · 화면을 떠남(`visibilitychange` · `pagehide`) · 보내기(`sendBeacon`).
 *
 * **늦게 받는다(BD-7 · `perf-reporter-lazy.tsx`).** 본문 편집기가 먼저 보낸 신호는 `perf-signals.ts` 가 모아 두었다가 수집기가 서면 넘긴다.
 * `web-vitals` 는 지난 기록을 `buffered` 로 받으므로 늦게 붙어도 LCP · CLS · FCP · TTFB 가 온다.
 */

import { useEffect } from 'react'
import { useReportWebVitals } from 'next/web-vitals'

import { createPerfReporter } from '@/lib/perf/perf-reporter'
import { attachPerfReporter, currentPerfReporter } from '@/lib/perf/perf-signals'

function send(events: unknown[]): void {
  const body = JSON.stringify({ events })
  if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon('/api/perf', body)) return
  void fetch('/api/perf', { method: 'POST', body, keepalive: true }).catch(() => undefined)
}

/** 웹 바이탈 — 콜백은 바뀌지 않아야 한다(바뀌면 이미 받은 측정을 다시 받는다 · Next 문서). */
const onMetric = (metric: { name: string; value: number }): void => {
  currentPerfReporter()?.record(metric.name, metric.value, location.pathname)
}

export function PerfReporter({ sampleRate }: { sampleRate: number }) {
  // 수집기를 세우는 효과가 웹 바이탈의 효과보다 먼저 돈다(훅의 차례)
  useEffect(() => {
    const r = attachPerfReporter(() => {
      const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      return createPerfReporter({
        sampleRate,
        random: Math.random,
        navigation: entry?.type ? entry.type.replace('_', '-') : null,
        send,
      })
    })
    const leave = () => r.pageHidden(performance.now(), location.pathname)
    const hidden = () => {
      if (document.visibilityState === 'hidden') leave()
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', leave)
    }
  }, [sampleRate])
  useReportWebVitals(onMetric)
  return null
}
