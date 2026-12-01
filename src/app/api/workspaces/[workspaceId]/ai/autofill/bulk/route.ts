/**
 * /api/workspaces/[workspaceId]/ai/autofill/bulk — AI 자동 채우기 모든 행 (62번 트랙 AF-1 · F-10-05 · F-10-12)
 *
 * POST `{ dataSourceId, propertyId, onlyEmpty? }` — 그 표의 볼 수 있는 행을 차례로(동시 둘 · 행마다 예약 · 고칠 수 없는 행은 건너뛰고 센다 ·
 * 첫 한도에서 멈춘다). SSE(`start` · `row` · `progress` · `wait` · `done`). 멈추기 = 요청을 끊는다. 형식은 `lib/ai/autofill-http.ts` 의 머리말이 정본이다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ④
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { autofillBulkResponse } from '@/lib/ai/autofill-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/autofill/bulk'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  return autofillBulkResponse(session.ctx, parsed.body, request.signal)
}
