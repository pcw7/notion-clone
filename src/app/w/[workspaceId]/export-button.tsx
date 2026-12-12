'use client'

/**
 * 내보내기 버튼 — F-09-14 (Markdown & CSV · HTML ZIP)
 *
 * 페이지 · 데이터베이스 화면과 워크스페이스 홈이 같은 버튼을 쓴다. `rootId` 가 없으면 워크스페이스 전체다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 단추만 여기 있고 창은 누를 때 받는다 (EX-2)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 페이지 화면 `[pageId]` 의 첫 JS 는 예산(450KB)에 거의 차 있다. 창(요약 받기 · 형식 · 하위 페이지 · 행 고르개 · 실패 문구)은
 * `export-panel.tsx` 로 옮겨 `next/dynamic` 으로 연다 — 열기 전에는 받지 않는다. 열려 있는지 · 메뉴와의 맞춤(`usePageMenu`)만 여기 둔다.
 * 요약 · 내려받기의 규칙은 `export-panel.tsx` 머리말.
 */

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useState } from 'react'
import { TOPBAR_BUTTON } from './topbar-style'
import { usePageMenu, MENU_ROW } from './[pageId]/page-menu'
import type { ExportViewChoice } from './export-panel'

export type { ExportViewChoice } from './export-panel'

/** 설정 화면의 테두리 단추(디자인-2a 전의 모양). */
const BORDERED_BUTTON =
  'rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'

// 클라이언트에서만 — 누르기 전에는 마운트하지 않으므로 서버 렌더가 필요 없다
const ExportPanel = dynamic(() => import('./export-panel').then((m) => m.ExportPanel), { ssr: false })

export function ExportButton({
  workspaceId,
  rootId = null,
  label = '내보내기',
  align = 'right',
  variant = 'topbar',
  views = null,
}: {
  workspaceId: string
  /** 페이지 · 데이터베이스 id. 없으면 워크스페이스 전체(소유자만 — 서버가 다시 판정한다). */
  rootId?: string | null
  /**
   * 루트가 데이터베이스일 때(표 화면)만 — "데이터베이스 행" 고르기(VE-2). 기본은 모든 행(백업)이다. 이 값이 없으면 고르기도 없다(워크스페이스 ·
   * 일반 페이지). 서버는 뷰 id 가 이 데이터베이스의 열 수 있는 뷰인지 다시 판정한다.
   */
  views?: { readonly current: ExportViewChoice; readonly default: ExportViewChoice } | null
  label?: string
  /** 패널을 버튼의 어느 끝에 맞출지. 화면 오른쪽 끝의 버튼이면 `right`. */
  align?: 'left' | 'right'
  /** 단추 모양 — 머리의 상단 바(기본 · 디자인-2a) · 설정 화면의 테두리 단추. */
  variant?: 'topbar' | 'bordered'
}) {
  const [open, setOpen] = useState(false)
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  useEffect(() => menu?.register('export', () => {
    setOpen(false)
  }), [menu])
  useEffect(() => {
    menu?.hold('export', open)
  }, [menu, open])
  useEffect(() => () => menu?.hold('export', false), [menu])

  const close = useCallback(() => setOpen(false), [])

  return (
    <div className={menu ? '' : 'relative'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="export-button"
        className={menu ? MENU_ROW : variant === 'bordered' ? BORDERED_BUTTON : TOPBAR_BUTTON}
      >
        {label}
      </button>

      {open && <ExportPanel workspaceId={workspaceId} rootId={rootId} views={views} align={align} onClose={close} />}
    </div>
  )
}
