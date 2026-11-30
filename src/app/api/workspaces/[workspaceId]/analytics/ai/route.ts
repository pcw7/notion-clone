/**
 * 워크스페이스 분석 · AI — GET `/api/workspaces/[workspaceId]/analytics/ai?days=90&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ④
 *
 *   → { ok, analytics }   날마다 AI 를 쓴 사람 · 기간의 AI 를 쓴 멤버 · AI 작업 · 사람마다의 작업(AI 원장 `ai_usage` — 실패를 뺀 줄).
 *                         조회 분석의 수집 스위치와 상관없다(원장은 요금의 셈 — AI 설정의 사용량과 같은 수).
 *
 * 누가: 워크스페이스 소유자의 로그인 세션 · Enterprise(`analytics.workspace`). 아니면 403(`forbidden` · `plan_required`) · 기간(1 ~ 365일 ·
 * 기본 90) · 시간대(IANA)가 틀리면 400.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf } from '@/lib/analytics/page-view'
import { readWorkspaceAi } from '@/lib/analytics/workspace-ai'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS, type WorkspaceAnalyticsFailure } from '@/lib/analytics/workspace-analytics'

const STATUS: Readonly<Record<WorkspaceAnalyticsFailure, number>> = { forbidden: 403, plan_required: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/analytics/ai'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') }, WORKSPACE_ANALYTICS_DEFAULT_DAYS)
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readWorkspaceAi(session.ctx, options)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, analytics: result.value })
}
