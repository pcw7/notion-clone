/**
 * 블록을 페이지로 바꾸기 — `/api/workspaces/[workspaceId]/pages/[pageId]/turn-into-page` (MV-2 · F-01-06)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-2]. 공개 API · 자동화에는 열지 않는다(로그인 세션만).
 *
 *   POST `{ blockIds }` — `[pageId]` 본문의 블록을 그 자리의 하위 페이지로. 200 `{ ok, pages: [{ blockId, pageId, title }] }`
 *     404 not_found · 403 forbidden · 409 locked · suggestion · unsupported · 400 not_text · has_page · synced · invalid · too_deep · too_long ·
 *     413 too_large
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { turnBlocksIntoPages, type TurnIntoPageFailure } from '@/lib/block/turn-into-page'
import { isUuid } from '@/lib/ids'

const STATUS: Readonly<Record<TurnIntoPageFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  locked: 409,
  suggestion: 409,
  unsupported: 409,
  not_text: 400,
  has_page: 400,
  synced: 400,
  invalid: 400,
  too_deep: 400,
  too_long: 400,
  too_large: 413,
}

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/turn-into-page'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const body = (await request.json().catch(() => null)) as { blockIds?: unknown } | null
  if (body === null || !Array.isArray(body.blockIds) || !body.blockIds.every((id) => typeof id === 'string' && isUuid(id))) {
    return Response.json({ error: 'invalid' }, { status: 400 })
  }
  const result = await turnBlocksIntoPages(session.ctx, pageId, body.blockIds as string[])
  if (!result.ok) return Response.json({ error: result.reason, message: result.message }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, ...result.value })
}
