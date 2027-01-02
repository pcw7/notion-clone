/**
 * 사이드바 페이지 트리 — F-02-03 / F-07-16
 *
 * 정본: 02-page-workspace.md F-02-03, 07-search-navigation.md F-07-16
 *
 * ──────────────────────────────────────────────────────────────────────
 * 본문은 절대 싣지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-02-03 데이터 모델 함의: *"아이콘·제목·`has_children` 만 반환하고 본문은
 * 절대 싣지 않는다(**사이드바가 페이지 본문을 끌고 오면 즉시 성능이 무너진다**)."*
 * 그래서 `properties` 에서 제목만 꺼내고 나머지는 버린다. 아이콘(8c-1)은 `format` 에서
 * 그 키 하나만 읽는다(`format->'page_icon'` — F-02-05 *"트리 조회 쿼리에 함께 실려야 한다(N+1 금지)"*).
 * 데이터베이스의 아이콘은 `database.icon` 이다(8c-3b) — 같은 쿼리가 조인해 읽는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 트리의 부모는 `parent_id` 가 아니다
 * ──────────────────────────────────────────────────────────────────────
 *
 * PR #23 이후 하위 페이지는 **본문 블록 안에 중첩될 수 있다**(토글 안의 하위
 * 페이지). 그때 `parent_id` 는 토글이고, 토글은 페이지가 아니다. `parent_id`
 * 로 트리를 엮으면 그 페이지가 **사이드바에서 통째로 사라진다** — 부모를 찾지
 * 못해 고아가 되기 때문이다.
 *
 * 사이드바가 보여줘야 하는 것은 **페이지 계층**이므로, 트리의 부모는
 * `ancestor_path` 상의 **가장 가까운 페이지 조상**이다. 그 계산은 순수 함수라
 * DB 없이 테스트한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * MVP 범위
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-02-03 클론 대안: *"MVP는 가상화 없이 **전체 트리 일괄 로드**(페이지 500개
 * 이하 가정)."* 그대로 한다. 레벨별 지연 로드(`?parent_id=&limit=`)로 바꿀 때
 * 필요한 것은 `hasChildren` 를 SQL 에서 계산하는 것뿐이고, 지금은 전체를
 * 들고 있으므로 트리에서 파생한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 노드는 자기 teamspace 를 싣는다 (7c-2)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 사이드바의 Teamspaces 섹션은 **파생 뷰**다(F-07-16: "섹션 = 권한 상태의 파생 뷰이지
 * 저장된 분류가 아니다"). 트리는 여기서 한 벌로 엮고, 레이아웃이 루트를 teamspace 별로
 * 가른다(`groupRootsByTeamspace`). 그러려면 루트가 어느 teamspace 의 것인지 알아야 한다.
 * 가르기는 서버에서 한다 — 화면에는 내가 멤버인 teamspace 의 id 만 간다.
 *
 * teamspace 는 `ancestor_path` 에 없다(판결문 C-9 · HANDOFF §3.3-189) — 어느 노드의
 * teamspace 는 **루트 블록의 부모**다. 판정(`effective.ts` 의 `ChainRow`)과 같은 방법으로
 * 같은 질의에서 루트를 붙여 읽는다. 한 서브트리의 노드는 루트가 같으므로 teamspace 도 같다.
 *
 * Shared · Private 섹션(7c-7)도 같은 자리에서 가른다 — 판결문 C-9: *"Private/Teamspace/Shared 를 `parent_type` +
 * `owner_user_id` 로"*. 루트 블록이 워크스페이스 부모이고 주인이 나면 **개인 페이지**, 주인이 남이면 **공유됨**(그
 * 사람이 따로 줬을 때만 보인다), 주인이 없으면 **워크스페이스 페이지**다. 그리고 트리를 엮고 나서야 아는 종류가
 * 하나 있다 — 조상이 보이지 않아 **트리 중간에서 루트가 된 노드**(따로 공유받은 하위 페이지)도 공유됨이다. 화면에는
 * 주인의 id 를 보내지 않는다(`rootKind` 는 세 값뿐이다 — `SidebarNode` 의 규칙과 같다 · §3.3-192).
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { BlockId } from '../ids.ts'
import { asBlockId } from '../ids.ts'
import { withReadTransaction } from '../db/tx.ts'
import { readableScopes, scopesWith } from '../permissions/effective.ts'
import { MAX_TREE_DEPTH } from './types.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { readPageIcon, type PageIcon } from './page-icon.ts'

/**
 * 트리에 서는 블록의 종류. 풀페이지 데이터베이스도 사이드바의 한 줄이다(F-04-14:
 * *"풀페이지: 페이지 전체가 데이터베이스이며 … 사이드바 항목명도 동일 폴백"*).
 * 화면은 이것으로 링크를 고른다 — 데이터베이스는 페이지 라우트로 열 수 없다.
 */
export type PageTreeKind = 'page' | 'database'

/** 트리를 엮는 데 필요한 최소 정보. 본문은 없다. */
export type PageTreeRow = {
  readonly id: string
  readonly title: string
  /** 아이콘 — 페이지는 `format.page_icon`(8c-1), 데이터베이스는 `database.icon`(8c-3b). 없으면 null. */
  readonly icon?: PageIcon | null
  readonly kind: PageTreeKind
  /** 루트→부모까지의 **블록** id. 본문 블록도 들어 있다 [X-7]. */
  readonly ancestorPath: readonly string[]
  readonly orderKey: string
  /** `ancestorPath` 와 같은 차례의 각 조상 블록의 `order_key`([보강 SO-1]) — 본문 순서를 만드는 데만 쓴다. 생략하면 자기 키만으로 정렬한다. */
  readonly ancestorOrderKeys?: readonly string[]
  /** 루트 블록의 부모가 teamspace 면 그 id, 워크스페이스 직속이면 null. */
  readonly teamspaceId: string | null
  /** 그 teamspace 가 open 인가(7c-9) — 멤버가 아닌 open 뿌리는 사이드바에 세우지 않으므로 가르기가 본다. */
  readonly teamspaceOpen: boolean
  /** 루트 블록이 워크스페이스 부모일 때 — 공용 · 내 개인 · 남의 개인(7c-7). teamspace 면 null. */
  readonly rootKind: RootKind | null
  /** 이 노드 아래에 하위 페이지를 둘 수 있는가([보강 SB-1]) — 생략하면 거짓. `listPageTree` 가 서버의 문과 같은 조건으로 채운다. */
  readonly canAddChild?: boolean
}

/** 사이드바에 서는 페이지 링크 블록 하나(`link_to_page` · [보강 LB-2]) — 대상은 이 사람이 읽을 수 있는 것만 넘어온다. */
export type PageTreeLinkRow = {
  readonly blockId: string
  /** 링크 블록이 든 **바로 그** 페이지(`link_edge.source_page_id`). */
  readonly sourcePageId: string
  readonly orderKey: string
  readonly ancestorPath: readonly string[]
  /** `ancestorPath` 와 같은 차례의 `order_key`. */
  readonly ancestorOrderKeys: readonly string[]
  readonly target: { readonly id: string; readonly title: string; readonly icon: PageIcon | null; readonly kind: PageTreeKind }
}

/** 든 페이지의 하위 페이지 사이에 서는 줄. `at` 은 본문 차례로 이 링크보다 앞에 선 **소유한 자식의 수**다. */
export type PageTreeLink = {
  readonly blockId: string
  readonly pageId: string
  readonly title: string
  readonly icon: PageIcon | null
  readonly kind: PageTreeKind
  readonly at: number
}

/** 한 페이지에 세우는 링크의 상한 — 본문 차례로 앞에서. */
export const MAX_SIDEBAR_LINKS = 100

/** 워크스페이스 부모 루트의 세 종류. 주인의 id 는 화면에 보내지 않는다 — 종류만 싣는다. */
export type RootKind = 'workspace' | 'private_mine' | 'private_other'

export type PageTreeNode = {
  readonly id: BlockId
  readonly title: string
  /** 페이지 아이콘(8c-1) — 없으면 null(화면이 기본 표시를 고른다). */
  readonly icon: PageIcon | null
  readonly kind: PageTreeKind
  /** 이 노드가 속한 teamspace — 루트 블록의 부모. 워크스페이스 직속 서브트리면 null. */
  readonly teamspaceId: string | null
  /** 그 teamspace 가 open 인가(7c-9). teamspace 가 아니면 false. */
  readonly teamspaceOpen: boolean
  /** 루트 블록이 워크스페이스 부모일 때의 종류(7c-7). teamspace 서브트리면 null. */
  readonly rootKind: RootKind | null
  /** 진짜 최상위인가 — `ancestor_path` 가 비어 있다. 트리 중간에서 루트가 된 노드(공유받은 하위 페이지)를 가른다. */
  readonly trueRoot: boolean
  /** 이 노드 아래에 하위 페이지를 만들 수 있는가([보강 SB-1]) — 사이드바의 `+` 를 세울지 가른다. 서버의 문(`lockParent`)과 같은 판정이다. */
  readonly canAddChild: boolean
  /** 트리상의 부모(가장 가까운 페이지 조상). 최상위면 null. */
  readonly parentId: BlockId | null
  readonly hasChildren: boolean
  readonly children: PageTreeNode[]
  /** 이 페이지의 본문에 든 페이지 링크([보강 LB-2]) — **없으면 칸 자체가 없다.** 자식이 아니라 잎이고 `hasChildren` 에 들지 않는다. */
  readonly links?: readonly PageTreeLink[]
}

/**
 * 평평한 행 목록을 페이지 트리로 엮는다. **순수 함수.**
 *
 * 부모는 `ancestorPath` 를 **뒤에서부터** 훑어 처음 만나는 페이지다. 본문
 * 블록(토글 등)은 페이지 집합에 없으므로 자연히 건너뛴다.
 *
 * 형제 정렬은 **본문 순서**다([보강 SO-1]). 본문 안에 중첩된 하위 페이지의 `order_key` 는
 * 그 토글 · 열의 자식들 사이의 키(다른 이름공간)라 직속 형제의 키와 곧바로 견줄 수 없다.
 * 그래서 정렬 키는 (가장 가까운 상위 페이지 **다음**부터 자기 자신까지의) 블록들의 `order_key`
 * 열이다 — 직속이면 (자기 키), 토글 안이면 (토글 키, 자기 키), 열 안이면 (열 목록 키, 열 키, 자기 키).
 * 열을 사전식으로 견주고 같으면 `id`. 읽는 것은 조상 블록의 `order_key` 뿐이다(본문 글은 싣지 않는다 —
 * `ancestorOrderKeys`). 최상위는 열이 하나라 전과 같다. `ancestorOrderKeys` 가 없으면 자기 키 하나로 본다.
 *
 * `links`([보강 LB-2])는 같은 정렬 키로 자식 사이의 자리(`at`)를 셈해 든 페이지의 노드에 붙인다 — 트리의 모양은 바꾸지 않는다.
 */
export function buildPageTree(rows: readonly PageTreeRow[], links: readonly PageTreeLinkRow[] = []): PageTreeNode[] {
  const pageIds = new Set(rows.map((r) => r.id))

  const nearestPageAncestor = (row: PageTreeRow): string | null => {
    for (let i = row.ancestorPath.length - 1; i >= 0; i -= 1) {
      const candidate = row.ancestorPath[i]
      if (pageIds.has(candidate)) return candidate
    }
    return null
  }

  // 조립하는 동안은 가변으로 다룬다. 밖으로 나갈 때 readonly 타입이 씌워진다 —
  // 캐스팅으로 readonly 를 뚫는 것보다 이쪽이 읽기 쉽다.
  type Building = {
    id: BlockId
    title: string
    icon: PageIcon | null
    kind: PageTreeKind
    teamspaceId: string | null
    teamspaceOpen: boolean
    rootKind: RootKind | null
    trueRoot: boolean
    canAddChild: boolean
    parentId: BlockId | null
    hasChildren: boolean
    children: Building[]
    links?: PageTreeLink[]
  }

  // 정렬 키는 **노드 밖에** 둔다. 노드에 얹으면 `PageTreeNode` 에 선언하지 않은
  // 필드가 런타임에 남아 클라이언트까지 직렬화된다(테스트가 실제로 잡았다).
  const orderKeyById = new Map<string, readonly string[]>(
    rows.map((r) => {
      const keys = r.ancestorOrderKeys
      if (!keys || keys.length !== r.ancestorPath.length) return [r.id, [r.orderKey]]
      let nearest = -1
      for (let i = r.ancestorPath.length - 1; i >= 0; i -= 1) {
        if (pageIds.has(r.ancestorPath[i])) {
          nearest = i
          break
        }
      }
      // 보이는 페이지 조상이 없으면 루트다(진짜 최상위 · 조각) — 자기 키 하나, 전과 같다.
      return [r.id, nearest < 0 ? [r.orderKey] : [...keys.slice(nearest + 1), r.orderKey]]
    }),
  )

  const nodes = new Map<string, Building>(
    rows.map((row) => [
      row.id,
      {
        id: asBlockId(row.id),
        title: row.title,
        icon: row.icon ?? null,
        kind: row.kind,
        teamspaceId: row.teamspaceId,
        teamspaceOpen: row.teamspaceOpen,
        rootKind: row.rootKind,
        trueRoot: row.ancestorPath.length === 0,
        canAddChild: row.canAddChild === true,
        parentId: null,
        hasChildren: false,
        children: [],
      },
    ]),
  )

  const roots: Building[] = []
  for (const row of rows) {
    const node = nodes.get(row.id)
    if (!node) continue

    const parentId = nearestPageAncestor(row)
    const parent = parentId === null ? null : nodes.get(parentId)
    if (parent) {
      node.parentId = asBlockId(parentId as string)
      parent.children.push(node)
    } else {
      roots.push(node)
    }
  }

  const finish = (list: Building[]): void => {
    list.sort((a, b) => compareKeys(orderKeyById.get(a.id) ?? [], orderKeyById.get(b.id) ?? []) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    for (const node of list) {
      node.hasChildren = node.children.length > 0
      finish(node.children)
    }
  }
  finish(roots)

  attachLinks(nodes, orderKeyById, links)

  return roots
}

/** 본문 순서의 키 열을 사전식으로 — 앞이 같으면 짧은 쪽이 앞. */
function compareKeys(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return a.length - b.length
}

/**
 * 링크를 든 페이지의 노드에 붙인다([보강 LB-2]). 든 페이지는 `sourcePageId` 로 **정확히** 맞춘다 — 조상 경로에서 "보이는 가장 가까운 페이지"를
 * 찾지 않는다(휴지통에 든 하위 페이지 안의 링크가 위로 올라온다). 빼는 것: 자기 자신 · 이미 직속 자식인 대상 · 같은 대상의 둘째부터 ·
 * `MAX_SIDEBAR_LINKS` 를 넘는 것.
 */
function attachLinks(
  nodes: ReadonlyMap<string, { readonly id: string; readonly children: readonly { readonly id: string }[]; links?: PageTreeLink[] }>,
  orderKeyById: ReadonlyMap<string, readonly string[]>,
  links: readonly PageTreeLinkRow[],
): void {
  const bySource = new Map<string, { link: PageTreeLinkRow; key: readonly string[] }[]>()
  for (const link of links) {
    if (!nodes.has(link.sourcePageId)) continue
    // 든 페이지 아래의 블록이 아니면(옮긴 블록의 낡은 엣지) 싣지 않는다
    const i = link.ancestorPath.lastIndexOf(link.sourcePageId)
    if (i < 0) continue
    const list = bySource.get(link.sourcePageId) ?? []
    list.push({ link, key: [...link.ancestorOrderKeys.slice(i + 1), link.orderKey] })
    bySource.set(link.sourcePageId, list)
  }
  for (const [sourceId, list] of bySource) {
    const node = nodes.get(sourceId)
    if (!node) continue
    list.sort((a, b) => compareKeys(a.key, b.key) || (a.link.blockId < b.link.blockId ? -1 : 1))
    const taken = new Set([sourceId, ...node.children.map((c) => c.id)])
    const out: PageTreeLink[] = []
    for (const { link, key } of list) {
      if (out.length >= MAX_SIDEBAR_LINKS) break
      const { target } = link
      if (taken.has(target.id)) continue
      taken.add(target.id)
      // 자식은 이미 본문 순서라 앞선 것의 수가 곧 끼울 자리다
      let at = 0
      while (at < node.children.length && compareKeys(orderKeyById.get(node.children[at].id) ?? [], key) < 0) at += 1
      out.push({ blockId: link.blockId, pageId: target.id, title: target.title, icon: target.icon, kind: target.kind, at })
    }
    if (out.length > 0) node.links = out
  }
}

/**
 * 루트를 사이드바의 섹션으로 가른다 — Teamspaces · 공유됨 · 개인 페이지 · 워크스페이스 페이지(7c-2 · 7c-7 · F-07-16).
 * **순수 함수.**
 *
 * `teamspaces` 는 **내가 멤버인** teamspace 다(`listMyTeamspaces` — 그 순서 그대로 선다). 페이지가 없어도 선다 — 그 자리의
 * `+` 가 첫 페이지를 만든다. 나머지는 판결문 C-9 의 정의대로 간다:
 *
 *   · **개인 페이지** — 루트가 내 개인 최상위(`private_mine`)
 *   · **공유됨** — 남의 개인 최상위(`private_other`), 멤버가 아닌 **closed·private** teamspace 의 페이지(묶어 세우면 그
 *     teamspace 의 존재가 드러난다 — 낱개로 선다 · §3.3-192), 그리고 조상이 보이지 않아 **트리 중간에서 루트가 된**
 *     페이지(따로 공유받은 하위 페이지 — 진짜 루트는 공용이어도 내 눈에는 조각이다)
 *   · **세우지 않는 것(7c-9)** — 멤버가 아닌 **open** teamspace 의 뿌리. open 은 전원이 읽을 수 있어 세우면 모두의
 *     사이드바가 남의 팀 문서로 덮인다. 읽는 길은 검색 · 링크이고, 사이드바에 두고 싶으면 참여한다. open 이 통째로
 *     보이므로 그 안에서 따로 공유받은 조각이 홀로 남을 일도 없다 — closed 로 좁히면 그 조각이 공유됨으로 돌아온다
 *   · **워크스페이스 페이지** — 진짜 최상위이고 주인이 없는 루트
 */
export function groupSidebarRoots<T extends { readonly id: string }>(
  roots: readonly PageTreeNode[],
  teamspaces: readonly T[],
): {
  teamspaces: { teamspace: T; pages: PageTreeNode[] }[]
  privatePages: PageTreeNode[]
  shared: PageTreeNode[]
  workspacePages: PageTreeNode[]
} {
  const byId = new Map(teamspaces.map((t) => [t.id, [] as PageTreeNode[]]))
  const privatePages: PageTreeNode[] = []
  const shared: PageTreeNode[] = []
  const workspacePages: PageTreeNode[] = []
  for (const root of roots) {
    if (root.teamspaceId !== null) {
      const bucket = byId.get(root.teamspaceId)
      if (bucket) bucket.push(root)
      else if (!root.teamspaceOpen) shared.push(root)
      // 멤버가 아닌 open teamspace 의 뿌리는 버린다(머리말 · 7c-9).
    } else if (root.rootKind === 'private_mine') {
      privatePages.push(root)
    } else if (root.rootKind === 'private_other' || !root.trueRoot) {
      shared.push(root)
    } else {
      workspacePages.push(root)
    }
  }
  return { teamspaces: teamspaces.map((t) => ({ teamspace: t, pages: byId.get(t.id) ?? [] })), privatePages, shared, workspacePages }
}

/**
 * `listPageTree` 선택지. 기본(없음)은 읽을 수 있는 노드 전부.
 *
 * `scope: 'sidebar'` — 결과를 `groupSidebarRoots` 로만 쓰는 호출자용. 멤버가 아닌 open teamspace 의 서브트리를 싣지 않는다
 * (어차피 가르기가 버린다 · 7c-9). 읽을 수 있는 범위는 그대로이고 "사이드바에 안 설 것"만 덜 싣는다 — 권한을 넓히거나 좁히지 않는다.
 *
 * `links` — 본문의 페이지 링크도 노드에 싣는다([보강 LB-2] · 질의 하나가 더 든다). `scope: 'sidebar'` 일 때만 듣고, 사이드바의 읽기만 켠다 —
 * 홈 · 라이브러리도 `'sidebar'` 범위를 쓰지만 링크를 그리지 않는다.
 */
export type ListPageTreeOptions = { readonly scope?: 'sidebar'; readonly links?: boolean }

/**
 * 살아 있는 링크 블록과 그 대상 — $1 워크스페이스 · $2 볼 수 있는 스코프. 링크 블록을 부분 색인 `ix_block_link_to_page`(0234)로 집고
 * `link_edge` 의 PK 로 잇는다(멘션의 엣지를 훑지 않는다) — `l` 의 술어(`live_block` · 종류)를 바꾸면 색인도 함께 바꾼다.
 * 대상의 권한은 **대상의 자리**(`perm_scope_id`)로만 판정한다. 휴지통에 든 data source 의 행은 행 자체가 살아 있어도 뺀다.
 */
export const PAGE_TREE_LINKS_SQL = `SELECT l.id AS block_id, e.source_page_id, l.order_key, l.ancestor_path,
       ARRAY(SELECT coalesce(ab.order_key, '') FROM unnest(l.ancestor_path) WITH ORDINALITY u(aid, n)
               LEFT JOIN block ab ON ab.id = u.aid ORDER BY u.n) AS ancestor_order_keys,
       t.id AS target_id, t.type AS target_type, t.properties,
       CASE WHEN t.type = 'database' THEN d.icon ELSE t.format -> 'page_icon' END AS page_icon
  FROM live_block l
  JOIN link_edge e ON e.source_block_id = l.id AND e.target_kind = 'page'
  JOIN live_block t ON t.id = e.target_id
  LEFT JOIN database d ON t.type = 'database' AND d.id = t.id
  LEFT JOIN data_source ds ON t.parent_type = 'data_source' AND ds.id = t.parent_id
 WHERE l.workspace_id = $1 AND l.type = 'link_to_page'
   AND t.workspace_id = $1 AND t.type IN ('page', 'database') AND t.perm_scope_id = ANY($2::uuid[])
   AND ds.lifecycle IS DISTINCT FROM 'trashed'`

/**
 * 트리에 서는 블록(`live_block b` · $1 워크스페이스 · $2 볼 수 있는 스코프). 부분 색인 `ix_block_page_tree`(0213)가 이것과 같은 모양이다
 * ([보강 SL-1]) — 타입 · 부모 조건을 바꾸면 색인도 함께 바꾼다. 어긋나면 본문 블록 전부를 훑는 모양으로 조용히 돌아간다.
 */
export const PAGE_TREE_WHERE = `b.workspace_id = $1 AND b.type IN ('page', 'database') AND b.parent_type <> 'data_source'
          AND b.perm_scope_id = ANY($2::uuid[])`

/**
 * 워크스페이스의 살아 있는 페이지 가운데 볼 수 있는 것 전부. **제목과 위치만.**
 *
 * `live_block` 뷰를 쓴다 — 휴지통·영구삭제 페이지가 사이드바에 나타나면
 * 안 된다(정본 §3.4: "개별 쿼리에서 lifecycle 조건을 빼먹는 것이 1순위 버그").
 */
export async function listPageTree(ctx: SessionContext, options: ListPageTreeOptions = {}): Promise<PageTreeNode[]> {
  // [보강 ST-1] scope 'sidebar' — `groupSidebarRoots` 가 버릴 노드(멤버가 아닌 open teamspace 의 서브트리)를 처음부터 싣지 않는다.
  // 그 규칙은 `listMyTeamspaces` 의 멤버 판정(archived 아님 · 멤버십이 유저 또는 내가 든 그룹 · 게스트는 없음)을 SQL 로 그대로 옮긴 것이다.
  const sidebarOnly = options.scope === 'sidebar'
  const sidebarFilter = sidebarOnly
    ? `AND NOT (coalesce(t.visibility = 'open', false) AND NOT ($4::boolean AND t.archived_at IS NULL AND t.workspace_id = $1 AND EXISTS (
                 SELECT 1 FROM teamspace_member tm
                  WHERE tm.teamspace_id = t.id AND tm.removed_at IS NULL
                    AND ((tm.principal_type = 'user' AND tm.principal_id = $3)
                      OR (tm.principal_type = 'group' AND tm.principal_id IN (
                            SELECT g.id FROM group_member gm JOIN "group" g ON g.id = gm.group_id
                             WHERE gm.user_id = $3 AND gm.removed_at IS NULL AND g.deleted_at IS NULL AND g.workspace_id = $1))))))`
    : ''
  // ★ W6-b: 볼 수 없는 페이지는 **제목도 나가지 않는다.**
  //
  // F-02-03: *"접근 권한 없는 페이지 → **존재도 노출 금지**."* 사이드바는 제목을
  // 그대로 보여주므로, 여기서 거르지 않으면 권한 검사를 아무리 해도 제목이 샌다.
  //
  // 페이지마다 판정하지 않고 **볼 수 있는 스코프 목록**으로 한 번에 거른다
  // (`readableScopes` 머리말 — 같은 스코프의 노드는 정의상 권한이 같다).
  const { rows, links } = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return { rows: [], links: [] }
    // [보강 SB-1] 하위 페이지를 둘 수 있는 스코프도 한 번에 — 서버의 문(`lockParent`)이 노드마다 `create_child` 를 묻는 것과 같은 답이다
    // (같은 스코프의 노드는 정의상 권한이 같다). 차례로 낸다(TX-1).
    const addScopes = new Set(await scopesWith(tx, ctx, ['create_child']))
    const found = await tx.query<{
      id: string
      perm_scope_id: string
      type: string
      properties: { title?: unknown } | null
      page_icon: unknown
      ancestor_path: string[]
      ancestor_order_keys: string[]
      order_key: string
      teamspace_id: string | null
      teamspace_open: boolean
      root_kind: RootKind | null
    }>(
      // ★ W8: 풀페이지 데이터베이스를 넣고, DB 행은 뺀다.
      //   행도 `type='page'` 블록이라(C-3) 타입만 보면 섞이고, 행의 조상인
      //   컨테이너가 이 집합에 없던 동안에는 행이 전부 **최상위 노드**가 됐다.
      //   컨테이너를 넣은 지금도 행은 빼야 한다 — 표 하나가 사이드바를 행 수만큼
      //   늘린다. 행은 표가 보여준다.
      // ★ 7c-2: 루트 블록(`r`)을 붙여 teamspace 를 읽는다(머리말).
      // ★ 7c-7: 워크스페이스 부모 루트의 종류(공용 · 내 개인 · 남의 개인)도 함께 읽는다 — 주인의 id 는 내보내지 않는다.
      // ★ 8c-3b: 데이터베이스의 아이콘은 블록의 `format` 이 아니라 `database.icon` 이다(0037 이 그 키를 페이지 행만 갖게 한다).
      `SELECT b.id, b.type, b.perm_scope_id, b.properties,
              CASE WHEN b.type = 'database' THEN d.icon ELSE b.format -> 'page_icon' END AS page_icon,
              b.ancestor_path, b.order_key,
              ARRAY(SELECT coalesce(ab.order_key, '') FROM unnest(b.ancestor_path) WITH ORDINALITY u(aid, n)
                      LEFT JOIN block ab ON ab.id = u.aid ORDER BY u.n) AS ancestor_order_keys,
              CASE WHEN r.parent_type = 'teamspace' THEN r.parent_id END AS teamspace_id,
              coalesce(t.visibility = 'open', false) AS teamspace_open,
              CASE WHEN r.parent_type <> 'workspace' THEN NULL
                   WHEN r.owner_user_id IS NULL THEN 'workspace'
                   WHEN r.owner_user_id = $3 THEN 'private_mine'
                   ELSE 'private_other' END AS root_kind
         FROM live_block b
         JOIN block r ON r.id = COALESCE(b.ancestor_path[1], b.id)
         LEFT JOIN teamspace t ON r.parent_type = 'teamspace' AND t.id = r.parent_id
         LEFT JOIN database d ON b.type = 'database' AND d.id = b.id
        WHERE ${PAGE_TREE_WHERE}
          ${sidebarFilter}
        ORDER BY b.order_key, b.id`,
      // $4 — 멤버가 될 수 있는 역할인가(게스트는 teamspace 멤버가 아니다 · `listMyTeamspaces` 와 같다). 'sidebar' 가 아니면 안 쓴다.
      sidebarOnly ? [ctx.workspaceId, scopes, ctx.userId, ctx.role !== 'guest'] : [ctx.workspaceId, scopes, ctx.userId],
    )
    // 서버의 문이 거부하는 노드는 거짓이다 — 페이지가 아닌 것(데이터베이스 아래는 표의 행) · 깊이 상한(`lockParent` 의 `too_deep`).
    // 잠금은 막지 않는다([보강] 잠금이 막는 것 ③ — 하위 페이지 만들기는 트리 연산).
    const rows = found.map((row) => ({
      ...row,
      can_add_child:
        row.type === 'page' && addScopes.has(row.perm_scope_id) && row.ancestor_path.length + 1 < MAX_TREE_DEPTH,
    }))
    // [보강 LB-2] 본문의 페이지 링크 — 같은 읽기 트랜잭션에서 한 번 더. 든 페이지는 위의 트리와 `source_page_id` 로 맞춘다(`buildPageTree`).
    const links =
      sidebarOnly && options.links === true
        ? await tx.query<LinkQueryRow>(PAGE_TREE_LINKS_SQL, [ctx.workspaceId, scopes])
        : []
    return { rows, links }
  })

  return buildPageTree(
    rows.map((row) => {
      return {
        id: row.id,
        kind: row.type === 'database' ? 'database' : 'page',
        title: titleOf(row.properties),
        icon: readPageIcon(row.page_icon),
        ancestorPath: row.ancestor_path,
        orderKey: row.order_key,
        ancestorOrderKeys: row.ancestor_order_keys,
        teamspaceId: row.teamspace_id,
        teamspaceOpen: row.teamspace_open,
        rootKind: row.root_kind,
        canAddChild: row.can_add_child,
      }
    }),
    links.map((row) => ({
      blockId: row.block_id,
      sourcePageId: row.source_page_id,
      orderKey: row.order_key,
      ancestorPath: row.ancestor_path,
      ancestorOrderKeys: row.ancestor_order_keys,
      target: {
        id: row.target_id,
        kind: row.target_type === 'database' ? 'database' : 'page',
        title: titleOf(row.properties),
        icon: readPageIcon(row.page_icon),
      },
    })),
  )
}

// 읽기는 관대하게 — 제목 하나가 망가졌다고 사이드바 전체가 500 이 되면 사용자가 어디로도 이동할 수 없다.
const titleOf = (properties: { title?: unknown } | null): string =>
  Array.isArray(properties?.title) ? toPlainText(properties.title as RichTextRun[]) : ''

type LinkQueryRow = {
  block_id: string
  source_page_id: string
  order_key: string
  ancestor_path: string[]
  ancestor_order_keys: string[]
  target_id: string
  target_type: string
  properties: { title?: unknown } | null
  page_icon: unknown
}
