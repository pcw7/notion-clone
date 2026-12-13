/**
 * 심플 테이블의 노드 뷰 — 열 폭 그리기 · 열 경계 끌기 (TW-1 · F-01-18)
 *
 * ⚠ 브라우저에서만 로드된다(`document` 를 쓴다).
 *
 * 정본: 00-canonical-data-model.md [보강 TW-1]
 *
 * 노드 뷰 없이도 `schema.ts` 의 toDOM 이 같은 모양(`div.blk-table > table > colgroup + tbody`)을 그린다 — 이 노드 뷰가 더하는 것은 둘이다.
 *   · 속성이 바뀌어도(undo · 협업 · 끌기 끝) DOM 을 새로 만들지 않고 `<colgroup>` · 표 폭만 고친다
 *   · 열 경계(첫 행 셀의 오른쪽 가장자리 ±`GRAB_PX`)를 끈다. **끄는 동안은 화면만 바뀐다**(`<col>` · 표 폭을 직접 쓴다 — 이 노드 뷰의
 *     `ignoreMutation` 이 표 바깥 변화를 PM 에 알리지 않는다). 트랜잭션은 **놓을 때 한 번**(`editTableCommand` `column_widths`) — Y.Doc 에
 *     포인터 움직임을 쓰지 않고, 실행 취소 한 번에 돌아온다
 *
 * 키보드로는 바꾸지 않는다(노션도 없다) · 읽기 전용(`view.editable` 이 거짓 — 권한 없음 · 잠금 · 버전 미리보기)이면 경계를 잡지 못한다.
 * 게시 화면은 편집기가 아니라 `app/p/public-blocks.tsx` 가 같은 폭을 그린다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import {
  COLUMN_HEADER_KEY,
  COLUMN_WIDTHS_KEY,
  columnWidthsStyle,
  DEFAULT_COLUMN_WIDTH_PX,
  fitColumnWidths,
  MAX_COLUMN_WIDTH_PX,
  MIN_COLUMN_WIDTH_PX,
  ROW_HEADER_KEY,
  type ColumnWidths,
} from '../block/table.ts'
import { attrRecord } from './attr-read.ts'
import { containerAt } from './pm-blocks.ts'
import { editTableCommand } from './table.ts'

/**
 * 열 경계를 잡는 폭(px) — 경계의 양쪽. 좁게 둔다: 이 안의 mousedown 은 PM 이 받지 못해(캐럿 · 셀 선택이 안 선다) 셀 가장자리를 눌러 캐럿을
 * 두려는 클릭을 먹는다(5px 일 때 "셀 맨 앞의 Backspace" e2e 가 셀 왼쪽 4px 를 눌러 캐럿이 서지 않았다).
 */
const GRAB_PX = 3
/** 폭을 가진 표가 아닐 때 측정한 폭이 기본 폭에서 이만큼 이내면 null(기본)로 둔다. */
const DEFAULT_TOLERANCE_PX = 2

function columnCount(node: PmNode): number {
  return node.firstChild?.childCount ?? 0
}

/** 표 노드 → 지금의 열 폭(열 수에 맞춘 것 · 없으면 null). */
function widthsOf(node: PmNode): ColumnWidths | null {
  return fitColumnWidths(attrRecord(node, 'props')[COLUMN_WIDTHS_KEY], columnCount(node))
}

export function tableNodeView(initial: PmNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement('div')
  dom.className = 'blk blk-table'
  dom.setAttribute('data-block-type', 'table')
  const table = dom.appendChild(document.createElement('table'))
  const colgroup = table.appendChild(document.createElement('colgroup'))
  const tbody = table.appendChild(document.createElement('tbody'))
  let current = initial
  let dragging = false

  const setFlag = (name: string, on: boolean): void => {
    if (on) dom.setAttribute(name, 'true')
    else dom.removeAttribute(name)
  }

  /** 열 폭을 DOM 에 — `<col>` 들 · 표의 고정 배치 · 폭. 폭이 없으면 자동 배치(지금의 모양). */
  const paintWidths = (widths: ColumnWidths | null): void => {
    const style = columnWidthsStyle(widths)
    colgroup.replaceChildren()
    if (style === null) {
      table.removeAttribute('style')
      setFlag('data-column-widths', false)
      return
    }
    table.setAttribute('style', style.table)
    for (const col of style.cols) {
      const el = document.createElement('col')
      el.setAttribute('style', col)
      colgroup.appendChild(el)
    }
    setFlag('data-column-widths', true)
  }

  // 마지막으로 그린 모양 — 셀 글자를 칠 때마다 도는 `update` 가 `<colgroup>` 을 다시 짓지 않게(바뀌었을 때만).
  let painted = ''
  const paint = (node: PmNode, force = false): void => {
    const props = attrRecord(node, 'props')
    const widths = widthsOf(node)
    const signature = JSON.stringify([props[COLUMN_HEADER_KEY] === true, props[ROW_HEADER_KEY] === true, widths])
    if (!force && signature === painted) return
    painted = signature
    setFlag('data-column-header', props[COLUMN_HEADER_KEY] === true)
    setFlag('data-row-header', props[ROW_HEADER_KEY] === true)
    paintWidths(widths)
  }
  paint(current, true)

  /** 첫 행의 셀들 — 열 경계의 자리를 잰다. */
  const firstRowCells = (): HTMLElement[] => {
    const row = tbody.firstElementChild
    return row ? [...row.children].filter((el): el is HTMLElement => el instanceof HTMLElement) : []
  }

  /** 포인터가 잡은 열 경계(그 열의 번호) — 없으면 -1. 읽기 전용이면 늘 -1. */
  const boundaryAt = (clientX: number, clientY: number): number => {
    if (!view.editable) return -1
    const box = table.getBoundingClientRect()
    if (clientY < box.top || clientY > box.bottom) return -1
    const cells = firstRowCells()
    for (let i = 0; i < cells.length; i += 1) {
      if (Math.abs(clientX - cells[i]!.getBoundingClientRect().right) <= GRAB_PX) return i
    }
    return -1
  }

  const setHover = (on: boolean): void => {
    if (on) dom.setAttribute('data-resize', 'hover')
    else if (!dragging) dom.removeAttribute('data-resize')
  }

  dom.addEventListener('mousemove', (event) => {
    if (dragging) return
    setHover(boundaryAt(event.clientX, event.clientY) >= 0)
  })
  dom.addEventListener('mouseleave', () => setHover(false))

  dom.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || dragging) return
    const index = boundaryAt(event.clientX, event.clientY)
    if (index < 0) return
    const pos = getPos()
    if (pos === undefined) return
    const blockId = containerAt(view.state.doc.resolve(pos + 1))?.id
    if (blockId === undefined) return
    event.preventDefault()
    event.stopPropagation()

    // 시작 폭 — 모델의 폭이 있으면 그것, 없으면(자동 배치였던 열) 지금 그려진 폭을 잰다. 기본 폭과 같은(±2px) 열은 null 로 둔다 —
    // 끌기 시작에 다른 열이 튀지 않고(고정 배치로 넘어가도 지금 모양 그대로), 건드리지 않은 열이 폭을 갖게 되지도 않는다.
    const cells = firstRowCells()
    const model = widthsOf(current)
    const base: ColumnWidths = cells.map((cell, i) => {
      const saved = model?.[i] ?? null
      if (saved !== null) return saved
      const measured = Math.round(cell.getBoundingClientRect().width)
      return Math.abs(measured - DEFAULT_COLUMN_WIDTH_PX) <= DEFAULT_TOLERANCE_PX ? null : Math.min(Math.max(measured, MIN_COLUMN_WIDTH_PX), MAX_COLUMN_WIDTH_PX)
    })
    const startWidth = Math.round(cells[index]!.getBoundingClientRect().width)
    const startX = event.clientX
    let next: ColumnWidths = base
    dragging = true
    dom.setAttribute('data-resize', 'drag')
    paintWidths(base.map((w, i) => (i === index ? startWidth : w)))

    const move = (e: MouseEvent): void => {
      const px = Math.min(Math.max(Math.round(startWidth + (e.clientX - startX)), MIN_COLUMN_WIDTH_PX), MAX_COLUMN_WIDTH_PX)
      next = base.map((w, i) => (i === index ? px : w))
      paintWidths(next)
    }
    const up = (): void => {
      document.removeEventListener('mousemove', move, true)
      document.removeEventListener('mouseup', up, true)
      dragging = false
      dom.removeAttribute('data-resize')
      // 놓을 때 한 번 — 트랜잭션이 없으면(바뀐 것 없음) 모델의 폭으로 되돌려 그린다.
      const done = editTableCommand(blockId, { kind: 'column_widths', widths: next })(view.state, view.dispatch.bind(view))
      if (!done) paint(current, true)
    }
    document.addEventListener('mousemove', move, true)
    document.addEventListener('mouseup', up, true)
  })

  return {
    dom,
    contentDOM: tbody,
    update(node) {
      if (node.type !== current.type) return false
      current = node
      if (!dragging) paint(node)
      return true
    },
    // 표 바깥(`<colgroup>` · 표 · 감싸개)의 DOM 변화는 PM 이 읽지 않는다 — 열 폭 · 끌기 중의 `<col>` 쓰기. 안(tbody)만 본다.
    ignoreMutation(mutation) {
      if (mutation.type === 'selection') return false
      return !tbody.contains(mutation.target)
    },
    // 끄는 동안과 경계를 누르는 마우스는 PM 이 받지 않는다(셀 선택 · 캐럿이 따라 움직이지 않게).
    stopEvent(event) {
      if (dragging) return true
      return event.type === 'mousedown' && event instanceof MouseEvent && boundaryAt(event.clientX, event.clientY) >= 0
    },
  }
}
