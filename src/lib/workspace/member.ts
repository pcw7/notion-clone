/**
 * 멤버 내보내기 · 역할 바꾸기 — 멤버 관리 10o-1 (F-06-02)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강] 멤버 내보내기 · 역할 바꾸기 — owner 를 지키고, M1 을 지킨다
 *
 *   · 누가: owner · membership_admin(`canManageMembers`). **관리 역할(owner · membership_admin)을 주거나 가진 사람은 owner 만
 *     건드린다**(①) — membership_admin 은 member ↔ restricted_member 와 그 둘의 내보내기만. 초대에도 같은 규칙이다(`invite.ts`)
 *   · 대상: 이 워크스페이스의 **활성 · 게스트 아닌** 사람. 게스트는 게스트의 길이 있다(`guest.ts` — 빼면 부여를 거둔다)
 *   · 활성 owner 는 늘 하나 이상(②) — 활성 owner 행을 **모두 잠그고** 센다. 두 owner 가 서로를 동시에 내리면 둘 다 "다른 owner 가
 *     있다" 를 보고 0 이 되기 때문이다. 잠그는 순서는 user_id 순(두 명령이 서로를 기다리지 않게) — 대상 행은 그 뒤에 잠근다.
 *     행위자의 역할도 트랜잭션 안에서 **다시 읽는다**(`actorRole`) — 세션의 역할은 앞선 명령이 이미 내린 낡은 값일 수 있다
 *   · teamspace 의 마지막 행동할 수 있는 owner 는 내보내지 않는다(③ · `lastOwnedTeamspaces` — 그룹 지우기와 같은 셈)
 *   · 내보내기는 M1 — `status='removed'` · `removed_at` 만 쓴다. 부여 · 그룹 · teamspace 멤버십은 거두지 않는다(30일 복원 · ④)
 *   · 역할만 바꾼다 — restricted 로 내려도 명시 멤버십은 남고, 멤버급으로 올리면 기본 teamspace 에 들어간다(⑤)
 *   · 게스트로 내리기는 이 명령이 아니다(⑥ · 다음 조각)
 *
 * 임시 멤버(TM-1 · 정본 §3.3 [보강 TM-1]) — 기한 정하기(`setMemberExpiry`) · 기한이 지난 사람 내보내기(`runMemberExpiry` — 스케줄러
 * `member_expiry`)도 여기 있다. 내보내는 몸은 같은 `retireIn` 이다.
 */

import { isLoginSession, loginSessionIdOf, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { recordAuditIn, recordForContextIn } from '../audit/audit.ts'
import { query } from '../db/pool.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { canHoldAdminRole } from '../auth/admin-caps.ts'
import { clearAdminRoleIn } from './admin-role.ts'
import { retireGuestIn } from './guest.ts'
import { DEFAULT_TEAMSPACE_ROLES, joinDefaultTeamspaces, lastOwnedTeamspaces } from './teamspace.ts'
// 누가 누구를 무엇으로 — 화면과 같은 함수(DB 없는 순수 모듈 · 정본 ⑧)
import { canManageMembers, isMemberRole, mayManage, type MemberRole } from './member-rules.ts'

export type MemberManageFailure =
  /** 멤버를 다룰 역할이 아니거나, owner 만 할 수 있는 일이다(①). 로그인 세션이 아닌 컨텍스트(위임 · API 토큰 — API-1 ②)도. */
  | 'forbidden'
  /** 이 워크스페이스의 활성 · 게스트 아닌 사람이 아니다 — 떠난 · 초대만 받은 · 멈춘 사람 · 게스트 · 모르는 사람. */
  | 'not_found'
  /** 멤버급 넷이 아닌 역할(게스트로 내리기는 이 명령이 아니다 · ⑥). */
  | 'invalid_role'
  /** 남는 활성 owner 가 없다(②). */
  | 'last_owner'
  /** 자기 자신을 내보낸다(②) — 나가기는 다른 길이다. */
  | 'self'
  /** 그 사람이 마지막 owner 인 teamspace 가 있다(③) — `teamspaces` 가 그 이름들이다. */
  | 'teamspace_last_owner'
  /** 게스트의 나가기(GL-1) — 부여를 거두면 관리할 사람이 남지 않는 페이지가 생긴다. */
  | 'would_orphan'
  /** 임시 멤버(TM-1)를 `member` 밖의 역할로 — 먼저 기한을 없앤다(`ck` — 임시는 member 만). */
  | 'temporary'
  /** 기한은 `member` 역할에만 정한다(TM-1). */
  | 'role_not_member'
  /** 기한이 ISO 시각이 아니거나, 지금보다 뒤 · 1년 안이 아니다(TM-1). */
  | 'invalid_expiry'

export type MemberManageResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: MemberManageFailure; readonly teamspaces?: readonly string[] }

const refuse = (reason: MemberManageFailure, teamspaces?: readonly string[]) =>
  ({ ok: false, reason, ...(teamspaces === undefined ? {} : { teamspaces }) }) as const

/** 활성 owner 를 모두 잠그고 그 id 를 돌려준다(②) — user_id 순. */
async function lockOwners(tx: Tx, workspaceId: string): Promise<string[]> {
  const rows = await tx.query<{ user_id: string }>(
    `SELECT user_id FROM workspace_member
      WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'
      ORDER BY user_id
      FOR UPDATE`,
    [workspaceId],
  )
  return rows.map((r) => r.user_id)
}

/**
 * 행위자의 **지금** 역할 — 세션의 역할(`ctx.role`)은 요청을 받을 때의 것이다. 바로 앞의 명령이 이 사람을 내렸다면 그 값은 낡았다 —
 * 두 owner 가 서로를 동시에 내리면 뒤의 것은 이미 owner 가 아닌 사람의 요청이다. 활성이 아니면 null.
 */
async function actorRole(tx: Tx, ctx: SessionContext): Promise<WorkspaceRole | null> {
  const row = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  return row?.role ?? null
}

/** 대상의 행 — 활성 · 게스트 아닌 사람이면 그 역할, 아니면 null. 잠근다. */
async function lockTarget(tx: Tx, workspaceId: string, userId: string): Promise<MemberRole | null> {
  const row = await tx.queryMaybe<{ role: string }>(
    `SELECT role FROM workspace_member
      WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'
      FOR UPDATE`,
    [workspaceId, userId],
  )
  return row !== null && isMemberRole(row.role) ? row.role : null
}

/** 멤버십이 바뀌었다 — 그 사람의 권한 세대와 워크스페이스의 `acl_epoch` 를 올린다(게스트 명령과 같다 · ⑦). */
async function membershipChanged(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  await tx.query(`UPDATE "user" SET perm_gen = perm_gen + 1 WHERE id = $1`, [userId])
  await tx.query(`UPDATE workspace SET acl_epoch = acl_epoch + 1 WHERE id = $1`, [workspaceId])
}

/**
 * 역할을 바꾼다(정본 ① ② ⑤). 같은 역할이면 아무것도 쓰지 않는다. `teamspaces` 는 멤버급으로 올라 들어간 기본 teamspace 수다.
 */
export async function changeMemberRole(
  ctx: SessionContext,
  userId: string,
  role: unknown,
): Promise<MemberManageResult<{ readonly from: MemberRole; readonly to: MemberRole; readonly teamspaces: number }>> {
  if (!isMemberRole(role)) return refuse('invalid_role')
  if (!isLoginSession(ctx) || !canManageMembers(ctx.role)) return refuse('forbidden')
  return withCommandTransaction(async (tx) => {
    const owners = await lockOwners(tx, ctx.workspaceId)
    const actor = await actorRole(tx, ctx)
    const from = await lockTarget(tx, ctx.workspaceId, userId)
    if (from === null) return refuse('not_found')
    if (actor === null || !mayManage(actor, from, role)) return refuse('forbidden')
    if (from === role) return { ok: true, value: { from, to: role, teamspaces: 0 } } as const
    if (from === 'owner' && owners.filter((id) => id !== userId).length === 0) return refuse('last_owner')
    // 임시 멤버(TM-1)는 member 만이다 — DB 의 CHECK 가 터지기 전에 말로 거부한다(대상 행은 위에서 잠갔다)
    if ((await expiryIn(tx, ctx.workspaceId, userId)) !== null) return refuse('temporary')

    // 관리 역할(AR-1)은 member · membership_admin 만 가진다(`ck_workspace_member_admin_role`) — 그 밖으로 내려가면 같은 문장에서 배정을 푼다
    if (!canHoldAdminRole(role)) await clearAdminRoleIn(tx, auditActorOf(ctx), userId, 'role_changed')
    await tx.query(`UPDATE workspace_member SET role = $3 WHERE workspace_id = $1 AND user_id = $2`, [ctx.workspaceId, userId, role])
    // ⑤ — 기본 teamspace 에 들지 않는 역할(restricted_member)에서 드는 역할로 오르면 들어간다. 내려갈 때는 멤버십을 그대로 둔다
    const joins = !DEFAULT_TEAMSPACE_ROLES.includes(from) && DEFAULT_TEAMSPACE_ROLES.includes(role)
    const teamspaces = joins ? await joinDefaultTeamspaces(tx, ctx.workspaceId, userId, role) : 0
    await membershipChanged(tx, ctx.workspaceId, userId)
    await recordForContextIn(tx, ctx, 'workspace.member_role_changed', { target: { type: 'user', id: userId }, metadata: { from, to: role } })
    return { ok: true, value: { from, to: role, teamspaces } } as const
  })
}

/** 그 멤버의 임시 기한 — 임시가 아니면 null. */
async function expiryIn(tx: Tx, workspaceId: string, userId: string): Promise<Date | null> {
  const row = await tx.queryMaybe<{ expires_at: Date | null }>(
    `SELECT expires_at FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  )
  return row?.expires_at ?? null
}

/** 시간대가 붙은 ISO 시각 — `null` 은 "임시를 푼다". 그 밖의 값이면 undefined. */
function parseExpiry(value: unknown): Date | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return undefined
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? undefined : at
}

/**
 * 임시 멤버의 기한을 정한다 · 바꾼다 · 없앤다(TM-1 · 정본 [보강 TM-1]) — 누가는 내보내기와 같고(자기 자신은 안 된다), 대상은 활성 `member`
 * 역할뿐이다. 값은 지금보다 뒤 · 1년 안(DB 의 `now()` 가 견준다) · `null` 이면 임시를 푼다. 같은 값이면 아무것도 쓰지 않는다. 열어 둔
 * 편집기는 멤버십 행의 트리거(0016)를 받은 협업 서버가 다시 판정해 새 기한으로 타이머를 건다(CR-1).
 */
export async function setMemberExpiry(
  ctx: SessionContext,
  userId: string,
  expiresAt: unknown,
): Promise<MemberManageResult<{ readonly expiresAt: string | null }>> {
  if (!isLoginSession(ctx) || !canManageMembers(ctx.role)) return refuse('forbidden')
  if (userId === ctx.userId) return refuse('self')
  const at = parseExpiry(expiresAt)
  if (at === undefined) return refuse('invalid_expiry')
  return withCommandTransaction(async (tx) => {
    await lockOwners(tx, ctx.workspaceId)
    const actor = await actorRole(tx, ctx)
    const role = await lockTarget(tx, ctx.workspaceId, userId)
    if (role === null) return refuse('not_found')
    if (actor === null || !mayManage(actor, role)) return refuse('forbidden')
    if (role !== 'member') return refuse('role_not_member')
    if (at !== null) {
      const { ok } = await tx.queryOne<{ ok: boolean }>(
        `SELECT $1::timestamptz > now() AND $1::timestamptz <= now() + interval '1 year' AS ok`,
        [at],
      )
      if (!ok) return refuse('invalid_expiry')
    }
    const before = await expiryIn(tx, ctx.workspaceId, userId)
    const value = at?.toISOString() ?? null
    if ((before?.toISOString() ?? null) === value) return { ok: true, value: { expiresAt: value } } as const
    await tx.query(`UPDATE workspace_member SET is_temporary = $3, expires_at = $4 WHERE workspace_id = $1 AND user_id = $2`, [
      ctx.workspaceId,
      userId,
      at !== null,
      at,
    ])
    await membershipChanged(tx, ctx.workspaceId, userId)
    // 새 감사 종류를 만들지 않는다 — 역할 변경에 기한의 앞뒤를 싣는다
    await recordForContextIn(tx, ctx, 'workspace.member_role_changed', {
      target: { type: 'user', id: userId },
      metadata: { from: role, to: role, expiresFrom: before?.toISOString() ?? null, expiresTo: value },
    })
    return { ok: true, value: { expiresAt: value } } as const
  })
}

/**
 * 기한이 지난 임시 멤버를 내보낸다(TM-1 · 스케줄러 `member_expiry` — 세션 없는 시스템 주체). 한 사람이 자기 트랜잭션이다 — 잠근 뒤
 * 기한을 다시 본다(그 사이에 늘렸으면 둔다). teamspace 의 마지막 owner 라 내보낼 수 없으면 그대로 둔다(문은 이미 닫혔다). 한 사람의
 * 실패는 훑기를 멈추지 않는다 — 던지지 않는다(던지면 잡이 물러나다 죽어 모두의 만료가 멈춘다). 지운 워크스페이스는 건드리지 않는다.
 *
 * @param now 이 판의 시각(스케줄러의 것 — 문은 DB 의 `now()` 로 따로 닫는다)
 * @param options.before 한 사람의 트랜잭션 앞에 부른다 — 시험이 겹침 · 실패를 만든다
 */
export async function runMemberExpiry(
  now: Date,
  options: { readonly before?: (member: { readonly workspaceId: string; readonly userId: string }) => Promise<void> } = {},
): Promise<{ readonly removed: number; readonly kept: number; readonly failed: number }> {
  // 한꺼번에 읽는다 — 내보내지 못하는 사람이 남아 있어 상한을 두면 뒤의 사람이 영영 밀린다
  const due = await query<{ workspace_id: string; user_id: string }>(
    `SELECT m.workspace_id, m.user_id FROM workspace_member m
       JOIN workspace w ON w.id = m.workspace_id AND w.deleted_at IS NULL
      WHERE m.is_temporary AND m.status = 'active' AND m.expires_at <= $1
      ORDER BY m.workspace_id, m.expires_at, m.user_id`,
    [now],
  )
  let removed = 0
  let kept = 0
  let failed = 0
  for (const { workspace_id: workspaceId, user_id: userId } of due) {
    try {
      await options.before?.({ workspaceId, userId })
      const result = await withCommandTransaction(async (tx) => {
        const owners = await lockOwners(tx, workspaceId)
        const row = await tx.queryMaybe<{ role: MemberRole }>(
          `SELECT role FROM workspace_member
            WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' AND is_temporary AND expires_at <= $3
            FOR UPDATE`,
          [workspaceId, userId, now],
        )
        if (row === null) return refuse('not_found')
        return retireIn(tx, { workspaceId, userId: null, sessionId: null }, userId, row.role, owners, { expired: true })
      })
      if (result.ok) removed += 1
      else kept += 1
    } catch (error) {
      failed += 1
      console.error(`[member_expiry] 내보내지 못했다 — workspace ${workspaceId} user ${userId}:`, error)
    }
  }
  return { removed, kept, failed }
}

/** 이 사람들 가운데 teamspace 의 마지막 owner 라 내보낼 수 없는 사람(TM-1 — 설정의 목록이 "소유자를 넘겨야" 를 말한다). */
export async function teamspaceBlockedMembers(workspaceId: string, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  return withReadTransaction(async (tx) => {
    const blocked = new Set<string>()
    for (const userId of userIds) {
      if ((await lastOwnedTeamspaces(tx, workspaceId, { type: 'user', id: userId })).length > 0) blocked.add(userId)
    }
    return blocked
  })
}

/**
 * 워크스페이스에서 내보낸다(정본 ① ② ③ ④) — M1: `status='removed'` · `removed_at` 만. 부여 · 그룹 · teamspace 멤버십은 남아 30일 안에
 * 다시 들어오면 돌아오고, 그동안은 0단계 게이트가 쓰지 못하게 한다. 열어 둔 편집기는 멤버십 행의 트리거(0016)가 협업 서버에 알려 닫힌다.
 */
export async function removeMember(
  ctx: SessionContext,
  userId: string,
): Promise<MemberManageResult<{ readonly role: MemberRole }>> {
  if (!isLoginSession(ctx) || !canManageMembers(ctx.role)) return refuse('forbidden')
  if (userId === ctx.userId) return refuse('self')
  return withCommandTransaction(async (tx) => {
    const owners = await lockOwners(tx, ctx.workspaceId)
    const actor = await actorRole(tx, ctx)
    const role = await lockTarget(tx, ctx.workspaceId, userId)
    if (role === null) return refuse('not_found')
    if (actor === null || !mayManage(actor, role)) return refuse('forbidden')
    return retireIn(tx, auditActorOf(ctx), userId, role, owners, {})
  })
}

/**
 * 스스로 나간다(정본 ⑨ · 14 F-14-10 *"Leave workspace"*) — 내보내기와 같은 몸(`retireIn`)이다: 마지막 활성 owner · teamspace 의 마지막
 * 행동할 수 있는 owner 는 나가지 못하고, M1 이다. **게스트**(GL-1)는 게스트 내보내기의 몸(`retireGuestIn`) — 받은 부여를 모두 거둔다.
 * 이미 나간 사람은 `not_found`. 감사 로그에 `left: true`.
 */
export async function leaveWorkspace(ctx: SessionContext): Promise<MemberManageResult<{ readonly role: MemberRole | 'guest' }>> {
  if (!isLoginSession(ctx)) return refuse('forbidden')
  return withCommandTransaction(async (tx) => {
    // 게스트인지는 세션의 역할이 아니라 지금의 행으로 가른다(그 사이에 멤버로 올랐을 수 있다)
    const guest = await retireGuestIn(tx, ctx, ctx.userId, { left: true })
    if (guest.ok) return { ok: true, value: { role: 'guest' } } as const
    // 게스트는 관리자를 가질 수 없어 `would_orphan` 은 옛 데이터에서만 난다
    if (guest.reason === 'would_orphan') return refuse('would_orphan')
    const owners = await lockOwners(tx, ctx.workspaceId)
    const role = await lockTarget(tx, ctx.workspaceId, ctx.userId)
    if (role === null) return refuse('not_found')
    return retireIn(tx, auditActorOf(ctx), ctx.userId, role, owners, { left: true })
  })
}

/** 감사에 남길 행위자 — 세션이 있으면 그 세션(IP), 계정 삭제처럼 세션 밖이면 null. 기한 만료(TM-1)는 행위자도 없다. */
export type RetireActor = { readonly workspaceId: string; readonly userId: string | null; readonly sessionId: string | null }

const auditActorOf = (ctx: SessionContext): RetireActor => ({
  workspaceId: ctx.workspaceId,
  userId: ctx.userId,
  sessionId: loginSessionIdOf(ctx),
})

/**
 * 나가지(내보내지) 못하게 하는 까닭 — 남는 활성 owner 가 없다(②) · 그 사람이 마지막 owner 인 teamspace 가 있다(③). 없으면 null.
 * 나가기 · 내보내기 · 계정 삭제 미리보기가 **같은 판정**을 쓴다. `owners` 는 활성 owner 의 id(잠갔든 아니든).
 */
export async function leaveBlocker(
  tx: Tx,
  workspaceId: string,
  userId: string,
  role: string,
  owners: readonly string[],
): Promise<{ readonly reason: 'last_owner' } | { readonly reason: 'teamspace_last_owner'; readonly teamspaces: readonly string[] } | null> {
  if (role === 'owner' && owners.filter((id) => id !== userId).length === 0) return { reason: 'last_owner' }
  const orphaned = await lastOwnedTeamspaces(tx, workspaceId, { type: 'user', id: userId })
  if (orphaned.length > 0) return { reason: 'teamspace_last_owner', teamspaces: orphaned.map((t) => t.name) }
  return null
}

/**
 * 계정 삭제의 나가기(AD-2 ②) — `leaveWorkspace` 와 같은 몸을 부른 쪽의 트랜잭션 안에서 돈다. 세션 밖이라 감사의 IP 는 비운다.
 * 게스트는 `lockTarget` 이 모르는 사람이므로 멤버 행만 닫는다(부여는 그 사람이 지워지면 쓸 곳이 없다).
 */
export async function leaveWorkspaceForAccountIn(tx: Tx, workspaceId: string, userId: string): Promise<MemberManageResult<{ readonly role: string }>> {
  const owners = await lockOwners(tx, workspaceId)
  const actor: RetireActor = { workspaceId, userId, sessionId: null }
  const role = await lockTarget(tx, workspaceId, userId)
  if (role !== null) return retireIn(tx, actor, userId, role, owners, { left: true })
  const guest = await tx.queryMaybe<{ role: string }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
    [workspaceId, userId],
  )
  if (guest === null) return refuse('not_found')
  await tx.query(`UPDATE workspace_member SET status = 'removed', removed_at = now() WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userId])
  await membershipChanged(tx, workspaceId, userId)
  await recordAuditIn(tx, { type: 'workspace.member_removed', workspaceId, actorUserId: userId, target: { type: 'user', id: userId }, metadata: { role: guest.role, left: true } })
  return { ok: true, value: { role: guest.role } } as const
}

/**
 * 내보내기와 나가기의 몸(정본 ② ③ ④ ⑦ ⑨) — 남는 활성 owner · teamspace 의 마지막 owner 를 묻고, M1(`status='removed'` · `removed_at` 만)
 * 으로 쓰고, 권한 세대 · `acl_epoch` · 감사 로그. `owners` 는 부르는 쪽이 잠근 활성 owner 다.
 */
async function retireIn(
  tx: Tx,
  actor: RetireActor,
  userId: string,
  role: MemberRole,
  owners: readonly string[],
  extra: { readonly left?: true; readonly expired?: true },
): Promise<MemberManageResult<{ readonly role: MemberRole }>> {
  const blocked = await leaveBlocker(tx, actor.workspaceId, userId, role, owners)
  if (blocked !== null) return refuse(blocked.reason, blocked.reason === 'teamspace_last_owner' ? blocked.teamspaces : undefined)

  // 관리 역할(AR-1) — 내보내면(스스로 나가도) 배정을 푼다. 30일 안에 돌아와도 되살리지 않는다(권한은 새로 준다)
  await clearAdminRoleIn(tx, actor, userId, extra.left === true ? 'left' : 'removed')
  await tx.query(
    `UPDATE workspace_member SET status = 'removed', removed_at = now() WHERE workspace_id = $1 AND user_id = $2`,
    [actor.workspaceId, userId],
  )
  await membershipChanged(tx, actor.workspaceId, userId)
  await recordAuditIn(tx, {
    type: 'workspace.member_removed',
    workspaceId: actor.workspaceId,
    actorUserId: actor.userId,
    sessionId: actor.sessionId,
    target: { type: 'user', id: userId },
    metadata: { role, ...extra },
  })
  return { ok: true, value: { role } } as const
}
