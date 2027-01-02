/**
 * POST /api/workspaces/[workspaceId]/public-duplicates — 공개 페이지를 내 개인 최상위에 복제한다 (DU-1 · F-06-08)
 *
 * `{ token, pageId? }` — `pageId` 를 주면 그 하위 페이지를 뿌리로. 주소의 워크스페이스는 **받는** 쪽이다(세션 — 개인 토큰은 닿지 않는다).
 * 응답과 거부는 `publish/duplicate-public-http.ts`.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { duplicatePublicResponse } from '@/lib/publish/duplicate-public-http'
import { requestUnlocks } from '@/lib/publish/request-unlocks'

export async function POST(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/public-duplicates'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  // 로그인한 사람의 복제도 연 쿠키가 있어야 한다(UL-1) — 쿠키는 `Path=/` 라 이 요청에도 실린다
  return duplicatePublicResponse(session.ctx, request, await requestUnlocks())
}
