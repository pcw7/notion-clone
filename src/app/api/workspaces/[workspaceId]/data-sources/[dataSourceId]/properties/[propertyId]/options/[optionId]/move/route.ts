/**
 * 옵션 순서 바꾸기 — POST `{ beforeOptionId } | { afterOptionId }` (+ `expectedVersion`)
 * `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/options/[optionId]/move`
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 OP-1] · 03-database-core.md F-03-04 · F-03-05
 *
 * PATCH(이름 · 색 · 그룹) 와 따로 둔 까닭 — 옮기기는 "이름 · 색을 바꾼다" 가 아니라 형제 사이의 자리 이동이고(페이지 옮기기 `…/move`
 * 와 같은 꼴), 놓을 자리 검사(둘 중 하나 · 같은 그룹)가 PATCH 의 검사와 겹치지 않는다. 스키마를 고칠 수 있는 사람(`edit_structure`)만.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { moveSelectOption } from '@/lib/database/property-options'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/options/[optionId]/move'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId, optionId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { beforeOptionId?: unknown; afterOptionId?: unknown; expectedVersion?: unknown }

  // 자리의 모양 · 같은 속성의 옵션인가 · status 의 같은 그룹인가는 라이브러리가 판정한다(`invalid_position` · `not_found`)
  const moved = await moveSelectOption(
    session.ctx,
    dataSourceId,
    propertyId,
    optionId,
    {
      ...('beforeOptionId' in body ? { beforeOptionId: body.beforeOptionId } : {}),
      ...('afterOptionId' in body ? { afterOptionId: body.afterOptionId } : {}),
    },
    typeof body.expectedVersion === 'string' ? body.expectedVersion : undefined,
  )
  if (!moved.ok) return failureResponse(propertyFailureStatus(moved.reason), moved)
  return Response.json({ ok: true, ...moved.value })
}
