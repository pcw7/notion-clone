'use client'

/**
 * 공유 단추와 패널 틀 — F-06-05 / F-06-01
 *
 * BD-5: 이 파일은 **단추 · 여닫기 · Esc · 틀(dialog)** 만 쥔다. 패널의 몸(`share-panel.tsx` — 목록 · 조작 · 문구 · 접근 요청 줄)은
 * 연 뒤에야 받는다 — 공유 패널 몸이 문구 모듈 셋(`share-principals` · `access-request-messages` · `guest-request-messages`)을 끌고 와
 * 페이지 화면의 첫 JS 에 약 7KB 가 들었다. 단추에 올리거나 포커스하면 미리 받는다. 틀은 열리는 순간 서므로 청크가 오는 동안에도
 * 대화창이 보이고("불러오는 중…"), Esc 는 이 파일이 쥐어 몸이 오기 전에 눌러도 닫힌다.
 *
 * 열 때 읽는다 — 몸이 마운트될 때 목록을 읽는다(패널을 안 여는 사람에게 ACL 질의를 돌릴 이유가 없다).
 */

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'

import { NARROW_POPOVER, TOPBAR_BUTTON } from '../topbar-style'

const loadBody = () => import('./share-panel').then((m) => m.SharePanelBody)
const SharePanelBody = dynamic(loadBody, {
  loading: () => <p className="text-sm text-neutral-500">불러오는 중…</p>,
})
const prefetchBody = (): void => {
  void loadBody().catch(() => undefined)
}

export function SharePanel({
  workspaceId,
  pageId,
  initialOpen = false,
  kind = 'page',
}: {
  workspaceId: string
  pageId: string
  /** 페이지 · 데이터베이스(6f-1) — 고를 수 있는 레벨과 웹 게시 절이 갈린다. */
  kind?: 'page' | 'database'
  /** 연 채로 시작한다 — 인박스의 접근 요청 줄이 `?share=1` 로 데려올 때(7e-1). */
  initialOpen?: boolean
}) {
  const [open, setOpen] = useState(initialOpen)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onPointerEnter={prefetchBody}
        onFocus={prefetchBody}
        aria-expanded={open}
        className={TOPBAR_BUTTON}
      >
        공유
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="공유 설정"
          className={`absolute right-0 z-20 mt-2 w-96 popover-surface p-4 ${NARROW_POPOVER} max-md:max-h-[calc(100dvh-4.5rem)] max-md:overflow-y-auto`}
        >
          <SharePanelBody workspaceId={workspaceId} pageId={pageId} kind={kind} />
        </div>
      )}
    </div>
  )
}
