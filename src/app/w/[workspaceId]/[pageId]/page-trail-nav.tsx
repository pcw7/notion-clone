'use client'

/**
 * 페이지 머리의 경로(`<nav aria-label="상위 경로">`) — 트리가 바뀌면 새로 고침 없이 따라간다 (ST-5 · F-07-16 · F-01-16)
 *
 * 정본: 00-canonical-data-model.md [보강 ST-4] 끝 "ST-5"
 *
 * 처음 값은 서버가 준 `trail` — 첫 화면 · 하이드레이트가 전의 서버 마크업과 같다. 트리 신호(`nc:tree-changed`)가 오면 **지연 로드한**
 * `page-trail-refresh` 가 `/trail` 을 받아 다르면 `nc:page-trail` 로 알린다 — 이 부품이 그것으로 그리고, 편집기의 breadcrumb 블록도 같은
 * 이벤트를 받는다. 서버가 새로 그려 새 `trail` props 가 오면(이동 · 다른 다시 읽기) 그쪽이 이긴다.
 */

import { useEffect, useRef, useState } from 'react'

import Link from '@/app/link'
import { sameTrail, type BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { upHrefOf } from '@/lib/nav/nav-keys'
import { PageIconView } from '../page-icon-view'
import { NavUpShortcut } from '../nav-shortcut'
import { PAGE_TRAIL_EVENT, TREE_CHANGED_EVENT } from '../tree-live-events'

export function PageTrailNav({
  workspaceId,
  pageId,
  trail,
  upShortcut,
}: {
  workspaceId: string
  pageId: string
  trail: BreadcrumbTrail
  /** 위 칸 단축키(NV-1)를 이 경로에서 고른다 — 페이지 화면만(피크는 데이터베이스 화면의 것). */
  upShortcut: boolean
}) {
  // 실시간으로 받은 경로는 **어느 props 위에서 받았는지**와 함께 둔다 — 새 props(서버가 다시 그렸다)가 오면 그쪽이 더 새롭다.
  const [live, setLive] = useState<{ readonly base: BreadcrumbTrail; readonly trail: BreadcrumbTrail } | null>(null)
  const shown = live !== null && live.base === trail ? live.trail : trail
  const shownRef = useRef(shown)
  useEffect(() => {
    shownRef.current = shown
  }, [shown])

  useEffect(() => {
    let stopped = false
    let refresher: { readonly run: () => Promise<void> } | null = null
    const onTree = () => {
      void import('@/lib/nav/page-trail-refresh').then(({ createTrailRefresher }) => {
        if (stopped) return
        refresher ??= createTrailRefresher({
          workspaceId,
          pageId,
          current: () => shownRef.current,
          publish: (next) => window.dispatchEvent(new CustomEvent(PAGE_TRAIL_EVENT, { detail: { pageId, trail: next } })),
        })
        void refresher.run()
      })
    }
    const onTrail = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; trail?: BreadcrumbTrail }>).detail
      if (!detail || detail.pageId !== pageId || !detail.trail) return
      const next = detail.trail
      setLive((prev) => (prev !== null && prev.base === trail && sameTrail(prev.trail, next) ? prev : { base: trail, trail: next }))
    }
    window.addEventListener(TREE_CHANGED_EVENT, onTree)
    window.addEventListener(PAGE_TRAIL_EVENT, onTrail)
    return () => {
      stopped = true
      window.removeEventListener(TREE_CHANGED_EVENT, onTree)
      window.removeEventListener(PAGE_TRAIL_EVENT, onTrail)
    }
  }, [workspaceId, pageId, trail])

  return (
    <>
      {upShortcut && <NavUpShortcut href={upHrefOf(shown)} />}
      <nav
        aria-label="상위 경로"
        className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm text-[rgb(44,44,43)] dark:text-neutral-200"
      >
        {shown.map((item, i) => (
          <span key={`${item.kind}:${item.id}`} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden className="text-neutral-300 dark:text-neutral-600">/</span>}
            {item.href === null ? (
              <span className="rounded-md px-1.5 py-0.5 text-neutral-400">
                <PageIconView icon={item.icon} className="mr-1" />
                {item.label}
              </span>
            ) : (
              <Link
                href={item.href}
                data-testid={item.kind === 'teamspace' ? 'breadcrumb-teamspace' : undefined}
                className="rounded-md px-1.5 py-0.5 hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5"
              >
                <PageIconView icon={item.icon} className="mr-1" />
                {item.label}
              </Link>
            )}
          </span>
        ))}
      </nav>
    </>
  )
}
