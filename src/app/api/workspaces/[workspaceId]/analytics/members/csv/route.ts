/**
 * 워크스페이스 분석 · 멤버 CSV — GET `/api/workspaces/[workspaceId]/analytics/members/csv?days=90&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-3 ·
 * F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ⑤
 *
 * 판정 · 수는 화면의 읽기와 같다(`readWorkspaceMembers` — 소유자 · Enterprise). 줄은 화면의 처음 정렬(페이지 조회가 많은 차례) · 모든 칸에
 * 수식 막기. 멤버가 없으면 머리 줄만 있는 파일. 수집이 꺼졌으면 409 `analytics_disabled`(수가 없다 — 빈 파일과 가른다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { membersCsv, membersCsvFilename } from '@/lib/analytics/members-csv'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { readWorkspaceMembers, WORKSPACE_ANALYTICS_DEFAULT_DAYS, type WorkspaceAnalyticsFailure } from '@/lib/analytics/workspace-analytics'

const STATUS: Readonly<Record<WorkspaceAnalyticsFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/members/csv'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readWorkspaceMembers(session.ctx, options)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  if (!result.value.enabled) return Response.json({ error: 'analytics_disabled' }, { status: 409 })
  return new Response(membersCsv(result.value.members), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${membersCsvFilename(options.days)}"`,
      'cache-control': 'no-store',
    },
  })
}
