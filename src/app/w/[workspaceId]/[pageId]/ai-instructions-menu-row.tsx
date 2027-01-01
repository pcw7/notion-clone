'use client'

/**
 * 페이지 메뉴("···")의 "내 AI 지시로 쓰기" · "내 AI 지시 해제" 줄 (IN-1 · F-10-22 · 정본 [보강 IN-1])
 *
 * 지금 상태는 **메뉴를 열 때** 받는다(페이지의 서버 렌더는 묻지 않는다) — 받기 전에는 흐리고, 받지 못하면 "쓰기" 로 두고 서버가 판정한다.
 * 첫 JS 에는 이 줄만 든다 — 부름은 열 때, 확인 창 · 알림(`ai-instructions-flow.tsx`)은 누를 때 받는다. AI 를 쓸 수 있는 사람에게만 세운다.
 */

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'

import type { AiInstructionsView } from '@/lib/ai/chat-store'
import { MENU_ROW, usePageMenuOpen } from './page-menu'

const Flow = dynamic(() => import('./ai-instructions-flow').then((m) => m.AiInstructionsFlow))

export function AiInstructionsMenuRow({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const open = usePageMenuOpen()
  // undefined — 받는 중 · null — 받지 못했다
  const [view, setView] = useState<AiInstructionsView | null | undefined>(undefined)
  // 누른 때의 상태 — 메뉴가 닫혀도(확인 창 · 알림) 그대로 쓴다
  const [press, setPress] = useState<{ readonly n: number; readonly view: AiInstructionsView | null } | null>(null)

  useEffect(() => {
    if (!open) return
    let closed = false
    void import('../ai-instructions-client')
      .then((m) => m.callAiInstructions(workspaceId))
      .then(
        (reply) => {
          if (!closed) setView(reply.ok ? reply.view : null)
        },
        () => {
          if (!closed) setView(null)
        },
      )
    return () => {
      closed = true
      // 다시 열 때 옛 상태가 비치지 않게
      setView(undefined)
    }
  }, [open, workspaceId])

  return (
    <>
      <button
        type="button"
        data-testid="page-ai-instructions"
        className={MENU_ROW}
        disabled={view === undefined}
        onClick={() => setPress((p) => ({ n: (p?.n ?? 0) + 1, view: view ?? null }))}
      >
        {view?.pageId === pageId ? '내 AI 지시 해제' : '내 AI 지시로 쓰기'}
      </button>
      {press !== null && <Flow key={press.n} workspaceId={workspaceId} pageId={pageId} view={press.view} />}
    </>
  )
}
