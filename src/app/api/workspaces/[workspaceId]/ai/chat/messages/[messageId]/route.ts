/**
 * /api/workspaces/[workspaceId]/ai/chat/messages/[messageId] — AI 답의 피드백 👍 · 👎 (QA-1 · F-10-06)
 *
 *   PUT — `{ feedback: 'up' | 'down' | null }` → `{ ok, feedback }`(null 이면 지웠다)
 *
 * 그 사람의 대화의 **답**만 — 남의 것 · 질문 · 없는 것은 404(있는지 새지 않는다) · 게스트는 403 `forbidden` · 모양이 틀리면 400
 * `invalid_input`. 판정 · 쓰기는 `lib/ai/chat-store.ts`(`setChatFeedback`).
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 QA-0] ⑥
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { setChatFeedback } from '@/lib/ai/chat-store'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/messages/[messageId]'>

const STATUS = { forbidden: 403, not_found: 404, invalid_input: 400 } as const

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, messageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = typeof parsed.body === 'object' && parsed.body !== null && !Array.isArray(parsed.body) ? (parsed.body as { feedback?: unknown }) : null
  if (body === null || !('feedback' in body)) return Response.json({ ok: false, error: 'invalid_input' }, { status: 400 })
  const result = await setChatFeedback(session.ctx, messageId, body.feedback)
  return result.ok ? Response.json({ ok: true, feedback: result.value }) : Response.json({ ok: false, error: result.reason }, { status: STATUS[result.reason] })
}
