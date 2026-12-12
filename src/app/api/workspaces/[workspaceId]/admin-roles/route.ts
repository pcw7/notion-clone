/**
 * 관리 역할 — 목록 · 만들기 (80번 트랙 AR-1 · F-17-13)
 *
 *   GET  `/api/workspaces/[workspaceId]/admin-roles`            →  `{ roles, members }`
 *   POST `/api/workspaces/[workspaceId]/admin-roles`  `{ name, caps }`  →  `{ role }` (201)
 *
 * 정본: 00-canonical-data-model.md [보강 AR-1]. owner 의 로그인 세션만 · 요금제 `admin.custom_roles`(Enterprise). 판정은 `admin-role.ts` 가 한다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { createAdminRole, listAdminRoles } from '@/lib/workspace/admin-role'
import { adminRoleResponse } from '@/lib/workspace/admin-role-http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/admin-roles'>

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const result = await listAdminRoles(session.ctx)
  if (!result.ok) return adminRoleResponse(result)
  return Response.json(result.value, { headers: NO_STORE })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const body = (await request.json().catch(() => null)) as { name?: unknown; caps?: unknown } | null
  if (body === null || typeof body !== 'object') return adminRoleResponse({ reason: 'invalid_body' })
  const created = await createAdminRole(session.ctx, { name: body.name, caps: body.caps })
  if (!created.ok) return adminRoleResponse(created)
  return Response.json({ role: created.value }, { status: 201, headers: NO_STORE })
}
