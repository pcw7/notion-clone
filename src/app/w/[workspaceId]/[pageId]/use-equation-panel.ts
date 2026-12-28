/** 수식의 입력창(Phase 2 1a · 1b) — 열고 닫고 자리를 다시 잰다. `body-editor.tsx` 에서 나눴다(HC-7). */

import { useCallback, useRef, useState, type RefObject } from 'react'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { equationBlockInfo } from '@/lib/editor/equation-block'
import { findInlineEquation, removeEmptyInlineEquationCommand, type InlineEquationRef } from '@/lib/editor/inline-equation'
import { closeMentionMenu } from '@/lib/editor/mention-menu'
import { closeSlashMenu } from '@/lib/editor/slash-menu'
import { locateEquation, measureEquationUi, type EquationUi } from './body-editor-measure'

export function useEquationPanel({ viewRef, frameRef }: { viewRef: RefObject<EditorView | null>; frameRef: RefObject<HTMLDivElement | null> }) {
  // 블록 수식의 입력창(Phase 2 1a) — 코드 블록의 오버레이와 같은 짜임.
  const [equationUi, setEquationUi] = useState<EquationUi | null>(null)
  const equationUiRef = useRef<EquationUi | null>(null)
  const equationCloseRef = useRef<((restoreFocus: boolean) => void) | null>(null)

  // ── 블록 수식의 입력창 (Phase 2 1a) ─────────────────────────────────

  /**
   * 입력창을 연다 — 노드 뷰의 click · 골라진 블록의 Enter · `/수식` 이 부른다. 편집할 수 없거나 블록 수식이 아니면 열지 않는다. 같은
   * 블록이 이미 열려 있으면 닫는다(쓰던 식은 저장한다). 슬래시 · 멘션 메뉴는 닫는다(그 키 리스너가 입력창의 키를 가로채지 않게).
   */
  const openEquationAt = useCallback((target: Pick<EquationUi, 'blockId' | 'index'>) => {
    const open = equationUiRef.current
    if (open !== null && open.blockId === target.blockId && open.index === target.index) {
      equationCloseRef.current?.(true)
      return
    }
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !view.editable) return
    const at = locateEquation(view.state, target)
    if (at === null) return
    const geometry = measureEquationUi(view, frame, at.pos, target.index !== null)
    if (geometry === null) return
    const hadFocus = view.hasFocus()
    view.dispatch(closeMentionMenu(closeSlashMenu(view.state.tr)))
    const next: EquationUi = { ...geometry, ...target, initial: at.expression, hadFocus }
    equationUiRef.current = next
    setEquationUi(next)
  }, [viewRef, frameRef])
  const openEquationUi = useCallback((blockId: string) => openEquationAt({ blockId, index: null }), [openEquationAt])
  const openInlineEquationUi = useCallback((ref: InlineEquationRef) => openEquationAt(ref), [openEquationAt])

  /**
   * 닫는다. 블록 수식은 코드 오버레이와 같다 — 돌려줄 때 캐럿을 옮기지 않고, 포커스 없이 열었으면 그 블록을 고른다. **인라인 수식은 캐럿을
   * 수식 바로 뒤에 둔다** — 누른 수식은 노드 선택이라 그대로 두면 다음 글자가 수식을 덮어쓴다. 새로 넣은 빈 수식을 저장하지 않고 닫았으면
   * 지운다(F-01-20 — 빈 인라인 수식은 남기지 않는다).
   */
  const closeEquationUi = useCallback((restoreFocus: boolean, outside?: EventTarget | null) => {
    const current = equationUiRef.current
    equationUiRef.current = null
    setEquationUi(null)
    const view = viewRef.current
    if (!view || current === null || !view.editable) return
    const inline = current.index === null ? null : { blockId: current.blockId, index: current.index }
    const removedAt = inline === null ? null : findInlineEquation(view.state, inline)?.pos ?? null
    const removed = inline !== null && removeEmptyInlineEquationCommand(inline)(view.state, view.dispatch.bind(view))
    if (!restoreFocus && !(outside instanceof Node && view.dom.contains(outside))) return
    view.focus()
    if (inline !== null) {
      const at = removed ? removedAt : (() => {
        const found = findInlineEquation(view.state, inline)
        return found === null ? null : found.pos + found.node.nodeSize
      })()
      if (at !== null) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(at, view.state.doc.content.size))))
      return
    }
    if (current.hadFocus) return
    const info = equationBlockInfo(view.state, current.blockId)
    if (info === null) return
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, info.pos)))
  }, [viewRef])

  /** 자리를 다시 잰다 — 수식이 사라졌으면(지워짐 · 타입이 바뀜) 닫는다. */
  const remeasureEquationUi = useCallback((view: EditorView) => {
    const current = equationUiRef.current
    const frame = frameRef.current
    if (current === null || !frame) return
    const at = locateEquation(view.state, current)
    const geometry = at === null ? null : measureEquationUi(view, frame, at.pos, current.index !== null)
    if (geometry === null) {
      equationUiRef.current = null
      setEquationUi(null)
      return
    }
    if (Math.abs(geometry.top - current.top) < 0.5 && Math.abs(geometry.left - current.left) < 0.5 && Math.abs(geometry.width - current.width) < 0.5) return
    const next: EquationUi = { ...current, ...geometry }
    equationUiRef.current = next
    setEquationUi(next)
  }, [frameRef])

  return {
    equationUi,
    setEquationUi,
    equationUiRef,
    equationCloseRef,
    openEquationUi,
    openInlineEquationUi,
    closeEquationUi,
    remeasureEquationUi,
  }
}
