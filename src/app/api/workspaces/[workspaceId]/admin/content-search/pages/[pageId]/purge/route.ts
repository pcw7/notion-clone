/**
 * POST /api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/purge — 휴지통 페이지 즉시 영구 삭제 (74번 트랙 CS-3 · F-07-15)
 *
 * 보관 기간을 기다리지 않고 `purged` 로 옮긴다(`purgePage` 와 같은 뜻 — 행의 물리 삭제는 기존 잡이 한다). 삭제 루트만 · 휴지통의 것만. 본문 없음.
 * 응답 `{ pageId, purgedDescendants }` — 화면이 그 줄을 뺀다.
 */

import { purgeAsAdmin } from '@/lib/search/admin-content-actions'

import { NO_STORE, errorResponse, grantOf } from '../../../_actions'

export async function POST(_request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/purge'>): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const granted = await grantOf(workspaceId, { moderate: true })
  if (!granted.ok) return granted.response
  const result = await purgeAsAdmin(granted.grant, pageId)
  if (!result.ok) return errorResponse(result.reason)
  return Response.json(result.value, { headers: NO_STORE })
}
