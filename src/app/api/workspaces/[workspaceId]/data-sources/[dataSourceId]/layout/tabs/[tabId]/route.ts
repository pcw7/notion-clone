/**
 * 관련 데이터베이스 탭 하나 — `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs/[tabId]` (LT-1 · F-16-08)
 *
 *   PATCH   `{ version, name?, icon?, filter?, sorts?, columns? }` — 이름 · 아이콘 · **사용자 조건**(`filter` 는 자동 조건을 뺀 자기 몫 · `null` 은 비우기) ·
 *           정렬 · 열 보이기(`[{ propertyId, visible }]` · LT-5). 자동 조건은 어떤 입력으로도 빠지지 않는다(서버가 늘 앞에 붙인다 — AND)
 *   DELETE  `?version=` — 탭과 그 뷰를 함께 지운다
 *
 * 둘 다 레이아웃 적용과 같은 문 · 같은 `version` 잠금이다(409 `layout_conflict`).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { deleteLayoutTab, updateLayoutTab, type UpdateLayoutTabInput } from '@/lib/database/layout-tab'
import { failureResponse, layoutTabFailureStatus } from '@/lib/database/http'
import type { FilterNode, SortKey } from '@/lib/database/filter'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs/[tabId]'>

const VERSION = /^\d{1,19}$/

const isColumn = (value: unknown): boolean => {
  const column = value as { propertyId?: unknown; visible?: unknown } | null
  return typeof column?.propertyId === 'string' && typeof column.visible === 'boolean'
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, tabId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as Record<string, unknown>
  if (typeof body.version !== 'string' || !VERSION.test(body.version)) return Response.json({ error: 'invalid_tab' }, { status: 400 })
  if (body.name !== undefined && typeof body.name !== 'string') return Response.json({ error: 'invalid_tab' }, { status: 400 })
  if (body.sorts !== undefined && !Array.isArray(body.sorts)) return Response.json({ error: 'invalid_sorts' }, { status: 400 })
  // 필터의 모양은 `validateFilter` 가 본다 — 객체 또는 null 이 아니면 거기서 거부된다
  if (body.filter !== undefined && body.filter !== null && (typeof body.filter !== 'object' || Array.isArray(body.filter))) {
    return Response.json({ error: 'invalid_filter' }, { status: 400 })
  }

  if (body.columns !== undefined && !(Array.isArray(body.columns) && body.columns.every(isColumn))) {
    return Response.json({ error: 'invalid_tab' }, { status: 400 })
  }

  const input: UpdateLayoutTabInput = {
    expectedVersion: body.version,
    ...(body.columns === undefined ? {} : { columns: body.columns as UpdateLayoutTabInput['columns'] }),
    ...(body.name === undefined ? {} : { name: body.name as string }),
    ...(body.icon === undefined ? {} : { icon: body.icon }),
    ...(body.filter === undefined ? {} : { filter: body.filter as FilterNode | null }),
    ...(body.sorts === undefined ? {} : { sorts: body.sorts as SortKey[] }),
  }
  const updated = await updateLayoutTab(session.ctx, dataSourceId, tabId, input)
  if (!updated.ok) return failureResponse(layoutTabFailureStatus(updated.reason), updated)
  return Response.json({ ok: true, ...updated.value.list })
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, tabId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const version = new URL(request.url).searchParams.get('version')
  if (version === null || !VERSION.test(version)) return Response.json({ error: 'invalid_tab' }, { status: 400 })
  const removed = await deleteLayoutTab(session.ctx, dataSourceId, tabId, { expectedVersion: version })
  if (!removed.ok) return failureResponse(layoutTabFailureStatus(removed.reason), removed)
  return Response.json({ ok: true, ...removed.value.list })
}
