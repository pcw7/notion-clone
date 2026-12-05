/**
 * /api/workspaces/[workspaceId]/ai/build/[runId]/apply — AI 로 데이터베이스 만들기: 적용 (76번 트랙 BA-1 · F-10-15)
 *
 * POST `{ spec?, teamspaceId?, privateTop? }` — 제안을 한 트랜잭션에서 만든다(부분 생성물 없음 · 멱등 — 이미 만든 것이면 200 으로 그대로).
 * 화면이 고친 `spec` 은 서버가 다시 정규화한다. AI 를 다시 부르지 않는다(크레딧 없음). 형식은 `lib/ai/build-http.ts` 의 머리말.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1]
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { buildApplyResponse } from '@/lib/ai/build-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/build/[runId]/apply'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, runId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  return buildApplyResponse(session.ctx, runId, parsed.body)
}
