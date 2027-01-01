/**
 * 관리 역할 — 만들기 · 고치기 · 지우기 · 목록 · 멤버에게 주기 · 거두기 (80번 트랙 AR-1 · F-17-13)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 AR-1] · 마이그레이션 0192
 *
 *   · 누가: **owner 의 로그인 세션만**(위임 · 개인 토큰 · 멤버 관리자는 `forbidden`) — 스스로 권한을 올리는 길을 만들지 않는다. owner 의 역할은
 *     트랜잭션 안에서 다시 읽는다(세션의 역할은 낡았을 수 있다).
 *   · 요금제: `admin.custom_roles`(Enterprise 만) — 아니면 `plan_required`. 순서는 `forbidden` → `plan_required`(감사 로그와 같다).
 *     요금제가 내려가도 정의 · 배정은 남는다 — 효력만 `resolveSessionContext` 가 읽을 때 끈다.
 *   · 권한은 넷의 부분집합(`admin-caps.ts`) · 조치는 열람을 함께. DB 의 CHECK 가 같은 규칙으로 막는다.
 *   · 받을 수 있는 사람: 활성 · 역할이 member · membership_admin 인 멤버(`canHoldAdminRole`). 강등 · 내보내기는 `clearAdminRoleIn` 이 같은 트랜잭션에서 푼다.
 *   · 이름은 워크스페이스 안에서 대소문자를 무시하고 유일하다 — 이름을 정하는 명령은 워크스페이스 단위의 어드바이저리 잠금으로 줄을 세운다.
 *   · 감사: `admin_role.created | updated | deleted | assigned | revoked` — 명령과 같은 트랜잭션. 트랜잭션 안에서 `Promise.all` 을 쓰지 않는다.
 */

import { isLoginSession, loginSessionIdOf, type SessionContext } from '../auth/session-context.ts'
import { canHoldAdminRole, isValidAdminCapSet, normalizeAdminCaps, type AdminCap } from '../auth/admin-caps.ts'
import { recordAuditIn, recordForContextIn } from '../audit/audit.ts'
import { entitlement } from '../billing/entitlement.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'

/** 워크스페이스마다 만들 수 있는 역할의 수 — 권한이 넷뿐이라 부분집합이 15 가지이므로 넉넉한 상한이다. */
export const ADMIN_ROLE_MAX = 50
export const ADMIN_ROLE_NAME_MAX = 100

export type AdminRoleFailure =
  /** owner 의 로그인 세션이 아니다(멤버 관리자 · 멤버 · 위임 · 개인 토큰). */
  | 'forbidden'
  /** 요금제가 관리 역할을 쓰게 하지 않는다(`admin.custom_roles` — Enterprise 만). */
  | 'plan_required'
  /** 이 워크스페이스의 역할 · 활성 멤버가 아니다(다른 워크스페이스의 id · 모양이 틀린 id 도). */
  | 'not_found'
  /** 이름이 비었거나 100자를 넘거나 앞뒤에 공백이 있다 · 글이 아니다. */
  | 'invalid_name'
  /** 권한 목록이 틀렸다 — 비었다 · 모르는 권한 · 중복 · 조치만(열람 없음). */
  | 'invalid_caps'
  /** 같은 이름(대소문자 무시)의 역할이 이미 있다. */
  | 'name_taken'
  /** 역할 수가 상한이다(`ADMIN_ROLE_MAX`). */
  | 'limit_reached'
  /** 관리 역할을 받을 수 없는 사람이다 — owner · 제한된 멤버 · 게스트(활성 멤버이긴 하다). */
  | 'not_assignable'

export type AdminRoleResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: AdminRoleFailure }

const refuse = (reason: AdminRoleFailure) => ({ ok: false, reason }) as const

export type AdminRole = {
  readonly id: string
  readonly name: string
  readonly caps: readonly AdminCap[]
  readonly createdAt: string
  readonly updatedAt: string
  /** 이 역할을 받은 활성 멤버 수. */
  readonly memberCount: number
}

type RoleRow = { id: string; name: string; caps: string[]; created_at: Date; updated_at: Date }

const toRole = (row: RoleRow, memberCount: number): AdminRole => ({
  id: row.id,
  name: row.name,
  caps: normalizeAdminCaps(row.caps),
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
  memberCount,
})

// ── 문 ────────────────────────────────────────────────────────────────

/** 명령 앞의 사람 문(트랜잭션 밖) — owner 의 로그인 세션. 요금제는 트랜잭션 안에서 다시 묻는다. */
const isOwnerSession = (ctx: SessionContext): boolean => ctx.role === 'owner' && isLoginSession(ctx)

/**
 * 관리 역할을 만들고 · 주고 · 거둘 수 있는 사람인가(AR-2) — 설정의 패널 · 멤버 목록의 고르개가 서는지 정한다. 명령의 사람 문과 **같은 판정**이다
 * (요금제는 따로 — 명령이 다시 묻고, 화면은 요금제가 아니라고 말한다).
 */
export function canManageAdminRoles(ctx: SessionContext): boolean {
  return isOwnerSession(ctx)
}

/**
 * 트랜잭션 안의 문 — owner 인가(지금 역할을 다시 읽는다) · 요금제. 통과하면 null.
 */
async function gateIn(tx: Tx, ctx: SessionContext, lock = true): Promise<AdminRoleFailure | null> {
  const actor = await tx.queryMaybe<{ role: string }>(
    // 읽기 전용 트랜잭션은 행 잠금을 못 건다(`lock = false`)
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'${lock ? ' FOR SHARE' : ''}`,
    [ctx.workspaceId, ctx.userId],
  )
  if (actor?.role !== 'owner') return 'forbidden'
  if (!(await entitlement(ctx.workspaceId, 'admin.custom_roles', tx))) return 'plan_required'
  return null
}

/** 이름을 정하는 명령(만들기 · 이름 바꾸기)을 워크스페이스 단위로 줄 세운다 — 같은 이름을 동시에 두 번 만들지 못하게(색인이 마지막 방어선이다). */
async function lockNamesIn(tx: Tx, workspaceId: string): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`admin_role:${workspaceId}`])
}

function readName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length < 1 || value.length > ADMIN_ROLE_NAME_MAX || value !== value.trim()) return null
  return value
}

async function nameTakenIn(tx: Tx, workspaceId: string, name: string, exceptId: string | null): Promise<boolean> {
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM admin_role WHERE workspace_id = $1 AND lower(name) = lower($2) AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [workspaceId, name, exceptId],
  )
  return row !== null
}

// ── 목록 ──────────────────────────────────────────────────────────────

export type AdminRoleMember = {
  readonly userId: string
  readonly name: string | null
  readonly email: string | null
  readonly role: string
  readonly adminRoleId: string
}

/** 역할 목록과 받은 사람들 — owner 의 로그인 세션만. 이름순(대소문자 무시). */
export async function listAdminRoles(
  ctx: SessionContext,
): Promise<AdminRoleResult<{ readonly roles: readonly AdminRole[]; readonly members: readonly AdminRoleMember[] }>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  return withReadTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx, false)
    if (denied !== null) return refuse(denied)
    const roles = await tx.query<RoleRow>(
      `SELECT id, name, caps, created_at, updated_at FROM admin_role WHERE workspace_id = $1 ORDER BY lower(name), id`,
      [ctx.workspaceId],
    )
    const members = await tx.query<{ user_id: string; name: string | null; email: string | null; role: string; admin_role_id: string }>(
      `SELECT m.user_id, u.name, e.email, m.role, m.admin_role_id
         FROM workspace_member m
         JOIN "user" u ON u.id = m.user_id
         LEFT JOIN user_email e ON e.user_id = u.id AND e.is_primary
        WHERE m.workspace_id = $1 AND m.status = 'active' AND m.admin_role_id IS NOT NULL
        ORDER BY lower(coalesce(u.name, '')), m.user_id`,
      [ctx.workspaceId],
    )
    const counts = new Map<string, number>()
    for (const m of members) counts.set(m.admin_role_id, (counts.get(m.admin_role_id) ?? 0) + 1)
    return {
      ok: true,
      value: {
        roles: roles.map((r) => toRole(r, counts.get(r.id) ?? 0)),
        members: members.map((m) => ({ userId: m.user_id, name: m.name, email: m.email, role: m.role, adminRoleId: m.admin_role_id })),
      },
    } as const
  })
}

// ── 만들기 · 고치기 · 지우기 ──────────────────────────────────────────

export async function createAdminRole(ctx: SessionContext, input: { readonly name: unknown; readonly caps: unknown }): Promise<AdminRoleResult<AdminRole>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  const name = readName(input.name)
  if (name === null) return refuse('invalid_name')
  if (!isValidAdminCapSet(input.caps)) return refuse('invalid_caps')
  const caps = normalizeAdminCaps(input.caps)
  return withCommandTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx)
    if (denied !== null) return refuse(denied)
    await lockNamesIn(tx, ctx.workspaceId)
    const count = await tx.queryOne<{ n: string }>(`SELECT count(*)::text AS n FROM admin_role WHERE workspace_id = $1`, [ctx.workspaceId])
    if (Number(count.n) >= ADMIN_ROLE_MAX) return refuse('limit_reached')
    if (await nameTakenIn(tx, ctx.workspaceId, name, null)) return refuse('name_taken')
    const row = await tx.queryOne<RoleRow>(
      `INSERT INTO admin_role (id, workspace_id, name, caps, created_by) VALUES (gen_random_uuid(), $1, $2, $3::text[], $4)
       RETURNING id, name, caps, created_at, updated_at`,
      [ctx.workspaceId, name, caps, ctx.userId],
    )
    await recordForContextIn(tx, ctx, 'admin_role.created', {
      target: { type: 'workspace', id: ctx.workspaceId },
      metadata: { roleId: row.id, name, caps },
    })
    return { ok: true, value: toRole(row, 0) } as const
  })
}

/** 이름 · 권한을 바꾼다(둘 중 준 것만). 받은 사람들에게는 다음 요청부터 바로 효력이 있다(요청마다 읽는다). */
export async function updateAdminRole(
  ctx: SessionContext,
  roleId: string,
  patch: { readonly name?: unknown; readonly caps?: unknown },
): Promise<AdminRoleResult<AdminRole>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  if (!isUuid(roleId)) return refuse('not_found')
  const name = patch.name === undefined ? undefined : readName(patch.name)
  if (name === null) return refuse('invalid_name')
  if (patch.caps !== undefined && !isValidAdminCapSet(patch.caps)) return refuse('invalid_caps')
  const caps = patch.caps === undefined ? undefined : normalizeAdminCaps(patch.caps as readonly string[])
  return withCommandTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx)
    if (denied !== null) return refuse(denied)
    await lockNamesIn(tx, ctx.workspaceId)
    const before = await tx.queryMaybe<RoleRow>(
      `SELECT id, name, caps, created_at, updated_at FROM admin_role WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [ctx.workspaceId, roleId],
    )
    if (before === null) return refuse('not_found')
    if (name !== undefined && (await nameTakenIn(tx, ctx.workspaceId, name, roleId))) return refuse('name_taken')
    const nextName = name ?? before.name
    const nextCaps = caps ?? normalizeAdminCaps(before.caps)
    const same = nextName === before.name && nextCaps.join() === normalizeAdminCaps(before.caps).join()
    const row = same
      ? before
      : await tx.queryOne<RoleRow>(
          `UPDATE admin_role SET name = $3, caps = $4::text[], updated_at = now() WHERE workspace_id = $1 AND id = $2
           RETURNING id, name, caps, created_at, updated_at`,
          [ctx.workspaceId, roleId, nextName, nextCaps],
        )
    if (!same) {
      await recordForContextIn(tx, ctx, 'admin_role.updated', {
        target: { type: 'workspace', id: ctx.workspaceId },
        metadata: { roleId, name: nextName, caps: nextCaps, before: { name: before.name, caps: normalizeAdminCaps(before.caps) } },
      })
    }
    const count = await tx.queryOne<{ n: string }>(
      `SELECT count(*)::text AS n FROM workspace_member WHERE workspace_id = $1 AND admin_role_id = $2 AND status = 'active'`,
      [ctx.workspaceId, roleId],
    )
    return { ok: true, value: toRole(row, Number(count.n)) } as const
  })
}

/**
 * 역할을 지운다 — 받은 사람들의 배정은 FK(`ON DELETE SET NULL (admin_role_id)`)가 같은 문장에서 푼다(지운 순간부터 효력이 없다 — 요청마다 읽는다).
 * 감사에는 지운 역할의 이름 · 권한 · 풀린 사람 수.
 */
export async function deleteAdminRole(ctx: SessionContext, roleId: string): Promise<AdminRoleResult<{ readonly unassigned: number }>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  if (!isUuid(roleId)) return refuse('not_found')
  return withCommandTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx)
    if (denied !== null) return refuse(denied)
    const role = await tx.queryMaybe<RoleRow>(
      `SELECT id, name, caps, created_at, updated_at FROM admin_role WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [ctx.workspaceId, roleId],
    )
    if (role === null) return refuse('not_found')
    const holders = await tx.queryOne<{ n: string }>(`SELECT count(*)::text AS n FROM workspace_member WHERE workspace_id = $1 AND admin_role_id = $2`, [ctx.workspaceId, roleId])
    await tx.query(`DELETE FROM admin_role WHERE workspace_id = $1 AND id = $2`, [ctx.workspaceId, roleId])
    await recordForContextIn(tx, ctx, 'admin_role.deleted', {
      target: { type: 'workspace', id: ctx.workspaceId },
      metadata: { roleId, name: role.name, caps: normalizeAdminCaps(role.caps), unassigned: Number(holders.n) },
    })
    return { ok: true, value: { unassigned: Number(holders.n) } } as const
  })
}

// ── 주기 · 거두기 ─────────────────────────────────────────────────────

/** 멤버에게 역할을 준다 — 이미 다른 역할이 있으면 바꾼다(한 사람에 하나). 같은 역할이면 아무것도 쓰지 않는다. */
export async function assignAdminRole(ctx: SessionContext, userId: string, roleId: string): Promise<AdminRoleResult<{ readonly changed: boolean }>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  if (!isUuid(userId) || !isUuid(roleId)) return refuse('not_found')
  return withCommandTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx)
    if (denied !== null) return refuse(denied)
    const role = await tx.queryMaybe<RoleRow>(
      `SELECT id, name, caps, created_at, updated_at FROM admin_role WHERE workspace_id = $1 AND id = $2 FOR SHARE`,
      [ctx.workspaceId, roleId],
    )
    if (role === null) return refuse('not_found')
    const target = await tx.queryMaybe<{ role: string; admin_role_id: string | null }>(
      `SELECT role, admin_role_id FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
      [ctx.workspaceId, userId],
    )
    if (target === null) return refuse('not_found')
    if (!canHoldAdminRole(target.role)) return refuse('not_assignable')
    if (target.admin_role_id === roleId) return { ok: true, value: { changed: false } } as const
    await tx.query(`UPDATE workspace_member SET admin_role_id = $3 WHERE workspace_id = $1 AND user_id = $2`, [ctx.workspaceId, userId, roleId])
    await recordForContextIn(tx, ctx, 'admin_role.assigned', {
      target: { type: 'user', id: userId },
      metadata: { roleId, name: role.name, caps: normalizeAdminCaps(role.caps), ...(target.admin_role_id === null ? {} : { replacedRoleId: target.admin_role_id }) },
    })
    return { ok: true, value: { changed: true } } as const
  })
}

/** 멤버에게서 역할을 거둔다 — 없으면 아무것도 쓰지 않는다. 활성 멤버가 아니면 `not_found`. */
export async function revokeAdminRole(ctx: SessionContext, userId: string): Promise<AdminRoleResult<{ readonly changed: boolean }>> {
  if (!isOwnerSession(ctx)) return refuse('forbidden')
  if (!isUuid(userId)) return refuse('not_found')
  return withCommandTransaction(async (tx) => {
    const denied = await gateIn(tx, ctx)
    if (denied !== null) return refuse(denied)
    const target = await tx.queryMaybe<{ admin_role_id: string | null }>(
      `SELECT admin_role_id FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
      [ctx.workspaceId, userId],
    )
    if (target === null) return refuse('not_found')
    if (target.admin_role_id === null) return { ok: true, value: { changed: false } } as const
    await clearAdminRoleIn(tx, { workspaceId: ctx.workspaceId, userId: ctx.userId, sessionId: loginSessionIdOf(ctx) }, userId, 'revoked')
    return { ok: true, value: { changed: true } } as const
  })
}

// ── 다른 명령이 부르는 몸 ─────────────────────────────────────────────

/**
 * 한 멤버의 배정을 푼다 — 강등 · 게스트로 · 내보내기 · 나가기 · 거두기가 **같은 트랜잭션 안에서** 부른다(역할을 바꾸는 문장보다 먼저 —
 * `ck_workspace_member_admin_role` 이 그 순서를 강제한다). 배정이 없으면 아무것도 하지 않는다. `why` 는 감사 metadata 에 남는다.
 * 요금제는 묻지 않는다 — 내려간 요금제에서도 사람이 떠나면 배정은 풀려야 한다.
 */
export async function clearAdminRoleIn(
  tx: Tx,
  actor: { readonly workspaceId: string; readonly userId: string | null; readonly sessionId: string | null },
  userId: string,
  why: 'revoked' | 'role_changed' | 'removed' | 'left',
): Promise<void> {
  const prev = await tx.queryMaybe<{ admin_role_id: string; name: string | null; caps: string[] | null }>(
    `SELECT m.admin_role_id, r.name, r.caps
       FROM workspace_member m LEFT JOIN admin_role r ON r.workspace_id = m.workspace_id AND r.id = m.admin_role_id
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.admin_role_id IS NOT NULL
      FOR UPDATE OF m`,
    [actor.workspaceId, userId],
  )
  if (prev === null) return
  await tx.query(`UPDATE workspace_member SET admin_role_id = NULL WHERE workspace_id = $1 AND user_id = $2`, [actor.workspaceId, userId])
  await recordAuditIn(tx, {
    type: 'admin_role.revoked',
    workspaceId: actor.workspaceId,
    actorUserId: actor.userId,
    sessionId: actor.sessionId,
    target: { type: 'user', id: userId },
    metadata: { roleId: prev.admin_role_id, ...(prev.name === null ? {} : { name: prev.name }), caps: normalizeAdminCaps(prev.caps), why },
  })
}
