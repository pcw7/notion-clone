/**
 * 조건부 색 — POST `/api/workspaces/[workspaceId]/views/[viewId]/row-colors` (RC-1 · 정본 §3.6 [보강 RC-1])
 *
 * `{ rowIds, today }` → `{ colors: { [rowId]: { row?, cells? } } }`. 규칙은 뷰에 저장된 것을 쓴다(요청에서 받지 않는다). 볼 수 없는 행 · 맞는 규칙이
 * 없는 행은 답에 없다. 읽기지만 행 id 목록이 길어 POST 다(`rollup-values` 와 같다).
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { viewFailureStatus } from '@/lib/database/http'
import { MAX_ROW_COLOR_IDS } from '@/lib/database/row-color-rules'
import { readRowColors } from '@/lib/database/row-colors'
import { readViewerToday } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/views/[viewId]/row-colors'>

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(viewId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const body = (await request.json().catch(() => null)) as { rowIds?: unknown; today?: unknown } | null
  const rowIds = body?.rowIds
  if (!Array.isArray(rowIds) || rowIds.length > MAX_ROW_COLOR_IDS || !rowIds.every((id) => typeof id === 'string' && isUuid(id))) {
    return Response.json({ error: 'invalid_rows' }, { status: 400 })
  }
  // 화면의 오늘(자정을 넘긴 탭도 맞게) — 없거나 틀리면 서버가 셈하는 그 사람의 오늘
  const today = typeof body?.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : await readViewerToday(session.ctx)

  const read = await readRowColors(session.ctx, viewId, rowIds as string[], { today })
  if (!read.ok) return Response.json({ error: read.reason }, { status: viewFailureStatus(read.reason) })
  return Response.json({ ok: true, colors: read.value })
}
