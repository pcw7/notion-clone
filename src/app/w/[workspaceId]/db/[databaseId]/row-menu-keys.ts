/**
 * 행 메뉴 안의 ↑ ↓ Home End (RW-1 · ARIA 메뉴 패턴 · WCAG 2.1.1) — 포커스가 항목에 있을 때만 움직인다. 움직였으면 참(부르는 쪽이 키를 막는다).
 * 항목은 `role="menuitem"…` 인 것이다(꺼진 것은 건너뛴다).
 */

import { nextMenuIndex } from '@/lib/ui/menu-nav'

export function moveMenuFocus(root: HTMLElement | null, key: string): boolean {
  const items = [...(root?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])]
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return false
  const next = nextMenuIndex(at, items.length, key)
  if (next === null) return false
  items[next]?.focus()
  return true
}

/** 메뉴 줄의 모양 — 행 메뉴의 모든 항목이 같다. */
export const ROW_MENU_ITEM =
  'flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800'
