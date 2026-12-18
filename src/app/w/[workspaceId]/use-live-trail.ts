'use client'

/**
 * 머리 경로의 "서버가 준 값 + 트리 신호로 새로 받은 값" (ST-5 · ST-6 · F-07-16 · F-01-16)
 *
 * 페이지(`page-trail-nav.tsx`) · 데이터베이스(`database-trail.tsx`) · 템플릿 편집(`template-trail-nav.tsx`)의 머리 경로가 같은 길을 쓴다 — 주소만 다르다
 * (`TrailTarget`). 처음 값은 서버가 준 `trail`(첫 화면 · 하이드레이트가 전과 같다). 트리 신호(`nc:tree-changed`)가 오면 **지연 로드한**
 * `page-trail-refresh` 가 묻고, 다르면 `nc:page-trail`(detail `{ pageId: eventId, trail }`)로 알린다 — 이 훅이 그것으로 그리고 편집기의
 * breadcrumb 블록도 같은 이벤트를 받는다(`eventId` 는 그 본문의 pageId: 페이지 · 템플릿은 자기 id, 데이터베이스는 본문이 없어 자기 id).
 * 서버가 새로 그려 새 `trail` props 가 오면(이동 · 다른 다시 읽기) 그쪽이 이긴다.
 */

import { useEffect, useRef, useState } from 'react'

import { sameTrail, type BreadcrumbTrail } from '@/lib/block/breadcrumb'
import type { TrailTarget } from '@/lib/nav/page-trail-refresh'
import { PAGE_TRAIL_EVENT, TREE_CHANGED_EVENT } from './tree-live-events'

/**
 * 같은 화면의 다른 부품(탭 제목 · 탭 아이콘 · 데이터베이스 제목 — ST-7)이 **받기만** 하는 길 — 묻는 일은 `useLiveTrail`(머리 경로)이 한다.
 * 새 요청이 없다. 서버가 새로 그려 새 `trail` props 가 오면 그쪽이 이긴다.
 */
export function useTrailSignal(eventId: string, trail: BreadcrumbTrail): BreadcrumbTrail {
  const [live, setLive] = useState<{ readonly base: BreadcrumbTrail; readonly trail: BreadcrumbTrail } | null>(null)
  useEffect(() => {
    const onTrail = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; trail?: BreadcrumbTrail }>).detail
      if (!detail || detail.pageId !== eventId || !detail.trail) return
      const next = detail.trail
      setLive((prev) => (prev !== null && prev.base === trail && sameTrail(prev.trail, next) ? prev : { base: trail, trail: next }))
    }
    window.addEventListener(PAGE_TRAIL_EVENT, onTrail)
    return () => window.removeEventListener(PAGE_TRAIL_EVENT, onTrail)
  }, [eventId, trail])
  return live !== null && live.base === trail ? live.trail : trail
}

export function useLiveTrail(target: TrailTarget, eventId: string, trail: BreadcrumbTrail): BreadcrumbTrail {
  // 실시간으로 받은 경로는 **어느 props 위에서 받았는지**와 함께 둔다 — 새 props(서버가 다시 그렸다)가 오면 그쪽이 더 새롭다.
  const [live, setLive] = useState<{ readonly base: BreadcrumbTrail; readonly trail: BreadcrumbTrail } | null>(null)
  const shown = live !== null && live.base === trail ? live.trail : trail
  const shownRef = useRef(shown)
  useEffect(() => {
    shownRef.current = shown
  }, [shown])

  // 주소를 이루는 값만 의존으로 둔다(target 은 렌더마다 새 객체다).
  const { kind, workspaceId } = target
  const databaseId = target.kind === 'page' ? '' : target.databaseId
  const pageOrTemplateId = target.kind === 'page' ? target.pageId : target.kind === 'template' ? target.templateId : ''
  useEffect(() => {
    let stopped = false
    let refresher: { readonly run: () => Promise<void> } | null = null
    const onTree = () => {
      void import('@/lib/nav/page-trail-refresh').then(({ createTrailRefresher }) => {
        if (stopped) return
        refresher ??= createTrailRefresher({
          target:
            kind === 'page'
              ? { kind, workspaceId, pageId: pageOrTemplateId }
              : kind === 'database'
                ? { kind, workspaceId, databaseId }
                : { kind, workspaceId, databaseId, templateId: pageOrTemplateId },
          current: () => shownRef.current,
          publish: (next) => window.dispatchEvent(new CustomEvent(PAGE_TRAIL_EVENT, { detail: { pageId: eventId, trail: next } })),
        })
        void refresher.run()
      })
    }
    const onTrail = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; trail?: BreadcrumbTrail }>).detail
      if (!detail || detail.pageId !== eventId || !detail.trail) return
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
  }, [kind, workspaceId, databaseId, pageOrTemplateId, eventId, trail])

  return shown
}
