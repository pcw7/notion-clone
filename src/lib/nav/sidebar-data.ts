/**
 * 사이드바가 받는 "트리 신호로 바뀔 수 있는" 데이터의 공용 읽기 (ST-4 · F-07-16 · F-02-03)
 *
 * 정본: [보강 ST-1] · [보강 ST-4]
 *
 * 서버 레이아웃(`/w/[workspaceId]/layout.tsx`)과 트리 묻기(`GET /api/workspaces/[id]/tree/changes` — 바뀌었을 때 답에 싣는다 · FX-15)가 **같은 함수**를 부른다 — 섹션을 가르는 규칙 ·
 * 권한 필터(`listPageTree` · `countTrash` · `listRecent` · `listFavorites` 가 각자 거른다)를 두 벌 두지 않는다. 이 함수를 거친 값은
 * 둘 다 그 사람의 권한으로 만들어진 것이다.
 *
 * 구역을 마지막 수정순으로 보는 사람(SS-2 — 쿠키 `nc_sbs` 의 `e`)에게는 여기서 맨 위 줄을 늘어놓아 보낸다. 시각은 싣지 않고, 켠 구역이 없으면 질의도
 * 값도 전과 같다. 두 호출자가 같은 쿠키 값을 넘긴다.
 *
 * 트리 신호와 무관한 것(받은 알림 수 · 워크스페이스 이름 · 스위처 · 요금제 · 계정)은 싣지 않는다 — 화면 전체를 다시 읽지 않고 이것만 새로 받는다.
 * `at` 은 **읽기 전의 서버 시각**이다(`treeFeedClock`) — 화면이 서버 렌더의 같은 시각과 견주어 더 새 것을 고른다(`pickSidebarData`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { groupSidebarRoots, listPageTree, type PageTreeNode } from '../block/page-tree.ts'
import { countTrash } from '../block/trash.ts'
import { treeFeedClock } from '../block/tree-feed.ts'
import { query } from '../db/pool.ts'
import { listMyTeamspaces } from '../workspace/teamspace.ts'
import { listFavorites, listRecent } from './recent.ts'
import { RECENT_FETCH_LIMIT } from './section-count.ts'
import { pickBranches, pruneSidebar, type SidebarBranches, type SidebarSections } from './sidebar-branches.ts'
import { readSectionPrefs } from './sidebar-sections.ts'
import { editedSortIds, sortSidebarByEdited, type SortableSidebar } from './sidebar-sort.ts'
import type { NavRow, SidebarNode, SidebarTeamspace } from '@/app/w/[workspaceId]/sidebar'

export type SidebarData = {
  readonly tree: SidebarNode[]
  readonly privatePages: SidebarNode[]
  readonly shared: SidebarNode[]
  readonly teamspaces: SidebarTeamspace[]
  /** 휴지통의 줄 수(TF-1) — 목록은 창을 열 때 `GET …/trash` 로 받는다. */
  readonly trashCount: number
  readonly recent: NavRow[]
  readonly favorites: NavRow[]
}

/** 서버가 읽어 준 한 판 — `at` 은 읽기 전의 서버 시각(ms). `lazy` 는 뿌리만 실었을 때만 있다(SL-3) · `grafted` 는 화면이 가지를 접붙인 값이다(서버는 달지 않는다). */
export type SidebarLive = SidebarData & { readonly at: number; readonly lazy?: true; readonly grafted?: true }

/**
 * 서버 타입에서 클라이언트로 넘길 최소 모양만 남긴다. `teamspaceId` 는 넘기지 않는다 — 섹션은 여기서 이미 갈랐고, 멤버가
 * 아닌 teamspace 에서 공유받은 페이지의 그 id 를 화면에 줄 까닭이 없다(7c-2).
 */
export function toSidebarNode(node: PageTreeNode): SidebarNode {
  return {
    id: node.id,
    title: node.title,
    icon: node.icon,
    kind: node.kind,
    hasChildren: node.hasChildren,
    canAddChild: node.canAddChild,
    children: node.children.map(toSidebarNode),
    // 링크가 없으면 칸 자체를 싣지 않는다([보강 LB-2])
    ...(node.links === undefined ? {} : { links: [...node.links] }),
  }
}

/**
 * 켠 구역의 맨 위 줄을 마지막 수정순으로(SS-2). id 는 위에서 권한으로 거른 것뿐이고 시각은 늘어놓는 데만 쓴다. 시각의 출처는 `block.last_edited_at` —
 * 검색(`search_document` 는 그 열의 트리거 사본) · 항목 메뉴의 "마지막 편집" 과 같다.
 */
async function applySectionSort<T extends SortableSidebar>(ctx: SessionContext, data: T, sectionsCookie: string): Promise<T> {
  const prefs = readSectionPrefs(sectionsCookie)
  // 머리가 서지 않는 워크스페이스 페이지(게스트 — 다른 구역이 없다 · SS-1 ⑤)는 되돌릴 메뉴가 없어 늘어놓지 않는다
  const headed = ctx.role !== 'guest' || data.shared.length > 0
  const edited = prefs.edited.filter((key) => key !== 'workspace' || headed)
  const ids = editedSortIds(data, edited)
  if (ids.length === 0) return data
  const rows = await query<{ id: string; at: number }>(
    `SELECT id, extract(epoch FROM last_edited_at)::float8 AS at FROM block WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [ctx.workspaceId, ids],
  )
  return sortSidebarByEdited(data, edited, new Map(rows.map((row) => [row.id, row.at])))
}

/** 사이드바의 트리 · teamspace 머리 · 즐겨찾기 · 최근 · 휴지통을 이 사람의 권한으로 읽는다. `sectionsCookie` 는 쿠키 `nc_sbs` 의 값(SS-2). */
export async function loadSidebarLive(ctx: SessionContext, sectionsCookie = ''): Promise<SidebarLive> {
  // 트리를 읽기 **전**의 시각(ST-1) — 사이드바의 실시간 구독이 붙기 전에 바뀐 것을 알아챈다(`tree-feed.ts` "구독이 붙기 전의 틈")
  const at = treeFeedClock()
  const [tree, teamspaces, trashCount, recent, favorites] = await Promise.all([
    listPageTree(ctx, { scope: 'sidebar', links: true }),
    listMyTeamspaces(ctx),
    countTrash(ctx),
    // 최근(10n-68) — 고를 수 있는 가장 큰 수까지 보내고 화면이 자른다(기본 표시는 7 그대로 · 사이드바의 "···")
    listRecent(ctx, RECENT_FETCH_LIMIT),
    listFavorites(ctx),
  ])
  const data = await applySectionSort(
    ctx,
    {
      at,
      ...toSidebarSections(tree, teamspaces),
      trashCount,
      recent: recent.map((e) => ({ id: e.id, title: e.title, icon: e.icon })),
      favorites: favorites.map((e) => ({ id: e.id, title: e.title, icon: e.icon })),
    },
    sectionsCookie,
  )
  // 서는 노드가 많으면 뿌리만 싣는다(SL-3) — 접힌 가지는 화면이 펼칠 때 `tree/branches` 로 받는다
  return pruneSidebar(data)
}

/** 루트를 섹션으로 가른다(F-07-16 의 파생 섹션 · 판결문 C-9 — Teamspaces · 공유됨 · 개인 · 워크스페이스 · 7c-7). */
function toSidebarSections(tree: readonly PageTreeNode[], teamspaces: Awaited<ReturnType<typeof listMyTeamspaces>>): SidebarSections {
  const sections = groupSidebarRoots(tree, teamspaces)
  return {
    tree: sections.workspacePages.map(toSidebarNode),
    privatePages: sections.privatePages.map(toSidebarNode),
    shared: sections.shared.map(toSidebarNode),
    teamspaces: sections.teamspaces.map(({ teamspace, pages }) => ({
      id: teamspace.id,
      name: teamspace.name,
      icon: teamspace.icon,
      canCreatePages: teamspace.canCreatePages,
      pages: pages.map(toSidebarNode),
    })),
  }
}

/**
 * 부모들의 자식 한 층(SL-3 · `GET …/tree/branches`). **`loadSidebarLive` 와 같은 읽기를 지난다** — 사이드바에 서지 않는 것은 이 길로도
 * 보이지 않는다(그런 부모는 답에서 빠진다). `at` 은 읽기 전의 서버 시각.
 */
export async function loadSidebarBranches(ctx: SessionContext, ids: readonly string[]): Promise<{ at: number; branches: SidebarBranches }> {
  const at = await treeFeedClock()
  const teamspaces = await listMyTeamspaces(ctx)
  const tree = await listPageTree(ctx, { scope: 'sidebar', links: true })
  return { at, branches: pickBranches(toSidebarSections(tree, teamspaces), ids) }
}
