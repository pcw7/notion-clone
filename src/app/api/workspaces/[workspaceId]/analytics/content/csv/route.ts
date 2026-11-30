/**
 * 워크스페이스 분석 · 콘텐츠 CSV — GET `/api/workspaces/[workspaceId]/analytics/content/csv?days=90&tz=Asia/Seoul&q=&from=&to=&by=&ts=&sort=&dir=`
 * (61번 트랙 조회 분석 VA-4 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4]
 *
 * 판정 · 수 · 권한 필터는 화면의 읽기와 같다(`readWorkspaceContent` — 같은 조건 · 같은 정렬). 쪽(`offset` · `limit`)은 보지 않고 처음부터
 * 10,000줄까지(`CONTENT_CSV_MAX`). 모든 칸에 수식 막기. 페이지가 없으면 머리 줄만 있는 파일. 수집이 꺼졌으면 409 `analytics_disabled`(수가
 * 없다 — 빈 파일과 가른다). 파일 이름 `content-analytics-{days}d.csv`.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { contentCsv, contentCsvFilename } from '@/lib/analytics/content-csv'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS } from '@/lib/analytics/workspace-analytics'
import { CONTENT_CSV_MAX, contentListOptionsOf, readWorkspaceContent, type WorkspaceContentFailure } from '@/lib/analytics/workspace-content'

const STATUS: Readonly<Record<WorkspaceContentFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400, invalid_filter: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/content/csv'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })
  // 쪽은 보지 않는다 — 걸러진 줄 전부(상한까지)
  params.delete('offset')
  params.delete('limit')
  const list = contentListOptionsOf(params, CONTENT_CSV_MAX)
  if (list === null) return Response.json({ error: 'invalid_filter' }, { status: 400 })

  const result = await readWorkspaceContent(session.ctx, options, { ...list, offset: 0, limit: CONTENT_CSV_MAX })
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  if (!result.value.enabled) return Response.json({ error: 'analytics_disabled' }, { status: 409 })
  return new Response(contentCsv(result.value.pages), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${contentCsvFilename(options.days)}"`,
      'cache-control': 'no-store',
    },
  })
}
