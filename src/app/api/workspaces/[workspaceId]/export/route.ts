/**
 * GET /api/workspaces/[workspaceId]/export — Markdown & CSV ZIP 내려받기 (F-09-14)
 *
 * 쿼리: `root` — 페이지 · 데이터베이스 id. **없으면** 워크스페이스 전체(소유자만). 빈 값은 전체가 아니다
 * (`lib/export/http.ts` 의 `exportScopeOf`).
 * `view` — (선택) 루트 데이터베이스를 이 뷰대로: 그 뷰의 열 · 행(필터 · 정렬 · 요청자 기준)만 CSV 와 행 Markdown 에 든다(VE-2 · 정본 [보강 VE-0] ⑧).
 * 없으면 모든 행(백업). 그 데이터베이스의 뷰가 아니거나 열 수 없으면 404 · 폼 · 차트 · 대시보드면 422 `not_exportable`.
 * `format` — `markdown`(기본) | `html`. `subpages` — `1`(기본) | `0`(고른 페이지만 · 페이지 범위에서만). 모르는 값은 400(EX-2).
 * `comments` — `0`(기본) | `1`(댓글 포함 — `format=html` 이고 `view` 가 없을 때만 · 아니면 400)(EX-6).
 *
 * 준비(권한 → 스냅샷 → 조립 → 크기 추정)는 `prepareExport` 가 하고, 거부는 **응답 헤더를 보내기 전에**
 * 상태 코드로 준다. 통과하면 ZIP 을 흘려보낸다 — 크기를 미리 알 수 없어 content-length 가 없다.
 *
 * 화면은 먼저 `/export/summary` 로 무엇이 들어가는지 · 거부되는지 보여주고 이 주소는 평범한 링크로 연다.
 * 링크로 여는 이유는 `export-button.tsx` 머리말.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { exportMayPrepare, exportZipStream, prepareExport, recordExport } from '@/lib/export/download'
import { exportRejectionStatus, exportScopeOf, exportShapeOf, exportViewOf, zipResponseHeaders } from '@/lib/export/http'
import { exportRateGate } from '@/lib/export/rate'
import { readViewerTimeZone, readViewerToday } from '@/lib/settings/time-zone-cookie'

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/export'>,
): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const url = new URL(request.url)
  const scope = exportScopeOf(url)
  const viewId = exportViewOf(url)
  // 형식 · 하위 페이지(EX-2) — 모르는 값은 400. 속도 제한 앞이다(읽지도 세지도 않는다)
  const shape = exportShapeOf(url)
  if (shape === null) return Response.json({ error: 'invalid_query' }, { status: 400 })
  // 세션 · 권한 → 속도 제한 → 스냅샷(EX-1 · `lib/export/rate.ts`)
  const limited = await exportRateGate(session.ctx, 'download', await exportMayPrepare(session.ctx, scope))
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
  await recordExport(session.ctx, scope, prepared.value.view, prepared.value.comments)

  return new Response(exportZipStream(session.ctx, prepared.value.plan), {
    headers: zipResponseHeaders(prepared.value.fileName),
  })
}
