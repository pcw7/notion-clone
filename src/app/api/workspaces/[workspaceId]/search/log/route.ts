/**
 * 검색 하나 · 그 검색에서 결과를 열었다 — POST `/api/workspaces/[workspaceId]/search/log` (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ①
 *
 *   몸체 `{ "id": "<uuid>", "q": "<친 말>", "opened": false | true }` — 검색창(`search-overlay.tsx`)이 말이 멈췄을 때(결과가 선 뒤 1.5초)와
 *   결과를 열 때 보낸다. 같은 id 는 한 행이다(`recordSearch`).
 *
 * 늘 204 — 남겼는지(게이트 · 두 글자 미만 · 같은 것을 다시 보냈다)를 알리지 않는다. 화면은 답을 기다리지 않는다(`keepalive`).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { recordSearch } from '@/lib/analytics/search-log'

export async function POST(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/search/log'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const body = (await request.json().catch(() => null)) as { id?: unknown; q?: unknown; opened?: unknown } | null
  if (body !== null && typeof body === 'object') await recordSearch(session.ctx, { id: body.id, query: body.q, opened: body.opened })
  return new Response(null, { status: 204 })
}
