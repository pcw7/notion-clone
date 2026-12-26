'use client'

/**
 * 카드에서 속성 고치기의 자리(EC-1) — 보드 · 갤러리가 같이 쓴다
 *
 * 열린 행은 **카드 컴포넌트가 아니라 보드 · 갤러리가 들고 있다** — 카드가 다시 그려지거나 필터 밖으로 나가 사라져도 팝오버는 닫히지 않는다.
 * 팝오버 본체(`card-edit-popover.tsx` — 레코드 = `DatabaseTable` 를 끌어온다)는 지연 로드라 여기서는 가볍다.
 *
 * 한 번에 하나만 열린다. 열려 있는 카드의 연필을 다시 누르면 그대로 둔다(바깥 누르기가 닫는다) — 다른 카드의 연필은 그 카드로 옮긴다.
 */

import { useState, type ComponentProps, type ReactNode } from 'react'

import type { RowJson } from '@/lib/database/http'
import type { ViewColumn } from '@/lib/database/view'
import { CardEditPopoverLazy, preloadCardEdit } from './editors-lazy'
import type { CardEditPopover } from './card-edit-popover'

type PopoverProps = ComponentProps<typeof CardEditPopover>

export type CardEditControl = {
  /** 팝오버가 열린 카드의 행 id(없으면 null). */
  readonly openRowId: string | null
  /** 이 카드의 속성 고치기를 연다 — `anchor` 는 카드 요소(키보드 메뉴에서 열면 null · 카드를 id 로 찾는다). */
  readonly open: (row: RowJson, anchor: HTMLElement | null) => void
  /** 보드 · 갤러리의 맨 위에서 그린다. */
  readonly node: ReactNode
}

/**
 * 카드의 연필 단추 — 마우스를 올리거나 카드 안에 포커스가 있을 때 선다(`className` 이 그 방식을 정한다 — 기존 "열기" 와 같다).
 * 누르기가 카드를 끌지 않는 것은 카드의 몫이다(보드의 `onCardPointerDown` 이 단추에서 시작한 누르기를 거른다). 키보드는 탭 순서에 두지 않고 카드 메뉴의 "속성 고치기" 항목으로 연다.
 */
export function CardEditButton({
  title,
  onOpen,
  className,
}: {
  title: string
  onOpen: (anchor: HTMLElement | null) => void
  className: string
}) {
  return (
    <button
      type="button"
      data-testid="db-card-edit"
      aria-label={`${title} 속성 고치기`}
      aria-haspopup="dialog"
      tabIndex={-1}
      onPointerEnter={preloadCardEdit}
      onClick={(e) => onOpen(e.currentTarget.closest<HTMLElement>('[data-row-id]'))}
      className={className}
    >
      ✎
    </button>
  )
}

export function useCardEdit(input: {
  columns: ViewColumn[]
  tableProps: PopoverProps['tableProps']
  onRowChange: (row: RowJson) => void
  /** 칸 하나를 보내기 시작했다(+1) · 답을 받았다(−1) — 그동안 온 옛 화면을 받아들이지 않게(FX-22). */
  onSaving: (delta: 1 | -1, rowId: string) => void
  onOutOfView: () => void
  /** 닫은 뒤에 저장이 실패했다 — 카드의 그 칸을 되돌리고 까닭을 보드 · 갤러리가 말한다. */
  onLateFailure: PopoverProps['onLateFailure']
}): CardEditControl {
  const [target, setTarget] = useState<{ readonly row: RowJson; readonly anchor: HTMLElement | null } | null>(null)
  return {
    openRowId: target?.row.id ?? null,
    open: (row, anchor) => setTarget((current) => (current?.row.id === row.id ? current : { row, anchor })),
    node:
      target === null ? null : (
        <CardEditPopoverLazy
          key={target.row.id}
          row={target.row}
          anchor={target.anchor}
          columns={input.columns}
          tableProps={input.tableProps}
          onRowChange={input.onRowChange}
          onSaving={input.onSaving}
          onOutOfView={input.onOutOfView}
          onLateFailure={input.onLateFailure}
          onClose={() => setTarget(null)}
        />
      ),
  }
}
