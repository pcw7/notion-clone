'use client'

/**
 * 템플릿 편집 화면 머리의 경로(`<nav aria-label="상위 경로">`) — 워크스페이스 · 그 표 · 템플릿 (ST-6 · F-07-16)
 *
 * 줄은 서버가 `templateTrail` 로 만든다(첫 화면 · 하이드레이트가 전과 같다). 표의 이름 · 아이콘이 바뀌면 새로 고침 없이 따라간다 — `useLiveTrail`
 * 이 받은 새 경로를 `nc:page-trail`(pageId = 템플릿 id)로 알려 본문 `BodyEditor` 의 breadcrumb 블록도 같이 따라간다.
 * 위 칸 단축키(NV-1 · F-07-12)는 이 줄에서 고른다 — `Ctrl/Cmd + Shift + U` 가 그 데이터베이스로.
 */

import Link from '@/app/link'
import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { upHrefOf } from '@/lib/nav/nav-keys'
import { NavUpShortcut } from '../../../../nav-shortcut'
import { PageIconView } from '../../../../page-icon-view'
import { useLiveTrail } from '../../../../use-live-trail'

export function TemplateTrailNav({
  workspaceId,
  databaseId,
  templateId,
  trail,
}: {
  workspaceId: string
  databaseId: string
  templateId: string
  trail: BreadcrumbTrail
}) {
  const shown = useLiveTrail({ kind: 'template', workspaceId, databaseId, templateId }, templateId, trail)
  return (
    <>
      <NavUpShortcut href={upHrefOf(shown)} />
      <nav aria-label="상위 경로" className="flex flex-wrap items-center gap-1 text-sm text-neutral-500">
        {shown.map((item, i) => (
          <span key={`${item.kind}:${item.id}`} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden>/</span>}
            {item.href === null ? (
              <span title={item.label} className="max-w-60 truncate text-neutral-400">{item.label}</span>
            ) : (
              <Link href={item.href} title={item.label} className="max-w-60 truncate hover:underline underline-offset-4">
                {/* 표의 아이콘(8c-3b) — 경로는 글자의 줄이라 있을 때만 그린다(머리의 경로와 같다). */}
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
