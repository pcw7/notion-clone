/**
 * 블록을 다른 페이지로 옮기기 — `/api/workspaces/[workspaceId]/pages/[pageId]/move-blocks` (MV-1 · F-01-08)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-1]
 *
 *   GET `?q=` — 받을 수 있는 페이지(본문을 고칠 수 있는 곳 · 지금 페이지 빼고) `{ targets, more }`
 *   GET `?block=<id>` — 그 블록이 지금 든 페이지 `{ pageId | null }`(옮긴 블록의 옛 링크가 따라간다)
 *   POST `{ blockIds, toPageId, places? }` — `[pageId]` 본문의 블록을 `toPageId` 의 맨 뒤로. `places` 는 되돌리기가 주는 옛 자리(없으면 맨 뒤).
 *     200 `{ ok, toPageId, title, places }`
 *     404 not_found · 403 forbidden · 409 locked · suggestion · unsupported · 400 same_page · has_page · invalid · too_deep · 413 too_large
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { locateBlock, moveBlocksToPage, searchBlockMoveTargets, type BlockPlace, type MoveBlocksFailure } from '@/lib/block/move-blocks'

const STATUS: Readonly<Record<MoveBlocksFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  locked: 409,
  suggestion: 409,
  unsupported: 409,
  same_page: 400,
  has_page: 400,
  invalid: 400,
  too_deep: 400,
  too_large: 413,
}

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/move-blocks'>

const isId = (v: unknown): v is string => typeof v === 'string' && isUuid(v)

function readPlaces(raw: unknown): BlockPlace[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: BlockPlace[] = []
  for (const item of raw) {
    const p = item as { id?: unknown; parentId?: unknown; afterId?: unknown } | null
    if (!p || !isId(p.id) || !isId(p.parentId) || !(p.afterId === null || isId(p.afterId))) return null
    out.push({ id: p.id, parentId: p.parentId, afterId: p.afterId })
  }
  return out
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const params = new URL(request.url).searchParams
  const block = params.get('block')
  if (block !== null) return Response.json({ pageId: await locateBlock(session.ctx, block) })
  const result = await searchBlockMoveTargets(session.ctx, pageId, params.get('q') ?? '')
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ targets: result.targets, more: result.more })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const body = (await request.json().catch(() => null)) as { blockIds?: unknown; toPageId?: unknown; places?: unknown } | null
  const places = body === null ? null : readPlaces(body.places)
  if (body === null || places === null || !Array.isArray(body.blockIds) || !body.blockIds.every(isId) || !isId(body.toPageId)) {
    return Response.json({ error: 'invalid' }, { status: 400 })
  }
  const result = await moveBlocksToPage(session.ctx, pageId, { blockIds: body.blockIds, toPageId: body.toPageId, places })
  if (!result.ok) return Response.json({ error: result.reason, message: result.message }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, ...result.value })
}
