/**
 * 채우기 손잡이를 끄는 동안 (FH-1 · F-03-16) — 칸을 고른 때 받는 조각(`cell-clipboard-actions.ts` 가 내보낸다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 FH-1]
 *
 * 지나는 행까지의 채울 자리를 표를 담은 틀 안의 점선 상자 하나로 그린다(React 를 다시 그리지 않는다). 세로 위치만 본다 — 열은 늘지 않는다.
 * 놓으면 `drop`, `Esc` · 창을 벗어난 채 놓음은 그만둔다. 표의 위아래 끝에 가까우면 저절로 구른다(행 끌기와 같은 루프 · AS-1).
 */

import { fillSpan } from '@/lib/database/cell-fill'
import type { CellRect, FillSpan } from '@/lib/database/cell-range'
import { scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../../drag-autoscroll'

/** 이만큼 다음 행에 들어서야 그 행이 든다 — 손잡이가 모서리에 걸쳐 있어 누른 자리의 흔들림이 다음 행이 되지 않게. */
const INTO = 6
/** 이만큼 움직여야 끌기다 — 누르기만으로 화면이 구르지 않게. */
const THRESHOLD = 4

export function startFillDrag(input: {
  readonly table: HTMLTableElement
  readonly cells: ReadonlyMap<string, HTMLTableCellElement>
  readonly source: CellRect
  readonly y: number
  /** 표의 지금 행 · 열 — 끄는 동안 남의 변경으로 바뀔 수 있다. */
  readonly current: () => { readonly rows: readonly { readonly id: string }[]; readonly columns: readonly { readonly propertyId: string }[] }
  readonly drop: (span: FillSpan) => void
}): () => void {
  const { table, cells, source } = input
  const frame = table.parentElement!
  const box = (row: number, col: number): DOMRect => cells.get(`${row}:${col}`)!.getBoundingClientRect()
  /** 원본 범위의 네 끝이 지금 가리키는 행 · 열. */
  const ends = (): string => {
    const { rows, columns } = input.current()
    return [rows[source.top]?.id, rows[source.bottom]?.id, columns[source.left]?.propertyId, columns[source.right]?.propertyId].join()
  }
  const startedOn = ends()
  let point = { x: 0, y: input.y }
  let span: FillSpan | null = null
  let preview: HTMLDivElement | null = null
  let stopScroll: (() => void) | null = null
  let active = false

  /** 포인터의 높이가 가리키는 행 — 처음 범위 안(과 그 가장자리)이면 `null`. */
  const rowAt = (y: number): number | null => {
    if (y > box(source.bottom, source.left).bottom + INTO) {
      let row = source.bottom
      while (row + 1 < input.current().rows.length && box(row + 1, source.left).top + INTO < y) row += 1
      return row
    }
    if (y < box(source.top, source.left).top - INTO) {
      let row = source.top
      while (row > 0 && box(row - 1, source.left).bottom - INTO > y) row -= 1
      return row
    }
    return null
  }

  const update = (): void => {
    // 원본의 자리가 바뀌었다(남의 행 추가 · 옮기기) — 그만둔다(쓰지 않는다)
    if (ends() !== startedOn) return stop()
    const rowCount = input.current().rows.length
    const row = rowAt(point.y)
    span = row === null ? null : fillSpan(source, row, rowCount)
    if (span === null) {
      preview?.remove()
      preview = null
      return
    }
    if (preview === null) {
      preview = document.createElement('div')
      preview.dataset.testid = 'db-fill-preview'
      preview.setAttribute('aria-hidden', 'true')
      preview.className = 'pointer-events-none absolute z-[4] border-2 border-dashed border-blue-500 bg-blue-500/10'
      frame.appendChild(preview)
    }
    preview.dataset.rows = `${span.from}-${span.to}`
    const first = box(span.from, source.left)
    const last = box(span.to, source.right)
    const origin = frame.getBoundingClientRect()
    Object.assign(preview.style, {
      top: `${first.top - origin.top + frame.scrollTop}px`,
      left: `${first.left - origin.left + frame.scrollLeft}px`,
      width: `${Math.max(0, last.right - first.left)}px`,
      height: `${last.bottom - first.top}px`,
    })
  }

  const stop = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', stop)
    stopScroll?.()
    preview?.remove()
    preview = null
    document.body.style.userSelect = ''
  }
  const move = (event: MouseEvent): void => {
    // 놓는 것을 놓쳤다(창 밖 · 대화상자) — 쓰지 않는다
    if ((event.buttons & 1) === 0) return stop()
    point = { x: event.clientX, y: event.clientY }
    if (!active) {
      if (Math.abs(point.y - input.y) < THRESHOLD) return
      active = true
      window.getSelection()?.removeAllRanges()
      const scroller = scrollerOf(frame)
      if (scroller !== null) stopScroll = startEdgeScroll({ targets: () => [{ element: scroller, axis: 'y' }], point: () => point, scrolled: update })
    }
    update()
  }
  const up = (): void => {
    const done = ends() === startedOn ? span : null
    stop()
    if (done !== null) input.drop(done)
  }
  /** 표의 `Esc`(범위 풀기)보다 먼저 — 끌기만 그만둔다. */
  const key = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    stop()
  }

  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', stop)
  return stop
}
