/**
 * 관리 역할 한 개 — 고치기 · 지우기 (80번 트랙 AR-1 · F-17-13)
 *
 *   PATCH  `/api/workspaces/[workspaceId]/admin-roles/[roleId]`  `{ name?, caps? }`  →  `{ role }`
 *   DELETE `/api/workspaces/[workspaceId]/admin-roles/[roleId]`                      →  `{ ok, unassigned }` (받은 사람들의 배정이 풀린다)
 *
 * 정본: 00-canonical-data-model.md [보강 AR-1]. owner 의 로그인 세션만 · Enterprise.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { deleteAdminRole, updateAdminRole } from '@/lib/workspace/admin-role'
import { adminRoleResponse } from '@/lib/workspace/admin-role-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/admin-roles/[roleId]'>

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, roleId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const body = (await request.json().catch(() => null)) as { name?: unknown; caps?: unknown } | null
  if (body === null || typeof body !== 'object') return adminRoleResponse({ reason: 'invalid_body' })
  const updated = await updateAdminRole(session.ctx, roleId, {
    ...('name' in body ? { name: body.name } : {}),
    ...('caps' in body ? { caps: body.caps } : {}),
  })
  if (!updated.ok) return adminRoleResponse(updated)
  return Response.json({ role: updated.value }, { headers: NO_STORE })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, roleId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const deleted = await deleteAdminRole(session.ctx, roleId)
  if (!deleted.ok) return adminRoleResponse(deleted)
  return Response.json({ ok: true, unassigned: deleted.value.unassigned }, { headers: NO_STORE })
}
