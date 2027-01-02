'use client'

/**
 * 행 메뉴의 몸 — 열기 · 사이드 피크로 열기 · 복제 · 링크 복사 · 휴지통으로 (RW-1 · F-04 · F-12)
 *
 * 정본: 00-canonical-data-model.md [보강 RW-1]
 *
 * 이 파일은 **지연 로드**다(`row-menu-button.tsx` 의 `RowMenuItemsLazy` · `RowMenuAtLazy`) — 처음 받는 JS 예산을 쓰지 않고, 메뉴를 처음 열 때 받는다.
 * 어떤 항목이 서는가는 `rowMenuItems`(순수 · 권한)가 정하고 여기는 그린다. 복제 · 휴지통의 요청과 목록 갱신은 **부르는 화면의 일**이다 —
 * 표 · 보드 · 갤러리가 각자의 상태에 사본을 끼우고 행을 뺀다(기존 행 추가 · 삭제와 같은 길).
 *
 * 메뉴는 표의 팝오버 층(`AnchoredLayer` · 10j-3b)에 선다. 표에서는 기준점이 **점**이다(`RowMenuAt`) — 단추 · 칸 · 마우스 오른쪽 클릭의 자리가 모두
 * 한 모양으로 열린다. Esc · Tab 은 닫고 포커스를 연 곳으로 돌려준다 · ↑ ↓ Home End 는 항목 사이를 옮긴다 · 바깥을 누르면 닫는다.
 * React 의 사건은 포털을 넘어 흐르므로 메뉴 안의 키는 여기서 멈춘다 — 표의 칸 이동 규칙을 타지 않는다.
 */

import Link from '@/app/link'
import { useEffect, useRef } from 'react'

import { COPY_LINK_DONE, COPY_LINK_FAILED, ROW_MENU_LABEL, trashedRowNote, type RowMenuItem } from '@/lib/database/row-menu'
import { copyText } from '@/lib/editor/copy-text'
import { AnchoredLayer } from '../../anchored-layer'
import { moveMenuFocus, ROW_MENU_ITEM } from './row-menu-keys'

export type RowMenuItemsProps = {
  readonly items: readonly RowMenuItem[]
  /** 행 페이지의 주소(전체 페이지) — 열기 · 링크 복사. */
  readonly fullHref: string
  /** 피크로 여는 주소 — 뷰가 피크 방식이 아니면 null(항목도 없다). */
  readonly peekHref: string | null
  /** 앞에 다른 항목이 없으면 첫 줄에 포커스를 둔다(키보드로 연 사람이 곧바로 Enter). */
  readonly focusFirst: boolean
  /** 메뉴를 닫는다 — 포커스는 부르는 쪽이 정한다. */
  readonly onClose: () => void
  /** 위 · 아래에 행 추가(IR-1) — 그 항목을 세우는 화면(표 · 목록)만 준다. */
  readonly onInsert?: (side: 'above' | 'below') => void
  readonly onDuplicate: () => void
  readonly onTrash: () => void
  readonly onNotice: (message: string) => void
  readonly onError: (message: string) => void
}

export function RowMenuItems(props: RowMenuItemsProps) {
  const { items, fullHref, peekHref, onClose } = props
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (props.focusFirst) rootRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
  }, [props.focusFirst])

  /** 클립보드에 쓴다 — 거부되면(권한 · 안전하지 않은 주소) 조용히 넘어가지 않고 말한다. */
  const copyLink = async () => {
    onClose()
    const address = new URL(fullHref, window.location.origin).toString()
    if (await copyText(address)) props.onNotice(COPY_LINK_DONE)
    else props.onError(COPY_LINK_FAILED)
  }

  return (
    <div ref={rootRef} className="contents">
      {items.map((item) => {
        switch (item) {
          case 'open':
            return (
              <Link
                key={item}
                href={fullHref}
                scroll={false}
                role="menuitem"
                data-testid="db-row-menu-open"
                onClick={onClose}
                className={ROW_MENU_ITEM}
              >
                {ROW_MENU_LABEL.open}
              </Link>
            )
          case 'peek':
            return peekHref === null ? null : (
              <Link
                key={item}
                href={peekHref}
                scroll={false}
                role="menuitem"
                data-testid="db-row-menu-peek"
                onClick={onClose}
                className={ROW_MENU_ITEM}
              >
                {ROW_MENU_LABEL.peek}
              </Link>
            )
          case 'insert-above':
          case 'insert-below':
            return (
              <button
                key={item}
                type="button"
                role="menuitem"
                data-testid={`db-row-menu-${item}`}
                onClick={() => {
                  onClose()
                  props.onInsert?.(item === 'insert-above' ? 'above' : 'below')
                }}
                className={ROW_MENU_ITEM}
              >
                {ROW_MENU_LABEL[item]}
              </button>
            )
          case 'duplicate':
            return (
              <button
                key={item}
                type="button"
                role="menuitem"
                data-testid="db-row-menu-duplicate"
                onClick={() => {
                  onClose()
                  props.onDuplicate()
                }}
                className={ROW_MENU_ITEM}
              >
                {ROW_MENU_LABEL.duplicate}
              </button>
            )
          case 'copy-link':
            return (
              <button key={item} type="button" role="menuitem" data-testid="db-row-menu-copy-link" onClick={() => void copyLink()} className={ROW_MENU_ITEM}>
                {ROW_MENU_LABEL['copy-link']}
              </button>
            )
          case 'trash':
            return (
              <button
                key={item}
                type="button"
                role="menuitem"
                data-testid="db-row-menu-trash"
                onClick={() => {
                  onClose()
                  props.onTrash()
                }}
                className={`${ROW_MENU_ITEM} text-danger`}
              >
                {ROW_MENU_LABEL.trash}
              </button>
            )
        }
      })}
    </div>
  )
}

/** 휴지통으로 보낸 뒤 — 안내 한 줄과 "되돌리기". 닫으면 안내만 사라진다(행은 휴지통에 30일 남는다). */
export function RowTrashedNotice({
  title,
  busy,
  onUndo,
  onDismiss,
}: {
  readonly title: string
  readonly busy: boolean
  readonly onUndo: () => void
  readonly onDismiss: () => void
}) {
  return (
    <UndoNotice
      testId="db-row-trashed"
      undoTestId="db-row-undo"
      dismissTestId="db-row-trashed-dismiss"
      text={trashedRowNote(title)}
      busy={busy}
      onUndo={onUndo}
      onDismiss={onDismiss}
    />
  )
}

/** 안내 한 줄 + "되돌리기" + 닫기 — 휴지통(RW-1)과 타입 바꾸기(UC-1)가 함께 쓴다. `onUndo` 가 없으면 단추 없이 알림만. */
export function UndoNotice({
  testId,
  undoTestId,
  dismissTestId,
  text,
  error,
  busy,
  undoLabel = '되돌리기',
  onUndo,
  onDismiss,
}: {
  readonly testId: string
  readonly undoTestId: string
  readonly dismissTestId: string
  readonly text: string
  readonly error?: string | null
  readonly busy: boolean
  readonly undoLabel?: string
  readonly onUndo?: () => void
  readonly onDismiss: () => void
}) {
  return (
    <p role="status" data-testid={testId} className="flex flex-wrap items-center gap-2 text-sm text-warning">
      <span>{text}</span>
      {onUndo !== undefined && (
        <button
          type="button"
          data-testid={undoTestId}
          disabled={busy}
          onClick={onUndo}
          className="rounded border border-amber-300 px-2 text-xs hover:bg-amber-50 disabled:opacity-40 dark:border-amber-800 dark:hover:bg-amber-950/40"
        >
          {busy ? '되돌리는 중…' : undoLabel}
        </button>
      )}
      <button
        type="button"
        data-testid={dismissTestId}
        aria-label="안내 닫기"
        onClick={onDismiss}
        className="rounded px-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        ×
      </button>
      {error && <span className="text-danger">{error}</span>}
    </p>
  )
}

/**
 * 점에 붙는 행 메뉴(표 · 목록) — `(x, y)` 는 화면 좌표(단추의 왼쪽 아래 · 칸의 왼쪽 아래 · 마우스 오른쪽 클릭의 자리). 0 크기의 고정 위치 상자가
 * 층의 기준점이다(`AnchoredLayer` 는 위치를 가진 가장 가까운 조상에 붙는다).
 */
export function RowMenuAt(
  props: Omit<RowMenuItemsProps, 'onClose' | 'focusFirst'> & {
    readonly x: number
    readonly y: number
    /** 화면 읽기용 이름 — 어느 행의 메뉴인가. */
    readonly title: string
    /** `refocus` 면 메뉴를 연 곳(단추 · 칸)으로 포커스를 돌려준다 — Esc · Tab · 항목을 골랐을 때. 바깥을 눌러 닫으면 거짓. */
    readonly onCloseWith: (refocus: boolean) => void
  },
) {
  const { x, y, title, onCloseWith } = props
  const menuRef = useRef<HTMLDivElement>(null)

  // 바깥을 누르면 닫는다 — 층은 몸으로 나갔지만 메뉴 상자 자체의 포함만 보면 된다(안의 항목은 모두 이 상자 안)
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element
      // 행 앞의 단추(`data-row-menu-trigger`)는 그 단추의 클릭이 열고 닫는다 — 여기서 먼저 닫으면 같은 클릭이 다시 연다
      if (menuRef.current !== null && !menuRef.current.contains(target) && target.closest?.('[data-row-menu-trigger]') == null) onCloseWith(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onCloseWith])

  return (
    <span aria-hidden style={{ position: 'fixed', left: x, top: y, width: 0, height: 0 }}>
      <AnchoredLayer align="start">
        <div
          ref={menuRef}
          role="menu"
          aria-label={`${title || '제목 없음'} 행 메뉴`}
          data-testid="db-row-menu"
          className="w-56 popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950"
          onKeyDown={(e) => {
            // 표의 칸 이동 · 단축키로 번지지 않게 — 메뉴 안의 키는 메뉴의 것이다
            e.stopPropagation()
            if (e.key === 'Escape' || e.key === 'Tab') {
              e.preventDefault()
              onCloseWith(true)
              return
            }
            if (moveMenuFocus(menuRef.current, e.key)) e.preventDefault()
          }}
        >
          <RowMenuItems
            items={props.items}
            fullHref={props.fullHref}
            peekHref={props.peekHref}
            focusFirst
            onClose={() => onCloseWith(true)}
            onInsert={props.onInsert}
            onDuplicate={props.onDuplicate}
            onTrash={props.onTrash}
            onNotice={props.onNotice}
            onError={props.onError}
          />
        </div>
      </AnchoredLayer>
    </span>
  )
}
