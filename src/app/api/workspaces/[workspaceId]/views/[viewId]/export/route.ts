/**
 * 뷰 단위 CSV 내보내기 — GET `/api/workspaces/[workspaceId]/views/[viewId]/export` (F-04-26 · VE-1 · 정본 §3.6 [보강 VE-0])
 *
 * 지금 이 사람이 보는 뷰(필터 · 정렬 · 보이는 열)를 CSV 로 내려준다. 요청을 **읽기만** 한다 — 필터 · 정렬을 요청에서 받지 않는다(행 읽기와 같다).
 *
 *   404 not_found       — 없는 · 볼 수 없는 뷰(행 읽기와 같다)
 *   403 forbidden       — 뷰를 열 수 없다
 *   403 export_disabled — 워크스페이스 정책이 멤버의 내보내기를 막았다(소유자만)
 *   422 not_exportable  — 폼 · 차트 · 대시보드
 *   422 too_large       — 행이 상한(`MAX_VIEW_EXPORT_ROWS`)을 넘는다 · 잘린 파일을 보내지 않는다
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readViewerToday } from '@/lib/settings/time-zone-cookie'
import { exportViewCsv, MAX_VIEW_EXPORT_ROWS, type ViewCsvFailure } from '@/lib/export/view-csv'
import { csvResponseHeaders } from '@/lib/export/http'

const STATUS: Record<ViewCsvFailure, number> = {
  not_found: 404,
  forbidden: 403,
  export_disabled: 403,
  not_exportable: 422,
  too_large: 422,
}

export async function GET(
  _request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/views/[viewId]/export'>,
): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(viewId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await exportViewCsv(session.ctx, viewId, { today: await readViewerToday(session.ctx) })
  if (!result.ok) {
    return Response.json(
      result.reason === 'too_large'
        ? { error: result.reason, limit: MAX_VIEW_EXPORT_ROWS, hint: '필터로 행을 줄이거나 워크스페이스 내보내기를 쓰세요' }
        : { error: result.reason },
      { status: STATUS[result.reason] },
    )
  }
  return new Response(result.value.csv, { headers: csvResponseHeaders(result.value.fileName) })
}
