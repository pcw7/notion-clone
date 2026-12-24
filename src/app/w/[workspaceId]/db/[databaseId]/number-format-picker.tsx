'use client'

/**
 * 숫자 형식 고르개 — NF-1 (03 F-03-03 · 정본 [보강 NF-1])
 *
 * 속성 메뉴와 "속성" 패널이 같이 쓴다. 항목마다 그 형식으로 적은 보기를 붙이고 지금 것에 표시한다. 열면 지금 것에 포커스 · ↑↓ · Home · End
 * 로 옮기고 Enter · Space 로 고른다(Esc 는 담은 쪽이 닫는다). 처음 열 때 받는다(`editors-lazy.tsx`).
 */

import { useEffect, useRef } from 'react'

import { formatNumber, NUMBER_FORMATS, type NumberFormat } from '@/lib/database/number-format'
import { nextMenuIndex } from '@/lib/ui/menu-nav'

const LABEL: Readonly<Record<NumberFormat, string>> = {
  number: '숫자',
  number_with_commas: '쉼표가 있는 숫자',
  percent: '퍼센트',
  won: '원',
  dollar: '달러',
  euro: '유로',
  yen: '엔',
  pound: '파운드',
  yuan: '위안',
}

/** 보기 — 퍼센트는 0.12, 그 밖은 1234. */
const exampleOf = (format: NumberFormat): string => formatNumber(format === 'percent' ? 0.12 : 1234, format)

export function NumberFormatPicker({
  value,
  busy,
  onPick,
}: {
  value: NumberFormat
  busy: boolean
  onPick: (format: NumberFormat) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [])
  return (
    <div
      ref={listRef}
      role="group"
      aria-label="숫자 형식"
      data-testid="db-number-format-list"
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
      {NUMBER_FORMATS.map((format) => (
        <button
          key={format}
          type="button"
          role="menuitemradio"
          aria-checked={format === value}
          data-testid={`db-number-format-${format}`}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onPick(format)
          }}
          className={`flex items-center justify-between gap-3 rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
            format === value ? 'font-medium' : ''
          }`}
        >
          <span>
            <span aria-hidden className="inline-block w-4">
              {format === value ? '✓' : ''}
            </span>
            {LABEL[format]}
          </span>
          <span className="text-xs tabular-nums text-neutral-400">{exampleOf(format)}</span>
        </button>
      ))}
    </div>
  )
}
