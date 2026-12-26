/**
 * 행의 레이아웃 — PUT `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout` (잔여 묶음 8f-2 · F-16-03 · F-16-07)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 행의 레이아웃 ⑤ · 16 F-16-12 *"PUT 전체 교체 1개면 충분하다(모듈 단위 PATCH 를 만들면
 *       순서 병합 문제가 생긴다)"*
 *
 * 편집 모드의 초안을 한 번에 적용한다. 본문 `{ version, order, hidden, hideEmpty?, pinned?, settings?, main?, panel? }`:
 *
 *   version  초안을 시작할 때 읽은 버전(머리가 없으면 `'0'`). 다르면 409 `layout_conflict` — `currentVersion` 과 함께
 *   order    속성 묶음의 속성들 — 원하는 순서. 일부여도 된다(받지 않은 속성은 제자리)
 *   hidden   숨길 속성 — 여기 없는 속성은 보인다
 *   hideEmpty 비었을 때만 숨길 속성(HE-1) — 없으면 그대로(다른 목록이 가져간 것만 빠진다)
 *   pinned   제목 아래에 고정할 속성 — 원하는 순서(3a-1 · F-16-02). 없으면 그대로. 15개를 넘으면 400 `too_many_pinned`
 *   settings 페이지 설정 — 준 칸만 바꾼다(3b-1 · F-16-09 · F-16-10 · `page-settings.ts`). 값이 틀리면 400 `invalid_layout`
 *   main     본문 영역의 줄 — 속성 id 와 속성 묶음(`property_group`, 꼭 하나)(3c-1 · F-16-04). 없으면 그대로
 *   panel    상세 패널의 속성(3c-1 · F-16-05). 없으면 그대로. 관계형이 있으면 400 `panel_type`
 *
 * 한 속성은 한 자리다 — 목록끼리 겹치면 400 `invalid_layout`.
 *
 * 권한은 주인 데이터베이스의 `edit_structure` 이고, 잠긴 데이터베이스는 409 다(`layout.ts`).
 *
 * GET — 레이아웃 읽기(3e-1 · 16 F-16-12 *"GET /data_sources/{id}/layout"*). 원본 데이터베이스를 볼 수 있어야 한다. `{ layout, undo }` —
 * `undo.available` 은 직전 버전으로 되돌릴 수 있는가(`POST …/layout/undo`).
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { applyRecordLayout, getRecordLayout } from '@/lib/database/layout'
import { failureResponse, layoutFailureStatus } from '@/lib/database/http'
import { MAX_PROPERTIES_PER_DATA_SOURCE } from '@/lib/database/property'
import { parsePageSettings } from '@/lib/database/page-settings'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/layout'>

/** 속성 id 목록 — 문자열 배열이고 한 소스의 속성 상한(+ `extra` — 본문 줄의 속성 묶음 자리)을 넘지 않는다. 아니면 null. */
const propertyIds = (value: unknown, extra = 0): string[] | null =>
  Array.isArray(value) && value.length <= MAX_PROPERTIES_PER_DATA_SOURCE + extra && value.every((v) => typeof v === 'string')
    ? (value as string[])
    : null

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const got = await getRecordLayout(session.ctx, dataSourceId)
  if (!got.ok) return Response.json({ error: 'not_found' }, { status: 404 })
  return Response.json({ ok: true, layout: got.value.layout, undo: got.value.undo })
}

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as {
    version?: unknown
    order?: unknown
    hidden?: unknown
    hideEmpty?: unknown
    pinned?: unknown
    settings?: unknown
    main?: unknown
    panel?: unknown
  }
  const order = propertyIds(body.order)
  const hidden = propertyIds(body.hidden)
  const hideEmpty = body.hideEmpty === undefined ? undefined : propertyIds(body.hideEmpty)
  const pinned = body.pinned === undefined ? undefined : propertyIds(body.pinned)
  const settings = body.settings === undefined ? undefined : parsePageSettings(body.settings)
  // 본문 줄은 속성 묶음 자리 하나가 더 있다
  const main = body.main === undefined ? undefined : propertyIds(body.main, 1)
  const panel = body.panel === undefined ? undefined : propertyIds(body.panel)
  if (
    typeof body.version !== 'string' ||
    !/^\d{1,19}$/.test(body.version) ||
    order === null ||
    hidden === null ||
    hideEmpty === null ||
    pinned === null ||
    settings === null ||
    main === null ||
    panel === null
  ) {
    return Response.json({ error: 'invalid_layout' }, { status: 400 })
  }

  const applied = await applyRecordLayout(session.ctx, dataSourceId, {
    expectedVersion: body.version,
    order,
    hidden,
    ...(hideEmpty === undefined ? {} : { hideEmpty }),
    ...(pinned === undefined ? {} : { pinned }),
    ...(settings === undefined ? {} : { settings }),
    ...(main === undefined ? {} : { main }),
    ...(panel === undefined ? {} : { panel }),
  })
  if (!applied.ok) return failureResponse(layoutFailureStatus(applied.reason), applied)
  return Response.json({ ok: true, layout: applied.value.layout, changed: applied.value.changed })
}
