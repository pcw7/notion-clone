/**
 * POST /api/workspaces/[workspaceId]/membership-requests/[requestId]/ignore — 게스트의 멤버 요청을 무시한다 (RQ-5 · F-06-15)
 *
 * owner · membership_admin 만. 요청한 사람에게 알리지 않는다(접근 요청과 같다). 이미 처리된 요청은 409 `decided`.
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { ignoreMembershipRequest } from '@/lib/workspace/membership-request'
import { membershipRequestResponse } from '@/lib/workspace/membership-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/membership-requests/[requestId]/ignore'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, requestId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(requestId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await ignoreMembershipRequest(session.ctx, requestId)
  if (!result.ok) return membershipRequestResponse(result)
  return Response.json({ ok: true })
}
