/**
 * POST /api/workspaces/[workspaceId]/admin/content-search/csv — 관리자 콘텐츠 검색의 CSV (74번 트랙 CS-1 · F-07-15)
 *
 *   본문은 검색과 같다(`cursor` 는 보지 않는다 — 처음부터 10,000줄까지). 감사 한 줄(`admin.content_exported`). 모든 칸에 수식 막기.
 *   상한에 걸렸으면 응답 머리 `x-truncated: 1`(필터로 나누라는 신호).
 *
 * 오류 코드는 검색과 같다(`content-search/route.ts`).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import { ADMIN_CONTENT_CSV_FILENAME } from '@/lib/search/admin-content-model'
import { exportAdminContentCsv, openAdminContentGrant, type AdminContentGateFailure, type AdminContentSearchFailure } from '@/lib/search/admin-content'

const STATUS: Readonly<Record<AdminContentGateFailure | AdminContentSearchFailure, number>> = {
  forbidden: 403,
  plan_required: 403,
  query_too_short: 400,
  invalid_filter: 400,
}

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function POST(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/admin/content-search/csv'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const grant = await openAdminContentGrant(session.ctx)
  if (!grant.ok) return Response.json({ error: grant.reason }, { status: STATUS[grant.reason], headers: NO_STORE })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400, headers: NO_STORE })
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return Response.json({ error: 'invalid_body' }, { status: 400, headers: NO_STORE })
  const input = body as Record<string, unknown>

  const result = await exportAdminContentCsv(grant.value, { query: input.query, filters: input.filters, timeZone: await readViewerTimeZone(session.ctx) })
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason], headers: NO_STORE })
  return new Response(result.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${ADMIN_CONTENT_CSV_FILENAME}"`,
      'cache-control': 'no-store',
      ...(result.truncated ? { 'x-truncated': '1' } : {}),
    },
  })
}
