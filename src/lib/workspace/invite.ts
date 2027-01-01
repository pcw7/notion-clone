/**
 * 워크스페이스 이메일 초대 · 수락 — F-14-10
 *
 * 정본: docs/research/14-auth-accounts.md F-14-10
 *
 * ① 이메일 초대와 ② 비밀 초대 링크(IL-1 — 발급 · 끄기는 `invite-link.ts`, 수락은 여기)가 같은 수락 함수를 지난다.
 *
 * ③ 허용 이메일 도메인으로 참여(DJ-1 — 저절로가 아니라 눌러서)는 `email-domains.ts` 가 하고, 멤버가 되는 글만 여기 것을 쓴다.
 *
 * 여기서 구현하지 않는 것:
 *   ④ SAML JIT — F-14-11
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { hasVerifiedEmailIn } from '../auth/account-email.ts'
import { resolveUserByEmail } from '../auth/resolve-user.ts'
import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { isUuid } from '../ids.ts'
import { queryMaybe } from '../db/pool.ts'
import { roleMayInviteGuestsIn } from './security-policy.ts'
import { recordAuditIn } from '../audit/audit.ts'
import { withCommandTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { grantFromInviteIn } from '../permissions/acl.ts'
import { membersWith } from '../permissions/effective.ts'
import type { Level } from '../permissions/levels.ts'
import { elevateGuestIn } from './guest.ts'
import { joinDefaultTeamspaces } from './teamspace.ts'

/** 초대에 부여할 수 있는 역할. guest 는 페이지 단위라 워크스페이스 초대 대상이 아니다. */
export const INVITABLE_ROLES = ['owner', 'membership_admin', 'member'] as const
export type InvitableRole = (typeof INVITABLE_ROLES)[number]

/** 초대를 보낼 수 있는 역할. 정본 §3.3 의 역할 체계 기준. */
const CAN_INVITE: ReadonlySet<string> = new Set(['owner', 'membership_admin'])

/**
 * 초대를 보내고 · 대기 중인 초대를 보고 · 취소할 수 있는 역할인가 — owner · membership_admin. 역할 **이름**으로 묻는다(CLAUDE.md).
 * 화면(홈의 "멤버 초대" 절)과 명령이 같은 답을 쓴다.
 */
export function canInvite(role: WorkspaceRole): boolean {
  return CAN_INVITE.has(role)
}

export const INVITE_TTL_DAYS = 7

/**
 * 초대 토큰 해시.
 *
 * 토큰은 고엔트로피 난수라 느린 KDF 가 필요 없다 — 세션 토큰과 같은 규약이다.
 * 원문은 메일에만 존재한다. (정본 §3.2 [정정 2026-09-09])
 */
export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function tokenMatches(token: string, storedHash: string): boolean {
  const a = Buffer.from(hashInviteToken(token), 'hex')
  const b = Buffer.from(storedHash, 'hex')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

// ── 발급 ──────────────────────────────────────────────────────────────

export type CreateInviteInput = {
  readonly email: string
  readonly role: InvitableRole
}

export type CreateInviteOutcome =
  | { readonly ok: true; readonly inviteId: string; readonly token: string }
  | {
      readonly ok: false
      readonly reason: 'forbidden' | 'already_member' | 'already_invited'
    }

/**
 * 초대 발급(IV-1 · A9) — 세션을 받는다. 워크스페이스 · 초대한 사람은 `ctx` 에서. 로그인 세션만(개인 토큰 · 위임은 사람을 다루지 않는다).
 * 권한은 트랜잭션 **안에서** 초대한 사람의 멤버십을 지금 다시 읽어 판정한다(`FOR SHARE` — 역할 바꾸기 · 내보내기의 `FOR UPDATE` 와
 * 맞물린다). 세션의 역할은 요청을 받을 때의 것이라 그 사이에 내려갔거나 정지됐을 수 있다 — 다르면 지금 것이 이긴다.
 */
export async function createEmailInvite(
  ctx: SessionContext,
  input: CreateInviteInput,
): Promise<CreateInviteOutcome> {
  return withTransaction((tx) => createEmailInviteIn(tx, ctx, input))
}

/**
 * 초대 발급의 본체 — 부르는 쪽의 트랜잭션 안에서(멤버 추가 요청의 허락이 요청 닫기와 같은 트랜잭션에서 초대를 만든다 · RQ-3).
 * 판정 · 규칙은 `createEmailInvite` 와 같다 — 초대한 사람의 멤버십을 지금 다시 읽는다. 쓴 뒤에 거부를 돌려주지 않는다(거부는 모두 쓰기 앞).
 */
export async function createEmailInviteIn(tx: Tx, ctx: SessionContext, input: CreateInviteInput): Promise<CreateInviteOutcome> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }

  const email = input.email.trim()

  // 초대 권한은 역할로 판정한다. ACL 은 페이지 축이고 멤버십은 워크스페이스 축이라 acl_entry 를 거치지 않는다.
  const inviter = await tx.queryMaybe<{ role: string }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  if (inviter === null || !CAN_INVITE.has(inviter.role)) {
    return { ok: false, reason: 'forbidden' } as const
  }
  // 관리 역할(owner · membership_admin)로 들이는 것은 owner 만(정본 §3.3 [보강] 멤버 내보내기 · 역할 바꾸기 ① · 10o-1) — 전에는
  // membership_admin 이 다른 사람을 owner 로 초대할 수 있었다(자기보다 높은 역할을 만드는 길)
  if ((input.role === 'owner' || input.role === 'membership_admin') && inviter.role !== 'owner') {
    return { ok: false, reason: 'forbidden' } as const
  }
  const workspaceId: string = ctx.workspaceId
  const inviterUserId: string = ctx.userId

  // 이미 멤버인가. 이메일이 그 계정의 **별칭**일 수도 있으므로 주소 → 계정 해석을 지난다(AC-2 · 정본 [보강 AC-0] ④).
  // (F-14-10 엣지 케이스: "초대된 주소가 이미 그 계정의 별칭 → 이미 멤버로 판정.
  //  좌석 중복 금지") 멤버가 아닌 계정의 주소(대표 · 별칭)와 아무의 것도 아닌 주소는 응답이 같다 — 초대는 주소로 기다린다.
  const account = await resolveUserByEmail(email, { tx })
  const member =
    account === null
      ? null
      : await tx.queryMaybe<{ status: string }>(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [
          workspaceId,
          account.userId,
        ])
  if (member && member.status === 'active') {
    return { ok: false, reason: 'already_member' } as const
  }

  // 대기 중인 초대가 이미 있으면 역할만 갱신한다.
  // (F-14-10: "초대 수락 전 관리자가 역할 변경 → pending 초대의 role 을 갱신")
  // 게스트의 대기 초대(7g-1)는 다른 초대다 — 페이지 하나를 받는 초대를 워크스페이스 멤버 초대로 바꾸지 않는다.
  const pending = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM workspace_invite
      WHERE workspace_id = $1 AND email = $2 AND role <> 'guest'
        AND revoked_at IS NULL AND accepted_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())`,
    [workspaceId, email],
  )

  const token = randomBytes(32).toString('base64url')

  if (pending) {
    // 토큰도 새로 발급한다 — 이전 메일의 링크는 무효가 된다.
    // 역할이 바뀐 초대를 옛 링크로 수락할 수 있으면 안 된다.
    await tx.query(
      `UPDATE workspace_invite
          SET role = $2, token_hash = $3, created_by = $4, created_at = now(),
              expires_at = now() + ($5 || ' days')::interval
        WHERE id = $1`,
      [pending.id, input.role, hashInviteToken(token), inviterUserId, String(INVITE_TTL_DAYS)],
    )
    await auditInvited(tx, workspaceId, inviterUserId, pending.id, email, input.role, true)
    return { ok: true, inviteId: pending.id, token } as const
  }

  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO workspace_invite
       (id, workspace_id, kind, email, token_hash, role, created_by, created_at, expires_at)
     VALUES (gen_random_uuid(), $1, 'email', $2, $3, $4, $5, now(),
             now() + ($6 || ' days')::interval)
     RETURNING id`,
    [
      workspaceId,
      email,
      hashInviteToken(token),
      input.role,
      inviterUserId,
      String(INVITE_TTL_DAYS),
    ],
  )

  await auditInvited(tx, workspaceId, inviterUserId, row.id, email, input.role, false)
  return { ok: true, inviteId: row.id, token } as const
}

/**
 * 이 이메일이 지금 이 워크스페이스에서 어떤 상태인가 — `member`(이미 활성 멤버 · 별칭 포함 AC-2) · `invited`(대기 중인 멤버 초대가 있다 —
 * 게스트의 대기 초대는 다른 초대라 세지 않는다) · null. 멤버 추가 요청이 만들 때와 허락할 때 같이 묻는다(RQ-3).
 */
export async function emailStateIn(tx: Tx, workspaceId: string, email: string): Promise<'member' | 'invited' | null> {
  const account = await resolveUserByEmail(email, { tx })
  if (account !== null) {
    const member = await tx.queryMaybe<{ status: string }>(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [
      workspaceId,
      account.userId,
    ])
    if (member !== null && member.status === 'active') return 'member'
  }
  const pending = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM workspace_invite
      WHERE workspace_id = $1 AND email = $2 AND role <> 'guest'
        AND revoked_at IS NULL AND accepted_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())`,
    [workspaceId, email],
  )
  return pending === null ? null : 'invited'
}

/** 감사 로그(F-11-12 — 6d-1) — 누구를 들이려 했는가가 감사의 목적이라 받는 주소를 남긴다. */
function auditInvited(tx: Tx, workspaceId: string, inviterUserId: string, inviteId: string, email: string, role: string, renewed: boolean) {
  return recordAuditIn(tx, {
    type: 'workspace.member_invited',
    workspaceId,
    actorUserId: inviterUserId,
    target: { type: 'invite', id: inviteId },
    metadata: { email, role, renewed },
  })
}

// ── 조회 ──────────────────────────────────────────────────────────────

export type InvitePreview = {
  readonly inviteId: string
  readonly workspaceId: string
  readonly workspaceName: string
} & (
  | {
      readonly kind: 'email'
      readonly email: string
      /** 게스트 초대면 `guest`(7g-1) — 페이지 하나를 받는다. 수락 화면은 페이지 제목을 싣지 않는다(받기 전에는 볼 수 없다). */
      readonly role: InvitableRole | 'guest'
    }
  /** 초대 링크(IL-1) — 받는 사람이 정해져 있지 않다. */
  | { readonly kind: 'link'; readonly email: null; readonly role: 'member' }
)

/** 수락 화면에 보여줄 정보. 토큰이 유효할 때만 돌려준다 — 링크는 만든 사람이 지금 초대할 수 없으면 죽은 것이다(수락과 같은 답). */
export async function previewInvite(token: string): Promise<InvitePreview | null> {
  const row = await queryMaybe<{
    id: string
    workspace_id: string
    workspace_name: string
    kind: string
    email: string | null
    role: string
    token_hash: string
    creator_role: WorkspaceRole | null
  }>(
    `SELECT i.id, i.workspace_id, w.name AS workspace_name,
            i.kind, i.email::text AS email, i.role, i.token_hash, m.role AS creator_role
       FROM workspace_invite i
       JOIN workspace w ON w.id = i.workspace_id
       LEFT JOIN workspace_member m ON m.workspace_id = i.workspace_id AND m.user_id = i.created_by AND m.status = 'active'
      WHERE i.token_hash = $1
        AND i.revoked_at IS NULL
        AND i.accepted_at IS NULL
        AND (i.expires_at IS NULL OR i.expires_at > now())
        AND w.deleted_at IS NULL`,
    [hashInviteToken(token)],
  )

  if (!row || !tokenMatches(token, row.token_hash)) return null

  const base = { inviteId: row.id, workspaceId: row.workspace_id, workspaceName: row.workspace_name }
  if (row.kind === 'link') {
    return row.creator_role !== null && canInvite(row.creator_role) ? { ...base, kind: 'link', email: null, role: 'member' } : null
  }
  return { ...base, kind: 'email', email: row.email as string, role: row.role as InvitableRole | 'guest' }
}

/**
 * 이 초대가 이 계정 앞인가 — 수락 화면이 "받기" 단추와 "다른 계정" 안내를 가른다. 수락(`acceptInvite`)과 같은 해석이다(AC-2): 초대받은
 * 주소가 이 계정의 검증된 어느 주소든(별칭 포함) 이 계정 앞이다. 전에는 대표 주소만 견주어 별칭 앞의 초대를 받을 길이 없었다.
 */
export async function isInviteFor(invite: Pick<InvitePreview, 'email'>, userId: string): Promise<boolean> {
  if (invite.email === null) return false // 초대 링크는 누구 앞이 아니다
  return (await resolveUserByEmail(invite.email))?.userId === userId
}

// ── 수락 ──────────────────────────────────────────────────────────────

export type AcceptInviteOutcome =
  | {
      readonly ok: true
      readonly workspaceId: string
      /** 이 워크스페이스에서의 역할 — 게스트 초대를 받은 기존 멤버는 원래 역할 그대로다. */
      readonly role: InvitableRole | 'guest'
      /** 게스트 초대면 받은 페이지 — 화면이 그리로 간다(7g-1). */
      readonly pageId?: string
    }
  | {
      readonly ok: false
      readonly reason:
        | 'invalid'
        | 'email_mismatch'
        | 'already_member'
        /** 게스트 초대인데 페이지가 살아 있지 않거나, 초대한 사람이 이제 그 페이지를 공유할 수 없다(7g-1 · 정본 게스트 ⑨ (c)). */
        | 'page_unavailable'
        /** 받는 사람의 멤버십이 멈춰 있다 · 초대 링크면 링크를 만든 뒤에 나갔거나 내보내졌다(IL-1). */
        | 'unavailable'
        /** 초대 링크를 받는 계정에 검증된 이메일이 하나도 없다(IL-1). */
        | 'unverified'
    }

/**
 * 초대를 수락한다.
 *
 * 초대받은 이메일과 로그인한 계정이 일치하는지 확인한다. 별칭도 인정한다
 * (F-14-07). 그렇지 않으면 링크를 가진 아무나 남의 초대를 가로챌 수 있다.
 */
export async function acceptInvite(
  token: string,
  userId: string,
): Promise<AcceptInviteOutcome> {
  // 거부는 아무것도 바꾸지 않는다(§3.3-158) — 게스트 초대는 멤버십을 쓴 뒤에 부여를 쓰므로 그 사이의 거부가 되돌아가야 한다.
  return withCommandTransaction(async (tx) => {
    // 링크(IL-1)는 잠금 · 조건이 다르다. 종류는 바뀌지 않는 칸이라 잠그기 전에 읽어도 된다
    const found = await tx.queryMaybe<{ kind: string }>(`SELECT kind FROM workspace_invite WHERE token_hash = $1`, [hashInviteToken(token)])
    if (found?.kind === 'link') return acceptLinkInvite(tx, token, userId)

    // FOR UPDATE 로 잠근다. 같은 초대를 동시에 수락하면 좌석이 두 번 소비된다.
    const invite = await tx.queryMaybe<GuestInviteRow>(
      `SELECT i.id, i.workspace_id, i.email::text AS email, i.role, i.token_hash,
              i.page_id, i.page_level, i.created_by, i.created_at
         FROM workspace_invite i
         JOIN workspace w ON w.id = i.workspace_id
        WHERE i.token_hash = $1
          AND i.revoked_at IS NULL
          AND i.accepted_at IS NULL
          AND (i.expires_at IS NULL OR i.expires_at > now())
          AND w.deleted_at IS NULL
        FOR UPDATE OF i`,
      [hashInviteToken(token)],
    )

    if (!invite || !tokenMatches(token, invite.token_hash)) {
      return { ok: false, reason: 'invalid' } as const
    }

    // 초대받은 주소가 이 계정의 **검증된** 이메일(대표 · 별칭)이어야 한다 — 주소 → 계정 해석(AC-2). 받는 때는 지금이다: 초대한 뒤에
    // 이 주소를 별칭으로 확인한 계정이 이어받는다. 남이 걸어 둔 확인 대기는 받지 못한다(아무 주소나 걸어 남의 초대를 가져가지 못하게).
    // 받는 사람 행을 먼저 잡는다 — 주소 더하기 · 빼기도 사람 행을 먼저 잡으므로(같은 순서 · 교착 없음) 수락과 그 주소 빼기가 겹치지 않는다.
    // NO KEY UPDATE — 그 사람을 가리키는 행을 쓰는 다른 명령(FK 의 KEY SHARE)은 막지 않는다.
    await tx.query(`SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [userId])
    const owner = await resolveUserByEmail(invite.email, { tx })
    if (owner?.userId !== userId) {
      return { ok: false, reason: 'email_mismatch' } as const
    }

    if (invite.role === 'guest') return acceptGuestInvite(tx, invite, userId)

    const existing = await tx.queryMaybe<{ status: string }>(
      `SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
      [invite.workspace_id, userId],
    )
    if (existing && existing.status === 'active') {
      return { ok: false, reason: 'already_member' } as const
    }

    // 좌석 상한은 없다 — 좌석은 세기만 한다(정본 [보강 SE-1]).
    const role = invite.role as InvitableRole
    await joinAsMemberIn(tx, { workspaceId: invite.workspace_id, userId, role, joinMethod: 'invite_email', via: 'invite' })

    await tx.query(
      `UPDATE workspace_invite
          SET accepted_at = now(), accepted_by_user_id = $2
        WHERE id = $1`,
      [invite.id, userId],
    )

    return { ok: true, workspaceId: invite.workspace_id, role } as const
  })
}

/**
 * 멤버가 되는 글 — 이메일 초대 · 초대 링크(IL-1) · 허용 도메인 참여(DJ-1)가 함께 쓴다. **받을 수 있는지는 부르는 쪽이 물었다**(이메일 소유 ·
 * 링크 · 도메인의 조건 · 이미 활성 멤버가 아니다). 멤버십 UPSERT · 기본 teamspace · 권한 세대 · 감사.
 */
export async function joinAsMemberIn(
  tx: Tx,
  input: {
    readonly workspaceId: string
    readonly userId: string
    readonly role: InvitableRole
    readonly joinMethod: 'invite_email' | 'invite_link' | 'allowed_domain'
    readonly via: 'invite' | 'invite_link' | 'allowed_domain'
  },
): Promise<void> {
  const { workspaceId, userId, role } = input
  // 멤버십은 삭제가 아니라 상태 전이다(불변식 M1). 30일 내 재가입이면
  // 이전 행이 status='removed' 로 남아 있으므로 UPSERT 한다.
  await tx.query(
    `INSERT INTO workspace_member
       (workspace_id, user_id, role, status, join_method, invited_by, invited_at, accepted_at)
     VALUES ($1, $2, $3, 'active', $4, NULL, NULL, now())
     ON CONFLICT (workspace_id, user_id) DO UPDATE
        SET role = EXCLUDED.role,
            -- 관리 역할(AR-1)은 member · membership_admin 만 가진다 — 그 밖의 역할로 바뀌면 같이 푼다
            admin_role_id = CASE WHEN EXCLUDED.role IN ('member', 'membership_admin') THEN workspace_member.admin_role_id ELSE NULL END,
            status = 'active',
            join_method = EXCLUDED.join_method,
            accepted_at = now(),
            removed_at = NULL,
            -- 다시 들어오면 임시 기한은 없다(TM-1) — 남기면 들어오자마자 닫힌다
            is_temporary = false,
            expires_at = NULL`,
    [workspaceId, userId, role, input.joinMethod],
  )

  // 기본 teamspace 에 함께 들어간다(7c-11 · F-06-04 *"이후 가입자도 자동 추가"*). 멤버 행을 세운 뒤여야 한다 —
  // teamspace 멤버 가드(0028 ①)가 이 워크스페이스의 멤버인지 묻는다.
  await joinDefaultTeamspaces(tx, workspaceId, userId, role)

  // 멤버십이 바뀌면 권한 캐시 세대를 올린다 (정본 §3.11 캐시 키 규약).
  // Redis 미러는 W6 에서 붙인다. 지금은 DB 쪽만 올려둔다.
  await tx.query(`UPDATE "user" SET perm_gen = perm_gen + 1 WHERE id = $1`, [userId])
  await tx.query(`UPDATE workspace SET acl_epoch = acl_epoch + 1 WHERE id = $1`, [workspaceId])
  // 감사 로그(F-11-12 — 6d-1) — 들어온 사람이 행위자다
  await recordAuditIn(tx, {
    type: 'workspace.member_joined',
    workspaceId,
    actorUserId: userId,
    target: { type: 'user', id: userId },
    metadata: { role, via: input.via },
  })
}

/**
 * 초대 링크를 받는다(IL-1 · 정본 [보강 IL-1]). 링크는 여러 번 쓰므로 행을 `FOR SHARE` 로 잡는다(동시에 여럿이 들어온다) — 끄기 · 다시
 * 만들기의 UPDATE 와는 맞물려, 끈 뒤에 시작한 수락은 `revoked_at` 조건에 걸린다. 거부는 모두 쓰기 앞이다.
 */
async function acceptLinkInvite(tx: Tx, token: string, userId: string): Promise<AcceptInviteOutcome> {
  const link = await tx.queryMaybe<{ id: string; workspace_id: string; token_hash: string; created_by: string }>(
    `SELECT i.id, i.workspace_id, i.token_hash, i.created_by
       FROM workspace_invite i
       JOIN workspace w ON w.id = i.workspace_id
      WHERE i.token_hash = $1 AND i.kind = 'link'
        AND i.revoked_at IS NULL AND i.expires_at > now() AND w.deleted_at IS NULL
      FOR SHARE OF i`,
    [hashInviteToken(token)],
  )
  if (!link || !tokenMatches(token, link.token_hash)) return { ok: false, reason: 'invalid' } as const

  // 만든 사람이 **지금도** 초대할 수 있어야 한다 — 관리자가 떠나면 그가 뿌린 링크도 죽는다
  const creator = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [link.workspace_id, link.created_by],
  )
  if (creator === null || !canInvite(creator.role)) return { ok: false, reason: 'invalid' } as const

  await tx.query(`SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [userId])
  if (!(await hasVerifiedEmailIn(tx, userId))) return { ok: false, reason: 'unverified' } as const

  // 링크보다 뒤에 나간 사람(`left_after`)은 그 링크로 돌아오지 못한다 — 그 뒤 게스트로 다시 들어왔어도(`last_removed_at` 은 비워지지 않는다 ·
  // 0229). 시각은 DB 안에서 견준다(JS Date 는 마이크로초를 자른다)
  const existing = await tx.queryMaybe<{ role: WorkspaceRole; status: string; left_after: boolean }>(
    `SELECT m.role, m.status, coalesce(m.last_removed_at >= i.created_at, false) AS left_after
       FROM workspace_member m
       JOIN workspace_invite i ON i.id = $3
      WHERE m.workspace_id = $1 AND m.user_id = $2`,
    [link.workspace_id, userId, link.id],
  )
  if (existing?.status === 'active' && existing.role !== 'guest') return { ok: false, reason: 'already_member' } as const
  if (existing?.status === 'suspended' || existing?.left_after) return { ok: false, reason: 'unavailable' } as const
  if (existing?.status === 'active') {
    const raised = await elevateGuestIn(tx, {
      workspaceId: link.workspace_id,
      userId,
      decidedBy: link.created_by,
      joinMethod: 'invite_link',
      actorUserId: userId,
      via: 'invite_link',
    })
    // 그 사이에 빠졌거나 역할이 바뀌었다
    if (!raised.ok) return { ok: false, reason: 'unavailable' } as const
  } else {
    await joinAsMemberIn(tx, { workspaceId: link.workspace_id, userId, role: 'member', joinMethod: 'invite_link', via: 'invite_link' })
  }
  return { ok: true, workspaceId: link.workspace_id, role: 'member' } as const
}

type GuestInviteRow = {
  id: string
  workspace_id: string
  email: string
  role: string
  token_hash: string
  page_id: string | null
  page_level: string | null
  created_by: string
  created_at: Date
}

/**
 * 게스트의 대기 초대를 받아들인다(7g-1 · 정본 §3.3 게스트 ⑨) — 이메일 소유는 부르는 쪽이 이미 확인했다.
 *
 *   ① 초대한 사람이 **지금도** 그 페이지를 공유할 수 있는가 — 세션이 없으므로 판정과 같은 규칙을 그 사람으로 센다(`membersWith` ·
 *      활성 멤버 · `manage_perm`). 부여를 정한 것은 초대할 때 그 사람의 세션이었고, 이것은 그 결정을 좁히기만 한다
 *   ② 멤버십 — 이미 들어와 있으면 역할을 건드리지 않고, 멈췄으면 받지 않고, 아니면 게스트로(떠났던 사람은 돌아온다 · M1)
 *   ③ 부여 — `grantFromInviteIn`(살아 있는 페이지 · 이 워크스페이스의 사람 · 게스트는 편집까지 · 낮추지 않는다)
 *
 * 멤버십을 부여보다 먼저 쓴다(공유의 사용자 주체는 이 워크스페이스의 사람 · 7d-2) — 그 사이의 거부는 트랜잭션이 되돌린다.
 */
async function acceptGuestInvite(tx: Tx, invite: GuestInviteRow, userId: string): Promise<AcceptInviteOutcome> {
  const pageId = invite.page_id as string
  const sharers = (await membersWith(tx, invite.workspace_id, [pageId], 'manage_perm', [invite.created_by])).get(pageId)
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND lifecycle = 'live' FOR SHARE`,
    [pageId, invite.workspace_id],
  )
  if (page === null || !sharers?.has(invite.created_by)) return { ok: false, reason: 'page_unavailable' } as const
  // 보안 정책(6e-1 · 정본 [보강] 보안 정책 ②) — 초대한 사람의 **지금** 역할로. 정책이 바뀐 뒤에 받은 초대는 들어오지 않는다
  const inviter = await tx.queryMaybe<{ role: string }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'`,
    [invite.workspace_id, invite.created_by],
  )
  if (!(await roleMayInviteGuestsIn(tx, invite.workspace_id, inviter?.role ?? null))) return { ok: false, reason: 'page_unavailable' } as const

  const existing = await tx.queryMaybe<{ role: string; status: string }>(
    `SELECT role, status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 FOR UPDATE`,
    [invite.workspace_id, userId],
  )
  if (existing?.status === 'suspended') return { ok: false, reason: 'unavailable' } as const
  const active = existing?.status === 'active'
  if (!active) {
    await tx.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status, join_method, invited_by, invited_at, accepted_at)
       VALUES ($1, $2, 'guest', 'active', 'invite_email', $3, $4, now())
       ON CONFLICT (workspace_id, user_id) DO UPDATE
          SET role = 'guest', status = 'active', removed_at = NULL, join_method = 'invite_email',
              is_temporary = false, expires_at = NULL,
              invited_by = EXCLUDED.invited_by, invited_at = EXCLUDED.invited_at, accepted_at = now()`,
      [invite.workspace_id, userId, invite.created_by, invite.created_at],
    )
    await tx.query(`UPDATE "user" SET perm_gen = perm_gen + 1 WHERE id = $1`, [userId])
    await tx.query(`UPDATE workspace SET acl_epoch = acl_epoch + 1 WHERE id = $1`, [invite.workspace_id])
  }

  const granted = await grantFromInviteIn(
    tx,
    invite.workspace_id,
    pageId,
    userId,
    invite.page_level as Level,
    invite.created_by,
  )
  if (granted !== 'granted' && granted !== 'covered') return { ok: false, reason: 'page_unavailable' } as const

  await tx.query(`UPDATE workspace_invite SET accepted_at = now(), accepted_by_user_id = $2 WHERE id = $1`, [invite.id, userId])
  // 감사 로그(F-11-12 — 6d-1) — 이미 이 워크스페이스의 사람이면 들어온 것이 아니다(페이지 하나를 받았을 뿐 — 권한 변경으로 남지 않는다:
  // 초대한 사람이 이미 그 공유를 정했다)
  if (!active) {
    await recordAuditIn(tx, {
      type: 'workspace.member_joined',
      workspaceId: invite.workspace_id,
      actorUserId: userId,
      target: { type: 'user', id: userId },
      metadata: { role: 'guest', via: 'invite', pageId },
    })
  }
  return {
    ok: true,
    workspaceId: invite.workspace_id,
    role: active ? (existing.role as InvitableRole | 'guest') : 'guest',
    pageId,
  } as const
}

export type RevokeInviteFailure =
  /** 초대를 다룰 역할이 아니다(owner · membership_admin 만). */
  | 'forbidden'
  /** 그런 대기 중인 초대가 없다 — 없는 id · 다른 워크스페이스 · 이미 받아들였거나 취소했다 · 초대 링크(IL-1)의 id. */
  | 'not_found'

export type RevokeInviteResult =
  /** `email` — 취소한 초대의 주소(화면이 "누구의 초대를 취소했다"고 말한다). */
  | { readonly ok: true; readonly value: { readonly email: string | null } }
  | { readonly ok: false; readonly reason: RevokeInviteFailure }

/**
 * 대기 중인 초대를 취소한다 — 보낸 링크는 곧바로 무효가 된다(수락 화면이 "유효하지 않은 초대"). 멤버 초대와 게스트의 대기
 * 초대(7g-1) 모두 — 게스트 초대를 보낸 공유자라도 초대를 다룰 역할이 아니면 못 한다(정본 §3.3 [보강] 게스트 ⑨ (g) — 목록 · 취소는
 * 홈 · owner · membership_admin).
 *
 * 권한을 묻는 함수라 `SessionContext` 를 받는다(A9 — 7g-3 전에는 역할 문자열과 워크스페이스 id 를 따로 받았다). 역할이 먼저다 —
 * 다룰 수 없는 사람에게는 그 초대가 있는지 말하지 않는다. 만료된 초대도 취소한다(받아들일 수는 없지만 목록에서 사라지게 두는 것과
 * 같다).
 */
export async function revokeInvite(ctx: SessionContext, inviteId: string): Promise<RevokeInviteResult> {
  // 로그인 세션만 — 위임 · API 토큰은 사람을 다루지 않는다(API-1 ②)
  if (!isLoginSession(ctx) || !canInvite(ctx.role)) return { ok: false, reason: 'forbidden' }
  if (!isUuid(inviteId)) return { ok: false, reason: 'not_found' }
  const row = await queryMaybe<{ email: string | null }>(
    `UPDATE workspace_invite
        SET revoked_at = now()
      WHERE id = $1 AND workspace_id = $2 AND kind = 'email' AND revoked_at IS NULL AND accepted_at IS NULL
      RETURNING email::text AS email`,
    [inviteId, ctx.workspaceId],
  )
  return row === null ? { ok: false, reason: 'not_found' } : { ok: true, value: { email: row.email } }
}
