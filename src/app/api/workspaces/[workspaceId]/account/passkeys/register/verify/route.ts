/**
 * 패스키 등록 마무리 — POST `/api/workspaces/[workspaceId]/account/passkeys/register/verify` (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ② ④ — 도전값은 한 번만 · 사람마다 다섯 개까지(A6 — 잠금 안에서 센다).
 *
 *   POST { response, label? } → 201 { passkey }   response 는 `navigator.credentials.create` 결과(JSON) · label 은 1~60자(없으면 "패스키 N")
 *   400 verification_failed · invalid_label  409 limit_reached · already_registered  403 session_required
 */

import { finishPasskeyRegistration, relyingPartyFor } from '@/lib/auth/passkey'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { fieldsOf, passkeyFailure, passkeyJson } from '../../http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/account/passkeys/register/verify'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = fieldsOf(parsed.body)

  const rp = relyingPartyFor(process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin)
  const result = await finishPasskeyRegistration(session.ctx, { response: body.response, label: body.label }, rp)
  if (!result.ok) return passkeyFailure(result.reason)
  return Response.json({ passkey: passkeyJson(result.value) }, { status: 201 })
}
