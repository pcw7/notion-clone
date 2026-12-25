/**
 * 성능 계측 — 본문 편집기의 신호와, 늦게 서는 수집기 (BD-7 · 10e-1b · F-12-18 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 끝 [보강] 성능 계측 ⑤
 *
 * 수집기(`perf-reporter.tsx` — 웹 바이탈 · 보내기)는 처음 받는 JS 에 싣지 않고 늦게 받는다. 본문 편집기는 이 파일만 부른다(작다 —
 * 수집기의 규칙은 타입만 가져온다). 먼저 온 신호는 모아 두었다가 수집기가 서면 넘긴다. 수집기는 **이 문서(페이지 읽기)에 하나**다.
 */

import type { PerfReporter } from './perf-reporter.ts'

export function createPerfSignals() {
  let reporter: PerfReporter | null = null
  let pendingStart = false
  let pendingReady: { now: number; pathname: string } | null = null
  return {
    /** 본문 편집기가 서기 시작했다. */
    started(): void {
      if (reporter !== null) reporter.editorStarted()
      else pendingStart = true
    },
    /** 본문 편집기를 쓸 수 있게 됐다 — 먼저 온 것은 첫 번째만 뜻이 있다(시각 · 주소도 그때의 것). */
    ready(now: number, pathname: string): void {
      if (reporter !== null) reporter.editorReady(now, pathname)
      else pendingReady ??= { now, pathname }
    },
    /** 수집기를 세운다 — 이미 있으면 그것. 처음 세울 때 먼저 온 신호를 넘긴다. */
    attach(create: () => PerfReporter): PerfReporter {
      if (reporter === null) {
        reporter = create()
        if (pendingStart) reporter.editorStarted()
        if (pendingReady !== null) reporter.editorReady(pendingReady.now, pendingReady.pathname)
        pendingStart = false
        pendingReady = null
      }
      return reporter
    },
    current(): PerfReporter | null {
      return reporter
    },
  }
}

const signals = createPerfSignals()

export function perfEditorStarted(): void {
  signals.started()
}

/** 읽기를 시작한 때부터의 밀리초로 남긴다. */
export function perfEditorReady(): void {
  signals.ready(performance.now(), location.pathname)
}

export const attachPerfReporter = signals.attach
export const currentPerfReporter = signals.current
