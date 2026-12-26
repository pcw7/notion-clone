'use client'

/**
 * 본문 안의 데이터베이스 하나 — 묶음을 읽어 데이터베이스 화면의 부품을 그대로 세운다 (IB-1b · F-04-14 · F-04-13 · 정본 §3.5 [보강 IB-1])
 *
 * 묶음은 `GET …/databases/{db}/screen`(IB-1a)이다 — 데이터베이스 화면의 서버 준비와 같은 함수의 답이라 부품은 고치지 않는다. 부품이
 * `router.refresh()` 로 청하는 "화면 다시 읽기"는 여기서 **이 묶음만** 다시 읽는 일이 된다(`screen-router.ts`). 아래의 "표"는 따로 가르지 않으면 카드
 * 뷰까지다.
 *
 * ── 탭(IB-2a) ──
 * 데이터베이스 화면의 탭 줄(`view-tabs.tsx`)이 표 위에 선다. 고른 뷰는 이 부품의 상태다 — 페이지의 주소 · 본문에 남기지 않고 새로 열면 첫 뷰다. 바꾸는
 * 동안 전 표를 두고, 답이 뒤바뀌어 와도 마지막에 고른 것이 선다. 못 읽으면 전 뷰로 돌아가고 한 줄로 말한다. 본문 안에서 그리지 않는 뷰(폼 · 대시보드)는
 * 탭을 둔 채 안내 한 줄과 여는 링크, 볼 수 없는 원본이면 안내다.
 *
 * ── 모양마다의 부품(IB-2b · IB-5) ──
 * 그룹이 걸린 표 · 목록 · 갤러리는 그룹 덩이(`grouped-rows.tsx`), 보드는 `board-view.tsx`(하위 그룹의 가로줄까지), 나머지는 저마다의 화면
 * (`database-*.tsx`)이다. 저마다 그런 뷰를 처음 볼 때 그 코드만 받는다(Leaflet 은 지도와 함께). 덩이 · 가로줄은 구독 하나를 나눠 쓰므로 켜고 끄는 것은
 * 평평한 표와 같다.
 *
 * 캘린더의 달 · 주도 이 자리의 것이다(IB-5b) — 페이지의 주소는 그대로이고, 묶음을 그 달로 다시 읽는다. 넘기는 동안 막지 않는다: 거푸 눌러 앞질러 가고
 * 마지막에 청한 달이 선다(탭 · 검색어와 같은 차례표). 못 읽으면 앞의 달을 둔 채 한 줄로 말한다.
 *
 * ── 도구줄(IB-3) ──
 * 데이터베이스 화면의 도구줄(`view-toolbar.tsx`)이 탭 줄 아래에 펴진다(`inline-toolbar.tsx` · 서는 때는 `inline-tools.ts`). **표의 `key` 바깥에 산다** —
 * 저장하면 표는 새로 서도 열린 패널 · 초안 · 검색 칸의 글과 커서는 남는다. 검색어도 이 부품의 상태다: 페이지의 주소는 그대로이고, 묶음을 그 검색어로 다시
 * 읽는다. 답이 뒤바뀌어 와도 마지막에 친 것이 서고(탭과 같은 차례표 하나), 못 읽으면 앞의 결과를 둔 채 한 줄로 말한다.
 *
 * ── 떨어지는 길 ──
 * 뷰가 하나도 없다 · 없어진 것 · 처음 읽기의 실패 → 노드 뷰의 읽기 전용 미리보기(`host.show(id, 'preview')` — 탭도 없다). 이미 선 표는 다시 읽기가
 * 실패해도 그대로 둔다.
 *
 * ── 켜진 표(IB-1c) ──
 * 변경 알림은 **한 페이지에 하나만** 구독한다 — 어느 표인가는 `inline-live.ts` 가 고른다. 켜진 표는 데이터베이스 화면의 표와 똑같이 산다: 묶음의 커서를
 * 들고 구독을 열고, 서 있던 사이의 변경은 서버가 `changed` 로 알려 표가 자기 커서부터 델타로 메운다(너무 낡았으면 표가 처음부터 다시 읽는다).
 * 켜고 꺼도 표는 새로 서지 않는다 — `liveTick` 을 주면 표는 스스로 구독하지 않으므로 꺼졌을 때만 준다.
 *
 * ── 꺼진 표가 다시 읽는 때 ──
 * 다시 화면에 들 때 · 탭이 다시 보일 때, 마지막으로 읽거나 **만진**(켜져 있었던 것도) 지 15초가 넘었고 포커스가 표 밖이면 다시 읽는다. 읽는 사이
 * 만졌으면 그 답은 버린다(고치기 전의 값이 되돌아와 보인다). 달라졌을 때만 새로 세우고, 더 불러 둔 행이 있으면 표가 제자리에서 다시 읽는다
 * (`liveTick` — 새로 세우면 처음 10행으로 줄어든다). 켜진 표와 같은 데이터 소스를 보면 그 신호에도 제자리에서 다시 읽는다.
 *
 * 그룹 덩이는 새로 세우지 않는다 — 구독이 받은 것처럼 알리면(`nudge`) 제 커서 뒤의 델타를 한 번 물어 덩이마다 제자리에서 맞춘다. 카드 뷰도 새로
 * 세우지 않는다 — 달라졌으면 새 카드와 새 커서를 함께 받아들이고, 더 불러 둔 카드가 있으면 덩이처럼 알린다(`lib/database/inline-cards.ts`). 캘린더 ·
 * 차트 · 지도는 이 묶음이 곧 전부라 늘 새것을 받아들인다(신호를 받으면 부품이 `refresh` 로 묶음을 다시 청한다). 타임라인은 창을 스스로 묻는다 — 저절로
 * 읽었으면 늘 알린다: 다른 기간으로 옮겨 간 창은 이 묶음에 없어 견줄 수 없다.
 *
 * ── 행 열기(IB-4) ──
 * 행은 그 뷰의 열기 방식대로 페이지 위의 피크로 열린다(`peekPageId` 의 주소에 `?peek=` — `open-pages.ts`). 피크 안의 본문 · 템플릿 편집에서는 행
 * 화면으로 간다(피크 위에 피크를 쌓지 않는다). 이전 · 다음 행과 닫은 뒤의 포커스는 이 표가 보여 주는 차례를 쓴다(`inline-seats.ts`).
 *
 * ── 전체 폭(FW-1 · F-04-14) ──
 * 묶음의 머리가 `fullWidth` · `canSetFullWidth` 를 싣는다. 켠 값은 `host.wide()` 가 노드 뷰 바깥 상자에 `data-wide` 로 찍고, 폭은 CSS 가 컨테이너
 * 쿼리로 정한다(`editor.css`) — 자바스크립트는 폭을 재지 않는다. 바꾸기는 먼저 화면에 반영하고(`widthNow`) 서버가 거부하면 앞의 값으로 되돌린 뒤
 * 알린다. 옆 창 안(`peekPageId`)의 표는 이미 창 폭이라 표시를 달지 않는다.
 */

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Link from '@/app/link'

import { createGate, WIDGET_READ_CONCURRENCY } from '@/lib/database/dashboard-grid'
import { INLINE_CHART_PX, INLINE_PREVIEW_FRESH_MS, INLINE_TIMELINE_PX } from '@/lib/database/inline-preview'
import { databaseHref, DEFAULT_OPEN_PAGES_IN, pagePeekBase, pickedViewOf } from '@/lib/database/open-pages'
import { cardsIn, contentText, dataOf, isCardContent, keepCards } from '@/lib/database/inline-cards'
import type { InlineTableProps } from '@/lib/database/inline-screen'
import { FOLDED, hasConditions, settleFold } from '@/lib/database/inline-tools'
import type { ScreenBundle } from '@/lib/database/screen-bundle'

import { containsAcrossLayers } from '../anchored-layer'
import type { BoardView } from '../db/[databaseId]/board-view'
import type { DatabaseCalendar } from '../db/[databaseId]/database-calendar'
import type { DatabaseChart } from '../db/[databaseId]/database-chart'
import type { DatabaseGallery } from '../db/[databaseId]/database-gallery'
import type { DatabaseMap } from '../db/[databaseId]/database-map'
import type { TableWithChrome } from '../db/[databaseId]/database-table-full'
import type { DatabaseTimeline } from '../db/[databaseId]/database-timeline'
import { FilterNoticeBanner } from '../db/[databaseId]/filter-notice-banner'
import { BoardNeedsGroup, CalendarNeedsDate, ChartNeedsGroup, MapNeedsPlace, MapTruncated, TimelineNeedsDate } from '../db/[databaseId]/group-tools'
import type { GroupedRows } from '../db/[databaseId]/grouped-rows'
import { OpenToolsContext, ScreenRouterContext, type ScreenHost, type ScreenPeriod } from '../db/[databaseId]/screen-router'
import { SearchTermProvider } from '../db/[databaseId]/search-term'
import { RenderedChangeCursor, WithoutTableChanges } from '../db/[databaseId]/use-table-changes'
import { ViewTabs } from '../db/[databaseId]/view-tabs'
import type { InlineDatabaseProps } from './inline-databases'
import { chooser, seatOnPage, touchOnPage } from './inline-seats'
import { InlineToolbar } from './inline-toolbar'
import { isPeekOpen } from './page-keys'

/** 본문에 세우는 묶음 — 표 · 못 그리는 뷰 · 볼 수 없는 원본. 어느 것이든 탭 줄은 선다. */
type Standing = Exclude<ScreenBundle, { state: 'no_views' }>
/** 그릴 수 있는 뷰 — 모양(`shape`)마다 부품 하나. */
type Drawable = Extract<ScreenBundle, { state: 'ok' }>
/** 그 모양을 그리는 코드 — 선 묶음의 것 하나만 찬다(그릴 것이 없는 묶음이면 비어 있다). */
type Code = {
  readonly Table?: typeof TableWithChrome
  readonly Grouped?: typeof GroupedRows
  readonly Board?: typeof BoardView
  readonly Gallery?: typeof DatabaseGallery
  readonly Calendar?: typeof DatabaseCalendar
  readonly Timeline?: typeof DatabaseTimeline
  readonly Chart?: typeof DatabaseChart
  readonly Map?: typeof DatabaseMap
}
/** 이 자리가 청하는 것 — 고른 뷰(null 이면 첫 뷰) · 검색어 · 캘린더의 달 · 주. 주소가 하던 일이다(페이지의 주소는 건드리지 않는다). */
type Ask = { readonly viewId: string | null; readonly search: string | null; readonly period: ScreenPeriod }
/** `code` 가 null 이면 표가 그리다 던졌다 — 그 뷰의 미리보기로 대신한다. `ask` 는 이 묶음을 받아 온 물음(뷰는 서버가 정한 것). */
type Ready = { readonly bundle: Standing; readonly code: Code | null; readonly round: number; readonly ask: Ask }

/** 한 페이지에 여럿이어도 동시에 셋까지(대시보드의 위젯과 같은 수). */
const gate = createGate(WIDGET_READ_CONCURRENCY)

/** 그 표 안에서 치고 있다 — 글을 받는 칸이나 표가 띄운 층에 포커스가 있다(고르기만 한 칸은 아니다). */
function typingIn(container: Element): boolean {
  const active = document.activeElement
  if (active === null || !containsAcrossLayers(container, active)) return false
  return !container.contains(active) || active.matches('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')
}

/**
 * 이 자리에서 무엇이든 고칠 수 있나 — 제안 모드의 안내가 서는 때. 칸 · 행을 고치지 않는 차트 · 지도는 도구줄(뷰의 설정)뿐이다. 안내만 선 묶음(그릴 속성이
 * 지워졌다)이면 아니다.
 */
const isEditable = (bundle: Drawable): boolean => {
  const opens = (access: Pick<InlineTableProps['access'], keyof typeof CLOSED> | undefined): boolean =>
    access !== undefined && (access.canEditContent || access.canCreateRows || access.canEditStructure)
  switch (bundle.shape) {
    case 'table':
      return opens(bundle.table.access)
    case 'grouped':
      return opens(bundle.grouped.table.access)
    case 'board':
      return opens(bundle.board?.access)
    case 'gallery':
      return opens(bundle.gallery.access)
    case 'grouped_gallery':
      return opens(bundle.groupedGallery.gallery.access)
    case 'calendar':
      return opens(bundle.calendar?.access)
    case 'timeline':
      return bundle.timeline !== null && (bundle.timeline.canEditContent || bundle.timeline.canEditStructure)
    case 'chart':
    case 'map':
      return dataOf(bundle) !== null && bundle.toolbar.canEdit
  }
}

/** 제안 모드의 권한 — 고치는 것은 모두 닫는다(표에 쓰는 것은 제안이 될 수 없다). */
const CLOSED = { canEditContent: false, canCreateRows: false, canEditStructure: false } as const

/** 읽지 못했다 — 앞의 것은 그대로 서 있다. */
const FAILURES = {
  view: { testId: 'inline-db-pick-failed', text: '고른 뷰를 불러오지 못했습니다 — 앞의 뷰로 돌아왔습니다.' },
  search: { testId: 'inline-db-search-failed', text: '검색 결과를 불러오지 못했습니다 — 앞의 결과가 그대로 보입니다.' },
  period: { testId: 'inline-db-period-failed', text: '그 기간을 불러오지 못했습니다 — 앞의 기간이 그대로 보입니다.' },
  width: { testId: 'inline-db-width-failed', text: '전체 폭을 바꾸지 못했습니다 — 앞의 폭으로 돌아왔습니다.' },
} as const

const loadTable = () => import('../db/[databaseId]/database-table-full')

/** 그 묶음을 그리는 코드만 — 표만 있는 본문은 보드 · 갤러리의 코드를 받지 않는다(이미 받은 것은 다시 받지 않는다). 받지 못하면 null. */
async function loadCode(bundle: Standing): Promise<Code | null> {
  if (bundle.state !== 'ok') return {}
  try {
    switch (bundle.shape) {
      case 'table':
        return { Table: (await loadTable()).TableWithChrome }
      case 'grouped':
      case 'grouped_gallery':
        return { Grouped: (await import('../db/[databaseId]/grouped-rows')).GroupedRows }
      case 'board':
        return bundle.board === null ? {} : { Board: (await import('../db/[databaseId]/board-view')).BoardView }
      case 'gallery':
        return { Gallery: (await import('../db/[databaseId]/database-gallery')).DatabaseGallery }
      case 'calendar':
        return bundle.calendar === null ? {} : { Calendar: (await import('../db/[databaseId]/database-calendar')).DatabaseCalendar }
      case 'timeline':
        return bundle.timeline === null ? {} : { Timeline: (await import('../db/[databaseId]/database-timeline')).DatabaseTimeline }
      case 'chart':
        return bundle.chart === null ? {} : { Chart: (await import('../db/[databaseId]/database-chart')).DatabaseChart }
      case 'map':
        return bundle.map === null ? {} : { Map: (await import('../db/[databaseId]/database-map')).DatabaseMap }
    }
  } catch {
    return null
  }
}

/** 본문 안에서 그리지 않는 뷰(폼 · 대시보드) — 안내 한 줄과 여는 링크만 선다. 그 밖의 뷰면 undefined. */
const rowlessView = (bundle: Standing): string | undefined => {
  const type = bundle.views.find((view) => view.id === bundle.viewId)?.type
  return type === 'form' ? '폼' : type === 'dashboard' ? '대시보드' : undefined
}

/** `null` 은 읽지 못했다(끊김 · 서버 오류) · `unfit` 은 본문 안에 세울 것이 없다(머리말). */
async function readScreen(workspaceId: string, databaseId: string, ask: Ask): Promise<Standing | 'unfit' | null> {
  const release = await gate.acquire()
  const query = new URLSearchParams()
  if (ask.viewId !== null) query.set('v', ask.viewId)
  if (ask.search !== null) query.set('q', ask.search)
  for (const [key, value] of Object.entries(ask.period)) query.set(key, value)
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/screen${query.size === 0 ? '' : `?${query}`}`)
    if (!res.ok) return res.status === 404 ? 'unfit' : null
    const bundle = (await res.json()) as ScreenBundle
    return bundle.state === 'no_views' ? 'unfit' : bundle
  } catch {
    return null
  } finally {
    release()
  }
}

/** 표가 그리다 던지면 그 표만 미리보기로 · 도구줄이면 그 줄만 빈다 — 페이지 전체(치던 본문)가 내려가지 않게. */
class TableGuard extends Component<{ readonly onError?: () => void; readonly children: ReactNode }, { readonly failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  componentDidCatch(): void {
    this.props.onError?.()
  }
  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function InlineDatabase({ host, entry: { id, container, visible }, workspaceId, suggesting, peekPageId }: InlineDatabaseProps) {
  const router = useRouter()
  const [ready, setReady] = useState<Ready | null>(null)
  const [tick, setTick] = useState(0)
  /** 고르는 중인 뷰(null 이면 첫 뷰) — 답이 오기 전에도 그 탭이 골라져 보이고 전 표는 바쁨으로 남는다. */
  const [picking, setPicking] = useState<{ readonly viewId: string | null } | null>(null)
  /** 달을 넘기는 중 — 누를 수 있는 채로 바쁨만 알린다. */
  const [stepping, setStepping] = useState(false)
  /** 달을 넘긴 단추(`data-testid`) — 달마다 달력이 새로 서므로 포커스를 새 단추로 돌려야 이어 누르고, Esc 로 나갈 수 있다. */
  const stepped = useRef<string | null>(null)
  /** 읽지 못해 앞의 것이 서 있다 — 고른 뷰 · 친 검색어 · 넘긴 달. */
  const [failed, setFailed] = useState<keyof typeof FAILURES | null>(null)
  /** 다음에 물을 것 — 선 뒤로는 서 있는 것이다. 이 자리의 것이라 새로 열면 첫 뷰 · 이번 달이고 검색어가 없다. */
  const wanted = useRef<Ask>({ viewId: null, search: null, period: {} })
  /** 검색 칸이 마지막으로 청한 검색어 — 답이 오기 전에도 칸은 이것을 안다(그사이 지우면 지운 것이 이긴다). */
  const [term, setTerm] = useState<string | null>(null)
  const termRef = useRef<string | null>(null)
  const [fold, setFold] = useState(FOLDED)
  /** 바꾼 사람의 화면이 먼저 따라가는 "전체 폭"(낙관적) — 저장이 끝나 묶음을 다시 읽으면 비운다. null 이면 묶음의 값이다. */
  const [widthNow, setWidthNow] = useState<boolean | null>(null)
  /** `at` 마지막으로 읽기 시작했거나 만진 때 · `text` 지금 선 표의 데이터(만졌으면 모른다 — 빈 글). */
  const reading = useRef({ seq: 0, busy: false, at: Number.NEGATIVE_INFINITY, text: '' })
  const readyRef = useRef<Ready | null>(null)
  const live = useSyncExternalStore(chooser.subscribe, () => chooser.live() === container, () => false)

  const touch = useCallback(() => {
    Object.assign(reading.current, { at: Date.now(), text: '' })
  }, [])

  const tell = useCallback((search: string | null) => {
    termRef.current = search
    setTerm(search)
  }, [])

  const put = useCallback(
    (next: Ready | null) => {
      readyRef.current = next
      setReady(next)
      // 표는 React 가 그린 뒤에 상자에 선다(아래) — 빈 상자가 잠깐 보이지 않게
      if (next === null) host.show(id, 'preview')
    },
    [host, id],
  )

  const read = useCallback(
    async (automatic: boolean) => {
      const state = reading.current
      const followed = () => chooser.live() === container
      if (automatic && (followed() || state.busy || Date.now() - state.at < INLINE_PREVIEW_FRESH_MS || containsAcrossLayers(container, document.activeElement))) return
      const seq = (state.seq += 1)
      const started = (state.at = Date.now())
      state.busy = true
      const ask = wanted.current
      // 처음에는 가장 흔한 표의 코드를 묶음과 나란히 받는다 — 다른 모양의 것은 묶음을 본 뒤에(아래)
      if (readyRef.current === null) void loadTable().catch(() => undefined)
      const bundle = await readScreen(workspaceId, id, ask)
      // 나중에 고른 것 · 친 것이 있다 — 늦게 온 앞의 답은 버린다
      if (seq !== state.seq) return
      const code = bundle === null || bundle === 'unfit' ? null : await loadCode(bundle)
      if (seq !== state.seq) return
      state.busy = false
      setPicking(null)
      setStepping(false)
      if (automatic && state.at !== started) return
      const shown = readyRef.current
      if (bundle === 'unfit') {
        put(null)
        return
      }
      if (bundle === null || code === null) {
        if (shown === null) put(null)
        else if (ask.viewId !== shown.ask.viewId) {
          // 고른 뷰를 읽지 못했다 — 서 있던 뷰와 그 검색 칸 · 그 달로 돌아간다
          wanted.current = { viewId: shown.ask.viewId, search: termRef.current, period: shown.ask.period }
          setFailed('view')
        } else if (ask.period !== shown.ask.period) {
          // 넘긴 달을 읽지 못했다 — 서 있던 달로 돌아간다(다음에 누르면 거기서 한 칸이다)
          wanted.current = { ...wanted.current, period: shown.ask.period }
          stepped.current = null
          setFailed('period')
        } else if (ask.search !== shown.ask.search) setFailed('search')
        return
      }
      // 고른 뷰가 그사이 지워졌으면 서버가 첫 뷰를 준다 — 이제 그것이 고른 뷰다
      const stands = (wanted.current = { ...ask, viewId: bundle.viewId })
      tell(ask.search)
      setFailed((was) => (was === 'search' ? null : was))
      const text = bundle.state === 'ok' && bundle.shape !== 'grouped' ? contentText(bundle) : ''
      let next: Standing = bundle
      let round = shown?.round ?? 0
      if (bundle.state === 'ok' && shown?.bundle.state === 'ok' && shown.bundle.contentKey === bundle.contentKey) {
        if (isCardContent(bundle)) {
          // 카드는 새 값과 새 커서를 함께 받아들인다(이 자리가 청한 다시 읽기 · 델타로 못 맞춘 보드의 것). 저절로 읽은 것이면 넘기지 않아야 할
          // 때가 있다(`inline-cards.ts`) — 그대로다 · 더 불러 둔 카드가 있다(첫 묶음으로 줄어든다) · 읽는 사이 켜졌다(구독이 맞춘다)
          const more = container.querySelectorAll('[data-row-id]').length > cardsIn(bundle)
          const kept = automatic && (followed() || more || text === state.text) ? keepCards(bundle, shown.bundle) : null
          if (kept !== null) {
            next = { ...bundle, cursor: null, ...kept }
            if (more && !followed()) setTick((n) => n + 1)
          }
        } else if (bundle.shape === 'grouped') {
          if (shown.bundle.shape === 'grouped' && shown.code !== null) {
            // 덩이는 저마다 제 행을 들고 있어 새 묶음의 행을 받지 않는다 — 커서는 비운다(덩이가 아는 커서를 그대로 둔다). 새 커서를 주면 화면이
            // 거기까지 안다고 치고 그 사이의 변경을 영영 묻지 않는다. 구조를 고친 뒤(새 선택지 · 열)에는 새 그룹이 서야 하고, 저절로 읽은 것이면
            // 그룹도 그대로 두고 그 사이의 것을 델타로 합친다
            next = { ...bundle, cursor: null, grouped: automatic ? { ...bundle.grouped, groups: shown.bundle.grouped.groups } : bundle.grouped }
            if (automatic && !followed()) setTick((n) => n + 1)
          }
        } else if (automatic && !followed()) {
          // 읽는 사이 켜졌으면 행은 구독이 맞춘다 — 새로 세우지 않는다
          if (bundle.shape === 'timeline') setTick((n) => n + 1)
          else if (bundle.shape === 'table') {
            if (container.querySelectorAll('[data-row-id]').length > bundle.table.rows.length) setTick((n) => n + 1)
            else if (text !== state.text) round += 1
          }
        }
      }
      state.text = automatic ? text : ''
      put({ bundle: next, code, round, ask: stands })
    },
    [container, id, put, tell, workspaceId],
  )

  /** 탭에서 뷰를 고른다 — 페이지의 주소 · 본문은 그대로다. null 은 첫 뷰. 검색어 · 달은 비운다(데이터베이스 화면의 탭 링크에 `q` · `m` 이 없는 것과 같다). */
  const pick = useCallback(
    (viewId: string | null) => {
      setFailed(null)
      if (viewId !== null && viewId === wanted.current.viewId && !reading.current.busy) return
      wanted.current = { viewId, search: null, period: {} }
      stepped.current = null
      setStepping(false)
      setPicking({ viewId })
      void read(false)
    },
    [read],
  )

  /** 검색어를 바꾼다 — 검색 칸 · "맞는 행이 없습니다"의 지우기. */
  const setSearch = useCallback(
    (next: string | null) => {
      const search = next?.trim() || null
      tell(search)
      setFailed(null)
      // 뷰를 바꾸는 중이다 — 곧 사라질 칸에 치던 글이 늦게 온 것이다(쉬기를 기다렸다 보낸다). 새 뷰에 걸지 않는다
      if (wanted.current.viewId !== readyRef.current?.ask.viewId) return
      wanted.current = { ...wanted.current, search }
      void read(false)
    },
    [read, tell],
  )

  /** 캘린더의 달 · 주를 바꾼다 — 이전 · 다음 · 오늘. */
  const setPeriod = useCallback(
    (next: ScreenPeriod) => {
      setFailed(null)
      const active = document.activeElement
      stepped.current = active !== null && container.contains(active) ? active.getAttribute('data-testid') : null
      wanted.current = { ...wanted.current, period: { ...wanted.current.period, ...next } }
      setStepping(true)
      void read(false)
    },
    [container, read],
  )
  useLayoutEffect(() => {
    const testId = stepped.current
    if (testId === null || reading.current.busy) return
    stepped.current = null
    // 그사이 다른 곳으로 갔으면 데려오지 않는다
    if (document.activeElement === document.body) container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus({ preventScroll: true })
  }, [container, ready])

  useEffect(() => {
    if (!visible) return
    const again = () => {
      if (document.visibilityState === 'visible') void read(true)
    }
    again()
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [visible, read])
  // 꺼졌다 — 방금까지 맞아 있었다(15초는 여기서부터 잰다)
  useEffect(() => (live ? touch : undefined), [live, touch])
  // 내려갔으면 늦게 온 답을 버린다 — 같은 데이터베이스의 새 자리(지웠다 되돌린 블록)를 건드리지 않게
  useEffect(() => {
    const state = reading.current
    return () => {
      Object.assign(state, { seq: state.seq + 1, busy: false, at: Number.NEGATIVE_INFINITY })
    }
  }, [])

  const standing = ready !== null
  useLayoutEffect(() => {
    if (standing) host.show(id, 'table')
  }, [host, id, standing])
  // 구독의 후보는 서 있는 표뿐이다 — 안내만 선 것(폼 · 대시보드 · 볼 수 없는 원본 · 그릴 속성이 지워졌다)을 보는 동안은 빠진다
  const source = ready !== null && ready.code !== null && ready.bundle.state === 'ok' && dataOf(ready.bundle) !== null ? ready.bundle.toolbar.dataSourceId : null
  const seated = source !== null
  useEffect(() => {
    if (source === null) return
    const onSignal = () => {
      touch()
      if (visible) setTick((n) => n + 1)
      // 화면 밖이면 다시 들 때 — 15초를 기다리지 않는다
      else reading.current.at = Number.NEGATIVE_INFINITY
    }
    chooser.seat(container, { source, visible, editing: () => typingIn(container), onSignal })
  }, [container, source, touch, visible])
  useEffect(() => (seated ? () => chooser.leave(container) : undefined), [container, seated])
  // 이 페이지 위에 뜨는 피크가 이전 · 다음 행을 여기서 찾는다
  const onPage = peekPageId !== null
  useEffect(() => (seated && onPage ? seatOnPage(container) : undefined), [container, onPage, seated])
  // 제안 모드를 켰다(단축키) — 치던 칸은 저장하고 닫는다
  useEffect(() => {
    const active = document.activeElement
    if (suggesting && active instanceof HTMLElement && containsAcrossLayers(container, active)) active.blur()
  }, [container, suggesting])

  // 표 · 탭이 청하는 이동 — 이 데이터베이스의 뷰 고르기(뷰를 만들었다 · 지웠다)는 여기서 받는다. 나머지는 진짜 라우터
  const screenRouter = useMemo<ScreenHost>(
    () => ({
      ...router,
      setSearch,
      setPeriod,
      period: () => wanted.current.period,
      refresh: () => void read(false),
      push: (href, options) => {
        const view = pickedViewOf(href, workspaceId, id)
        if (view === undefined) router.push(href, options)
        else pick(view)
      },
    }),
    [id, pick, read, router, setPeriod, setSearch, workspaceId],
  )

  // ── 전체 폭(FW-1) ── 지금 보이는 값 · 바꿀 수 있나 · 바꾸는 길을 노드 뷰의 상자(폭 표지)와 블록 메뉴(항목)에 내놓는다
  const hasBundle = ready !== null
  const fullWidth = widthNow ?? ready?.bundle.fullWidth ?? false
  const canSetWidth = ready !== null && ready.bundle.canSetFullWidth && !suggesting
  // 페이지로 바꾸기(TI-1) — 같은 사람 · 같은 잠금에 연결된 데이터베이스가 아닐 때(`canSetInline`). 바꾸는 길은 호스트 밖이다(편집기가 부른다 · 노드 뷰가 바뀐다)
  const canSetPage = ready !== null && ready.bundle.canSetInline && !suggesting
  /**
   * 전체 폭을 바꾼다 — 바꾼 사람의 화면은 곧바로 따라가고(낙관적), 저장에 실패하면 되돌리고 한 줄로 말한다. 저장이 끝나면 지금 선 묶음에 새 값을 써 두고(다시 읽는
   * 답이 늦어도 되돌아 보이지 않게) 묶음을 다시 읽어 맞춘다. 남의 화면은 다시 들 때 읽는다(이름 · 아이콘 · 잠금이 바뀔 때와 같은 길).
   */
  const setWidth = useCallback(
    async (on: boolean) => {
      setFailed(null)
      setWidthNow(on)
      const saved = await fetch(`/api/workspaces/${workspaceId}/databases/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fullWidth: on }),
      }).then(
        (res) => res.ok,
        () => false,
      )
      if (!saved) {
        setWidthNow(null)
        setFailed('width')
        return
      }
      const standing = readyRef.current
      if (standing !== null) put({ ...standing, bundle: { ...standing.bundle, fullWidth: on } })
      setWidthNow(null)
      void read(false)
    },
    [id, put, read, workspaceId],
  )
  useLayoutEffect(() => {
    host.wide(id, hasBundle ? { on: fullWidth, scoped: peekPageId !== null, set: canSetWidth ? (on) => void setWidth(on) : null, page: canSetPage } : null)
  }, [canSetPage, canSetWidth, fullWidth, hasBundle, host, id, peekPageId, setWidth])
  useLayoutEffect(() => () => host.wide(id, null), [host, id])

  if (ready === null) return null
  const { bundle, code, round, ask } = ready
  // ── 도구줄 ── 그릴 수 있는 뷰에만 선다
  const tools = bundle.state === 'ok' ? bundle.toolbar : null
  const conditions = tools !== null && hasConditions(tools)
  const settled = settleFold(fold, bundle.viewId, conditions)
  if (settled !== fold) setFold(settled)
  const unfolded = settled.open === true
  // 막 만든 뷰는 아직 탭 목록에 없다 — 답이 올 때까지 서 있던 탭을 둔다
  const wantedTab = picking === null ? null : (picking.viewId ?? bundle.views[0]?.id ?? null)
  const currentTab = bundle.views.some((view) => view.id === wantedTab) ? wantedTab : bundle.viewId
  // 제안 모드에서는 고를 수만 있다 — 뷰를 고치는 것은 제안이 될 수 없다
  const canEditViews = bundle.tabs.canEdit && !suggesting
  // 뷰가 하나이고 고칠 수 없으면 탭 줄을 세우지 않는다 — 고를 것도 할 것도 없는 줄이다
  const hasTabs = bundle.views.length > 1 || canEditViews
  const closed = suggesting && bundle.state === 'ok' && isEditable(bundle)
  const canEditTools = tools !== null && tools.canEdit && !suggesting
  /** 이 묶음을 거른 검색어(서버가 다듬은 것) — "더 보기" · 맞추기 · 맞은 글자 · 없음 안내가 같은 것을 쓴다. */
  const searched = tools?.search ?? null
  /** 어느 모양이든 이 자리가 채우는 것 — 검색어 · 행을 여는 바탕(뷰의 열기 방식) · 읽은 시각. */
  const shared = {
    search: searched,
    peekBase: peekPageId === null || tools === null ? null : pagePeekBase(workspaceId, peekPageId, tools.openPagesIn ?? DEFAULT_OPEN_PAGES_IN),
    renderedAt: bundle.renderedAt,
  }
  /** 권한을 받는 부품의 것 — 제안 모드면 닫힌 권한으로. `closed` 로 묻지 않는다: 표를 볼 수만 있는 사람도 내 나만 보는 뷰의 설정은 열려 있다(OV-2). */
  const given = <T extends Pick<InlineTableProps, 'access'>>(data: T) => ({
    ...data,
    ...(suggesting ? { access: { ...data.access, ...CLOSED }, viewAccess: CLOSED, noQuickFilter: true } : {}),
    ...shared,
  })

  const enter = () => {
    touch()
    chooser.touch(container)
    if (onPage) touchOnPage(container)
  }
  /**
   * 표가 쓰지 않은 Esc(편집 취소 · 고르기 풀기 다음) — 나가서 이 블록을 고른다. 층(body 로 나간 팝오버)의 것은 아니다. 페이지 위에 피크가 떠 있으면
   * 피크를 닫는 Esc 다(포커스가 막 누른 "열기"에 남아 있다) — 넘긴다.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !container.contains(event.target as Node)) return
    if (onPage && isPeekOpen()) return
    event.preventDefault()
    event.stopPropagation()
    host.leave(id)
  }
  return (
    <ScreenRouterContext value={screenRouter}>
      <RenderedChangeCursor cursor={bundle.cursor}>
        <WithoutTableChanges off={!live} nudge={tick} onSignal={() => chooser.signal(container)}>
          <div data-live={live ? '' : undefined} onKeyDown={onKeyDown} onFocusCapture={enter} onPointerDownCapture={enter} onKeyDownCapture={touch} onBlurCapture={chooser.review}>
            {/* 데이터베이스 설명(DD-1) — 이름 줄(노드 뷰) 바로 아래 · 읽기만 */}
            {bundle.description !== null && (
              <p data-testid="inline-db-description" className="mb-1 text-sm whitespace-pre-wrap wrap-anywhere text-neutral-500">
                {bundle.description}
              </p>
            )}
            <LockBar workspaceId={workspaceId} databaseId={id} lock={bundle.lock} onDone={() => void read(false)} />
            {closed && (
              <p role="note" data-testid="inline-db-suggesting" className="mb-1 text-xs text-neutral-500">
                제안 모드에서는 본문 안의 표를 고칠 수 없습니다 — 표의 값은 제안으로 남지 않습니다.
              </p>
            )}
            {(hasTabs || tools !== null) && (
              <div className="mb-1 flex">
                {hasTabs && (
                  <div className="min-w-0 flex-1">
                    <ViewTabs
                      workspaceId={workspaceId}
                      databaseId={id}
                      views={bundle.views}
                      currentId={currentTab ?? ''}
                      canEdit={canEditViews}
                      // 나만 보는 뷰는 볼 수만 있어도 더하고 고친다 — 제안 모드에서는 그것도 닫는다(OV-2)
                      canAddPersonal={bundle.tabs.canAddPersonal}
                      readOnly={suggesting}
                      // 내보내기는 구조를 고칠 수 있는 사람만 — 본문에는 세우지 않는다(데이터베이스 화면에 있다)
                      canExport={canEditViews && bundle.tabs.canExport}
                      canMerge={bundle.tabs.canMerge && !suggesting}
                      sources={bundle.tabs.sources}
                      onPick={pick}
                    />
                  </div>
                )}
                {tools !== null && (
                  // 탭 줄의 밑줄을 끝까지 잇는다 — 탭 줄이 없으면 단추만의 낮은 줄
                  <div className={`flex-none ${hasTabs ? 'border-b border-[rgba(42,28,0,0.07)] pb-1 pl-1 pt-0.5 dark:border-neutral-800' : 'ml-auto'}`}>
                    <button
                      type="button"
                      data-testid="inline-db-tools"
                      aria-expanded={unfolded}
                      onClick={() => setFold({ viewId: bundle.viewId, open: !unfolded, panel: null })}
                      className={`whitespace-nowrap rounded px-1.5 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800 ${hasTabs ? 'py-1' : 'py-0.5'} ${
                        conditions ? 'text-blue-700 dark:text-blue-300' : 'text-neutral-500'
                      }`}
                    >
                      도구{!unfolded && conditions && ' · 조건 걸림'}
                    </button>
                  </div>
                )}
              </div>
            )}
            {/* 표의 `key` 바깥이다 — 저장해 표가 새로 서도 열린 패널 · 초안 · 검색 칸이 남는다. 뷰마다 새로 선다(그 패널 · 검색 칸은 앞 뷰의 것이다) */}
            {tools !== null && unfolded && (
              <div className="mb-2" inert={picking !== null}>
                <TableGuard key={tools.viewId}>
                  <InlineToolbar data={tools} search={term} readOnly={suggesting} initialPanel={settled.panel} />
                </TableGuard>
              </div>
            )}
            {bundle.state === 'ok' && <FilterNoticeBanner key={bundle.viewId} workspaceId={workspaceId} viewId={bundle.toolbar.viewId} notices={bundle.notices} />}
            {failed !== null && (
              <p role="alert" data-testid={FAILURES[failed].testId} className="mb-1 text-xs text-red-600 dark:text-red-400">
                {FAILURES[failed].text}
              </p>
            )}
            {/* 바꾸는 동안 전 것을 둔다 — 곧 사라질 칸에 치지 않게 누를 수 없다. 흐려지기는 금방 끝나는 바꾸기에서 번쩍이지 않게 잠깐 기다렸다가 */}
            <div
              data-testid="inline-db-view"
              aria-busy={picking === null && !stepping ? undefined : true}
              inert={picking !== null}
              className={picking === null ? undefined : 'opacity-50 transition-opacity delay-200'}
            >
              {bundle.state === 'ok' && code !== null ? (
                <TableGuard key={`${bundle.contentKey} ${round}`} onError={() => put({ bundle, code: null, round, ask })}>
                  <SearchTermProvider term={searched}>
                    <OpenToolsContext value={unfolded ? null : (panel) => setFold({ viewId: bundle.viewId, open: true, panel })}>
                      {bundle.shape === 'table' && code.Table && <code.Table {...given(bundle.table)} liveTick={live ? undefined : tick} />}
                      {bundle.shape === 'grouped' && code.Grouped && <code.Grouped {...bundle.grouped} table={given(bundle.grouped.table)} />}
                      {bundle.shape === 'board' && bundle.board === null && <BoardNeedsGroup canEdit={canEditTools} />}
                      {bundle.shape === 'board' && bundle.board !== null && code.Board && <code.Board {...given(bundle.board)} />}
                      {bundle.shape === 'gallery' && code.Gallery && <code.Gallery {...given(bundle.gallery)} />}
                      {bundle.shape === 'grouped_gallery' && code.Grouped && (
                        <code.Grouped {...bundle.groupedGallery} gallery={given(bundle.groupedGallery.gallery)} />
                      )}
                      {bundle.shape === 'calendar' && bundle.calendar === null && <CalendarNeedsDate canEdit={canEditTools} />}
                      {bundle.shape === 'calendar' && bundle.calendar !== null && code.Calendar && <code.Calendar {...given(bundle.calendar)} />}
                      {bundle.shape === 'timeline' && bundle.timeline === null && <TimelineNeedsDate />}
                      {bundle.shape === 'timeline' && bundle.timeline !== null && code.Timeline && (
                        <code.Timeline
                          {...bundle.timeline}
                          {...(suggesting ? { canEditContent: false, canEditStructure: false, canEditDependencies: false } : {})}
                          {...shared}
                          maxHeight={INLINE_TIMELINE_PX}
                        />
                      )}
                      {bundle.shape === 'chart' && bundle.chart === null && <ChartNeedsGroup canEdit={canEditTools} />}
                      {bundle.shape === 'chart' && bundle.chart !== null && code.Chart && (
                        <div data-testid="inline-db-chart" className="overflow-y-auto" style={{ maxHeight: INLINE_CHART_PX }}>
                          <code.Chart {...bundle.chart} renderedAt={bundle.renderedAt} />
                        </div>
                      )}
                      {bundle.shape === 'map' && bundle.map === null && <MapNeedsPlace />}
                      {bundle.shape === 'map' && bundle.map !== null && code.Map && (
                        <>
                          {bundle.map.truncated && <MapTruncated shown={bundle.map.pins.length} />}
                          <OnceSeen height={bundle.map.height}>
                            <code.Map key={bundle.map.mapBy} {...bundle.map} peekBase={shared.peekBase} renderedAt={bundle.renderedAt} embedded />
                          </OnceSeen>
                        </>
                      )}
                    </OpenToolsContext>
                  </SearchTermProvider>
                </TableGuard>
              ) : bundle.state === 'no_access' ? (
                <p role="status" data-testid="inline-db-no-access" className="py-1 text-sm text-neutral-500">
                  접근 권한 없음 — 이 뷰는 다른 데이터베이스의 데이터 소스를 봅니다. 그 데이터베이스를 볼 수 있는 사람만 내용을 봅니다.
                </p>
              ) : (
                <ViewPreview
                  key={bundle.viewId}
                  host={host}
                  id={id}
                  viewId={bundle.viewId ?? ''}
                  stamp={bundle.renderedAt}
                  rowless={rowlessView(bundle)}
                  href={databaseHref(workspaceId, id, { v: bundle.viewId })}
                />
              )}
            </div>
          </div>
        </WithoutTableChanges>
      </RenderedChangeCursor>
    </ScreenRouterContext>
  )
}

/**
 * 화면에 들 때 세운다(한 번 서면 그대로) — 지도는 서는 순간 바깥의 타일을 부른다. 묶음은 이 블록의 머리만 보여도 읽으므로, 긴 탭 줄 · 도구줄 아래의 지도는
 * 아직 화면 밖일 수 있다. 서기 전에도 같은 높이를 차지해 아래의 글이 밀리지 않는다.
 */
function OnceSeen({ height, children }: { readonly height: number; readonly children: ReactNode }) {
  const [seen, setSeen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (seen || box.current === null) return
    const observer = new IntersectionObserver((records) => {
      if (records.some((record) => record.isIntersecting)) setSeen(true)
    })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [seen])
  return seen ? children : <div ref={box} aria-hidden style={{ height }} />
}

/**
 * 표 대신 서는 것 — 본문 안에서 그리지 않는 뷰(폼 · 대시보드)면 안내 한 줄, 그리다 던진 뷰면 그 뷰의 읽기 전용 미리보기(그리는 손은 노드 뷰의 것 하나다 —
 * `host.preview`). 어느 쪽이든 그 뷰를 여는 링크를 둔다. `stamp` 가 바뀌면(묶음을 다시 읽었다) 다시 그린다.
 */
function ViewPreview({
  host,
  id,
  viewId,
  stamp,
  rowless,
  href,
}: {
  readonly host: InlineDatabaseProps['host']
  readonly id: string
  readonly viewId: string
  readonly stamp: number
  readonly rowless: string | undefined
  readonly href: string
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (box.current === null) return
    let live = true
    host.preview(id, box.current, viewId, () => live)
    return () => {
      live = false
    }
  }, [host, id, viewId, stamp])
  return (
    <div data-testid="inline-db-preview" className="text-sm">
      {rowless === undefined ? (
        <div ref={box} className="blk-inline-db-preview" />
      ) : (
        <p className="py-1 text-neutral-500">{rowless}: 본문 안에서는 열지 않습니다.</p>
      )}
      <Link href={href} prefetch={false} data-testid="inline-db-open-view" className="blk-database-more">
        데이터베이스에서 열기
      </Link>
    </div>
  )
}

/** 구조 잠금(LO-1) — 미리보기의 줄과 같다(`node-views.ts` `renderInlinePreview`): 잠겼으면 누구에게나 표시 · 풀 수 있는 사람에게는 단추. */
function LockBar({ workspaceId, databaseId, lock, onDone }: { readonly workspaceId: string; readonly databaseId: string; readonly lock: Standing['lock']; readonly onDone: () => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  if (!lock.locked && !lock.canToggle) return null
  const toggle = async () => {
    setState('busy')
    const ok = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/lock`, { method: lock.locked ? 'DELETE' : 'PUT' }).then(
      (res) => res.ok,
      () => false,
    )
    setState(ok ? 'idle' : 'failed')
    if (ok) onDone()
  }
  return (
    <div className="blk-database-lock" data-testid="inline-db-lock-bar">
      {lock.locked && (
        <span className="blk-database-locked" data-testid="inline-db-locked" title="잠긴 데이터베이스 — 속성 · 뷰 · 템플릿 · 이름을 고칠 수 없습니다(행과 값은 고칩니다)">
          {lock.note === null ? '🔒 잠김' : `🔒 잠김 · ${lock.note}`}
        </span>
      )}
      {lock.canToggle && (
        <button type="button" className="blk-database-lock-toggle" data-testid="inline-db-lock-toggle" disabled={state === 'busy'} onClick={() => void toggle()}>
          {state === 'failed' ? '바꾸지 못했습니다' : lock.locked ? '잠금 풀기' : '잠그기'}
        </button>
      )}
    </div>
  )
}
