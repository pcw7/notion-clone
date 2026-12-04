/**
 * 내 API 토큰의 최근 MCP 호출 — GET `/api/workspaces/[workspaceId]/api-tokens/[tokenId]/mcp-calls` (MC-3 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3]. 판정 · 읽기는 `lib/mcp/call-history.ts`. **로그인 세션(쿠키)** 으로만 — 토큰이 자기 기록을 읽지 못한다.
 *
 *   GET → { ok, calls: McpCallEntry[] }  (최근 50개 · 대상 제목은 지금 볼 수 있을 때만)
 */

import { apiTokenFailure } from '../../http'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { listMyMcpCalls } from '@/lib/mcp/call-history'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/api-tokens/[tokenId]/mcp-calls'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, tokenId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const result = await listMyMcpCalls(session.ctx, tokenId)
  if (!result.ok) return apiTokenFailure(result.reason)
  return Response.json({ ok: true, calls: result.value }, { headers: { 'cache-control': 'no-store' } })
}
