/**
 * 사이드바가 받는 "트리 신호로 바뀔 수 있는" 데이터의 공용 읽기 (ST-4 · F-07-16 · F-02-03)
 *
 * 정본: [보강 ST-1] · [보강 ST-4]
 *
 * 서버 레이아웃(`/w/[workspaceId]/layout.tsx`)과 트리 묻기(`GET /api/workspaces/[id]/tree/changes` — 바뀌었을 때 답에 싣는다 · FX-15)가 **같은 함수**를 부른다 — 섹션을 가르는 규칙 ·
 * 권한 필터(`listPageTree` · `listTrash` · `listRecent` · `listFavorites` 가 각자 거른다)를 두 벌 두지 않는다. 이 함수를 거친 값은
 * 둘 다 그 사람의 권한으로 만들어진 것이다.
 *
 * 트리 신호와 무관한 것(받은 알림 수 · 워크스페이스 이름 · 스위처 · 요금제 · 계정)은 싣지 않는다 — 화면 전체를 다시 읽지 않고 이것만 새로 받는다.
 * `at` 은 **읽기 전의 서버 시각**이다(`treeFeedClock`) — 화면이 서버 렌더의 같은 시각과 견주어 더 새 것을 고른다(`pickSidebarData`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { groupSidebarRoots, listPageTree, type PageTreeNode } from '../block/page-tree.ts'
import { listTrash } from '../block/trash.ts'
import { treeFeedClock } from '../block/tree-feed.ts'
import { listMyTeamspaces } from '../workspace/teamspace.ts'
import { listFavorites, listRecent } from './recent.ts'
import { RECENT_FETCH_LIMIT } from './section-count.ts'
import { pickBranches, pruneSidebar, type SidebarBranches, type SidebarSections } from './sidebar-branches.ts'
import type { NavRow, SidebarNode, SidebarTeamspace } from '@/app/w/[workspaceId]/sidebar'
import type { TrashRow } from '@/app/w/[workspaceId]/trash-panel'

export type SidebarData = {
  readonly tree: SidebarNode[]
  readonly privatePages: SidebarNode[]
  readonly shared: SidebarNode[]
  readonly teamspaces: SidebarTeamspace[]
  readonly trash: TrashRow[]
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
  }
}

/** 사이드바의 트리 · teamspace 머리 · 즐겨찾기 · 최근 · 휴지통을 이 사람의 권한으로 읽는다. */
export async function loadSidebarLive(ctx: SessionContext): Promise<SidebarLive> {
  // 트리를 읽기 **전**의 시각(ST-1) — 사이드바의 실시간 구독이 붙기 전에 바뀐 것을 알아챈다(`tree-feed.ts` "구독이 붙기 전의 틈")
  const at = treeFeedClock()
  const [tree, teamspaces, trash, recent, favorites] = await Promise.all([
    listPageTree(ctx, { scope: 'sidebar' }),
    listMyTeamspaces(ctx),
    listTrash(ctx),
    // 최근(10n-68) — 고를 수 있는 가장 큰 수까지 보내고 화면이 자른다(기본 표시는 7 그대로 · 사이드바의 "···")
    listRecent(ctx, RECENT_FETCH_LIMIT),
    listFavorites(ctx),
  ])
  // 서는 노드가 많으면 뿌리만 싣는다(SL-3) — 접힌 가지는 화면이 펼칠 때 `tree/branches` 로 받는다
  return pruneSidebar({
    at,
    ...toSidebarSections(tree, teamspaces),
    trash: trash.map((e) => ({
      id: e.id,
      kind: e.kind,
      databaseName: e.databaseName,
      title: e.title,
      icon: e.icon,
      trashedAt: e.trashedAt.toISOString(),
      purgeAfter: e.purgeAfter?.toISOString() ?? null,
      descendantCount: e.descendantCount,
    })),
    recent: recent.map((e) => ({ id: e.id, title: e.title, icon: e.icon })),
    favorites: favorites.map((e) => ({ id: e.id, title: e.title, icon: e.icon })),
  })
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
  const tree = await listPageTree(ctx, { scope: 'sidebar' })
  return { at, branches: pickBranches(toSidebarSections(tree, teamspaces), ids) }
}
