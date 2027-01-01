/**
 * 허용 이메일 도메인 — 소유자가 적고, 그 도메인의 검증된 이메일을 가진 사람이 첫 화면에서 참여한다 (DJ-1 · F-14-10 ③)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 DJ-1] · 마이그레이션 0230. 도메인의 모양 · 공용 메일은 `email-domain-rules.ts`.
 *
 *   · 읽기 · 넣기 · 지우기는 **소유자의 로그인 세션만** — 트랜잭션 안에서 지금 역할을 `FOR SHARE` 로 다시 읽는다(IL-1 과 같다).
 *     `membership_admin` 은 못 한다 — 기한이 없고 한 번 켜 두면 계속 열려 있는 문이다.
 *   · 참여는 아직 멤버가 아닌 사람이 부르므로 `SessionContext` 가 없다 — 로그인한 사람의 id 를 받고, 조건을 트랜잭션 안에서 다시 본다.
 *   · 이 도메인은 자기신고다(불변식 W2) — 계정을 관리하거나 신원을 주장하는 데 쓰지 않는다.
 */

import { domainToUnicode } from 'node:url'

import { recordForContextIn } from '../audit/audit.ts'
import { liveMemberSql } from '../auth/member-live.ts'
import { isLoginSession, type SessionContext, type WorkspaceRole } from '../auth/session-context.ts'
import { query } from '../db/pool.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { isPublicEmailDomain, MAX_ALLOWED_EMAIL_DOMAINS, normalizeEmailDomain } from './email-domain-rules.ts'
import { elevateGuestIn } from './guest.ts'
import { joinAsMemberIn } from './invite.ts'

const SETTING_KEY = 'members.allowed_email_domains'

export type EmailDomainFailure = 'forbidden' | 'invalid' | 'public_domain' | 'no_member' | 'too_many'

export type EmailDomainResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: EmailDomainFailure }

const fail = (reason: EmailDomainFailure) => ({ ok: false, reason }) as const

/** 지금 소유자인가 — 세션의 역할은 요청을 받을 때의 것이라 다시 읽는다. 읽기 전용 트랜잭션에서는 잠그지 않는다. */
async function isOwnerNow(tx: Tx, ctx: SessionContext, lock: boolean): Promise<boolean> {
  const actor = await tx.queryMaybe<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'${lock ? ' FOR SHARE' : ''}`,
    [ctx.workspaceId, ctx.userId],
  )
  return actor?.role === 'owner'
}

/** 이메일의 도메인 — **마지막** `@` 뒤(앞을 읽으면 `"a@회사"@밖` 이 회사로 읽힌다). 적힌 그대로의 소문자라 국제화 도메인은 한글로 남아 있을 수 있다. */
const emailDomainSql = (column: string) => `lower(substring(${column}::text from '[^@]*$'))`

/** 그 사람의 검증된 이메일(별칭까지)의 도메인 — 저장하는 모양으로 바꾸고 공용 메일은 뺀다. */
async function verifiedDomainsOf(run: (sql: string, params: unknown[]) => Promise<{ domain: string }[]>, userId: string): Promise<string[]> {
  const rows = await run(`SELECT DISTINCT ${emailDomainSql('email')} AS domain FROM user_email WHERE user_id = $1 AND verified_at IS NOT NULL`, [userId])
  const domains = rows.map((r) => normalizeEmailDomain(r.domain)).filter((d): d is string => d !== null && !isPublicEmailDomain(d))
  return [...new Set(domains)].sort()
}

export type EmailDomainSettings = {
  readonly domains: readonly string[]
  /** 이 소유자 자신의 검증된 이메일 도메인 가운데 공용이 아니고 아직 없는 것. */
  readonly suggestions: readonly string[]
}

export async function readEmailDomains(ctx: SessionContext): Promise<EmailDomainResult<EmailDomainSettings>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  return withReadTransaction(async (tx) => {
    if (!(await isOwnerNow(tx, ctx, false))) return fail('forbidden')
    const row = await tx.queryOne<{ domains: string[] }>(`SELECT allowed_email_domains AS domains FROM workspace WHERE id = $1`, [ctx.workspaceId])
    const own = await verifiedDomainsOf((sql, params) => tx.query(sql, params), ctx.userId)
    return { ok: true, value: { domains: row.domains, suggestions: own.filter((d) => !row.domains.includes(d)) } } as const
  })
}

/**
 * 워크스페이스 행을 잡고 목록을 읽는다 — 두 소유자가 겹쳐 눌러도 하나를 잃지 않는다. `FOR NO KEY UPDATE` 인 까닭: 참여가 멤버 행을 넣으며
 * 잡는 FK 의 KEY SHARE 와 부딪히지 않는다(`FOR UPDATE` 면 참여와 교착할 수 있다).
 */
async function lockedDomains(tx: Tx, workspaceId: string): Promise<string[]> {
  const row = await tx.queryOne<{ domains: string[] }>(
    `SELECT allowed_email_domains AS domains FROM workspace WHERE id = $1 FOR NO KEY UPDATE`,
    [workspaceId],
  )
  return row.domains
}

async function writeDomains(tx: Tx, ctx: SessionContext, before: readonly string[], after: readonly string[]): Promise<void> {
  await tx.query(`UPDATE workspace SET allowed_email_domains = $2 WHERE id = $1`, [ctx.workspaceId, after])
  const text = (domains: readonly string[]) => (domains.length === 0 ? null : domains.join(', '))
  await recordForContextIn(tx, ctx, 'workspace.setting_changed', {
    target: { type: 'setting', id: SETTING_KEY },
    setting: { key: SETTING_KEY, before: text(before), after: text(after) },
  })
}

/** 하나 넣기 — 이미 있으면 그대로 성공(감사 없음). */
export async function addEmailDomain(ctx: SessionContext, raw: unknown): Promise<EmailDomainResult<null>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  return withCommandTransaction<EmailDomainResult<null>>(async (tx) => {
    if (!(await isOwnerNow(tx, ctx, true))) return fail('forbidden')
    const domain = normalizeEmailDomain(raw)
    if (domain === null) return fail('invalid')
    if (isPublicEmailDomain(domain)) return fail('public_domain')
    const before = await lockedDomains(tx, ctx.workspaceId)
    if (before.includes(domain)) return { ok: true, value: null }
    // 남의 회사 도메인을 적지 못한다 — 그 도메인의 검증된 이메일을 가진 활성 멤버(게스트 말고)가 있어야 한다
    const member = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM workspace_member m
         JOIN user_email e ON e.user_id = m.user_id AND e.verified_at IS NOT NULL
        WHERE m.workspace_id = $1 AND ${liveMemberSql('m')} AND m.role <> 'guest' AND ${emailDomainSql('e.email')} = ANY($2::text[])
        LIMIT 1`,
      [ctx.workspaceId, [domain, domainToUnicode(domain)]],
    )
    if (member === null) return fail('no_member')
    if (before.length >= MAX_ALLOWED_EMAIL_DOMAINS) return fail('too_many')
    await writeDomains(tx, ctx, before, [...before, domain])
    return { ok: true, value: null }
  })
}

/** 하나 지우기 — 없으면 그대로 성공(감사 없음). 끄는 것은 소유자다(그 도메인의 멤버가 다 나가도 남는다). */
export async function removeEmailDomain(ctx: SessionContext, raw: unknown): Promise<EmailDomainResult<null>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  return withCommandTransaction<EmailDomainResult<null>>(async (tx) => {
    if (!(await isOwnerNow(tx, ctx, true))) return fail('forbidden')
    const domain = normalizeEmailDomain(raw)
    if (domain === null) return fail('invalid')
    const before = await lockedDomains(tx, ctx.workspaceId)
    if (before.includes(domain)) await writeDomains(tx, ctx, before, before.filter((d) => d !== domain))
    return { ok: true, value: null }
  })
}

export type JoinableWorkspace = {
  readonly workspaceId: string
  readonly name: string
  /** 워크스페이스 아이콘이 이모지면 그 글자. */
  readonly emoji: string | null
  /** 맞은 도메인 — 화면에 보이는 모양(국제화 도메인은 한글로). */
  readonly domain: string
}

/**
 * 첫 화면 — 참여할 수 있는 워크스페이스. 이미 멤버인 곳 · 멈춘 곳 · 나갔거나 내보내진 적이 있는 곳(다시 게스트로 들어왔어도)은 뺀다.
 * 활성 게스트에게는 보인다(올라간다). 멤버 수 · 소유자는 싣지 않는다.
 */
export async function listJoinableWorkspaces(userId: string): Promise<JoinableWorkspace[]> {
  const mine = await verifiedDomainsOf((sql, params) => query(sql, params), userId)
  if (mine.length === 0) return []
  // `deleted_at IS NULL AND allowed_email_domains <> '{}'` 는 부분 색인 ix_workspace_allowed_email_domains 의 조건 그대로다
  const rows = await query<{ id: string; name: string; emoji: string | null; domain: string }>(
    `SELECT w.id, w.name, CASE WHEN w.icon->>'type' = 'emoji' THEN w.icon->>'emoji' END AS emoji,
            (SELECT min(d) FROM unnest(w.allowed_email_domains) AS d WHERE d = ANY($2::text[])) AS domain
       FROM workspace w
      WHERE w.deleted_at IS NULL AND w.allowed_email_domains <> '{}' AND w.allowed_email_domains && $2::text[]
        AND NOT EXISTS (
          SELECT 1 FROM workspace_member m
           WHERE m.workspace_id = w.id AND m.user_id = $1
             AND (m.last_removed_at IS NOT NULL OR m.status = 'suspended' OR (m.status = 'active' AND m.role <> 'guest')))
      ORDER BY w.name, w.id
      LIMIT 50`,
    [userId, mine],
  )
  return rows.map((r) => ({ workspaceId: r.id, name: r.name, emoji: r.emoji, domain: domainToUnicode(r.domain) }))
}

export type JoinByDomainResult = { readonly ok: true; readonly workspaceId: string } | { readonly ok: false; readonly reason: 'unavailable' }

/** 거부는 하나다 — 없는 워크스페이스 · 도메인이 안 맞음 · 나간 적이 있음을 구별하지 않는다. */
const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const

/** "참여" 를 누르면 — 목록의 조건을 트랜잭션 안에서 다시 본다. 이미 멤버면 성공이다. 역할은 언제나 `member`. */
export async function joinByEmailDomain(userId: string, workspaceId: string): Promise<JoinByDomainResult> {
  if (!isUuid(workspaceId)) return UNAVAILABLE
  return withCommandTransaction<JoinByDomainResult>(async (tx) => {
    // 잠금 순서는 멤버 행 → user 행 → workspace 행([보강 LK-1]) — 워크스페이스 행을 먼저 잡지 않는다
    await tx.query(`SELECT 1 FROM workspace_member WHERE workspace_id = $1 AND user_id = $2 FOR UPDATE`, [workspaceId, userId])
    // 사람 행 — 두 번 누른 참여 · 그 사람의 주소 빼기와 줄을 선다
    await tx.query(`SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [userId])
    const existing = await tx.queryMaybe<{ role: WorkspaceRole; status: string; has_left: boolean }>(
      `SELECT role, status, last_removed_at IS NOT NULL AS has_left FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, userId],
    )
    const alive = await tx.queryMaybe<{ one: number }>(`SELECT 1 AS one FROM workspace WHERE id = $1 AND deleted_at IS NULL`, [workspaceId])
    if (alive === null) return UNAVAILABLE
    if (existing?.status === 'active' && existing.role !== 'guest') return { ok: true, workspaceId }
    if (existing?.status === 'suspended' || existing?.has_left) return UNAVAILABLE

    const mine = await verifiedDomainsOf((sql, params) => tx.query(sql, params), userId)
    const open = async () =>
      (await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM workspace WHERE id = $1 AND deleted_at IS NULL AND allowed_email_domains && $2::text[]`,
        [workspaceId, mine],
      )) !== null
    if (!(await open())) return UNAVAILABLE

    if (existing?.status === 'active') {
      const raised = await elevateGuestIn(tx, {
        workspaceId,
        userId,
        decidedBy: userId,
        joinMethod: 'allowed_domain',
        actorUserId: userId,
        via: 'allowed_domain',
      })
      if (!raised.ok) return UNAVAILABLE
    } else {
      await joinAsMemberIn(tx, { workspaceId, userId, role: 'member', joinMethod: 'allowed_domain', via: 'allowed_domain' })
    }
    // 두 가입 함수가 마지막에 워크스페이스 행을 UPDATE 해 잡았다 — 그 뒤에 다시 읽는다. 그새 도메인을 지웠으면 통째로 되돌린다
    return (await open()) ? { ok: true, workspaceId } : UNAVAILABLE
  })
}
