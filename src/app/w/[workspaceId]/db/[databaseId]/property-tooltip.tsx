'use client'

/** 속성 설명의 말풍선(DD-1) — ⓘ 를 처음 열 때 받는다. 칸을 자르는 표 밖(몸)에 선다. 글은 평문 그대로(줄바꿈 유지). */

import { AnchoredLayer } from '../../anchored-layer'

export function PropertyTooltip({ text }: { readonly text: string }) {
  return (
    <AnchoredLayer>
      <div
        role="tooltip"
        data-testid="db-property-tooltip"
        className="popover-surface max-w-64 cursor-auto px-2 py-1.5 text-left text-xs font-normal whitespace-pre-wrap wrap-anywhere text-neutral-700 dark:text-neutral-200"
      >
        {text}
      </div>
    </AnchoredLayer>
  )
}
