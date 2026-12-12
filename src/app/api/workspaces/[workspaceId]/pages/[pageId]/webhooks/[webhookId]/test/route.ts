/**
 * /api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/test — 웹훅 시험 보내기 (WH-2 · F-11-19)
 *
 *   POST — 합성 이벤트 하나(`webhook.test`)를 진짜 배달과 같은 길로 바로 보내고 결과를 돌려준다. 큐에 넣지 않는다.
 *          200 `{ ok, httpStatus, outcome }` — outcome 은 sent · http_error · unreachable · blocked. 웹훅마다 30초에 한 번 — 넘으면
 *          429 `too_many_tests` + `retryAfterSeconds`(+ `Retry-After` 머리글).
 *
 * 권한은 웹훅 목록과 같다(그 페이지의 전체 권한 — `../../route.ts`). 워크스페이스가 웹훅을 껐으면 400 `webhooks_disabled`.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { webhookFailureStatus } from '@/lib/notification/page-webhook'
import { sendPageWebhookTest } from '@/lib/notification/webhook-test'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/webhooks/[webhookId]/test'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId, webhookId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const sent = await sendPageWebhookTest(session.ctx, pageId, webhookId)
  if (!sent.ok) {
    return Response.json(
      { error: sent.reason, ...(sent.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: sent.retryAfterSeconds }) },
      {
        status: webhookFailureStatus(sent.reason),
        headers: { 'cache-control': 'no-store', ...(sent.retryAfterSeconds === undefined ? {} : { 'retry-after': String(sent.retryAfterSeconds) }) },
      },
    )
  }
  return Response.json({ ...sent.value }, { headers: { 'cache-control': 'no-store' } })
}
