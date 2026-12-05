/**
 * /api/workspaces/[workspaceId]/ai/build/[runId]/discard — AI 로 데이터베이스 만들기: 버리기 (76번 트랙 BA-1 · F-10-15)
 *
 * POST — 제안을 버린다(`discarded` · 이미 버렸으면 그대로 · 적용한 것은 409 `already_applied`). 형식은 `lib/ai/build-http.ts` 의 머리말.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1]
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { buildDiscardResponse } from '@/lib/ai/build-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/build/[runId]/discard'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, runId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  return buildDiscardResponse(session.ctx, runId)
}
