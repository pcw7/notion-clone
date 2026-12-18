'use client'

/**
 * 열린 화면의 탭 제목 · 탭 아이콘 — 트리 신호를 따라간다 (ST-7 · F-07-16 · IC-1 · 10d-7b)
 *
 * 처음 값은 서버가 준 `trail` 에서 읽는다 — 서버가 전에 `DocumentTitle` · `DocumentIcon` 에 준 값과 같다(줄의 마지막 칸 · 템플릿은 표 칸). 다른
 * 사람이 이름 · 아이콘을 바꾸면 머리 경로(`useLiveTrail`)가 받은 새 줄(`nc:page-trail`)을 같이 받아 바꾼다 — 새 요청이 없다.
 * 피크는 탭을 건드리지 않으므로 이 부품을 쓰지 않는다(데이터베이스 화면의 것).
 */

import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { liveScreenOf, type LiveScreenKind } from '@/lib/nav/live-screen-name'
import { contentTitle, templateTitle } from '@/lib/nav/screen-title'
import { DocumentIcon } from './document-icon'
import { DocumentTitle } from './document-title'
import { useTrailSignal } from './use-live-trail'

export function LiveScreenHead({ kind, eventId, trail }: { kind: LiveScreenKind; eventId: string; trail: BreadcrumbTrail }) {
  const shown = useTrailSignal(eventId, trail)
  const screen = liveScreenOf(kind, shown) ?? liveScreenOf(kind, trail)
  const name = screen?.name ?? ''
  return (
    <>
      <DocumentTitle title={kind === 'template' ? templateTitle(name) : contentTitle(name)} />
      <DocumentIcon icon={screen?.icon ?? null} />
    </>
  )
}
