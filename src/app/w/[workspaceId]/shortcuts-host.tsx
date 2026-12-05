'use client'

/**
 * "키보드 단축키" 도움말을 여는 쪽 (KS-1 · F-12-01 · 정본 §3.1 [보강 KS-1])
 *
 * 레이아웃에 두고 첫 JS 에 드는 것은 **키 듣기뿐**이다 — 패널(표 · 검색 칸)은 열 때 받는다(`dynamic`). 열기는 셋: 이 단축키 · 팔레트의
 * "키보드 단축키" 줄 · 사이드바의 줄(둘은 `openShortcutsPanel` 의 DOM 이벤트). 한글 조합 중의 키는 듣지 않는다(`isOpenShortcutsEvent`).
 * 키 판정은 레지스트리의 전역 키 하나다(KS-3).
 */

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'

import { isOpenShortcutsEvent } from '@/lib/shortcuts/open-key'
import { SHORTCUTS_OPEN_EVENT } from './app-commands'

const ShortcutsPanel = dynamic(() => import('./shortcuts-panel').then((m) => m.ShortcutsPanel))

export function ShortcutsHost() {
  const [open, setOpen] = useState(false)
  const returnFocusRef = useRef<Element | null>(null)

  const openNow = useCallback(() => {
    setOpen((was) => {
      if (!was) returnFocusRef.current = document.activeElement
      return true
    })
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    // 열기 전에 있던 곳으로 — 편집기에 있었다면 캐럿이 돌아온다
    const target = returnFocusRef.current
    returnFocusRef.current = null
    if (target instanceof HTMLElement) queueMicrotask(() => target.focus())
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isOpenShortcutsEvent(e)) return
      e.preventDefault()
      // 편집기의 keymap 까지 가지 않게(`Mod-/` 는 블록 메뉴다 — Shift 가 함께인 이쪽이 먼저 받는다)
      e.stopPropagation()
      openNow()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener(SHORTCUTS_OPEN_EVENT, openNow)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(SHORTCUTS_OPEN_EVENT, openNow)
    }
  }, [openNow])

  return open ? <ShortcutsPanel onClose={close} /> : null
}
