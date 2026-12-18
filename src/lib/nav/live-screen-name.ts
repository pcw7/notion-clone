/**
 * 경로에서 "지금 화면의 이름 · 아이콘"을 고른다 (ST-7 · F-07-16 · 순수)
 *
 * 정본: 00-canonical-data-model.md [보강 ST-4] 끝 "ST-7"
 *
 * 열린 화면의 탭 제목 · 탭 아이콘 · 데이터베이스 제목은 서버가 그린 값이다. 다른 사람이 이름 · 아이콘을 바꿔도 새로 열 때까지 낡지 않게, 머리 경로가
 * 이미 받는 새 줄(`nc:page-trail`)에서 같은 값을 읽는다 — 새 요청이 없다.
 *   · 페이지 · 데이터베이스 화면 → 줄의 마지막 칸(`current`)
 *   · 템플릿 편집 화면 → 줄의 `database` 칸(`current` 는 "템플릿" 이라는 고정 글자다)
 *
 * 줄은 비어 있는 이름을 "제목 없음"(`UNTITLED_PAGE`)으로 싣는다 — 이름을 돌려줄 때는 서버가 읽은 원래 값('')으로 되돌려, 서버 렌더의
 * `contentTitle(plainTitle)` · `templateTitle(name)` · 제목 칸의 자리 표시와 같은 결과가 되게 한다.
 */

import { UNTITLED_PAGE, type BreadcrumbTrail } from '../block/breadcrumb.ts'
import type { PageIcon } from '../block/page-icon.ts'

export type LiveScreenKind = 'page' | 'database' | 'template'

export type LiveScreen = {
  /** 서버가 읽은 이름 — 비어 있으면 ''. */
  readonly name: string
  readonly icon: PageIcon | null
}

export function liveScreenOf(kind: LiveScreenKind, trail: BreadcrumbTrail): LiveScreen | null {
  const wanted = kind === 'template' ? 'database' : 'current'
  const item = trail.find((i) => i.kind === wanted)
  if (item === undefined) return null
  return { name: item.label === UNTITLED_PAGE ? '' : item.label, icon: item.icon }
}
