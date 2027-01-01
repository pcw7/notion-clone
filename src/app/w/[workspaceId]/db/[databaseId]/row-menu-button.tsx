'use client'

/**
 * 행 메뉴의 입구 — 단추 · 지연 로드 · 휴지통 안내 (RW-1 · F-04 · F-12)
 *
 * 정본: 00-canonical-data-model.md [보강 RW-1]
 *
 * 메뉴의 몸(`row-menu-items.tsx`)은 처음 열 때 받는다 — 표 · 보드 · 갤러리의 처음 받는 JS 에 항목 · 클립보드 · 링크 코드를 싣지 않는다.
 * 여기는 그 앞의 얇은 것만이다.
 *
 * - `RowMenuButton` — 카드의 단추(보드 `···` · 갤러리 `···`). 열면 층(`AnchoredLayer`)이 서고 앞에 `extra`(보드의 "옮기기" 줄 — B-4e)가 올 수
 *   있다. Esc 는 단추로 · 포커스가 층과 단추 밖으로 나가면 닫는다 · 바깥을 누르면 닫는다.
 * - `RowMenuAtLazy` — 표 · 목록의 점에 붙는 메뉴(`RowMenuAt`).
 * - `RowTrashedNotice` — 휴지통으로 보낸 뒤의 한 줄 + "되돌리기". 되돌리기는 휴지통 복원과 같은 서버 길이다(`restorePage`).
 */

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { RowMenuItem } from '@/lib/database/row-menu'
import { AnchoredLayer, containsAcrossLayers } from '../../anchored-layer'
import { moveMenuFocus } from './row-menu-keys'
import * as api from './table-api'

export const RowMenuItemsLazy = dynamic(() => import('./row-menu-items').then((m) => m.RowMenuItems), { ssr: false })
export const RowMenuAtLazy = dynamic(() => import('./row-menu-items').then((m) => m.RowMenuAt), { ssr: false })

export function RowMenuButton(props: {
  readonly testId: string
  /** 화면 읽기용 이름 — "○○ 메뉴". */
  readonly label: string
  /** 단추의 글자(`···`). */
  readonly text: string
  readonly className: string
  readonly items: readonly RowMenuItem[]
  readonly fullHref: string
  readonly peekHref: string | null
  /** 항목들 앞에 서는 것(보드의 "옮기기" 줄) — 닫는 함수를 받는다. 없으면 첫 항목에 포커스가 간다. */
  readonly extra?: (close: () => void) => ReactNode
  readonly align?: 'start' | 'end'
  readonly onDuplicate: () => void
  readonly onTrash: () => void
  readonly onNotice: (message: string) => void
  readonly onError: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const hasExtra = props.extra !== undefined

  useEffect(() => {
    if (!open) return
    // 앞의 줄(extra)이 있으면 그 첫 항목에 — 없으면 지연 로드한 몸이 서면서 첫 줄에 준다(`focusFirst`)
    menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
    const onDown = (e: MouseEvent) => {
      if (boxRef.current === null || !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const close = () => setOpen(false)
  /** 항목을 골라 닫았다 — 포커스는 단추로(곧 카드가 다시 그려져도 이어서 쓸 수 있게). */
  const closeAndFocus = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <span
      ref={boxRef}
      className="relative shrink-0"
      onKeyDown={(e) => {
        if (!open) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
          return
        }
        if (moveMenuFocus(menuRef.current, e.key)) e.preventDefault()
      }}
      onBlur={(e) => {
        if (open && boxRef.current !== null && !(e.relatedTarget instanceof Node && containsAcrossLayers(boxRef.current, e.relatedTarget))) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid={props.testId}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={props.className}
      >
        {props.text}
      </button>
      {open && (
        <AnchoredLayer align={props.align ?? 'end'}>
          <div
            ref={menuRef}
            role="menu"
            aria-label={props.label}
            data-testid="db-row-menu"
            className="w-52 popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950"
          >
            {props.extra?.(close)}
            {hasExtra && props.items.length > 0 && <div role="separator" className="my-1 border-t border-neutral-100 dark:border-neutral-800" />}
            <RowMenuItemsLazy
              items={props.items}
              fullHref={props.fullHref}
              peekHref={props.peekHref}
              focusFirst={!hasExtra}
              onClose={closeAndFocus}
              onDuplicate={props.onDuplicate}
              onTrash={props.onTrash}
              onNotice={props.onNotice}
              onError={props.onError}
            />
          </div>
        </AnchoredLayer>
      )}
    </span>
  )
}

/** 휴지통으로 보낸 뒤 — 안내 한 줄과 "되돌리기"(`row-menu-items.tsx` — 보낸 때 받는다). */
export const RowTrashedNotice = dynamic(() => import('./row-menu-items').then((m) => m.RowTrashedNotice), { ssr: false })

/**
 * 방금 휴지통으로 보낸 카드와 그 "되돌리기"(보드 · 갤러리) — `setTrashed` 가 안내를 갈아 끼운다. 되돌리기는 휴지통 복원과 같은 서버 길이고,
 * 되살린 카드는 서버 화면을 다시 불러(`refresh`) 제자리에 받는다(표 변경 신호도 같은 결과를 준다).
 */
export function useTrashUndo(workspaceId: string, refresh: () => void, setError: (message: string | null) => void) {
  const [trashed, setTrashed] = useState<{ readonly rowId: string; readonly title: string } | null>(null)
  const [undoing, setUndoing] = useState(false)
  const undoTrash = async () => {
    if (trashed === null || undoing) return
    setUndoing(true)
    setError(null)
    const result = await api.restoreRow(workspaceId, trashed.rowId)
    setUndoing(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setTrashed(null)
    refresh()
  }
  return { trashed, setTrashed, undoing, undoTrash }
}
