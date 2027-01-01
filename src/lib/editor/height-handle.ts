/**
 * 높이 손잡이 — PDF(`pdf-view.ts`) · 임베드(`embed-view-impl.ts`)가 함께 쓴다(둘 다 늦게 받는다). 가로 구분선(`role="separator"`) ·
 * 끄는 동안은 화면 높이만 바꾸고 놓을 때 한 번 저장한다 · ↑↓ 20px(Shift 100px).
 */

import type { EditorView } from '@tiptap/pm/view'

import { element } from './node-view-dom.ts'

export function heightHandle(host: {
  /** 클래스(`blk-{name}-resize` · `blk-{name}-resizing`)와 `data-testid` 의 앞 글. */
  readonly name: 'pdf' | 'embed'
  readonly label: string
  readonly min: number
  readonly max: number
  readonly dom: HTMLElement
  readonly view: EditorView
  readonly clamp: (height: number) => number
  /** 지금 화면의 높이. */
  readonly height: () => number
  /** 끄는 동안의 높이를 바꾸고 앞의 값을 준다 — `null` 은 끌고 있지 않다. */
  readonly swapDrag: (next: number | null) => number | null
  readonly apply: () => void
  readonly save: (height: number) => void
}): HTMLElement {
  const { name, dom, view } = host
  const handle = element('div', `blk-${name}-resize`)
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'horizontal')
  handle.setAttribute('aria-label', host.label)
  handle.setAttribute('aria-valuemin', String(host.min))
  handle.setAttribute('aria-valuemax', String(host.max))
  handle.setAttribute('data-testid', `${name}-resize`)
  handle.tabIndex = 0

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !view.editable) return
    event.preventDefault()
    const startY = event.clientY
    const startHeight = host.height()
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // 캡처를 못 해도 끌기는 된다
    }
    dom.classList.add(`blk-${name}-resizing`)
    host.swapDrag(startHeight)
    const move = (e: PointerEvent): void => {
      host.swapDrag(host.clamp(startHeight + e.clientY - startY))
      host.apply()
    }
    const done = (e: PointerEvent): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', done)
      handle.removeEventListener('pointercancel', done)
      dom.classList.remove(`blk-${name}-resizing`)
      const final = host.swapDrag(null)
      if (e.type === 'pointerup' && final !== null) host.save(final)
      host.apply()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', done)
    handle.addEventListener('pointercancel', done)
  })

  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (!view.editable) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 100 : 20
    host.save(host.height() + (event.key === 'ArrowDown' ? step : -step))
  })

  return handle
}
