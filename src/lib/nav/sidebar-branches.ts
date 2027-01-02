/**
 * 큰 워크스페이스의 사이드바 — 접힌 가지는 펼칠 때 받는다 (SL-3 · F-02-03 · F-07-16)
 *
 * 정본: 00-canonical-data-model.md [보강 SL-3]
 *
 * 순수 함수만 둔다(DOM · DB 없음). 서버는 `pruneSidebar` · `pickBranches`, 화면(`tree-branches.tsx`)은 `graftSidebar` · `wantedBranches` 를 쓴다.
 * 사이드바에 서는 노드가 `SIDEBAR_FULL_LIMIT` 이하면 아무 키도 더하지 않는다 — 응답 · 화면이 전과 같다.
 *
 * 화면도 이 파일을 쓰므로 Node 전용 것을 들이지 않는다.
 */

import type { SidebarNode, SidebarTeamspace } from '@/app/w/[workspaceId]/sidebar'

export const SIDEBAR_FULL_LIMIT = 1000
/** `tree/branches?open=` 한 번에 물을 수 있는 부모의 수. */
export const MAX_OPEN_IDS = 200

/** 트리를 가진 네 섹션 — `SidebarData` 의 그 부분. */
export type SidebarSections = {
  readonly tree: SidebarNode[]
  readonly privatePages: SidebarNode[]
  readonly shared: SidebarNode[]
  readonly teamspaces: SidebarTeamspace[]
}

/** 부모 id → 자식 한 층. */
export type SidebarBranches = Record<string, SidebarNode[]>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `?open=a,b,c` — 모두 uuid 이고 `MAX_OPEN_IDS` 개까지면 그 목록(겹침은 하나로), 아니면 null. */
export function parseOpenIds(raw: string | null): string[] | null {
  if (raw === null) return null
  const ids = raw.split(',')
  if (ids.length > MAX_OPEN_IDS || !ids.every((id) => UUID_RE.test(id))) return null
  return [...new Set(ids.map((id) => id.toLowerCase()))]
}

const rootLists = (s: SidebarSections): SidebarNode[][] => [s.tree, s.privatePages, s.shared, ...s.teamspaces.map((t) => t.pages)]

function mapSections<T extends SidebarSections>(data: T, map: (nodes: SidebarNode[]) => SidebarNode[]): T {
  return {
    ...data,
    tree: map(data.tree),
    privatePages: map(data.privatePages),
    shared: map(data.shared),
    teamspaces: data.teamspaces.map((t) => ({ ...t, pages: map(t.pages) })),
  }
}

export function countSidebarNodes(sections: SidebarSections): number {
  // 링크 줄([보강 LB-2])도 서는 줄이라 센다
  const count = (nodes: readonly SidebarNode[]): number =>
    nodes.reduce((sum, n) => sum + 1 + (n.links?.length ?? 0) + count(n.children), 0)
  return rootLists(sections).reduce((sum, list) => sum + count(list), 0)
}

/** 자식을 떼고 "아직 안 받았다"(`more`)를 단다. 자식이 없으면 그대로. 링크(`links`)는 남는다 — 가지 받기는 자식만 다룬다. */
const shallow = (node: SidebarNode): SidebarNode => (node.hasChildren ? { ...node, children: [], more: true } : node)

/** 서는 노드가 `limit` 을 넘으면 섹션의 뿌리만 남기고 `lazy` 를 단다. 넘지 않으면 받은 그대로. */
export function pruneSidebar<T extends SidebarSections>(data: T, limit: number = SIDEBAR_FULL_LIMIT): T & { readonly lazy?: true } {
  if (countSidebarNodes(data) <= limit) return data
  return { ...mapSections(data, (nodes) => nodes.map(shallow)), lazy: true }
}

/** 가지치기 **전의** 섹션에서 `ids` 의 자식 한 층을 고른다. 섹션에 없는 id(볼 수 없다 · 없다 · 서지 않는다)는 답에서 빠진다. */
export function pickBranches(sections: SidebarSections, ids: readonly string[]): SidebarBranches {
  const wanted = new Set(ids)
  const branches: SidebarBranches = {}
  const walk = (nodes: readonly SidebarNode[]): void => {
    for (const node of nodes) {
      if (wanted.has(node.id)) branches[node.id] = node.children.map(shallow)
      walk(node.children)
    }
  }
  for (const list of rootLists(sections)) walk(list)
  return branches
}

/**
 * 뿌리만의 데이터에 받아 둔 가지를 접붙인다. 원본은 고치지 않는다.
 *
 *   branches  받은 가지 — 부모가 트리에 없는 것은 쓰이지 않는다
 *   failed    받지 못한 부모 — `failed` 를 단다(줄이 실패 글을 세운다)
 *   gone      물었는데 답에 없던 부모 — 자식이 없는 줄로 둔다
 *
 * 낡은 가지와 새 뿌리가 섞이는 틈(옮긴 직후)에 같은 줄이 두 번 서지 않게, 섹션의 뿌리와 자기 조상은 자식에서 뺀다(순환도 막는다).
 */
export function graftSidebar<T extends SidebarSections>(
  data: T,
  branches: ReadonlyMap<string, SidebarNode[]>,
  failed: ReadonlySet<string> = new Set(),
  gone: ReadonlySet<string> = new Set(),
): T {
  const rootIds = new Set(rootLists(data).flatMap((list) => list.map((n) => n.id)))
  const path = new Set<string>()
  const graft = (node: SidebarNode): SidebarNode => {
    if (node.more !== true) return node
    const rest = { ...node }
    delete rest.more
    const kids = branches.get(node.id)
    if (kids === undefined) {
      if (gone.has(node.id)) return { ...rest, hasChildren: false }
      return failed.has(node.id) ? { ...node, failed: true } : node
    }
    path.add(node.id)
    const children = kids.filter((k) => !rootIds.has(k.id) && !path.has(k.id)).map(graft)
    path.delete(node.id)
    return { ...rest, hasChildren: children.length > 0, children }
  }
  return mapSections(data, (nodes) => nodes.map(graft))
}

/** 화면에 보이는데(조상이 모두 펼쳐졌고 자기도 펼쳐졌는데) 아직 받지 않은 부모들. 실패한 것은 접었다 펼 때까지 빼 둔다. */
export function wantedBranches(sections: SidebarSections, expanded: ReadonlySet<string>): string[] {
  const out: string[] = []
  const walk = (nodes: readonly SidebarNode[]): void => {
    for (const node of nodes) {
      if (!expanded.has(node.id)) continue
      if (node.more === true && node.failed !== true) out.push(node.id)
      walk(node.children)
    }
  }
  for (const list of rootLists(sections)) walk(list)
  return out
}

export function sidebarHasNode(sections: SidebarSections, id: string): boolean {
  const walk = (nodes: readonly SidebarNode[]): boolean => nodes.some((n) => n.id === id || walk(n.children))
  return rootLists(sections).some(walk)
}
