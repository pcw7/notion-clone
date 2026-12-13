/**
 * 게스트 추가 요청 — 정책이 멤버의 게스트 초대를 막았을 때 공유 패널에서 관리자에게 "이 사람을 게스트로 들여 주세요" (RQ-4 · F-06-15 · F-06-11)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 RQ-4] · §3.2 `security_policy.allow_member_request_add_guests` ·
 *       06-permissions-sharing.md F-06-15 *"게스트 초대 요청 | 멤버 | workspace owner | Allow members to request adding guests"*
 *
 * **언제 서는가** — 정책 `allow_member_invite_guests` 가 그 멤버의 게스트 초대를 막았을 때만(`mayInviteGuestsIn` 이 거짓). 참이면 요청이 아니라
 * 바로 초대한다(`not_needed`). 소유자 · 멤버 관리자는 정책이 면제하므로 요청할 일이 없다.
 *
 * **누가 요청하는가** — 그 페이지의 **공유 게이트**(`shareGateIn` — `inviteGuestToPage` 가 정책보다 먼저 보는 것과 같은 함수)를 지나는 로그인 세션.
 * 초대를 시도할 수 있었던 사람이다 — 보기만 하는 사람 · 볼 수 없는 사람은 아니다. 정책 `allow_member_request_add_guests` 가 꺼져 있으면 `policy_disabled`.
 * 레벨은 게스트 레벨(읽기 · 댓글 · 편집)만. 이미 이 워크스페이스의 사람이면(`already_in_workspace`) 요청이 아니다 — 그 사람은 공유 패널에서
 * 바로 공유한다(정책은 이미 있는 사람과의 공유를 막지 않는다).
 *
 * **누가 받는가** — 활성 owner · membership_admin 가운데 **그 페이지에 `manage_perm` 이 있는 사람**(허락하려면 그 페이지를 공유할 수 있어야 한다 —
 * `membersWith`). 요청한 사람은 뺀다. 페이지가 있으므로 인박스 알림이 된다(`notification.page_id` = 그 페이지 · 알림 열쇠는 요청마다).
 *
 * **누가 허락하는가** — owner · membership_admin 이면서 그 페이지 공유 게이트를 지나는 사람. 허락은 **그 사람의 컨텍스트로 `inviteGuestToPage` 와 같은
 * 본체**(`inviteGuestToPageIn`)를 같은 트랜잭션에서 부른다 — 공유 게이트 · 정책 · 게스트 한도를 모두 다시 지난다. 거부면 트랜잭션이 되돌아가
 * 요청은 대기 그대로 남고 그 까닭을 돌려준다(예: `guest_limit`). 성공하면 `approved` — 계정이 있으면 곧바로 게스트 부여, 없으면 대기 초대(메일은
 * 라우트가 커밋 뒤에 보낸다 · 기존 이메일 초대와 같은 길). 무시는 요청한 사람에게 알리지 않는다.
 *
 * 한 페이지 · 한 이메일에 대기 요청은 하나다(부분 UNIQUE — 요청한 사람이 달라도). 수 제한은 접근 요청(RQ-1) · 멤버 추가 요청(RQ-3)과 **같은 표 ·
 * 같은 규칙**이다(`underRateLimit`). 감사: 요청이 만들어질 때 `workspace.guest_add_requested` 한 줄(메시지 글은 싣지 않는다).
 */

import { randomUUID } from 'node:crypto'

import { resolveUserByEmail } from '../auth/resolve-user.ts'
import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { notifyGuestRequested } from '../notification/fanout.ts'
import { parseRequestMessage } from '../permissions/access-request-message.ts'
import { liveNode, underRateLimit } from '../permissions/access-request.ts'
import { shareGateIn } from '../permissions/acl.ts'
import { membersWith } from '../permissions/effective.ts'
import {
  inviteGuestToPageIn,
  isGuestLevel,
  normalizeGuestEmail,
  type GuestInviteFailure,
  type GuestInviteResult,
  type GuestLevel,
} from './guest.ts'
import { mayInviteGuestsIn, readSecurityPolicyIn } from './security-policy.ts'

// ── 결과 ──────────────────────────────────────────────────────────────

export type GuestRequestFailure =
  | GuestInviteFailure
  /** 정책이 막지 않았다 — 바로 초대하면 된다. */
  | 'not_needed'
  /** 메시지가 500자를 넘는다 · 문자열이 아니다. (요청 정책이 꺼져 있으면 `policy_disabled` — 초대 정책의 거부와 같은 코드 · 화면은 맥락으로 가른다.) */
  | 'invalid_message'
  /** 이미 이 워크스페이스의 사람이다 — 공유 패널에서 바로 공유한다. */
  | 'already_in_workspace'
  /** 같은 페이지 · 같은 이메일의 대기 요청이 이미 있다(요청한 사람이 달라도). */
  | 'already_requested'
  /** 요청한 사람 하나의 수 제한(RQ-1 과 같은 표 — 지난 1시간 10 · 열린 30). */
  | 'rate_limited'
  /** 이미 누군가 처리했다. */
  | 'decided'

export type GuestRequestResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: GuestRequestFailure }

const fail = (reason: GuestRequestFailure) => ({ ok: false, reason }) as const

/** 이 사람의 지금 역할(활성 멤버) — 트랜잭션 안에서 다시 읽는다(세션의 역할은 요청을 받을 때의 것이다). 없으면 null. */
async function currentRoleIn(tx: Tx, ctx: SessionContext): Promise<WorkspaceRole | null> {
  const row = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  return row === null ? null : row.role
}

/** 요청을 처리할 수 있는 역할 — owner · membership_admin(그 페이지의 공유 게이트는 따로 묻는다). */
export function canDecideGuestRequest(role: string): boolean {
  return role === 'owner' || role === 'membership_admin'
}

/** 요청 단추가 서는가 — 로그인 세션이고 정책이 켜져 있다. 판정은 `requestAddGuest` 가 다시 한다(화면의 단추와 명령이 같은 답을 쓴다). */
export async function guestRequestAvailable(ctx: SessionContext): Promise<boolean> {
  if (!isLoginSession(ctx)) return false
  return withReadTransaction(async (tx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddGuests)
}

// ── 요청 ──────────────────────────────────────────────────────────────

/**
 * 게스트 추가를 요청한다. 순서는 **사람 → 입력 → 페이지 → 공유 게이트 → 정책이 막았나 → 요청 정책 → 이미 이 워크스페이스의 사람 → 이미 있는 요청 →
 * 수 제한 → 쓰기**. 수 제한은 이미 있는 요청을 먼저 본 뒤에 묻는다(같은 이메일을 두 번 눌러도 제한에 걸리지 않는다 — 접근 요청과 같다).
 */
export async function requestAddGuest(
  ctx: SessionContext,
  pageId: string,
  input: { readonly email: unknown; readonly level: unknown; readonly message?: unknown },
): Promise<GuestRequestResult<{ readonly requestId: string }>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  const email = normalizeGuestEmail(input.email)
  if (email === null) return fail('invalid_email')
  if (!isGuestLevel(input.level)) return fail('invalid_level')
  const level: GuestLevel = input.level
  const parsed = parseRequestMessage(input.message)
  if (!parsed.ok) return fail('invalid_message')

  return withCommandTransaction(async (tx) => {
    const role = await currentRoleIn(tx, ctx)
    if (role === null) return fail('forbidden')
    if ((await liveNode(tx, ctx.workspaceId, pageId)) === null) return fail('not_found')
    // `inviteGuestToPage` 가 정책보다 먼저 보는 것과 같은 게이트 — 초대를 시도할 수 있었던 사람만
    const denied = await shareGateIn(tx, ctx, pageId)
    if (denied !== null) return fail(denied)
    if (await mayInviteGuestsIn(tx, { workspaceId: ctx.workspaceId, role })) return fail('not_needed')
    if (!(await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddGuests) return fail('policy_disabled')

    // 이미 이 워크스페이스의 사람이면(들어와 있거나 멈춘 사람) 요청이 아니다 — 공유 패널에서 바로 공유한다
    const account = await resolveUserByEmail(email, { tx })
    if (account !== null) {
      const person = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status IN ('active', 'suspended')`,
        [ctx.workspaceId, account.userId],
      )
      if (person !== null) return fail('already_in_workspace')
    }

    // 잠금(수 제한) 다음에 열린 요청을 본다 — 같은 사람이 동시에 눌러도 늦은 쪽이 "이미 있다"로 읽고 제한에 걸리지 않는다
    const withinLimit = await underRateLimit(tx, ctx)
    const open = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM access_request WHERE node_id = $1 AND kind = 'add_guest' AND status = 'pending' AND invitee_email = $2`,
      [pageId, email],
    )
    if (open !== null) return fail('already_requested')
    if (!withinLimit) return fail('rate_limited')

    const row = await tx.queryMaybe<{ id: string }>(
      `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, invitee_email, requested_level, message, status, created_at)
       VALUES ($1, $2, 'add_guest', $3, $4, $5, $6, $7, 'pending', now())
       ON CONFLICT (node_id, invitee_email) WHERE kind = 'add_guest' AND status = 'pending' DO NOTHING
       RETURNING id`,
      [randomUUID(), ctx.workspaceId, pageId, ctx.userId, email, level, parsed.message],
    )
    if (row === null) return fail('already_requested') // 다른 요청자와의 경합 — 같은 답

    await recordForContextIn(tx, ctx, 'workspace.guest_add_requested', { target: { type: 'page', id: pageId }, metadata: { email, level } })
    await notifyGuestRequested(tx, ctx, { pageId, requestId: row.id, recipients: await approversOfGuestRequest(tx, ctx.workspaceId, pageId) })
    return { ok: true, value: { requestId: row.id } } as const
  })
}

/** 알림을 받을 사람 — 활성 owner · membership_admin 가운데 그 페이지에 `manage_perm` 이 있는 사람(허락하려면 공유할 수 있어야 한다). */
async function approversOfGuestRequest(tx: Tx, workspaceId: string, pageId: string): Promise<string[]> {
  const admins = await tx.query<{ user_id: string }>(
    `SELECT user_id FROM workspace_member
      WHERE workspace_id = $1 AND status = 'active' AND role IN ('owner', 'membership_admin')`,
    [workspaceId],
  )
  if (admins.length === 0) return []
  const holding = await membersWith(tx, workspaceId, [pageId], 'manage_perm', admins.map((a) => a.user_id))
  return [...(holding.get(pageId) ?? [])]
}

// ── 목록 ──────────────────────────────────────────────────────────────

export type PendingGuestRequest = {
  readonly id: string
  readonly requesterId: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly inviteeEmail: string
  readonly level: GuestLevel
  readonly message: string | null
  readonly createdAt: Date
}

/**
 * 이 페이지의 대기 중인 게스트 추가 요청 — 처리할 수 있는 사람(owner · membership_admin 이면서 그 페이지 공유 게이트를 지난다)에게만, 오래된 것부터.
 * 요청 정책이 꺼져도 이미 있는 요청은 보인다. 처리할 수 없는 사람 · 볼 수 없는 페이지는 빈 목록이 아니라 `forbidden` · `not_found`.
 */
export async function listGuestRequests(ctx: SessionContext, pageId: string): Promise<GuestRequestResult<readonly PendingGuestRequest[]>> {
  if (!isLoginSession(ctx) || !canDecideGuestRequest(ctx.role)) return fail('forbidden')
  return withReadTransaction(async (tx) => {
    if ((await liveNode(tx, ctx.workspaceId, pageId)) === null) return fail('not_found')
    const denied = await shareGateIn(tx, ctx, pageId)
    if (denied !== null) return fail(denied)
    const rows = await tx.query<{
      id: string
      requester_id: string
      name: string | null
      email: string | null
      invitee_email: string
      requested_level: GuestLevel
      message: string | null
      created_at: Date
    }>(
      `SELECT r.id, r.requester_id, u.name, ue.email::text AS email, r.invitee_email::text AS invitee_email, r.requested_level, r.message, r.created_at
         FROM access_request r
         JOIN "user" u ON u.id = r.requester_id
         LEFT JOIN user_email ue ON ue.id = u.primary_email_id
        WHERE r.workspace_id = $1 AND r.node_id = $2 AND r.kind = 'add_guest' AND r.status = 'pending'
        ORDER BY r.created_at, r.id`,
      [ctx.workspaceId, pageId],
    )
    return {
      ok: true,
      value: rows.map((r) => ({
        id: r.id,
        requesterId: r.requester_id,
        requesterName: r.name ?? '',
        requesterEmail: r.email,
        inviteeEmail: r.invitee_email,
        level: r.requested_level,
        message: r.message,
        createdAt: r.created_at,
      })),
    } as const
  })
}

// ── 처리 ──────────────────────────────────────────────────────────────

type Locked = { readonly id: string; readonly node_id: string; readonly invitee_email: string; readonly requested_level: string; readonly status: string }

/**
 * 처리할 요청을 잠근다 — 순서는 **처리하는 사람(지금의 역할) → 요청 → 페이지가 살아 있나 → 공유 게이트 → 상태**. 게이트가 상태보다 먼저다(공유할 수
 * 없는 사람에게 "이미 처리됨"을 말하면 그 요청의 사정을 알려 준다). 거부는 아무것도 쓰지 않는다.
 */
async function openDecision(
  tx: Tx,
  ctx: SessionContext,
  pageId: string,
  requestId: string,
): Promise<{ ok: true; request: Locked } | { ok: false; reason: GuestRequestFailure }> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  const role = await currentRoleIn(tx, ctx)
  if (role === null || !canDecideGuestRequest(role)) return fail('forbidden')
  const request = await tx.queryMaybe<Locked>(
    `SELECT id, node_id, invitee_email::text AS invitee_email, requested_level, status FROM access_request
      WHERE id = $1 AND workspace_id = $2 AND node_id = $3 AND kind = 'add_guest' FOR UPDATE`,
    [requestId, ctx.workspaceId, pageId],
  )
  if (request === null || (await liveNode(tx, ctx.workspaceId, request.node_id)) === null) return fail('not_found')
  const denied = await shareGateIn(tx, ctx, request.node_id)
  if (denied !== null) return fail(denied)
  if (request.status !== 'pending') return fail('decided')
  return { ok: true, request }
}

async function decide(tx: Tx, ctx: SessionContext, requestId: string, status: 'approved' | 'ignored'): Promise<void> {
  await tx.query(`UPDATE access_request SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [requestId, status, ctx.userId])
}

export type ApproveGuestRequestOutcome = {
  readonly email: string
  readonly level: GuestLevel
  /** 초대의 결과 — 계정이 있으면 `member`(이미 멤버) · `guest`, 없으면 `pending`(메일에 실을 토큰을 든다). */
  readonly invite: Extract<GuestInviteResult, { ok: true }>['value']
}

/**
 * 요청을 허락한다 — 허락하는 사람의 컨텍스트로 `inviteGuestToPage` 와 같은 본체를 같은 트랜잭션에서 부르고(공유 게이트 · 정책 · 게스트 한도를
 * 다시 지난다) 요청을 `approved` 로 닫는다. 거부면 트랜잭션이 되돌아가 요청은 대기 그대로고 그 까닭(`guest_limit` 등)을 돌려준다.
 * 레벨은 고른 것(게스트 레벨만) 또는 요청한 레벨. 초대 메일은 부르는 쪽이 커밋 뒤에 보낸다(`invite.as === 'pending'` 의 `token`).
 */
export async function approveAddGuestRequest(
  ctx: SessionContext,
  pageId: string,
  requestId: string,
  input: { readonly level?: unknown } = {},
): Promise<GuestRequestResult<ApproveGuestRequestOutcome>> {
  if (input.level !== undefined && input.level !== null && !isGuestLevel(input.level)) return fail('invalid_level')
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, pageId, requestId)
    if (!opened.ok) return opened
    const { request } = opened
    const level: GuestLevel = isGuestLevel(input.level) ? input.level : isGuestLevel(request.requested_level) ? request.requested_level : 'view'

    const invited = await inviteGuestToPageIn(tx, ctx, request.node_id, request.invitee_email, level)
    if (!invited.ok) return fail(invited.reason)
    await decide(tx, ctx, request.id, 'approved')
    return { ok: true, value: { email: request.invitee_email, level, invite: invited.value } } as const
  })
}

/** 요청을 무시한다 — 아무것도 만들지 않고, 요청한 사람에게 알리지 않는다. */
export async function ignoreAddGuestRequest(ctx: SessionContext, pageId: string, requestId: string): Promise<GuestRequestResult<null>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, pageId, requestId)
    if (!opened.ok) return opened
    await decide(tx, ctx, opened.request.id, 'ignored')
    return { ok: true, value: null } as const
  })
}
