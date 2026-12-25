/**
 * 표의 여러 행 — POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/rows/bulk` (MR-1 · F-04-02)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-1]
 *
 * 본문 `{ op, rowIds, propertyId?, value?, mode? }` — `op` 는 `trash` · `duplicate` · `set` · `restore`. `set` 만 `propertyId` · `value`(셀 값) ·
 * `mode`(`replace` 기본 · `add` · `remove` — 뒤의 둘은 다중 선택 · 사람만, MR-2)를 받는다.
 * 한 번에 200행까지(넘으면 400 `too_many_rows`). 답은 `{ ok, done, skipped }` 에 `set` 은 `rows` · `shifted`, `duplicate` 는 `copies` ·
 * `skippedPages` · `skippedLinks` 를 더한다. 권한 · 상태의 거부는 전부 아니면 전무다(`row-bulk.ts`).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { failureResponse, parseCells, rowJson } from '@/lib/database/http'
import { bulkDuplicateRows, bulkRestoreRows, bulkSetCells, bulkTrashRows, type BulkFailure } from '@/lib/database/row-bulk'
import { isBulkSetMode } from '@/lib/database/row-bulk-mode'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/rows/bulk'>

const invalid = () => Response.json({ error: 'invalid_value' }, { status: 400 })

function status(reason: BulkFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
    case 'shift_forbidden':
      return 403
    case 'unknown_property':
    case 'readonly_property':
    case 'invalid_value':
    case 'too_many_rows':
      return 400
    default:
      return 409
  }
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { op?: unknown; rowIds?: unknown; propertyId?: unknown; value?: unknown; mode?: unknown }
  if (!Array.isArray(body.rowIds) || !body.rowIds.every((id): id is string => typeof id === 'string')) return invalid()
  const rowIds: readonly string[] = body.rowIds

  switch (body.op) {
    case 'trash': {
      const result = await bulkTrashRows(session.ctx, dataSourceId, rowIds)
      if (!result.ok) return failureResponse(status(result.reason), result)
      return Response.json(result)
    }
    case 'restore': {
      const result = await bulkRestoreRows(session.ctx, dataSourceId, rowIds)
      if (!result.ok) return failureResponse(status(result.reason), result)
      return Response.json(result)
    }
    case 'duplicate': {
      const result = await bulkDuplicateRows(session.ctx, dataSourceId, rowIds)
      if (!result.ok) return failureResponse(status(result.reason), result)
      return Response.json({ ...result, copies: result.copies.map((c) => ({ sourceId: c.sourceId, row: rowJson(c.row) })) }, { status: 201 })
    }
    case 'set': {
      const cells = parseCells([{ propertyId: body.propertyId, value: body.value }])
      if (cells === null || cells[0] === undefined || typeof body.value !== 'object' || body.value === null) return invalid()
      const mode = body.mode ?? 'replace'
      if (!isBulkSetMode(mode)) return invalid()
      const result = await bulkSetCells(session.ctx, dataSourceId, rowIds, cells[0], mode)
      if (!result.ok) return failureResponse(status(result.reason), result)
      return Response.json({ ...result, rows: result.rows.map((row) => rowJson(row)) })
    }
    default:
      return invalid()
  }
}
