/**
 * GET /api/workspaces/[workspaceId]/pages/[pageId]/move/targets?q= — 옮기기 창의 목적지 목록 (F-02-08 · MT-1)
 *
 * `{ targets, more }`. 창을 **열 때** 묻는다(화면 서버 렌더에 싣지 않는다 — 행이 많은 워크스페이스에서 화면마다 값을 냈다).
 * 상한 50 · 자손 거르기 · 권한은 질의 안에서(`searchMoveTargets`). 옮길 것을 볼 수 없으면 404 · 볼 수만 있으면 403 — 옮기기와 같은 답.
 */

import { asBlockId } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { MOVE_TARGET_QUERY_MAX, MoveError, searchMoveTargets } from '@/lib/block/move-page'
import { moveErrorResponse } from '@/lib/block/move-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/move/targets'>

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: rawPageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(rawPageId)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const q = new URL(request.url).searchParams.get('q') ?? ''
  try {
    const { targets, more } = await searchMoveTargets(session.ctx, pageId, q.slice(0, MOVE_TARGET_QUERY_MAX))
    return Response.json({ ok: true, targets, more })
  } catch (e) {
    if (e instanceof MoveError) return moveErrorResponse(e)
    throw e
  }
}
