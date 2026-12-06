/**
 * /api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/signing-key — 웹훅의 서명 키 (WH-1 · F-11-19)
 *
 *   POST — 키를 만든다(있으면 새로 만들어 바로 바꾼다). 응답의 `key` 는 **이 한 번뿐**이다 — 목록 · 읽기는 만든 날(`signedAt`)만 준다.
 *
 * 권한은 웹훅 목록과 같다(그 페이지의 전체 권한 — `../../route.ts`).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { createPageWebhookSigningKey, webhookFailureStatus } from '@/lib/notification/page-webhook'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/signing-key'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId, webhookId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const made = await createPageWebhookSigningKey(session.ctx, pageId, webhookId)
  if (!made.ok) return Response.json({ error: made.reason }, { status: webhookFailureStatus(made.reason) })
  return Response.json({ ok: true, webhook: made.value.webhook, key: made.value.key }, { status: 201, headers: { 'cache-control': 'no-store' } })
}
