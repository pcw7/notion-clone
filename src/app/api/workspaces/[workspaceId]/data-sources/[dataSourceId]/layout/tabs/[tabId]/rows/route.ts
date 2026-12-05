/**
 * 관련 데이터베이스 탭의 행 — GET `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs/[tabId]/rows` (LT-1 · F-16-08)
 *
 * 쿼리: `currentPageId`(지금 연 행 페이지 — 이 소스의 행이고 보는 사람이 볼 수 있어야 한다 · 아니면 404 · 주지 않으면 0행) · `cursor` · `limit`.
 *
 * 탭 뷰는 보통 뷰 주소(`/views/[viewId]/rows`)로 읽히지 않는다(VW2 — 404) · 결과는 캐시하지 않는다(16) — 행마다 다른 답이다.
 * 필터 · 정렬을 요청에서 받지 않는 것은 보통 뷰와 같다(저장된 것을 쓴다 · 고치려면 `PATCH …/tabs/[tabId]`).
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readLayoutTabRows } from '@/lib/database/layout-tab'
import { failureResponse, layoutTabFailureStatus, rowJson } from '@/lib/database/http'
import { readViewerToday } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs/[tabId]/rows'>

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, tabId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const params = new URL(request.url).searchParams
  const rawLimit = Number(params.get('limit'))
  const read = await readLayoutTabRows(session.ctx, dataSourceId, tabId, {
    currentPageId: params.get('currentPageId'),
    cursor: params.get('cursor'),
    ...(Number.isFinite(rawLimit) && rawLimit > 0 ? { limit: rawLimit } : {}),
    today: await readViewerToday(),
  })
  if (!read.ok) return failureResponse(layoutTabFailureStatus(read.reason), read)
  const headers = { 'Cache-Control': 'private, no-store' }
  return Response.json(
    {
      ok: true,
      view: read.value.view,
      columns: read.value.view.columns,
      rows: read.value.rows.map(rowJson),
      hasMore: read.value.hasMore,
      nextCursor: read.value.nextCursor,
    },
    { headers },
  )
}
