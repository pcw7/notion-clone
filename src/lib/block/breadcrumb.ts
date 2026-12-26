/**
 * 페이지의 경로(breadcrumb) — 페이지 머리와 본문의 breadcrumb 블록이 같은 줄을 그린다 (잔여 묶음 8b-2 · F-01-16 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] breadcrumb(`type='breadcrumb'`) — 내용을 저장하지 않고 그릴 때 계산한다
 *       01-block-editor.md F-01-16 *"`/breadcrumb` 삽입 → 페이지의 조상 경로가 링크로 표시"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 누가 무엇을 보는가 — 이미 판결했다(다시 판단하지 않는다)
 * ──────────────────────────────────────────────────────────────────────
 *
 *   · 조상은 **볼 수 있는 것만** 싣고 볼 수 없는 조상은 건너뛴다(HANDOFF §3.3-100 · #76 — 사이드바가 같은 페이지를 가장 가까운
 *     볼 수 있는 조상 밑에 두는 것과 같은 규칙). F-01-16 의 *"제목 숨김"* 보다 덜 샌다 — 자리 표시를 두면 위에 무엇이 있다는
 *     것과 그 개수를 알려 준다. 조상을 읽는 것은 `listAncestors`(권한으로 거른 질의)다
 *   · teamspace 는 **멤버에게만** 세운다(§3.3-194 · #120 — 그 링크가 가는 화면은 멤버가 아니면 404 다)
 *
 * 이 모듈은 그 결과를 줄로 옮기기만 한다 — 머리(서버 렌더)와 블록(편집기의 노드 뷰)이 같은 함수를 지나므로 둘이 갈리지 않는다.
 *
 * 줄은 아이콘을 싣는다(8c-1) — 페이지 아이콘(`format.page_icon`)과 teamspace 아이콘(이모지 한 글자 — 같은 모양으로 옮긴다). **있을 때만
 * 그린다** — 사이드바와 달리 기본 표시를 세우지 않는다(경로는 글자의 줄이다).
 */

import { readPageIcon, samePageIcon, type PageIcon } from './page-icon.ts'

/** breadcrumb 블록의 타입 이름(`block.type` · 공개 API 와 같다). */
export const BREADCRUMB_TYPE = 'breadcrumb'

/** 제목이 빈 페이지의 이름 — 머리 · 사이드바와 같은 글자. */
export const UNTITLED_PAGE = '제목 없음'

/** 맨 앞의 이름. */
export const WORKSPACE_LABEL = '워크스페이스'

export type BreadcrumbItem = {
  readonly kind: 'workspace' | 'teamspace' | 'database' | 'page' | 'current'
  readonly id: string
  readonly label: string
  /** 아이콘 — 없으면 null(그리지 않는다). 페이지 · teamspace · 데이터베이스(8c-3b — 템플릿 화면의 경로)가 갖는다. */
  readonly icon: PageIcon | null
  /** 누르면 갈 곳 — 지금 페이지(`current`)는 링크가 아니다. */
  readonly href: string | null
  /** 데이터베이스 화면의 지금 칸만 — 제목 아래의 설명(DD-1). 남이 고치면 이 줄로 따라온다(이름과 같은 길). 없으면 없다. */
  readonly description?: string
}

/** 경로의 줄 — 워크스페이스 · (teamspace) · 볼 수 있는 조상 · 지금 페이지. */
export type BreadcrumbTrail = readonly BreadcrumbItem[]

export type BreadcrumbInput = {
  readonly workspaceId: string
  /** 루트 페이지의 teamspace — 멤버일 때만 준다(§3.3-194). `icon` 은 저장된 이모지 그대로(없으면 null). */
  readonly teamspace: { readonly id: string; readonly name: string; readonly icon?: string | null } | null
  /** 볼 수 있는 조상 — 위에서 아래로(`listAncestors`). */
  readonly ancestors: readonly { readonly id: string; readonly plainTitle: string; readonly icon?: PageIcon | null }[]
  readonly page: { readonly id: string; readonly plainTitle: string; readonly icon?: PageIcon | null }
}

/** teamspace 아이콘(이모지 한 글자 · text)을 페이지 아이콘의 모양으로 — 모양이 아니면 없는 것이다. */
function teamspaceIconOf(icon: string | null | undefined): PageIcon | null {
  return typeof icon === 'string' ? readPageIcon({ type: 'emoji', emoji: icon }) : null
}

export function breadcrumbTrail(input: BreadcrumbInput): BreadcrumbTrail {
  const { workspaceId } = input
  return [
    { kind: 'workspace', id: workspaceId, label: WORKSPACE_LABEL, icon: null, href: `/w/${workspaceId}` },
    ...(input.teamspace === null
      ? []
      : [
          {
            kind: 'teamspace' as const,
            id: input.teamspace.id,
            label: input.teamspace.name,
            icon: teamspaceIconOf(input.teamspace.icon),
            href: `/w/${workspaceId}/teamspaces/${input.teamspace.id}`,
          },
        ]),
    ...ancestorItems(workspaceId, input.ancestors),
    { kind: 'current', id: input.page.id, label: input.page.plainTitle || UNTITLED_PAGE, icon: input.page.icon ?? null, href: null },
  ]
}

/** 볼 수 있는 조상 페이지의 줄 — 위에서 아래로. */
function ancestorItems(workspaceId: string, ancestors: BreadcrumbInput['ancestors']): BreadcrumbItem[] {
  return ancestors.map((a) => ({
    kind: 'page' as const,
    id: a.id,
    label: a.plainTitle || UNTITLED_PAGE,
    icon: a.icon ?? null,
    href: `/w/${workspaceId}/${a.id}`,
  }))
}

/**
 * 데이터베이스 화면의 경로(I-4c) — 워크스페이스 · 그 데이터베이스가 놓인 페이지들(인라인 데이터베이스의 페이지와 그 조상 — 볼 수 있는
 * 것만) · 이 데이터베이스. 최상위 데이터베이스는 조상이 없어 워크스페이스 · 이 데이터베이스다(전과 같다).
 */
export function databaseTrail(input: {
  readonly workspaceId: string
  readonly ancestors: BreadcrumbInput['ancestors']
  readonly database: { readonly id: string; readonly name: string; readonly icon: PageIcon | null; readonly description?: string | null }
}): BreadcrumbTrail {
  const { workspaceId } = input
  const { description } = input.database
  return [
    { kind: 'workspace', id: workspaceId, label: WORKSPACE_LABEL, icon: null, href: `/w/${workspaceId}` },
    ...ancestorItems(workspaceId, input.ancestors),
    { kind: 'current', id: input.database.id, label: input.database.name || UNTITLED_PAGE, icon: input.database.icon, href: null, ...(description ? { description } : {}) },
  ]
}

/** 데이터베이스 템플릿 편집 화면의 경로 — 워크스페이스 · 그 표 · 템플릿(행은 페이지 트리에 서지 않는다 · §3.3-179). */
export function templateTrail(input: {
  readonly workspaceId: string
  readonly database: { readonly id: string; readonly name: string; readonly icon: PageIcon | null }
  readonly templateId: string
}): BreadcrumbTrail {
  const { workspaceId } = input
  return [
    { kind: 'workspace', id: workspaceId, label: WORKSPACE_LABEL, icon: null, href: `/w/${workspaceId}` },
    {
      kind: 'database',
      id: input.database.id,
      label: input.database.name || UNTITLED_PAGE,
      icon: input.database.icon,
      href: `/w/${workspaceId}/db/${input.database.id}`,
    },
    { kind: 'current', id: input.templateId, label: '템플릿', icon: null, href: null },
  ]
}

/**
 * 데이터베이스 행 페이지의 경로 — 워크스페이스 · (그 표가 놓인 페이지들 — I-4c) · 그 표 · 이 행(8f-1). 행은 페이지 트리에 서지 않으므로
 * (사이드바에 없다 · §3.3-179) 그 행이 속한 데이터베이스가 부모 자리다. 인라인 데이터베이스면 그 위에 데이터베이스가 놓인 페이지와 그
 * 조상(볼 수 있는 것만 · `listAncestors` 가 행의 조상 중 페이지만 준다)이 선다. 템플릿 화면의 경로와 같은 모양이다.
 */
export function rowTrail(input: {
  readonly workspaceId: string
  /**
   * 그 행의 데이터베이스 — **열 수 없으면 null**(6f-2b-2 — 규칙 · 행에 따로 준 부여로만 이 행을 본다). 그때는 데이터베이스 자리를 세우지
   * 않는다 — 못 여는 표의 이름을 알리지 않고, 눌러도 404 인 링크를 두지 않는다.
   */
  readonly database: { readonly id: string; readonly name: string; readonly icon: PageIcon | null } | null
  readonly row: { readonly id: string; readonly title: string; readonly icon: PageIcon | null }
  /** 그 데이터베이스가 놓인 페이지들(I-4c) — 위에서 아래로 · 볼 수 있는 것만. 최상위 데이터베이스의 행이면 없다. */
  readonly ancestors?: BreadcrumbInput['ancestors']
}): BreadcrumbTrail {
  const { workspaceId } = input
  return [
    { kind: 'workspace', id: workspaceId, label: WORKSPACE_LABEL, icon: null, href: `/w/${workspaceId}` },
    ...ancestorItems(workspaceId, input.ancestors ?? []),
    ...(input.database === null
      ? []
      : [
          {
            kind: 'database' as const,
            id: input.database.id,
            label: input.database.name || UNTITLED_PAGE,
            icon: input.database.icon,
            href: `/w/${workspaceId}/db/${input.database.id}`,
          },
        ]),
    { kind: 'current', id: input.row.id, label: input.row.title || UNTITLED_PAGE, icon: input.row.icon, href: null },
  ]
}

/** 같은 경로인가 — 서버가 다시 그릴 때마다 새 배열이 온다. 같으면 지난 객체를 쓴다(노드 뷰가 다시 그리지 않게). */
export function sameTrail(a: BreadcrumbTrail | null, b: BreadcrumbTrail | null): boolean {
  if (a === b) return true
  if (a === null || b === null || a.length !== b.length) return false
  return a.every(
    (item, i) =>
      item.kind === b[i].kind && item.id === b[i].id && item.label === b[i].label && item.href === b[i].href && item.description === b[i].description && samePageIcon(item.icon, b[i].icon),
  )
}
