/**
 * POST /api/workspaces/[workspaceId]/pages/[pageId]/leave — 받은 페이지에서 스스로 나간다 (GL-1)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 GL-1]. 데이터베이스의 id 도 받는다(부여가 걸리는 노드는 둘 다다). 로그인 세션만.
 *
 *   200 `{ ok: true, stillVisible }`   404 not_found   403 forbidden   409 no_direct_grant · would_orphan
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { asBlockId } from '@/lib/ids'
import { leavePage, type LeavePageFailure } from '@/lib/permissions/leave'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/leave'>

const STATUS: Readonly<Record<LeavePageFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  no_direct_grant: 409,
  would_orphan: 409,
}

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const left = await leavePage(session.ctx, pageId)
  if (!left.ok) return Response.json({ error: left.reason }, { status: STATUS[left.reason] })
  return Response.json({ ok: true, stillVisible: left.stillVisible })
}
