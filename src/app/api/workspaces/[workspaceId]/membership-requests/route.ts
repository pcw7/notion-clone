/**
 * /api/workspaces/[workspaceId]/membership-requests — 게스트의 멤버 요청 (RQ-5 · F-06-15)
 *
 *   POST  `{ "message"?: "..." }` — 게스트가 "멤버가 되고 싶습니다" 요청한다. 게스트(역할 guest)의 로그인 세션만 · 정책이 켜져 있을 때만.
 *         거부 코드는 `membership-request-http.ts`.
 *   GET   — 대기 중인 요청 목록(지금 들어와 있는 게스트의 것만). owner · membership_admin 만.
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { listMembershipRequests, requestMembership } from '@/lib/workspace/membership-request'
import { membershipRequestResponse } from '@/lib/workspace/membership-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/membership-requests'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { message?: unknown }

  const result = await requestMembership(session.ctx, { message: body.message })
  if (!result.ok) return membershipRequestResponse(result)
  return Response.json({ ok: true, requestId: result.value.requestId })
}

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const result = await listMembershipRequests(session.ctx)
  if (!result.ok) return membershipRequestResponse(result)
  return Response.json({ requests: result.value })
}
