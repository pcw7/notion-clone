/**
 * 유효 권한 `effective()` — W6-b (F-06-01 / F-06-07)
 *
 * 정본: 00-canonical-data-model.md §3.11 "유효 권한 effective()", §3.3 규칙 A1·A2·A9
 *
 * ──────────────────────────────────────────────────────────────────────
 * 0단계는 이미 지나 있다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본의 `effective()` 는 0단계(정책 게이트 · `can_enter_workspace`)로 시작한다.
 * 우리 코드에서 그 단계는 **`SessionContext` 를 발급하는 순간** 끝난다
 * (`resolveSessionContext`). 불변식 A9 가 "입력은 user_id 가 아니다"라고 못박은
 * 이유가 그것이고, 그래서 이 파일의 모든 함수는 `SessionContext` 를 받는다 —
 * 그 값을 갖고 있다는 것 자체가 0단계 통과의 증명이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 1단계는 "허용의 합집합"이다. deny 가 없다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 규칙 A1: `level='none'` 행은 존재하지 않는다. 회수는 행 삭제다. 그래서 판정은
 * **만나는 모든 grant 의 capability 를 OR** 하는 것뿐이고, 순서에 의존하지 않는다.
 * deny 를 넣는 순간 "어느 규칙이 이기는가"가 생기고 그 답은 문서에 안 적힌다.
 *
 * 규칙 A2: **정수 비교 금지.** `create` 는 `view` 를 포함하지 않으므로 레벨을
 * 크기로 비교하면 조용히 틀린다. 합치는 일은 `unionCaps`(capability 비트마스크 OR)
 * 가 한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 재귀 대신 조상 배열
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본은 `effective(S, parent(N))` 재귀로 적혀 있다. 우리는 `block.ancestor_path`
 * 가 이미 조상 목록이므로 **한 번의 질의로 노드+조상의 ACL 을 전부 읽고** 위로
 * 훑는다. 재귀 질의를 돌리면 깊이만큼 왕복이 생기고, 그 왕복이 페이지를 열 때마다
 * 일어난다.
 *
 * 절단(`inherits_from_parent = false`)을 만나면 **그 노드까지만** 센다.
 */

import { liveMemberSql } from '../auth/member-live.ts'
import type { SessionContext, WorkspaceRole } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { can, grantCapabilities, unionCaps, NO_CAPABILITIES, type CapSet, type Capability } from './levels.ts'
import { memoized } from './request-memo.ts'

/** ACL 행 중 판정에 필요한 것만. */
export type AclRow = {
  readonly node_id: string
  readonly principal_type: string
  readonly principal_id: string | null
  readonly level: string
}

export type Principal = { readonly type: string; readonly id: string | null }

/**
 * 이 세션이 가진 주체 집합 `P(U)`. 순수 함수다 — 그룹은 부르는 쪽이 읽어서 넘긴다(`principalsFor`).
 *
 * 정본:
 *   P(U) = {('user',U)} + {('group',g)} + {('teamspace',t)}
 *        + {('workspace_everyone',NULL) : U 가 role in (owner, membership_admin, member)}
 *
 * `('public',NULL)` 은 없다(정본 [정정 6a-1]) — 공개 링크는 판정의 항이 아니다. 링크를 아는 사람에게 주는 것이므로 여기 넣으면
 * 게시된 페이지가 모든 멤버 · 게스트의 사이드바 · 검색에 들어온다. 공개 경로는 `publish/public-access.ts` 가 따로 판정한다.
 *
 * teamspace(7c-1)는 그 teamspace 의 멤버에게 — 사람으로 받았든 그룹을 거쳐 받았든 — `('teamspace', t)` 로 들어온다.
 *
 * `guest` 와 `restricted_member` 는 `workspace_everyone` 에 **들어가지 않는다**.
 * 그들이 보는 것은 자기에게 직접 준 것뿐이다 — 손님을 초대했더니 워크스페이스
 * 전체가 보이는 사고가 정확히 이 한 줄에서 난다. `restricted_member` 는 그룹으로는
 * 받는다(G3 — 그것이 그들의 유일한 대량 부여 수단이다).
 *
 * ★ **게스트에게는 그룹 주체를 주지 않는다**(G2). 넣는 쪽은 DB 가 막지만(0027 `tg_group_member_guard`),
 *   멤버가 떠났다 게스트로 돌아오면 M1 이 남겨 둔 그룹 행이 살아 있는 채로 남는다 — 그 행을 믿으면 게스트가
 *   그룹이 받은 페이지를 전부 본다. 판정은 행이 틀려도 틀리지 않아야 한다.
 */
export function principalsOf(
  ctx: SessionContext,
  groupIds: readonly string[] = [],
  teamspaceIds: readonly string[] = [],
): Principal[] {
  return principalsOfMember(ctx, groupIds, teamspaceIds)
}

/**
 * `principalsOf` 의 몸 — 세션이 아니라 **멤버 한 사람**(id · 역할)으로 계산한다. 모듈 밖으로 내보내지 않는다.
 *
 * 판정(`principalsOf`)은 세션으로만 부른다(불변식 A9). 이 도우미를 따로 둔 까닭은 `viewersOf`(이동 미리보기 · 7c-13)가
 * **다른 사람들의** 주체 집합을 같은 규칙으로 세워야 해서다 — 규칙을 두 벌 두면 미리보기와 판정이 어긋난다.
 */
function principalsOfMember(
  member: { readonly userId: string; readonly role: WorkspaceRole },
  groupIds: readonly string[],
  teamspaceIds: readonly string[],
): Principal[] {
  const principals: Principal[] = [{ type: 'user', id: member.userId }]
  if (member.role !== 'guest') {
    for (const id of groupIds) principals.push({ type: 'group', id })
    // 게스트는 teamspace 멤버가 될 수 없다(F-06-04). 넣는 쪽은 DB 가 막고(0028 ①), 멤버였다 게스트가 된 사람의 남은
    // 행은 여기서 무시한다 — 그룹과 같은 이유다.
    for (const id of teamspaceIds) principals.push({ type: 'teamspace', id })
  }
  if (member.role === 'owner' || member.role === 'membership_admin' || member.role === 'member') {
    principals.push({ type: 'workspace_everyone', id: null })
  }
  // public 은 주체가 아니다(정본 [정정 6a-1]) — acl_entry 의 'public' 행은 DB 가 거부한다(0084 `ck_acl_no_public`).
  return principals
}

/**
 * 판정하는 트랜잭션 안에서 `P(U)` 를 읽는다 — 이 워크스페이스의 **살아 있는** 그룹 중 이 사람이 빠지지 않은 것.
 *
 * 세션을 발급할 때(`resolveSessionContext`) 읽어 두지 않는 이유: 협업 서버는 연결을 오래 들고 신호가 올 때마다
 * 다시 판정한다. 그룹이 컨텍스트에 박혀 있으면 그룹에서 빠진 사람의 연결이 **옛 그룹으로** 다시 판정된다.
 * 판정과 같은 스냅샷에서 읽으면 ACL 과 멤버십이 같은 시점의 사실이다.
 *
 * 화면 요청 하나 안에서는 처음 읽은 것을 다시 쓴다(`memoized` — 읽기 전용 트랜잭션 · `requirePageVisitor` 가 켠 ctx 만 · 10l-1).
 */
export async function principalsFor(tx: Tx, ctx: SessionContext): Promise<Principal[]> {
  return memoized(tx, ctx, 'principals', () => readPrincipals(tx, ctx))
}

async function readPrincipals(tx: Tx, ctx: SessionContext): Promise<Principal[]> {
  const groups = await tx.query<{ id: string }>(
    `SELECT g.id
       FROM group_member gm
       JOIN "group" g ON g.id = gm.group_id
      WHERE gm.user_id = $1 AND gm.removed_at IS NULL
        AND g.workspace_id = $2 AND g.deleted_at IS NULL`,
    [ctx.userId, ctx.workspaceId],
  )
  const groupIds = groups.map((g) => g.id)
  // teamspace 는 사람으로도, 그룹을 거쳐서도 멤버가 된다(정본 §3.3 `teamspace_member.principal_type`). 보관된
  // teamspace 는 주체가 아니다 — F-06-04 *"archive 시 모든 멤버의 사이드바에서 제거"*.
  const teamspaces = await tx.query<{ id: string }>(
    `SELECT DISTINCT t.id
       FROM teamspace_member tm
       JOIN teamspace t ON t.id = tm.teamspace_id
      WHERE t.workspace_id = $2 AND t.archived_at IS NULL AND tm.removed_at IS NULL
        AND ((tm.principal_type = 'user' AND tm.principal_id = $1)
          OR (tm.principal_type = 'group' AND tm.principal_id = ANY($3::uuid[])))`,
    [ctx.userId, ctx.workspaceId, groupIds],
  )
  return principalsOf(ctx, groupIds, teamspaces.map((t) => t.id))
}

function matches(row: AclRow, principals: readonly Principal[]): boolean {
  return principals.some(
    (p) => p.type === row.principal_type && (p.id ?? null) === (row.principal_id ?? null),
  )
}

export type ResolveInput = {
  /** 대상 노드부터 루트까지. `[node, parent, …, root]` 순서다. */
  readonly chain: readonly string[]
  /** `inherits_from_parent = false` 인 노드. 여기서 위로 올라가기를 멈춘다. */
  readonly cutAt: ReadonlySet<string>
  readonly entries: readonly AclRow[]
  readonly principals: readonly Principal[]
}

/**
 * 순수 판정. DB 를 모른다.
 *
 * @returns capability 비트마스크. 아무 grant 도 없으면 `NO_CAPABILITIES` —
 *          정본의 `'none'` 이다. **없는 것이 기본값**이고, 그래서 ACL 을 잃은
 *          노드는 "모두 보임"이 아니라 "아무도 못 봄"이 된다.
 */
export function resolveCaps(input: ResolveInput): CapSet {
  let caps: CapSet = NO_CAPABILITIES

  for (const nodeId of input.chain) {
    // 레벨의 뜻은 레벨이 정한다(6f-1 · 정본 §3.3 [보강] 데이터베이스의 레벨 ①) — page 매트릭스, 없으면 database 매트릭스. 그래서
    // 데이터베이스에 준 `edit_content` · `create` 가 판정에 들고(초판은 대상 종류를 page 로 고정해 조용히 무시했다), 상속으로 행에 그 능력
    // 그대로 내려가며, 행에서 상속을 끊어 복사한 그 레벨도 같은 능력이다(②). 어디에도 없는 레벨은 없는 부여다 — 뜻을 알 수 없는 부여로
    // 문을 열지 않는다(던지면 그 페이지를 아무도 못 여는 500 이 된다).
    //
    // teamspace 노드의 행(7c-1)도 같은 읽기다 — 그 행은 **그 아래 페이지가 물려받는 부여**다(정본 §3.3 [보강]). teamspace 자체의 관리
    // (설정 · 멤버)는 ACL 이 아니라 `teamspace_member.role` 이 정한다.
    for (const row of input.entries) {
      if (row.node_id !== nodeId || !matches(row, input.principals)) continue
      const granted = grantCapabilities(row.level)
      if (granted !== null) caps = unionCaps(caps, granted)
    }

    // 절단된 노드다. 이 위의 조상은 이 노드에 아무 영향도 주지 않는다(불변식 P2).
    if (input.cutAt.has(nodeId)) break
  }

  return caps
}

// ── DB 경로 ───────────────────────────────────────────────────────────

/**
 * 사슬을 세울 행 — 노드 · 조상 배열 · **루트 블록의 부모**.
 *
 * teamspace 는 트리 노드지만 `ancestor_path` 에 들어가지 않는다 — 판결문(C-9)의 `ancestor_path` 는 *"루트(비block parent
 * 직하)→parent 까지의 block id 배열"* 이다. 그래서 어느 노드의 teamspace 는 **루트 블록(`ancestor_path[1]`, 없으면 자기)의
 * 부모**로 읽는다(B8). 같은 질의에서 루트를 붙여 읽으므로 질의 수는 늘지 않는다.
 */
type ChainRow = {
  id: string
  ancestor_path: string[]
  root_parent_type: string
  root_parent_id: string
}

const CHAIN_COLUMNS = `b.id, b.ancestor_path, r.parent_type AS root_parent_type, r.parent_id AS root_parent_id`
const CHAIN_FROM = `block b JOIN block r ON r.id = COALESCE(b.ancestor_path[1], b.id)`

/** 자신부터 위로 — `[node, parent, …, root]`, 루트가 teamspace 아래면 그 teamspace 가 끝이다. */
function chainOf(row: ChainRow): { chain: string[]; teamspaceId: string | null } {
  const teamspaceId = row.root_parent_type === 'teamspace' ? row.root_parent_id : null
  // `ancestor_path` 는 루트부터 부모까지다. 우리는 자신부터 위로 훑으므로 뒤집는다.
  const blocks = [row.id, ...[...row.ancestor_path].reverse()]
  return { chain: teamspaceId === null ? blocks : [...blocks, teamspaceId], teamspaceId }
}

/**
 * 노드 하나의 유효 권한.
 *
 * 질의는 셋이다 — 노드의 조상 배열(+ 루트의 부모) · 그 사슬의 ACL · 그 사슬의 절단 플래그. 깊이와 무관하게 셋이다
 * (주체 집합을 읽는 질의는 따로다).
 */
export async function effectiveCaps(
  tx: Tx,
  ctx: SessionContext,
  nodeId: string,
): Promise<CapSet> {
  // 같은 요청이 같은 노드를 여러 번 묻는다(접근 · 잠금 · 기록 · 즐겨찾기 …) — 한 번만(10l-1 · `memoized`)
  return memoized(tx, ctx, `caps:${nodeId}`, async () => {
    const node = await tx.queryMaybe<ChainRow>(
      `SELECT ${CHAIN_COLUMNS} FROM ${CHAIN_FROM} WHERE b.id = $1 AND b.workspace_id = $2`,
      [nodeId, ctx.workspaceId],
    )
    if (node === null) return NO_CAPABILITIES
    const { chain, teamspaceId } = chainOf(node)
    return resolveChain(tx, await principalsFor(tx, ctx), chain, teamspaceId)
  })
}

/**
 * 노드 여럿의 유효 권한 — 노드마다 `effectiveCaps` 를 부른 것과 같은 답을 질의 한 벌로(PS-5). 없는 노드는 `NO_CAPABILITIES`. 요청 메모를
 * 지나지 않는다 — 쓰기 트랜잭션이 부른다.
 */
export async function effectiveCapsOf(tx: Tx, ctx: SessionContext, nodeIds: readonly string[]): Promise<ReadonlyMap<string, CapSet>> {
  const rows = await tx.query<ChainRow>(
    `SELECT ${CHAIN_COLUMNS} FROM ${CHAIN_FROM} WHERE b.id = ANY($1::uuid[]) AND b.workspace_id = $2`,
    [nodeIds, ctx.workspaceId],
  )
  const caps = new Map<string, CapSet>(nodeIds.map((id) => [id, NO_CAPABILITIES]))
  if (rows.length === 0) return caps
  const principals = await principalsFor(tx, ctx)
  const inputs = await chainInputsMany(tx, rows.map(chainOf))
  rows.forEach((row, i) => caps.set(row.id, resolveCaps({ ...inputs[i]!, principals })))
  return caps
}

/**
 * teamspace **자체**의 권한 — 그 최상위에 페이지를 둘 수 있는가(`create_child`) 같은 물음. 사슬은 teamspace 하나다.
 *
 * 이 워크스페이스의 보관되지 않은 teamspace 가 아니면 아무 권한도 없다(`NO_CAPABILITIES`) — 없는 것과 같다.
 */
export async function teamspaceCaps(tx: Tx, ctx: SessionContext, teamspaceId: string): Promise<CapSet> {
  return memoized(tx, ctx, `teamspace:${teamspaceId}`, async () => {
    const live = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM teamspace WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL`,
      [teamspaceId, ctx.workspaceId],
    )
    if (live === null) return NO_CAPABILITIES
    return resolveChain(tx, await principalsFor(tx, ctx), [teamspaceId], teamspaceId)
  })
}

async function resolveChain(
  tx: Tx,
  principals: readonly Principal[],
  chain: string[],
  teamspaceId: string | null,
): Promise<CapSet> {
  return resolveCaps({ ...(await chainInputs(tx, chain, teamspaceId)), principals })
}

type ChainInputs = { chain: string[]; cutAt: ReadonlySet<string>; entries: AclRow[] }

/** 사슬의 판정 입력 — 그 사슬의 ACL 행과 절단 플래그. 주체와 무관하므로 여러 사람을 한 번에 판정할 때 한 번만 읽는다. */
async function chainInputs(tx: Tx, chain: string[], teamspaceId: string | null): Promise<ChainInputs> {
  return (await chainInputsMany(tx, [{ chain, teamspaceId }]))[0]
}

/**
 * 사슬 여럿의 판정 입력을 **질의 셋으로 한 번에** 읽는다 — 사슬마다 셋씩 읽으면 스코프 수만큼 는다(`scopesWith` — 경계 노드 34개면 질의 102개 ·
 * 10l-1 측정). 합집합으로 읽고 사슬마다 자기 노드의 행만 가른다 — 사슬마다 따로 읽은 것과 같은 답이다.
 */
async function chainInputsMany(
  tx: Tx,
  items: readonly { readonly chain: string[]; readonly teamspaceId: string | null }[],
): Promise<ChainInputs[]> {
  if (items.length === 0) return []
  const rows = await readChainRows(tx, items)
  return items.map(({ chain }) => inputsOf(chain, rows))
}

/** 사슬들의 노드 전부에 걸린 행 — ACL 행 · 절단 · 규칙이 합성한 행. 스코프 판정은 이것으로 경계도 가른다(`readScopesWith`). */
type ChainRows = { acl: AclRow[]; cutSet: ReadonlySet<string>; rules: AclRow[] }

async function readChainRows(
  tx: Tx,
  items: readonly { readonly chain: string[]; readonly teamspaceId: string | null }[],
): Promise<ChainRows> {
  const nodeIds = [...new Set(items.flatMap((item) => item.chain))]
  const teamspaceIds = [...new Set(items.map((item) => item.teamspaceId).filter((id): id is string => id !== null))]
  // 한 트랜잭션의 쿼리는 차례로 낸다(TX-1 — 같은 클라이언트에 동시에 내면 pg 가 줄을 세울 뿐이고 pg 9 는 오류다).
  const acl = await
    // teamspace 노드의 행은 `node_kind` 가 다르다 — 블록 id 와 겹칠 일은 없지만 종류까지 맞춰 읽는다.
    //
    // **보관된 teamspace 의 행은 읽지 않는다**(7c-6). 멤버는 이미 잃는다 — `principalsFor` 가 보관된 teamspace 를 주체로
    // 주지 않는다. 그러나 owner 의 행은 `('user', id)` 라 주체가 늘 있어서, 여기서 걸러 주지 않으면 **owner 만 보관된
    // teamspace 의 페이지를 계속 본다.** 그러면 목록과 판정이 어긋난다 — 목록(`scopesWith`)은 보관된 teamspace 를
    // 스코프 후보에서 빼므로 사이드바 · 검색 · 멘션에는 안 나오는데 주소를 알면 열린다. 판정과 목록은 나란히 간다
    // (§3.3-107). 행은 그대로 두므로 복원하면 정확히 되돌아온다.
    tx.query<AclRow>(
      `SELECT node_id, principal_type, principal_id, level
         FROM acl_entry
        WHERE (node_kind = 'block' AND node_id = ANY($1::uuid[]))
           OR (node_kind = 'teamspace' AND node_id = ANY($2::uuid[])
               AND EXISTS (SELECT 1 FROM teamspace t WHERE t.id = acl_entry.node_id AND t.archived_at IS NULL))`,
      [nodeIds, teamspaceIds],
    )
  const cuts = await tx.query<{ node_id: string }>(
    `SELECT node_id FROM block_acl_meta
        WHERE node_id = ANY($1::uuid[]) AND inherits_from_parent = false`,
    [nodeIds],
  )
  const rules = await accessRuleEntries(tx, nodeIds)
  return { acl, cutSet: new Set(cuts.map((c) => c.node_id)), rules }
}

/**
 * 사슬마다 자기 노드의 행만 — 답을 바꾸지는 않는다(`resolveCaps` 가 사슬의 노드와 같은 행만 본다 · 반사실 C 가 통과했다). 사슬마다 합집합
 * 전체를 훑지 않게 하는 것이다(스코프 N × 전체 행). 순서는 사슬마다 따로 읽던 때와 같다(ACL 행 먼저 · 규칙 행 뒤).
 */
function inputsOf(chain: string[], rows: ChainRows): ChainInputs {
  const nodes = new Set(chain)
  return {
    chain,
    cutAt: new Set(chain.filter((id) => rows.cutSet.has(id))),
    entries: [...rows.acl.filter((row) => nodes.has(row.node_id)), ...rows.rules.filter((row) => nodes.has(row.node_id))],
  }
}

/**
 * 행 단위 접근 규칙이 이 노드들에 주는 부여 — **그 행 노드의 ACL 행으로 합성한다**(6f-2a · 정본 §3.3 끝 [보강] 행 단위 접근 규칙 ①).
 *
 * `created_by` 규칙이면 `('user', 그 행을 만든 사람, 레벨)`. 합성한 행의 주체는 그 행의 사람이라 **판정하는 주체와 무관하다** — 그래서
 * 사슬의 ACL 행과 같은 자리에 섞으면 판정(`resolveCaps`) · 여러 사람 판정(`membersWith`) · 관리자 찾기가 고치지 않고 읽는다. 노드
 * 로컬이다(P4) — 그 행이 끊겨도 자기 노드의 행이므로 남는다. 템플릿 행은 받지 않는다(R1).
 *
 * 사람 속성 규칙이면 그 행의 칸에 든 사람마다 한 줄(6g-3a · 같은 절 ③). 원천 속성이 지워졌으면(휴지통) 규칙은 남지만 주지 않는다 —
 * 되살리면 돌아온다. 칸의 id 는 쓸 때 이 워크스페이스의 사람인지 본 값이다(`peopleIssuesIn`) — 떠난 사람의 줄도 나오지만 그 사람은
 * 0단계 게이트(`can_enter_workspace`)를 못 넘어 세션 컨텍스트가 없다.
 */
export async function accessRuleEntries(tx: Tx, nodes: readonly string[]): Promise<AclRow[]> {
  if (nodes.length === 0) return []
  return tx.query<AclRow>(
    `SELECT p.id AS node_id, 'user' AS principal_type, b.created_by::text AS principal_id, r.level
       FROM page p
       JOIN block b ON b.id = p.id
       JOIN page_access_rule r ON r.data_source_id = p.data_source_id AND r.source_kind = 'created_by'
      WHERE p.id = ANY($1::uuid[]) AND p.is_template = false AND b.created_by IS NOT NULL
     UNION ALL
     SELECT p.id AS node_id, 'user' AS principal_type, person ->> 'id' AS principal_id, r.level
       FROM page p
       JOIN page_access_rule r ON r.data_source_id = p.data_source_id AND r.source_kind = 'person_property'
       JOIN property pr ON pr.id = r.source_property_id AND pr.deleted_at IS NULL
       JOIN page_property_value v ON v.page_id = p.id AND v.property_id = r.source_property_id
       CROSS JOIN LATERAL jsonb_array_elements(v.value -> 'people') AS person
      WHERE p.id = ANY($1::uuid[]) AND p.is_template = false AND jsonb_typeof(v.value -> 'people') = 'array'`,
    [nodes],
  )
}

/**
 * **이 사용자가 볼 수 있는 `perm_scope_id` 들.**
 *
 * 목록 질의(사이드바 · 휴지통 · 검색)는 노드마다 판정하지 않는다 —
 * 그러면 페이지 수만큼 질의가 생긴다. 정본이 검색에 대해 정한 모양
 * (`WHERE perm_scope_id = ANY(scopes)`)을 목록 전체에 쓴다.
 *
 * 성립하는 이유는 `perm_scope_id` 의 정의 자체다: *"N 자신 또는 가장 가까운 조상
 * 중 acl_entry 를 갖거나 절단된 노드"*. 즉 같은 스코프의 노드는 **정의상 권한이
 * 같다.** 스코프 노드의 수는 "권한을 따로 준 페이지"의 수라 보통 아주 적다.
 */
export async function readableScopes(tx: Tx, ctx: SessionContext): Promise<string[]> {
  return scopesWith(tx, ctx, ['view'])
}

/**
 * `required` capability 를 **전부** 가진 `perm_scope_id` 들 — `readableScopes` 의 일반형.
 *
 * 같은 스코프의 노드는 정의상 권한이 같으므로(위 머리말) "볼 수 있는 곳"뿐 아니라 "하위 페이지를 둘 수 있는 곳"도
 * 스코프로 거른다 — 이동 대상 목록(`searchMoveTargets`)이 쓴다.
 *
 * 스코프 후보는 둘이다 — 경계인 블록(행이 있거나 끊겼다), 그리고 **teamspace**. 정본 §3.11 이 경계가 없는 노드의
 * 스코프를 *"teamspace 루트"* 로 정했으므로 teamspace 최상위의 페이지는 따로 행이 없으면 `perm_scope_id` 가 그
 * teamspace id 다(블록 id 가 아니다).
 */
export async function scopesWith(
  tx: Tx,
  ctx: SessionContext,
  required: readonly Capability[],
): Promise<string[]> {
  // 화면 요청 하나가 같은 스코프 목록을 여덟 번 묻는다(사이드바 · 휴지통 · 최근 · 즐겨찾기 · 백링크 …) — 한 번만(10l-1)
  return memoized(tx, ctx, `scopes:${[...required].sort().join(',')}`, () => readScopesWith(tx, ctx, required))
}

/**
 * 스코프 후보의 사슬 — $1 워크스페이스의 블록이 가리키는 `perm_scope_id` 를 겹치지 않게([보강 SL-1]).
 *
 * `SELECT DISTINCT` 는 색인 항목을 **블록 수만큼** 센다(본문까지 20만 블록이면 화면마다 83 ~ 237ms 가 거듭됐다). 색인의 순서대로 값이 바뀌는
 * 자리로만 건너뛰며 읽는다 — 드는 것은 스코프 수에 비례한다(같은 자료에서 1ms · 스코프 657개에 2ms).
 */
export const SCOPE_CANDIDATES_SQL = `WITH RECURSIVE scope(id) AS (
    (SELECT s.perm_scope_id FROM block s WHERE s.workspace_id = $1 ORDER BY s.perm_scope_id LIMIT 1)
    UNION ALL
    SELECT (SELECT n.perm_scope_id FROM block n
             WHERE n.workspace_id = $1 AND n.perm_scope_id > scope.id
             ORDER BY n.perm_scope_id LIMIT 1)
      FROM scope WHERE scope.id IS NOT NULL
  )
  SELECT ${CHAIN_COLUMNS}, b.workspace_id
    FROM ${CHAIN_FROM}
   WHERE b.id IN (SELECT scope.id FROM scope WHERE scope.id IS NOT NULL)`

async function readScopesWith(tx: Tx, ctx: SessionContext, required: readonly Capability[]): Promise<string[]> {
  // 차례로 낸다(TX-1).
  const candidates = await
    // 후보는 **이 워크스페이스의 블록이 가리키는 스코프**다 — `perm_scope_id` 를 겹치지 않게(색인 `ix_block_perm_scope` 만 읽는다 ·
    // 10l-2). 블록마다 경계인지 묻던 질의(EXISTS 둘)는 절단 표를 통째로 해시하는 바닥 비용이 있었다. teamspace 를 가리키는 값은
    // 블록이 아니라 조인에서 빠진다.
    tx.query<ChainRow & { workspace_id: string }>(
      SCOPE_CANDIDATES_SQL,
      [ctx.workspaceId],
    )
  const teamspaces = await tx.query<{ id: string }>(
    `SELECT id FROM teamspace WHERE workspace_id = $1 AND archived_at IS NULL`,
    [ctx.workspaceId],
  )

  // 주체 집합은 한 번만 읽는다 — 스코프마다 읽으면 스코프 수만큼 질의가 는다. 사슬의 행도 한 번에(`readChainRows` · 10l-1).
  const principals = await principalsFor(tx, ctx)
  // 워크스페이스는 여기서 거른다 — SQL 에 `b.workspace_id = $1` 을 넣으면 플래너가 워크스페이스의 블록 전부를 훑는 모양으로 바꾼다
  // (블록 수에 비례). 스코프는 같은 워크스페이스의 블록만 가리키므로 늘 참이어야 하지만, 어긋난 행이 있어도 남의 노드를 스코프로 내지 않는다.
  const blocks = candidates
    .filter((candidate) => candidate.workspace_id === ctx.workspaceId)
    .map((candidate) => ({ id: candidate.id, ...chainOf(candidate) }))
  const items = [
    ...blocks,
    ...teamspaces.map((teamspace) => ({ id: teamspace.id, chain: [teamspace.id], teamspaceId: teamspace.id })),
  ]
  if (items.length === 0) return []
  const rows = await readChainRows(tx, items)
  // 블록 후보 중 **경계**만 스코프다 — ACL 행이 있거나 끊겼다(정본 §3.11 의 정의 · 지금까지의 질의와 같은 집합). 워크스페이스 직속
  // 페이지는 행이 없어도 자기 자신을 가리킨다(`acl.ts` 의 `parentScope`) — 그런 후보는 뺀다. 규칙이 합성한 행(`rules`)은 경계를 만들지
  // 않는다(경계는 ACL 행 · 절단뿐이다). 경계를 가르는 데 질의를 더 쓰지 않는다 — 사슬의 행에 후보 자신의 행이 이미 있다.
  // 지금은 이 거르기를 빼도 답이 같다(반사실 A · D 통과) — 경계가 아닌 후보의 사슬에는 행이 없어 판정이 아무 권한도 주지 않는다.
  // 그래도 남긴다: 스코프의 정의(§3.11)를 지켜 옛 질의와 **같은 집합**이게 하는 것이고, 판정에 행 밖의 길이 생기면 그때 드러난다.
  const aclNodes = new Set(rows.acl.map((row) => row.node_id))
  const isBoundary = (id: string) => aclNodes.has(id) || rows.cutSet.has(id)
  return items
    .filter((item, i) => {
      if (i < blocks.length && !isBoundary(item.id)) return false
      const caps = resolveCaps({ ...inputsOf(item.chain, rows), principals })
      return required.every((capability) => can(caps, capability))
    })
    .map((item) => item.id)
}

/** 트랜잭션 밖에서 쓰는 편의 함수. 읽기 전용이다. */
export async function canViewPage(ctx: SessionContext, pageId: string): Promise<boolean> {
  return withReadTransaction(async (tx) => can(await effectiveCaps(tx, ctx, pageId), 'view'))
}

/**
 * **이 노드들을 볼 수 있는 워크스페이스 멤버**(user id) — 노드마다. 이동 미리보기(7c-13 · F-06-20)가 쓴다. `membersWith` 의
 * `view` 판이다.
 */
export async function viewersOf(
  tx: Tx,
  workspaceId: string,
  nodeIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  return membersWith(tx, workspaceId, nodeIds, 'view')
}

/**
 * **이 노드들에서 `capability` 를 가진 워크스페이스 멤버**(user id) — 노드마다. `only` 를 주면 그 사람들만 센다.
 *
 * 쓰는 곳: 이동 미리보기(`viewersOf` · 7c-13) — 옮기면 누가 잃고 얻는가 · 접근 요청(7e-1) — 알림을 받을 관리자(`manage_perm`)와
 * 이미 볼 수 있게 된 요청한 사람(`view` — 목록에 세우지 않는다) · 게스트의 대기 초대(7g-1) — 받아들이는 순간 초대한 사람이 **지금도**
 * 공유할 수 있는가(`manage_perm` — 부여를 정한 것은 초대할 때 그 사람의 세션이었고, 이것은 그 결정을 좁히기만 한다).
 *
 * 판정이 아니다 — 누가 무엇을 할 수 있는지 **정하는** 곳은 여전히 세션을 받는 `effectiveCaps` 다(A9). 이것은 보여 주거나 받을
 * 사람을 고르려고 **같은 판정을 멤버마다 돌린** 것이다: 주체 집합은 `principalsOf` 와 같은 도우미로(`principalsOfMember`),
 * 결정은 같은 순수 함수로(`resolveCaps`) 한다. 규칙을 거꾸로 펼치는 코드(주체 → 사람)를 따로 두지 않는 까닭은 그것이 판정과
 * 어긋나기 때문이다 — `move-preview.db.test.ts` 가 세션으로 판정한 답과 같은지 본다.
 *
 * 세는 사람은 이 워크스페이스의 **활성** 멤버다(세션을 받을 수 있는 사람). 그룹 · teamspace 는 `principalsFor` 와 같은
 * 조건으로 읽는다(살아 있는 그룹 · 빠지지 않은 행 · 보관되지 않은 teamspace). 없는 노드는 빈 집합이다.
 */
export async function membersWith(
  tx: Tx,
  workspaceId: string,
  nodeIds: readonly string[],
  capability: Capability,
  only?: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(nodeIds.map((id) => [id, new Set<string>()]))
  if (nodeIds.length === 0 || only?.length === 0) return out

  // 차례로 낸다(TX-1).
  const members = await tx.query<{ user_id: string; role: WorkspaceRole }>(
    `SELECT user_id, role FROM workspace_member
        WHERE workspace_id = $1 AND ${liveMemberSql('')} AND ($2::uuid[] IS NULL OR user_id = ANY($2::uuid[]))`,
    [workspaceId, only ?? null],
  )
  const groupRows = await tx.query<{ user_id: string; group_id: string }>(
    `SELECT gm.user_id, g.id AS group_id
         FROM group_member gm
         JOIN "group" g ON g.id = gm.group_id
        WHERE g.workspace_id = $1 AND g.deleted_at IS NULL AND gm.removed_at IS NULL`,
    [workspaceId],
  )
  const teamspaceRows = await tx.query<{ principal_type: 'user' | 'group'; principal_id: string; teamspace_id: string }>(
    `SELECT tm.principal_type, tm.principal_id, t.id AS teamspace_id
         FROM teamspace_member tm
         JOIN teamspace t ON t.id = tm.teamspace_id
        WHERE t.workspace_id = $1 AND t.archived_at IS NULL AND tm.removed_at IS NULL`,
    [workspaceId],
  )
  const nodes = await tx.query<ChainRow>(
    `SELECT ${CHAIN_COLUMNS} FROM ${CHAIN_FROM} WHERE b.id = ANY($1::uuid[]) AND b.workspace_id = $2`,
    [nodeIds, workspaceId],
  )

  // 사람마다의 주체 집합 — `principalsFor` 와 같은 조건(그룹을 거친 teamspace 는 그 사람의 살아 있는 그룹으로).
  const groupsOf = new Map<string, string[]>()
  for (const r of groupRows) groupsOf.set(r.user_id, [...(groupsOf.get(r.user_id) ?? []), r.group_id])
  const principalsByUser = members.map((m) => {
    const groups = groupsOf.get(m.user_id) ?? []
    const teamspaces = new Set(
      teamspaceRows
        .filter((t) => (t.principal_type === 'user' ? t.principal_id === m.user_id : groups.includes(t.principal_id)))
        .map((t) => t.teamspace_id),
    )
    return { userId: m.user_id, principals: principalsOfMember({ userId: m.user_id, role: m.role }, groups, [...teamspaces]) }
  })

  for (const node of nodes) {
    const { chain, teamspaceId } = chainOf(node)
    const inputs = await chainInputs(tx, chain, teamspaceId)
    const seen = out.get(node.id) as Set<string>
    for (const { userId, principals } of principalsByUser) {
      if (can(resolveCaps({ ...inputs, principals }), capability)) seen.add(userId)
    }
  }
  return out
}

/**
 * 이 노드의 **이름이 걸린 관리자 후보** — 사슬(자신부터 위로 · 절단까지 · teamspace 노드 포함)에서 **사람에게 직접** 준 행 중
 * 공유(`manage_perm`)를 품은 레벨의 그 사람들. 접근 요청(7e-1)의 알림을 받을 사람을 고른다(정본 §3.3 [보강] 접근 요청 ⑤).
 *
 * 판정이 아니다 — 행이 있다고 지금 공유할 수 있는 것은 아니다(그 위에서 끊겼다 · 떠났다 …). 부르는 쪽이 `membersWith` 로
 * 지금 가진 사람만 남긴다. 그룹 · teamspace 멤버 전원 · `workspace_everyone` 행은 사람 이름이 아니므로 세지 않는다.
 */
export async function namedManagersOf(tx: Tx, workspaceId: string, nodeId: string): Promise<string[]> {
  const node = await tx.queryMaybe<ChainRow>(
    `SELECT ${CHAIN_COLUMNS} FROM ${CHAIN_FROM} WHERE b.id = $1 AND b.workspace_id = $2`,
    [nodeId, workspaceId],
  )
  if (node === null) return []
  const { chain, teamspaceId } = chainOf(node)
  const { cutAt, entries } = await chainInputs(tx, chain, teamspaceId)
  const named = new Set<string>()
  for (const id of chain) {
    for (const row of entries) {
      if (row.node_id !== id || row.principal_type !== 'user' || row.principal_id === null) continue
      const granted = grantCapabilities(row.level)
      if (granted !== null && can(granted, 'manage_perm')) named.add(row.principal_id)
    }
    if (cutAt.has(id)) break
  }
  return [...named]
}

/** 그룹 하나를 펼쳐 받는 사람 후보로 삼는 멤버 수의 상한(RQ-6) — 이보다 큰 그룹은 건너뛴다(정본 [보강 RQ-6] ②). */
export const APPROVER_GROUP_LIMIT = 50
/** 한 페이지에서 그룹 · teamspace 를 펼쳐 얻는 후보 전체의 상한(RQ-6) — 넘기게 되는 그룹은 건너뛴다(정본 [보강 RQ-6] ②). */
export const APPROVER_EXPANDED_LIMIT = 100

/**
 * `namedManagersOf` 가 세지 않는 **그룹 · teamspace 로 얻은** 관리자 후보(RQ-6 · 정본 §3.3 [보강 RQ-6]) — 사슬에서 그룹에 준 행 중
 * 공유(`manage_perm`)를 품은 레벨의 그 그룹의 활성 멤버 + 페이지가 teamspace 안이면 그 teamspace 의 owner(사람 · 그룹을 거친 owner).
 *
 * 후보일 뿐 판정이 아니다 — 부르는 쪽이 `membersWith` 로 지금 가진 사람만 남긴다. **큰 그룹은 펼치지 않는다**: 멤버가 `groupLimit` 을
 * 넘는 그룹은 건너뛰고, 펼친 후보 전체가 `totalLimit` 을 넘게 되는 그룹도 건너뛴다(작은 그룹부터 담는다 — 결정적). 워크스페이스
 * 주체(`workspace_everyone`)와 teamspace 멤버 전원의 행은 펼치지 않는다. 사람에게 직접 준 행은 `namedManagersOf` 가 센다.
 */
export async function groupManagersOf(
  tx: Tx,
  workspaceId: string,
  nodeId: string,
  limits: { readonly groupLimit?: number; readonly totalLimit?: number } = {},
): Promise<string[]> {
  const groupLimit = limits.groupLimit ?? APPROVER_GROUP_LIMIT
  const totalLimit = limits.totalLimit ?? APPROVER_EXPANDED_LIMIT
  const node = await tx.queryMaybe<ChainRow>(
    `SELECT ${CHAIN_COLUMNS} FROM ${CHAIN_FROM} WHERE b.id = $1 AND b.workspace_id = $2`,
    [nodeId, workspaceId],
  )
  if (node === null) return []
  const { chain, teamspaceId } = chainOf(node)
  const { cutAt, entries } = await chainInputs(tx, chain, teamspaceId)

  const groupIds = new Set<string>()
  const people = new Set<string>()
  for (const id of chain) {
    for (const row of entries) {
      if (row.node_id !== id || row.principal_type !== 'group' || row.principal_id === null) continue
      const granted = grantCapabilities(row.level)
      if (granted !== null && can(granted, 'manage_perm')) groupIds.add(row.principal_id)
    }
    if (cutAt.has(id)) break
  }
  if (teamspaceId !== null) {
    const owners = await tx.query<{ principal_type: 'user' | 'group'; principal_id: string }>(
      `SELECT tm.principal_type, tm.principal_id
         FROM teamspace_member tm
         JOIN teamspace t ON t.id = tm.teamspace_id
        WHERE t.id = $1 AND t.workspace_id = $2 AND t.archived_at IS NULL AND tm.removed_at IS NULL AND tm.role = 'owner'`,
      [teamspaceId, workspaceId],
    )
    for (const o of owners) (o.principal_type === 'user' ? people : groupIds).add(o.principal_id)
  }

  if (groupIds.size > 0) {
    const rows = await tx.query<{ group_id: string; user_id: string }>(
      `SELECT gm.group_id, gm.user_id
         FROM group_member gm
         JOIN "group" g ON g.id = gm.group_id
        WHERE g.workspace_id = $1 AND g.deleted_at IS NULL AND gm.removed_at IS NULL AND gm.group_id = ANY($2::uuid[])`,
      [workspaceId, [...groupIds]],
    )
    const byGroup = new Map<string, string[]>()
    for (const r of rows) byGroup.set(r.group_id, [...(byGroup.get(r.group_id) ?? []), r.user_id])
    const small = [...byGroup.entries()]
      .filter(([, users]) => users.length <= groupLimit)
      .sort((a, b) => a[1].length - b[1].length || (a[0] < b[0] ? -1 : 1))
    const expanded = new Set<string>()
    for (const [, users] of small) {
      const next = new Set([...expanded, ...users])
      if (next.size > totalLimit) continue
      for (const u of users) expanded.add(u)
    }
    for (const u of expanded) people.add(u)
  }
  return [...people]
}
