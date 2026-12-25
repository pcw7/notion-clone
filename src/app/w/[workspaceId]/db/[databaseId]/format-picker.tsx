'use client'

/**
 * 표시 형식 고르개의 뼈대 — 숫자(NF-1) · 날짜(DF-1)가 같이 쓴다
 *
 * 묶음마다 항목에 보기를 붙이고 지금 것에 표시한다. 열면 첫 묶음의 지금 것에 포커스 · ↑↓ · Home · End 로 묶음을 건너 옮기고 Enter · Space 로
 * 고른다. 닫는 것은 담은 쪽이 정한다(Esc · 바깥 누르기 · 고른 뒤).
 */

import { useEffect, useRef, type ReactNode } from 'react'

import { nextMenuIndex } from '@/lib/ui/menu-nav'

export type FormatGroup = {
  /** 묶음의 접근성 이름. */
  readonly label: string
  /** 항목의 `data-testid` 앞말. */
  readonly testId: string
  readonly value: string
  readonly items: readonly { readonly value: string; readonly label: string; readonly example: string }[]
  readonly onPick: (value: string) => void
}

export function FormatPicker({ testId, groups, busy, children }: { testId: string; groups: readonly FormatGroup[]; busy: boolean; children?: ReactNode }) {
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [])
  const single = groups.length === 1
  return (
    <div
      ref={listRef}
      role={single ? 'group' : undefined}
      aria-label={single ? groups[0]!.label : undefined}
      data-testid={testId}
      // 글자 크기를 여기서 정한다 — 본문 안의 표에서는 본문의 16px 이 내려온다
      className="flex flex-col p-1 text-sm"
      onKeyDown={(e) => {
        const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
        const at = items.indexOf(document.activeElement as HTMLElement)
        const next = at < 0 ? null : nextMenuIndex(at, items.length, e.key)
        if (next === null) return
        e.preventDefault()
        // 담은 메뉴의 화살표 처리가 한 번 더 옮기지 않게
        e.stopPropagation()
        items[next]?.focus()
      }}
    >
      {groups.map((group) => (
        <div key={group.testId} role={single ? undefined : 'group'} aria-label={single ? undefined : group.label} className="flex flex-col">
          {!single && (
            <p aria-hidden className="px-2 pt-1 text-xs text-neutral-500">
              {group.label}
            </p>
          )}
          {group.items.map((item) => (
            <button
              key={item.value}
              type="button"
              role="menuitemradio"
              aria-checked={item.value === group.value}
              data-testid={`${group.testId}-${item.value}`}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (!busy) group.onPick(item.value)
              }}
              className={`flex items-center justify-between gap-3 rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
                item.value === group.value ? 'font-medium' : ''
              }`}
            >
              <span>
                <span aria-hidden className="inline-block w-4">
                  {item.value === group.value ? '✓' : ''}
                </span>
                {item.label}
              </span>
              <span className="text-xs tabular-nums text-neutral-400">{item.example}</span>
            </button>
          ))}
        </div>
      ))}
      {children}
    </div>
  )
}
