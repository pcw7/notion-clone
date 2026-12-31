/**
 * GET · POST · DELETE /api/workspaces/[workspaceId]/invite-link — 비밀 초대 링크 (IL-1 · F-14-10 ②)
 *
 * 만들 수 있는 사람(owner · membership_admin)의 로그인 세션만 — 아니면 403(개인 토큰도).
 *   GET    `{ link: null }` 또는 `{ link: { url | null, expiresAt, createdAt, createdBy, joined } }`
 *   POST   `{ days: 1|7|30 }` — 만들기이자 다시 만들기(옛 주소는 죽는다)
 *   DELETE 끄기 — 켜진 것이 없어도 200
 *
 * 주소는 자격이다 — 캐시하지 않고 · 로그에 적지 않는다.
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { createInviteLink, readInviteLink, revokeInviteLink } from '@/lib/workspace/invite-link'
import { isInviteLinkDays } from '@/lib/workspace/invite-link-days'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/invite-link'>

const forbidden = () => Response.json({ error: 'forbidden' }, { status: 403 })

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const session = await requireWorkspaceSession((await ctx.params).workspaceId)
  if (!session.ok) return session.response

  const result = await readInviteLink(session.ctx)
  if (!result.ok) return forbidden()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin
  const link =
    result.value === null
      ? null
      : {
          url: result.value.token === null ? null : `${appUrl}/invite/${result.value.token}`,
          expiresAt: result.value.expiresAt.toISOString(),
          createdAt: result.value.createdAt.toISOString(),
          createdBy: result.value.createdBy,
          joined: result.value.joined,
        }
  return Response.json({ link }, { headers: { 'cache-control': 'no-store' } })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const session = await requireWorkspaceSession((await ctx.params).workspaceId)
  if (!session.ok) return session.response
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const days = (body.body as { days?: unknown } | null)?.days
  if (!isInviteLinkDays(days)) return Response.json({ error: 'invalid_input' }, { status: 400 })

  const result = await createInviteLink(session.ctx, days)
  return result.ok ? Response.json({ ok: true }) : forbidden()
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const session = await requireWorkspaceSession((await ctx.params).workspaceId)
  if (!session.ok) return session.response

  const result = await revokeInviteLink(session.ctx)
  return result.ok ? Response.json({ ok: true }) : forbidden()
}
