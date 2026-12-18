'use client'

/**
 * 목록 행의 넘친 배지 재기(LV-1 · F-04-04) — 규칙은 `list-layout.ts` 의 `fitListBadges`, 여기는 DOM 을 읽고 결과를 쓴다.
 *
 * 숨긴 칸은 `display:none` 이 아니라 **`position:absolute; visibility:hidden`** 이다(표의 쪽) — 그래서 숨겨도 제 폭을 잴 수 있고
 * 폭을 캐시하지 않아도 된다. 한 번 돌 때 **읽기를 먼저 몰아서**(행마다 `clientWidth` · 배지 폭 — 레이아웃은 한 번만 계산된다)
 * 그 뒤에 한 번 쓴다(`setState`). 결과가 같으면 쓰지 않는다 — 그래서 매 렌더 뒤에 돌아도 되돌이가 없다.
 *
 * 목록 틀에 ResizeObserver 하나 — 폭이 바뀔 때만(높이가 바뀌어도 다시 재지 않는다).
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { LIST_GAP_PX, LIST_MORE_CHIP_PX, LIST_TITLE_MIN_PX, fitListBadges } from '@/lib/database/list-layout'

const EMPTY: ReadonlyMap<string, readonly string[]> = new Map()

/** 행 id → 숨긴 속성 id(뷰의 순서). 숨길 것이 없는 행은 들어 있지 않다. */
export function useListBadgeFit(
  tableRef: RefObject<HTMLTableElement | null>,
  enabled: boolean,
): ReadonlyMap<string, readonly string[]> {
  const [hidden, setHidden] = useState<ReadonlyMap<string, readonly string[]>>(EMPTY)
  const lastWidth = useRef(-1)

  const run = useCallback(() => {
    const table = tableRef.current
    if (!table) return
    // ① 읽기 — 행마다 폭 · 배지 폭 · 지킬 칸. 쓰기는 하나도 끼우지 않는다.
    const next = new Map<string, readonly string[]>()
    const trs = table.querySelectorAll<HTMLElement>('tbody > tr[data-row-id]')
    for (const tr of trs) {
      const badges = tr.querySelectorAll<HTMLElement>(':scope > td[data-list-badge]:not([data-collapsed])')
      if (badges.length === 0) continue
      const widths: number[] = []
      const ids: string[] = []
      const keep: number[] = []
      badges.forEach((td, i) => {
        widths.push(td.getBoundingClientRect().width)
        ids.push(td.dataset.propertyId ?? '')
        if (td.getAttribute('aria-selected') === 'true' || td.hasAttribute('data-editing')) keep.push(i)
      })
      const over = fitListBadges({
        available: tr.clientWidth,
        title: LIST_TITLE_MIN_PX,
        widths,
        gap: LIST_GAP_PX,
        more: LIST_MORE_CHIP_PX,
        keep,
      })
      if (over.length > 0) next.set(tr.dataset.rowId ?? '', over.map((i) => ids[i]))
    }
    // ② 쓰기 — 같으면 쓰지 않는다.
    setHidden((prev) => {
      if (prev.size === next.size) {
        let same = true
        for (const [k, v] of next) {
          const p = prev.get(k)
          if (!p || p.length !== v.length || p.some((x, i) => x !== v[i])) {
            same = false
            break
          }
        }
        if (same) return prev
      }
      return next.size === 0 ? EMPTY : next
    })
  }, [tableRef])

  // 렌더마다 — 값 · 선택 · 열이 바뀌면 배지 폭이 바뀐다. 같으면 아무것도 쓰지 않는다.
  useLayoutEffect(() => {
    if (enabled) run()
  })

  useEffect(() => {
    const table = tableRef.current
    if (!enabled || !table || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const w = table.clientWidth
      if (w === lastWidth.current) return
      lastWidth.current = w
      run()
    })
    ro.observe(table)
    return () => ro.disconnect()
  }, [enabled, run, tableRef])

  return enabled ? hidden : EMPTY
}
