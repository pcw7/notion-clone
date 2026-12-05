/**
 * 패스키 하나 — PATCH(이름 바꾸기) · DELETE(지우기) `/api/workspaces/[workspaceId]/account/passkeys/[passkeyId]` (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ⑥ — 그 사람 자신의 것만(남의 id · 없는 id 는 404). 삭제는 등록과 같은 세션 규칙 · 재인증.
 *
 *   PATCH  { label }            → { passkey }
 *   DELETE { currentPassword? } → { ok }
 */

import { removePasskey, renamePasskey } from '@/lib/auth/passkey'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { fieldsOf, passkeyFailure, passkeyJson } from '../http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/account/passkeys/[passkeyId]'>

/** uuid 모양이 아니면 DB 에 묻지 않고 404 다(없는 것과 같다). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, passkeyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  if (!UUID.test(passkeyId)) return passkeyFailure('not_found')

  const result = await renamePasskey(session.ctx, passkeyId, fieldsOf(parsed.body).label)
  if (!result.ok) return passkeyFailure(result.reason)
  return Response.json({ passkey: passkeyJson(result.value) })
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, passkeyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  if (!UUID.test(passkeyId)) return passkeyFailure('not_found')

  const result = await removePasskey(session.ctx, passkeyId, { currentPassword: fieldsOf(parsed.body).currentPassword })
  if (!result.ok) return passkeyFailure(result.reason)
  return Response.json({ ok: true })
}
