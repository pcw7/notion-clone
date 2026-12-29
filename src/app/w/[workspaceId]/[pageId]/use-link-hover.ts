/**
 * 링크에 올려놓는 창(LH-1) — `body-editor.tsx` 가 쥐는 상태. 첫 JS 에 드는 것은 여기까지다 — 지켜보기(`link-hover-watch.ts`)와 창
 * (`link-hover-card.tsx`)은 늦게 받는다.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import type { LinkCard, LinkHoverWatch } from './link-hover-watch'

export function useLinkHover(frameRef: RefObject<HTMLDivElement | null>) {
  const [linkCard, setLinkCard] = useState<LinkCard | null>(null)
  const watchRef = useRef<LinkHoverWatch | null>(null)
  const boundRef = useRef<EditorView | null>(null)

  /** 새 편집기를 지켜본다. */
  const bindLinkHover = useCallback(
    (view: EditorView) => {
      watchRef.current?.close()
      watchRef.current = null
      boundRef.current = view
      void import('./link-hover-watch').then(
        ({ watchLinkHover }) => {
          if (boundRef.current === view && !view.isDestroyed) watchRef.current = watchLinkHover(view, () => frameRef.current, setLinkCard)
        },
        () => undefined,
      )
    },
    [frameRef],
  )
  const syncLinkHover = useCallback((tr: Transaction) => watchRef.current?.sync(tr), [])
  /** Alt+Enter — 캐럿이 링크 안이면 고치기로 열고 true. */
  const openLinkEdit = useCallback(() => watchRef.current?.openEdit() ?? false, [])
  useEffect(() => () => watchRef.current?.close(), [])

  return { linkCard, bindLinkHover, syncLinkHover, openLinkEdit }
}
