/**
 * 뷰 — GET/PATCH/DELETE `/api/workspaces/[workspaceId]/views/[viewId]`
 *
 * 정본: 00-canonical-data-model.md §3.6 · 03-database-core.md F-03-17
 *   *"Views API 정식 출시 … **즉 뷰도 이제 1급 API 리소스다.** 클론 설계 시 뷰를
 *   '프론트엔드 로컬 상태'로 두면 안 된다."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 거부 코드를 한 곳에서 매핑한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `not_found` 는 **못 보는 경우도 포함한다**(`view.ts` 가 그렇게 돌려준다).
 * 403 과 404 를 가르는 기준은 "볼 수는 있는가" 하나다 — 403 을 주는 순간 그
 * 데이터베이스가 존재한다는 사실이 새기 때문이다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import type { OpenPagesIn } from '@/lib/database/open-pages'
import type { SubItemDisplay, SubItemFilterScope } from '@/lib/database/sub-item-scope'
import { updateView, type MvpViewType } from '@/lib/database/view'
import { deleteView, moveView, shareView } from '@/lib/database/view-tabs'
import { getView } from '@/lib/database/view-read'
import type { GalleryLayout } from '@/lib/database/gallery'
import type { CalendarLayoutPatch } from '@/lib/database/calendar'
import type { ChartLayout } from '@/lib/database/chart'
import type { MapLayout } from '@/lib/database/map'
import type { TimelineLayout } from '@/lib/database/timeline'
import { viewFailureStatus } from '@/lib/database/http'
import type { FilterNode, SortKey } from '@/lib/database/filter'
import type { GroupBy } from '@/lib/database/group'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/views/[viewId]'>


export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const got = await getView(session.ctx, viewId)
  if (!got.ok) return Response.json({ error: got.reason }, { status: viewFailureStatus(got.reason) })
  return Response.json({ ok: true, view: got.value })
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const body = (await request.json().catch(() => ({}))) as {
    name?: unknown
    type?: unknown
    filter?: unknown
    sorts?: unknown
    loadLimit?: unknown
    groupBy?: unknown
    subGroupBy?: unknown
    defaultTemplateId?: unknown
    gallery?: unknown
    calendar?: unknown
    chart?: unknown
    frozenUptoPropertyId?: unknown
    wrapCells?: unknown
    showVerticalLines?: unknown
    map?: unknown
    timeline?: unknown
    rowColors?: unknown
    position?: unknown
    personal?: unknown
  }

  // 탭 옮기기(10n-18) — `{ position: { before: 뷰 id | null } }`. 다른 칸과 함께 보내지 않는다(따로 쓰는 명령이다)
  if ('position' in body) {
    const position = body.position as { before?: unknown } | null
    const before = position?.before
    if (typeof position !== 'object' || position === null || (before !== null && typeof before !== 'string')) {
      return Response.json({ error: 'invalid_position' }, { status: 400 })
    }
    const moved = await moveView(session.ctx, viewId, before)
    if (!moved.ok) return Response.json({ error: moved.reason }, { status: viewFailureStatus(moved.reason) })
    return Response.json({ ok: true, order: moved.value })
  }

  // 모두에게 내놓기(OV-1) — `{ personal: false }`. 이것도 따로 쓰는 명령이다. 거꾸로(`true`)는 없다 — 남이 쓰던 탭이 사라진다
  if ('personal' in body) {
    if (body.personal !== false) return Response.json({ error: 'personal_view' }, { status: viewFailureStatus('personal_view') })
    const shared = await shareView(session.ctx, viewId)
    if (!shared.ok) return Response.json({ error: shared.reason }, { status: viewFailureStatus(shared.reason) })
    return Response.json({ ok: true, view: shared.value })
  }

  // ★ `filter` · `groupBy` 는 `null` 과 "안 보냄"을 구분해야 한다 — 전자는 "없애라",
  //   후자는 "그대로 둬라" 다. `'filter' in body` 로 가른다.
  const updated = await updateView(session.ctx, viewId, {
    ...(typeof body.name === 'string' ? { name: body.name } : {}),
    ...(typeof body.type === 'string' ? { type: body.type as MvpViewType } : {}),
    ...('filter' in body ? { filter: body.filter as FilterNode | null } : {}),
    ...('sorts' in body ? { sorts: body.sorts as SortKey[] } : {}),
    ...(typeof body.loadLimit === 'number' ? { loadLimit: body.loadLimit } : {}),
    ...('groupBy' in body ? { groupBy: body.groupBy as GroupBy | null } : {}),
    // 하위 그룹(B-4a)도 `null`(없애라)과 "안 보냄"을 가른다
    ...('subGroupBy' in body ? { subGroupBy: body.subGroupBy as GroupBy | null } : {}),
    // 기본 템플릿도 `null`(빈 페이지로 돌려라)과 "안 보냄"을 구분한다(F-08-03).
    ...('defaultTemplateId' in body ? { defaultTemplateId: body.defaultTemplateId as string | null } : {}),
    // 갤러리 레이아웃(2f-2) — 바꿀 키만. 모양은 명령이 본다(`validateGalleryPatch`).
    ...('gallery' in body ? { gallery: body.gallery as Partial<GalleryLayout> } : {}),
    // 차트 레이아웃(CH-1) — 바꿀 키만. 모양은 명령이 본다(`validateChartPatch`).
    ...('chart' in body ? { chart: body.chart as Partial<ChartLayout> } : {}),
    // 표의 고정 경계(FZ-1) — `null`(풀기)과 "안 보냄"을 가른다 · 살아 있는 속성인지는 명령이 본다(틀리면 invalid_layout · 400)
    ...('frozenUptoPropertyId' in body ? { frozenUptoPropertyId: body.frozenUptoPropertyId as string | null } : {}),
    // 모든 열 줄바꿈(WR-1) — 참 · 거짓만(아니면 명령이 invalid_layout · 400)
    ...('wrapCells' in body ? { wrapCells: body.wrapCells as boolean } : {}),
    // 세로 구분선(VL-1) — 위와 같은 규칙
    ...('showVerticalLines' in body ? { showVerticalLines: body.showVerticalLines as boolean } : {}),
    // 지도 레이아웃(MP-2) — 바꿀 키만. 장소 속성이 이 표의 것인지는 명령이 본다.
    ...('map' in body ? { map: body.map as Partial<MapLayout> } : {}),
    // 캘린더 레이아웃(2g-1) — 바꿀 키만. 날짜 속성이 이 표의 것인지는 명령이 본다.
    ...('calendar' in body ? { calendar: body.calendar as CalendarLayoutPatch } : {}),
    // 타임라인 레이아웃(TL-1) — 바꿀 키만. 날짜 속성이 이 표의 것인지는 명령이 본다.
    ...('timeline' in body ? { timeline: body.timeline as Partial<TimelineLayout> } : {}),
    // 조건부 색(RC-1) — 규칙 목록 전체. 모양 · 조건은 명령이 본다(틀리면 invalid_layout · invalid_filter)
    ...('rowColors' in body ? { rowColors: body.rowColors } : {}),
    // 행을 여는 방식(8n-1 · F-02-20) — 값은 명령이 본다(틀리면 invalid_layout)
    ...('openPagesIn' in body ? { openPagesIn: body.openPagesIn as OpenPagesIn } : {}),
    // 하위 항목의 표시 범위(P-1) — 값은 명령이 본다(틀리면 invalid_layout)
    ...('subItemFilterScope' in body ? { subItemFilterScope: body.subItemFilterScope as SubItemFilterScope } : {}),
    // 하위 항목의 표시 방식(P-3) — 값은 명령이 본다(틀리면 invalid_layout)
    ...('subItemDisplay' in body ? { subItemDisplay: body.subItemDisplay as SubItemDisplay } : {}),
  })

  if (!updated.ok) {
    return Response.json(
      { error: updated.reason, ...(updated.issues ? { issues: updated.issues } : {}) },
      { status: viewFailureStatus(updated.reason) },
    )
  }
  return Response.json({ ok: true, view: updated.value })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, viewId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const removed = await deleteView(session.ctx, viewId)
  if (!removed.ok) {
    return Response.json({ error: removed.reason }, { status: viewFailureStatus(removed.reason) })
  }
  return Response.json({ ok: true })
}
