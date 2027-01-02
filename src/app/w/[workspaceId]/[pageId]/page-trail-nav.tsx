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
import { useSyncExternalStore } from 'react'
import { upHrefOf } from '@/lib/nav/nav-keys'
import { PageIconView } from '../page-icon-view'
import { NavUpShortcut } from '../nav-shortcut'
import { useLiveTrail } from '../use-live-trail'

/** Tailwind 의 `max-md` 와 같은 폭. */
const NARROW = '(width < 48rem)'
const watchNarrow = (onChange: () => void): (() => void) => {
  const query = window.matchMedia(NARROW)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** 접은 가운데 — 바로 위 칸으로 가는 "…"(갈 수 없는 칸이면 글자만). */
function CollapsedCrumbs({ item }: { item: BreadcrumbTrail[number] }) {
  if (item.href === null) return <span className="px-1 text-neutral-400">…</span>
  return (
    <Link href={item.href} title={item.label} aria-label={item.label} className="rounded-md px-1 py-0.5 hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5">
      …
    </Link>
  )
}

/** 좁은 화면의 접기 — 가운데는 늘 · 첫 칸은 자리가 아주 좁을 때(셋 이상일 때만 — 둘이면 첫 칸이 위로 가는 하나뿐이다). */
const crumbFold = (i: number, length: number): string => {
  if (i > 0 && i < length - 1) return 'max-md:hidden'
  return i === 0 && length > 2 ? 'max-md:@max-[9rem]:hidden' : ''
}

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
  // "…" 는 좁은 화면에서만 문서에 선다 — 넓은 화면의 경로는 전과 같은 칸들이다(서버는 넓은 화면으로 그린다)
  const narrow = useSyncExternalStore(watchNarrow, () => window.matchMedia(NARROW).matches, () => false)

  return (
    <>
      {upShortcut && <NavUpShortcut href={upHrefOf(shown)} />}
      <nav
        aria-label="상위 경로"
        className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm text-[rgb(44,44,43)] max-md:flex-nowrap dark:text-neutral-200"
      >
        {shown.map((item, i) => (
          // 좁은 화면(FX-41)은 한 줄 — 가운데는 접고 "…" 하나(바로 위 칸으로 간다)로 선다
          <span key={`${item.kind}:${item.id}`} className={`flex min-w-0 items-center gap-1 ${crumbFold(i, shown.length)}`}>
            {i > 0 && <span aria-hidden className={`text-neutral-300 dark:text-neutral-600 ${i === shown.length - 1 && shown.length > 2 ? 'max-md:@max-[9rem]:hidden' : ''}`}>/</span>}
            {narrow && i === shown.length - 1 && shown.length > 2 && (
              <span className="flex flex-none items-center gap-1">
                <CollapsedCrumbs item={shown[shown.length - 2]!} />
                <span aria-hidden className="text-neutral-300 dark:text-neutral-600">/</span>
              </span>
            )}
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
