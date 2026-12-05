/**
 * /api/workspaces/[workspaceId]/ai/build — AI 로 데이터베이스 만들기: 제안 (76번 트랙 BA-1 · F-10-15 · F-10-12)
 *
 * POST `{ prompt }` — 설명을 받아 데이터베이스의 구조(프로퍼티 · 뷰)를 **제안**한다. 아무것도 만들지 않는다 — 만드는 것은
 * `build/{runId}/apply` 다. 예약 → 공급자 → 정규화 → 기록. 형식 · 상태는 `lib/ai/build-http.ts` 의 머리말이 정본이다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1]
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { buildProposeResponse } from '@/lib/ai/build-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/build'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  return buildProposeResponse(session.ctx, parsed.body, request.signal)
}
