/**
 * 뷰의 행 — GET/POST · PATCH(차례 · 10n-59) `/api/workspaces/[workspaceId]/views/[viewId]/rows`
 *
 * 정본: 00-canonical-data-model.md §3.5 불변식 R1 · 03-database-core.md F-03-17
 *
 * ──────────────────────────────────────────────────────────────────────
 * 필터·정렬을 **요청에서 받지 않는다**
 * ──────────────────────────────────────────────────────────────────────
 *
 * 뷰에 저장된 것을 쓴다. 클라이언트가 AST 를 보내게 두면 같은 링크를 연 두 사람이
 * 다른 행 집합을 보게 되고, F-03-17 이 *"뷰 설정은 공유 상태다"* 라고 한 전제가
 * 깨진다. 필터를 바꾸려면 `PATCH /views/[viewId]` 다 — 그쪽은 `edit_structure` 를
 * 묻는다.
 *
 * 받는 것은 페이지네이션뿐이다: `cursor` · `limit`. 그리고 **뷰 검색어** `q`(2e-1 · F-04-27) — 필터와 AND 로 붙는 임시 조건이고 뷰에
 * 저장하지 않는다(04 *"검색은 임시 상태"*). 공유 상태(필터)를 바꾸지 않으므로 위의 원칙과 부딪히지 않는다. 검색 중에도 하위 항목
 * 트리로 읽는다 — 층마다 맞은 행과 **맞은 자손을 가진 행**(맥락 행 · 화면이 회색으로 그린다)을 주고 행마다 `treeMatch` 를 단다(H-1 ·
 * 정본 §3.6 [보강] 뷰 검색 ⑧ — 처음엔 맞는 행을 평평하게 줬다). 필터도 같다 — 뷰의 표시 범위(P-1 · 부모만 · 부모와 하위 · 하위만)가
 * 필터를 거는 층을 정하고, 맞은 자손을 가진 조상이 맥락 행으로 선다(정본 §3.5 [보강 P-1]).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 행 추가도 **뷰의 주소**로 받는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 행은 data_source 에 속하지만, 노션은 필터가 걸린 뷰에서 행을 추가하면 그 필터를
 * 만족하는 값을 미리 채워 새 행이 화면에서 사라지지 않게 한다. 그 동작은 "어느
 * 뷰에서 만들었는가" 를 알아야 가능하다 — 주소를 data_source 로 두었다면 붙일 자리가
 * 없었다. 10n-10 이 붙였다: 만드는 사람이 보는 필터(`effectiveFilter` — 개인 필터
 * 포함)를 세 길(빈 행 · 템플릿 · 하위 항목)에 넘긴다. 무엇을 채우는가는 정본 §3.5
 * [보강] 필터가 걸린 뷰에서 만든 행(`filter-prefill.ts`).
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { getView } from '@/lib/database/view-read'
import { frozenEdge } from '@/lib/database/frozen-columns'
import { cardParentsOnlyPair, nestsSubItems, showsParentsOnly, subItemPairOf } from '@/lib/database/view-columns'
import { queryRows } from '@/lib/database/query'
import { computeCalculations } from '@/lib/database/calculate'
import { normalizeSearch } from '@/lib/database/search'
import { readViewerToday } from '@/lib/settings/time-zone-cookie'
import { readGalleryCovers } from '@/lib/database/gallery-covers'
import { showsCardCovers } from '@/lib/database/gallery'
import { computeFormulaValues } from '@/lib/database/formula-property'
import { createRowInView } from '@/lib/database/view-row'
import { moveViewRow, moveViewRows, type MoveViewRowFailure } from '@/lib/database/row-order'
import { createRowFromTemplate } from '@/lib/database/template'
import { createSubItem } from '@/lib/database/sub-item-rows'
import { createRowBeside } from '@/lib/database/row-beside'
import type { RowPlace } from '@/lib/database/row'
import {
  failureResponse,
  parseCells,
  relationFailureStatus,
  rowFailureStatus,
  rowJson,
  templateFailureStatus,
} from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/views/[viewId]/rows'>

const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** `place: { rowId, side }`(IR-1) — 없으면 undefined, 모양이 틀리면 null. 없는 행 id 는 거부하지 않는다(맨 끝에 선다). */
function parsePlace(value: unknown): RowPlace | null | undefined {
  if (value === undefined) return undefined
  const place = value as { rowId?: unknown; side?: unknown } | null
  if (typeof place !== 'object' || place === null || typeof place.rowId !== 'string' || !isUuid(place.rowId)) return null
  if (place.side !== 'above' && place.side !== 'below') return null
  return { rowId: place.rowId, side: place.side }
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  // uuid 가 아니면 질의가 pg 형식 오류(500)로 죽는다. "없다"와 구분할 이유가 없다.
  if (!isUuid(viewId)) return notFound()

  const view = await getView(session.ctx, viewId)
  if (!view.ok) {
    return Response.json({ error: view.reason }, { status: view.reason === 'forbidden' ? 403 : 404 })
  }
  // 대시보드는 행을 그리지 않는다(DB-1 ①) — 그 소스의 행을 이 주소로 읽거나 더하지 않는다. 위젯은 자기 뷰 id 로 읽는다.
  if (view.value.type === 'dashboard') return notFound()

  const params = new URL(request.url).searchParams
  const rawLimit = Number(params.get('limit'))

  // 하위 항목이 켜진 표 · 목록은 트리로 읽는다(2b-2) — `parent` 가 없으면 최상위 행, 있으면 그 행의 자식. 트리가 아닌 뷰에
  // `parent` 를 주면 거부한다(조용히 모든 행을 주면 화면이 자식 자리에 표 전체를 끼운다).
  const parent = params.get('parent')
  if (parent !== null && !isUuid(parent)) return Response.json({ error: 'invalid_value' }, { status: 400 })
  const search = normalizeSearch(params.get('q'))
  // 검색 중에도 트리다(H-1) · 필터는 표시 범위의 층에(P-1) — 맞은 자손을 가진 행이 맥락 행으로 선다. 평평한 목록(P-3)이면 트리가 없고
  // 표시 범위가 어떤 행이 들어오는지를 정한다.
  const nest = nestsSubItems(view.value.type) ? subItemPairOf(view.value.columns) : null
  const pair = nest !== null && view.value.subItemDisplay === 'nested' ? nest : null
  const flat = nest !== null && pair === null ? nest : null
  if (parent !== null && pair === null) return Response.json({ error: 'invalid_value' }, { status: 400 })
  // 갤러리는 부모만(2f-1) — 트리를 펴지 않고 최상위 행만 읽는다. 검색 중에도 그렇다.
  const parentsOnly = showsParentsOnly(view.value.type) ? cardParentsOnlyPair(view.value.columns, view.value.subItemDisplay) : null

  // 보는 사람의 오늘(R-1) — 상대 날짜 필터가 이것으로 범위를 편다(서버 렌더와 같은 날)
  const today = await readViewerToday(session.ctx)
  const page = await queryRows(session.ctx, view.value.dataSourceId, {
    // 이 사람이 실제로 보는 필터 · 정렬 — 개인 것이 있으면 그것(2h-1 · F-04-17)
    filter: view.value.effectiveFilter,
    sorts: view.value.effectiveSorts,
    // 정렬이 없으면 이 뷰의 수동 순서(10n-59)
    manualOrderViewId: view.value.id,
    // 뷰의 `load_limit` 이 기본값이다. 요청이 더 작은 값을 주면 그것을 쓴다 —
    // F-03-17 의 권고("page_size 를 낮추면 빨라진다")와 같은 방향이다.
    limit: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : view.value.loadLimit,
    cursor: params.get('cursor'),
    ...(pair === null ? {} : { tree: { parentPropertyId: pair.parentPropertyId, under: parent } }),
    ...(pair === null ? {} : { treeScope: { parentPropertyId: pair.parentPropertyId, scope: view.value.subItemFilterScope } }),
    ...(flat === null ? {} : { flatScope: { parentPropertyId: flat.parentPropertyId, scope: view.value.subItemFilterScope } }),
    ...(parentsOnly === null ? {} : { tree: { parentPropertyId: parentsOnly.parentPropertyId, under: null } }),
    search,
    today,
  })

  if (!page.ok) {
    return Response.json({ error: page.reason }, { status: page.reason === 'forbidden' ? 403 : 404 })
  }

  // 열 집계(2d-1 · F-04-16) — 첫 페이지에만 함께 싣는다(04 *"행 쿼리 응답에 aggregates 를 함께 담아 1회 왕복"*). 다음 페이지 · 자식 행
  // 읽기에는 다시 계산하지 않는다 — 대상은 필터를 지난 행 전부라 페이지마다 같다. 트리면 표시 범위의 층에서만(P-1 ⑤).
  const first = params.get('cursor') === null && parent === null
  const calculations = first
    ? await computeCalculations(session.ctx, view.value.dataSourceId, view.value.effectiveFilter, view.value.columns, search, today,
        nest === null ? null : { parentPropertyId: nest.parentPropertyId, scope: view.value.subItemFilterScope })
    : undefined

  // 갤러리의 카드 미리보기(2f-2 · PC-5) — 이 페이지의 행마다 본문의 첫 이미지 · 행 페이지의 커버. 미리보기를 끈 갤러리 · 다른 뷰에는 싣지 않는다.
  const covers =
    showsCardCovers(view.value.type) && view.value.gallery.cover !== 'none'
      ? await readGalleryCovers(session.ctx, view.value.gallery,page.value.rows.map((r) => r.id))
      : undefined

  // 수식(2i-2 · F-03-12) — 이 페이지의 행마다 계산한다(읽을 때 계산 · 같은 행의 칸만 읽는다). 수식 컬럼이 없으면 싣지 않는다.
  const formulas = view.value.columns.some((c) => c.type === 'formula')
    ? await computeFormulaValues(session.ctx, view.value.dataSourceId, page.value.rows)
    : undefined

  return Response.json({
    ...(calculations === undefined ? {} : { calculations }),
    ...(covers === undefined ? {} : { covers }),
    ...(formulas === undefined ? {} : { formulas }),
    ok: true,
    // 화면이 컬럼 머리를 그리려면 스키마가 필요하다. 한 번에 준다 —
    // 표를 열 때마다 왕복이 둘이면 첫 화면이 느리다.
    columns: view.value.columns,
    // 표의 모양 — 열려 있는 화면이 다른 곳에서 바꾼 고정 경계 · 세로 구분선을 따라온다(VL-1)
    ...(view.value.type === 'table'
      ? { grid: { frozenEdge: frozenEdge(view.value.columns, view.value.frozenUptoPropertyId), verticalLines: view.value.showVerticalLines } }
      : {}),
    rows: page.value.rows.map(rowJson),
    hasMore: page.value.hasMore,
    nextCursor: page.value.nextCursor,
    complete: page.value.complete,
  })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(viewId)) return notFound()

  // 본문은 선택이다 — 빈 행 추가("+ 새로 만들기")가 가장 흔한 요청이다.
  const body = (await request.json().catch(() => ({}))) as { cells?: unknown; templateId?: unknown; parent?: unknown; place?: unknown }
  const cells = parseCells(body?.cells)
  if (cells === null) return Response.json({ error: 'invalid_value' }, { status: 400 })
  if (body?.templateId !== undefined && typeof body.templateId !== 'string') {
    return Response.json({ error: 'invalid_value' }, { status: 400 })
  }
  // `parent` — 그 행 밑에 하위 항목으로 만든다(2b-2b). 템플릿과 함께는 받지 않는다(템플릿으로 하위 항목 만들기는 아직 없다 · §7).
  if (body?.parent !== undefined && (typeof body.parent !== 'string' || body.templateId !== undefined)) {
    return Response.json({ error: 'invalid_value' }, { status: 400 })
  }
  // `place` — 그 행의 위 · 아래에 만든다(IR-1). 부모를 적는 `parent` 와 함께는 받지 않는다
  const place = parsePlace(body?.place)
  if (place === null || (place !== undefined && body.parent !== undefined)) return Response.json({ error: 'invalid_value' }, { status: 400 })

  const view = await getView(session.ctx, viewId)
  if (!view.ok) {
    return Response.json({ error: view.reason }, { status: view.reason === 'forbidden' ? 403 : 404 })
  }
  // 대시보드는 행을 그리지 않는다(DB-1 ①) — 그 소스의 행을 이 주소로 읽거나 더하지 않는다. 위젯은 자기 뷰 id 로 읽는다.
  if (view.value.type === 'dashboard') return notFound()

  // 템플릿을 주면 그 행을 복제한다(F-08-02). 안 주면 빈 행이다 — 같은 주소인 이유는 **같은 동작**이어서다:
  // `New ▾` 의 목록에서 무엇을 고르든 사용자에게는 "여기에 새 항목"이고, 응답도 표가 그대로 끼워 넣는 행 하나다.
  // 이 뷰에서 만든다 — 만드는 사람이 보는 필터가 정하는 값을 채운다(정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행)
  const viewFilter = view.value.effectiveFilter

  // 기준 행의 위 · 아래(IR-1) — 빈 행 · 템플릿 둘 다. 하위 항목의 부모는 서버가 기준 행에서 읽는다
  if (place !== undefined) {
    const made = await createRowBeside(session.ctx, view.value.dataSourceId, place, {
      cells,
      viewFilter,
      ...(typeof body.templateId === 'string' ? { templateId: body.templateId } : {}),
    })
    if (!made.ok) return failureResponse(made.status, made)
    const { row, skippedPages, skippedLinks } = made.value
    return Response.json({ ok: true, row: rowJson(row), skippedPages, skippedLinks }, { status: 201 })
  }

  if (typeof body.templateId === 'string') {
    const made = await createRowFromTemplate(session.ctx, view.value.dataSourceId, body.templateId, { cells, viewFilter })
    if (!made.ok) return failureResponse(templateFailureStatus(made.reason), made)
    // 빠진 것은 **말한다**(§3.3-174) — 조용히 성공하면 사용자는 본문에 무엇이 없는지 모른다.
    return Response.json(
      {
        ok: true,
        row: rowJson(made.value.row),
        skippedPages: made.value.skippedPages,
        skippedLinks: made.value.skippedLinks,
      },
      { status: 201 },
    )
  }

  if (typeof body.parent === 'string') {
    const child = await createSubItem(session.ctx, view.value.dataSourceId, body.parent, { cells, viewFilter })
    if (!child.ok) return failureResponse(relationFailureStatus(child.reason), child)
    return Response.json({ ok: true, row: rowJson(child.value) }, { status: 201 })
  }

  // 칸은 넣으며 채우고 relation 은 넣은 뒤 잇는다 — 한 트랜잭션(10n-47 · [보강] 필터가 걸린 뷰에서 만든 행 ⑧)
  const created = await createRowInView(session.ctx, view.value.dataSourceId, { cells, viewFilter })
  if (!created.ok) return failureResponse(rowFailureStatus(created.reason), created)
  return Response.json({ ok: true, row: rowJson(created.value) }, { status: 201 })
}

const MOVE_STATUS: Record<MoveViewRowFailure, number> = { not_found: 404, forbidden: 403, invalid_value: 400, sorted: 409, too_many_rows: 400 }

/**
 * 행의 차례 바꾸기(10n-59 · 정본 §3.6 [보강 10n-59]) — PATCH `{ rowId, beforeRowId }`(이 행을 `beforeRowId` 앞에 · null 이면 맨 뒤) ·
 * 여럿은 `{ rowIds, beforeRowId }`(화면의 차례 · MR-3 · 답 `{ ok, rowIds, beforeRowId }`). 표 ·
 * 목록 · 갤러리 뷰에서만(아니면 400) · 살아 있는 정렬이 있으면 409 `sorted` · 이 뷰 그릇의 `edit_content` 가 없으면 403.
 */
export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(viewId)) return notFound()

  const body = (await request.json().catch(() => null)) as { rowId?: unknown; rowIds?: unknown; beforeRowId?: unknown } | null
  const rowId = body?.rowId
  const rowIds = body?.rowIds
  const before = body?.beforeRowId ?? null
  // `rowId`(하나) 와 `rowIds`(여럿 · MR-3) 는 정확히 하나만
  if ((rowId === undefined) === (rowIds === undefined) || (before !== null && (typeof before !== 'string' || !isUuid(before)))) {
    return Response.json({ error: 'invalid_value' }, { status: 400 })
  }

  if (rowIds !== undefined) {
    if (!Array.isArray(rowIds) || !rowIds.every((id) => typeof id === 'string')) return Response.json({ error: 'invalid_value' }, { status: 400 })
    const many = await moveViewRows(session.ctx, viewId, { rowIds: rowIds as string[], beforeRowId: before })
    if (!many.ok) return Response.json({ error: many.reason }, { status: MOVE_STATUS[many.reason] })
    return Response.json({ ok: true, rowIds: many.value.rowIds, beforeRowId: many.value.beforeRowId })
  }

  if (typeof rowId !== 'string' || !isUuid(rowId)) return Response.json({ error: 'invalid_value' }, { status: 400 })
  const moved = await moveViewRow(session.ctx, viewId, { rowId, beforeRowId: before })
  if (!moved.ok) return Response.json({ error: moved.reason }, { status: MOVE_STATUS[moved.reason] })
  return Response.json({ ok: true, rowId: moved.value.rowId, beforeRowId: moved.value.beforeRowId })
}
