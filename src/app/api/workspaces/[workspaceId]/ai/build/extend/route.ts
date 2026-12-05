/**
 * /api/workspaces/[workspaceId]/ai/build/extend — AI 로 기존 데이터베이스에 속성 · 뷰 더하기: 제안 (76번 트랙 BA-3 · F-10-15 · F-10-12)
 *
 * POST `{ databaseId, prompt }` — 그 데이터베이스에 더할 프로퍼티 · 뷰를 **제안**한다(추가만 · 아무것도 바꾸지 않는다). 구조를 못 고치면 예약도 공급자도 없다.
 * 적용 · 버리기는 `build/{runId}/apply` · `discard` 가 run 의 종류를 보고 가른다. 형식 · 상태는 `lib/ai/build-http.ts` 의 머리말이 정본이다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-3]
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { buildExtendProposeResponse } from '@/lib/ai/build-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/build/extend'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  return buildExtendProposeResponse(session.ctx, parsed.body, request.signal)
}
