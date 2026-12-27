/**
 * 메뉴의 하위 메뉴 — 블록 메뉴와 표의 손잡이 메뉴(TB-2)가 함께 쓴다. ⚠ `'use client'` 를 달지 않는다(`block-menu.tsx` 와 같은 이유).
 */

import { useLayoutEffect, useRef, type ReactNode } from 'react'

import type { BlockMenuAction, MenuItem } from '@/lib/editor/block-menu'
import { placeSubmenu } from '@/lib/editor/submenu-place'
import type { Color } from '@/lib/contracts/rich-text'

/** 하위 메뉴 한 장 — 블록 메뉴의 스크롤 상자에 잘리지 않게 화면 기준으로 선다(BM-1 · 자리는 `submenu-place.ts`). 구르거나 창이 바뀌면 다시 센다. */
export function Submenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const place = (): void => {
      const el = ref.current
      const row = el?.parentElement
      const menu = row?.parentElement
      if (!el || !row || !menu) return
      const at = placeSubmenu(
        row.getBoundingClientRect(),
        menu.getBoundingClientRect(),
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
      )
      el.style.top = `${at.top}px`
      el.style.left = `${at.left}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [])
  return (
    <div ref={ref} role="menu" aria-label={label} className="blk-menu blk-submenu">
      {children}
    </div>
  )
}

/** 색 항목이면 그 색 — 블록 색 · 표의 행 · 열 색. */
function swatchOf(action: BlockMenuAction | undefined): Color | null {
  if (action?.kind === 'color') return action.color
  if (action?.kind === 'table_edit' && (action.change.kind === 'row_color' || action.change.kind === 'column_color')) return action.change.color
  return null
}

/** 하위 메뉴 항목의 안 — 견본 · 이름 · 설명과 끝의 표시(지금 값 ✓ · 하위 메뉴 ▸). */
export function SubmenuItemBody({ item }: { item: MenuItem }) {
  const swatch = swatchOf(item.action)
  return (
    <>
      <span className="flex items-center gap-2">
        {swatch !== null && (
          <span aria-hidden className="blk-menu-swatch" data-color={swatch}>
            가
          </span>
        )}
        {item.label}
        {item.description !== undefined && <span className="blk-menu-hint">{item.description}</span>}
      </span>
      {item.children ? <span aria-hidden className="blk-menu-hint">▸</span> : item.checked && <span aria-hidden>✓</span>}
    </>
  )
}
