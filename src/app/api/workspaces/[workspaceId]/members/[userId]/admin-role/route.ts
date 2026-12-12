/**
 * 멤버의 관리 역할 — 주기 · 거두기 (80번 트랙 AR-1 · F-17-13)
 *
 *   PUT    `/api/workspaces/[workspaceId]/members/[userId]/admin-role`  `{ roleId }`  →  `{ ok, changed }`
 *   DELETE `/api/workspaces/[workspaceId]/members/[userId]/admin-role`                →  `{ ok, changed }`
 *
 * 정본: 00-canonical-data-model.md [보강 AR-1]. owner 의 로그인 세션만(멤버 관리자도 아니다) · Enterprise. 받을 수 있는 사람은 member ·
 * membership_admin 의 활성 멤버.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { isUuid } from '@/lib/ids'
import { assignAdminRole, revokeAdminRole } from '@/lib/workspace/admin-role'
import { adminRoleResponse } from '@/lib/workspace/admin-role-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/members/[userId]/admin-role'>

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, userId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const body = (await request.json().catch(() => null)) as { roleId?: unknown } | null
  if (body === null || typeof body !== 'object' || typeof body.roleId !== 'string' || !isUuid(body.roleId)) return adminRoleResponse({ reason: 'invalid_body' })
  const assigned = await assignAdminRole(session.ctx, userId, body.roleId)
  if (!assigned.ok) return adminRoleResponse(assigned)
  return Response.json({ ok: true, changed: assigned.value.changed }, { headers: NO_STORE })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, userId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const revoked = await revokeAdminRole(session.ctx, userId)
  if (!revoked.ok) return adminRoleResponse(revoked)
  return Response.json({ ok: true, changed: revoked.value.changed }, { headers: NO_STORE })
}
