/**
 * 관련 데이터베이스 탭 — `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs` (LT-1 · F-16-08 · F-16-06)
 *
 * 정본: 00-canonical-data-model.md [보강 LT-1] · 16 F-16-08
 *
 *   GET   탭 목록 — **보는 사람 기준**이다. 대상 표를 볼 수 없는 탭은 빠지고, 구성 오류 · 접근 불가는 편집자에게만 보인다.
 *         `{ version, structure, canEdit, tabs }` — `structure` 는 파생(`tabbed` ⇔ 보이는 탭이 있다 · F-16-06)
 *   POST  `{ version, relationPropertyId, name? }` — 탭 만들기(양방향 relation 만 · 400 `relation_not_two_way`). 맨 뒤에 선다
 *   PUT   `{ version, order }` — 탭 순서(모든 탭 id 를 원하는 순서로). 낡은 version 은 409 `layout_conflict`
 *
 * 쓰기는 레이아웃 적용(`PUT …/layout`)과 같은 문이다 — 주인 데이터베이스의 `edit_structure` · 잠기면 409 · 같은 `version` 잠금.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { addLayoutTab, listLayoutTabs, reorderLayoutTabs } from '@/lib/database/layout-tab'
import { failureResponse, layoutTabFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout/tabs'>

const VERSION = /^\d{1,19}$/

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const listed = await listLayoutTabs(session.ctx, dataSourceId)
  if (!listed.ok) return failureResponse(layoutTabFailureStatus(listed.reason), listed)
  return Response.json({ ok: true, ...listed.value })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as {
    version?: unknown
    relationPropertyId?: unknown
    name?: unknown
  }
  if (typeof body.version !== 'string' || !VERSION.test(body.version) || typeof body.relationPropertyId !== 'string') {
    return Response.json({ error: 'invalid_tab' }, { status: 400 })
  }
  if (body.name !== undefined && typeof body.name !== 'string') return Response.json({ error: 'invalid_tab' }, { status: 400 })

  const added = await addLayoutTab(session.ctx, dataSourceId, {
    expectedVersion: body.version,
    relationPropertyId: body.relationPropertyId,
    ...(body.name === undefined ? {} : { name: body.name }),
  })
  if (!added.ok) return failureResponse(layoutTabFailureStatus(added.reason), added)
  return Response.json({ ok: true, tabId: added.value.tabId, ...added.value.list }, { status: 201 })
}

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as { version?: unknown; order?: unknown }
  if (
    typeof body.version !== 'string' ||
    !VERSION.test(body.version) ||
    !Array.isArray(body.order) ||
    !body.order.every((id) => typeof id === 'string')
  ) {
    return Response.json({ error: 'invalid_tab' }, { status: 400 })
  }

  const moved = await reorderLayoutTabs(session.ctx, dataSourceId, { expectedVersion: body.version, order: body.order as string[] })
  if (!moved.ok) return failureResponse(layoutTabFailureStatus(moved.reason), moved)
  return Response.json({ ok: true, ...moved.value.list })
}
