'use client'

/**
 * 모달의 포커스 가두기 훅 (FT-1 · F-12)
 *
 * 정본: 00-canonical-data-model.md [보강 FT-1] 모달의 포커스
 *
 * 열릴 때 연 요소를 기억한다 · Tab 을 상자 안에서만 돌린다(보이지 않는 항목은 건너뛴다) · 닫힐 때 연 요소가 아직 문서에 있으면 포커스를
 * 돌려준다. **Esc 는 하지 않는다**(화면마다 닫는 규칙이 다르다) · **처음 포커스도 주지 않는다**(화면이 하던 대로 둔다).
 * 상자에는 `tabIndex={-1}` 이 없으면 훅이 달아 준다(항목이 없을 때 포커스를 붙들 곳).
 */

import { useEffect, useState, type RefObject } from 'react'

import { FOCUSABLE_SELECTOR, trapTarget } from '@/lib/ui/focus-trap'

function isShown(el: HTMLElement): boolean {
  return !el.hidden && el.closest('[inert], [hidden]') === null && el.getClientRects().length > 0
}

export function useFocusTrap(boxRef: RefObject<HTMLElement | null>, { enabled = true, restoreFocus = true }: { enabled?: boolean; restoreFocus?: boolean } = {}): void {
  // 연 요소 — 처음부터 열려 있는 상자(열 때마다 마운트되는 창)는 그리는 순간에 본다. `autoFocus` 는 효과보다 먼저 포커스를 옮기기 때문이다.
  // 마운트된 뒤에 열리는 상자(`enabled` 가 나중에 참)는 열리는 때의 포커스를 본다.
  const [mountOpener] = useState<HTMLElement | null>(() => (enabled && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null))
  useEffect(() => {
    if (!enabled) return
    const opener = mountOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      const box = boxRef.current
      if (box === null) return
      if (!box.hasAttribute('tabindex')) box.tabIndex = -1
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isShown)
      const active = document.activeElement
      const target = trapTarget({ count: items.length, activeIndex: active instanceof HTMLElement ? items.indexOf(active) : -1, shift: e.shiftKey, inside: box.contains(active) })
      if (target === null) return
      e.preventDefault()
      const to = target === 'first' ? items[0] : target === 'last' ? items[items.length - 1] : box
      to?.focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (restoreFocus && opener !== null && opener.isConnected) opener.focus()
    }
  }, [boxRef, enabled, restoreFocus, mountOpener])
}
