/**
 * 속성 복제 — POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/duplicate` (HM-1 · F-03-02)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 HM-1]. 본문 없음. 새 속성의 스키마 요약과 이름을 돌려준다.
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { duplicateProperty } from '@/lib/database/property-duplicate'
import { convertFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/duplicate'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await duplicateProperty(session.ctx, dataSourceId, propertyId)
  if (!result.ok) return Response.json({ error: result.reason }, { status: convertFailureStatus(result.reason) })
  const property = result.value.schema.properties.find((p) => p.id === result.value.propertyId)
  return Response.json({ ok: true, property, name: result.value.name }, { status: 201 })
}
