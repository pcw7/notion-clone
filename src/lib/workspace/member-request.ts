/**
 * 멤버 추가 요청 — 초대할 수 없는 멤버가 관리자에게 "이 사람을 들여 주세요" (RQ-3 · F-06-15 · F-14-10)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 RQ-3] · §3.2 `security_policy.allow_member_request_add_members` ·
 *       06-permissions-sharing.md F-06-15 *"멤버 추가 요청 | 멤버 | workspace owner / membership admin"*
 *
 * **누가 요청하는가** — 역할 `member` 의 로그인 세션만. 초대할 수 있는 역할(owner · membership_admin)은 바로 초대하고(`invite.ts`),
 * 게스트는 사람을 들일 길이 없다. 개인 토큰 · 위임은 사람을 다루지 않는다. 정책(`allowMemberRequestAddMembers`)이 꺼져 있으면
 * `policy_disabled`.
 *
 * **누가 처리하는가** — owner · membership_admin(`canInvite` — 초대와 같은 역할 축). 허락은 **같은 트랜잭션에서** 초대를 만들고
 * (`createEmailInviteIn` — 역할 `member` · 초대한 사람 = 허락한 사람) 요청을 `approved` 로 닫는다. 초대 메일은 라우트가 커밋 뒤에 보낸다
 * (기존 초대와 같은 길). 그사이 그 사람이 멤버가 됐거나 대기 초대가 생겼으면 새 초대 없이 `approved` 로 닫고 그렇게 답한다.
 * 무시는 요청한 사람에게 알리지 않는다(접근 요청과 같다).
 *
 * **들일 사람의 이메일은 `access_request.invitee_email`** 에 둔다(0201) — `requester_email` 은 요청한 사람의 칸이다. 한 이메일에 대기
 * 요청은 워크스페이스에 하나다(요청한 사람이 달라도 — 부분 UNIQUE). 수 제한은 접근 요청(RQ-1)과 **같은 표 · 같은 규칙**이다(`underRateLimit`).
 *
 * 알림: `notification.page_id` 가 NOT NULL 이라 인박스 알림은 만들지 않는다 — 처리하는 사람은 설정의 "멤버 초대" 절에서 본다.
 * 감사: 요청이 만들어질 때 `workspace.member_add_requested` 한 줄(메시지 글은 싣지 않는다). 허락이 만든 초대는 `workspace.member_invited` 가 남긴다.
 */

import { randomUUID } from 'node:crypto'

import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { parseRequestMessage } from '../permissions/access-request-message.ts'
import { underRateLimit } from '../permissions/access-request.ts'
import { canInvite, createEmailInviteIn, emailStateIn } from './invite.ts'
import { readSecurityPolicyIn } from './security-policy.ts'

// ── 입력 ──────────────────────────────────────────────────────────────

/** 이메일을 읽는다 — 앞뒤 공백을 자르고 모양을 본다(초대 라우트와 같은 규칙). 아니면 null. */
export function parseInviteeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim()
  if (email.length < 3 || email.length > 254) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

/** 멤버 추가 요청을 보낼 수 있는 역할인가 — `member` 만(화면의 폼과 명령이 같은 답을 쓴다). 정책은 따로 묻는다. */
export function canRequestAddMember(role: string): boolean {
  return role === 'member'
}

/** 이 사람의 화면에 요청 폼이 서는가 — 요청할 수 있는 사람이고 정책이 켜져 있다. 판정은 `requestAddMember` 가 다시 한다. */
export async function memberRequestFormAvailable(ctx: SessionContext): Promise<boolean> {
  if (!isLoginSession(ctx) || !canRequestAddMember(ctx.role)) return false
  return withReadTransaction(async (tx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddMembers)
}

// ── 요청 ──────────────────────────────────────────────────────────────

export type MemberRequestFailure =
  /** 요청할 수 없는 사람(게스트 · 초대할 수 있는 역할 · 개인 토큰 · 위임) · 처리할 수 없는 사람(멤버). */
  | 'forbidden'
  /** 워크스페이스 정책이 멤버의 요청을 막았다. */
  | 'policy_disabled'
  | 'invalid_email'
  /** 메시지가 500자를 넘는다 · 문자열이 아니다. */
  | 'invalid_message'
  | 'already_member'
  | 'already_invited'
  /** 같은 이메일의 대기 요청이 이미 있다(요청한 사람이 달라도). */
  | 'already_requested'
  /** 요청한 사람 하나의 수 제한(RQ-1 과 같은 표 — 지난 1시간 10 · 열린 30). */
  | 'rate_limited'
  | 'not_found'
  /** 이미 누군가 처리했다. */
  | 'decided'

export type MemberRequestResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: MemberRequestFailure }

/** 이 세션의 사람의 지금 역할(활성 멤버) — 트랜잭션 안에서 다시 읽는다(세션의 역할은 요청을 받을 때의 것이다). 없으면 null. */
async function currentRoleIn(tx: Tx, ctx: SessionContext): Promise<WorkspaceRole | null> {
  const row = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  return row === null ? null : row.role
}

/**
 * 멤버 추가를 요청한다. 순서는 **사람 → 정책 → 입력 → 이미 멤버 · 초대 · 요청 → 수 제한 → 쓰기**. 수 제한은 이미 있는 요청을 먼저 본 뒤에
 * 묻는다(같은 이메일을 두 번 눌러도 제한에 걸리지 않는다 — 접근 요청과 같다).
 */
export async function requestAddMember(
  ctx: SessionContext,
  input: { readonly email: unknown; readonly message?: unknown },
): Promise<MemberRequestResult<{ readonly requestId: string }>> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }
  const email = parseInviteeEmail(input.email)
  if (email === null) return { ok: false, reason: 'invalid_email' }
  const parsed = parseRequestMessage(input.message)
  if (!parsed.ok) return { ok: false, reason: 'invalid_message' }

  return withCommandTransaction(async (tx) => {
    const role = await currentRoleIn(tx, ctx)
    if (role === null || !canRequestAddMember(role)) return { ok: false, reason: 'forbidden' } as const
    if (!(await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddMembers) return { ok: false, reason: 'policy_disabled' } as const

    const state = await emailStateIn(tx, ctx.workspaceId, email)
    if (state === 'member') return { ok: false, reason: 'already_member' } as const
    if (state === 'invited') return { ok: false, reason: 'already_invited' } as const

    // 잠금(수 제한) 다음에 열린 요청을 본다 — 같은 사람이 동시에 눌러도 늦은 쪽이 "이미 있다"로 읽고 제한에 걸리지 않는다
    const withinLimit = await underRateLimit(tx, ctx)
    const open = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM access_request WHERE workspace_id = $1 AND kind = 'add_member' AND status = 'pending' AND invitee_email = $2`,
      [ctx.workspaceId, email],
    )
    if (open !== null) return { ok: false, reason: 'already_requested' } as const
    if (!withinLimit) return { ok: false, reason: 'rate_limited' } as const

    const row = await tx.queryMaybe<{ id: string }>(
      `INSERT INTO access_request (id, workspace_id, kind, requester_id, invitee_email, message, status, created_at)
       VALUES ($1, $2, 'add_member', $3, $4, $5, 'pending', now())
       ON CONFLICT (workspace_id, invitee_email) WHERE kind = 'add_member' AND status = 'pending' DO NOTHING
       RETURNING id`,
      [randomUUID(), ctx.workspaceId, ctx.userId, email, parsed.message],
    )
    if (row === null) return { ok: false, reason: 'already_requested' } as const // 다른 요청자와의 경합 — 같은 답

    await recordForContextIn(tx, ctx, 'workspace.member_add_requested', { target: { type: 'workspace', id: ctx.workspaceId }, metadata: { email } })
    return { ok: true, value: { requestId: row.id } } as const
  })
}

// ── 목록 ──────────────────────────────────────────────────────────────

export type PendingMemberRequest = {
  readonly id: string
  readonly requesterId: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly inviteeEmail: string
  readonly message: string | null
  readonly createdAt: string
}

/** 대기 중인 멤버 추가 요청 — owner · membership_admin 만, 최근 순. 정책이 꺼져도 이미 있는 요청은 보인다. */
export async function listAddMemberRequests(ctx: SessionContext): Promise<MemberRequestResult<readonly PendingMemberRequest[]>> {
  if (!isLoginSession(ctx) || !canInvite(ctx.role)) return { ok: false, reason: 'forbidden' }
  return withReadTransaction(async (tx) => {
    const rows = await tx.query<{
      id: string
      requester_id: string
      name: string | null
      email: string | null
      invitee_email: string
      message: string | null
      created_at: Date
    }>(
      `SELECT r.id, r.requester_id, u.name, e.email::text AS email, r.invitee_email::text AS invitee_email, r.message, r.created_at
         FROM access_request r
         JOIN "user" u ON u.id = r.requester_id
         LEFT JOIN user_email e ON e.user_id = u.id AND e.is_primary
        WHERE r.workspace_id = $1 AND r.kind = 'add_member' AND r.status = 'pending'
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
        inviteeEmail: r.invitee_email,
        message: r.message,
        createdAt: r.created_at.toISOString(),
      })),
    } as const
  })
}

// ── 처리 ──────────────────────────────────────────────────────────────

type Locked = { readonly id: string; readonly invitee_email: string; readonly status: string }

/** 처리할 요청을 잠근다 — 처리하는 사람(지금의 역할) → 요청 → 상태 순. 거부는 아무것도 쓰지 않는다. */
async function openDecision(tx: Tx, ctx: SessionContext, requestId: string): Promise<{ ok: true; request: Locked } | { ok: false; reason: MemberRequestFailure }> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }
  const role = await currentRoleIn(tx, ctx)
  if (role === null || !canInvite(role)) return { ok: false, reason: 'forbidden' }
  const request = await tx.queryMaybe<Locked>(
    `SELECT id, invitee_email::text AS invitee_email, status FROM access_request
      WHERE id = $1 AND workspace_id = $2 AND kind = 'add_member' FOR UPDATE`,
    [requestId, ctx.workspaceId],
  )
  if (request === null) return { ok: false, reason: 'not_found' }
  if (request.status !== 'pending') return { ok: false, reason: 'decided' }
  return { ok: true, request }
}

async function decide(tx: Tx, ctx: SessionContext, requestId: string, status: 'approved' | 'ignored'): Promise<void> {
  await tx.query(`UPDATE access_request SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [requestId, status, ctx.userId])
}

export type ApproveMemberRequestOutcome =
  | { readonly invited: true; readonly email: string; readonly inviteId: string; readonly token: string }
  /** 그사이 그 사람이 멤버가 됐거나 대기 초대가 생겼다 — 새 초대 없이 요청만 닫았다. */
  | { readonly invited: false; readonly email: string; readonly reason: 'already_member' | 'already_invited' }

/**
 * 요청을 허락한다 — 같은 트랜잭션에서 초대를 만들고(`createEmailInviteIn` · 역할 member · 초대한 사람 = 허락한 사람) 요청을 닫는다.
 * 초대 메일은 부르는 쪽이 커밋 뒤에 보낸다(`token` 은 메일에만 쓴다 — 초대 라우트와 같은 길).
 */
export async function approveAddMemberRequest(ctx: SessionContext, requestId: string): Promise<MemberRequestResult<ApproveMemberRequestOutcome>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    const { id, invitee_email: email } = opened.request

    const state = await emailStateIn(tx, ctx.workspaceId, email)
    if (state !== null) {
      await decide(tx, ctx, id, 'approved')
      return { ok: true, value: { invited: false, email, reason: state === 'member' ? 'already_member' : 'already_invited' } } as const
    }

    const invite = await createEmailInviteIn(tx, ctx, { email, role: 'member' })
    if (!invite.ok) {
      if (invite.reason === 'forbidden') return { ok: false, reason: 'forbidden' } as const
      await decide(tx, ctx, id, 'approved')
      return { ok: true, value: { invited: false, email, reason: invite.reason } } as const
    }
    await decide(tx, ctx, id, 'approved')
    return { ok: true, value: { invited: true, email, inviteId: invite.inviteId, token: invite.token } } as const
  })
}

/** 요청을 무시한다 — 아무것도 만들지 않고, 요청한 사람에게 알리지 않는다. */
export async function ignoreAddMemberRequest(ctx: SessionContext, requestId: string): Promise<MemberRequestResult<null>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    await decide(tx, ctx, opened.request.id, 'ignored')
    return { ok: true, value: null } as const
  })
}
