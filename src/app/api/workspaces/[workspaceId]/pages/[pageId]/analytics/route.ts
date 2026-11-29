/**
 * 페이지 분석 — GET `/api/workspaces/[workspaceId]/pages/[pageId]/analytics?days=30&tz=Asia/Seoul` (61번 트랙 조회 분석 VA-1 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ — VA-2 의 분석 탭이 읽는 서버(화면은 VA-2).
 *
 *   → { ok, analytics }   날마다 총 · 고유 · 기간의 합 · 조회자 · 만든 · 고친 사람 · 내 기록 상태. 워크스페이스가 껐으면 `enabled: false` 와 빈 조회
 *
 * 누가: 그 페이지에 `edit_content` 가 있는 사람(노션의 "owner or editor"). 볼 수만(코멘트만) 있으면 403 · 없거나 볼 수 없으면 404 · 기간(1 ~
 * 365일) · 시간대(IANA)가 틀리면 400.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { analyticsOptionsOf, readPageAnalytics, type AnalyticsFailure } from '@/lib/analytics/page-view'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/analytics'>

const STATUS: Readonly<Record<AnalyticsFailure, number>> = { not_found: 404, forbidden: 403, invalid_range: 400 }

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const options = analyticsOptionsOf({ days: params.get('days'), tz: params.get('tz') })
  if (options === null) return Response.json({ error: 'invalid_range' }, { status: 400 })

  const result = await readPageAnalytics(session.ctx, pageId, options)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, analytics: result.value })
}
