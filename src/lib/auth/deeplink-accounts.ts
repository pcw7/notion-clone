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
import { canEnterWorkspace, hashSessionToken, type ContextAuthMethod, type WorkspaceRole } from './session-context.ts'

export type DeepLinkAccount = {
  readonly userId: string
  readonly name: string
  readonly email: string
}

export type DeepLinkChoice = {
  readonly workspaceName: string
  readonly accounts: readonly DeepLinkAccount[]
}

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
    role: string
    auth_method: string
    sso_enforced: boolean
  }>(
    `SELECT s.token_hash, s.user_id, u.name, ue.email, w.name AS workspace_name, m.role, s.auth_method,
            COALESCE(sc.enforced, false) AS sso_enforced
       FROM user_session s
       JOIN "user" u ON u.id = s.user_id AND u.status = 'active' AND u.deleted_at IS NULL
       JOIN workspace_member m ON m.user_id = s.user_id AND m.workspace_id = $2 AND m.status = 'active'
       JOIN workspace w ON w.id = m.workspace_id AND w.deleted_at IS NULL
       LEFT JOIN sso_config sc ON sc.workspace_id = m.workspace_id
       LEFT JOIN user_email ue ON ue.id = u.primary_email_id
      WHERE s.token_hash = ANY($1::text[])
        AND s.revoked_at IS NULL AND s.expires_at > now()
        AND (s.mfa_satisfied OR NOT EXISTS (SELECT 1 FROM mfa_method mm WHERE mm.user_id = s.user_id AND mm.confirmed_at IS NOT NULL))`,
    [hashes, workspaceId],
  )
  const byHash = new Map(rows.map((r) => [r.token_hash, r]))
  const seen = new Set<string>()
  const accounts: DeepLinkAccount[] = []
  let workspaceName = ''
  for (const hash of hashes) {
    const row = byHash.get(hash)
    if (row === undefined || seen.has(row.user_id)) continue
    if (!canEnterWorkspace({ ssoEnforced: row.sso_enforced, authMethod: row.auth_method as ContextAuthMethod, role: row.role as WorkspaceRole })) continue
    seen.add(row.user_id)
    workspaceName = row.workspace_name
    accounts.push({ userId: row.user_id, name: row.name, email: row.email ?? '' })
  }
  return accounts.length === 0 ? null : { workspaceName, accounts }
}
