/**
 * /api/workspaces/[workspaceId]/data-sources/[dataSourceId]/automations/[automationId]/webhook-key — 웹훅 액션의 서명 키 (WH-1 · F-08-13)
 *
 *   POST `{ "ref": "<액션 id>" }` — 키를 만든다(있으면 새로 만들어 바로 바꾼다). 응답의 `key` 는 **이 한 번뿐**이다 — 읽기는 만든 날(`signedAt`)만 준다.
 *
 * 권한은 automation 을 고치는 것과 같다(`../route.ts` — 그 표의 전체 권한).
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { createDbAutomationWebhookKey, dbAutomationFailureStatus } from '@/lib/automation/db-automation'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/automations/[automationId]/webhook-key'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, automationId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const ref = typeof parsed.body === 'object' && parsed.body !== null ? (parsed.body as { ref?: unknown }).ref : undefined
  const made = await createDbAutomationWebhookKey(session.ctx, dataSourceId, automationId, ref)
  if (!made.ok) return Response.json({ error: made.reason }, { status: dbAutomationFailureStatus(made.reason) })
  return Response.json({ ok: true, key: made.value.key, signedAt: made.value.signedAt }, { status: 201, headers: { 'cache-control': 'no-store' } })
}
