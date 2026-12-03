/**
 * /api/workspaces/[workspaceId]/ai/chat/attachments/[attachmentId] — AI 채팅에 붙인 파일 하나 (FI-1 · F-10-16 범위 A)
 *
 *   GET    — `?at=<글자 자리>` 그 자리부터 1,500자(출처 칩 · 인용 `[n]` 을 누를 때) → `{ ok, attachment, at, excerpt, more }`
 *   DELETE — 지운다(초안 · 보낸 것 — 다음 턴부터 싣지 않는다) → `{ ok: true }`
 *
 * **그 사람의 파일이 아니면(남의 것 · 없다) 모두 404** — 있는지 새지 않는다. 게스트 · API 토큰 · 위임도 404(AI 를 쓰지 않는다). 페이지에서
 * 붙인 파일(FI-4)은 그 페이지를 지금도 볼 수 있어야 읽는다(아니면 404 — 지우기는 그대로 된다).
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] ④ ⑥. 판정 · 질의는 `lib/ai/chat-files.ts`.
 */

import { deleteChatFile, readChatFile } from '@/lib/ai/chat-files'
import { requireWorkspaceSession } from '@/lib/auth/route-session'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/attachments/[attachmentId]'>

const notFound = () => Response.json({ ok: false, error: 'not_found' }, { status: 404 })

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, attachmentId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const raw = Number(new URL(request.url).searchParams.get('at') ?? '0')
  const found = await readChatFile(session.ctx, attachmentId, Number.isInteger(raw) && raw > 0 ? raw : 0)
  return found === null ? notFound() : Response.json({ ok: true, ...found })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, attachmentId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  return (await deleteChatFile(session.ctx, attachmentId)) ? Response.json({ ok: true }) : notFound()
}
