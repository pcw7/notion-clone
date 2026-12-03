/**
 * /api/workspaces/[workspaceId]/ai/chat/attachments/[attachmentId]/image — AI 채팅에 붙인 그림의 바이트(썸네일 · 크게 보기) (FI-3 · F-10-16 범위 A)
 *
 *   GET — 그 그림의 바이트. **그 사람의 그림이 아니면(남의 것 · 없다 · 글 파일) 404** — 있는지 새지 않는다(게스트 · API 토큰 · 위임도 404).
 *         페이지에서 붙인 그림은 그 페이지를 지금도 볼 수 있어야 한다(아니면 404 · FI-4) · 보관 기간(30일)이 지나 바이트를 비웠으면 410 `expired`(FI-4).
 *
 * 공개 주소가 아니다 — 세션의 주인 조건을 지나야 받는다. 머리:
 *   `Content-Type`            올릴 때 내용으로 가린 형식의 것(png · jpeg · gif · webp — 브라우저가 말한 MIME 이 아니다 · SVG 는 받지 않았다)
 *   `Cache-Control`           `private, no-store` — 공유 캐시 · 디스크에 남기지 않는다(지우면 곧바로 사라져야 한다)
 *   `X-Content-Type-Options`  `nosniff` — 브라우저가 내용을 다른 형식으로 짐작하지 않는다
 *   `Content-Disposition`     `inline` · `Content-Security-Policy` `default-src 'none'; sandbox` · `Cross-Origin-Resource-Policy` `same-origin`
 *                             — 이 주소를 문서로 열어도 아무것도 돌지 않고 다른 사이트가 끼워 넣지 못한다
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-3] · [보강 FI-0] ④. 판정 · 질의 · 머리는 `lib/ai/chat-files.ts`(`chatImageResponse` · `readChatImage` —
 * 주인 조건이 같은 WHERE).
 */

import { chatImageResponse } from '@/lib/ai/chat-files'
import { requireWorkspaceSession } from '@/lib/auth/route-session'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/attachments/[attachmentId]/image'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, attachmentId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  return chatImageResponse(session.ctx, attachmentId)
}
