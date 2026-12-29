'use client'

/**
 * 사이드바의 항목 메뉴(SM-1) 상태 — 열린 줄 하나 · 여는 · 닫는 손잡이 (HC-9 에서 `sidebar.tsx` 에서 나눴다)
 *
 * 메뉴의 몸은 `sidebar-item-menu.tsx`(지연 로드 — 세우는 곳은 `sidebar.tsx`), 줄이 읽는 맥락은 `sidebar-tree.tsx` 다.
 */

import { useCallback, useMemo, useRef, useState } from 'react'

import type { ItemMenuRequest, MenuBox } from './sidebar-item-menu'
import type { ItemMenuApi, ItemMenuItem } from './sidebar-tree'

const warmItemMenu = (): void => {
  void import('./sidebar-item-menu').catch(() => undefined)
}

/** `dragging` — 트리의 줄을 끄는 중인가(SD-2). */
export function useItemMenu(pathname: string, dragging: boolean) {
  // 항목 메뉴(SM-1) — 열린 줄의 요청 하나 · 연 주소(화면을 옮기면 저절로 닫힌다 · 서랍과 같다) · 연 차례(다른 줄로 옮겨 가면 새로 묻는다).
  // 줄을 끄는 동안(SD-2)에는 서지 않는다 — 끌기가 시작되면 메뉴가 닫힌 것과 같다
  const [itemMenu, setItemMenu] = useState<{ request: ItemMenuRequest; pathname: string; key: number } | null>(null)
  const itemMenuSeq = useRef(0)
  /** 지금 열린 메뉴 — 늦게 끝난 앞 메뉴(이름 저장 등)가 새로 연 메뉴를 닫지 못하게 `key` 로 가린다. */
  const itemMenuLive = useRef<{ id: string; key: number; pathname: string; returnFocus: HTMLElement | null } | null>(null)
  const shownItemMenu = !dragging && itemMenu?.pathname === pathname ? itemMenu : null
  const closeItemMenu = useCallback((refocus: boolean, key: number) => {
    const live = itemMenuLive.current
    if (live === null || live.key !== key) return
    itemMenuLive.current = null
    const back = refocus ? live.returnFocus : null
    if (back) requestAnimationFrame(() => back.focus())
    setItemMenu(null)
  }, [])
  const openItemMenu = useCallback(
    (item: ItemMenuItem, from: Element, at: MenuBox | null, toggle: boolean) => {
      const row = from.closest<HTMLElement>('[data-menu-row]')
      if (row === null) return
      const live = itemMenuLive.current
      if (toggle && live !== null && live.id === item.id && live.pathname === pathname) {
        itemMenuLive.current = null
        setItemMenu(null)
        return
      }
      const r = row.getBoundingClientRect()
      const box: MenuBox = { x: r.left, y: r.top, width: r.width, height: r.height }
      const returnFocus = row.querySelector<HTMLElement>('a[href]')
      const key = ++itemMenuSeq.current
      itemMenuLive.current = { id: item.id, key, pathname, returnFocus }
      setItemMenu({ request: { ...item, at: at ?? box, row: box, returnFocus }, pathname, key })
    },
    [pathname],
  )
  const openMenuId = shownItemMenu?.request.id ?? null
  const itemMenuApi = useMemo<ItemMenuApi>(
    () => ({
      openId: openMenuId,
      warm: warmItemMenu,
      open: openItemMenu,
      contextMenu: (event, item) => {
        // Shift+오른쪽 클릭은 브라우저 메뉴 그대로 둔다(링크 주소 복사 등)
        if (event.shiftKey) return
        event.preventDefault()
        openItemMenu(item, event.currentTarget, { x: event.clientX, y: event.clientY, width: 0, height: 0 }, false)
      },
      keyDown: (event, item) => {
        // 수식키가 하나라도 끼면 이 메뉴 키가 아니다(Mod 조합의 판정은 레지스트리의 일 — 여기서는 Mod 를 짝지어 비교하지 않는다)
        if (event.ctrlKey || event.altKey || event.metaKey) return false
        if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return false
        event.preventDefault()
        openItemMenu(item, event.currentTarget, null, true)
        return true
      },
    }),
    [openMenuId, openItemMenu],
  )
  return { shownItemMenu, itemMenuApi, closeItemMenu }
}
