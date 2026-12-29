/**
 * 데이터베이스의 뷰 — GET/POST `/api/workspaces/[workspaceId]/databases/[databaseId]/views` (보드 4a조각)
 *
 * 정본: 00-canonical-data-model.md §3.6 · 04-database-views.md F-04-01 (뷰 컨테이너)
 *
 * W8 은 뷰를 **고르기만** 했다(뷰 타입이 table 하나라 두 번째 뷰를 만들 이유가 약했다). 보드가 들어오며
 * 만들 이유가 생겼다. 보드는 그룹이 필수라 `groupBy` 를 함께 받고, 없으면 서버가 고른다(F-04-03 의 규칙 —
 * `view.ts` `resolveGroupBy`). 고를 것이 없으면 `group_required` 다 — 화면이 select 프로퍼티를 먼저 만든다.
 *
 * `dataSourceId` 로 볼 data source 를 고른다(8e-1 · F-04-23). 이 데이터베이스에 붙은 것이 아니면 404 · 없으면 부착 순서의 첫째다.
 *
 * `personal: true` 면 나만 보는 뷰다(OV-1) — 볼 수 있으면 만든다(잠겨도) · 한 사람이 한 데이터베이스에 20개까지(409 `too_many_views`). 목록은
 * 공유 뷰 뒤에 **내** 개인 뷰를 싣는다.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { createView, type MvpViewType } from '@/lib/database/view'
import { listViews } from '@/lib/database/view-read'
import { viewFailureStatus } from '@/lib/database/http'
import type { GroupBy } from '@/lib/database/group'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/databases/[databaseId]/views'>


export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(databaseId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const views = await listViews(session.ctx, databaseId)
  if (!views.ok) return Response.json({ error: views.reason }, { status: viewFailureStatus(views.reason) })
  return Response.json({ ok: true, views: views.value })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(databaseId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { name?: unknown; type?: unknown; groupBy?: unknown; dataSourceId?: unknown; personal?: unknown }
  // 모양이 틀린 값을 "공유 뷰"로 읽지 않는다 — 나만 보려던 뷰가 모두의 탭에 선다
  if (body.personal !== undefined && typeof body.personal !== 'boolean') return Response.json({ error: 'invalid_input' }, { status: 400 })
  if (body.dataSourceId !== undefined && (typeof body.dataSourceId !== 'string' || !isUuid(body.dataSourceId))) {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const created = await createView(session.ctx, databaseId, {
    ...(typeof body.name === 'string' ? { name: body.name } : {}),
    ...(typeof body.type === 'string' ? { type: body.type as MvpViewType } : {}),
    ...(typeof body.groupBy === 'object' && body.groupBy !== null ? { groupBy: body.groupBy as GroupBy } : {}),
    ...(typeof body.dataSourceId === 'string' ? { dataSourceId: body.dataSourceId } : {}),
    personal: body.personal === true,
  })
  if (!created.ok) {
    return Response.json(
      { error: created.reason, ...(created.issues ? { issues: created.issues } : {}) },
      { status: viewFailureStatus(created.reason) },
    )
  }
  return Response.json({ ok: true, view: created.value }, { status: 201 })
}
