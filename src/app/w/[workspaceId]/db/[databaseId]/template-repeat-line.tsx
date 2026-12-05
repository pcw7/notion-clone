'use client'

/**
 * 템플릿 목록의 반복 한 줄 — 🔁 요약 · 멈춤 (65번 트랙 RP-2 · F-08-04)
 *
 * `New ▾` 와 도구줄의 템플릿 패널이 같이 쓴다. 볼 수만 있는 사람에게도 보인다(읽기는 목록과 같은 `view` — 정본 [보강 RP-0] ⑨) — 고치는
 * 길(`New ▾` 의 `•••` → 반복…)은 정할 수 있는 사람에게만 선다. 멈춘 반복은 까닭과 "다시 정하면 이어집니다" 를 함께 말한다(조용히 멈추지
 * 않는다 — ⑧).
 *
 * 요약의 시각은 정한 사람의 시간대의 벽시계다 — 보는 사람의 시간대가 다르면 그 시간대를 붙인다(`repeatSummary`). 목록은 누른 뒤에 받으므로
 * 서버 렌더와 어긋날 일이 없다.
 */

import { repeatPausedText, repeatSummary, type TemplateRepeatBriefJson } from '@/lib/database/repeat-summary'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'

export function TemplateRepeatLine({ repeat }: { readonly repeat: TemplateRepeatBriefJson }) {
  // 보는 사람의 시간대(계정 설정 > 기기 · LR-2) — 저장된 반복의 시각은 정한 사람의 시간대 그대로 두고 다르면 붙인다
  const summary = repeatSummary(repeat, useViewerTimeZone())
  const paused = repeat.pausedReason
  return (
    <span className="mt-0.5 block text-xs font-normal" data-testid="db-template-repeat" data-paused={paused === null ? 'false' : 'true'}>
      <span
        className={`block truncate ${paused === null ? 'text-neutral-500 dark:text-neutral-400' : 'text-neutral-400 line-through dark:text-neutral-500'}`}
        title={summary}
        data-testid="db-template-repeat-summary"
      >
        <span aria-hidden="true">🔁 </span>
        <span className="sr-only">반복: </span>
        {summary}
      </span>
      {paused !== null && (
        <span className="block whitespace-normal text-amber-700 dark:text-amber-300" data-testid="db-template-repeat-paused" role="note">
          <span aria-hidden="true">⚠ </span>
          {repeatPausedText(paused)}
        </span>
      )}
    </span>
  )
}
