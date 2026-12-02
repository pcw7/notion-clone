/**
 * POST /api/workspaces/[workspaceId]/ai/chat/messages/[messageId]/page — AI 답을 새 페이지로 저장 (QA-3 · F-10-17)
 *
 *   `{ parentPageId?: uuid | null }` — 없거나 null 이면 그 사람의 개인 페이지 최상위 → `{ ok, pageId, linked, unlinked }`(링크한 인용 · 지금 볼 수
 *   없어 글로 둔 인용 수)
 *
 * 그 사람의 대화의 **답**만 — 남의 것 · 질문 · 빈 결과의 알림 · 없는 것은 404 `not_found`(있는지 새지 않는다). 부모를 볼 수 없거나 휴지통 ·
 * 없으면 404 `parent_not_found` · 볼 수 있지만 그 아래에 만들 수 없으면 403 `cannot_create` · 깊이 상한이면 400 `too_deep` · 게스트 · 위임 ·
 * API 토큰은 403 `forbidden` · 모양이 틀리면 400 `invalid_input`. 판정 · 쓰기는 `lib/ai/chat-store.ts`(`saveChatAnswerAsPage`).
 *
 * 정본: 00-canonical-data-model.md §3.10 [QA-3]
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { saveChatAnswerAsPage } from '@/lib/ai/chat-store'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/messages/[messageId]/page'>

const STATUS = { forbidden: 403, cannot_create: 403, not_found: 404, parent_not_found: 404, invalid_input: 400, too_deep: 400 } as const

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, messageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const result = await saveChatAnswerAsPage(session.ctx, messageId, parsed.body)
  return result.ok ? Response.json({ ok: true, ...result.value }) : Response.json({ ok: false, error: result.reason }, { status: STATUS[result.reason] })
}
