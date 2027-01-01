/**
 * GET /api/workspaces/[workspaceId]/export/summary — 내려받기 전에 무엇이 들어가는가 (F-09-14)
 *
 * 쿼리는 `/export` 와 같다. 내려받기와 **같은 준비**(`prepareExport`)를 돌리고 ZIP 대신 개수 · 크기
 * 상한만 준다. 거부도 같은 상태 코드다 — 요약이 통과하면 내려받기도 통과한다(그 사이에 내용이 늘어
 * 상한을 넘는 경우만 예외다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { exportMayPrepare, prepareExport } from '@/lib/export/download'
import { exportRejectionStatus, exportScopeOf, exportShapeOf, exportSummaryJson, exportViewOf } from '@/lib/export/http'
import { exportRateGate } from '@/lib/export/rate'
import { readViewerTimeZone, readViewerToday } from '@/lib/settings/time-zone-cookie'

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/export/summary'>,
): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const url = new URL(request.url)
  const viewId = exportViewOf(url)
  const scope = exportScopeOf(url)
  // 형식 · 하위 페이지(EX-2) — 내려받기와 같은 읽기 · 같은 400
  const shape = exportShapeOf(url)
  if (shape === null) return Response.json({ error: 'invalid_query' }, { status: 400 })
  // 세션 · 권한 → 속도 제한 → 스냅샷(EX-1 · `lib/export/rate.ts`)
  const limited = await exportRateGate(session.ctx, 'summary', await exportMayPrepare(session.ctx, scope))
  if (limited !== null) return limited
  const prepared = await prepareExport(session.ctx, scope, {
    format: shape.format,
    subpages: shape.subpages,
    ...(shape.comments === true ? { comments: true, timeZone: await readViewerTimeZone(session.ctx) } : {}),
    ...(viewId === undefined ? {} : { viewId, today: await readViewerToday(session.ctx) }),
  })
  if (!prepared.ok) {
    return Response.json({ error: prepared.reason }, { status: exportRejectionStatus(prepared.reason) })
  }
  return Response.json(exportSummaryJson(prepared.value), { headers: { 'cache-control': 'no-store' } })
}
