/**
 * 내 패스키 목록 — GET `/api/workspaces/[workspaceId]/account/passkeys` (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ⑥ — `id` · `label` · `created_at` · `last_used_at` · `backup_eligible` 만(공개 키 · cred_id 를 내보내지 않는다).
 */

import { listPasskeys } from '@/lib/auth/passkey'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { passkeyFailure, passkeyJson } from './http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/account/passkeys'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const result = await listPasskeys(session.ctx)
  if (!result.ok) return passkeyFailure(result.reason)
  return Response.json({ passkeys: result.value.map(passkeyJson) })
}
