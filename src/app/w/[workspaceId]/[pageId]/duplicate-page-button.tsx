'use client'

/**
 * "복제" — 페이지와 하위 트리 전체를 사본으로 (복제 6b조각 · F-02-09)
 *
 * 누르면 한 번에 끝난다. 확인을 묻지 않는다 — **되돌릴 수 있기 때문**이다(사본을 지우면 된다 · `delete-page-button.tsx`
 * 와 같은 판단). 대신 **빠진 것이 있으면 말하고 멈춘다**(`duplicate-page.ts` 머리말).
 *
 * 볼 수만 있는 사람도 누를 수 있다 — 복제는 원본을 고치지 않는다. 사본이 들어갈 자리를 만들 수 없으면 서버가 거부하고
 * 그 이유가 여기 뜬다.
 */

import { TOPBAR_BUTTON } from '../topbar-style'
import { startTransition, useEffect, useState } from 'react'
import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu } from './page-menu'
import { usePageCommand } from '../page-commands'

/** 커맨드 팔레트에서 찾는 낱말(CP-2). */
const DUPLICATE_WORDS = ['복제', '사본', 'duplicate', 'copy page'] as const
import { useRouter } from 'next/navigation'

import type { DuplicateNote } from '../duplicate-page'
import { requestDuplicate, requestRowDuplicate } from '../duplicate-lazy'

/**
 * `row` 이면 데이터베이스의 **행**을 복제한다(DR-1) — 사본은 같은 표의 원본 바로 뒤 행이고 누르면 그 행 페이지로 간다. 같은 메뉴 줄 · 같은 말(사본 열기 ·
 * 빠진 것이 있으면 멈춰서 말한다)이라 부품을 따로 만들지 않는다 — 번들을 늘리지 않는다.
 */
export function DuplicatePageButton({ workspaceId, pageId, row = false }: { workspaceId: string; pageId: string; row?: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ readonly pageId: string; readonly note: DuplicateNote } | null>(null)
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  useEffect(() => menu?.register('duplicate', () => {
    setDone(null)
    setError(null)
  }), [menu])
  useEffect(() => {
    menu?.hold('duplicate', (error !== null || Boolean(done?.note.text)))
  }, [menu, error, done])
  useEffect(() => () => menu?.hold('duplicate', false), [menu])
  // 커맨드 팔레트의 작업(CP-2) — 이 단추의 복제 그대로(옮겨 가거나 메뉴에 결과를 보인다)
  usePageCommand('duplicate-page', pageId, row ? '행 복제' : '페이지 복제', DUPLICATE_WORDS, () => {
    if (!busy) void duplicate()
  })

  async function duplicate() {
    setBusy(true)
    setError(null)
    setDone(null)
    const result = await (row ? requestRowDuplicate : requestDuplicate)(workspaceId, pageId)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    // 사이드바의 트리에 사본이 서야 한다 — 옮겨 가지 않는 경우에도. 옮겨 가면 **옮긴 뒤에** 새로 읽는다("새 페이지" 와 같은 순서):
    // refresh 를 먼저 부르면 떠나는 원본 경로를 새로 읽고, 옮겨 간 화면은 새로 읽기 전의 레이아웃(사이드바 트리)을 그대로 쓴다.
    if (result.note.navigate) {
      startTransition(() => {
        router.push(`/w/${workspaceId}/${result.pageId}`)
        router.refresh()
      })
      return
    }
    router.refresh()
    setDone(result)
  }

  return (
    <div className={menu ? 'flex flex-col' : 'flex flex-col items-end gap-1'}>
      <button
        type="button"
        onClick={() => void duplicate()}
        disabled={busy}
        data-testid={row ? 'row-duplicate' : 'page-duplicate'}
        className={menu ? MENU_ROW : TOPBAR_BUTTON}
      >
        {busy ? '복제 중…' : '복제'}
      </button>
      {done?.note.text && (
        <p role="status" data-testid="page-duplicate-note" className={menu ? `${MENU_PANEL_PLACE} w-64 popover-surface p-3 text-xs text-neutral-600 dark:text-neutral-300` : 'max-w-64 text-right text-xs text-neutral-500'}>
          {done.note.text}{' '}
          <button
            type="button"
            onClick={() => router.push(`/w/${workspaceId}/${done.pageId}`)}
            data-testid="page-duplicate-open"
            className="underline underline-offset-2"
          >
            사본 열기
          </button>
        </p>
      )}
      {error && (
        <p role="alert" data-testid="page-duplicate-error" className={menu ? `${MENU_PANEL_PLACE} w-64 popover-surface p-3 text-xs text-red-600` : 'max-w-64 text-right text-xs text-red-600'}>
          {error}
        </p>
      )}
    </div>
  )
}
