'use client'

/**
 * "내 AI 지시" 줄을 누른 뒤 (IN-1 · F-10-22 · 정본 [보강 IN-1]) — 누를 때 받는다(`ai-instructions-menu-row.tsx`). 누를 때마다 새로 선다.
 *
 * 이미 **다른** 페이지가 지시문이면(지금 볼 수 있을 때만) 메뉴 카드 자리의 확인 창으로 한 번 묻는다. 이 페이지가 지시문이면 해제.
 * 알림은 메뉴 밖(body)에 — 닫힌 카드는 `hidden` 이다. 까닭이 붙으면 더 오래 둔다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { AiInstructionsView } from '@/lib/ai/chat-store'
import { aiInstructionsCautions, callAiInstructions } from '../ai-instructions-client'
import { BottomNotice } from '../bottom-notice'
import { MENU_PANEL_PLACE, usePageMenu } from './page-menu'

type Notice = { readonly text: string; readonly error: boolean; readonly cautions: readonly string[] }

const BUTTON = 'rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700'

export function AiInstructionsFlow({ workspaceId, pageId, view }: { workspaceId: string; pageId: string; view: AiInstructionsView | null }) {
  const menu = usePageMenu()
  const mine = view?.pageId === pageId
  const [asking, setAsking] = useState(!mine && view?.state === 'ok')
  const [notice, setNotice] = useState<Notice | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const started = useRef(false)

  /** 목록 · 확인 창을 닫고 포커스를 "···" 로 — 연 줄은 닫힌 카드 안이다. */
  const leaveMenu = useCallback(() => {
    menu?.hold('ai-instructions', false)
    menu?.close()
    menu?.focusTrigger()
  }, [menu])

  const run = useCallback(async () => {
    setAsking(false)
    leaveMenu()
    const reply = await callAiInstructions(workspaceId, { method: 'PUT', body: JSON.stringify({ pageId: mine ? null : pageId }) })
    if (!reply.ok) {
      setNotice({ text: reply.message, error: true, cautions: [] })
      return
    }
    const { shared, long } = aiInstructionsCautions(reply.view)
    setNotice({
      text: mine ? '내 AI 지시를 해제했습니다.' : '이 페이지를 내 AI 지시로 정했습니다.',
      error: false,
      cautions: mine ? [] : [shared, long].filter((line) => line !== null),
    })
  }, [leaveMenu, workspaceId, pageId, mine])

  // 묻지 않아도 되면 서자마자 — 개발 모드의 두 번 실행에도 한 번만
  useEffect(() => {
    if (started.current || asking) return
    started.current = true
    void run()
  }, [asking, run])

  // 바깥 누르기 · Escape 는 취소다
  useEffect(
    () =>
      menu?.register('ai-instructions', () => {
        started.current = true
        setAsking(false)
        menu.hold('ai-instructions', false)
      }),
    [menu],
  )
  useEffect(() => {
    if (!asking) return
    menu?.hold('ai-instructions', true)
    cancelRef.current?.focus()
    return () => menu?.hold('ai-instructions', false)
  }, [menu, asking])

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), notice.cautions.length > 0 ? 10000 : 4000)
    return () => clearTimeout(timer)
  }, [notice])

  return (
    <>
      {asking && (
        <div data-testid="ai-instructions-confirm" role="alertdialog" aria-label="내 AI 지시 바꾸기" className={`${MENU_PANEL_PLACE} popover-surface flex w-64 flex-col gap-2 p-3 text-xs`}>
          <p className="whitespace-normal break-words text-neutral-600 dark:text-neutral-300">
            지금 지시문은 &quot;{view?.title?.trim() || '제목 없음'}&quot; 입니다. 이 페이지로 바꿀까요?
          </p>
          <span className="flex gap-1">
            <button
              type="button"
              data-testid="ai-instructions-confirm-yes"
              className={BUTTON}
              onClick={() => {
                started.current = true
                void run()
              }}
            >
              바꾸기
            </button>
            <button ref={cancelRef} type="button" data-testid="ai-instructions-confirm-no" className={BUTTON} onClick={() => {
              started.current = true
              setAsking(false)
              leaveMenu()
            }}>
              취소
            </button>
          </span>
        </div>
      )}
      {notice !== null &&
        createPortal(
          <BottomNotice error={notice.error} testId="ai-instructions-notice">
            <p>{notice.text}</p>
            {notice.cautions.map((line) => (
              <p key={line} className="mt-1 text-xs">
                {line}
              </p>
            ))}
          </BottomNotice>,
          document.body,
        )}
    </>
  )
}
