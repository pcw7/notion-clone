/**
 * 여백을 끌어 블록 고르기 — 끄는 동안 (MQ-1 · F-01-09). 마우스가 처음 움직일 때 받는다(`marquee-listen.ts`).
 *
 * 좌표는 **프레임 기준**이다(`block-gutter.tsx` 와 같다): 시작점이 문서의 자리에 붙어 있어 굴러가도 따라가고, 줄의 자리는 한 번 재면 스크롤에
 * 변하지 않는다. 문서가 바뀌거나(남의 편집) 크기가 바뀌면 다시 잰다. 사각형은 편집기 DOM 의 **바깥**에 그린다.
 */

import { Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { BlockSelection, isBlockSelection, releaseToTextCommand, selectBlocksById } from '@/lib/editor/block-selection'
import { caretAtTail } from '@/lib/editor/body-tail'
import { marqueeEntries, marqueeHit, marqueeRect, type MarqueeLine } from '@/lib/editor/marquee'
import { containerAt, findContainerById } from '@/lib/editor/pm-blocks'
import { blockIdOf } from '@/lib/editor/attr-read'
import { startEdgeScroll } from '../drag-autoscroll'

export type MarqueeDragOptions = {
  view: EditorView
  frame: HTMLElement
  /** 누른 자리 — 프레임 기준. */
  start: { readonly x: number; readonly y: number }
  /** 지금 고른 것에 더한다. */
  add: boolean
  isCollapsed: (blockId: string) => boolean
}

export type MarqueeDrag = {
  /** 화면 좌표. */
  move(x: number, y: number): void
  finish(): void
  /** 끌기 전의 선택으로 되돌리고 끝낸다. */
  cancel(): void
}

/** 끌기 전의 선택 — 블록 id 로 든다(남의 편집이 문서를 통째로 갈아도 남는다). */
type Base = { anchorId: string; headId: string; picked?: readonly string[] } | { from: number; to: number }

function baseOf(view: EditorView): Base {
  const sel = view.state.selection
  if (isBlockSelection(sel)) {
    const idAt = (pos: number): string => {
      const node = view.state.doc.nodeAt(pos)
      return node ? blockIdOf(node) : ''
    }
    // 떨어진 선택(NS-1) — `Shift` 는 마지막에 누른 블록에서 넓히고, 취소는 떨어진 그대로 되돌린다
    if (sel.picked) return { anchorId: idAt(sel.$anchorBlock.pos), headId: idAt(sel.$anchorBlock.pos), picked: sel.blockIds }
    return { anchorId: idAt(sel.rootPositions[0]), headId: idAt(sel.rootPositions[sel.rootPositions.length - 1]) }
  }
  return { from: sel.anchor, to: sel.head }
}

/** 스크롤하는 조상(옆 보기의 창) — 없으면 문서. */
function scrollerOf(from: HTMLElement): Element {
  for (let el = from.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el
  }
  return document.scrollingElement ?? document.documentElement
}

/** 화면의 그 점에 브라우저가 두는 캐럿 — 옛 Safari 에는 `caretRangeFromPoint` 만 있다. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const caret = document.caretPositionFromPoint?.(x, y)
  if (caret) return { node: caret.offsetNode, offset: caret.offset }
  const range = document.caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

/** 본문 칸의 마지막 블록 아래를 눌렀으면 이어 쓰게 한다(BE-1) — 아니면 아무것도 하지 않고 false. */
export function clickTail(view: EditorView, at: { x: number; y: number }): boolean {
  const last = view.isDestroyed ? null : view.dom.querySelector(':scope > .blk-group')?.lastElementChild
  if (!last || !view.editable) return false
  const box = view.dom.getBoundingClientRect()
  if (at.x < box.left || at.x > box.right || at.y <= last.getBoundingClientRect().bottom) return false
  view.focus()
  view.dispatch(caretAtTail(view.state).scrollIntoView())
  return true
}

/** 끌지 않고 눌렀다 — `marquee-listen.ts` 가 막아 둔 원래의 일. */
export function clickThrough(view: EditorView, inside: boolean, at: { x: number; y: number }, shift: boolean): void {
  if (view.isDestroyed || (!shift && clickTail(view, at))) return
  if (!inside) {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    releaseToTextCommand()(view.state, view.dispatch.bind(view))
    return
  }
  // `Shift` 로 글 선택을 늘리던 것 — 캐럿이 편집기에 있었을 때만
  const extend = shift && view.hasFocus()
  if (view.editable) view.focus()
  // 브라우저가 누르기에 두는 자리와 같은 곳
  const caret = caretAt(at.x, at.y)
  if (!caret || !view.dom.contains(caret.node)) {
    releaseToTextCommand()(view.state, view.dispatch.bind(view))
    return
  }
  const { doc, selection } = view.state
  const $pos = doc.resolve(view.posAtDOM(caret.node, caret.offset))
  let next: Selection = TextSelection.near($pos)
  if (shift && isBlockSelection(selection)) {
    const info = containerAt(next.$from)
    if (info) next = BlockSelection.create(doc, selection.$anchorBlock.pos, info.pos)
  } else if (extend) next = TextSelection.between(doc.resolve(selection.anchor), next.$head)
  view.dispatch(view.state.tr.setSelection(next).setMeta('pointer', true))
}

export function startMarqueeDrag({ view, frame, start, add, isCollapsed }: MarqueeDragOptions): MarqueeDrag {
  const base = baseOf(view)
  let point: { x: number; y: number } | null = null
  let lines: MarqueeLine[] | null = null
  let measuredDoc = view.state.doc
  let column: string | null = null
  let done = false

  const box = document.createElement('div')
  box.className = 'blk-marquee'
  box.setAttribute('aria-hidden', 'true')
  frame.appendChild(box)
  frame.setAttribute('data-marquee', '')
  // 끝나면 곧바로 단축키가 듣게 — 그리고 블록 선택을 DOM 에 반영하게
  window.getSelection()?.removeAllRanges()
  if (view.editable) view.focus()

  const measure = (): MarqueeLine[] => {
    measuredDoc = view.state.doc
    const origin = frame.getBoundingClientRect()
    const out: MarqueeLine[] = []
    for (const entry of marqueeEntries(view.state.doc, isCollapsed)) {
      const dom = view.nodeDOM(entry.pos)
      const content = !(dom instanceof HTMLElement) ? null : entry.whole ? dom : (dom.firstElementChild as HTMLElement | null)
      if (!content) continue
      const r = content.getBoundingClientRect()
      if (r.height === 0) continue
      out.push({ ...entry, box: { left: r.left - origin.left, right: r.right - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top } })
    }
    return out
  }

  /** 끌기 전의 선택(블록이면 지금의 자리 · 없어졌으면 null). */
  const baseRange = (): { from: number; to: number } | null => {
    if (!('anchorId' in base)) return null
    const a = findContainerById(view.state.doc, base.anchorId)
    const b = findContainerById(view.state.doc, base.headId)
    const from = a?.pos ?? b?.pos
    const to = b?.pos ?? a?.pos
    return from === undefined || to === undefined ? null : { from, to }
  }

  /** 닿은 것이 없을 때 · 취소 — 끌기 전으로. `keepBlocks` 가 아니면 블록 선택은 글 자리로 푼다. */
  const restore = (keepBlocks: boolean): void => {
    const doc = view.state.doc
    const range = baseRange()
    let next: Selection
    const picked = keepBlocks && 'picked' in base && base.picked !== undefined ? selectBlocksById(doc, base.picked, base.anchorId) : null
    if (picked !== null) next = picked
    else if (range !== null && keepBlocks) next = BlockSelection.create(doc, range.from, range.to)
    else {
      const at = 'from' in base ? base.from : (range?.from ?? 0)
      next = Selection.near(doc.resolve(Math.min(Math.max(at, 0), doc.content.size)), 1)
    }
    if (!next.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(next))
  }

  const update = (): void => {
    if (done || point === null || view.isDestroyed) return
    if (lines === null || measuredDoc !== view.state.doc) lines = measure()
    const origin = frame.getBoundingClientRect()
    const x = point.x - origin.left
    const y = point.y - origin.top
    const rect = marqueeRect(start.x, start.y, x, y)
    box.style.left = `${rect.left}px`
    box.style.top = `${rect.top}px`
    box.style.width = `${rect.right - rect.left}px`
    box.style.height = `${rect.bottom - rect.top}px`

    const hit = marqueeHit(lines, rect, column)
    if (hit === null) {
      restore(add)
      return
    }
    column = hit.column
    let { from, to } = hit
    const before = add ? baseRange() : null
    if (before !== null) {
      from = Math.min(from, before.from, before.to)
      to = Math.max(to, before.from, before.to)
    }
    // 움직이는 쪽(head)은 끄는 방향이다 — 이어서 누르는 Shift+↑↓ 가 그쪽을 옮긴다
    const [anchor, head] = y >= start.y ? [from, to] : [to, from]
    // 그대로면 선택을 만들지도 않는다 — 블록이 많으면 만드는 것만 몇 ms 다
    const now = view.state.selection
    if (isBlockSelection(now) && now.$anchorBlock.pos === anchor && now.$headBlock.pos === head) return
    view.dispatch(view.state.tr.setSelection(BlockSelection.create(view.state.doc, anchor, head)))
  }

  const remeasure = (): void => {
    lines = null
    update()
  }
  // 남의 편집 · 늦게 선 이미지 · 표 — 선택의 표시(속성)는 보지 않는다
  const mutations = new MutationObserver(() => {
    if (measuredDoc !== view.state.doc) remeasure()
  })
  mutations.observe(view.dom, { childList: true, subtree: true, characterData: true })
  let size = `${view.dom.clientWidth}x${view.dom.clientHeight}`
  const resizes = new ResizeObserver(() => {
    const next = `${view.dom.clientWidth}x${view.dom.clientHeight}`
    if (next === size) return
    size = next
    remeasure()
  })
  resizes.observe(view.dom)

  const scroller = scrollerOf(frame)
  const stopScroll = startEdgeScroll({
    targets: () => (point === null ? [] : [{ element: scroller, axis: 'y' }]),
    point: () => point ?? { x: 0, y: 0 },
    scrolled: update,
  })

  const end = (): void => {
    done = true
    stopScroll()
    mutations.disconnect()
    resizes.disconnect()
    box.remove()
    frame.removeAttribute('data-marquee')
  }

  return {
    move(x, y) {
      if (done) return
      // 창 밖으로 나간 포인터는 창의 끝으로 — 사각형이 문서를 넓히지 않게
      point = { x: Math.min(Math.max(x, 0), window.innerWidth - 1), y: Math.min(Math.max(y, 0), window.innerHeight - 1) }
      update()
    },
    finish() {
      if (done) return
      end()
      if (view.isDestroyed) return
      const sel = view.state.selection
      if (!isBlockSelection(sel)) return
      if (view.editable) view.focus()
      else {
        // 읽기 전용은 편집기가 포커스를 받지 않는다 — 브라우저의 선택을 직접 걸어야 복사(Mod+C)가 편집기에 온다
        const anchor = view.domAtPos(sel.anchor)
        const head = view.domAtPos(sel.head)
        window.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset)
      }
    },
    cancel() {
      if (done) return
      end()
      if (!view.isDestroyed) restore(true)
    },
  }
}
