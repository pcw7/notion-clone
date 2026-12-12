/**
 * GET /api/workspaces/[workspaceId]/export/print?root=<pageId> — 브라우저 인쇄용 한 장 (EX-3 · F-09-14)
 *
 * 서버는 PDF 를 만들지 않는다. 이 주소는 EX-2 의 HTML 렌더러로 지은 **페이지 한 장**(`text/html`)을 주고, 화면(내보내기 창)이 그것을 숨은
 * `iframe` 에 실어 부모가 `print()` 를 부른다 — "PDF로 저장"은 사용자의 인쇄 대화상자가 한다. 문서 안에는 스크립트가 없고 응답의 CSP 가
 * 스크립트를 막는다(`lib/export/print.ts`).
 *
 * 쿼리: `root` — **페이지** id. 없거나 데이터베이스면 400(워크스페이스 전체 · 데이터베이스는 인쇄하지 않는다). 하위 페이지는 넣지 않는다.
 *
 * 같은 문: 세션 · 권한(`allow_export`) → 속도 제한(내려받기 몫을 같이 쓴다 · EX-1) → `prepareExport`(`too_large` 포함). 거부 코드도 내려받기와 같다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { exportMayPrepare, recordExport } from '@/lib/export/download'
import { exportRejectionStatus, exportScopeOf } from '@/lib/export/http'
import { preparePrint, printResponseHeaders } from '@/lib/export/print'
import { exportRateGate } from '@/lib/export/rate'

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/export/print'>,
): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const scope = exportScopeOf(new URL(request.url))
  // 페이지 하나만 — 루트가 없으면(워크스페이스 전체) 읽지도 세지도 않고 400
  if (scope.kind !== 'page') return Response.json({ error: 'invalid_query' }, { status: 400 })

  const limited = await exportRateGate(session.ctx, 'download', await exportMayPrepare(session.ctx, scope))
  if (limited !== null) return limited
  const printed = await preparePrint(session.ctx, scope.rootId)
  if (!printed.ok) {
    if (printed.reason === 'not_printable') return Response.json({ error: 'invalid_query' }, { status: 400 })
    return Response.json({ error: printed.reason }, { status: exportRejectionStatus(printed.reason) })
  }
  await recordExport(session.ctx, scope)

  return new Response(printed.html, { headers: printResponseHeaders() })
}
