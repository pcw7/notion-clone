/**
 * 패스키 등록 시작 — POST `/api/workspaces/[workspaceId]/account/passkeys/register/options` (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ② ④ — 로그인 세션에서만 · 10분 안의 세션이 아니면 지금 비밀번호 · 이미 다섯이면 409 `limit_reached`.
 *
 *   POST { currentPassword? } → { options }   브라우저의 `navigator.credentials.create` 에 그대로 준다
 */

import { beginPasskeyRegistration, relyingPartyFor } from '@/lib/auth/passkey'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { fieldsOf, passkeyFailure } from '../../http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/account/passkeys/register/options'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response

  const rp = relyingPartyFor(process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin)
  let result
  try {
    result = await beginPasskeyRegistration(session.ctx, rp, { currentPassword: fieldsOf(parsed.body).currentPassword })
  } catch {
    return passkeyFailure('unavailable')
  }
  if (!result.ok) return passkeyFailure(result.reason)
  return Response.json({ options: result.value.options })
}
