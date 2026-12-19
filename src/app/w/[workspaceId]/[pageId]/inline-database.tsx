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
 * 동안 전 표를 두고, 답이 뒤바뀌어 와도 마지막에 고른 것이 선다. 못 읽으면 전 뷰로 돌아가고 한 줄로 말한다. 아직 본문 안에서 그리지 않는 뷰(캘린더 ·
 * 타임라인 · 차트 · 지도 — IB-5b)는 탭을 둔 채 그 뷰의 읽기 전용 미리보기와 여는 링크, 볼 수 없는 원본이면 안내다.
 *
 * ── 모양마다의 부품(IB-2b · IB-5a) ──
 * 그룹이 걸린 표 · 목록 · 갤러리는 그룹 덩이(`grouped-rows.tsx`), 보드는 `board-view.tsx`(하위 그룹의 가로줄까지), 갤러리는 `database-gallery.tsx` 다.
 * 저마다 그런 뷰를 처음 볼 때 그 코드만 받는다. 덩이 · 가로줄은 구독 하나를 나눠 쓰므로 켜고 끄는 것은 평평한 표와 같다.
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
 * 세우지 않는다 — 달라졌으면 새 카드와 새 커서를 함께 받아들이고, 더 불러 둔 카드가 있으면 덩이처럼 알린다(`lib/database/inline-cards.ts`).
 *
 * ── 행 열기(IB-4) ──
 * 행은 그 뷰의 열기 방식대로 페이지 위의 피크로 열린다(`peekPageId` 의 주소에 `?peek=` — `open-pages.ts`). 피크 안의 본문 · 템플릿 편집에서는 행
 * 화면으로 간다(피크 위에 피크를 쌓지 않는다). 이전 · 다음 행과 닫은 뒤의 포커스는 이 표가 보여 주는 차례를 쓴다(`inline-seats.ts`).
 */

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Link from '@/app/link'

import { createGate, WIDGET_READ_CONCURRENCY } from '@/lib/database/dashboard-grid'
import { INLINE_PREVIEW_FRESH_MS } from '@/lib/database/inline-preview'
import { databaseHref, DEFAULT_OPEN_PAGES_IN, pagePeekBase, pickedViewOf } from '@/lib/database/open-pages'
import { cardsIn, contentText, isCardContent, keepCards } from '@/lib/database/inline-cards'
import type { InlineTableProps } from '@/lib/database/inline-screen'
import { FOLDED, hasConditions, settleFold } from '@/lib/database/inline-tools'
import type { ScreenBundle } from '@/lib/database/screen-bundle'

import { containsAcrossLayers } from '../anchored-layer'
import type { BoardView } from '../db/[databaseId]/board-view'
import type { DatabaseGallery } from '../db/[databaseId]/database-gallery'
import type { DatabaseTable } from '../db/[databaseId]/database-table'
import { FilterNoticeBanner } from '../db/[databaseId]/filter-notice-banner'
import { BoardNeedsGroup } from '../db/[databaseId]/group-tools'
import type { GroupedRows } from '../db/[databaseId]/grouped-rows'
import { OpenGroupToolsContext, ScreenRouterContext, type ScreenHost } from '../db/[databaseId]/screen-router'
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
  readonly Table?: typeof DatabaseTable
  readonly Grouped?: typeof GroupedRows
  readonly Board?: typeof BoardView
  readonly Gallery?: typeof DatabaseGallery
}
/** 이 자리가 청하는 것 — 고른 뷰(null 이면 첫 뷰)와 검색어. 주소가 하던 일이다(페이지의 주소는 건드리지 않는다). */
type Ask = { readonly viewId: string | null; readonly search: string | null }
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

/** 모양과 무관한 재료(권한 · 데이터 소스) — 그룹이면 덩이들이 함께 쓰는 것. null 이면 행을 세우지 않는 안내다(그룹 속성이 지워진 보드). */
const materialOf = (bundle: Drawable) => {
  switch (bundle.shape) {
    case 'table':
      return bundle.table
    case 'grouped':
      return bundle.grouped.table
    case 'board':
      return bundle.board
    case 'gallery':
      return bundle.gallery
    case 'grouped_gallery':
      return bundle.groupedGallery.gallery
  }
}

/** 제안 모드의 권한 — 고치는 것은 모두 닫는다(표에 쓰는 것은 제안이 될 수 없다). */
const CLOSED = { canEditContent: false, canCreateRows: false, canEditStructure: false } as const

const loadTable = () => import('../db/[databaseId]/database-table')

/** 그 묶음을 그리는 코드만 — 표만 있는 본문은 보드 · 갤러리의 코드를 받지 않는다(이미 받은 것은 다시 받지 않는다). 받지 못하면 null. */
async function loadCode(bundle: Standing): Promise<Code | null> {
  if (bundle.state !== 'ok') return {}
  try {
    switch (bundle.shape) {
      case 'table':
        return { Table: (await loadTable()).DatabaseTable }
      case 'grouped':
      case 'grouped_gallery':
        return { Grouped: (await import('../db/[databaseId]/grouped-rows')).GroupedRows }
      case 'board':
        return bundle.board === null ? {} : { Board: (await import('../db/[databaseId]/board-view')).BoardView }
      case 'gallery':
        return { Gallery: (await import('../db/[databaseId]/database-gallery')).DatabaseGallery }
    }
  } catch {
    return null
  }
}

/** 행이 없는 뷰 — 미리볼 것이 없어 안내 한 줄과 여는 링크만 선다. 그 밖의 뷰면 undefined. */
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
  /** 읽지 못해 앞의 것이 서 있다 — 고른 뷰 · 친 검색어. */
  const [failed, setFailed] = useState<'view' | 'search' | null>(null)
  /** 다음에 물을 것 — 선 뒤로는 서 있는 것이다. 이 자리의 것이라 새로 열면 첫 뷰이고 검색어가 없다. */
  const wanted = useRef<Ask>({ viewId: null, search: null })
  /** 검색 칸이 마지막으로 청한 검색어 — 답이 오기 전에도 칸은 이것을 안다(그사이 지우면 지운 것이 이긴다). */
  const [term, setTerm] = useState<string | null>(null)
  const termRef = useRef<string | null>(null)
  const [fold, setFold] = useState(FOLDED)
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
      if (bundle !== null && bundle !== 'unfit' && bundle.state === 'unsupported' && bundle.viewId !== null && rowlessView(bundle) === undefined) {
        // 못 그리는 뷰 — 그 미리보기까지 받아 두고 바꾼다(전 표가 빈 자리로 바뀌지 않게)
        await host.warm(id, bundle.viewId)
        if (seq !== state.seq) return
      }
      const code = bundle === null || bundle === 'unfit' ? null : await loadCode(bundle)
      if (seq !== state.seq) return
      state.busy = false
      setPicking(null)
      if (automatic && state.at !== started) return
      const shown = readyRef.current
      if (bundle === 'unfit') {
        put(null)
        return
      }
      if (bundle === null || code === null) {
        if (shown === null) put(null)
        else if (ask.viewId !== shown.ask.viewId) {
          // 고른 뷰를 읽지 못했다 — 서 있던 뷰와 그 검색 칸으로 돌아간다
          wanted.current = { viewId: shown.ask.viewId, search: termRef.current }
          setFailed('view')
        } else if (ask.search !== shown.ask.search) setFailed('search')
        return
      }
      // 고른 뷰가 그사이 지워졌으면 서버가 첫 뷰를 준다 — 이제 그것이 고른 뷰다
      const stands = (wanted.current = { viewId: bundle.viewId, search: ask.search })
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
          if (container.querySelectorAll('[data-row-id]').length > bundle.table.rows.length) setTick((n) => n + 1)
          else if (text !== state.text) round += 1
        }
      }
      state.text = automatic ? text : ''
      put({ bundle: next, code, round, ask: stands })
    },
    [container, host, id, put, tell, workspaceId],
  )

  /** 탭에서 뷰를 고른다 — 페이지의 주소 · 본문은 그대로다. null 은 첫 뷰. 검색어는 비운다(데이터베이스 화면의 탭 링크에 `q` 가 없는 것과 같다). */
  const pick = useCallback(
    (viewId: string | null) => {
      setFailed(null)
      if (viewId !== null && viewId === wanted.current.viewId && !reading.current.busy) return
      wanted.current = { viewId, search: null }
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
  // 구독의 후보는 서 있는 표뿐이다 — 못 그리는 뷰 · 볼 수 없는 원본을 보는 동안은 빠진다
  const source = ready !== null && ready.code !== null && ready.bundle.state === 'ok' ? (materialOf(ready.bundle)?.dataSourceId ?? null) : null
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
      refresh: () => void read(false),
      push: (href, options) => {
        const view = pickedViewOf(href, workspaceId, id)
        if (view === undefined) router.push(href, options)
        else pick(view)
      },
    }),
    [id, pick, read, router, setSearch, workspaceId],
  )
  if (ready === null) return null
  const { bundle, code, round, ask } = ready
  // ── 도구줄 ── 그릴 수 있는 뷰에만 선다(못 그리는 뷰는 IB-5b)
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
  const material = bundle.state === 'ok' ? materialOf(bundle) : null
  const closed = suggesting && material !== null && (material.access.canEditContent || material.access.canCreateRows || material.access.canEditStructure)
  /** 이 묶음을 거른 검색어(서버가 다듬은 것) — "더 보기" · 맞추기 · 맞은 글자 · 없음 안내가 같은 것을 쓴다. */
  const searched = tools?.search ?? null
  /** 어느 모양이든 이 자리가 채우는 것 — 제안 모드면 닫힌 권한 · 검색어 · 행을 여는 바탕(뷰의 열기 방식) · 읽은 시각. */
  const given = <T extends Pick<InlineTableProps, 'access' | 'viewAccess'>>(data: T) => ({
    ...data,
    ...(closed ? { access: { ...data.access, ...CLOSED }, viewAccess: CLOSED } : {}),
    search: searched,
    peekBase: peekPageId === null || tools === null ? null : pagePeekBase(workspaceId, peekPageId, tools.openPagesIn ?? DEFAULT_OPEN_PAGES_IN),
    renderedAt: bundle.renderedAt,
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
                      // 고칠 수 없는 사람의 메뉴는 내보내기 하나뿐이다 — 본문에는 세우지 않는다(데이터베이스 화면에 있다)
                      canExport={canEditViews && bundle.tabs.canExport}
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
              <p role="alert" data-testid={failed === 'view' ? 'inline-db-pick-failed' : 'inline-db-search-failed'} className="mb-1 text-xs text-red-600 dark:text-red-400">
                {failed === 'view' ? '고른 뷰를 불러오지 못했습니다 — 앞의 뷰로 돌아왔습니다.' : '검색 결과를 불러오지 못했습니다 — 앞의 결과가 그대로 보입니다.'}
              </p>
            )}
            {/* 바꾸는 동안 전 것을 둔다 — 곧 사라질 칸에 치지 않게 누를 수 없다. 흐려지기는 금방 끝나는 바꾸기에서 번쩍이지 않게 잠깐 기다렸다가 */}
            <div
              data-testid="inline-db-view"
              aria-busy={picking === null ? undefined : true}
              inert={picking !== null}
              className={picking === null ? undefined : 'opacity-50 transition-opacity delay-200'}
            >
              {bundle.state === 'ok' && code !== null ? (
                <TableGuard key={`${bundle.contentKey} ${round}`} onError={() => put({ bundle, code: null, round, ask })}>
                  <SearchTermProvider term={searched}>
                    <OpenGroupToolsContext value={unfolded ? null : () => setFold({ viewId: bundle.viewId, open: true, panel: 'group' })}>
                      {bundle.shape === 'table' && code.Table && <code.Table {...given(bundle.table)} liveTick={live ? undefined : tick} />}
                      {bundle.shape === 'grouped' && code.Grouped && <code.Grouped {...bundle.grouped} table={given(bundle.grouped.table)} />}
                      {bundle.shape === 'board' && bundle.board === null && <BoardNeedsGroup canEdit={bundle.toolbar.canEdit && !suggesting} />}
                      {bundle.shape === 'board' && bundle.board !== null && code.Board && <code.Board {...given(bundle.board)} />}
                      {bundle.shape === 'gallery' && code.Gallery && <code.Gallery {...given(bundle.gallery)} />}
                      {bundle.shape === 'grouped_gallery' && code.Grouped && (
                        <code.Grouped {...bundle.groupedGallery} gallery={given(bundle.groupedGallery.gallery)} />
                      )}
                    </OpenGroupToolsContext>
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
 * 본문 안에서 아직 그리지 않는 뷰(캘린더 · 타임라인 · 차트 · 지도) — 읽기 전용 미리보기를 그 뷰의 것으로(그리는 손은 노드 뷰의 것 하나다 — `host.preview`)
 * 세우고 그 뷰를 여는 링크를 둔다. `stamp` 가 바뀌면(묶음을 다시 읽었다) 다시 그린다.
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
