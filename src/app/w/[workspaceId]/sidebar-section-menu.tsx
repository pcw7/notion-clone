'use client'

/**
 * 사이드바 구역의 `···` 메뉴와 "숨긴 구역" 목록 (SS-1 · F-02-03 · 정본 [보강 SS-1])
 *
 * **지연 로드다**(`sidebar-section.tsx` · `sidebar.tsx`) — 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어 머리의 단추만 거기에 둔다.
 *
 * 메뉴: 표시 개수(즐겨찾기 · 최근 · 10n-68) → 줄 → 직접 정한 차례 · 마지막 수정순(SS-2 — 최근에는 없다) → 줄 → 위로 · 아래로 · 숨기기. 연 직후
 * 포커스는 처음 만나는 고른 항목(없으면 첫 항목) · ↑ ↓ Home End · Esc 는 닫고
 * `···` 로 돌려준다 · Tab 은 닫고 다음 자리로. 안의 키는 여기서 멈춘다(사이드바의 서랍 닫기로 번지지 않게).
 */

import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { SECTION_COUNT_OPTIONS } from '@/lib/nav/section-count'
import { SECTION_LABELS, type SectionKey } from '@/lib/nav/sidebar-sections'
import { nextMenuIndex } from '@/lib/ui/menu-nav'
import { AnchoredLayer } from './anchored-layer'

const ITEM = 'flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-neutral-800'

export function SidebarSectionMenu({
  label,
  testId,
  count,
  onCount,
  edited,
  onSort,
  canUp,
  canDown,
  onMove,
  onHide,
  onClose,
}: {
  readonly label: string
  readonly testId: string
  /** 표시 개수를 고를 수 있는 구역만 — `undefined` 면 그 칸이 없다. */
  readonly count?: number | null
  readonly onCount?: (count: number | null) => void
  /** 마지막 수정순인가(SS-2) — `undefined`(최근)면 차례 칸이 없다. */
  readonly edited?: boolean
  readonly onSort: (edited: boolean) => void
  readonly canUp: boolean
  readonly canDown: boolean
  readonly onMove: (direction: -1 | 1) => void
  readonly onHide: () => void
  /** `refocus` 면 연 `···` 로 포커스를 돌려준다. */
  readonly onClose: (refocus: boolean) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  // 층(AnchoredLayer)이 자리를 잡아 보이게 된 뒤에 — 부모의 배치 효과는 자식 다음에 돈다
  useLayoutEffect(() => {
    const box = boxRef.current
    const first = box?.querySelector<HTMLElement>('[aria-checked="true"]') ?? box?.querySelector<HTMLElement>('button:not(:disabled)')
    first?.focus()
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose(true)
      return
    }
    // 단추로 포커스를 옮겨 두면 브라우저의 Tab 이 거기서 이어진다
    if (event.key === 'Tab') {
      onClose(true)
      return
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')]
    const next = nextMenuIndex(items.indexOf(document.activeElement as HTMLElement), items.length, event.key)
    if (next === null) return
    event.preventDefault()
    items[next]!.focus()
  }

  return (
    <AnchoredLayer align="end" testId={testId}>
      <div
        ref={boxRef}
        role="menu"
        aria-label={`${label} 구역 메뉴`}
        onKeyDown={onKeyDown}
        // 글자색을 여기서 정한다 — 층이 여는 순간의 색을 옮겨 적어서, 열어 둔 채 테마가 바뀌면 옛 색이 남는다
        className="w-40 rounded-md border border-neutral-200 bg-white p-1 text-sm text-neutral-700 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
      >
        {onCount !== undefined && (
          <>
            {SECTION_COUNT_OPTIONS.map((option) => (
              <button
                key={option ?? 'all'}
                type="button"
                role="menuitemradio"
                aria-checked={count === option}
                data-testid="nav-count-option"
                data-count={option ?? 'all'}
                onClick={() => {
                  onCount(option)
                  onClose(true)
                }}
                className={ITEM}
              >
                {option === null ? '모두 표시' : `${option}개 표시`}
                {count === option && <span aria-hidden>✓</span>}
              </button>
            ))}
            <div role="separator" className="my-1 border-t border-neutral-200 dark:border-neutral-700" />
          </>
        )}
        {edited !== undefined && (
          <>
            {[false, true].map((option) => (
              <button
                key={String(option)}
                type="button"
                role="menuitemradio"
                aria-checked={edited === option}
                data-testid={option ? 'section-sort-edited' : 'section-sort-manual'}
                onClick={() => onSort(option)}
                className={ITEM}
              >
                {option ? '마지막 수정순' : '직접 정한 차례'}
                {edited === option && <span aria-hidden>✓</span>}
              </button>
            ))}
            <div role="separator" className="my-1 border-t border-neutral-200 dark:border-neutral-700" />
          </>
        )}
        <button type="button" role="menuitem" data-testid="section-menu-up" disabled={!canUp} onClick={() => onMove(-1)} className={ITEM}>
          위로
        </button>
        <button type="button" role="menuitem" data-testid="section-menu-down" disabled={!canDown} onClick={() => onMove(1)} className={ITEM}>
          아래로
        </button>
        <button type="button" role="menuitem" data-testid="section-menu-hide" onClick={onHide} className={ITEM}>
          숨기기
        </button>
      </div>
    </AnchoredLayer>
  )
}

/** "숨긴 구역" 의 목록 — 누르면 다시 보인다. Esc 는 닫는다. */
export function HiddenSectionList({
  id,
  hidden,
  onShow,
  onClose,
}: {
  readonly id: string
  readonly hidden: readonly SectionKey[]
  readonly onShow: (key: SectionKey) => void
  readonly onClose: () => void
}) {
  return (
    <ul
      id={id}
      aria-label="숨긴 구역"
      data-testid="sidebar-hidden-list"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      className="flex flex-col pl-7"
    >
      {hidden.map((key) => (
        <li key={key}>
          <button
            type="button"
            data-testid="sidebar-hidden-show"
            data-section={key}
            onClick={() => onShow(key)}
            className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <span>{SECTION_LABELS[key].name}</span>
            <span className="text-xs text-neutral-400">보이기</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
