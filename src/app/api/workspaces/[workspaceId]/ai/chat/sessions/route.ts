/**
 * GET /api/workspaces/[workspaceId]/ai/chat/sessions — 내 AI 대화 목록 · 찾기 (AI-6 · QA-3 · F-10-17)
 *
 *   (q 없음) `{ ok, sessions: [{ id, title, scope, updatedAt, model, pinnedAt }] }` — 고정한 것(고정한 시각의 내림차순) 다음에 최근 것부터 50
 *   ?q=<말>  `{ ok, sessions: [{ …, snippet }] }` — 제목 · 메시지 글에서 찾는다(최근 것부터 20 · QA-3)
 *
 * 그 사람의 것만. AI 를 쓸 수 없는 사람(게스트)은 403.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [QA-3]. 판정 · 질의는 `lib/ai/chat-store.ts`.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { listChatSessions, searchChatSessions } from '@/lib/ai/chat-store'
import { canUseAi } from '@/lib/ai/usage'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/sessions'>

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!canUseAi(session.ctx)) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 })
  const q = new URL(request.url).searchParams.get('q')
  if (q !== null) return Response.json({ ok: true, sessions: await searchChatSessions(session.ctx, q) })
  return Response.json({ ok: true, sessions: await listChatSessions(session.ctx) })
}
