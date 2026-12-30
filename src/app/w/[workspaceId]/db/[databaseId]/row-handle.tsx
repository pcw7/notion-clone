/**
 * 행 왼쪽의 손잡이(HC-11 — `database-table.tsx` 에서 옮겼다) — 제목 칸 앞의 행 고르기 상자(MR-1) · 끌기 손잡이(10n-60) · 행 메뉴 단추(RW-1).
 */

import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'

import type { RowJson } from '@/lib/database/http'
import { RowCheck } from './row-check'
import type { useSelectionStore } from './use-row-selection'

export function RowHandle({
  row,
  selectable,
  checked,
  anyPicked,
  selectionStore,
  draggable,
  menuOpen,
  isRecord,
  gripDraggedRef,
  onGripPointerDown,
  toggleRowMenuFrom,
}: {
  row: RowJson
  selectable: boolean
  checked: boolean
  /** 고른 행이 하나라도 있는가 — 있으면 모든 행의 상자가 선다. */
  anyPicked: boolean
  selectionStore: ReturnType<typeof useSelectionStore>['store']
  /** 끌어 옮길 수 있는 행인가 — 손잡이가 서고, 아니면 행 메뉴 단추만 선다. */
  draggable: boolean
  menuOpen: boolean
  isRecord: boolean
  /** 끌기였는가(4px 를 넘었다) — 누르기 처리에서만 읽는다. */
  gripDraggedRef: RefObject<boolean>
  onGripPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, rowId: string) => void
  toggleRowMenuFrom: (rowId: string, button: HTMLElement) => void
}) {
  return (
    <>
      {selectable && (
        // 행 고르기(MR-1) — 마우스를 올린 행 · 고른 행이 하나라도 있으면 모든 행 · 터치는 늘. 키보드는 칸을 고르고 Shift+Space.
        // 칸 고르기 · 글자 고르기로 번지지 않게 누르기를 막는다(편집 중인 칸의 포커스도 그대로)
        <RowCheck
          testId="db-row-check"
          title={row.title}
          tabIndex={-1}
          checked={checked}
          onPick={(range) => (range ? selectionStore.range(row.id) : selectionStore.toggle(row.id))}
          className={`group-hover/row:opacity-100 ${anyPicked ? '' : 'opacity-0'}`}
        />
      )}
      {draggable && (
        // 끌기 손잡이(10n-60) — 마우스를 올리면 선다. 키보드는 칸을 고르고 Alt+↑ · Alt+↓(표의 onKeyDown). 칸 고르기로 번지지 않게 막는다.
        // 글리프는 CSS 로 그린다("열기" 와 같다) — 칸의 글자(textContent)에 섞이지 않게.
        <button
          type="button"
          data-testid="db-row-grip"
          aria-label={`${row.title || '제목 없음'} 끌어서 옮기기`}
          title="끌어서 옮기기 · 칸을 고르고 Alt+↑ · Alt+↓"
          tabIndex={-1}
          data-row-menu-trigger=""
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onMouseDown={(e) => e.stopPropagation()}
          // 메뉴를 닫고 포커스를 이 단추로 돌려줄 때(Esc) 칸이 따라 골라지며 포커스를 가져가지 않게(`onCellFocus`)
          onFocus={(e) => e.stopPropagation()}
          onPointerDown={(e) => onGripPointerDown(e, row.id)}
          // 끌지 않고 눌렀다 놓으면 행 메뉴(RW-1) — 끌기였으면(4px 를 넘었다) 열지 않는다
          onClick={(e) => {
            if (gripDraggedRef.current) {
              gripDraggedRef.current = false
              return
            }
            toggleRowMenuFrom(row.id, e.currentTarget)
          }}
          className="-ml-1 w-3 shrink-0 cursor-grab touch-none text-xs leading-none text-neutral-400 opacity-0 after:content-['⋮⋮'] hover:text-neutral-700 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:hover:text-neutral-200"
        />
      )}
      {!isRecord && !draggable && (
        // 손잡이가 없는 뷰(정렬 · 볼 수만 있는 사람 · 행을 고칠 수 없는 사람의 하위 항목 트리)의 행 메뉴 단추(RW-1) — 손잡이와 같은 자리 · 같은 모양이고 끌지 못한다
        <button
          type="button"
          data-testid="db-row-menu-trigger"
          data-row-menu-trigger=""
          aria-label={`${row.title || '제목 없음'} 행 메뉴`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          tabIndex={-1}
          onMouseDown={(e) => e.stopPropagation()}
          onFocus={(e) => e.stopPropagation()}
          onClick={(e) => toggleRowMenuFrom(row.id, e.currentTarget)}
          className="-ml-1 w-3 shrink-0 text-xs leading-none text-neutral-400 opacity-0 after:content-['⋮⋮'] hover:text-neutral-700 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:hover:text-neutral-200"
        />
      )}
    </>
  )
}
