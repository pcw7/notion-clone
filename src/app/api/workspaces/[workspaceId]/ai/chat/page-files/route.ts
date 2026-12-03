/**
 * GET /api/workspaces/[workspaceId]/ai/chat/page-files?pageId= — 페이지에 있는 파일 목록 (FI-4 · F-10-16 범위 A — "페이지의 파일" 고르개)
 *
 * 그 사람이 **지금 볼 수 있는** 살아 있는 페이지의 본문 블록(파일 · 그림 · PDF) · 파일 속성 칸이 가리키는 파일 → `{ ok, page: { id, title },
 * files: [{ fileId, name, bytes, where: 'body' | 'property', image }] }`. 볼 수 없는 페이지 · 휴지통 · 없는 것은 404 `not_found`(있는지 새지
 * 않는다) · 게스트 · API 토큰 · 위임은 403 `forbidden`. 고른 파일은 `POST …/ai/chat/attachments` 의 `{ from: { pageId, fileId } }` 로 붙인다
 * (거기서 다시 본다).
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4]. 판정 · 질의는 `lib/ai/chat-page-files.ts`.
 */

import { listChatPageFiles } from '@/lib/ai/chat-page-files'
import { requireWorkspaceSession } from '@/lib/auth/route-session'

export async function GET(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/ai/chat/page-files'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const found = await listChatPageFiles(session.ctx, new URL(request.url).searchParams.get('pageId') ?? '')
  if (!found.ok) return Response.json({ ok: false, error: found.reason }, { status: found.reason === 'forbidden' ? 403 : 404 })
  return Response.json({ ok: true, ...found.value })
}
