'use client'

/**
 * 성능 수집기의 껍데기 (BD-7) — 수집기(`next/web-vitals` 포함 ≈ 4KB)를 처음 받는 JS 에서 뺀다. 표본 비율이 0 이면 받지도 않는다.
 * 받지 못하면 조용히 재지 않는다(계측이 화면을 오류로 만들지 않는다).
 */

import dynamic from 'next/dynamic'

const Reporter = dynamic(
  () =>
    import('./perf-reporter').then(
      (m) => m.PerfReporter,
      () => () => null,
    ),
  { ssr: false },
)

export function PerfReporterLazy({ sampleRate }: { sampleRate: number }) {
  return sampleRate > 0 ? <Reporter sampleRate={sampleRate} /> : null
}
