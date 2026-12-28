'use client'

/**
 * 코멘트 단추와 패널 틀 — F-05-08 (코멘트 4조각)
 *
 * BD-5: 이 파일은 **단추 · 열린 수 · 여닫기 · Esc · 본문의 코멘트 표시가 쏘는 이벤트 · 틀(dialog)** 만 쥔다. 패널의 몸(`comment-panel.tsx` — 목록 ·
 * 답글 · 반응 · 멘션 이름 · 쓰기 칸)은 연 뒤에야 받는다 — 페이지 화면의 첫 JS 에서 약 4KB. 단추에 올리거나 포커스하면 미리 받는다.
 *
 * 본문의 코멘트 표시를 누르면(`openCommentThread` · `openCommentThreadsAt`) 이 파일이 받아 연다 — 몸이 아직 안 왔어도 이벤트는 놓치지 않는다
 * (몸은 마운트될 때 목록을 읽고, 열린 채 또 누르면 `focus.tick` 이 바뀌어 다시 읽는다). Esc 도 이 파일이 쥐어 몸이 오기 전에 눌러도 닫힌다.
 */

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'

import { withoutCommentParam } from '@/lib/comment/link'

import { NARROW_POPOVER, TOPBAR_BUTTON } from '../topbar-style'
import { COMMENT_FOCUS_EVENT as FOCUS_EVENT, COMMENT_FOCUS_MANY_EVENT as FOCUS_MANY_EVENT, type CommentFocusDetail } from './comment-events'
import type { CommentFocus } from './comment-panel'

const loadBody = () => import('./comment-panel').then((m) => m.CommentPanelBody)
const CommentPanelBody = dynamic(loadBody)
const prefetchBody = (): void => {
  void loadBody().catch(() => undefined)
}

const NO_FOCUS: CommentFocus = { tick: 0, id: null, ids: null }

export function CommentPanel({
  workspaceId,
  pageId,
  initialOpenCount,
  showToggle = true,
}: {
  workspaceId: string
  pageId: string
  /** 열린 스레드 수 — **서버가 그려서 준다.** 버튼에 수를 띄우려고 열기 전에 한 번 읽는 것을 없앤다. */
  initialOpenCount: number
  /**
   * 머리의 "코멘트" 단추를 세운다 — 행 페이지의 레이아웃이 토론을 끄면 거짓이다(3b-2 · F-16-10). 꺼도 창은 남는다 — 본문의 코멘트 표시를
   * 누르면 그 스레드로 열린다(16 *"알림 클릭으로 진입할 때는 영역을 강제 표시"* 와 같은 예외 · 코멘트는 그대로다).
   */
  showToggle?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [resolved, setResolved] = useState(false)
  const [openCount, setOpenCount] = useState(initialOpenCount)
  const [focus, setFocus] = useState<CommentFocus>(NO_FOCUS)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // 본문의 하이라이트를 누르면 열린 목록에서 그 스레드를 보여준다 — 이 페이지의 것만(본문 위에 행 피크가 떠 있으면 패널이 둘이다 · IB-4).
  useEffect(() => {
    const onFocus = (e: Event) => {
      const { detail } = e as CustomEvent<CommentFocusDetail>
      if (detail.pageId !== pageId) return
      const many = e.type === FOCUS_MANY_EVENT
      setOpen(true)
      setResolved(false)
      setFocus((prev) => ({ tick: prev.tick + 1, id: detail.ids[0] ?? null, ids: many ? detail.ids : null }))
    }
    window.addEventListener(FOCUS_EVENT, onFocus)
    window.addEventListener(FOCUS_MANY_EVENT, onFocus)
    return () => {
      window.removeEventListener(FOCUS_EVENT, onFocus)
      window.removeEventListener(FOCUS_MANY_EVENT, onFocus)
    }
  }, [pageId])

  // 댓글 링크(`?d=` · CL-1) — 이 페이지의 주소일 때만(본문 위에 뜬 행 피크의 패널은 받지 않는다). 연 뒤 `d` 를 지운다: 새로 고침 · 뒤로 가기마다
  // 다시 열리지 않게. 한 박자 늦추는 까닭 — 첫 로드에서는 Next 가 `history` 를 감싸기 전이라 지금 지우면 라우터의 상태를 덮는다. 상태 자리는 `null`
  // (`replace-hash.ts` 와 같은 까닭)이고 `#블록` 은 남는다.
  const linked = useSearchParams().get('d')
  useEffect(() => {
    if (!linked) return
    const timer = setTimeout(() => {
      if (window.location.pathname !== `/w/${workspaceId}/${pageId}`) return
      setOpen(true)
      setResolved(false)
      setFocus((prev) => ({ tick: prev.tick + 1, id: linked, ids: null, fromLink: true }))
      window.history.replaceState(null, '', withoutCommentParam(window.location.href))
    })
    return () => clearTimeout(timer)
  }, [workspaceId, pageId, linked])

  return (
    <div className="relative">
      {(showToggle || open) && (
        <button
          type="button"
          data-testid="comment-panel-toggle"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          onPointerEnter={prefetchBody}
          onFocus={prefetchBody}
          className={TOPBAR_BUTTON}
        >
          코멘트{openCount > 0 ? ` ${openCount}` : ''}
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="코멘트"
          // 옆 보기 피크가 머리의 오른쪽을 덮으면 그 왼쪽에 선다(`editor.css` · IB-4)
          data-beside-peek
          className={`absolute right-0 z-20 mt-2 flex max-h-[32rem] w-96 flex-col gap-3 overflow-y-auto popover-surface p-4 ${NARROW_POPOVER} max-md:max-h-[calc(100dvh-4.5rem)]`}
        >
          <CommentPanelBody
            workspaceId={workspaceId}
            pageId={pageId}
            resolved={resolved}
            setResolved={setResolved}
            focus={focus}
            onOpenCount={setOpenCount}
          />
        </div>
      )}
    </div>
  )
}
