'use client'

/**
 * "업데이트 및 분석" 패널의 몸(BD-3 — `page-updates.tsx` 에서 떼어 냈다). 단추 · 여닫기 · 메뉴와의 약속(`register` · `hold`)은 단추 쪽에 남고,
 * 이 패널(활동 목록 · 탭 · 웹훅 칸)은 연 뒤에야 받는다 — 로드되기 전에 Esc 를 눌러도 닫는 쪽은 단추라 그대로 닫힌다.
 *
 * 열 때 읽는다(마운트 = 연 순간) — 열려 있는 동안은 새 활동 신호(SSE · UP-3)로 첫 쪽을 다시 읽어 새 항목만 위에 얹고, 닫으면 끊는다. 자세한 규칙은 `page-updates.tsx` 머리말 그대로다.
 */

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { MENU_PANEL_PLACE } from './page-menu'

import type { PageActivityType } from '@/lib/notification/page-activity'
import { formatVersionTime } from '@/lib/history/format'
import { replaceHash } from '@/lib/nav/replace-hash'
import { ACTIVITY_ERRORS, activityActorLabel, activityLine } from './activity-messages'

// 웹훅 칸(BD-2) — 패널을 연 뒤에야 선다 · 메뉴가 열리거나 단추에 올리면 미리 받는다(`page-updates.tsx`)
const PageWebhooks = dynamic(() => import('./page-webhooks').then((m) => m.PageWebhooks))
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
  readonly csvRows: number | null
  /** 어느 페이지의 활동인가(UP-1) · 하위 페이지의 지금 제목(읽는 그 페이지면 null) · 눌러 갈 블록(없으면 null). */
  readonly pageId: string
  readonly pageTitle: string | null
  readonly blockId: string | null
}

type Listed = { readonly items: readonly Item[]; readonly nextCursor: string | null; readonly truncated?: boolean }

type ReadResult = Listed | { readonly error: string }

/** 활동 한 쪽을 읽는다 — 상태를 건드리지 않는다(실패는 문구로 돌려준다). */
async function readActivity(workspaceId: string, pageId: string, cursor: string | null, subpages: boolean): Promise<ReadResult> {
  try {
    const query = [cursor === null ? '' : `cursor=${encodeURIComponent(cursor)}`, subpages ? 'subpages=1' : ''].filter(Boolean).join('&')
    const url = `/api/workspaces/${workspaceId}/pages/${pageId}/activity${query === '' ? '' : `?${query}`}`
    const res = await fetch(url)
    const body = (await res.json().catch(() => ({}))) as Partial<Listed> & { error?: string }
    if (!res.ok || !Array.isArray(body.items)) {
      return { error: ACTIVITY_ERRORS[body.error ?? ''] ?? '업데이트를 읽지 못했습니다.' }
    }
    return { items: body.items, nextCursor: body.nextCursor ?? null, truncated: body.truncated === true }
  } catch {
    return { error: '업데이트를 읽지 못했습니다.' }
  }
}

export function PageUpdatesPanel({
  workspaceId,
  pageId,
  analytics,
  inMenu,
  onClose,
}: {
  workspaceId: string
  pageId: string
  analytics: boolean
  /** 페이지 메뉴("···") 안인가 — 패널이 카드 자리에 선다. */
  inMenu: boolean
  /** Esc · 단추로 닫는다(포커스를 단추로 돌리는 것까지 단추 쪽이 한다). */
  onClose(): void
}) {
  const [tab, setTab] = useState<Tab>('updates')
  const [listed, setListed] = useState<Listed | null>(null)
  // 마운트 = 연 순간이라 처음부터 읽는 중이다
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // "하위 페이지 포함"(UP-1) — 기본 꺼짐 · 패널을 다시 열면(마운트) 꺼진다
  const [subpages, setSubpages] = useState(false)
  const router = useRouter()
  const ticket = useRef(0)
  const id = useId()
  const tabId = (t: Tab) => `${id}-tab-${t}`

  /** 한 번 읽은 답을 받아 적는다 — `mine` 이 마지막 번호일 때만(상태는 답이 온 뒤에만 바꾼다 · 효과 안의 동기 setState 는 렌더를 연쇄시킨다). */
  const apply = useCallback((cursor: string | null, mine: number, read: ReadResult) => {
    if (mine !== ticket.current) return
    if ('error' in read) setError(read.error)
    else {
      setListed((prev) => ({
        items: cursor === null || prev === null ? read.items : [...prev.items, ...read.items],
        nextCursor: read.nextCursor,
        truncated: read.truncated,
      }))
    }
    setLoading(false)
  }, [])

  /** "더 보기" — 읽는 중 · 오류를 먼저 세우고 이어 읽는다. */
  const more = (cursor: string) => {
    const mine = ++ticket.current
    setLoading(true)
    setError(null)
    void readActivity(workspaceId, pageId, cursor, subpages).then((read) => apply(cursor, mine, read))
  }

  /** 토글 — 목록을 비우고 읽는 중으로 세운 뒤 값을 바꾼다(아래 효과가 처음부터 다시 읽는다). */
  const toggleSubpages = (on: boolean) => {
    setListed(null)
    setError(null)
    setLoading(true)
    setSubpages(on)
  }

  /** 항목을 눌러 간다(UP-1) — 이 페이지의 블록이면 `#블록id` 로 그 블록을(편집기가 해시를 받는다), 다른 페이지면 그 페이지로(블록이 있으면 그 블록까지). */
  const jump = (item: Item) => {
    if (item.pageId === pageId) {
      if (item.blockId === null) return
      replaceHash(item.blockId)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    } else {
      router.push(`/w/${workspaceId}/${item.pageId}${item.blockId === null ? '' : `#${item.blockId}`}`)
    }
    onClose()
  }

  // 마운트 = 연 순간 — 처음부터 읽는다 · 닫히면(언마운트) 마지막 요청의 답을 버린다
  useEffect(() => {
    const ticketRef = ticket
    const mine = ++ticketRef.current
    void readActivity(workspaceId, pageId, null, subpages).then((read) => apply(null, mine, read))
    return () => {
      ticketRef.current++
    }
  }, [workspaceId, pageId, subpages, apply])

  // 열려 있는 동안 새 활동을 받는다(UP-3) — 패널이 서 있는 동안만 연결하고(닫으면 끊긴다) 토글이 바뀌면 다시 연다. `changed` 가 오면 첫 쪽을
  // 다시 읽어 **이미 있는 항목 위에 새 것만** 얹는다(더 불러온 아래쪽은 그대로 · id 로 중복 제거). 끊겼다 다시 붙으면 첫 쪽을 한 번 읽는다(틈).
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    let live = true
    let readies = 0
    const refreshHead = () => {
      void readActivity(workspaceId, pageId, null, subpages).then((read) => {
        if (!live || 'error' in read) return
        setListed((prev) => {
          if (prev === null) return prev // 처음 읽기가 아직이다 — 그 읽기가 최신을 가져온다
          const have = new Set(prev.items.map((i) => i.id))
          const fresh = read.items.filter((i) => !have.has(i.id))
          if (fresh.length === 0) return prev
          // 첫 쪽이 전부 새 것이면 위와 아래 사이에 빠진 것이 있을 수 있다 — 이어 붙이지 않고 첫 쪽으로 바꾼다
          if (fresh.length === read.items.length) return { items: read.items, nextCursor: read.nextCursor, truncated: read.truncated }
          return { ...prev, items: [...fresh, ...prev.items], truncated: read.truncated }
        })
      })
    }
    const es = new EventSource(`/api/workspaces/${workspaceId}/pages/${pageId}/activity/stream${subpages ? '?subpages=1' : ''}`)
    es.addEventListener('ready', () => {
      readies++
      if (readies > 1) refreshHead() // 다시 붙었다 — 끊긴 사이의 틈
    })
    es.addEventListener('changed', refreshHead)
    es.addEventListener('revoked', () => es.close())
    return () => {
      live = false
      es.close()
    }
  }, [workspaceId, pageId, subpages])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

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
    <div
      role="dialog"
      aria-label={TITLE}
      data-testid="page-updates"
      data-tab={tab}
      // 좁은 화면(md 미만)에서는 상단 바의 단추 묶음이 둘째 줄 왼쪽으로 감겨 "···" 기준의 오른쪽 맞춤이 화면 왼쪽 밖으로 나간다 —
      // 그때는 화면 기준으로 양옆 12px 에 고정한다(그래프 · 목록이 폭을 다 쓴다)
      className={`${inMenu ? MENU_PANEL_PLACE : 'absolute right-0 z-20 mt-2'} flex max-h-[32rem] w-80 flex-col gap-2 overflow-y-auto popover-surface p-4 max-md:fixed max-md:inset-x-3 max-md:top-14 max-md:w-auto max-md:max-h-[calc(100dvh-4.5rem)]`}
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
            <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
              <input
                type="checkbox"
                data-testid="updates-include-subpages"
                checked={subpages}
                onChange={(e) => toggleSubpages(e.target.checked)}
              />
              하위 페이지 포함
            </label>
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
                {listed.items.map((item) => {
                  const body = (
                    <>
                      <span className="font-medium">{activityActorLabel(item.actor)}</span>
                      <span className="text-neutral-700 dark:text-neutral-300"> — {activityLine(item)}</span>
                      {item.pageTitle !== null && (
                        <span data-testid="updates-item-page" className="block truncate text-neutral-500">
                          {item.pageTitle || '제목 없음'}
                        </span>
                      )}
                      <time dateTime={item.at} className="block text-neutral-500">
                        {formatVersionTime(item.at)}
                      </time>
                    </>
                  )
                  // 블록을 가리키거나 다른(하위) 페이지의 항목만 누를 수 있다(UP-1)
                  const pressable = item.blockId !== null || item.pageId !== pageId
                  return (
                    <li key={item.id} data-testid="page-update-item" data-type={item.type} className="text-xs">
                      {pressable ? (
                        <button
                          type="button"
                          data-testid="updates-item-jump"
                          onClick={() => jump(item)}
                          className="-mx-1 block w-[calc(100%+0.5rem)] rounded px-1 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                        >
                          {body}
                        </button>
                      ) : (
                        body
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
            {listed?.truncated === true && (
              <p data-testid="updates-truncated" className="text-xs text-neutral-500">
                하위 페이지가 많아 일부만 보입니다.
              </p>
            )}
            {loading && <p className="text-xs text-neutral-500">읽는 중…</p>}
            {!loading && listed?.nextCursor && (
              <button
                type="button"
                data-testid="page-updates-more"
                onClick={() => more(listed.nextCursor!)}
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
  )
}
