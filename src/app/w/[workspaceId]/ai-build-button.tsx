'use client'

/**
 * "AI로 만들기" 단추 — AI 로 데이터베이스 만들기의 진입점 (76번 트랙 BA-2 · F-10-15)
 *
 * 사이드바(`variant="sidebar"` — 워크스페이스 최상위) · teamspace 화면(`variant="plain"` + `teamspaceId`)이 쓴다. 창은 누른 뒤에야 받는다 ·
 * 단추에 올리거나 포커스하면 미리 받는다(`import-button.tsx` 와 같은 방식 — 처음 받는 JS 예산을 늘리지 않는다). 단추를 그릴지는 부르는 쪽이
 * 정한다(`aiEntry.state === 'ready'` 일 때만 — 표시 전용 · 서버가 다시 묻는다).
 */

import dynamic from 'next/dynamic'
import { useCallback, useState } from 'react'

import { AI_BUILD_ENTRY_LABEL, AI_EXTEND_ENTRY_LABEL } from './ai-build-messages'

const AiBuildDialog = dynamic(() => import('./ai-build-dialog').then((m) => m.AiBuildDialog))
const prefetchDialog = (): void => {
  void import('./ai-build-dialog').catch(() => undefined)
}

const SIDEBAR_CLASS = 'self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
const TOOLBAR_CLASS = 'rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
const PLAIN_CLASS = 'self-start rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800'

export function AiBuildButton({
  workspaceId,
  teamspaceId = null,
  databaseId = null,
  variant = 'plain',
}: {
  workspaceId: string
  teamspaceId?: string | null
  /** 있으면 "AI로 속성 · 뷰 추가"(BA-4 · 데이터베이스 화면의 도구줄) — 그 데이터베이스에 더하는 창을 연다. */
  databaseId?: string | null
  variant?: 'sidebar' | 'plain'
}) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const extend = databaseId !== null
  return (
    <>
      <button
        type="button"
        data-testid={extend ? 'ai-extend-open' : variant === 'sidebar' ? 'sidebar-ai-build' : 'ai-build-open'}
        onClick={() => setOpen(true)}
        onPointerEnter={prefetchDialog}
        onFocus={prefetchDialog}
        className={extend ? TOOLBAR_CLASS : variant === 'sidebar' ? SIDEBAR_CLASS : PLAIN_CLASS}
      >
        {extend ? `✦ ${AI_EXTEND_ENTRY_LABEL}` : variant === 'sidebar' ? `✦ ${AI_BUILD_ENTRY_LABEL}` : AI_BUILD_ENTRY_LABEL}
      </button>
      {open && <AiBuildDialog workspaceId={workspaceId} teamspaceId={teamspaceId} databaseId={databaseId} onClose={close} />}
    </>
  )
}
