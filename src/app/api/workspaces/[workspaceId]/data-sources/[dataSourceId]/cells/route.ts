/**
 * 표의 칸 범위 — POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/cells` (CB-1 · F-03-16)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1]
 *
 * `{ op: 'paste', viewId, rows: [{ rowId, cells: [{ propertyId, text | value }] }], creates: [{ cells }] }` — 붙여넣기 · 비우기 · 잘라내기.
 * 답은 `{ ok, rows, changes, created, pasted, unreadable, skippedRows, options, shifted }`.
 *
 * `{ op: 'undo', rows: [{ rowId, cells: [{ propertyId, before, after }] }], created: [{ rowId, version, lastEditedAt }] }` — 답은
 * `{ ok, rows, trashed, keptCells, keptRows, skippedRows }`.
 *
 * 한 번에 200행 · 2,000칸(넘으면 400). 거부는 전부 아니면 전무다(`cell-paste.ts`).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { failureResponse, rowJson } from '@/lib/database/http'
import { pasteCells, undoPasteCells, type CreatedRowMark, type PasteCell, type PasteFailure, type PasteRowInput, type RowChange } from '@/lib/database/cell-paste'
import { getView } from '@/lib/database/view-read'
import { todayIn } from '@/lib/database/date-group'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import { viewerWeekStart } from '@/lib/settings/viewer-locale'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/cells'>

const invalid = () => Response.json({ error: 'invalid_value' }, { status: 400 })

function status(reason: PasteFailure): number {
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
    case 'too_many_cells':
      return 400
    default:
      return 409
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
/** 객체의 배열이고 모두 `check` 를 지나는가. */
const listOf = <T>(v: unknown, check: (item: Obj) => boolean): v is T[] => Array.isArray(v) && v.every((item) => isObj(item) && check(item))

const isPasteCells = (v: unknown): v is PasteCell[] => listOf<PasteCell>(v, (c) => typeof c.propertyId === 'string' && (c.text === undefined || typeof c.text === 'string'))

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body: Obj = isObj(parsed.body) ? parsed.body : {}

  if (body.op === 'undo') {
    const rows = body.rows
    const created = body.created
    if (!listOf<RowChange>(rows, (r) => typeof r.rowId === 'string' && listOf(r.cells, (c) => typeof c.propertyId === 'string'))) return invalid()
    if (!listOf<CreatedRowMark>(created, (r) => typeof r.rowId === 'string' && typeof r.version === 'string' && typeof r.lastEditedAt === 'string')) return invalid()
    const result = await undoPasteCells(session.ctx, dataSourceId, { rows, created })
    if (!result.ok) return failureResponse(status(result.reason), result)
    return Response.json({ ...result, rows: result.rows.map((row) => rowJson(row)) })
  }

  if (body.op !== 'paste') return invalid()
  const rows = body.rows
  const creates = body.creates
  if (!listOf<PasteRowInput>(rows, (r) => typeof r.rowId === 'string' && isPasteCells(r.cells))) return invalid()
  if (!listOf<{ cells: PasteCell[] }>(creates, (r) => isPasteCells(r.cells))) return invalid()

  // 새 행은 `새로 만들기` 처럼 그 뷰의 필터가 정하는 값을 받는다 — 만드는 사람이 보는 필터(개인 필터 포함)
  let viewFilter = null
  if (creates.length > 0) {
    if (typeof body.viewId !== 'string' || !isUuid(body.viewId)) return invalid()
    const view = await getView(session.ctx, body.viewId)
    if (!view.ok) return Response.json({ error: view.reason }, { status: view.reason === 'forbidden' ? 403 : 404 })
    if (view.value.dataSourceId !== dataSourceId) return Response.json({ error: 'not_found' }, { status: 404 })
    viewFilter = view.value.effectiveFilter
  }

  // 날짜 글은 그 사람의 시간대 · 오늘 · 주의 시작으로 읽는다(DE-2) — 본문이 아니라 서버가 정한다
  const timeZone = await readViewerTimeZone(session.ctx)
  const dates = { zone: timeZone, today: todayIn(timeZone), weekStart: await viewerWeekStart(session.ctx, null, 'sunday') }

  const result = await pasteCells(session.ctx, dataSourceId, { rows, creates, viewFilter, dates })
  if (!result.ok) return failureResponse(status(result.reason), result)
  return Response.json({ ...result, rows: result.rows.map((row) => rowJson(row)) })
}
