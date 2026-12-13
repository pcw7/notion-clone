/**
 * POST /api/workspaces/[workspaceId]/pages/[pageId]/guest-requests — 게스트 추가를 요청한다 (RQ-4 · F-06-15)
 *
 * `{ "email": "...", "level": "view" | "comment" | "edit", "message"?: "..." }`. 정책이 멤버의 게스트 초대를 막았을 때, 그 페이지를 공유할 수 있는
 * 멤버가 관리자에게 "이 사람을 게스트로 들여 주세요" 한다(로그인 세션만). 정책이 막지 않았으면 409 `not_needed`(바로 초대하면 된다) ·
 * 요청 정책이 꺼져 있으면 403 `policy_disabled`. 거부 코드는 `guest-request-http.ts`.
 */

import { asBlockId } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { requestAddGuest } from '@/lib/workspace/guest-request'
import { guestRequestResponse } from '@/lib/workspace/guest-request-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/guest-requests'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { email?: unknown; level?: unknown; message?: unknown }

  const result = await requestAddGuest(session.ctx, pageId, { email: body.email, level: body.level, message: body.message })
  if (!result.ok) return guestRequestResponse(result)
  return Response.json({ ok: true, requestId: result.value.requestId })
}
