'use client'

/**
 * 블록을 페이지로 바꾸기의 화면 (MV-2 · F-01-06) — 서버 명령과 바꾼 뒤의 알림(열기).
 *
 * 블록 메뉴에서 고른 뒤에야 받는다(`body-popups-lazy.tsx`). 편집기는 로컬에 아무것도 하지 않는다 — 서버가 바꾼 본문이 동기화로 온다. `Ctrl+Z` 로는
 * 돌아가지 않는다(메뉴가 미리 알린다). 알림은 옮기기(MV-1 `move-blocks-flow.tsx`)와 같은 꼴이다.
 */

import { useEffect, useRef, useState } from 'react'

import Link from '@/app/link'

export type TurnedPage = { readonly blockId: string; readonly pageId: string; readonly title: string }

export function TurnIntoPageFlow({
  workspaceId,
  pageId,
  blockIds,
  confirm,
  onDone,
  focusEditor,
  onClose,
}: {
  workspaceId: string
  pageId: string
  blockIds: readonly string[]
  /** 밀린 편집이 서버에 쌓일 때까지 — 못 쌓으면 던진다. */
  confirm: () => Promise<void>
  /** 만든 페이지들 — 편집기가 이름 맵을 채우고 사이드바를 다시 읽는다. */
  onDone: (pages: readonly TurnedPage[]) => void
  focusEditor: () => void
  onClose: (restoreFocus: boolean) => void
}) {
  const [state, setState] = useState<{ pages: readonly TurnedPage[] } | { error: string } | null>(null)
  const sent = useRef(false)

  useEffect(() => {
    // 요청은 한 번만(개발 모드의 effect 두 번)
    if (sent.current) return
    sent.current = true
    const run = async (): Promise<{ pages: readonly TurnedPage[] } | { error: string }> => {
      try {
        await confirm()
      } catch {
        return { error: '연결이 끊겨 페이지로 바꾸지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.' }
      }
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/turn-into-page`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ blockIds }),
        })
        const data = (await res.json().catch(() => ({}))) as { pages?: unknown; message?: unknown }
        if (res.ok && Array.isArray(data.pages)) return { pages: data.pages as TurnedPage[] }
        return { error: typeof data.message === 'string' && data.message !== '' ? data.message : '페이지로 바꾸지 못했습니다.' }
      } catch {
        return { error: '연결에 실패해 페이지로 바꾸지 못했습니다.' }
      }
    }
    void run().then((result) => {
      setState(result)
      if ('pages' in result) onDone(result.pages)
      focusEditor()
    })
    // 여는 순간의 선택으로 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (state === null) return null
  const single = 'pages' in state && state.pages.length === 1 ? state.pages[0]! : null
  const name = single === null || single.title === '' ? '제목 없음' : single.title
  return (
    <div
      role={'error' in state ? 'alert' : 'status'}
      data-testid="turn-into-page-notice"
      className="popover-surface fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-3 px-3 py-2 text-sm"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose(true)
      }}
    >
      {'error' in state ? (
        <span className="text-red-600">{state.error}</span>
      ) : single === null ? (
        <span>{state.pages.length}개를 페이지로 바꿨습니다</span>
      ) : (
        <>
          <span className="min-w-0 break-all">{`‘${name.length > 40 ? `${name.slice(0, 40)}…` : name}’ 페이지로 바꿨습니다`}</span>
          <Link href={`/w/${workspaceId}/${single.pageId}`} className="underline" data-testid="turn-into-page-open">
            열기
          </Link>
        </>
      )}
      <button type="button" aria-label="알림 닫기" onClick={() => onClose(true)}>
        ×
      </button>
    </div>
  )
}
