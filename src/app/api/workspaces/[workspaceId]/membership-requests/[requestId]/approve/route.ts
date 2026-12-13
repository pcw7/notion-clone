/**
 * POST /api/workspaces/[workspaceId]/membership-requests/[requestId]/approve — 게스트의 멤버 요청을 허락한다 (RQ-5 · F-06-15)
 *
 * owner · membership_admin 만. 같은 트랜잭션에서 게스트를 멤버로 올리고(기본 teamspace 에 함께 들어간다) 요청을 닫는다. 그사이 이미 멤버가 됐으면 승격 없이
 * 닫고 `{ promoted: false, reason }` 로 답한다. 이미 처리된 요청은 409 `decided`. 메일은 보내지 않는다(이미 이 워크스페이스의 사람이다).
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { approveMembershipRequest } from '@/lib/workspace/membership-request'
import { membershipRequestResponse } from '@/lib/workspace/membership-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/membership-requests/[requestId]/approve'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, requestId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(requestId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await approveMembershipRequest(session.ctx, requestId)
  if (!result.ok) return membershipRequestResponse(result)
  const outcome = result.value
  if (!outcome.promoted) return Response.json({ ok: true, promoted: false, reason: outcome.reason })
  return Response.json({ ok: true, promoted: true, teamspaces: outcome.teamspaces })
}
