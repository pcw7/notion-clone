'use client'

/**
 * "이 페이지에서 나가기" (GL-1) — 직접 받은 부여를 내려놓는다. 정본: 00-canonical-data-model.md §3.3 [보강 GL-1]
 *
 * 서는 조건은 서버가 정한다(`leavableSql`). 그 자리에서 한 번 더 묻는다. 나간 뒤 볼 수 없으면 워크스페이스 홈으로, 다른 권한으로 계속 볼 수
 * 있으면 그렇다고 말하고 머문다 — 화면은 그 말을 닫을 때 새로 받는다(먼저 받으면 이 단추가 말과 함께 사라진다).
 * 페이지 메뉴("···") 안이면 줄 · 패널은 카드 자리, 데이터베이스 머리에서는 단추 · 패널은 그 아래다.
 */

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { NARROW_POPOVER, TOPBAR_BUTTON } from '../topbar-style'
import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu } from './page-menu'

const BUTTON = 'rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700'

export function LeavePageButton({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const router = useRouter()
  const menu = usePageMenu()
  const [state, setState] = useState<'idle' | 'asking' | 'stays'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const stays = useRef(false)

  function close(): void {
    setState('idle')
    setError(null)
    if (!stays.current) return
    stays.current = false
    router.refresh()
  }
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  })

  useEffect(() => menu?.register('leave', () => closeRef.current()), [menu])
  useEffect(() => {
    menu?.hold('leave', state !== 'idle')
    if (state !== 'idle') cancelRef.current?.focus()
  }, [menu, state])
  useEffect(() => () => menu?.hold('leave', false), [menu])

  async function leave(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/leave`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown; stillVisible?: unknown }
      if (!res.ok) {
        setError(
          data.error === 'would_orphan'
            ? '나가면 이 페이지를 관리할 사람이 남지 않습니다. 먼저 다른 사람에게 전체 권한을 주세요.'
            : '나가지 못했습니다. 화면을 새로 고쳐 보세요.',
        )
      } else if (data.stillVisible === true) {
        stays.current = true
        setState('stays')
      } else {
        router.replace(`/w/${workspaceId}`)
        router.refresh()
        return
      }
    } catch {
      setError('연결에 실패했습니다.')
    }
    setBusy(false)
  }

  const panel = menu ? MENU_PANEL_PLACE : `absolute right-0 top-full z-40 mt-1 ${NARROW_POPOVER}`

  return (
    <div className={menu ? 'flex flex-col' : 'relative'}>
      <button type="button" data-testid="page-leave" disabled={busy} onClick={() => setState('asking')} className={menu ? MENU_ROW : TOPBAR_BUTTON}>
        이 페이지에서 나가기
      </button>
      {state !== 'idle' && (
        <div
          data-testid="page-leave-panel"
          role="alertdialog"
          aria-label="이 페이지에서 나가기"
          onKeyDown={(event) => {
            if (menu === null && event.key === 'Escape' && !event.nativeEvent.isComposing) close()
          }}
          className={`${panel} popover-surface flex w-64 flex-col gap-2 p-3 text-xs`}
        >
          <p className="whitespace-normal text-neutral-600 dark:text-neutral-300">
            {state === 'stays'
              ? '다른 권한으로 계속 볼 수 있습니다.'
              : '이 페이지와 하위 페이지를 더 볼 수 없습니다. 다시 보려면 공유를 다시 받아야 합니다.'}
          </p>
          <span className="flex gap-1">
            {state === 'asking' && (
              <button
                type="button"
                data-testid="page-leave-confirm"
                disabled={busy}
                onClick={() => void leave()}
                className="rounded border border-red-300 px-2 py-1 text-xs text-red-600 disabled:opacity-40 dark:border-red-800"
              >
                나가기
              </button>
            )}
            <button ref={cancelRef} type="button" data-testid="page-leave-close" disabled={busy && state === 'asking'} onClick={close} className={BUTTON}>
              {state === 'stays' ? '닫기' : '취소'}
            </button>
          </span>
          {error && (
            <p role="alert" data-testid="page-leave-error" className="whitespace-normal text-red-600">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
