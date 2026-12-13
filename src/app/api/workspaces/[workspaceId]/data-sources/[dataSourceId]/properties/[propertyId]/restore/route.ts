/**
 * 지운 속성 되살리기 — POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/restore` (PR-1 · F-03-02)
 *
 * 본문(선택): `{ expectedVersion? }`. 셀 값은 지울 때 남아 있었으므로 그대로 돌아온다. 맨 뒤 자리로 서고 뷰에도 다시 들어간다.
 * 거부: 없는 · 지우지 않은 속성 404 · 권한 403 · 같은 이름이 살아 있다(`duplicate_name`) · ID 속성 · 검증 속성이 이미 있다
 * (`unique_id_exists` · `verification_exists`) · 잠김 · 버전 어긋남은 409. 이름을 자동으로 바꿔 주지 않는다.
 *
 * 되살리면 스키마 버전이 오르고 `created` 신호가 난다 — 다른 탭 · 다른 사람의 화면은 지울 때와 같은 길로 스키마를 다시 받는다.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { restoreProperty } from '@/lib/database/property'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/restore'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { expectedVersion?: unknown }

  const restored = await restoreProperty(
    session.ctx,
    dataSourceId,
    propertyId,
    typeof body.expectedVersion === 'string' ? body.expectedVersion : undefined,
  )
  if (!restored.ok) return failureResponse(propertyFailureStatus(restored.reason), restored)
  return Response.json({ ok: true, schema: restored.value })
}
