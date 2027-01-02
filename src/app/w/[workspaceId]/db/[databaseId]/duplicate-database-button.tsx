'use client'

/**
 * 데이터베이스의 "복제" — 내용과 함께 · 내용 없이 (29번 트랙 D-4 · 노션의 Duplicate · Duplicate without content)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 D-1]
 *
 * 데이터베이스 "···" 메뉴의 한 줄이다(DH-1). 누르면 두 갈래를 고르는 작은 목록이 메뉴 자리에 열린다. 확인을 묻지 않는다 — 되돌릴 수 있다(사본을
 * 지우면 된다 · 페이지 복제와 같은 판단). **말할 것이 있으면 멈춰서 말한다**(한쪽이 된 관계 · 빠진 하위 페이지 — `duplicate-page.ts`). 없으면 사본의
 * 데이터베이스 화면으로 옮겨 간다.
 */

import { startTransition, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu } from '../../[pageId]/page-menu'
import type { DuplicateNote } from '../../duplicate-page'
import { requestDatabaseDuplicate } from '../../duplicate-lazy'

const CHOICE = 'rounded px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800'
const NOTICE = `${MENU_PANEL_PLACE} w-64 popover-surface p-3 text-xs`

export function DuplicateDatabaseButton({ workspaceId, databaseId }: { workspaceId: string; databaseId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ readonly id: string; readonly note: DuplicateNote } | null>(null)
  const menu = usePageMenu()
  useEffect(() => menu?.register('duplicate', () => {
    setOpen(false)
    setError(null)
    setDone(null)
  }), [menu])
  // 복제하는 동안에도 쥔다 — 고르면 목록이 닫혀 "복제 중…" 이 보일 자리가 없다
  useEffect(() => {
    menu?.hold('duplicate', open || busy || error !== null || Boolean(done?.note.text))
  }, [menu, open, busy, error, done])
  useEffect(() => () => menu?.hold('duplicate', false), [menu])

  async function duplicate(content: boolean) {
    setOpen(false)
    setBusy(true)
    setError(null)
    setDone(null)
    const result = await requestDatabaseDuplicate(workspaceId, databaseId, content)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    // 옮겨 가면 옮긴 뒤에 새로 읽는다(사이드바에 사본이 서야 한다 — 페이지 복제와 같은 순서)
    if (result.note.navigate) {
      startTransition(() => {
        router.push(`/w/${workspaceId}/db/${result.pageId}`)
        router.refresh()
      })
      return
    }
    router.refresh()
    setDone({ id: result.pageId, note: result.note })
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="db-duplicate"
        className={MENU_ROW}
      >
        {busy ? '복제 중…' : '복제'}
      </button>
      {open && (
        <div role="menu" aria-label="데이터베이스 복제" data-testid="db-duplicate-menu" className={`${MENU_PANEL_PLACE} flex w-44 flex-col popover-surface p-1 text-sm`}>
          <button type="button" role="menuitem" data-testid="db-duplicate-with" onClick={() => void duplicate(true)} className={CHOICE}>
            복제
          </button>
          <button type="button" role="menuitem" data-testid="db-duplicate-without" onClick={() => void duplicate(false)} className={CHOICE}>
            내용 없이 복제
          </button>
        </div>
      )}
      {busy && (
        <p role="status" className={`${NOTICE} text-neutral-500`}>
          복제 중…
        </p>
      )}
      {done?.note.text && (
        <p role="status" data-testid="db-duplicate-note" className={`${NOTICE} text-neutral-600 dark:text-neutral-300`}>
          {done.note.text}{' '}
          <button type="button" onClick={() => router.push(`/w/${workspaceId}/db/${done.id}`)} data-testid="db-duplicate-open" className="underline underline-offset-2">
            사본 열기
          </button>
        </p>
      )}
      {error && (
        <p role="alert" data-testid="db-duplicate-error" className={`${NOTICE} text-danger`}>
          {error}
        </p>
      )}
    </div>
  )
}
