'use client'

/**
 * 페이지 머리의 경로(`<nav aria-label="상위 경로">`) — 트리가 바뀌면 새로 고침 없이 따라간다 (ST-5 · F-07-16 · F-01-16)
 *
 * 정본: 00-canonical-data-model.md [보강 ST-4] 끝 "ST-5"
 *
 * 처음 값은 서버가 준 `trail` — 첫 화면 · 하이드레이트가 전의 서버 마크업과 같다. 트리 신호를 받아 새 경로를 따라가는 일은 `useLiveTrail`
 * (데이터베이스 · 템플릿 화면의 머리 경로와 같은 훅 · ST-6)이 한다.
 */

import Link from '@/app/link'
import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { upHrefOf } from '@/lib/nav/nav-keys'
import { PageIconView } from '../page-icon-view'
import { NavUpShortcut } from '../nav-shortcut'
import { useLiveTrail } from '../use-live-trail'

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
  const shown = useLiveTrail({ kind: 'page', workspaceId, pageId }, pageId, trail)

  return (
    <>
      {upShortcut && <NavUpShortcut href={upHrefOf(shown)} />}
      <nav
        aria-label="상위 경로"
        className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm text-[rgb(44,44,43)] dark:text-neutral-200"
      >
        {shown.map((item, i) => (
          <span key={`${item.kind}:${item.id}`} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span aria-hidden className="text-neutral-300 dark:text-neutral-600">/</span>}
            {item.href === null ? (
              <span title={item.label} className="max-w-60 truncate rounded-md px-1.5 py-0.5 text-neutral-400">
                <PageIconView icon={item.icon} className="mr-1" />
                {item.label}
              </span>
            ) : (
              <Link
                href={item.href}
                title={item.label}
                data-testid={item.kind === 'teamspace' ? 'breadcrumb-teamspace' : undefined}
                className="max-w-60 truncate rounded-md px-1.5 py-0.5 hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5"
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
