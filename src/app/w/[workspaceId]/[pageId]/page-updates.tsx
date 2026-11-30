'use client'

/**
 * "업데이트 및 분석" 패널 — `···` 의 그 줄과 그 페이지의 활동 목록 (히스토리 · 활동 4d-3 · F-11-04 · 조회 분석 VA-2 · F-17-02)
 *
 * 노션의 `···` → Updates & analytics 다. 탭 둘 — **업데이트**(이 파일)와 **분석**(`page-analytics.tsx` — 그 탭을 열 때만 받는다). 분석 탭은
 * 그 페이지를 고칠 수 있는 사람(`analytics` — 서버의 `edit_content` 판정 · 기록 단추와 같은 문)에게만 선다 — 노션도 owner · editor 만
 * 본다. 못 보는 사람의 패널에는 탭이 없고 아래에 "내 조회 기록"(`page-view-history.tsx` — 볼 수 있는 사람이면 누구나 · 분석의 수는 보이지
 * 않는다)만 선다(정본 §3.8 [보강 VA-0] ⑩ [VA-2]). 열 때마다 업데이트 탭부터.
 *
 * 업데이트 탭은 열 때 읽는다 — 실시간으로 따라오지 않고, 다시 열면 다시 읽는다(⑦). 최신순 30개씩, "더 보기"로 이어 읽는다(③).
 *
 * 판정은 전부 서버에 있다 — 무엇이 보이고 이름 · 목적지를 줄지는 서버가 정했다(① ② ④ ⑤). 이 파일은 목록과 호출만 한다(코멘트 패널과
 * 같은 규칙). 여러 번 열고 닫으면 **마지막 요청의 답만** 받는다(인박스와 같은 번호 매기기 — 4c-3).
 *
 * 업데이트 탭 아래에 페이지 웹훅 칸(`page-webhooks.tsx` — 4e-3)이 선다 — 노션의 "Connect Slack channel" 자리.
 */

import dynamic from 'next/dynamic'
import { TOPBAR_BUTTON } from '../topbar-style'
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu, usePageMenuOpen } from './page-menu'

import type { PageActivityType } from '@/lib/notification/page-activity'
import { formatVersionTime } from '@/lib/history/format'
import { ACTIVITY_ERRORS, activityActorLabel, activityLine } from './activity-messages'

// 웹훅 칸(BD-2) — 패널을 연 뒤에야 선다 · 메뉴가 열리거나 단추에 올리면 미리 받는다
const PageWebhooks = dynamic(() => import('./page-webhooks').then((m) => m.PageWebhooks))
const prefetchWebhooks = (): void => {
  void import('./page-webhooks').catch(() => undefined)
}
// 분석 탭 · 내 조회 기록(VA-2) — 그 탭(칸)이 설 때만 받는다 · 탭에 올리면 미리 받는다
const PageAnalytics = dynamic(() => import('./page-analytics').then((m) => m.PageAnalytics))
const PageViewHistory = dynamic(() => import('./page-view-history').then((m) => m.PageViewHistory))
const prefetchAnalytics = (): void => {
  void import('./page-analytics').catch(() => undefined)
}

type Tab = 'updates' | 'analytics'
const TABS: readonly { readonly tab: Tab; readonly label: string }[] = [
  { tab: 'updates', label: '업데이트' },
  { tab: 'analytics', label: '분석' },
]
const TITLE = '업데이트 및 분석'

type Item = {
  readonly id: string
  readonly type: PageActivityType
  readonly at: string
  readonly actor: { readonly id: string; readonly name: string; readonly deleted: boolean; readonly viaApi?: boolean } | null
  readonly movedTo: { readonly id: string; readonly title: string } | null
}

type Listed = { readonly items: readonly Item[]; readonly nextCursor: string | null }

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
  const [tab, setTab] = useState<Tab>('updates')
  const [listed, setListed] = useState<Listed | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ticket = useRef(0)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const id = useId()
  const tabId = (t: Tab) => `${id}-tab-${t}`
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  const menuOpen = usePageMenuOpen()
  useEffect(() => {
    if (menuOpen) prefetchWebhooks()
  }, [menuOpen])
  useEffect(() => menu?.register('updates', () => {
    ticket.current++
    setOpen(false)
    setLoading(false)
  }), [menu])
  useEffect(() => {
    menu?.hold('updates', open)
  }, [menu, open])
  useEffect(() => () => menu?.hold('updates', false), [menu])

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++ticket.current
      setLoading(true)
      setError(null)
      try {
        const url = `/api/workspaces/${workspaceId}/pages/${pageId}/activity${cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`}`
        const res = await fetch(url)
        const body = (await res.json().catch(() => ({}))) as Partial<Listed> & { error?: string }
        if (mine !== ticket.current) return
        if (!res.ok || !Array.isArray(body.items)) {
          setError(ACTIVITY_ERRORS[body.error ?? ''] ?? '업데이트를 읽지 못했습니다.')
          return
        }
        const items = body.items
        setListed((prev) => ({
          items: cursor === null || prev === null ? items : [...prev.items, ...items],
          nextCursor: body.nextCursor ?? null,
        }))
      } catch {
        if (mine === ticket.current) setError('업데이트를 읽지 못했습니다.')
      } finally {
        if (mine === ticket.current) setLoading(false)
      }
    },
    [workspaceId, pageId],
  )

  const close = useCallback(() => {
    ticket.current++
    setOpen(false)
    setLoading(false)
    if (menu) menu.focusTrigger()
    else triggerRef.current?.focus()
  }, [menu])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // 탭 사이는 화살표 · Home · End(탭 목록의 키보드 규약) — 고르면 그 탭으로 포커스도 옮긴다
  const onTabKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const next: Tab | null =
      e.key === 'Home' ? 'updates' : e.key === 'End' ? 'analytics' : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? (tab === 'updates' ? 'analytics' : 'updates') : null
    if (next === null) return
    e.preventDefault()
    setTab(next)
    document.getElementById(tabId(next))?.focus()
  }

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
          setTab('updates')
          setListed(null)
          void load(null)
        }}
        onPointerEnter={prefetchWebhooks}
        onFocus={prefetchWebhooks}
        className={menu ? MENU_ROW : TOPBAR_BUTTON}
      >
        {TITLE}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={TITLE}
          data-testid="page-updates"
          data-tab={tab}
          // 좁은 화면(md 미만)에서는 상단 바의 단추 묶음이 둘째 줄 왼쪽으로 감겨 "···" 기준의 오른쪽 맞춤이 화면 왼쪽 밖으로 나간다 —
          // 그때는 화면 기준으로 양옆 12px 에 고정한다(그래프 · 목록이 폭을 다 쓴다)
          className={`${menu ? MENU_PANEL_PLACE : 'absolute right-0 z-20 mt-2'} flex max-h-[32rem] w-80 flex-col gap-2 overflow-y-auto popover-surface p-4 max-md:fixed max-md:inset-x-3 max-md:top-14 max-md:w-auto max-md:max-h-[calc(100dvh-4.5rem)]`}
        >
          {analytics ? (
            <div role="tablist" aria-label={TITLE} onKeyDown={onTabKey} className="-mx-1 flex gap-1">
              {TABS.map(({ tab: t, label }) => (
                <button
                  key={t}
                  id={tabId(t)}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls={`${id}-panel`}
                  tabIndex={tab === t ? 0 : -1}
                  data-testid={`page-updates-tab-${t}`}
                  onClick={() => setTab(t)}
                  onPointerEnter={t === 'analytics' ? prefetchAnalytics : undefined}
                  onFocus={t === 'analytics' ? prefetchAnalytics : undefined}
                  className={`rounded-md px-2 py-1 text-sm ${tab === t ? 'bg-neutral-100 font-semibold dark:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-800/60'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <h2 className="text-sm font-semibold">업데이트</h2>
          )}
          <div
            id={`${id}-panel`}
            role={analytics ? 'tabpanel' : undefined}
            aria-labelledby={analytics ? tabId(tab) : undefined}
            className="flex flex-col gap-2"
          >
            {tab === 'analytics' ? (
              <PageAnalytics workspaceId={workspaceId} pageId={pageId} />
            ) : (
              <>
                {error !== null && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                    {error}
                  </p>
                )}
                {listed !== null && listed.items.length === 0 && (
                  <p data-testid="page-updates-empty" className="text-xs text-neutral-500">
                    아직 활동이 없습니다.
                  </p>
                )}
                {listed !== null && listed.items.length > 0 && (
                  <ol className="flex flex-col gap-2" aria-label="활동">
                    {listed.items.map((item) => (
                      <li key={item.id} data-testid="page-update-item" data-type={item.type} className="text-xs">
                        <span className="font-medium">{activityActorLabel(item.actor)}</span>
                        <span className="text-neutral-700 dark:text-neutral-300"> — {activityLine(item)}</span>
                        <time dateTime={item.at} className="block text-neutral-500">
                          {formatVersionTime(item.at)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
                {loading && <p className="text-xs text-neutral-500">읽는 중…</p>}
                {!loading && listed?.nextCursor && (
                  <button
                    type="button"
                    data-testid="page-updates-more"
                    onClick={() => void load(listed.nextCursor)}
                    className="self-start rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    더 보기
                  </button>
                )}
                {/* 웹훅(4e-3 · F-11-19) — 전체 권한이 없으면 서버가 거절하고 칸이 서지 않는다 */}
                <PageWebhooks workspaceId={workspaceId} pageId={pageId} />
              </>
            )}
          </div>
          {/* 내 조회 기록(VA-2) — 분석 탭이 없는 사람에게만 여기(있는 사람은 그 탭의 설정 칸) · 분석의 수는 보이지 않는다 */}
          {!analytics && (
            <div className="mt-1 border-t border-neutral-200 pt-3 dark:border-neutral-700">
              <PageViewHistory workspaceId={workspaceId} pageId={pageId} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
