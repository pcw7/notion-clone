/**
 * 퍼센트 속성의 입력칸 안내 — NF-1 (03 F-03-03)
 *
 * `50%` 는 0.5 · `50` 은 50(= 5000%)이다(노션과 같다 · 저장값은 소수). 이 비대칭이 가장 헷갈리는 자리라 칠 때 말한다. 입력칸에 값이 서
 * 있으면 placeholder 는 보이지 않으므로 아래에 작은 쪽지를 함께 세운다.
 */

import type { NumberFormat } from '@/lib/database/number-format'

const HINT = '50% 또는 0.5'
const HINT_ID = 'db-percent-hint'

/** 입력칸에 펼치는 속성 — 퍼센트가 아니면 비어 있다. */
export const percentInputProps = (format: NumberFormat | undefined) =>
  format === 'percent' ? { placeholder: HINT, 'aria-describedby': HINT_ID } : {}

export function PercentHint() {
  return (
    <span
      id={HINT_ID}
      data-testid={HINT_ID}
      className="pointer-events-none absolute right-0 top-full z-20 whitespace-nowrap rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-xs text-neutral-500 shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
    >
      {HINT}
    </span>
  )
}
