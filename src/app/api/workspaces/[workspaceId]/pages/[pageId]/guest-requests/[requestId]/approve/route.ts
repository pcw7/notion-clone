/**
 * POST /api/workspaces/[workspaceId]/pages/[pageId]/guest-requests/[requestId]/approve — 게스트 추가 요청을 허락한다 (RQ-4 · F-06-15)
 *
 * `{ "level"?: "view" | "comment" | "edit" }` — 없으면 요청한 레벨. owner · membership_admin 이면서 그 페이지를 공유할 수 있는 사람만.
 * 허락은 그 사람의 컨텍스트로 이메일 초대(`inviteGuestToPage`)와 같은 본체를 지난다 — 게스트 한도에 닿았으면 403 `guest_limit` 이고 요청은 대기
 * 그대로다. 계정이 없으면 초대 메일을 보낸다(`as: "pending"` · 커밋 뒤 · 기존 이메일 초대와 같은 길). 이미 처리된 요청은 409 `decided`.
 */

import { asBlockId, isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { approveAddGuestRequest } from '@/lib/workspace/guest-request'
import { guestRequestResponse } from '@/lib/workspace/guest-request-http'
import { sendWorkspaceInvite } from '@/lib/workspace/invite-mailer'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/guest-requests/[requestId]/approve'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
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

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { level?: unknown }

  const result = await approveAddGuestRequest(session.ctx, pageId, requestId, { level: body.level })
  if (!result.ok) return guestRequestResponse(result)

  const { invite, email, level } = result.value
  if (invite.as === 'pending') {
    const devLink = await sendWorkspaceInvite({
      to: invite.email,
      token: invite.token,
      workspaceName: null,
      appUrl: process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin,
    })
    return Response.json({
      ok: true,
      as: 'pending',
      email,
      level,
      ...(process.env.NODE_ENV === 'production' ? {} : devLink ? { devLink } : {}),
    })
  }
  return Response.json({ ok: true, as: invite.as, email, level })
}
