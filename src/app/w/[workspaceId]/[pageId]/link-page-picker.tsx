/**
 * 페이지 링크 블록의 대상 고르개(LB-1) — 편집기 밖 · 프레임 좌표. 목록은 이미 있는 페이지 고르개(`PagePicker`)이고 후보는 `[[` 와 같다
 * (페이지 · 데이터베이스 · 권한으로 거른다). 고르지 않고 닫으면(Esc · 취소 · 바깥 누르기) 문서는 그대로다.
 */

import { useEffect, useRef } from 'react'

import { PagePicker } from '../ai/page-picker'

export function LinkPagePicker({
  top,
  left,
  workspaceId,
  onPick,
  onClose,
}: {
  top: number
  left: number
  workspaceId: string
  onPick: (pageId: string) => void
  /** `restoreFocus`: 편집기로 포커스를 돌려줄 것인가. `outside`: 바깥을 눌러 닫았으면 누른 곳. */
  onClose: (restoreFocus: boolean, outside?: EventTarget | null) => void
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  // 바깥을 누르면 닫는다 — capture 로 받아야 편집기가 선택을 옮기기 전에 본다
  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      if (!rootRef.current || rootRef.current.contains(event.target as Node)) return
      onClose(false, event.target)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [onClose])

  return (
    <div ref={rootRef} role="dialog" aria-label="링크할 페이지" data-testid="link-page-dialog" className="absolute z-30 w-72" style={{ top, left }}>
      <PagePicker workspaceId={workspaceId} testId="link-page-picker" pagesOnly onPick={(page) => onPick(page.id)} onCancel={() => onClose(true)} />
    </div>
  )
}
