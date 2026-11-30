/**
 * 워크스페이스 분석 · 검색 CSV — GET `/api/workspaces/[workspaceId]/analytics/search/csv?days=90&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-5 ·
 * F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ③
 *
 * 판정 · 수 · 기준은 화면의 읽기와 같다(`readWorkspaceSearches` — 소유자 · Enterprise · 두 사람 이상이 각자 두 번 이상 찾은 말만). 줄은 많이
 * 찾은 차례로 1,000줄까지 · 모든 칸에 수식 막기. 수집이 꺼졌으면 409 `analytics_disabled`(수가 없다 — 빈 파일과 가른다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { searchCsv, searchCsvFilename } from '@/lib/analytics/search-csv'
import { readWorkspaceSearches, SEARCH_CSV_LIMIT } from '@/lib/analytics/search-log'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS, type WorkspaceAnalyticsFailure } from '@/lib/analytics/workspace-analytics'

const STATUS: Readonly<Record<WorkspaceAnalyticsFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/search/csv'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readWorkspaceSearches(session.ctx, options, { limit: SEARCH_CSV_LIMIT })
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  if (!result.value.enabled) return Response.json({ error: 'analytics_disabled' }, { status: 409 })
  return new Response(searchCsv(result.value.queries), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${searchCsvFilename(options.days)}"`,
      'cache-control': 'no-store',
    },
  })
}
