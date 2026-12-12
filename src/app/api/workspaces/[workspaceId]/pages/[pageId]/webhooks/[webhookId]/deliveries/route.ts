/**
 * /api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/deliveries — 웹훅 배달 기록 (WH-2 · F-11-19)
 *
 *   GET `?limit=20` — 최근 순 · 최대 20건(끝난 것 + 진행 중). 상태 · 시도 수 · 마지막 HTTP 코드 · 끝난(또는 다음 시도) 시각 · 이벤트 수.
 *       실패의 원문(`last_error`)은 주지 않는다.
 *
 * 권한은 웹훅 목록과 같다(그 페이지의 전체 권한 — `../../route.ts`).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { webhookFailureStatus } from '@/lib/notification/page-webhook'
import { listWebhookDeliveries, MAX_DELIVERY_HISTORY } from '@/lib/notification/webhook-test'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/deliveries'>

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId, webhookId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const raw = new URL(request.url).searchParams.get('limit')
  const limit = raw === null ? MAX_DELIVERY_HISTORY : Number(raw)
  const listed = await listWebhookDeliveries(session.ctx, pageId, webhookId, limit)
  if (!listed.ok) return Response.json({ error: listed.reason }, { status: webhookFailureStatus(listed.reason) })
  return Response.json({ ok: true, deliveries: listed.value }, { headers: { 'cache-control': 'no-store' } })
}
