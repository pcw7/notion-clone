/**
 * 옵션을 이름순으로 늘어놓기 — POST `{ direction: 'asc' | 'desc' }` (+ `expectedVersion`)
 * `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/options/sort`
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 OP-2]. 스키마를 고칠 수 있는 사람(`edit_structure`)만. 공개 API(`/v1`)에는 열지 않는다.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { sortSelectOptions } from '@/lib/database/property-options'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/options/sort'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { direction?: unknown; expectedVersion?: unknown }

  const sorted = await sortSelectOptions(
    session.ctx,
    dataSourceId,
    propertyId,
    body.direction,
    typeof body.expectedVersion === 'string' ? body.expectedVersion : undefined,
  )
  if (!sorted.ok) return failureResponse(propertyFailureStatus(sorted.reason), sorted)
  return Response.json({ ok: true, ...sorted.value })
}
