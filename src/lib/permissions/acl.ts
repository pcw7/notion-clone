/**
 * 권한 부여 · 회수 · 상속 차단 — W6-b (F-06-01 / F-06-05 / F-06-07)
 *
 * 정본: 00-canonical-data-model.md §3.3 (`acl_entry` 규칙 A1~A4 · `block_acl_meta`
 *       불변식 P1~P4), §3.11 (`perm_scope_id` 재계산 트리거 5개, 상속 차단 알고리즘)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 절단은 **복사한 뒤에** 한다 (불변식 P1)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본의 경고 그대로: *"깨지면 '1명 제거'가 '전원 상실'이 된다."*
 *
 * 공유 패널에서 '상속됨' 주체 하나를 지우는 동작은 사실 두 가지 일이다 —
 * ① 지금까지 상속으로 받던 **모든** 주체를 이 노드에 그대로 복사하고
 * ② 상속을 끊은 다음
 * ③ 지목된 주체 하나를 지운다.
 *
 * ①을 빼먹고 ②만 하면 그 페이지는 아무에게도 안 보이는 페이지가 된다. 그래서
 * 이 파일 밖에서 `inherits_from_parent` 를 내리는 길을 만들지 않는다. DB 의
 * `ck_block_acl_materialized` 가 마지막 방어선이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * `perm_scope_id` 는 권한이 바뀔 때마다 서브트리째 다시 쓴다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본이 재계산 트리거를 정확히 4개로 못박았다 — ① 첫 `acl_entry` 삽입
 * ② 마지막 `acl_entry` 삭제 ③ `inherits_from_parent` 전이 ④ 서브트리 이동.
 * 이 파일이 ①②③ 을, `move-page.ts` 가 ④ 를 한다. (X-8 이 더했던 ⑤ `public_link.enabled`
 * 전이는 [정정 6a-1] 로 뺐다 — 공개는 판정 밖이라 스코프 경계를 만들지 않는다.)
 *
 * 서브트리를 통째로 덮어쓰지 않는다 — **옛 스코프를 따르던 노드만** 바꾼다.
 * 아래쪽에 따로 권한을 준 페이지가 있으면 그 스코프는 그대로 두어야 한다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { notifyInvited } from '../notification/fanout.ts'
import { mayInviteGuestsIn } from '../workspace/security-policy.ts'
import { can, grantCapabilities, isGrantableLevel, unionCaps, type Level } from './levels.ts'
import { accessRuleEntries, effectiveCaps, principalsOf, resolveCaps, type AclRow } from './effective.ts'

export type PrincipalRef =
  | { readonly type: 'user'; readonly id: string }
  | { readonly type: 'group'; readonly id: string }
  /** 그 teamspace 의 멤버 전원(7c-1) — 사람으로 받았든 그룹을 거쳐 받았든. */
  | { readonly type: 'teamspace'; readonly id: string }
  /** 전원은 하나뿐이라 id 가 없다 — 행의 `principal_id` 처럼 `null` 로 적어도 된다. */
  | { readonly type: 'workspace_everyone'; readonly id?: null }

export type AclFailure =
  | 'not_found'
  /** 권한을 바꿀 권한이 없다(manage_perm). */
  | 'forbidden'
  /** 마지막 관리자를 지우면 아무도 이 페이지를 고칠 수 없게 된다. */
  | 'would_orphan'
  /**
   * 이 워크스페이스의 사람(멤버 · 게스트) · 살아 있는 그룹 · teamspace 가 아니다 — 주면 아무에게도 닿지 않는 행이 남는다.
   * 사람은 7d-2 부터 묻는다: 워크스페이스 밖의 사람은 게스트 초대(`workspace/guest.ts`)로 들어온다.
   */
  | 'invalid_principal'
  /** 게스트에게 전체 권한을 주려 했다 — 게스트의 레벨은 편집까지다(7d-1 · 공유를 품으면 게스트가 게스트를 초대한다). */
  | 'guest_level'
  /** 워크스페이스 정책이 멤버의 게스트 공유를 막았다(`allow_member_invite_guests` · 6e-1) — 소유자 · 멤버 관리자만 게스트에게 준다. */
  | 'policy_disabled'
  /** 이 종류의 노드에 줄 수 없는 레벨이다(6f-1) — 페이지는 넷(view · comment · edit · full_access) · 데이터베이스는 여섯. */
  | 'invalid_level'

export type AclResult<T = void> =
  | ({ readonly ok: true } & (T extends void ? object : { readonly value: T }))
  | { readonly ok: false; readonly reason: AclFailure }

type NodeRow = { id: string; type: string; ancestor_path: string[]; perm_scope_id: string; parent_type: string; parent_id: string }

async function loadNode(tx: Tx, ctx: SessionContext, nodeId: string): Promise<NodeRow | null> {
  return loadNodeIn(tx, ctx.workspaceId, nodeId)
}

async function loadNodeIn(tx: Tx, workspaceId: string, nodeId: string): Promise<NodeRow | null> {
  return tx.queryMaybe<NodeRow>(
    // `type IN ('page','database')` — ACL 은 **블록 트리**에 걸리고
    // (`acl_entry.node_kind = 'block'`) 데이터베이스도 블록이다(C-3 · X-2).
    // W8-a 에서 풀페이지 데이터베이스를 만들면서 드러났다: `type='page'` 로
    // 좁혀 두면 표의 공유를 아예 관리할 수 없다(`stopInheriting` 이 not_found).
    //
    // 본문 블록(paragraph 등)은 여전히 제외한다 — 권한 경계는 페이지·데이터베이스
    // 단위이고, 문단마다 ACL 을 걸 수 있게 두면 `perm_scope_id` 재계산이
    // 본문 편집마다 일어난다.
    `SELECT id, type, ancestor_path, perm_scope_id, parent_type, parent_id
       FROM block WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database')`,
    [nodeId, workspaceId],
  )
}

/**
 * 공유 설정의 게이트 — **볼 수 없으면 `not_found`, 볼 수만 있으면 `forbidden`**(HANDOFF §3.2-18).
 *
 * 볼 수 없는 페이지에 403 을 주면 "그 id 의 페이지가 있다"를 알려 준다. W6-b 에서 만든 이 파일은 그 규칙(#75 에서 휴지통 ·
 * 이동에 세웠다)보다 먼저 생겨 줄곧 `forbidden` 하나로 답했다 — 7a 의 e2e 가 "그룹에서 빠진 사람은 404"를 기대하다 찾았다.
 */
async function gate(tx: Tx, ctx: SessionContext, nodeId: string, need: 'view' | 'manage_perm'): Promise<AclFailure | null> {
  const caps = await effectiveCaps(tx, ctx, nodeId)
  if (!can(caps, 'view')) return 'not_found'
  if (!can(caps, need)) return 'forbidden'
  return null
}

function principalColumns(principal: PrincipalRef): { type: string; id: string | null } {
  return principal.type === 'workspace_everyone'
    ? { type: 'workspace_everyone', id: null }
    : { type: principal.type, id: principal.id }
}

/**
 * 이 워크스페이스의 보관되지 않은 teamspace 인가. `FOR SHARE` 로 잡는다 — 그룹과 같은 이유(보관 · 지우기와 겹치지 않게).
 */
async function lockLiveTeamspace(tx: Tx, ctx: SessionContext, teamspaceId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM teamspace
      WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL
      FOR SHARE`,
    [teamspaceId, ctx.workspaceId],
  )
  return row !== null
}

/**
 * 이 노드가 속한 teamspace — 루트 블록(`ancestor_path[1]`, 없으면 자기)의 부모가 teamspace 면 그 id, 아니면 null.
 *
 * teamspace 는 `ancestor_path` 에 들어가지 않는다(판결문 C-9 · `effective.ts` `ChainRow`). 상속을 복사하거나 상속된
 * 것을 보여줄 때 조상 사슬의 끝에 이 노드를 붙인다 — 빠뜨리면 teamspace 페이지의 상속을 끊는 순간 **멤버 전원이
 * 접근을 잃는다**(불변식 P1).
 */
async function teamspaceOf(tx: Tx, node: NodeRow): Promise<string | null> {
  if (node.ancestor_path.length === 0) return node.parent_type === 'teamspace' ? node.parent_id : null
  const root = await tx.queryMaybe<{ parent_type: string; parent_id: string }>(
    `SELECT parent_type, parent_id FROM block WHERE id = $1`,
    [node.ancestor_path[0]],
  )
  return root?.parent_type === 'teamspace' ? root.parent_id : null
}

/**
 * 이 워크스페이스의 살아 있는 그룹인가. **`FOR SHARE` 로 잠근다** — 그룹 지우기(`dropGrantsOf`)가 그룹 행을
 * `FOR UPDATE` 로 잡은 뒤 그 그룹의 ACL 행을 모으므로, 부여가 먼저 끝나면 지우기가 그 행까지 보고 지우기가 먼저
 * 끝나면 부여가 지워진 그룹을 본다. 잠그지 않으면 지우기가 모은 **뒤에** 부여가 끼어들어 지운 그룹의 행이 남는다.
 */
async function lockLiveGroup(tx: Tx, ctx: SessionContext, groupId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM "group"
      WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
      FOR SHARE`,
    [groupId, ctx.workspaceId],
  )
  return row !== null
}

/**
 * 이 노드를 스코프 경계로 만들거나(또는 풀거나) 서브트리에 반영한다.
 *
 * @param from 지금 이 서브트리가 따르고 있는 스코프
 * @param to   앞으로 따라야 할 스코프
 */
async function rescope(tx: Tx, workspaceId: string, node: NodeRow, from: string, to: string): Promise<void> {
  if (from === to) return
  await tx.query(
    `UPDATE block
        SET perm_scope_id = $3
      WHERE workspace_id = $2
        AND (id = $1 OR ancestor_path @> ARRAY[$1]::uuid[])
        -- ★ 옛 스코프를 따르던 노드만. 아래쪽에 따로 권한을 준 페이지가 있으면
        --   그 스코프는 그대로 둔다.
        AND perm_scope_id = $4`,
    [node.id, workspaceId, to, from],
  )
}

/** 이 노드에 ACL 행이 있는가. 스코프 경계인지의 절반이다. */
async function hasEntries(tx: Tx, nodeId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM acl_entry WHERE node_kind = 'block' AND node_id = $1 LIMIT 1`,
    [nodeId],
  )
  return row !== null
}

async function isCut(tx: Tx, nodeId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ inherits_from_parent: boolean }>(
    `SELECT inherits_from_parent FROM block_acl_meta WHERE node_id = $1`,
    [nodeId],
  )
  return row !== null && !row.inherits_from_parent
}

/** 부모가 따르는 스코프. 상속을 다시 시작할 때 돌아갈 자리다. */
async function parentScope(tx: Tx, ctx: SessionContext, node: NodeRow): Promise<string> {
  return parentScopeIn(tx, ctx.workspaceId, node)
}

async function parentScopeIn(tx: Tx, workspaceId: string, node: NodeRow): Promise<string> {
  // teamspace 최상위의 부모는 그 teamspace 다 — 정본 §3.11 이 경계가 없는 노드의 스코프를 *"teamspace 루트"* 로 정했다.
  // 자기 자신으로 돌아가면 행이 하나도 없는 노드가 경계로 남아 목록(스코프)이 그 페이지를 잃는다.
  if (node.parent_type === 'teamspace') return node.parent_id
  const parent = await tx.queryMaybe<{ perm_scope_id: string }>(
    `SELECT perm_scope_id FROM block WHERE id = $1 AND workspace_id = $2`,
    [node.parent_id, workspaceId],
  )
  // 워크스페이스 직속 페이지는 돌아갈 상위 스코프가 없다 — 자기 자신이다.
  return parent?.perm_scope_id ?? node.id
}

// ── 부여 ──────────────────────────────────────────────────────────────

/**
 * 주체에게 레벨을 준다. 이미 있으면 레벨만 바꾼다.
 *
 * 규칙 A1 에 따라 `level='none'` 은 없다 — 회수는 `revokeAccess` 다.
 */
export async function grantAccess(
  ctx: SessionContext,
  pageId: string,
  principal: PrincipalRef,
  level: Level,
): Promise<AclResult> {
  // 공유 패널의 부여는 받는 사람에게 초대 알림을 보낸다(SN-1)
  return withTransaction((tx) => grantAccessIn(tx, ctx, pageId, principal, level, { invite: true }))
}

/**
 * 이 페이지의 공유를 바꿀 수 있는가 — **쓰지 않고 게이트만**(7d-1). 볼 수 없거나 없는 페이지면 `not_found`, 볼 수만 있으면
 * `forbidden`, 되면 null. 게스트 초대가 줄 사람이 없을 때(계정 없음) 부여를 쓰지 않고 이 답을 먼저 주려고 쓴다 — 공유할 수 없는
 * 사람이 이메일을 넣어 보며 계정이 있는지 알아내면 안 된다.
 */
export async function shareGateIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<'not_found' | 'forbidden' | null> {
  if ((await loadNode(tx, ctx, pageId)) === null) return 'not_found'
  return (await gate(tx, ctx, pageId, 'manage_perm')) as 'not_found' | 'forbidden' | null
}

/**
 * 이 사람이 이 워크스페이스의 사람인가(7d-2) — 멤버든 게스트든, 들어와 있거나(`active`) 잠시 멈춘(`suspended`) 사람. 초대만 받은
 * 사람 · 떠난 사람 · 처음 보는 사람은 아니다. 공유의 사용자 주체는 여기서 걸러진다 — 워크스페이스 밖의 사람에게 주는 길은
 * 게스트 초대 하나다(부여와 멤버십을 함께 쓴다).
 */
async function isPerson(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM workspace_member
      WHERE workspace_id = $1 AND user_id = $2 AND status IN ('active', 'suspended')
      FOR SHARE`,
    [workspaceId, userId],
  )
  return row !== null
}

/** 이 사람이 이 워크스페이스의 게스트인가(떠난 행은 게스트가 아니다 — 다시 들어오면 그때 역할이 정해진다). */
async function isGuest(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM workspace_member
      WHERE workspace_id = $1 AND user_id = $2 AND role = 'guest' AND status <> 'removed'`,
    [workspaceId, userId],
  )
  return row !== null
}

/**
 * `grantAccess` 의 몸 — 부르는 쪽의 트랜잭션에서. 게스트 초대(`workspace/guest.ts` · 7d-1)가 부여와 멤버십을 한 트랜잭션에
 * 쓰려고 부른다. 판정 게이트(`manage_perm`)는 여기 있으므로 부르는 쪽이 따로 묻지 않는다.
 *
 * **게스트에게는 전체 권한을 주지 않는다**(`guest_level`) — 전체 권한은 공유를 품어 게스트가 다른 게스트를 초대하게 된다.
 * 사람을 고르는 공유 패널과 이메일로 들이는 게스트 초대가 같은 규칙을 이 한 곳에서 받는다.
 *
 * **`options.invite`**(SN-1 · 정본 §3.8 [보강 SN-1]) — 사람 한 명에게 **새로** 주는 부여면 같은 트랜잭션에서 그 사람에게 `invite` 알림을 보낸다.
 * 나 자신 · 이 페이지에 이미 직접 행이 있던 사람(레벨 바꾸기) · 그룹 · 워크스페이스 전체 · 팀스페이스에는 보내지 않는다. 접근 요청의
 * 허락은 이 옵션을 켜지 않는다(이미 `access_granted` 가 간다 — 둘을 보내지 않는다).
 */
export async function grantAccessIn(
  tx: Tx,
  ctx: SessionContext,
  pageId: string,
  principal: PrincipalRef,
  level: Level,
  options: { readonly invite?: boolean } = {},
): Promise<AclResult> {
  {
    const node = await loadNode(tx, ctx, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const denied = await gate(tx, ctx, pageId, 'manage_perm')
    if (denied !== null) return { ok: false, reason: denied } as const
    // 부여는 노드의 종류가 정한다(6f-1 · 정본 [보강] 데이터베이스의 레벨 ③)
    if (!isGrantableLevel(node.type === 'database' ? 'database' : 'page', level)) return { ok: false, reason: 'invalid_level' } as const
    if (principal.type === 'group' && !(await lockLiveGroup(tx, ctx, principal.id))) {
      return { ok: false, reason: 'invalid_principal' } as const
    }
    if (principal.type === 'teamspace' && !(await lockLiveTeamspace(tx, ctx, principal.id))) {
      return { ok: false, reason: 'invalid_principal' } as const
    }
    if (principal.type === 'user' && !(await isPerson(tx, ctx.workspaceId, principal.id))) {
      return { ok: false, reason: 'invalid_principal' } as const
    }
    if (principal.type === 'user' && level === 'full_access' && (await isGuest(tx, ctx.workspaceId, principal.id))) {
      return { ok: false, reason: 'guest_level' } as const
    }
    // 보안 정책(6e-1 · 정본 [보강] 보안 정책 ②) — 게스트에게 주는 모든 길이 여기를 지난다(공유 패널 · 이메일 초대 · 접근 요청의 허락)
    if (principal.type === 'user' && (await isGuest(tx, ctx.workspaceId, principal.id)) && !(await mayInviteGuestsIn(tx, ctx))) {
      return { ok: false, reason: 'policy_disabled' } as const
    }

    const invited =
      options.invite === true && principal.type === 'user' && principal.id !== ctx.userId && !(await hasDirectEntryIn(tx, pageId, principal))
        ? principal.id
        : null
    await writeGrant(tx, ctx.workspaceId, node, principal, level, ctx.userId)
    await recordForContextIn(tx, ctx, 'page.permission_changed', {
      target: { type: 'page', id: pageId },
      metadata: { change: 'grant', principal: principalColumns(principal), level },
    })
    if (invited !== null) await notifyInvited(tx, ctx, { pageId, recipientId: invited, level })
    return { ok: true } as const
  }
}

/** 부여를 쓴다 — 행(있으면 레벨만) + 첫 행이면 스코프 경계. 게이트는 부르는 쪽이 지났다. */
async function writeGrant(
  tx: Tx,
  workspaceId: string,
  node: NodeRow,
  principal: PrincipalRef,
  level: Level,
  grantedBy: string | null,
): Promise<void> {
  const had = await hasEntries(tx, node.id)
  const p = principalColumns(principal)

  await tx.query(
    `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
     VALUES ($1, 'block', $2, $3, $4, $5, $6)
     ON CONFLICT (node_kind, node_id, principal_type, principal_id)
     DO UPDATE SET level = EXCLUDED.level, granted_by = EXCLUDED.granted_by, granted_at = now()`,
    [randomUUID(), node.id, p.type, p.id, level, grantedBy],
  )

  // 트리거 ①: 첫 ACL 삽입 → 이 노드가 스코프 경계가 된다.
  if (!had) await rescope(tx, workspaceId, node, node.perm_scope_id, node.id)
}

/**
 * 이 사람에게 이 노드에 **직접** 준 행이 이미 `level` 을 품는가 — capability 부분집합으로 묻는다(레벨을 정수로 비교하지 않는다 ·
 * A2). 부여를 대신 쓰는 길(접근 요청의 허락 · 대기 초대의 수락)이 **권한을 낮추지 않으려고** 묻는다.
 */
export async function directGrantCovers(tx: Tx, nodeId: string, userId: string, level: Level): Promise<boolean> {
  const direct = await tx.queryMaybe<{ level: string }>(
    `SELECT level FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1 AND principal_type = 'user' AND principal_id = $2`,
    [nodeId, userId],
  )
  const have = direct === null ? null : grantCapabilities(direct.level)
  const want = grantCapabilities(level)
  if (have === null || want === null) return false
  return unionCaps(have, want) === have
}

export type InviteGrantOutcome = 'granted' | 'covered' | 'not_found' | 'invalid_principal' | 'guest_level'

/**
 * 대기 초대를 받아들일 때의 부여(7g-1 · 정본 §3.3 게스트 ⑨) — **세션이 없다.** 받는 사람은 아직 이 워크스페이스의 세션이 없고,
 * 초대한 사람의 세션도 없다. 공유 게이트(`manage_perm`)는 초대할 때 초대한 사람의 세션으로 이미 지났고(A9), 그 사람이 **지금도**
 * 공유할 수 있는지는 부르는 쪽(`workspace/invite.ts`)이 다시 셌다 — 이 함수는 `grantAccessIn` 과 같은 쓰기만 한다.
 *
 * 같은 규칙을 지킨다: 살아 있는 페이지 · 데이터베이스만 · 받는 사람은 이 워크스페이스의 사람(`isPerson` — 부르는 쪽이 멤버십을
 * 먼저 쓴다) · 게스트에게 전체 권한은 없다(`guest_level` — 초대 표의 CHECK 이 이미 막았지만 이 한 곳의 규칙이다) · **권한을
 * 낮추지 않는다**(`directGrantCovers` 면 쓰지 않고 `covered`).
 */
export async function grantFromInviteIn(
  tx: Tx,
  workspaceId: string,
  pageId: string,
  userId: string,
  level: Level,
  grantedBy: string,
): Promise<InviteGrantOutcome> {
  return grantWithoutSessionIn(tx, workspaceId, pageId, userId, level, grantedBy)
}

/**
 * 폼 응답자의 부여(7b-4 · 정본 §3.6 끝 [보강] 폼 ⑫) — 워크스페이스 멤버만의 폼이 응답을 넣는 트랜잭션에서 그 응답 행에. **세션이 아니라
 * 폼이 준다** — 응답자는 세션이 있지만 이 행의 공유를 바꿀 수 없다. 자격은 그 폼의 칸(`respondent_access` — 데이터베이스의
 * `manage_perm` 이 정했다)이고, 그래서 `granted_by` 는 NULL 이다(사람이 준 것이 아니다). 대기 초대의 수락과 같은 규칙을 지난다.
 */
export async function grantToFormRespondentIn(
  tx: Tx,
  workspaceId: string,
  pageId: string,
  userId: string,
  level: Level,
): Promise<InviteGrantOutcome> {
  return grantWithoutSessionIn(tx, workspaceId, pageId, userId, level, null)
}

/** 세션 없는 부여의 몸 — 대기 초대의 수락 · 폼 응답자. 게이트는 부르는 쪽이 지났다(초대한 사람 · 폼의 칸). */
async function grantWithoutSessionIn(
  tx: Tx,
  workspaceId: string,
  pageId: string,
  userId: string,
  level: Level,
  grantedBy: string | null,
): Promise<InviteGrantOutcome> {
  const node = await tx.queryMaybe<NodeRow>(
    `SELECT id, type, ancestor_path, perm_scope_id, parent_type, parent_id
       FROM block WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'`,
    [pageId, workspaceId],
  )
  if (node === null) return 'not_found'
  if (!(await isPerson(tx, workspaceId, userId))) return 'invalid_principal'
  if (level === 'full_access' && (await isGuest(tx, workspaceId, userId))) return 'guest_level'
  if (await directGrantCovers(tx, pageId, userId, level)) return 'covered'
  await writeGrant(tx, workspaceId, node, { type: 'user', id: userId }, level, grantedBy)
  return 'granted'
}

/**
 * 주체의 권한을 회수한다(행 삭제 — 규칙 A1).
 *
 * **마지막 관리자는 지우지 않는다.** 지우면 그 페이지의 권한을 아무도 못 고치는
 * 상태가 되고, 되돌릴 방법이 DB 직접 수정밖에 없다. 정본에 명시된 규칙은 아니지만
 * 되돌릴 수 없는 상태를 만드는 조작은 막는다.
 */
export async function revokeAccess(
  ctx: SessionContext,
  pageId: string,
  principal: PrincipalRef,
): Promise<AclResult> {
  return withTransaction(async (tx) => {
    const node = await loadNode(tx, ctx, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const denied = await gate(tx, ctx, pageId, 'manage_perm')
    if (denied !== null) return { ok: false, reason: denied } as const

    return revokeAccessBodyIn(tx, ctx.workspaceId, node, principal, (metadata) =>
      recordForContextIn(tx, ctx, 'page.permission_changed', { target: { type: 'page', id: pageId }, metadata }),
    )
  })
}

/**
 * 회수의 몸 — **게이트는 부르는 쪽이 지났다**(일반 경로는 `manage_perm`, 관리자 콘텐츠 검색의 동작은 소유자의 허가 — CS-3).
 * 마지막 관리자 규칙 · 스코프 재계산 · 감사는 어느 쪽에서 불러도 같다(`audit` 가 감사 한 줄을 쌓는다 — 부르는 쪽이 metadata 를 덧붙인다).
 */
export async function revokeAccessBodyIn(
  tx: Tx,
  workspaceId: string,
  node: NodeRow,
  principal: PrincipalRef,
  audit: (metadata: Record<string, unknown>) => Promise<void>,
): Promise<AclResult> {
  const pageId = node.id
  const p = principalColumns(principal)
  const cut = await isCut(tx, pageId)

  if (cut && (await wouldOrphan(tx, pageId, p))) {
    return { ok: false, reason: 'would_orphan' } as const
  }

  await tx.query(
    `DELETE FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1
        AND principal_type = $2 AND principal_id IS NOT DISTINCT FROM $3`,
    [pageId, p.type, p.id],
  )

  // 트리거 ②: 마지막 ACL 삭제 → 경계가 아니게 된다(절단돼 있으면 여전히 경계다).
  if (!(await hasEntries(tx, pageId)) && !cut) {
    await rescope(tx, workspaceId, node, node.id, await parentScopeIn(tx, workspaceId, node))
  }

  await audit({ change: 'revoke', principal: p })
  return { ok: true } as const
}

/** 이 페이지에 **직접** 걸린 항목이 있는가 — 관리자 회수가 상속 항목을 거절하려고 먼저 묻는다(CS-3). */
export async function hasDirectEntryIn(tx: Tx, pageId: string, principal: PrincipalRef): Promise<boolean> {
  const p = principalColumns(principal)
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1 AND principal_type = $2 AND principal_id IS NOT DISTINCT FROM $3`,
    [pageId, p.type, p.id],
  )
  return row !== null
}

/** 관리자 경로가 쓰는 노드 읽기 — 이 워크스페이스의 페이지 · 데이터베이스(없으면 null). */
export { loadNodeIn as loadAclNodeIn }
export type { NodeRow as AclNodeRow }

/**
 * 이 행을 지우면 이 노드를 관리할 수 있는 사람이 아무도 안 남는가.
 *
 * 상속이 끊긴 노드에서만 묻는다 — 상속받는 노드는 조상에게 관리자가 있다.
 */
async function wouldOrphan(tx: Tx, nodeId: string, victim: { type: string; id: string | null }): Promise<boolean> {
  const rows = await tx.query<AclRow>(
    `SELECT node_id, principal_type, principal_id, level
       FROM acl_entry WHERE node_kind = 'block' AND node_id = $1`,
    [nodeId],
  )
  const remaining = rows.filter(
    (r) => !(r.principal_type === victim.type && (r.principal_id ?? null) === victim.id),
  )
  return !remaining.some((r) =>
    can(
      resolveCaps({
        chain: [nodeId],
        cutAt: new Set([nodeId]),
        entries: [r],
        principals: [{ type: r.principal_type, id: r.principal_id }],
      }),
      'manage_perm',
    ),
  )
}

// ── 상속 차단 ─────────────────────────────────────────────────────────

/**
 * 상속을 끊는다. **끊기 전에 지금까지 상속하던 것을 이 노드에 복사한다**(P1).
 *
 * 복사 대상은 "조상들이 주는 grant 의 합집합"이다. 주체별로 가장 관대한 레벨
 * 하나만 남긴다 — 같은 주체에 두 행을 만들 수 없고(UNIQUE), 그럴 이유도 없다.
 */
export async function stopInheriting(ctx: SessionContext, pageId: string): Promise<AclResult> {
  return withTransaction(async (tx) => {
    const node = await loadNode(tx, ctx, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const denied = await gate(tx, ctx, pageId, 'manage_perm')
    if (denied !== null) return { ok: false, reason: denied } as const
    if (await isCut(tx, pageId)) return { ok: true } as const

    // 조상(자기 자신 제외)의 모든 grant. 절단된 조상을 만나면 거기서 멈춘다.
    const ancestors = [...node.ancestor_path].reverse()
    const inherited = await inheritedGrants(tx, ancestors, await teamspaceOf(tx, node))

    // 그룹 주체는 **살아 있는 그룹만** 복사한다 — `grantAccessIn` 과 같은 `FOR SHARE`(PG-1). 잠그지 않으면 지우기가 그 그룹의 ACL 행을
    // 모은 뒤에 이 복사가 끼어들어 지운 그룹의 행이 남는다. 읽은 뒤에 지워졌으면 잠금이 기다렸다가 지운 그룹을 본다. 교착을 피해 id 순으로.
    const entries = [...inherited].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    for (const [key, level] of entries) {
      const [type, id] = key.split('\u0000')
      if (type === 'group' && !(await lockLiveGroup(tx, ctx, id))) continue
      await tx.query(
        `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
         VALUES ($1, 'block', $2, $3, $4, $5, $6)
         ON CONFLICT (node_kind, node_id, principal_type, principal_id) DO NOTHING`,
        [randomUUID(), pageId, type, id === '' ? null : id, level, ctx.userId],
      )
    }

    await tx.query(
      `INSERT INTO block_acl_meta (node_id, inherits_from_parent, materialized_at, updated_at)
       VALUES ($1, false, now(), now())
       ON CONFLICT (node_id)
       DO UPDATE SET inherits_from_parent = false, materialized_at = now(), updated_at = now()`,
      [pageId],
    )

    // 트리거 ③: 절단 → 경계가 된다.
    await rescope(tx, ctx.workspaceId, node, node.perm_scope_id, node.id)
    await recordForContextIn(tx, ctx, 'page.permission_changed', { target: { type: 'page', id: pageId }, metadata: { change: 'stop_inheriting' } })
    return { ok: true } as const
  })
}

/**
 * 조상 사슬이 주는 grant 를 주체별로 모은다.
 *
 * 레벨을 합치지 않고 **가장 관대한 것 하나**를 고른다. capability 합집합을 정확히
 * 표현하는 레벨이 없을 수 있어서(A2: 전순서가 아니다) 표현 가능한 값 중 고르는
 * 쪽이 정직하다 — 없는 레벨을 지어내지 않는다.
 */
async function inheritedGrants(
  tx: Tx,
  ancestors: string[],
  teamspaceId: string | null = null,
): Promise<Map<string, Level>> {
  const result = new Map<string, Level>()
  // teamspace 노드는 사슬의 맨 끝이다 — 끊긴 조상을 만나면 거기서 멈추므로 닿지 않는다.
  const chain = teamspaceId === null ? ancestors : [...ancestors, teamspaceId]
  if (chain.length === 0) return result

  // 차례로 낸다(TX-1).
  const acl = await
    tx.query<AclRow>(
      `SELECT node_id, principal_type, principal_id, level
         FROM acl_entry
        WHERE (node_kind = 'block' AND node_id = ANY($1::uuid[]))
           OR (node_kind = 'teamspace' AND node_id = $2)`,
      [ancestors, teamspaceId],
    )
  const cuts = await tx.query<{ node_id: string }>(
    `SELECT node_id FROM block_acl_meta
        WHERE node_id = ANY($1::uuid[]) AND inherits_from_parent = false`,
    [ancestors],
  )
    // 조상 행의 규칙 부여도 상속분이다 — 행 아래 페이지를 끊으면 그 순간의 것을 복사한다(P1 · 6f-2a ①). 끊는 노드 자신의 규칙 부여는
    // 조상이 아니므로 여기 오지 않는다 — 그 행을 끊어도 자기 규칙은 그대로 판정에 남는다(노드 로컬 · P4).
  const rules = await accessRuleEntries(tx, ancestors)
  const entries = [...acl, ...rules]
  const cutSet = new Set(cuts.map((c) => c.node_id))

  for (const nodeId of chain) {
    for (const row of entries.filter((e) => e.node_id === nodeId)) {
      const key = `${row.principal_type}\u0000${row.principal_id ?? ''}`
      const current = result.get(key)
      result.set(key, moreGenerous(current, row.level as Level))
    }
    if (cutSet.has(nodeId)) break
  }
  return result
}

/** capability 개수로 비교한다 — 레벨 이름을 크기로 보지 않는다(A2). */
function moreGenerous(a: Level | undefined, b: Level): Level {
  if (a === undefined) return b
  const caps = (level: Level): number => {
    const set = resolveCaps({
      chain: ['n'],
      cutAt: new Set(['n']),
      entries: [{ node_id: 'n', principal_type: 'user', principal_id: 'u', level }],
      principals: [{ type: 'user', id: 'u' }],
    })
    let bits = 0
    for (let i = 0; i < 16; i += 1) if (set & (1 << i)) bits += 1
    return bits
  }
  return caps(b) > caps(a) ? b : a
}

/**
 * 상속을 다시 받는다 (불변식 P3).
 *
 * ⚠ **정본과 다른 점**: 정본은 "inherits:=TRUE + **부모 유래 행 삭제**"라고 적지만,
 * `acl_entry` 에는 그 행이 어디서 왔는지 적는 자리가 없다(정본 스키마에도 없다).
 * 그래서 복사해 둔 행을 **지우지 않고 남긴다.** 결과의 차이는 "절단 시점에 있던
 * 권한을 계속 갖는다"이고, 잃는 쪽이 아니라 **남는 쪽**으로 기운다.
 *
 * 지우는 쪽을 택하면 provenance 컬럼이 필요하고, 그건 정본을 고치는 일이다(§7).
 */
export async function resumeInheriting(ctx: SessionContext, pageId: string): Promise<AclResult> {
  return withTransaction(async (tx) => {
    const node = await loadNode(tx, ctx, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const denied = await gate(tx, ctx, pageId, 'manage_perm')
    if (denied !== null) return { ok: false, reason: denied } as const

    await tx.query(
      `UPDATE block_acl_meta
          SET inherits_from_parent = true, materialized_at = NULL, updated_at = now()
        WHERE node_id = $1`,
      [pageId],
    )

    // 트리거 ③의 반대. 남은 ACL 이 없으면 경계가 아니게 된다.
    if (!(await hasEntries(tx, pageId))) {
      await rescope(tx, ctx.workspaceId, node, node.id, await parentScope(tx, ctx, node))
    }
    await recordForContextIn(tx, ctx, 'page.permission_changed', { target: { type: 'page', id: pageId }, metadata: { change: 'resume_inheriting' } })
    return { ok: true } as const
  })
}

// ── 주체가 사라질 때 ──────────────────────────────────────────────────

export type DropResult =
  | { readonly ok: true; readonly nodes: number }
  | { readonly ok: false; readonly reason: 'would_orphan'; readonly nodes: number }

/**
 * 한 주체의 부여를 워크스페이스 전체에서 거둔다 — 그룹을 지울 때(F-06-03 *"그 group principal 의 ACL 전부 캐스케이드
 * 삭제, 개인 직접 부여는 유지"*). 호출자의 트랜잭션에서 돈다.
 *
 * 노드의 권한(`manage_perm`)은 묻지 않는다 — 부르는 쪽이 워크스페이스 역할로 이미 물었다. 그룹을 지우는 사람은 그
 * 그룹이 받은 페이지를 볼 수 없어도 된다.
 *
 * 행을 지우는 것은 `revokeAccess` 와 같은 쓰기라 같은 두 규칙을 지킨다:
 *   - **관리할 사람이 남지 않는 노드가 하나라도 생기면 아무것도 지우지 않는다**(`would_orphan` · `nodes` 는 그런 노드의
 *     수). 상속을 끊은 노드의 유일한 관리자가 이 그룹이면, 지우는 순간 그 페이지의 권한을 아무도 못 고친다
 *   - 마지막 행이 사라진 노드는 경계가 아니게 된다(재계산 트리거 ②) — 부모의 스코프로 돌아간다. 안 돌려보내면 목록
 *     (스코프)과 판정(조상 사슬)은 여전히 같게 답하지만, 경계가 아닌 노드가 경계로 남는다
 *
 * @returns 행을 지운 노드의 수
 */
export async function dropGrantsOf(
  tx: Tx,
  ctx: SessionContext,
  // 그룹을 지울 때(7a)와 게스트를 뺄 때(7d-3 · `workspace/guest.ts` `removeGuest`) — 둘 다 "주체가 사라진다"이다.
  principal: { readonly type: 'group' | 'user'; readonly id: string },
): Promise<DropResult> {
  const p = principalColumns(principal)
  const rows = await tx.query<{ node_id: string }>(
    `SELECT a.node_id
       FROM acl_entry a
       JOIN block b ON b.id = a.node_id
      WHERE a.node_kind = 'block' AND a.principal_type = $1 AND a.principal_id = $2
        AND b.workspace_id = $3
      ORDER BY a.node_id
      FOR UPDATE OF a`,
    [p.type, p.id, ctx.workspaceId],
  )
  const nodeIds = rows.map((r) => r.node_id)

  let orphaned = 0
  for (const nodeId of nodeIds) {
    if ((await isCut(tx, nodeId)) && (await wouldOrphan(tx, nodeId, p))) orphaned += 1
  }
  if (orphaned > 0) return { ok: false, reason: 'would_orphan', nodes: orphaned }
  if (nodeIds.length === 0) return { ok: true, nodes: 0 }

  await tx.query(
    `DELETE FROM acl_entry
      WHERE node_kind = 'block' AND principal_type = $1 AND principal_id = $2 AND node_id = ANY($3::uuid[])`,
    [p.type, p.id, nodeIds],
  )

  // 트리거 ②. 순서는 상관없다 — `rescope` 는 "옛 스코프를 따르던 노드"만 옮기므로 조상과 자손이 함께 경계에서 풀려도
  // 어느 쪽을 먼저 옮기든 결과가 같다(자손을 먼저 옮기면 조상의 스코프로 갔다가 조상과 함께 한 번 더 간다).
  for (const nodeId of nodeIds) {
    if ((await hasEntries(tx, nodeId)) || (await isCut(tx, nodeId))) continue
    const node = await loadNode(tx, ctx, nodeId)
    if (node !== null) await rescope(tx, ctx.workspaceId, node, node.id, await parentScope(tx, ctx, node))
  }
  return { ok: true, nodes: nodeIds.length }
}

// ── 트리의 자리가 정하는 것 ──────────────────────────────────────────

/**
 * 권한 스코프의 경계인가 — ACL 행이 있거나 상속을 끊었다(정본 §3.11 `perm_scope_id` 의 정의. 공개 링크는 아직 없다).
 *
 * 경계인 노드는 어디로 옮겨도 자기가 스코프다(`block/move-page.ts` `relocateSubtree`). 호출자의 트랜잭션에서 읽는다.
 */
export async function isScopeBoundary(tx: Tx, nodeId: string): Promise<boolean> {
  return (await hasEntries(tx, nodeId)) || (await isCut(tx, nodeId))
}

/**
 * 최상위 노드가 워크스페이스에서 상속한다 — `workspace_everyone → full_access` 한 행.
 *
 * MVP 에는 teamspace 가 없어 최상위 노드의 상속 원천이 워크스페이스다. 그 상속을 데이터로 옮긴 것이 이 행이다(마이그레이션 0010 이
 * 백필했다 — "ACL 이 없는 노드는 아무도 못 보는 노드"다). 최상위에 **만들 때**(`createPage` · `createDatabase`)와 최상위로 **옮길 때**
 * (06 F-06-20 "이동 즉시 새 부모의 권한이 상속") 이 함수 하나를 부른다. 한때 옮길 때는 넣지 않아, 최상위로 꺼낸 페이지를 옮긴
 * 사람까지 아무도 못 봤다(HANDOFF §3.2-21).
 *
 *   - 상속을 끊은 노드는 받지 않는다 — 상속하지 않기로 한 노드다
 *   - 이미 `workspace_everyone` 행이 있으면 `full_access` 로 올린다. `full_access` 는 capability 전부라 상속분과 명시 부여의
 *     합집합이 곧 `full_access` 다
 *   - 최상위를 **떠날 때** 이 행을 지운다(`leaveWorkspaceRoot` — 7c-3). 최상위에서는 이 행이 곧 그 자리의 상속이다 — 올 때 이미
 *     있던 행을 `full_access` 로 올리는 것이 그 뜻이다
 */
export async function inheritFromWorkspace(tx: Tx, ctx: SessionContext, nodeId: string): Promise<void> {
  if (await isCut(tx, nodeId)) return
  await tx.query(
    `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
     VALUES ($1, 'block', $2, 'workspace_everyone', NULL, 'full_access', $3)
     ON CONFLICT (node_kind, node_id, principal_type, principal_id)
     DO UPDATE SET level = EXCLUDED.level WHERE acl_entry.level <> EXCLUDED.level`,
    [randomUUID(), nodeId, ctx.userId],
  )
}

/**
 * 최상위 노드가 워크스페이스 밖으로 간다 — `workspace_everyone` 행을 지운다(7c-3 · 06 F-06-20 *"이전 부모 기반 접근은 소멸"*).
 *
 * `inheritFromWorkspace` 의 짝이다. 최상위에서는 그 행이 워크스페이스에서 받는 상속이므로(올 때 이미 있던 행도 `full_access` 로
 * 올린다) 떠나면 거둔다 — 다른 페이지 밑으로 가면 그 부모에게서, teamspace 로 가면 그 teamspace 노드에게서 새로 물려받는다. 한때
 * 지우지 않아(명시 부여와 가를 출처 열이 없다며) 최상위 페이지를 비공개 페이지 밑으로 옮겨도 모두에게 열려 있었다(HANDOFF §7).
 *
 *   - 상속을 끊은 노드는 건드리지 않는다 — 그 행은 절단 시점의 자기 부여다(P2). `inheritFromWorkspace` 가 끊은 노드에 넣지 않는
 *     것과 같은 규칙이다
 *   - 다른 주체의 행(사람 · 그룹 · teamspace)은 명시 부여다 — 그대로 둔다(F-06-20 *"명시 ACL 은 유지"*)
 *   - 호출자가 최상위 노드인지 확인한다(`relocateSubtree` — `parent_type = 'workspace'` 인 노드가 떠날 때만 부른다)
 */
export async function leaveWorkspaceRoot(tx: Tx, nodeId: string): Promise<void> {
  if (await isCut(tx, nodeId)) return
  await tx.query(
    `DELETE FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1 AND principal_type = 'workspace_everyone'`,
    [nodeId],
  )
}

/**
 * 노드를 **개인 최상위(Private 루트 페이지)** 로 만든다 — 정본 §3.11 `move_to_private` 의 ACL 부분(7c-7).
 *
 * 노드 로컬의 행을 나 아닌 주체 전부 지우고, 나에게 full_access 를 둔다. "개인 페이지로" 는 **나만 보게 됩니다**라는
 * 뜻이므로 이 페이지에 따로 준 공유가 함께 걷힌다 — 정본 의사코드 그대로다. **하위의 명시 부여는 그대로 산다**(노드
 * 로컬만 지운다 · 상속 플래그도 건드리지 않는다).
 *
 * `isCut` 을 건너뛰지 않는 까닭: 끊은 노드의 행도 노드 로컬 부여이고, 정본이 "노드 로컬 ACL 재설정"이라고 적었다.
 */
export async function enterPrivateRoot(tx: Tx, ctx: SessionContext, nodeId: string): Promise<void> {
  await tx.query(
    `DELETE FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1
        AND NOT (principal_type = 'user' AND principal_id = $2)`,
    [nodeId, ctx.userId],
  )
  await tx.query(
    `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
     VALUES ($1, 'block', $2, 'user', $3, 'full_access', $3)
     ON CONFLICT (node_kind, node_id, principal_type, principal_id)
     DO UPDATE SET level = EXCLUDED.level WHERE acl_entry.level <> EXCLUDED.level`,
    [randomUUID(), nodeId, ctx.userId],
  )
}

/**
 * 개인 최상위를 떠난다 — `enterPrivateRoot` 의 짝(`leaveWorkspaceRoot` 와 같은 규칙 · §3.2-43).
 *
 * 개인 최상위에서 **주인의 full_access 행은 그 자리의 상속분**이다(만들 때 `enterPrivateRoot` 가 두고, 판정은 그 행
 * 하나로 "나만 본다"가 된다). 떠나면 거둔다 — 두면 상속분이 명시 부여로 둔갑해, 주인이 teamspace 에서 빠져도 그
 * 페이지를 계속 본다. 끊은 노드는 그대로 둔다(그 행은 절단 시점의 자기 부여다 — P2). **주인이 아닌** 주체의 행(따로
 * 준 공유)은 명시 부여이므로 건드리지 않는다.
 */
export async function leavePrivateRoot(tx: Tx, nodeId: string, ownerUserId: string): Promise<void> {
  if (await isCut(tx, nodeId)) return
  await tx.query(
    `DELETE FROM acl_entry
      WHERE node_kind = 'block' AND node_id = $1 AND principal_type = 'user' AND principal_id = $2`,
    [nodeId, ownerUserId],
  )
}

/**
 * 부모가 사라져 최상위로 되살린 노드는 되살린 사람만 본다 — 정본 B4 "복원 실행자의 Private 루트로 재부모화".
 *
 * MVP 에는 Private 루트가 없어 최상위에 두고, 정본 `move_to_private` 처럼 되살린 사람에게 `full_access` 를 준다. 워크스페이스에서
 * 상속시키지 않는다 — 그러면 비공개 부모 밑에 있던 페이지가 복원 한 번으로 워크스페이스 전체에 열린다.
 *
 * 이미 있는 명시 부여는 지우지 않는다. 정본 `move_to_private` 은 지우지만 되돌릴 수 없는 쪽이라, `resumeInheriting` 과 같이 남는
 * 쪽으로 기운다. 되살리려면 이미 `edit_content` 가 있었다(§3.2-18) — `full_access` 로 올리는 것은 정본의 Private 루트와 같다.
 */
export async function grantToRestorer(tx: Tx, ctx: SessionContext, nodeId: string): Promise<void> {
  await tx.query(
    `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
     VALUES ($1, 'block', $2, 'user', $3, 'full_access', $3)
     ON CONFLICT (node_kind, node_id, principal_type, principal_id)
     DO UPDATE SET level = EXCLUDED.level WHERE acl_entry.level <> EXCLUDED.level`,
    [randomUUID(), nodeId, ctx.userId],
  )
}

// ── 조회 ──────────────────────────────────────────────────────────────

export type AccessEntry = {
  readonly principalType: string
  readonly principalId: string | null
  readonly level: Level
  /** 이 노드에 직접 준 것인가, 조상에서 물려받은 것인가. */
  readonly inherited: boolean
}

/** 공유 패널이 보여줄 목록. 직접 준 것과 물려받은 것을 구분해 준다. */
export async function listAccess(
  ctx: SessionContext,
  pageId: string,
): Promise<AclResult<AccessEntry[]>> {
  return withTransaction(async (tx) => {
    const node = await loadNode(tx, ctx, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const denied = await gate(tx, ctx, pageId, 'view')
    if (denied !== null) return { ok: false, reason: denied } as const

    return { ok: true, value: await accessEntriesIn(tx, node) } as const
  })
}

/** 목록의 몸 — 게이트는 부르는 쪽이 지났다(일반 경로는 `view` · 관리자 콘텐츠 검색은 소유자의 허가 — CS-3). */
export async function accessEntriesIn(tx: Tx, node: NodeRow): Promise<AccessEntry[]> {
  const pageId = node.id
  const direct = await tx.query<AclRow>(
    `SELECT node_id, principal_type, principal_id, level
       FROM acl_entry WHERE node_kind = 'block' AND node_id = $1
       ORDER BY principal_type, principal_id`,
    [pageId],
  )
  const value: AccessEntry[] = direct.map((row) => ({
    principalType: row.principal_type,
    principalId: row.principal_id,
    level: row.level as Level,
    inherited: false,
  }))

  if (!(await isCut(tx, pageId))) {
    const inherited = await inheritedGrants(tx, [...node.ancestor_path].reverse(), await teamspaceOf(tx, node))
    for (const [key, level] of inherited) {
      const [type, id] = key.split('\u0000')
      const principalId = id === '' ? null : id
      if (value.some((v) => v.principalType === type && v.principalId === principalId)) continue
      value.push({ principalType: type, principalId, level, inherited: true })
    }
  }
  return value
}

export { principalsOf }
