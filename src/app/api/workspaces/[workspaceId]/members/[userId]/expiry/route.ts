/**
 * 임시 멤버의 기한 — TM-1 (F-06-02)
 *
 *   PUT `/api/workspaces/[workspaceId]/members/[userId]/expiry`  `{ expiresAt: ISO | null }`  →  `{ ok, expiresAt }`
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 TM-1]. 누가는 내보내기와 같다(로그인 세션 · owner · membership_admin · 자기 자신은 안 된다).
 * `null` 이면 임시를 푼다. `expiresAt` 이 없으면 400 이다(빠뜨린 요청이 기한을 풀지 않게).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { isUuid } from '@/lib/ids'
import { setMemberExpiry } from '@/lib/workspace/member'
import { memberManageResponse } from '@/lib/workspace/member-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/members/[userId]/expiry'>

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, userId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(userId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const body = (await request.json().catch(() => null)) as { expiresAt?: unknown } | null
  const set = await setMemberExpiry(session.ctx, userId, body?.expiresAt)
  if (!set.ok) return memberManageResponse(set)
  return Response.json({ ok: true, ...set.value })
}
