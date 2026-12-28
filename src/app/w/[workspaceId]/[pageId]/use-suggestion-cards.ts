/** 제안의 카드 · 목록(SG-3)의 화면 상태 — `body-editor.tsx` 에서 나눴다(HC-7). */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { sameCard, type Status } from './body-editor-measure'
import {
  isSuggestionPanelOpen,
  notSuggesting,
  setSuggestionCount,
  setSuggestionPanelOpen,
  subscribeSuggestionMode,
} from './suggestion-mode-store'
import { countSuggestions, suggestionsAtCaret, suggestionSpansAt, type SuggestionCardAt } from './suggestion-trigger'

/** 제안 마크에서 마우스가 떠난 뒤 카드를 접기까지(SG-3) — 카드로 옮겨 가는 길. */
const SUGGESTION_CARD_CLOSE_MS = 250
/** 문서가 바뀐 뒤 제안을 세기까지 — 치는 동안 글자마다 문서를 훑지 않는다. */
const SUGGESTION_COUNT_MS = 200

export function useSuggestionCards({
  pageId,
  setStatus,
  viewRef,
  frameRef,
}: {
  pageId: string
  setStatus: Dispatch<SetStateAction<Status>>
  viewRef: RefObject<EditorView | null>
  frameRef: RefObject<HTMLDivElement | null>
}) {
  // 제안의 카드 · 목록(SG-3) — 마크에 마우스를 올리거나 캐럿이 제안 안에 들어오면 카드 · 메뉴의 "제안 n개" 가 목록을 연다. 둘 다 지연
  // 로드다(`suggestion-card.tsx` · `suggestion-panel.tsx`). 여기는 무엇을 어디에 띄울지와 본문의 제안 수만 쥔다.
  const [suggestionCard, setSuggestionCard] = useState<SuggestionCardAt | null>(null)
  const suggestionCardRef = useRef(suggestionCard)
  // eslint-disable-next-line react-hooks/refs -- 트랜잭션 콜백(편집기를 만들 때 한 번 묶인다)이 지금 카드를 읽는다. 나누기 전의 동작 그대로(HC-7)
  suggestionCardRef.current = suggestionCard
  /** 마우스가 카드 위에 있다 — 마크를 떠나도 접지 않는다. */
  const cardHeldRef = useRef(false)
  const cardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suggestionPanel = useSyncExternalStore(subscribeSuggestionMode, () => isSuggestionPanelOpen(pageId), notSuggesting)
  const suggestionPanelRef = useRef(suggestionPanel)
  // eslint-disable-next-line react-hooks/refs -- 위와 같다
  suggestionPanelRef.current = suggestionPanel
  /** 목록이 열려 있는 동안 문서가 바뀔 때마다 오른다 — 목록이 다시 센다. */
  const [suggestionDocVersion, setSuggestionDocVersion] = useState(0)
  const countTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 마지막으로 본 문서 — 트랜잭션이 문서를 바꿨는지(아니면 선택만) 가른다. */
  const lastDocRef = useRef<EditorState['doc'] | null>(null)
  useEffect(
    () => () => {
      // 떠나면 수 · 목록을 거둔다 — 메뉴의 "제안 n개" 가 다음 페이지에 남지 않게
      if (countTimerRef.current !== null) clearTimeout(countTimerRef.current)
      if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
      setSuggestionCount(pageId, 0)
      setSuggestionPanelOpen(pageId, false)
    },
    [pageId],
  )

  /** 마우스 카드를 잠깐 뒤 접는다 — 그사이 카드에 올라가면(붙잡음) · 다른 마크에 올라가면 두지 않는다. */
  const scheduleCardClose = useCallback(() => {
    if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
    cardTimerRef.current = setTimeout(() => {
      cardTimerRef.current = null
      if (!cardHeldRef.current) setSuggestionCard((prev) => (prev?.via === 'hover' ? null : prev))
    }, SUGGESTION_CARD_CLOSE_MS)
  }, [])
  const holdSuggestionCard = useCallback(
    (held: boolean) => {
      cardHeldRef.current = held
      if (!held) scheduleCardClose()
    },
    [scheduleCardClose],
  )
  const closeSuggestionCard = useCallback(() => setSuggestionCard(null), [])
  const showSuggestionError = useCallback((message: string) => setStatus({ kind: 'error', message }), [setStatus])
  const closeSuggestionPanel = useCallback(() => {
    setSuggestionPanelOpen(pageId, false)
    viewRef.current?.focus()
  }, [pageId, viewRef])

  /** 마우스가 올라간 제안 span 의 카드 — 그 줄의 아래(프레임 좌표). */
  const hoverSuggestion = useCallback((view: EditorView, event: MouseEvent) => {
    const frame = frameRef.current
    const found = frame === null ? null : suggestionSpansAt(view.dom, event.target)
    if (found === null || frame === null) return
    if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
    cardTimerRef.current = null
    const fr = frame.getBoundingClientRect()
    // 여러 줄에 걸친 span 이면 마우스가 있는 줄
    const box = [...found.outer.getClientRects()].find((r) => event.clientY >= r.top && event.clientY <= r.bottom) ?? found.outer.getBoundingClientRect()
    const next: SuggestionCardAt = { items: found.items, top: box.bottom - fr.top + 4, left: box.left - fr.left, via: 'hover' }
    setSuggestionCard((prev) => (sameCard(prev, next) ? prev : next))
  }, [frameRef])

  /**
   * 트랜잭션마다 — 문서가 바뀌었으면 제안 수를 (잠깐 모아) 세고 캐럿 카드를 접는다(치는 중) · 마우스 카드는 그 제안이 사라졌으면 접는다
   * (수락 · 거절 · 남의 편집). 선택만 바뀌었으면 캐럿이 제안 안인지 본다(키보드로 카드를 연다).
   */
  const syncSuggestionUi = useCallback(
    (view: EditorView) => {
      const doc = view.state.doc
      const card = suggestionCardRef.current
      if (doc !== lastDocRef.current) {
        lastDocRef.current = doc
        if (countTimerRef.current !== null) clearTimeout(countTimerRef.current)
        countTimerRef.current = setTimeout(() => {
          countTimerRef.current = null
          const current = viewRef.current
          if (current === null) return
          setSuggestionCount(pageId, countSuggestions(current.state.doc))
          if (suggestionPanelRef.current) setSuggestionDocVersion((v) => v + 1)
        }, SUGGESTION_COUNT_MS)
        const alive = card?.via === 'hover' && card.items.some((i) => view.dom.querySelector(`[data-sid="${CSS.escape(i.sid)}"]`) !== null)
        if (card !== null && !alive) setSuggestionCard(null)
        return
      }
      if (card?.via === 'hover') return
      const items = view.hasFocus() ? suggestionsAtCaret(view.state) : []
      const frame = frameRef.current
      if (items.length === 0 || frame === null) {
        if (card !== null) setSuggestionCard(null)
        return
      }
      const coords = view.coordsAtPos(view.state.selection.from)
      const fr = frame.getBoundingClientRect()
      const next: SuggestionCardAt = { items, top: coords.bottom - fr.top + 4, left: coords.left - fr.left, via: 'caret' }
      if (!sameCard(card, next)) setSuggestionCard(next)
    },
    [pageId, viewRef, frameRef],
  )

  return {
    suggestionCard,
    setSuggestionCard,
    suggestionPanel,
    suggestionDocVersion,
    lastDocRef,
    scheduleCardClose,
    holdSuggestionCard,
    closeSuggestionCard,
    showSuggestionError,
    closeSuggestionPanel,
    hoverSuggestion,
    syncSuggestionUi,
  }
}
