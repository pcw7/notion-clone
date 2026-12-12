/**
 * 관리자 콘텐츠 검색 — 공유 보기 · 접근 회수 (74번 트랙 CS-3 · F-07-15)
 *
 *   GET    /api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/access   → `{ item, entries }`(직접 · 상속 — 상속은 읽기 전용)
 *   DELETE …/access   본문 `{ principal: { type: 'user' | 'group' | 'teamspace' | 'workspace_everyone', id? } }` → `{ item }`(그 줄의 새 메타데이터)
 *
 * 직접 걸린 항목만 회수한다(`not_direct`) · 마지막 관리자는 못 뺀다(`would_orphan`). 한 번에 한 항목(대량 회수 없음). 판정은 `openAdminContentGrant`.
 */

import { isUuid } from '@/lib/ids'
import type { PrincipalRef } from '@/lib/permissions/acl'
import { listAccessAsAdmin, revokeAccessAsAdmin } from '@/lib/search/admin-content-actions'

import { NO_STORE, errorResponse, grantOf } from '../../../_actions'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/admin/content-search/pages/[pageId]/access'>

function readPrincipal(raw: unknown): PrincipalRef | null {
  const value = raw as { type?: unknown; id?: unknown } | null | undefined
  if (value?.type === 'workspace_everyone') return { type: 'workspace_everyone' }
  if ((value?.type === 'user' || value?.type === 'group' || value?.type === 'teamspace') && typeof value.id === 'string' && isUuid(value.id)) {
    return { type: value.type, id: value.id.toLowerCase() }
  }
  return null
}

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const granted = await grantOf(workspaceId)
  if (!granted.ok) return granted.response
  const result = await listAccessAsAdmin(granted.grant, pageId)
  if (!result.ok) return errorResponse(result.reason)
  return Response.json(result.value, { headers: NO_STORE })
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const granted = await grantOf(workspaceId, { moderate: true })
  if (!granted.ok) return granted.response
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return errorResponse('invalid_body')
  }
  const principal = readPrincipal((body as { principal?: unknown } | null)?.principal)
  if (principal === null) return errorResponse('invalid_body')
  const result = await revokeAccessAsAdmin(granted.grant, pageId, principal)
  if (!result.ok) return errorResponse(result.reason)
  return Response.json(result.value, { headers: NO_STORE })
}
