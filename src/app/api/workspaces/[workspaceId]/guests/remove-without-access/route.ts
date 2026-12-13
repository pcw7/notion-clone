/**
 * POST /api/workspaces/[workspaceId]/guests/remove-without-access — 접근하는 페이지가 없는 게스트를 한꺼번에 내보낸다 (GP-1 · F-06-09)
 *
 * 본문 없음. 한 번에 최대 200명 — 남은 수를 `remaining` 으로 돌려준다(`removeGuestsWithoutAccess`). owner · membership_admin 만.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { removeGuestsWithoutAccess } from '@/lib/workspace/guest'
import { guestManageResponse } from '@/lib/workspace/guest-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/guests/remove-without-access'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const done = await removeGuestsWithoutAccess(session.ctx)
  if (!done.ok) return guestManageResponse(done)
  return Response.json({ ok: true, removed: done.value.removed, remaining: done.value.remaining })
}
