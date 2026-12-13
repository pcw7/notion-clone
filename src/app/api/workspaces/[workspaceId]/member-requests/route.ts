/**
 * /api/workspaces/[workspaceId]/member-requests — 멤버 추가 요청 (RQ-3 · F-06-15)
 *
 *   POST  `{ "email": "...", "message"?: "..." }` — 초대할 수 없는 멤버가 "이 사람을 들여 주세요" 요청한다. 멤버(역할 member)의
 *         로그인 세션만 · 정책이 켜져 있을 때만. 거부 코드는 `member-request-http.ts`.
 *   GET   — 대기 중인 요청 목록. owner · membership_admin 만.
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { listAddMemberRequests, requestAddMember } from '@/lib/workspace/member-request'
import { memberRequestResponse } from '@/lib/workspace/member-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/member-requests'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { email?: unknown; message?: unknown }

  const result = await requestAddMember(session.ctx, { email: body.email, message: body.message })
  if (!result.ok) return memberRequestResponse(result)
  return Response.json({ ok: true, requestId: result.value.requestId })
}

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const result = await listAddMemberRequests(session.ctx)
  if (!result.ok) return memberRequestResponse(result)
  return Response.json({ requests: result.value })
}
