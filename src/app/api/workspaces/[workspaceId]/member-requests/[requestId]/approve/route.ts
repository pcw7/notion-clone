/**
 * POST /api/workspaces/[workspaceId]/member-requests/[requestId]/approve — 멤버 추가 요청을 허락한다 (RQ-3 · F-06-15)
 *
 * owner · membership_admin 만. 같은 트랜잭션에서 초대(역할 member)를 만들고 요청을 닫은 뒤, **초대 메일을 보낸다**(기존 초대와 같은 길).
 * 그사이 그 사람이 멤버가 됐거나 초대가 있으면 새 초대 없이 닫고 `{ invited: false, reason }` 로 답한다. 이미 처리된 요청은 409 `decided`.
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { sendWorkspaceInvite } from '@/lib/workspace/invite-mailer'
import { approveAddMemberRequest } from '@/lib/workspace/member-request'
import { memberRequestResponse } from '@/lib/workspace/member-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/member-requests/[requestId]/approve'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, requestId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(requestId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await approveAddMemberRequest(session.ctx, requestId)
  if (!result.ok) return memberRequestResponse(result)

  const outcome = result.value
  if (!outcome.invited) return Response.json({ ok: true, invited: false, email: outcome.email, reason: outcome.reason })

  const devLink = await sendWorkspaceInvite({
    to: outcome.email,
    token: outcome.token,
    workspaceName: null,
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin,
  })
  return Response.json({
    ok: true,
    invited: true,
    email: outcome.email,
    inviteId: outcome.inviteId,
    ...(process.env.NODE_ENV === 'production' ? {} : devLink ? { devLink } : {}),
  })
}
