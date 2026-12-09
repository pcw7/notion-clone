'use client'

/**
 * 표 머리 칸 오른쪽 끝의 폭 손잡이 — CW-1 · F-04-02.
 *
 * 포인터로 끄는 동안은 **로컬 폭만** 바꾸고(`onLive` — 요청 없음) 놓을 때 한 번 저장한다(`onCommit`). 키보드는 ←/→ 로 16px 씩 로컬로
 * 바꾸고 멈춘 뒤(400ms) 또는 포커스를 잃을 때 한 번 저장한다. 폭은 `COLUMN_WIDTH_MIN`~`COLUMN_WIDTH_MAX` 로 자른 정수다.
 *
 * 손잡이는 `th` 안에 absolute 로 선다(`th` 가 `relative`) — 표 상자 밖으로 그리지 않는다(표 머리 주석). 끌기가 머리 메뉴를 열거나 순서
 * 끌기를 시작하지 않도록 눌림 · 클릭을 여기서 멈춘다.
 */

import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

import { clampColumnWidth, COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN } from '@/lib/database/cell-format'

const KEY_STEP_PX = 16
const KEY_SAVE_DELAY_MS = 400

export function ColumnResizeHandle({
  propertyId,
  name,
  width,
  savedWidth,
  onLive,
  onCommit,
}: {
  propertyId: string
  name: string
  /** 지금 그려진 폭(px). */
  width: number
  /** 저장된 폭 — `null` 이면 자동 폭. 저장이 실패하면 이 값으로 되돌린다. */
  savedWidth: number | null
  /** 로컬 폭을 바꾼다(요청 없음). `null` 은 자동 폭으로 되돌림. */
  onLive: (width: number | null) => void
  /** 저장한다 — 실패하면 부모가 `base` 로 되돌린다. */
  onCommit: (width: number, base: number | null) => void
}) {
  const drag = useRef<{ startX: number; startWidth: number; base: number | null; last: number } | null>(null)
  /** 키보드로 바꾼 뒤 아직 저장하지 않은 폭 · 되돌릴 기준. */
  const pending = useRef<{ width: number; base: number | null } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const widthRef = useRef(width)
  const commitRef = useRef(onCommit)
  useEffect(() => {
    widthRef.current = width
    commitRef.current = onCommit
  })

  const flush = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    const p = pending.current
    pending.current = null
    if (p !== null) commitRef.current(p.width, p.base)
  }
  // 칸이 사라질 때(다시 그려짐 · 이동) 남은 저장을 보낸다
  useEffect(() => () => flush(), [])

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    flush()
    drag.current = { startX: e.clientX, startWidth: widthRef.current, base: savedWidth, last: widthRef.current }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d === null) return
    const next = clampColumnWidth(d.startWidth + e.clientX - d.startX)
    d.last = next
    onLive(next)
  }
  const end = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current
    drag.current = null
    if (d === null) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (cancelled || d.last === d.startWidth) {
      onLive(d.base)
      return
    }
    onCommit(d.last, d.base)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation() // 표의 칸 이동 키로 번지지 않게
    const next = clampColumnWidth(widthRef.current + (e.key === 'ArrowRight' ? KEY_STEP_PX : -KEY_STEP_PX))
    pending.current = { width: next, base: pending.current?.base ?? savedWidth }
    onLive(next)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(flush, KEY_SAVE_DELAY_MS)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`${name} 폭`}
      aria-valuenow={width}
      aria-valuemin={COLUMN_WIDTH_MIN}
      aria-valuemax={COLUMN_WIDTH_MAX}
      tabIndex={0}
      data-testid="db-column-resize"
      data-property-id={propertyId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
      onKeyDown={onKeyDown}
      onBlur={flush}
      onClick={stop}
      onDoubleClick={stop}
      onMouseDown={stop}
      className="absolute right-0 top-0 z-[1] h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-blue-400/60 focus-visible:bg-blue-500/60 focus-visible:outline-none"
    />
  )
}
