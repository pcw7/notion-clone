/**
 * 데이터베이스 행 복제 — POST `/api/workspaces/[workspaceId]/rows/[rowId]/duplicate` (DR-1)
 *
 * 정본: 00-canonical-data-model.md [보강 DR-1] · 판결 C-3(행은 블록) — 주소에 표가 없다(행 id 가 곧 블록 id 이고 표는 `page.data_source_id` 가 안다 · `rows/[rowId]`
 * 라우트와 같다).
 *
 * 본문은 받지 않는다 — 사본은 늘 원본 바로 뒤의 같은 표의 행이다. 답은 새 행(`row`)과 빠진 것의 개수(`skippedPages` · `skippedLinks` — 템플릿으로 만든 행과 같은 말).
 * 볼 수 없는 행 · 없는 행 · 휴지통의 행 · 템플릿은 404, 볼 수는 있으나 그 표에 행을 만들 수 없으면 403.
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { duplicateRow } from '@/lib/database/row-duplicate'
import { failureResponse, rowJson, templateFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/rows/[rowId]/duplicate'>

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, rowId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(rowId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const made = await duplicateRow(session.ctx, rowId)
  if (!made.ok) return failureResponse(templateFailureStatus(made.reason), made)
  return Response.json(
    { ok: true, row: rowJson(made.value.row), skippedPages: made.value.skippedPages, skippedLinks: made.value.skippedLinks },
    { status: 201 },
  )
}
