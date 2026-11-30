/**
 * 워크스페이스 분석 · 검색 — GET `/api/workspaces/[workspaceId]/analytics/search?days=90&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ③
 *
 *   → { ok, analytics }   기간의 검색 · 검색한 사람 · 결과를 연 검색과 기준(두 사람 이상이 각자 두 번 이상)을 넘은 검색어 — 많이 찾은 차례로
 *                         100줄. 수집이 꺼졌으면 `enabled: false` 와 빈 것.
 *
 * 누가: 워크스페이스 소유자의 로그인 세션 · Enterprise(`analytics.workspace`). 아니면 403(`forbidden` · `plan_required`) · 기간(1 ~ 365일 ·
 * 기본 90) · 시간대(IANA)가 틀리면 400.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { readWorkspaceSearches } from '@/lib/analytics/search-log'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS, type WorkspaceAnalyticsFailure } from '@/lib/analytics/workspace-analytics'

const STATUS: Readonly<Record<WorkspaceAnalyticsFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/search'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readWorkspaceSearches(session.ctx, options)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, analytics: result.value })
}
