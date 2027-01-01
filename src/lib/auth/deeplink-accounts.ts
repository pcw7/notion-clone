/**
 * 딥링크에서 계정 고르기 — 지금 계정은 멤버가 아니지만 함께 로그인한 다른 계정이 멤버다 (MA-1 · F-14-07)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 MA-1]
 *
 * `/w/{ws}/…` 링크를 열었는데 지금 계정이 그 워크스페이스의 멤버가 아니면(`not_a_member` · `member_inactive`) 이 브라우저에 함께 로그인한
 * 다른 계정 중 **그 워크스페이스에 들어올 수 있는** 계정을 찾는다. 있으면 화면이 "다른 계정으로 열 수 있습니다"를 말한다.
 *
 * 들어올 수 있다 = 게이트(`resolveSessionContext`)의 조건 그대로 — 살아 있는 세션 · 계정이 active · **둘째 단계를 거친** 세션(둘째 단계 전의
 * 세션은 신원이 증명되지 않았다 — 스위처가 그 계정의 워크스페이스를 감추는 것과 같다) · 활성 멤버(게스트 포함) · 지운 워크스페이스가 아님 ·
 * SSO 강제면 `canEnterWorkspace`. 멈춘 · 초대만 받은 · 떠난 멤버십은 아니다.
 *
 * **싣는 것** — 사람(id · 이름 · 이메일)과 워크스페이스 이름뿐. 토큰은 싣지 않는다(바꾸기는 사람의 id 로 서버가 쿠키에서 찾는다). 그 계정이
 * 멤버라서 이름을 보여도 되고, 없으면 빈 결과라 아무것도 드러나지 않는다(없는 워크스페이스와 구별되지 않는다 — 7g-2 (b)).
 */

import { query } from '../db/pool.ts'
import { readWorkspaceIcon, type WorkspaceIcon } from '../workspace/icon.ts'
import { liveMemberSql } from './member-live.ts'
import { canEnterWorkspace, hashSessionToken, type ContextAuthMethod, type WorkspaceRole } from './session-context.ts'

export type DeepLinkAccount = {
  readonly userId: string
  readonly name: string
  readonly email: string
}

export type DeepLinkChoice = {
  readonly workspaceName: string
  /** 워크스페이스 아이콘(WI-1). */
  readonly workspaceIcon: WorkspaceIcon | null
  readonly accounts: readonly DeepLinkAccount[]
}

/**
 * "들어올 수 있다"의 조건 — 두 함수(딥링크 · 처음 화면 MA-2)가 같은 조각을 쓴다. 한쪽만 고치면 안 되는 조건이라 한 곳에 둔다.
 * `memberExtra` 는 멤버십 조인에 덧붙는 조건(워크스페이스 하나로 좁힐 때).
 */
const entrableFrom = (memberExtra: string): string => `
       FROM user_session s
       JOIN "user" u ON u.id = s.user_id AND u.status = 'active' AND u.deleted_at IS NULL
       JOIN workspace_member m ON m.user_id = s.user_id AND ${liveMemberSql('m')} ${memberExtra}
       JOIN workspace w ON w.id = m.workspace_id AND w.deleted_at IS NULL
       LEFT JOIN sso_config sc ON sc.workspace_id = m.workspace_id
       LEFT JOIN user_email ue ON ue.id = u.primary_email_id`
/** 토큰 해시 목록이 `$1` — 살아 있는 세션 · 둘째 단계를 거친 세션. */
const ENTRABLE_SESSION_WHERE = `
      WHERE s.token_hash = ANY($1::text[])
        AND s.revoked_at IS NULL AND s.expires_at > now()
        AND (s.mfa_satisfied OR NOT EXISTS (SELECT 1 FROM mfa_method mm WHERE mm.user_id = s.user_id AND mm.confirmed_at IS NOT NULL))`

/** 이 워크스페이스에 들어올 수 있는 다른 계정들(쿠키 순서) — 없으면 null. `tokens` 는 지금 계정을 뺀 목록 쿠키의 세션들. */
export async function accountsForWorkspace(tokens: readonly string[], workspaceId: string): Promise<DeepLinkChoice | null> {
  if (tokens.length === 0) return null
  const hashes = tokens.map(hashSessionToken)
  const rows = await query<{
    token_hash: string
    user_id: string
    name: string
    email: string | null
    workspace_name: string
    workspace_icon: unknown
    role: string
    auth_method: string
    sso_enforced: boolean
  }>(
    `SELECT s.token_hash, s.user_id, u.name, ue.email, w.name AS workspace_name, w.icon AS workspace_icon, m.role, s.auth_method,
            COALESCE(sc.enforced, false) AS sso_enforced
       ${entrableFrom('AND m.workspace_id = $2')}
       ${ENTRABLE_SESSION_WHERE}`,
    [hashes, workspaceId],
  )
  const byHash = new Map(rows.map((r) => [r.token_hash, r]))
  const seen = new Set<string>()
  const accounts: DeepLinkAccount[] = []
  let workspaceName = ''
  let workspaceIcon: WorkspaceIcon | null = null
  for (const hash of hashes) {
    const row = byHash.get(hash)
    if (row === undefined || seen.has(row.user_id)) continue
    if (!canEnterWorkspace({ ssoEnforced: row.sso_enforced, authMethod: row.auth_method as ContextAuthMethod, role: row.role as WorkspaceRole })) continue
    seen.add(row.user_id)
    workspaceName = row.workspace_name
    workspaceIcon = readWorkspaceIcon(row.workspace_icon)
    accounts.push({ userId: row.user_id, name: row.name, email: row.email ?? '' })
  }
  return accounts.length === 0 ? null : { workspaceName, workspaceIcon, accounts }
}

export type OtherAccountWorkspace = { readonly workspaceId: string; readonly name: string; readonly icon: WorkspaceIcon | null; readonly role: string }
export type OtherAccountWorkspaces = DeepLinkAccount & { readonly workspaces: readonly OtherAccountWorkspace[] }

/**
 * 처음 화면(MA-2 · F-14-07)의 "다른 계정" — 함께 로그인한 다른 계정마다 들어갈 수 있는 워크스페이스들. 조건은 `accountsForWorkspace` 와
 * 같다(워크스페이스 조건만 없다). 쿠키 순서 · 같은 사람은 한 번(앞선 토큰) · `activeUserId` 와 같은 사람은 뺀다 · 워크스페이스는 만든 순서 ·
 * 들어갈 곳이 없는 계정은 뺀다. 토큰은 싣지 않는다. 목록은 권한의 근거가 아니다 — 들어갈 때 게이트를 다시 거친다.
 */
export async function workspacesOfOtherAccounts(tokens: readonly string[], activeUserId: string | null): Promise<OtherAccountWorkspaces[]> {
  if (tokens.length === 0) return []
  const hashes = tokens.map(hashSessionToken)
  const rows = await query<{
    token_hash: string
    user_id: string
    name: string
    email: string | null
    workspace_id: string
    workspace_name: string
    workspace_icon: unknown
    role: string
    auth_method: string
    sso_enforced: boolean
  }>(
    `SELECT s.token_hash, s.user_id, u.name, ue.email, w.id AS workspace_id, w.name AS workspace_name, w.icon AS workspace_icon, m.role, s.auth_method,
            COALESCE(sc.enforced, false) AS sso_enforced
       ${entrableFrom('')}
       ${ENTRABLE_SESSION_WHERE}
      ORDER BY w.created_at, w.id`,
    [hashes],
  )
  const byHash = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!canEnterWorkspace({ ssoEnforced: r.sso_enforced, authMethod: r.auth_method as ContextAuthMethod, role: r.role as WorkspaceRole })) continue
    const list = byHash.get(r.token_hash)
    if (list) list.push(r)
    else byHash.set(r.token_hash, [r])
  }
  const seen = new Set<string>()
  const result: OtherAccountWorkspaces[] = []
  for (const hash of hashes) {
    const list = byHash.get(hash)
    if (list === undefined) continue
    const first = list[0]!
    if (first.user_id === activeUserId || seen.has(first.user_id)) continue
    seen.add(first.user_id)
    result.push({
      userId: first.user_id,
      name: first.name,
      email: first.email ?? '',
      workspaces: list.map((r) => ({ workspaceId: r.workspace_id, name: r.workspace_name, icon: readWorkspaceIcon(r.workspace_icon), role: r.role })),
    })
  }
  return result
}
