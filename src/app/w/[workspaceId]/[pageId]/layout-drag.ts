/**
 * 레이아웃 편집의 끌어 옮기기 (LE-1 · 정본 §3.6 [보강 LE-1]) — 포인터 사건(마우스 · 펜 · 터치). HTML5 끌기는 쓰지 않는다.
 *
 * 목록은 `data-drop-list="<이름>"` 상자, 줄은 그 안의 `li[data-drag-id]` 다. 놓을 자리는 포인터 아래의 상자와 줄의 가운데 선으로 정한다 —
 * 위에 붙은 미리보기가 가린 줄은 맞지 않는다. 누르고 4px 넘게 움직여야 시작하고, Esc · `pointercancel` · 창이 포커스를 잃으면 취소한다
 * (Esc 는 끌기만 — 편집기 · 피크는 닫지 않는다). 옮길 수 있는가는 부른 쪽의 초안 규칙(`layout-draft.ts`)이 정한다.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

import type { ListName } from '@/lib/database/layout-draft'
import { scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../drag-autoscroll'

const THRESHOLD = 4

export type DropSpot = { readonly list: ListName; readonly index: number; readonly allowed: boolean }
export type DragState = { readonly id: string; readonly over: DropSpot | null }

function spotAt(root: HTMLElement, x: number, y: number): { list: ListName; index: number } | null {
  const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-list]')
  if (!zone || !root.contains(zone)) return null
  let index = 0
  for (const row of zone.querySelectorAll<HTMLElement>('li[data-drag-id]')) {
    const box = row.getBoundingClientRect()
    if (y > box.top + box.height / 2) index += 1
  }
  return { list: zone.dataset.dropList as ListName, index }
}

export function useLayoutDrag(options: {
  readonly rootRef: RefObject<HTMLElement | null>
  readonly disabled: boolean
  readonly canDrop: (id: string, to: ListName) => boolean
  readonly onDrop: (id: string, to: ListName, index: number) => void
  readonly onStart: () => void
}): { readonly drag: DragState | null; readonly start: (event: ReactPointerEvent, id: string) => void } {
  const [drag, setDrag] = useState<DragState | null>(null)
  const latest = useRef(options)
  const cancel = useRef<(() => void) | null>(null)
  useEffect(() => {
    latest.current = options
    if (options.disabled) cancel.current?.()
  })
  useEffect(() => () => cancel.current?.(), [])

  const start = (event: ReactPointerEvent, id: string) => {
    if (latest.current.disabled || event.button !== 0 || cancel.current !== null) return
    // 글자가 선택되지 않게
    event.preventDefault()
    const { pointerId } = event
    const from = { x: event.clientX, y: event.clientY }
    let point = from
    let active = false
    let stopScroll: (() => void) | null = null

    const spot = (): DropSpot | null => {
      const root = latest.current.rootRef.current
      const found = root === null ? null : spotAt(root, point.x, point.y)
      return found === null ? null : { ...found, allowed: latest.current.canDrop(id, found.list) }
    }
    const update = () => setDrag({ id, over: spot() })
    const end = () => {
      stopScroll?.()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', end)
      cancel.current = null
      setDrag(null)
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      point = { x: e.clientX, y: e.clientY }
      if (!active) {
        if (Math.hypot(point.x - from.x, point.y - from.y) <= THRESHOLD) return
        active = true
        latest.current.onStart()
        const root = latest.current.rootRef.current
        if (root !== null) {
          const scroller = scrollerOf(root)
          stopScroll = startEdgeScroll({ targets: () => [{ element: scroller, axis: 'y' }], point: () => point, scrolled: update })
        }
      }
      update()
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      point = { x: e.clientX, y: e.clientY }
      const over = active ? spot() : null
      end()
      if (over !== null) latest.current.onDrop(id, over.list, over.index)
    }
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) end()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      end()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', end)
    cancel.current = end
  }

  return { drag, start }
}
