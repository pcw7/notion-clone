/**
 * 블록 노드 뷰가 함께 쓰는 작은 DOM 도우미 — 첫 청크의 뷰(`image-view.ts` · `code-view.ts` 등)와 늦게 받는 뷰(`source-view.ts` · `video-view.ts` 등)가 쓴다.
 * 첫 청크가 늦게 받는 몸통(`source-view.ts`)을 끌어오지 않게 따로 둔다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { draggedImageWidth, readImageLayout, steppedImageWidth, type ImageAlign, type ImageHandleSide } from '../block/image.ts'
import { blockIdOf } from './attr-read.ts'
import { setImageLayoutCommand } from './image-block.ts'

/** 컨테이너의 blockId — 노드 뷰는 내용 노드만 받으므로 위로 올라간다. 아직 문서에 없으면 빈 글. */
export function containerIdAt(view: EditorView, getPos: () => number | undefined): string {
  const pos = getPos()
  if (pos === undefined) return ''
  const $pos = view.state.doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name === 'blockContainer') return blockIdOf(node)
  }
  return ''
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

/** 폭을 바꾸는 블록의 차이 — 클래스 · `data-testid` · CSS 변수의 앞 글(`name`) · 접근 이름 · 크기를 알려 주는 안쪽 요소와 그 사건. */
export type WidthTarget = {
  readonly name: 'image' | 'video'
  readonly noun: '그림' | '비디오'
  readonly media: 'img' | 'video'
  readonly loaded: 'load' | 'loadedmetadata'
}

/**
 * 폭 손잡이(10n-64 · 정본 §3.4 [보강 10n-63] ④) — 슬라이더다(`role="slider"` · 지금 폭의 % · ←→ 5%씩 · Home · End). 끄는 동안은 CSS 변수로만
 * 미리 보이고(문서를 고치지 않는다 — 끄는 걸음마다 Y.Doc 에 쓰면 되돌리기 · 협업이 걸음 수만큼 늘어난다) 놓을 때 한 번 쓴다
 * (`setImageLayoutCommand` — 정렬은 그대로). 두 번 누르면 원래 크기(폭을 지운다).
 */
export function layoutWidthHandle(
  target: WidthTarget,
  host: {
    readonly dom: HTMLElement
    readonly view: EditorView
    readonly getPos: () => number | undefined
    /** 지금 노드의 `format` — 뷰의 노드는 갱신마다 바뀐다. */
    readonly format: () => unknown
    readonly render: () => void
  },
  side: ImageHandleSide,
  frame: HTMLElement,
): HTMLElement {
  const { dom, view, getPos, render } = host
  const { name, noun } = target
  const handle = element('span', `blk-${name}-handle`)
  handle.dataset.side = side
  handle.setAttribute('data-testid', `${name}-resize-${side}`)
  handle.setAttribute('role', 'slider')
  handle.setAttribute('aria-label', side === 'left' ? `${noun} 폭(왼쪽 손잡이)` : `${noun} 폭`)
  handle.setAttribute('aria-valuemin', '10')
  handle.setAttribute('aria-valuemax', '100')
  handle.tabIndex = 0
  const ratioNow = (): number => {
    const column = dom.getBoundingClientRect().width
    return column > 0 ? Math.min(1, frame.getBoundingClientRect().width / column) : 1
  }
  const syncValue = (): void => handle.setAttribute('aria-valuenow', String(Math.round(ratioNow() * 100)))
  // 안쪽 것이 다 불러와지면 원래 크기의 폭을 안다
  queueMicrotask(syncValue)
  frame.querySelector(target.media)?.addEventListener(target.loaded, syncValue)
  const commit = (width: number | null): void => {
    const id = containerIdAt(view, getPos)
    if (id === '' || !view.editable) return
    // 같은 값이면 명령이 거절한다 — 미리보기를 지우려 그 자리에서 다시 그린다
    const refocus = document.activeElement === handle
    if (!setImageLayoutCommand(id, { width })(view.state, view.dispatch.bind(view))) render()
    // 다시 그리며 손잡이가 새로 섰다 — 키로 바꾸던 손잡이면 같은 쪽에 포커스를 돌려준다
    if (refocus) dom.querySelector<HTMLElement>(`.blk-${name}-handle[data-side="${side}"]`)?.focus()
  }
  let drag: { startX: number; startPx: number; column: number; align: ImageAlign; width: number } | null = null
  handle.addEventListener('mousedown', (event) => event.preventDefault())
  handle.addEventListener('pointerdown', (event) => {
    if (!view.editable || event.button !== 0) return
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    const align = readImageLayout(host.format()).align
    drag = { startX: event.clientX, startPx: frame.getBoundingClientRect().width, column: dom.getBoundingClientRect().width, align, width: ratioNow() }
    dom.dataset.resizing = 'true'
  })
  handle.addEventListener('pointermove', (event) => {
    if (drag === null) return
    drag.width = draggedImageWidth(drag.startPx, event.clientX - drag.startX, drag.column, side, drag.align)
    dom.dataset.width = String(drag.width)
    dom.style.setProperty(`--blk-${name}-width`, `${drag.width * 100}%`)
    handle.setAttribute('aria-valuenow', String(Math.round(drag.width * 100)))
  })
  const finish = (event: PointerEvent): void => {
    if (drag === null) return
    const moved = Math.abs(event.clientX - drag.startX) > 2
    const width = drag.width
    drag = null
    delete dom.dataset.resizing
    if (moved) commit(width)
  }
  handle.addEventListener('pointerup', finish)
  handle.addEventListener('pointercancel', () => {
    drag = null
    delete dom.dataset.resizing
    render()
  })
  handle.addEventListener('dblclick', (event) => {
    event.preventDefault()
    commit(null)
  })
  handle.addEventListener('keydown', (event) => {
    const next = steppedImageWidth(ratioNow(), event.key)
    if (next === null) return
    event.preventDefault()
    commit(next)
  })
  return handle
}
