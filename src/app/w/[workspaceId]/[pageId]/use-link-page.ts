/**
 * 페이지 링크 블록의 고르개를 열고 닫는 상태(LB-1) — `body-editor.tsx` 에서 쓴다. `/페이지 링크` 와 블록 메뉴의 "페이지 바꾸기"가 같은 창을 연다.
 * 보이는 것은 `link-page-picker.tsx`(연 뒤에야 받는다).
 */

import { useCallback, useState, type RefObject } from 'react'
import type { EditorView } from '@tiptap/pm/view'

import { insertLinkToPage, setLinkedPage } from '@/lib/editor/link-to-page'
import { findContainerById } from '@/lib/editor/pm-blocks'

const PICKER_WIDTH = 288

export type LinkPageUi = { readonly blockId: string; readonly top: number; readonly left: number }

export function useLinkPage({ viewRef, frameRef }: { viewRef: RefObject<EditorView | null>; frameRef: RefObject<HTMLElement | null> }) {
  const [linkPageUi, setLinkPageUi] = useState<LinkPageUi | null>(null)

  /** `blockId` 의 블록 바로 아래에 연다 — 빈 줄(새로 넣기)이거나 링크 블록(바꾸기). */
  const openLinkPage = useCallback(
    (blockId: string) => {
      const view = viewRef.current
      const frame = frameRef.current
      if (!view?.editable || !frame) return
      const at = findContainerById(view.state.doc, blockId)
      const dom = at === null ? null : view.nodeDOM(at.pos)
      if (!(dom instanceof HTMLElement)) return
      const rect = dom.getBoundingClientRect()
      const box = frame.getBoundingClientRect()
      setLinkPageUi({ blockId, top: rect.bottom - box.top + 4, left: Math.max(0, Math.min(rect.left - box.left, box.width - PICKER_WIDTH)) })
    },
    [viewRef, frameRef],
  )

  /** 닫는다 — Esc · 취소이거나 편집기 안을 눌러 닫았으면 편집기로 포커스를 돌려준다. */
  const closeLinkPage = useCallback(
    (restoreFocus: boolean, outside?: EventTarget | null) => {
      setLinkPageUi(null)
      const view = viewRef.current
      if (view && (restoreFocus || (outside instanceof Node && view.dom.contains(outside)))) view.focus()
    },
    [viewRef],
  )

  const pickLinkPage = useCallback(
    (pageId: string) => {
      const view = viewRef.current
      const ui = linkPageUi
      setLinkPageUi(null)
      if (!view?.editable || ui === null) return
      const dispatch = view.dispatch.bind(view)
      // 링크 블록이면 대상만 바꾸고, 아니면 그 줄에 새로 넣는다
      if (findContainerById(view.state.doc, ui.blockId)?.contentNode.type.name === 'link_to_page') setLinkedPage(view.state, dispatch, ui.blockId, pageId)
      else insertLinkToPage(view.state, dispatch, ui.blockId, pageId)
      view.focus()
    },
    [viewRef, linkPageUi],
  )

  return { linkPageUi, openLinkPage, closeLinkPage, pickLinkPage }
}
