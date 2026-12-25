'use client'

/**
 * 큰 워크스페이스의 사이드바 가지 — 펼칠 때 받는다 (SL-3 · F-02-03 · F-07-16)
 *
 * 정본: 00-canonical-data-model.md [보강 SL-3]
 *
 * 아무것도 그리지 않는다. 서버가 뿌리만 실은 데이터(`lazy`)일 때만 사이드바가 **지연 로드**한다(처음 받는 JS 를 늘리지 않는다).
 *
 *   · 뿌리만의 데이터(서버 렌더의 props · 트리 묻기가 알리는 `nc:sidebar-live`)에 쥐고 있는 가지를 접붙여 `nc:sidebar-live` 로 알린다.
 *     트리 묻기의 것은 **캡처 단계에서 먼저 받아** 가로채므로 사이드바가 가지를 잃었다 되찾지 않는다. 그 뒤 펼쳐진 가지를 다시 받는다
 *   · 보이는데 아직 받지 않은 부모를 모아 `tree/branches` 로 받는다(처음에는 저장된 펼침 전부를 한 번에)
 *   · 지금 주소의 페이지가 트리에 없으면 머리 경로(`trail`)로 조상을 물어 펼친다
 *
 * 요청은 한 번에 하나다. 알리는 값에는 `grafted` 를 단다 — 사이드바는 새 props(뿌리뿐)가 와도 이것을 계속 그린다(깊은 줄이 다시 만들어지면
 * 포커스를 잃는다).
 */

import { useEffect, useLayoutEffect, useRef } from 'react'

import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { MAX_OPEN_IDS, graftSidebar, sidebarHasNode, wantedBranches, type SidebarBranches } from '@/lib/nav/sidebar-branches'
import type { SidebarNode } from './sidebar'
import { getSidebarStore } from './sidebar-state'
import { SIDEBAR_LIVE_EVENT, type SidebarLive } from './tree-live-events'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type Controller = {
  /** 서버 렌더의 새 props. */
  rendered(data: SidebarLive): void
  /** 지금 주소의 페이지 · 데이터베이스. */
  page(id: string | null, database: boolean): void
  stop(): void
}

function startBranches(workspaceId: string, initial: SidebarLive): Controller {
  const store = getSidebarStore(workspaceId)
  const branches = new Map<string, SidebarNode[]>()
  const queue = new Set<string>()
  const inflight = new Set<string>()
  const failed = new Set<string>()
  const gone = new Set<string>()
  const asked = new Set<string>()
  const abort = new AbortController()
  let base = initial
  let view = initial
  let branchAt = 0
  let current: { id: string; database: boolean } | null = null
  let busy = false
  let started = false
  let emitting = false

  const emit = (): void => {
    view = { ...graftSidebar(base, branches, failed, gone), at: Math.max(base.at, branchAt), grafted: true }
    emitting = true
    window.dispatchEvent(new CustomEvent(SIDEBAR_LIVE_EVENT, { detail: view }))
    emitting = false
  }

  const want = (): void => {
    for (const id of wantedBranches(view, store.getSnapshot().expanded)) if (!inflight.has(id)) queue.add(id)
  }

  const fetchBranches = async (ids: string[]): Promise<void> => {
    for (const id of ids) {
      queue.delete(id)
      inflight.add(id)
    }
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/tree/branches?open=${ids.join(',')}`, { cache: 'no-store', signal: abort.signal })
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as { at: number; branches: SidebarBranches }
      for (const id of ids) {
        const kids = data.branches[id]
        failed.delete(id)
        if (kids === undefined) {
          branches.delete(id)
          gone.add(id)
        } else {
          gone.delete(id)
          branches.set(id, kids)
        }
      }
      branchAt = data.at
    } catch {
      // 이미 쥔 가지는 낡은 채 둔다 — 처음 받는 것만 실패로 적는다
      for (const id of ids) if (!branches.has(id)) failed.add(id)
    } finally {
      inflight.clear()
    }
    if (!abort.signal.aborted) emit()
  }

  const fetchTrail = async (target: { id: string; database: boolean }): Promise<void> => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/${target.database ? 'databases' : 'pages'}/${target.id}/trail`, {
        cache: 'no-store',
        signal: abort.signal,
      })
      if (!res.ok) return
      const { trail } = (await res.json()) as { trail: BreadcrumbTrail }
      // 행 페이지(데이터베이스가 부모 자리)는 사이드바에 서지 않는다
      if (trail.some((item) => item.kind === 'database' && item.id !== target.id)) return
      const ancestors = trail.filter((item) => item.kind === 'page' && item.id !== target.id).map((item) => item.id)
      if (ancestors.length === 0 || abort.signal.aborted) return
      // 층마다 왕복하지 않는다 — 조상을 한 번에 묻는다
      for (const id of ancestors) queue.add(id)
      store.expandAll(ancestors)
    } catch {
      // 조용히 넘긴다 — 강조만 없다
    }
  }

  const pump = async (): Promise<void> => {
    if (busy || !started || abort.signal.aborted) return
    const ids = [...queue].slice(0, MAX_OPEN_IDS)
    let job: Promise<void>
    if (ids.length > 0) job = fetchBranches(ids)
    else if (current !== null && !asked.has(current.id) && !sidebarHasNode(view, current.id)) {
      asked.add(current.id)
      job = fetchTrail(current)
    } else return
    busy = true
    await job
    busy = false
    if (abort.signal.aborted) return
    want()
    void pump()
  }

  /** 뿌리만의 새 데이터 — 접붙여 먼저 알리고, 펼쳐진 가지를 다시 받는다(접힌 것은 버려 다음에 펼칠 때 새로 받는다). */
  const root = (next: SidebarLive): void => {
    if (next.at >= base.at) base = next
    const { expanded } = store.getSnapshot()
    for (const id of [...branches.keys()]) {
      if (expanded.has(id)) queue.add(id)
      else branches.delete(id)
    }
    for (const id of inflight) if (expanded.has(id)) queue.add(id)
    failed.clear()
    gone.clear()
    emit()
  }

  const onLive = (event: Event): void => {
    if (emitting) return
    event.stopImmediatePropagation()
    root((event as CustomEvent<SidebarLive>).detail)
    want()
    void pump()
  }
  window.addEventListener(SIDEBAR_LIVE_EVENT, onLive, { capture: true })

  const unsubscribe = store.subscribe(() => {
    const { expanded } = store.getSnapshot()
    let cleared = false
    for (const id of [...failed]) {
      if (expanded.has(id)) continue
      failed.delete(id)
      cleared = true
    }
    if (cleared) emit()
    want()
    void pump()
  })

  return {
    rendered(data) {
      root(data)
      if (!started) {
        started = true
        // 처음에는 저장된 펼침 전부를 한 번에 — 여러 층이어도 왕복은 한 번이다
        for (const id of [...store.getSnapshot().expanded].filter((v) => UUID_RE.test(v)).slice(0, MAX_OPEN_IDS)) queue.add(id)
      }
      want()
      void pump()
    },
    page(id, database) {
      current = id !== null && UUID_RE.test(id) ? { id, database } : null
      void pump()
    },
    stop() {
      abort.abort()
      unsubscribe()
      window.removeEventListener(SIDEBAR_LIVE_EVENT, onLive, { capture: true })
    },
  }
}

export function TreeBranches({
  workspaceId,
  rendered,
  live,
  currentPageId,
  currentIsDatabase,
}: {
  readonly workspaceId: string
  /** 서버 렌더가 준 값. */
  readonly rendered: SidebarLive
  /** 마운트 때 사이드바가 이미 받은 실시간 값(이 부품을 받는 동안 왔을 수 있다). */
  readonly live: SidebarLive | null
  readonly currentPageId: string | null
  readonly currentIsDatabase: boolean
}) {
  const controller = useRef<Controller | null>(null)
  const latest = useRef({ rendered, live })
  useLayoutEffect(() => {
    latest.current = { rendered, live }
  })
  useLayoutEffect(() => {
    const { rendered: props, live: seen } = latest.current
    const started = startBranches(workspaceId, seen !== null && seen.at > props.at ? seen : props)
    controller.current = started
    return () => {
      controller.current = null
      started.stop()
    }
  }, [workspaceId])
  // 새 props(`router.refresh()` · 첫 마운트) — 그리기 전에 접붙인다
  useLayoutEffect(() => {
    controller.current?.rendered(latest.current.rendered)
  }, [workspaceId, rendered.at])
  useEffect(() => {
    controller.current?.page(currentPageId, currentIsDatabase)
  }, [workspaceId, currentPageId, currentIsDatabase])
  return null
}
