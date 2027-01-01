/**
 * GET · POST · DELETE /api/workspaces/[workspaceId]/email-domains — 허용 이메일 도메인 (DJ-1 · F-14-10 ③)
 *
 * 소유자의 로그인 세션만 — 아니면 403(개인 토큰도).
 *   GET    `{ domains, suggestions }`
 *   POST   `{ domain }` — 하나 넣기(이미 있으면 200)
 *   DELETE `{ domain }` — 하나 지우기(없어도 200)
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { addEmailDomain, readEmailDomains, removeEmailDomain, type EmailDomainFailure } from '@/lib/workspace/email-domains'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/email-domains'>

const refused = (reason: EmailDomainFailure) =>
  Response.json({ error: reason }, { status: reason === 'forbidden' ? 403 : reason === 'invalid' || reason === 'public_domain' ? 400 : 409 })

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const session = await requireWorkspaceSession((await ctx.params).workspaceId)
  if (!session.ok) return session.response

  const result = await readEmailDomains(session.ctx)
  return result.ok ? Response.json(result.value, { headers: { 'cache-control': 'no-store' } }) : refused(result.reason)
}

async function change(request: Request, ctx: Ctx, command: typeof addEmailDomain): Promise<Response> {
  const session = await requireWorkspaceSession((await ctx.params).workspaceId)
  if (!session.ok) return session.response
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const result = await command(session.ctx, (body.body as { domain?: unknown } | null)?.domain)
  return result.ok ? Response.json({ ok: true }) : refused(result.reason)
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  return change(request, ctx, addEmailDomain)
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  return change(request, ctx, removeEmailDomain)
}
