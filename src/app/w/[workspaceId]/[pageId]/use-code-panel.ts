/** 코드 블록 · 미디어 블록의 오버레이(8a-2) — 언어 목록 · 캡션 입력을 열고 닫고 자리를 다시 잰다. `body-editor.tsx` 에서 나눴다(HC-7). */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { BlockSelection } from '@/lib/editor/block-selection'
import { closeMentionMenu } from '@/lib/editor/mention-menu'
import { closeSlashMenu } from '@/lib/editor/slash-menu'
import { codeUiTarget, measureCodeUi, sameGeometry, type CodeUi } from './body-editor-measure'

export function useCodePanel({ viewRef, frameRef }: { viewRef: RefObject<EditorView | null>; frameRef: RefObject<HTMLDivElement | null> }) {
  // 코드 블록의 오버레이(8a-2). ref 는 트랜잭션 콜백(편집기를 만들 때 한 번 묶인다)이 읽는다.
  const [codeUi, setCodeUi] = useState<CodeUi | null>(null)
  const codeUiRef = useRef<CodeUi | null>(null)
  /** 열린 오버레이가 스스로 닫는 길 — 캡션은 쓰던 글자를 저장하고 닫는다. 트리거를 다시 누르면 부른다. */
  const codeUiCloseRef = useRef<((restoreFocus: boolean) => void) | null>(null)

  // ── 코드 블록의 오버레이 (8a-2) ─────────────────────────────────────

  /**
   * 언어 목록 · 캡션 입력을 연다 — 노드 뷰의 버튼(deps)과 블록 메뉴의 코드 항목이 부른다. 편집할 수 없거나 코드 블록이 아니면 열지
   * 않는다. 슬래시 · 멘션 메뉴가 열려 있으면 닫는다 — 그 메뉴의 window 키 리스너가 오버레이의 키를 가로채지 않게(리스너 가드와 두 겹).
   */
  const openCodeUi = useCallback((kind: CodeUi['kind'], blockId: string) => {
    // 같은 트리거를 다시 눌렀다 — 닫는다(쓰던 캡션은 저장한다 · 오버레이가 스스로 닫는다).
    const open = codeUiRef.current
    if (open !== null && open.kind === kind && open.blockId === blockId) {
      codeUiCloseRef.current?.(true)
      return
    }
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !view.editable) return
    const info = codeUiTarget(view.state, kind, blockId)
    if (info === null) return
    const geometry = measureCodeUi(view, frame, kind, info.pos)
    if (geometry === null) return
    // 크롬 버튼은 mousedown 을 막으므로, 친 자리에 캐럿을 두고 누르면 편집기가 포커스를 그대로 갖고 있다.
    const hadFocus = view.hasFocus()
    view.dispatch(closeMentionMenu(closeSlashMenu(view.state.tr)))
    const next: CodeUi = {
      ...geometry,
      kind,
      blockId,
      language: info.language,
      caption: info.caption,
      captionFormatted: info.captionFormatted,
      hadFocus,
    }
    codeUiRef.current = next
    setCodeUi(next)
  }, [viewRef, frameRef])

  /**
   * 오버레이를 닫는다. `restoreFocus` 거나 편집기 안을 눌러 닫았으면(`outside`) 편집기로 포커스를 돌려준다 — **캐럿을 옮기지
   * 않는다.** PM 이 들고 있던 선택(친 자리 · 블록 메뉴의 블록 선택)이 그대로 돌아온다(8a-2 설계 비평 — 전에는 코드 블록 끝으로
   * 옮겨, 친 자리와 블록 메뉴의 블록 선택을 잃고 화면 밖 캐럿에 다음 글자가 들어갔다). 편집기에 포커스가 없던 채로 열었고 선택이 그
   * 블록에 있지 않으면 그 선택은 낡았을 수 있으니 코드 블록 처음에 캐럿을 둔다 — 누른 버튼 옆이라 화면 안이다. 스크롤하지 않는다.
   */
  const closeCodeUi = useCallback((restoreFocus: boolean, outside?: EventTarget | null) => {
    const current = codeUiRef.current
    codeUiRef.current = null
    setCodeUi(null)
    const view = viewRef.current
    if (!view || current === null || !view.editable) return
    if (!restoreFocus && !(outside instanceof Node && view.dom.contains(outside))) return
    view.focus()
    const info = codeUiTarget(view.state, current.kind, current.blockId)
    if (info === null || current.hadFocus) return
    const { selection } = view.state
    const inside = selection.from > info.pos && selection.to <= info.pos + info.node.nodeSize
    if (selection instanceof BlockSelection || inside) return
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, info.pos + 1)))
  }, [viewRef])

  /** 오버레이의 자리를 다시 잰다 — 달라졌을 때만 다시 그린다. 블록이 사라졌으면 닫는다. */
  const remeasureCodeUi = useCallback((view: EditorView) => {
    const current = codeUiRef.current
    const frame = frameRef.current
    if (current === null || !frame) return
    const info = codeUiTarget(view.state, current.kind, current.blockId)
    const geometry = info === null ? null : measureCodeUi(view, frame, current.kind, info.pos)
    if (info === null || geometry === null) {
      codeUiRef.current = null
      setCodeUi(null)
      return
    }
    if (sameGeometry(current, geometry) && current.captionFormatted === info.captionFormatted) return
    const next: CodeUi = { ...current, ...geometry, captionFormatted: info.captionFormatted }
    codeUiRef.current = next
    setCodeUi(next)
  }, [frameRef])

  // 열려 있는 동안 크기 변화에도 다시 잰다 — 창 · 옆 패널 폭, 위쪽 이미지가 다 불러와져 블록이 밀린 것.
  const codeUiOpen = codeUi !== null
  useEffect(() => {
    if (!codeUiOpen) return
    const view = viewRef.current
    if (!view) return
    const remeasure = (): void => {
      const current = viewRef.current
      if (current) remeasureCodeUi(current)
    }
    const observer = new ResizeObserver(remeasure)
    observer.observe(view.dom)
    window.addEventListener('resize', remeasure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', remeasure)
    }
  }, [codeUiOpen, remeasureCodeUi, viewRef])

  return { codeUi, setCodeUi, codeUiRef, codeUiCloseRef, openCodeUi, closeCodeUi, remeasureCodeUi }
}
