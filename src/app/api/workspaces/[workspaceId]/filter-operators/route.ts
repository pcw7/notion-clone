/**
 * GET /api/workspaces/[workspaceId]/filter-operators — 필터 연산자 목록 `{ operators }` (IB-3 · F-03-17 · 정본 §3.5 [보강 IB-1])
 *
 * 본문 안의 표의 도구줄이 **처음 펴질 때 한 번만** 받는다 — 어느 데이터베이스 · 뷰에서나 같은 것이라 묶음(`…/databases/{id}/screen`)마다 싣지 않는다
 * (이 목록 하나가 평평한 표의 묶음과 맞먹는다). 데이터베이스 화면은 서버 렌더가 읽어 넘긴다 — 같은 함수다(`readOperatorCatalog`).
 * 사용자 데이터가 아니라 제품의 어휘라 세션이 있는지만 본다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readOperatorCatalog } from '@/lib/database/operator-catalog'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/filter-operators'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  return Response.json({ operators: await readOperatorCatalog() }, { headers: { 'cache-control': 'private, no-cache' } })
}
