/**
 * 워크스페이스 분석 · 콘텐츠 — GET `/api/workspaces/[workspaceId]/analytics/content?days=90&tz=Asia/Seoul&q=&from=&to=&by=&ts=&sort=views&dir=desc&offset=0&limit=50`
 * (61번 트랙 조회 분석 VA-4 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4]
 *
 *   → { ok, analytics }   볼 수 있는 페이지마다 기간의 조회 · 고유 조회자 · 마지막 편집 · 만든 때 · 팀스페이스 — 이 쪽과 전체 수 · 팀스페이스
 *                         고르개. 수집이 꺼졌으면 `enabled: false` 와 빈 목록.
 *
 * 누가: 게스트가 아닌 멤버(소유자 포함)의 로그인 세션 · Enterprise(`analytics.workspace`). 아니면 403(`forbidden` · `plan_required`) · 기간 ·
 * 시간대가 틀리면 400 `invalid_range` · 필터 · 정렬 · 쪽이 틀리면 400 `invalid_filter`. 볼 수 없는 페이지는 목록 · 수 어디에도 없다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS } from '@/lib/analytics/workspace-analytics'
import { contentListOptionsOf, readWorkspaceContent, type WorkspaceContentFailure } from '@/lib/analytics/workspace-content'

const STATUS: Readonly<Record<WorkspaceContentFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400, invalid_filter: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/content'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })
  const list = contentListOptionsOf(params)
  if (list === null) return Response.json({ error: 'invalid_filter' }, { status: 400 })

  const result = await readWorkspaceContent(session.ctx, options, list)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, analytics: result.value })
}
