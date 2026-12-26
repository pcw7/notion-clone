/**
 * 표의 행 · 열 끌기(TB-1 · F-01-18 · 화면) — 손잡이를 `DRAG_START_PX` 넘게 끌면 옮기기, 안 넘으면 손잡이의 누르기(메뉴)가 그대로 선다.
 *
 * `table-controls.tsx`(늦게 받는 조각)만 부른다. 끄는 동안 문서를 건드리지 않는다 — 놓을 자리의 선과 끄는 행 · 열의 덮개를 그릴 값만
 * 내고, 놓을 때 한 번 `onDrop` 을 부른다. 매 프레임 지금의 문서 · DOM 에서 다시 잰다(동료가 행 · 열을 바꿔도 맞는 자리): 끄는 행은
 * 행 id 로 다시 찾고(사라졌으면 그만둔다) · 열은 id 가 없어 시작 때와 열 수가 다르면 그만둔다. Esc · 포인터 취소로 그만둔다. 가로로
 * 넘치는 표에서 열을 끌면 가장자리에서 저절로 굴린다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { tableShape, type AnyTableEdit } from '@/lib/editor/table'
import { tableRowIds } from '@/lib/editor/table-structure'

/** 이만큼(px) 넘게 움직여야 끌기다. */
const DRAG_START_PX = 5
/** 감싸개의 가장자리 안쪽 이만큼에서 저절로 굴린다 · 한 프레임에 굴리는 양. */
const SCROLL_EDGE_PX = 40
const SCROLL_STEP_PX = 10

/** 프레임 기준 사각. */
export type Box = { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
/** 그릴 것 — 끄는 행 · 열의 덮개 · 놓을 자리의 선(제자리면 null). */
export type DragMark = { readonly axis: 'row' | 'column'; readonly dim: Box; readonly line: Box | null }

export type TableDragOptions = {
  readonly view: EditorView
  readonly frame: HTMLElement
  readonly blockId: string
  readonly axis: 'row' | 'column'
  /** 누른 손잡이의 행 · 열 번호. */
  readonly index: number
  readonly start: { readonly pointerId: number; readonly clientX: number; readonly clientY: number }
  /** 5px 를 넘었다 — 뒤따르는 누르기(click)는 메뉴가 아니다. */
  readonly onStart: () => void
  readonly onMark: (mark: DragMark) => void
  /** 놓았다 — 옮길 것이 있을 때만 `change`. */
  readonly onDrop: (change: AnyTableEdit | null) => void
  /** 끝났다(놓음 · 그만둠 · 누르기만) — 그린 것을 치운다. `dragged` 는 끌기였는가. */
  readonly onEnd: (dragged: boolean) => void
}

/** 끌기를 건다 — 돌려주는 함수는 그만두기(화면이 사라질 때). */
export function startTableDrag(options: TableDragOptions): () => void {
  const { view, frame, blockId, axis, index, start } = options
  const rowId = axis === 'row' ? (tableRowIds(view.state.doc, blockId)?.[index] ?? null) : null
  const columns = tableShape(view.state.doc, blockId)?.columns ?? 0
  let x = start.clientX
  let y = start.clientY
  let dragging = false
  let frameId = 0
  let done = false
  let painted = ''

  /** 지금의 문서 · DOM 에서 잰다 — 그만둬야 하면 null. */
  const measure = (): { mark: DragMark; change: AnyTableEdit | null; wrap: HTMLElement } | null => {
    if (view.isDestroyed || !view.editable) return null
    const shape = tableShape(view.state.doc, blockId)
    if (shape === null) return null
    let from: number
    if (axis === 'row') {
      from = rowId === null ? -1 : (tableRowIds(view.state.doc, blockId)?.indexOf(rowId) ?? -1)
    } else {
      from = shape.columns === columns ? index : -1
    }
    if (from < 0) return null
    const wrap = view.dom.querySelector<HTMLElement>(`[data-block-id="${blockId}"] .blk-table`)
    const table = wrap?.querySelector<HTMLTableElement>(':scope > table')
    if (!wrap || !table) return null
    const rows = [...table.querySelectorAll<HTMLElement>(':scope > tbody > tr')]
    const items = axis === 'row' ? rows : rows[0] ? [...rows[0].querySelectorAll<HTMLElement>(':scope > td')] : []
    const rects = items.map((el) => el.getBoundingClientRect())
    const own = rects[from]
    if (own === undefined) return null

    const box = frame.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    const tableRect = table.getBoundingClientRect()
    // 가로로 넘치는 표는 감싸개에 보이는 만큼만 그린다.
    const left = Math.max(tableRect.left, wrapRect.left)
    const right = Math.min(tableRect.right, wrapRect.right)
    const at = (l: number, t: number, w: number, h: number): Box => ({ left: l - box.left, top: t - box.top, width: Math.max(0, w), height: Math.max(0, h) })

    const boundary = rects.filter((r) => (axis === 'row' ? r.top + r.height / 2 < y : r.left + r.width / 2 < x)).length
    const to = boundary > from ? boundary - 1 : boundary
    const edge = boundary < rects.length ? (axis === 'row' ? rects[boundary]!.top : rects[boundary]!.left) : axis === 'row' ? rects[rects.length - 1]!.bottom : rects[rects.length - 1]!.right
    const dim =
      axis === 'row'
        ? at(left, own.top, right - left, own.height)
        : at(Math.max(own.left, left), tableRect.top, Math.min(own.right, right) - Math.max(own.left, left), tableRect.height)
    let line: Box | null = null
    if (to !== from) {
      line = axis === 'row' ? at(left, edge - 1.5, right - left, 3) : at(Math.min(Math.max(edge, left), right) - 1.5, tableRect.top, 3, tableRect.height)
    }
    const change: AnyTableEdit | null = to === from ? null : { kind: axis === 'row' ? 'move_row' : 'move_column', from, to }
    return { mark: { axis, dim, line }, change, wrap }
  }

  const finish = (): void => {
    if (done) return
    done = true
    cancelAnimationFrame(frameId)
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('keydown', onKey, true)
    document.body.removeAttribute('data-table-drag')
    options.onEnd(dragging)
  }

  const paint = (): ReturnType<typeof measure> => {
    const measured = measure()
    if (measured === null) {
      finish()
      return null
    }
    const signature = JSON.stringify(measured.mark)
    if (signature !== painted) {
      painted = signature
      options.onMark(measured.mark)
    }
    return measured
  }

  const tick = (): void => {
    const measured = paint()
    if (measured === null) return
    if (axis === 'column') {
      const rect = measured.wrap.getBoundingClientRect()
      if (x > rect.right - SCROLL_EDGE_PX) measured.wrap.scrollLeft += SCROLL_STEP_PX
      else if (x < rect.left + SCROLL_EDGE_PX) measured.wrap.scrollLeft -= SCROLL_STEP_PX
    }
    frameId = requestAnimationFrame(tick)
  }

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== start.pointerId) return
    x = event.clientX
    y = event.clientY
    if (!dragging) {
      if (Math.hypot(x - start.clientX, y - start.clientY) <= DRAG_START_PX) return
      dragging = true
      document.body.setAttribute('data-table-drag', 'true')
      options.onStart()
      tick()
      return
    }
    paint()
  }
  const onUp = (event: PointerEvent): void => {
    if (event.pointerId !== start.pointerId) return
    if (dragging) {
      x = event.clientX
      y = event.clientY
      const measured = measure()
      options.onDrop(measured?.change ?? null)
    }
    finish()
  }
  const onCancel = (event: PointerEvent): void => {
    if (event.pointerId === start.pointerId) finish()
  }
  const onKey = (event: KeyboardEvent): void => {
    if (!dragging || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    finish()
  }

  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  window.addEventListener('keydown', onKey, true)
  return finish
}
