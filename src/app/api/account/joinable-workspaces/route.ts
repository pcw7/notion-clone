/**
 * POST /api/account/joinable-workspaces `{ workspaceId }` — 허용 이메일 도메인으로 참여하기 (DJ-1 · F-14-10 ③)
 *
 * 아직 멤버가 아니라 `SessionContext` 가 없다 — 로그인 쿠키만 본다(초대 수락과 같다 · 개인 토큰으로는 못 한다). 참여할 수 있는지는
 * `joinByEmailDomain` 이 트랜잭션 안에서 본다. 거부는 하나(404) — 까닭을 가르지 않는다.
 */

import { getCurrentUser } from '@/lib/auth/current-user'
import { readJsonBody } from '@/lib/auth/route-session'
import { joinByEmailDomain } from '@/lib/workspace/email-domains'

export async function POST(request: Request): Promise<Response> {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthenticated' }, { status: 401 })
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const workspaceId = (body.body as { workspaceId?: unknown } | null)?.workspaceId
  const result = await joinByEmailDomain(user.userId, typeof workspaceId === 'string' ? workspaceId : '')
  return result.ok ? Response.json({ ok: true, workspaceId: result.workspaceId }) : Response.json({ error: result.reason }, { status: 404 })
}
