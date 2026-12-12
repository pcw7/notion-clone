'use client'

/**
 * "업데이트 및 분석" 패널 — `···` 의 그 줄과 그 페이지의 활동 목록 (히스토리 · 활동 4d-3 · F-11-04 · 조회 분석 VA-2 · F-17-02)
 *
 * 노션의 `···` → Updates & analytics 다. 탭 둘 — **업데이트**(`page-updates-panel.tsx`)와 **분석**(`page-analytics.tsx` — 그 탭을 열 때만 받는다). 분석 탭은
 * 그 페이지를 고칠 수 있는 사람(`analytics` — 서버의 `edit_content` 판정 · 기록 단추와 같은 문)에게만 선다 — 노션도 owner · editor 만
 * 본다. 못 보는 사람의 패널에는 탭이 없고 아래에 "내 조회 기록"(`page-view-history.tsx` — 볼 수 있는 사람이면 누구나 · 분석의 수는 보이지
 * 않는다)만 선다(정본 §3.8 [보강 VA-0] ⑩ [VA-2]). 열 때마다 업데이트 탭부터.
 *
 * 업데이트 탭은 열 때 읽는다 — 실시간으로 따라오지 않고, 다시 열면 다시 읽는다(⑦). 최신순 30개씩, "더 보기"로 이어 읽는다(③).
 *
 * 판정은 전부 서버에 있다 — 무엇이 보이고 이름 · 목적지를 줄지는 서버가 정했다(① ② ④ ⑤). 패널은 목록과 호출만 한다(코멘트 패널과
 * 같은 규칙). 여러 번 열고 닫으면 **마지막 요청의 답만** 받는다(인박스와 같은 번호 매기기 — 4c-3).
 *
 * 업데이트 탭 아래에 페이지 웹훅 칸(`page-webhooks.tsx` — 4e-3)이 선다 — 노션의 "Connect Slack channel" 자리.
 *
 * BD-3: 이 파일은 **단추 · 여닫기 · 메뉴와의 약속(`register` · `hold`)** 만 쥔다. 패널의 몸은 연 뒤에야 받는다 — 메뉴("···")가 열리거나
 * 단추에 올리거나 포커스하면 미리 받는다. 닫는 쪽(Esc · 바깥 누르기)이 이 파일에 있어 패널이 오기 전에 눌러도 닫힌다.
 */

import dynamic from 'next/dynamic'
import { TOPBAR_BUTTON } from '../topbar-style'
import { useCallback, useEffect, useRef, useState } from 'react'
import { MENU_ROW, usePageMenu, usePageMenuOpen } from './page-menu'

const PageUpdatesPanel = dynamic(() => import('./page-updates-panel').then((m) => m.PageUpdatesPanel))
// 웹훅 칸(BD-2) · 패널(BD-3) — 메뉴가 열리거나 단추에 올리면 미리 받는다
const prefetchPanel = (): void => {
  void import('./page-updates-panel').catch(() => undefined)
  void import('./page-webhooks').catch(() => undefined)
}

const TITLE = '업데이트 및 분석'

export function PageUpdatesButton({
  workspaceId,
  pageId,
  analytics = false,
}: {
  workspaceId: string
  pageId: string
  /** 분석 탭을 세우는가 — 그 페이지를 고칠 수 있다(서버 판정 · 표시 전용 — 읽기가 다시 묻는다). */
  analytics?: boolean
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  const menuOpen = usePageMenuOpen()
  useEffect(() => {
    if (menuOpen) prefetchPanel()
  }, [menuOpen])
  useEffect(() => menu?.register('updates', () => {
    setOpen(false)
  }), [menu])
  useEffect(() => {
    menu?.hold('updates', open)
  }, [menu, open])
  useEffect(() => () => menu?.hold('updates', false), [menu])

  const close = useCallback(() => {
    setOpen(false)
    if (menu) menu.focusTrigger()
    else triggerRef.current?.focus()
  }, [menu])

  return (
    <div className={menu ? '' : 'relative'}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="page-updates-open"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            close()
            return
          }
          setOpen(true)
        }}
        onPointerEnter={prefetchPanel}
        onFocus={prefetchPanel}
        className={menu ? MENU_ROW : TOPBAR_BUTTON}
      >
        {TITLE}
      </button>

      {open && (
        <PageUpdatesPanel workspaceId={workspaceId} pageId={pageId} analytics={analytics} inMenu={menu !== null} onClose={close} />
      )}
    </div>
  )
}
