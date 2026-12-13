/**
 * 표를 데이터베이스로 바꾸기 — POST `/api/workspaces/[workspaceId]/pages/[pageId]/table-database` (TD-1 · F-01-18 · F-04-01)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 심플 테이블 · §3.5 [보강 I-1]
 *
 * `{ tableBlockId }` — 그 페이지 본문의 표 블록. 한 트랜잭션에서 표 자리에 인라인 데이터베이스를 세우고 표를 본문에서 뺀다
 * (`convertTableToDatabase`). 편집기는 아무것도 로컬에 하지 않는다 — 서버가 바꾼 본문이 동기화로 온다. 되돌리기(Ctrl+Z)로는 돌아가지
 * 않는다(옛 본문은 버전 기록에 남는다).
 *
 *   201 `{ ok, database: { id, dataSourceId, propertyCount, rowCount } }`
 *   404 not_found(못 보는 페이지 · 그 본문의 표가 아니다) · 403 forbidden(볼 수만 있다) · 409 locked(잠긴 페이지)
 *   413 too_large(행 200 · 속성 상한 초과 — `message` 가 한국어로 말한다) · 400 too_deep · invalid_value(요청 모양)
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { convertTableToDatabase, type ConvertTableFailure } from '@/lib/database/table-to-database'

const STATUS: Readonly<Record<ConvertTableFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  locked: 409,
  too_large: 413,
  too_deep: 400,
}

export async function POST(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/table-database'>,
): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(pageId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const body = (await request.json().catch(() => ({}))) as { tableBlockId?: unknown }
  if (typeof body.tableBlockId !== 'string' || !isUuid(body.tableBlockId)) {
    return Response.json({ error: 'invalid_value' }, { status: 400 })
  }
  const result = await convertTableToDatabase(session.ctx, { pageId, tableBlockId: body.tableBlockId })
  if (!result.ok) {
    return Response.json(
      { error: result.reason, ...(result.message === undefined ? {} : { message: result.message }) },
      { status: STATUS[result.reason] },
    )
  }
  return Response.json({ ok: true, database: result.value }, { status: 201 })
}
