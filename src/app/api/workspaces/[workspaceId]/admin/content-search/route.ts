/**
 * POST /api/workspaces/[workspaceId]/admin/content-search — 관리자 콘텐츠 검색 (74번 트랙 CS-1 · F-07-15)
 *
 *   본문 `{ query?, filters?: { createdFrom?, createdTo?, createdBy?, audiences?, statuses? }, cursor? }`
 *
 * 부작용(감사 한 줄)이 있으니 GET 이 아니다 · `no-store`. 결과는 메타데이터뿐(본문 조각 없음).
 *
 *   forbidden       403  소유자가 아니다(로그인 세션이 아닌 컨텍스트도)
 *   plan_required   403  요금제가 열지 않는다(Enterprise 만 — 권한 거부와 코드가 다르다)
 *   query_too_short 400  질의가 너무 짧다
 *   invalid_filter  400  필터 값이 틀렸다
 *   invalid_body    400  본문이 JSON 객체가 아니다
 *
 * 판정은 `search/admin-content.ts` 의 `openAdminContentGrant` 가 한다(정본 [보강 CS-1]).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import { openAdminContentGrant, searchAdminContent, type AdminContentGateFailure, type AdminContentSearchFailure } from '@/lib/search/admin-content'

const STATUS: Readonly<Record<AdminContentGateFailure | AdminContentSearchFailure, number>> = {
  forbidden: 403,
  plan_required: 403,
  query_too_short: 400,
  invalid_filter: 400,
}

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function POST(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/admin/content-search'>): Promise<Response> {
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

  const result = await searchAdminContent(grant.value, { query: input.query, filters: input.filters, cursor: input.cursor, timeZone: await readViewerTimeZone(session.ctx) })
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason], headers: NO_STORE })
  return Response.json({ items: result.value.items, nextCursor: result.value.nextCursor }, { headers: NO_STORE })
}
