/**
 * POST /api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/unpublish — 게시 취소 (74번 트랙 CS-3 · F-07-15)
 *
 * 그 페이지를 웹에 여는 **게시 루트**를 끈다(하위 게시로 공개된 페이지면 루트 — 그 아래가 함께 닫힌다). 본문 없음.
 * 응답 `{ item, rootId }` — item 은 그 줄의 새 메타데이터(화면이 그 줄만 바꾼다). 판정은 `openAdminContentGrant`(소유자 · Enterprise).
 */

import { unpublishAsAdmin } from '@/lib/search/admin-content-actions'

import { NO_STORE, errorResponse, grantOf } from '../../../_actions'

export async function POST(_request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/unpublish'>): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const granted = await grantOf(workspaceId, { moderate: true })
  if (!granted.ok) return granted.response
  const result = await unpublishAsAdmin(granted.grant, pageId)
  if (!result.ok) return errorResponse(result.reason)
  return Response.json(result.value, { headers: NO_STORE })
}
