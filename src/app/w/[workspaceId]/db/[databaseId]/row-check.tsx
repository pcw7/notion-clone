'use client'

/**
 * 행 · 카드를 고르는 체크 상자 (MR-1 · MR-2 · 정본 [보강 MR-1] ① · [보강 MR-2])
 *
 * 진짜 `<input type="checkbox">` 하나 — 표 · 목록의 행(`RowCheck`)과 갤러리 · 보드의 카드(`CardCheck`)가 같이 쓴다. 누르기가 칸 고르기 ·
 * 글자 고르기 · 카드 끌기로 번지지 않는다(카드 끌기는 `input` 위의 누르기를 받지 않는다 — `database-board.tsx`).
 */

import { useSyncExternalStore } from 'react'

import type { RowSelectionStore } from '@/lib/database/row-selection'

/** 고른 카드의 테두리 · 바탕 — 표의 고른 행과 같은 색. 안의 상자가 켜졌는지로 칠한다(카드를 다시 그리지 않는다). */
export const CARD_PICKED =
  'has-[[data-card-check]:checked]:border-blue-500 has-[[data-card-check]:checked]:bg-blue-50 dark:has-[[data-card-check]:checked]:border-blue-500 dark:has-[[data-card-check]:checked]:bg-blue-950/30'

export function RowCheck({
  testId,
  title,
  checked,
  onPick,
  className,
  tabIndex,
  card = false,
}: {
  readonly testId: string
  readonly title: string
  readonly checked: boolean
  /** `range` — `Shift` 를 누른 채 골랐다(보이는 차례의 사이). */
  readonly onPick: (range: boolean) => void
  readonly className: string
  readonly tabIndex?: number
  readonly card?: boolean
}) {
  return (
    <input
      type="checkbox"
      data-testid={testId}
      data-card-check={card || undefined}
      aria-label={`${title || '제목 없음'} 고르기`}
      tabIndex={tabIndex}
      checked={checked}
      onChange={(e) => onPick((e.nativeEvent as globalThis.MouseEvent).shiftKey)}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onFocus={(e) => e.stopPropagation()}
      className={`size-3.5 shrink-0 cursor-pointer touch:opacity-100 ${className}`}
    />
  )
}

/** 카드의 상자 — 제 카드의 것만 다시 그린다(고를 때 보드 전체가 다시 그려지지 않는다). 하나라도 골랐으면 모든 카드에 선다. */
export function CardCheck({
  store,
  rowId,
  title,
  order,
  className,
}: {
  readonly store: RowSelectionStore
  readonly rowId: string
  readonly title: string
  /** `Shift` 범위를 가둘 차례(보드의 열). 없으면 화면 전체의 차례. */
  readonly order?: () => readonly string[]
  /** 자리와, 올려놓았을 때 서는 규칙. */
  readonly className: string
}) {
  const checked = useSyncExternalStore(store.subscribe, () => store.getSnapshot().ids.has(rowId), () => false)
  const any = useSyncExternalStore(store.subscribe, () => store.getSnapshot().ids.size > 0, () => false)
  return (
    <RowCheck
      card
      testId="db-card-check"
      title={title}
      checked={checked}
      onPick={(range) => (range ? store.range(rowId, order?.()) : store.toggle(rowId))}
      className={`focus-visible:opacity-100 ${any ? '' : 'opacity-0'} ${className}`}
    />
  )
}
