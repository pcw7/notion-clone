/**
 * 워크스페이스 분석 · 멤버 — GET `/api/workspaces/[workspaceId]/analytics/members?days=90&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-3 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3]
 *
 *   → { ok, analytics }   날마다 활동한 멤버 · 기간의 합 · 멤버마다 페이지 조회 · 편집 · 마지막 활동 · 조회 기록을 끈 표지. 수집이 꺼졌으면
 *                         `enabled: false` 와 빈 목록.
 *
 * 누가: 워크스페이스 소유자의 로그인 세션 · Enterprise(`analytics.workspace`). 아니면 403(`forbidden` · `plan_required`) · 기간(1 ~ 365일 ·
 * 기본 90) · 시간대(IANA)가 틀리면 400.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { readWorkspaceMembers, WORKSPACE_ANALYTICS_DEFAULT_DAYS, type WorkspaceAnalyticsFailure } from '@/lib/analytics/workspace-analytics'

const STATUS: Readonly<Record<WorkspaceAnalyticsFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/members'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readWorkspaceMembers(session.ctx, options)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, analytics: result.value })
}
