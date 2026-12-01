/**
 * /api/workspaces/[workspaceId]/ai/autofill — AI 자동 채우기 한 칸 (62번 트랙 AF-1 · F-10-05 · F-10-12)
 *
 * POST `{ rowId, propertyId }` — 누른 사람으로 그 행의 그 칸을 채운다(늘 덮어쓴다). 종류 · 언어 · 지시는 속성의 설정(서버)에서 읽고 글은 그 행
 * 페이지 하나에서 서버가 읽는다. 예약 → 공급자 → 셀 쓰기 명령(`filled_by = 'ai'`). 형식 · 상태는 `lib/ai/autofill-http.ts` 의 머리말이 정본이다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0]
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { autofillCellResponse } from '@/lib/ai/autofill-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/autofill'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  return autofillCellResponse(session.ctx, parsed.body, request.signal)
}
