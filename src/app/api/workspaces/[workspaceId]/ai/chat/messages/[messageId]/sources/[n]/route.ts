/**
 * GET /api/workspaces/[workspaceId]/ai/chat/messages/[messageId]/sources/[n] — AI 답의 페이지 출처의 지금 구절 (SC-1 · F-10-06)
 *
 *   → `{ ok, title, icon, excerpt, gone }` — `excerpt` 는 출처의 블록부터 앞뒤 한 블록까지 400자 · 블록이 지워졌으면 `gone`(`excerpt` 없음)
 *
 * 그 사람의 대화의 답이고 그 출처의 페이지를 **지금** 볼 수 있을 때만 — 남의 것 · 못 보는 페이지 · 휴지통 · 없는 번호 · 파일의 출처는 모두
 * 404(있는지 새지 않는다). 판정 · 질의는 `lib/ai/chat-source-preview.ts`.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SC-1]
 */

import { readChatSourcePreview } from '@/lib/ai/chat-source-preview'
import { requireWorkspaceSession } from '@/lib/auth/route-session'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/messages/[messageId]/sources/[n]'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, messageId, n } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const found = await readChatSourcePreview(session.ctx, messageId, /^\d{1,2}$/.test(n) ? Number(n) : Number.NaN)
  return found === null ? Response.json({ ok: false, error: 'not_found' }, { status: 404 }) : Response.json({ ok: true, ...found })
}
