'use client'

/**
 * 데이터베이스 화면의 경로 줄 — 워크스페이스 · (그 데이터베이스가 놓인 페이지들 — I-4c) · 이 데이터베이스
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 I-1] ⑥(I-4c) · 줄은 `databaseTrail`(block/breadcrumb.ts)이 만든다. 모양은 전의 줄 그대로다
 * (링크는 밑줄 · 지금 것은 옅은 글자) — 최상위 데이터베이스는 전과 같은 두 칸이다.
 *
 * 위 칸 단축키(NV-1 · F-07-12 · 정본 §3.9 [보강 NV-0] ④)도 이 줄에서 고른다 — `Ctrl/Cmd + Shift + U` 가 바로 위 칸(놓인 페이지 또는 홈)으로.
 *
 * 처음 값은 서버가 준 `trail` — 첫 화면 · 하이드레이트가 전과 같다. 트리가 바뀌면(윗 페이지 · 이 데이터베이스의 이름 · 아이콘 · 자리) 새로 고침
 * 없이 따라간다 — `useLiveTrail` (ST-6 · F-07-16).
 */

import { Fragment } from 'react'

import Link from '@/app/link'
import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { upHrefOf } from '@/lib/nav/nav-keys'
import { PageIconView } from '../../page-icon-view'
import { NavUpShortcut } from '../../nav-shortcut'
import { StandaloneNav } from '../../standalone-nav'
import { useLiveTrail } from '../../use-live-trail'

export function DatabaseTrailNav({ workspaceId, databaseId, trail }: { workspaceId: string; databaseId: string; trail: BreadcrumbTrail }) {
  const shown = useLiveTrail({ kind: 'database', workspaceId, databaseId }, databaseId, trail)
  return (
    <>
      <NavUpShortcut href={upHrefOf(shown)} />
      {/* 독립 창(PWA)의 뒤로 · 앞으로(NV-3) — 그 창에서만 보인다 · 경로 앞 */}
      <div className="flex min-w-0 items-center gap-2">
        <StandaloneNav />
        <nav aria-label="상위 경로" className="flex flex-wrap items-center gap-1 text-sm text-neutral-500">
          {shown.map((item, i) => (
            <Fragment key={`${item.kind}:${item.id}`}>
              {i > 0 && <span aria-hidden>/</span>}
              {item.href === null ? (
                <span title={item.label} className="max-w-60 truncate text-neutral-400">
                  <PageIconView icon={item.icon} className="mr-1" />
                  {item.label}
                </span>
              ) : (
                <Link href={item.href} title={item.label} className="max-w-60 truncate hover:underline underline-offset-4">
                  {item.icon !== null && <PageIconView icon={item.icon} className="mr-1" />}
                  {item.label}
                </Link>
              )}
            </Fragment>
          ))}
        </nav>
      </div>
    </>
  )
}
