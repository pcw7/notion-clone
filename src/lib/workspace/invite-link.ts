/**
 * 비밀 초대 링크의 발급 · 다시 만들기 · 끄기 · 읽기 — F-14-10 ② (IL-1)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 IL-1] · 마이그레이션 0227 · 0228. 받는 쪽(수락 · 미리보기)은 `invite.ts`.
 *
 *   · 워크스페이스마다 살아 있는 링크는 하나(부분 유니크). 역할은 언제나 `member`.
 *   · DB 에는 토큰의 해시만 남는다. 관리자가 나중에 다시 복사할 수 있게 토큰은 서버 열쇠에서 파생한다 —
 *     `HMAC(HKDF(AUTH_SECRET, 'notion-clone/invite-link/v1'), inviteId)`. DB 를 덤프해도 링크가 나오지 않는다.
 *   · 권한은 IV-1 의 규칙 — 로그인 세션만 · 트랜잭션 안에서 **지금** 역할을 `FOR SHARE` 로 다시 읽는다.
 *   · 만들기 · 끄기는 워크스페이스마다 advisory 잠금으로 줄을 세운다 — 두 관리자가 겹쳐 눌러도 하나만 살고, "끄기" 가 그 사이에 선 새 링크를
 *     놓치지 않는다. 수락과는 행 잠금(`FOR SHARE` ↔ UPDATE)으로 맞물린다.
 *
 * 토큰은 감사 · 로그 · 오류에 싣지 않는다.
 */

import { createHmac, hkdfSync, randomUUID } from 'node:crypto'

import { recordForContextIn } from '../audit/audit.ts'
import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import type { InviteLinkDays } from './invite-link-days.ts'
import { canInvite, hashInviteToken } from './invite.ts'

let cachedKey: { readonly secret: string; readonly key: Buffer } | null = null

/** 링크 토큰의 열쇠 — `AUTH_SECRET` 에서 유도한다(이 용도 하나 · `fileUrlKey` 와 같은 모양). */
function inviteLinkKey(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 없다 — 초대 링크를 만들 수 없다')
  if (cachedKey?.secret !== secret) {
    cachedKey = { secret, key: Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'notion-clone/invite-link/v1', 32)) }
  }
  return cachedKey.key
}

export function inviteLinkToken(inviteId: string): string {
  return createHmac('sha256', inviteLinkKey()).update(inviteId).digest('base64url')
}

export type InviteLinkView = {
  /** 주소에 실을 토큰 — null 이면 다시 보여줄 수 없다(서버 열쇠가 바뀌었다 · 만든 사람이 이제 초대할 수 없다). 새로 만들게 한다. */
  readonly token: string | null
  readonly expiresAt: Date
  readonly createdAt: Date
  readonly createdBy: string
  /** 이 링크를 만든 뒤 초대 링크로 들어와 지금 활성인 멤버의 수. */
  readonly joined: number
}

export type InviteLinkResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: 'forbidden' }

const FORBIDDEN = { ok: false, reason: 'forbidden' } as const

/** 지금 역할이 초대할 수 있는가 — 세션의 역할은 요청을 받을 때의 것이라 다시 읽는다(IV-1). */
async function mayInviteNow(tx: Tx, ctx: SessionContext): Promise<boolean> {
  const actor = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active' FOR SHARE`,
    [ctx.workspaceId, ctx.userId],
  )
  return actor !== null && canInvite(actor.role)
}

const serialize = (tx: Tx, workspaceId: string) =>
  tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('invite-link:' || $1, 0))`, [workspaceId])

/** 살아 있는 링크 — 없거나 기한이 지났으면 null. 만들 수 있는 사람만 본다. */
export async function readInviteLink(ctx: SessionContext): Promise<InviteLinkResult<InviteLinkView | null>> {
  if (!isLoginSession(ctx)) return FORBIDDEN
  // `FOR SHARE` 는 읽기 전용 트랜잭션에서 못 잡는다 — 역할은 잠그지 않고 읽는다(읽기라 겹칠 쓰기가 없다)
  return withReadTransaction(async (tx) => {
    const actor = await tx.queryMaybe<{ role: WorkspaceRole }>(
      `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'`,
      [ctx.workspaceId, ctx.userId],
    )
    if (actor === null || !canInvite(actor.role)) return FORBIDDEN
    const row = await tx.queryMaybe<{
      id: string
      token_hash: string
      expires_at: Date
      created_at: Date
      creator_name: string
      creator_role: WorkspaceRole | null
      joined: number
    }>(
      `SELECT i.id, i.token_hash, i.expires_at, i.created_at, u.name AS creator_name, m.role AS creator_role,
              (SELECT count(*)::int FROM workspace_member j
                WHERE j.workspace_id = i.workspace_id AND j.status = 'active' AND j.join_method = 'invite_link'
                  AND j.accepted_at >= i.created_at) AS joined
         FROM workspace_invite i
         JOIN "user" u ON u.id = i.created_by
         LEFT JOIN workspace_member m ON m.workspace_id = i.workspace_id AND m.user_id = i.created_by AND m.status = 'active'
        WHERE i.workspace_id = $1 AND i.kind = 'link' AND i.revoked_at IS NULL AND i.expires_at > now()`,
      [ctx.workspaceId],
    )
    if (row === null) return { ok: true, value: null } as const
    const token = inviteLinkToken(row.id)
    const shown = row.creator_role !== null && canInvite(row.creator_role) && hashInviteToken(token) === row.token_hash
    return {
      ok: true,
      value: {
        token: shown ? token : null,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        createdBy: row.creator_name,
        joined: row.joined,
      },
    } as const
  })
}

/** 만들기이자 다시 만들기 — 한 트랜잭션에서 옛 것을 끄고 새 행을 세운다. */
export async function createInviteLink(ctx: SessionContext, days: InviteLinkDays): Promise<InviteLinkResult<{ inviteId: string; token: string }>> {
  if (!isLoginSession(ctx)) return FORBIDDEN
  return withCommandTransaction(async (tx) => {
    await serialize(tx, ctx.workspaceId)
    if (!(await mayInviteNow(tx, ctx))) return FORBIDDEN
    const old = await revokeLiveIn(tx, ctx.workspaceId)
    const inviteId = randomUUID()
    const token = inviteLinkToken(inviteId)
    await tx.query(
      `INSERT INTO workspace_invite (id, workspace_id, kind, token_hash, role, created_by, created_at, expires_at)
       VALUES ($1, $2, 'link', $3, 'member', $4, now(), now() + ($5 || ' days')::interval)`,
      [inviteId, ctx.workspaceId, hashInviteToken(token), ctx.userId, String(days)],
    )
    await recordForContextIn(tx, ctx, 'workspace.invite_link_created', {
      target: { type: 'invite', id: inviteId },
      metadata: { days, renewed: old.some((r) => r.alive) },
    })
    return { ok: true, value: { inviteId, token } } as const
  })
}

/** 끄기 — 켜진 것이 없으면 그대로 성공이다(감사도 남기지 않는다). */
export async function revokeInviteLink(ctx: SessionContext): Promise<InviteLinkResult<{ revoked: boolean }>> {
  if (!isLoginSession(ctx)) return FORBIDDEN
  return withCommandTransaction(async (tx) => {
    await serialize(tx, ctx.workspaceId)
    if (!(await mayInviteNow(tx, ctx))) return FORBIDDEN
    const [row] = await revokeLiveIn(tx, ctx.workspaceId)
    if (row !== undefined) {
      await recordForContextIn(tx, ctx, 'workspace.invite_link_revoked', { target: { type: 'invite', id: row.id } })
    }
    return { ok: true, value: { revoked: row !== undefined } } as const
  })
}

/** 끄지 않은 링크(기한이 지난 것도)를 끈다. `alive` — 기한이 남아 있었는가. */
function revokeLiveIn(tx: Tx, workspaceId: string) {
  return tx.query<{ id: string; alive: boolean }>(
    `UPDATE workspace_invite SET revoked_at = now()
      WHERE workspace_id = $1 AND kind = 'link' AND revoked_at IS NULL
      RETURNING id, expires_at > now() AS alive`,
    [workspaceId],
  )
}
