/**
 * 뷰 복제 — POST `/api/workspaces/[workspaceId]/views/[viewId]/duplicate` (OV-1 · F-04-01)
 *
 * 정본: 00-canonical-data-model.md §3.6 `view.owner_user_id` [보강 OV-1]
 *
 *   { personal: true }   내 개인 뷰로 — 볼 수 있으면 된다(잠겨도). 내 개인 필터 · 정렬을 합친, 내가 보던 그대로다. 20개까지(409 `too_many_views`)
 *   { personal: false }  공유 뷰로(생략하면 이것) — `edit_structure`. 공유 값만 베낀다
 *
 * 폼 · 대시보드 · 위젯은 400 `unsupported_type`. 답은 새 뷰다(201).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { duplicateView } from '@/lib/database/view-tabs'
import { viewFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/views/[viewId]/duplicate'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(viewId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { personal?: unknown }
  // 모양이 틀린 값을 "공유 뷰"로 읽지 않는다 — 나만 보려던 뷰가 모두의 탭에 선다
  if (body.personal !== undefined && typeof body.personal !== 'boolean') return Response.json({ error: 'invalid_input' }, { status: 400 })

  const copied = await duplicateView(session.ctx, viewId, { personal: body.personal === true })
  if (!copied.ok) return Response.json({ error: copied.reason }, { status: viewFailureStatus(copied.reason) })
  return Response.json({ ok: true, view: copied.value }, { status: 201 })
}
