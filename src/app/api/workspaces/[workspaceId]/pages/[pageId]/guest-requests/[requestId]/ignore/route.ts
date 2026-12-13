/**
 * POST /api/workspaces/[workspaceId]/pages/[pageId]/guest-requests/[requestId]/ignore — 게스트 추가 요청을 무시한다 (RQ-4 · F-06-15)
 *
 * owner · membership_admin 이면서 그 페이지를 공유할 수 있는 사람만. 요청한 사람에게 알리지 않는다(접근 요청과 같다). 이미 처리된 요청은 409 `decided`.
 */

import { asBlockId, isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { ignoreAddGuestRequest } from '@/lib/workspace/guest-request'
import { guestRequestResponse } from '@/lib/workspace/guest-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/guest-requests/[requestId]/ignore'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw, requestId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  if (!isUuid(requestId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await ignoreAddGuestRequest(session.ctx, pageId, requestId)
  if (!result.ok) return guestRequestResponse(result)
  return Response.json({ ok: true })
}
