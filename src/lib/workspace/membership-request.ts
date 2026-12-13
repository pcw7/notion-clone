/**
 * 게스트의 멤버 요청 — 게스트가 관리자에게 "이 워크스페이스의 멤버가 되고 싶습니다" (RQ-5 · F-06-15 · F-14-10)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 RQ-5] · §3.2 `security_policy.allow_guest_request_membership` ·
 *       06-permissions-sharing.md F-06-15 *"게스트의 멤버 승격 요청 | 게스트 | workspace owner | Allow page guests to request to be added as members"*
 *
 * **누가 요청하는가** — 지금 역할이 `guest`(활성)인 로그인 세션만. 멤버 · 관리자는 요청할 일이 없다(`forbidden`). 개인 토큰 · 위임은 사람을 다루지 않는다.
 * 정책(`allowGuestRequestMembership`)이 꺼져 있으면 `policy_disabled`. 요청은 `access_request.kind = 'join_workspace'` — 워크스페이스 단위라 페이지가 없고
 * 요청한 사람이 곧 올라갈 사람이다. 임의 사용자의 가입 요청은 이 조각이 아니다(들어올 입구가 먼저 있어야 한다 · 정본에 남은 것으로 적는다).
 *
 * **누가 처리하는가** — owner · membership_admin(`canManageGuests` — 게스트를 올리고 빼는 역할과 같다). 허락은 **같은 트랜잭션에서 `promoteGuestIn`**(역할 member ·
 * `join_method = 'guest_upgrade'` · 기본 teamspace · 감사 `workspace.member_role_changed`)을 허락하는 사람의 컨텍스트로 부르고 요청을 `approved` 로 닫는다.
 * 그사이 그 사람이 이미 멤버가 됐으면 승격 없이 `approved` 로 닫고 그렇게 답한다. 워크스페이스에서 빠졌으면(떠남 · 멈춤) 처리할 수 없다(`not_found` — 목록에서도 빠진다).
 * 무시는 요청한 사람에게 알리지 않는다.
 *
 * 한 사람에 대기 요청은 하나다(부분 UNIQUE). 수 제한은 접근 요청(RQ-1) · 멤버 추가 요청(RQ-3) · 게스트 추가 요청(RQ-4)과 **같은 표 · 같은 규칙**이다(`underRateLimit`).
 * 알림: `notification.page_id` 가 NOT NULL 이라 인박스 알림은 만들지 않는다 — 처리하는 사람은 설정의 "멤버 초대" 절에서 본다.
 * 감사: 요청이 만들어질 때 `workspace.membership_requested` 한 줄(메시지 글은 싣지 않는다). 허락의 승격은 `workspace.member_role_changed` 가 남긴다.
 */

import { randomUUID } from 'node:crypto'

import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { parseRequestMessage } from '../permissions/access-request-message.ts'
import { underRateLimit } from '../permissions/access-request.ts'
import { canManageGuests, promoteGuestIn } from './guest.ts'
import { readSecurityPolicyIn } from './security-policy.ts'

export type MembershipRequestFailure =
  /** 요청할 수 없는 사람(게스트가 아니다 · 개인 토큰 · 위임) · 처리할 수 없는 사람(멤버). */
  | 'forbidden'
  /** 워크스페이스 정책이 게스트의 요청을 막았다(`forbidden` 과 코드로 가른다). */
  | 'policy_disabled'
  /** 메시지가 500자를 넘는다 · 문자열이 아니다. */
  | 'invalid_message'
  /** 이 사람의 대기 요청이 이미 있다. */
  | 'already_requested'
  /** 요청한 사람 하나의 수 제한(RQ-1 과 같은 표 — 지난 1시간 10 · 열린 30). */
  | 'rate_limited'
  /** 그런 요청이 없다 · 요청한 사람이 이 워크스페이스에서 빠졌다. */
  | 'not_found'
  /** 이미 누군가 처리했다. */
  | 'decided'

export type MembershipRequestResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: MembershipRequestFailure }

const fail = (reason: MembershipRequestFailure) => ({ ok: false, reason }) as const

/** 이 세션의 사람의 지금 역할(활성 멤버) — 트랜잭션 안에서 다시 읽는다(세션의 역할은 요청을 받을 때의 것이다). 없으면 null. */
async function currentRoleIn(tx: Tx, ctx: SessionContext): Promise<WorkspaceRole | null> {
  const row = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  return row === null ? null : row.role
}

/** 멤버 요청을 보낼 수 있는 역할 — `guest` 만(화면의 폼과 명령이 같은 답을 쓴다). 정책은 따로 묻는다. */
export function canRequestMembership(role: string): boolean {
  return role === 'guest'
}

/**
 * 게스트의 화면에 무엇이 서는가 — `form`(요청 폼) · `pending`(이미 보냈다) · `none`(없다: 게스트가 아니다 · 정책이 꺼져 있다). 판정은
 * `requestMembership` 이 다시 한다(화면과 명령이 같은 답을 쓴다).
 */
export async function membershipRequestState(ctx: SessionContext): Promise<'form' | 'pending' | 'none'> {
  if (!isLoginSession(ctx) || !canRequestMembership(ctx.role)) return 'none'
  return withReadTransaction(async (tx) => {
    if (!(await readSecurityPolicyIn(tx, ctx.workspaceId)).allowGuestRequestMembership) return 'none'
    const open = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM access_request WHERE workspace_id = $1 AND requester_id = $2 AND kind = 'join_workspace' AND status = 'pending'`,
      [ctx.workspaceId, ctx.userId],
    )
    return open === null ? 'form' : 'pending'
  })
}

// ── 요청 ──────────────────────────────────────────────────────────────

/**
 * 멤버가 되겠다고 요청한다. 순서는 **사람 → 입력 → 지금의 역할(게스트) → 정책 → 이미 있는 요청 → 수 제한 → 쓰기**. 수 제한은 이미 있는 요청을 먼저 본 뒤에
 * 묻는다(두 번 눌러도 제한에 걸리지 않는다 — 접근 요청과 같다).
 */
export async function requestMembership(
  ctx: SessionContext,
  input: { readonly message?: unknown },
): Promise<MembershipRequestResult<{ readonly requestId: string }>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  const parsed = parseRequestMessage(input.message)
  if (!parsed.ok) return fail('invalid_message')

  return withCommandTransaction(async (tx) => {
    const role = await currentRoleIn(tx, ctx)
    if (role === null || !canRequestMembership(role)) return fail('forbidden')
    if (!(await readSecurityPolicyIn(tx, ctx.workspaceId)).allowGuestRequestMembership) return fail('policy_disabled')

    // 잠금(수 제한) 다음에 열린 요청을 본다 — 같은 사람이 동시에 눌러도 늦은 쪽이 "이미 있다"로 읽고 제한에 걸리지 않는다
    const withinLimit = await underRateLimit(tx, ctx)
    const open = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM access_request WHERE workspace_id = $1 AND requester_id = $2 AND kind = 'join_workspace' AND status = 'pending'`,
      [ctx.workspaceId, ctx.userId],
    )
    if (open !== null) return fail('already_requested')
    if (!withinLimit) return fail('rate_limited')

    const row = await tx.queryMaybe<{ id: string }>(
      `INSERT INTO access_request (id, workspace_id, kind, requester_id, message, status, created_at)
       VALUES ($1, $2, 'join_workspace', $3, $4, 'pending', now())
       ON CONFLICT (workspace_id, requester_id) WHERE kind = 'join_workspace' AND status = 'pending' DO NOTHING
       RETURNING id`,
      [randomUUID(), ctx.workspaceId, ctx.userId, parsed.message],
    )
    if (row === null) return fail('already_requested') // 경합 — 같은 답

    await recordForContextIn(tx, ctx, 'workspace.membership_requested', { target: { type: 'workspace', id: ctx.workspaceId }, metadata: {} })
    return { ok: true, value: { requestId: row.id } } as const
  })
}

// ── 목록 ──────────────────────────────────────────────────────────────

export type PendingMembershipRequest = {
  readonly id: string
  readonly requesterId: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly message: string | null
  /** 그 게스트가 받은 페이지 수(휴지통이 아닌 페이지 · 데이터베이스에 준 부여) — 판단에 도움이 된다. */
  readonly pages: number
  readonly createdAt: string
}

/**
 * 대기 중인 멤버 요청 — owner · membership_admin 만, 최근 순. **지금 들어와 있는 게스트의 것만**(빠진 사람 · 이미 멤버가 된 사람의 요청은 빠진다).
 * 정책이 꺼져도 이미 있는 요청은 보인다.
 */
export async function listMembershipRequests(ctx: SessionContext): Promise<MembershipRequestResult<readonly PendingMembershipRequest[]>> {
  if (!isLoginSession(ctx) || !canManageGuests(ctx.role)) return fail('forbidden')
  return withReadTransaction(async (tx) => {
    const rows = await tx.query<{
      id: string
      requester_id: string
      name: string | null
      email: string | null
      message: string | null
      pages: number
      created_at: Date
    }>(
      `SELECT r.id, r.requester_id, u.name, ue.email::text AS email, r.message, r.created_at,
              (SELECT count(DISTINCT a.node_id)::int
                 FROM acl_entry a
                 JOIN block b ON b.id = a.node_id AND b.workspace_id = r.workspace_id
                WHERE a.node_kind = 'block' AND a.principal_type = 'user' AND a.principal_id = r.requester_id
                  AND b.type IN ('page', 'database') AND b.lifecycle = 'live') AS pages
         FROM access_request r
         JOIN workspace_member m ON m.workspace_id = r.workspace_id AND m.user_id = r.requester_id AND m.role = 'guest' AND m.status = 'active'
         JOIN "user" u ON u.id = r.requester_id
         LEFT JOIN user_email ue ON ue.id = u.primary_email_id
        WHERE r.workspace_id = $1 AND r.kind = 'join_workspace' AND r.status = 'pending'
        ORDER BY r.created_at DESC, r.id`,
      [ctx.workspaceId],
    )
    return {
      ok: true,
      value: rows.map((r) => ({
        id: r.id,
        requesterId: r.requester_id,
        requesterName: r.name ?? '',
        requesterEmail: r.email,
        message: r.message,
        pages: r.pages,
        createdAt: r.created_at.toISOString(),
      })),
    } as const
  })
}

// ── 처리 ──────────────────────────────────────────────────────────────

type Locked = { readonly id: string; readonly requester_id: string; readonly role: WorkspaceRole }

/**
 * 처리할 요청을 잠근다 — 순서는 **처리하는 사람(지금의 역할) → 요청 → 상태 → 요청한 사람이 지금도 이 워크스페이스의 활성 사람인가**.
 * 빠진 사람(떠남 · 멈춤)의 요청은 `not_found` 다. 거부는 아무것도 쓰지 않는다.
 */
async function openDecision(
  tx: Tx,
  ctx: SessionContext,
  requestId: string,
): Promise<{ ok: true; request: Locked } | { ok: false; reason: MembershipRequestFailure }> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  const role = await currentRoleIn(tx, ctx)
  if (role === null || !canManageGuests(role)) return fail('forbidden')
  const request = await tx.queryMaybe<{ id: string; requester_id: string; status: string }>(
    `SELECT id, requester_id, status FROM access_request
      WHERE id = $1 AND workspace_id = $2 AND kind = 'join_workspace' FOR UPDATE`,
    [requestId, ctx.workspaceId],
  )
  if (request === null) return fail('not_found')
  if (request.status !== 'pending') return fail('decided')
  const person = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
    [ctx.workspaceId, request.requester_id],
  )
  if (person === null) return fail('not_found')
  return { ok: true, request: { id: request.id, requester_id: request.requester_id, role: person.role } }
}

async function decide(tx: Tx, ctx: SessionContext, requestId: string, status: 'approved' | 'ignored'): Promise<void> {
  await tx.query(`UPDATE access_request SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [requestId, status, ctx.userId])
}

export type ApproveMembershipOutcome =
  | { readonly promoted: true; readonly userId: string; readonly teamspaces: number }
  /** 그사이 그 사람이 이미 멤버가 됐다 — 승격 없이 요청만 닫았다. */
  | { readonly promoted: false; readonly userId: string; readonly reason: 'already_member' }

/**
 * 요청을 허락한다 — 같은 트랜잭션에서 `promoteGuestIn` 을 허락하는 사람의 컨텍스트로 부르고(역할 게이트 · 잠금 · 기본 teamspace · 감사가 그대로다) 요청을
 * `approved` 로 닫는다. 승격이 거부되면 트랜잭션이 되돌아가 요청은 대기 그대로다.
 */
export async function approveMembershipRequest(ctx: SessionContext, requestId: string): Promise<MembershipRequestResult<ApproveMembershipOutcome>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    const { id, requester_id: userId, role } = opened.request

    if (role !== 'guest') {
      await decide(tx, ctx, id, 'approved')
      return { ok: true, value: { promoted: false, userId, reason: 'already_member' } } as const
    }
    const promoted = await promoteGuestIn(tx, ctx, userId)
    if (!promoted.ok) return fail(promoted.reason === 'forbidden' ? 'forbidden' : 'not_found')
    await decide(tx, ctx, id, 'approved')
    return { ok: true, value: { promoted: true, userId, teamspaces: promoted.value.teamspaces } } as const
  })
}

/** 요청을 무시한다 — 아무것도 만들지 않고, 요청한 사람에게 알리지 않는다. */
export async function ignoreMembershipRequest(ctx: SessionContext, requestId: string): Promise<MembershipRequestResult<null>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    await decide(tx, ctx, opened.request.id, 'ignored')
    return { ok: true, value: null } as const
  })
}
