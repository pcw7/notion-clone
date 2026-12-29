/**
 * 링크에 올려놓기를 지켜본다 — 언제 창이 서고 접히는가 (LH-1 · F-01-03 · 정본 [보강 LH-1])
 *
 * 마우스를 0.3초 두면 서고, 떠나면 0.2초 뒤 접는다(창 위로 옮기면 남는다). 누르는 중 · 끌기 · 치는 중 · 서식 툴바가 떠 있으면 서지 않는다.
 * 치거나 굴리거나 Esc 를 누르면 접는다. 고치는 중에는 마우스가 떠나도 남는다. 만지는 화면(터치 · 펜)에서는 서지 않는다.
 *
 * ⚠ 늦게 받는다(`use-link-hover.ts`) — 브라우저에서만 돈다.
 */

import type { Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { findLinkRange, linkRangeAt, linkRefOf, type LinkRange, type LinkRef } from '@/lib/editor/link-range'
import { textLinkOf } from '@/lib/editor/text-link-events'

const OPEN_AFTER_MS = 300
const CLOSE_AFTER_MS = 200

export type LinkCard = {
  /** 새로 설 때마다 다르다 — 창의 상태가 처음으로 돌아간다. */
  readonly key: number
  readonly view: EditorView
  readonly ref: LinkRef
  /** 글을 고칠 수 있는가(글자만으로 된 링크). */
  readonly plain: boolean
  /** 프레임 기준 — 링크의 위 · 아래 · 왼쪽. */
  readonly at: { readonly top: number; readonly bottom: number; readonly left: number }
  readonly editing: boolean
  readonly actions: {
    /** 마우스가 창 위에 있는가 — 있는 동안 접지 않는다. */
    readonly hold: (held: boolean) => void
    readonly edit: () => void
    readonly close: (focusEditor: boolean) => void
  }
}

export type LinkHoverWatch = {
  readonly sync: (tr: Transaction) => void
  readonly openEdit: () => boolean
  readonly close: () => void
}

const inCard = (target: EventTarget | null) => target instanceof Element && target.closest('[data-link-card]') !== null

export function watchLinkHover(view: EditorView, frame: () => HTMLElement | null, show: (card: LinkCard | null) => void): LinkHoverWatch {
  let card: LinkCard | null = null
  let armed: string | null = null
  let openTimer = 0
  let closeTimer = 0
  let serial = 0
  let last = ''
  let listening = false

  const cancelOpen = () => {
    window.clearTimeout(openTimer)
    armed = null
  }
  const cancelClose = () => window.clearTimeout(closeTimer)

  /** 창 전체의 듣기는 서려 하거나 서 있는 동안만 건다. */
  const listen = (on: boolean) => {
    if (on === listening) return
    listening = on
    const method = on ? 'addEventListener' : 'removeEventListener'
    window[method]('keydown', onKey as EventListener, true)
    window[method]('pointerdown', onPress, true)
    window[method]('scroll', onScroll, true)
  }

  const close = (focusEditor = false) => {
    cancelOpen()
    cancelClose()
    listen(false)
    if (card === null) return
    card = null
    show(null)
    if (focusEditor && !view.isDestroyed) view.focus()
  }

  const leave = () => {
    cancelOpen()
    cancelClose()
    if (card === null) return listen(false)
    if (!card.editing) closeTimer = window.setTimeout(() => close(), CLOSE_AFTER_MS)
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    if (event.key === 'Escape' && card !== null) {
      // 이 Esc 는 창만 접는다 — 편집기의 블록 고르기 · 피크 닫기로 넘기지 않는다
      event.preventDefault()
      event.stopPropagation()
      return close(card.editing)
    }
    if (!inCard(event.target)) close()
  }
  const onPress = (event: Event) => {
    if (!inCard(event.target)) close()
  }
  const onScroll = (event: Event) => {
    if (event.target instanceof Node && event.target.contains(view.dom)) close(card?.editing === true)
  }

  const open = (range: LinkRange, rect: { top: number; bottom: number; left: number }, editing: boolean) => {
    const box = frame()?.getBoundingClientRect()
    if (box === undefined) return
    cancelOpen()
    cancelClose()
    serial += 1
    card = {
      key: serial,
      view,
      ref: linkRefOf(view.state.doc, range),
      plain: range.plain,
      at: { top: rect.top - box.top, bottom: rect.bottom - box.top, left: rect.left - box.left },
      editing,
      actions: {
        hold: (held) => (held ? (cancelOpen(), cancelClose()) : leave()),
        edit: () => {
          if (card === null) return
          cancelClose()
          card = { ...card, editing: true }
          show(card)
        },
        close,
      },
    }
    listen(true)
    show(card)
  }

  view.dom.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || card?.editing === true) return
    // 화면이 바뀌어 온 사건(마우스는 그대로)은 움직임이 아니다 — 치는 중에 다시 서지 않게
    const point = `${event.clientX},${event.clientY}`
    if (point === last) return
    last = point
    if (event.buttons !== 0) return cancelOpen()
    const link = textLinkOf(view, event.target)
    if (link === null) return leave()
    const range = linkRangeAt(view.state.doc, view.posAtDOM(link, 0))
    if (range === null) return leave()
    const key = `${range.from}:${range.to}:${range.href}`
    if (card !== null) {
      const now = findLinkRange(view.state.doc, card.ref)
      if (now !== null && now.from === range.from) return (cancelOpen(), cancelClose())
      leave()
    }
    if (armed === key) return
    cancelOpen()
    armed = key
    listen(true)
    const { clientX, clientY } = event
    openTimer = window.setTimeout(() => {
      armed = null
      if (view.isDestroyed || !link.isConnected || frame()?.querySelector('.blk-format-toolbar') != null) return
      const current = linkRangeAt(view.state.doc, view.posAtDOM(link, 0))
      if (current === null) return
      // 여러 줄에 걸친 링크는 마우스가 있는 줄에 선다
      const rects = [...link.getClientRects()]
      const rect = rects.find((r) => r.left <= clientX && clientX <= r.right && r.top <= clientY && clientY <= r.bottom) ?? link.getBoundingClientRect()
      open(current, rect, false)
    }, OPEN_AFTER_MS)
  })
  view.dom.addEventListener('pointerleave', leave)
  view.dom.addEventListener('pointerdown', () => close())
  view.dom.addEventListener('dragstart', () => close())
  view.dom.addEventListener('keydown', cancelOpen)

  return {
    sync: (tr) => {
      if (card !== null && !card.editing && tr.docChanged && findLinkRange(view.state.doc, card.ref) === null) close()
    },
    openEdit: () => {
      const { selection, doc } = view.state
      if (!view.editable || !selection.empty) return false
      const range = linkRangeAt(doc, selection.head)
      if (range === null) return false
      open(range, view.coordsAtPos(range.from, 1), true)
      return true
    },
    close: () => close(),
  }
}
