/**
 * 관련 데이터베이스 탭의 행 — GET `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs/[tabId]/rows` (LT-1 · F-16-08)
 *
 * 쿼리: `currentPageId`(지금 연 행 페이지 — 이 소스의 행이고 보는 사람이 볼 수 있어야 한다 · 아니면 404 · 주지 않으면 0행) · `cursor` · `limit`.
 *
 * 탭 뷰는 보통 뷰 주소(`/views/[viewId]/rows`)로 읽히지 않는다(VW2 — 404) · 결과는 캐시하지 않는다(16) — 행마다 다른 답이다.
 * 필터 · 정렬을 요청에서 받지 않는 것은 보통 뷰와 같다(저장된 것을 쓴다 · 고치려면 `PATCH …/tabs/[tabId]`).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { createLayoutTabRow, readLayoutTabRows } from '@/lib/database/layout-tab'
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
    today: await readViewerToday(session.ctx),
  })
  if (!read.ok) return failureResponse(layoutTabFailureStatus(read.reason), read)
  // private, no-cache — no-store 는 JS 로 받은 페이지를 뒤로 가기 캐시에서 뺀다(FX-17 · 정본 [보강 ST-2] ⑧ 끝)
  const headers = { 'Cache-Control': 'private, no-cache' }
  return Response.json(
    {
      ok: true,
      view: read.value.view,
      columns: read.value.view.columns,
      rows: read.value.rows.map(rowJson),
      hasMore: read.value.hasMore,
      nextCursor: read.value.nextCursor,
      canCreate: read.value.canCreate,
      access: read.value.access,
      formulaPlan: read.value.formulaPlan,
      ...read.value.extras,
    },
    { headers },
  )
}

/**
 * POST `{ currentPageId, title? }` — 탭 안의 새 행(LT-3 · F-16-08): 대상 표에 행을 만들고 그 행의 짝 relation 에 현재 행을 넣는다(한 트랜잭션).
 * 권한은 보통 행 만들기 · relation 쓰기와 같다 — 만들 수 없으면 403 · 탭이 서지 않거나 현재 행을 볼 수 없으면 404. 응답은 `{ ok, rowId, row }`.
 */
export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, tabId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as { currentPageId?: unknown; title?: unknown }
  if (typeof body.currentPageId !== 'string') return Response.json({ error: 'invalid_tab' }, { status: 400 })

  const created = await createLayoutTabRow(session.ctx, dataSourceId, tabId, { currentPageId: body.currentPageId, title: body.title })
  if (!created.ok) return failureResponse(layoutTabFailureStatus(created.reason), created)
  return Response.json({ ok: true, rowId: created.value.rowId, row: rowJson(created.value.row) }, { status: 201 })
}
