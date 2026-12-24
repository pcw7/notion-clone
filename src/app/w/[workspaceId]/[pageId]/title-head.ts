/**
 * 제목에서 Enter · ↓ 를 받는 본문 쪽 (HT-1 · 정본 [보강 HT-1]) — 제목과 본문을 함께 감싼 상자에 걸어 곁들여 보기의 제목이 뒤의 본문으로 가지 않는다.
 *
 * 편집기가 **지연 로드한다** — 그 상자가 없는 화면(템플릿 편집)은 받지 않는다. 받기 전의 Enter 는 제목 칸이 포커스만 내려놓는다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { caretAtHead } from '@/lib/editor/body-head'
import { BODY_HEAD_EVENT } from './title-field'

export function listenTitle(box: Element, currentView: () => EditorView | null): () => void {
  const onHead = (event: Event): void => {
    const view = currentView()
    // 고칠 수 없거나 가려진 본문(다른 탭)이면 받지 않는다 — 제목 칸이 포커스만 내려놓는다
    if (event.defaultPrevented || !view?.editable || view.dom.getClientRects().length === 0) return
    event.preventDefault()
    view.dispatch(caretAtHead(view.state, (event as CustomEvent<boolean>).detail).scrollIntoView())
    view.focus()
  }
  box.addEventListener(BODY_HEAD_EVENT, onHead)
  return () => box.removeEventListener(BODY_HEAD_EVENT, onHead)
}
