'use client'

/**
 * 화면 아래 가운데의 짧은 알림 — 커맨드 팔레트의 작업 결과 · "Markdown 으로 복사" · "내 AI 지시" 가 함께 쓴다. 언제 거둘지는 부르는 쪽이 정한다.
 */

import type { ReactNode } from 'react'

export function BottomNotice({ error, testId, children }: { error: boolean; testId: string; children: ReactNode }) {
  return (
    <div
      role={error ? 'alert' : 'status'}
      data-testid={testId}
      // `w-max` — `left-1/2` 에 놓인 상자는 남은 폭(화면의 절반)에서 꺾인다
      className={`fixed bottom-6 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md px-3 py-2 text-sm shadow-lg ${error ? 'bg-red-600 text-white' : 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'}`}
    >
      {children}
    </div>
  )
}
