/**
 * POST /api/workspaces/[workspaceId]/member-requests/[requestId]/ignore — 멤버 추가 요청을 무시한다 (RQ-3 · F-06-15)
 *
 * owner · membership_admin 만. 요청한 사람에게 알리지 않는다(접근 요청과 같다). 이미 처리된 요청은 409 `decided`.
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { ignoreAddMemberRequest } from '@/lib/workspace/member-request'
import { memberRequestResponse } from '@/lib/workspace/member-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/member-requests/[requestId]/ignore'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, requestId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(requestId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await ignoreAddMemberRequest(session.ctx, requestId)
  if (!result.ok) return memberRequestResponse(result)
  return Response.json({ ok: true })
}
