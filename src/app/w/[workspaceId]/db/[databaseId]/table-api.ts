/**
 * 표 화면이 부르는 API — 요청 모양과 **실패 문구**를 한 곳에 둔다.
 *
 * 서버의 거부 코드(`lib/database/http.ts`)를 사람의 말로 바꾸는 곳이 여기 하나다.
 * 컴포넌트마다 문구를 두면 같은 거부가 화면마다 다르게 읽힌다.
 *
 * 이 파일은 던지지 않는다. 네트워크가 끊겨도 `{ ok: false, message }` 다 — 호출자가
 * try/catch 를 빠뜨려 낙관적으로 칠한 칸이 되돌아가지 않는 경로를 만들지 않는다.
 */

import type { CardCovers } from '@/lib/database/gallery-covers'
import type { OpenPagesIn } from '@/lib/database/open-pages'
import type { SubItemDisplay, SubItemFilterScope } from '@/lib/database/sub-item-scope'
import type { FilterNode, SortKey } from '@/lib/database/filter'
import type { GroupBy } from '@/lib/database/group'
import type { CalculationResult } from '@/lib/database/calculations'
import type { GalleryLayout } from '@/lib/database/gallery'
import type { CalendarLayoutPatch } from '@/lib/database/calendar'
import type { TimelineLayout } from '@/lib/database/timeline'
import type { ChartLayout } from '@/lib/database/chart'
import type { MapLayout } from '@/lib/database/map'
import type { RowJson } from '@/lib/database/http'
import type { TemplateRepeatBriefJson } from '@/lib/database/repeat-summary'
import type { PageIcon } from '@/lib/block/page-icon'
import type { DatabaseListItem } from '@/lib/database/database'
import type { PropertySummary, SchemaSnapshot } from '@/lib/database/property'
import type { AutoMetaType, CellValue, MvpPropertyType, OptionColor, SelectOption, StatusGroupKind } from '@/lib/database/property-types'
import type { RowCell } from '@/lib/database/row'
import type { RollupFunction, RollupPage } from '@/lib/database/rollup-functions'
import type { MvpViewType, ViewSummary } from '@/lib/database/view'
import type { ViewColumn } from '@/lib/database/view-columns'
import type { Calculations } from '@/lib/database/calculate'
import type { PropertyDependents } from '@/lib/database/property-dependents'
import type { PageSettings } from '@/lib/database/page-settings'
import type { DateReminderJson } from '@/lib/database/reminder'
import type { VerificationCell } from '@/lib/database/verification-cell'
import type { TriggerCondition, TriggerMode } from '@/lib/automation/trigger-judge'
import { MAX_PINNED_PROPERTIES } from '@/lib/database/limits'
import { parseDelta, type DeltaJson } from '@/lib/database/delta-merge'
import { VIEW_ORIGIN_HEADER, viewOrigin } from '@/lib/database/view-origin'

export type ApiResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

type ErrorBody = {
  error?: string
  issues?: { message?: string }[]
  /** 수식이 틀린 자리와 이유(2i-2) — 몇 번째 글자인지 함께 말한다. */
  formulaError?: { message?: string; start?: number }
} | null

const JSON_HEADERS = { 'content-type': 'application/json' }

export function messageOf(status: number, body: ErrorBody): string {
  // 값의 계약 위반은 서버가 필드별로 이유를 준다. 그것이 가장 구체적이다.
  const issue = body?.issues?.[0]?.message
  if (issue) return issue
  // 수식(2i-3a) — 서버가 식을 읽고 틀린 자리를 준다. 글자는 1부터 센다(사람의 셈).
  const formula = body?.formulaError
  if (formula?.message) return typeof formula.start === 'number' ? `${formula.message} (${formula.start + 1}번째 글자)` : formula.message
  switch (body?.error) {
    case 'forbidden':
      return '이 표를 고칠 권한이 없습니다.'
    // 잠금(7f-2) — 데이터베이스가 잠겼으면 구조를, 행 페이지가 잠겼으면 그 행의 값을 고칠 수 없다.
    case 'locked':
      return '잠겨 있어 고칠 수 없습니다. 잠금을 풀어야 합니다.'
    case 'not_found':
      return '찾을 수 없습니다. 그사이 지워졌을 수 있습니다.'
    // 속성 · 옵션(10n-6) 이름이 같은 자리에서 겹친다 — 둘 다 이 말이다
    case 'duplicate_name':
      return '같은 이름이 이미 있습니다.'
    case 'invalid_name':
      return '이름을 확인하세요.'
    case 'too_many_properties':
      return '속성을 더 만들 수 없습니다.'
    case 'version_conflict':
    case 'schema_conflict':
      return '다른 곳에서 먼저 바뀌었습니다. 새로고침하세요.'
    case 'readonly_property':
      return '읽기 전용 속성입니다.'
    case 'invalid_filter':
      return '필터를 확인하세요.'
    case 'invalid_sorts':
      return '정렬을 확인하세요.'
    case 'invalid_width':
      return '컬럼 폭은 40~2000px 사이여야 합니다.'
    case 'title_required':
      return '제목 속성은 숨길 수 없습니다.'
    case 'title_immutable':
      return '제목 속성은 지울 수 없습니다.'
    // ── 보드 (4b) ──
    case 'group_required':
      return '보드에는 그룹 기준이 필요합니다. 선택 · 상태 · 체크박스 속성을 먼저 만드세요.'
    // ── 캘린더 (2g-2) ──
    case 'date_required':
      return '캘린더에는 날짜 속성이 필요합니다. 날짜 속성을 먼저 만드세요.'
    case 'not_grouped':
      return '이 보드의 그룹 속성이 지워졌습니다. 그룹 기준을 다시 고르세요.'
    case 'invalid_group':
      return '그룹 설정을 확인하세요.'
    // 옵션 순서(OP-1) — 상태 옵션은 같은 그룹 안에서만 옮긴다
    case 'invalid_position':
      return '그 자리로는 옮길 수 없습니다. 상태 옵션은 같은 그룹 안에서만 옮길 수 있습니다.'
    case 'invalid_config':
      return '속성 설정을 확인하세요.'
    // ── 열 집계 (2d-2) ──
    case 'invalid_calculation':
      return '이 열에서 고를 수 없는 계산입니다.'
    // ── 타입 바꾸기 (2c-2) ──
    case 'unsupported_type':
      return '이 유형으로는 바꿀 수 없습니다.'
    case 'too_large':
      return '칸이 많아 한 번에 바꿀 수 없습니다.'
    // ── 고유 ID (2a-1) ──
    case 'unique_id_exists':
      return 'ID 속성은 표에 하나만 둘 수 있습니다.'
    // ── 검증 속성 (VF-1) ──
    case 'plan_required':
      return '검증 속성은 Business 이상 요금제에서 쓸 수 있습니다.'
    case 'verification_exists':
      return '검증 속성은 표에 하나만 둘 수 있습니다.'
    case 'owner_linked':
      return '검증 속성이 가리키는 소유자 속성입니다. 검증 속성을 먼저 지우세요.'
    // ── 하위 항목 (2b-1) ──
    case 'managed_property':
      return '하위 항목 속성은 따로 지울 수 없습니다. 하위 항목을 끄세요.'
    // ── relation (5b-2) ──
    case 'invalid_target':
      return '대상 표를 찾을 수 없습니다. 그사이 지워졌거나 볼 수 없는 표입니다.'
    case 'unknown_property':
      return '이 속성을 찾을 수 없습니다. 그사이 지워졌을 수 있습니다.'
    case 'unsupported_type':
      return '지원하지 않는 뷰 종류입니다.'
    case 'invalid_value':
      return '요청 값을 확인하세요.'
    // ── 행 차례 (10n-60) ──
    case 'sorted':
      return '정렬이 걸린 뷰에서는 행을 끌어 옮길 수 없습니다. 정렬을 지우면 손으로 둔 차례가 돌아옵니다.'
    // ── 템플릿 (6c) ──
    case 'too_many':
      return '템플릿을 더 만들 수 없습니다.'
    case 'too_large':
      return '템플릿이 한 번에 복제할 수 있는 크기를 넘습니다.'
    case 'too_deep':
      return '템플릿의 하위 페이지가 깊이 상한을 넘습니다.'
    case 'invalid_template':
      return '기본 템플릿으로 지정할 수 없습니다. 그사이 지워졌을 수 있습니다.'
    // ── 데이터 소스 (8e-3a) · 뷰 지우기 (8e-3b) ──
    case 'last_source':
      return '마지막 데이터 소스는 휴지통에 넣거나 뗄 수 없습니다.'
    // ── 연결된 데이터베이스 (2l-3) ──
    case 'already_attached':
      return '이미 이 데이터베이스에 붙어 있는 데이터 소스입니다.'
    case 'owned_source':
      return '이 데이터베이스의 소스는 뗄 수 없습니다. 휴지통으로 보내세요.'
    case 'last_view':
      return '이 데이터 소스를 보는 마지막 뷰입니다. 소스와 함께 휴지통으로 보내야 합니다.'
    // ── 행의 레이아웃 (8f-2) ──
    case 'layout_conflict':
      return '다른 사람이 먼저 레이아웃을 바꿨습니다. 새로고침한 뒤 다시 하세요.'
    case 'invalid_layout':
      return '레이아웃을 확인하세요. 제목 속성은 숨기거나 고정할 수 없고, 고정한 속성은 숨길 수 없습니다.'
    case 'panel_type':
      return '관계형 속성은 상세 패널에 놓을 수 없습니다.'
    case 'no_undo':
      return '되돌릴 직전 레이아웃이 없습니다. 그사이 누가 되돌렸을 수 있습니다.'
    case 'too_many_pinned':
      return `제목 아래에는 속성을 ${MAX_PINNED_PROPERTIES}개까지 고정할 수 있습니다.`
    // ── 수식 (2i-3a) ──
    case 'invalid_formula':
      return '수식을 확인하세요.'
    case 'formula_cycle':
      return '수식이 돌고 돌아 자기 자신을 읽습니다. 다른 속성을 읽게 고치세요.'
    case 'formula_too_deep':
      return '수식이 수식을 읽는 깊이가 15단을 넘습니다.'
    // ── 리마인더 (4c-3) ──
    case 'no_date':
      return '날짜를 먼저 넣어야 알림을 걸 수 있습니다.'
    case 'not_date':
      return '날짜 속성에만 알림을 걸 수 있습니다.'
    case 'invalid_lead':
      return '이 날짜에는 고를 수 없는 알림입니다.'
    case 'invalid_time_zone':
      return '이 기기의 시간대를 알 수 없어 알림을 걸지 못했습니다.'
  }
  return status >= 500 ? '서버에서 처리하지 못했습니다.' : '처리하지 못했습니다.'
}

async function call<T>(url: string, init: RequestInit, pick: (body: Record<string, unknown>) => T): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, init)
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) return { ok: false, message: messageOf(res.status, body as ErrorBody) }
    return { ok: true, value: pick(body ?? {}) }
  } catch {
    // ⚠ 본문의 저장 큐(F-05-04)는 여기 없다. 끊겼다고 **말한다** — 조용히 사라지지 않는다.
    return { ok: false, message: '연결에 실패했습니다. 바뀐 내용이 저장되지 않았습니다.' }
  }
}

const base = (workspaceId: string) => `/api/workspaces/${workspaceId}`

/** 사람 칸의 고르개 후보(6g-2) — 게스트에게는 빈 목록이다. */
export type PersonCandidateJson = { readonly id: string; readonly name: string; readonly guest: boolean; readonly avatarUrl?: string | null }

export function searchPeople(workspaceId: string, q: string): Promise<ApiResult<PersonCandidateJson[]>> {
  return call(`${base(workspaceId)}/people?q=${encodeURIComponent(q)}`, {}, (body) => (body.people as PersonCandidateJson[]) ?? [])
}

/** 칸에 든 사람의 이름(6g-2) — 활동 중인 사람만. 떠난 사람은 지도에 없다. */
export function loadPeopleNames(workspaceId: string, ids: readonly string[]): Promise<ApiResult<Record<string, string>>> {
  return call(`${base(workspaceId)}/people?ids=${ids.map(encodeURIComponent).join(',')}`, {}, (body) => (body.names as Record<string, string>) ?? {})
}

/** 만든 · 고친 사람 칸의 이름표(PT-3) — 모든 id 에 답이 있다(게스트에게는 "멤버"). */
export function loadAutoMetaLabels(workspaceId: string, ids: readonly string[]): Promise<ApiResult<Record<string, string>>> {
  return call(`${base(workspaceId)}/people?meta=1&ids=${ids.map(encodeURIComponent).join(',')}`, {}, (body) => (body.names as Record<string, string>) ?? {})
}

/** 뷰 탭을 옮긴다 — 이 뷰를 `before` 앞에(null 이면 맨 뒤) · 10n-18. 답은 옮긴 뒤의 탭 순서(id 들). */
export function moveViewTab(workspaceId: string, viewId: string, before: string | null): Promise<ApiResult<readonly string[]>> {
  return call(
    `${base(workspaceId)}/views/${viewId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ position: { before } }) },
    (body) => (Array.isArray(body.order) ? (body.order as string[]) : []),
  )
}

/** 행의 차례를 바꾼다 — 이 행을 `before` 앞에(null 이면 맨 뒤) · 10n-60(서버는 10n-59 `moveViewRow`). */
export function moveTableRow(workspaceId: string, viewId: string, rowId: string, before: string | null): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/rows`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ rowId, beforeRowId: before }) },
    () => null,
  )
}

export function updateCell(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  value: CellValue,
): Promise<ApiResult<RowJson>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ cells: [{ propertyId, value }] }) },
    (body) => body.row as RowJson,
  )
}

/**
 * 셀 하나를 고치고 "아직 이 뷰에 서는가" 를 함께 받는다(10n-16 · 정본 §3.6 [보강] 고친 카드가 뷰의 조건 밖으로 나가면) — 보드 · 갤러리 ·
 * 캘린더가 쓴다(카드가 곧 빠지는 화면). `inView` 를 모르면(서버가 판정하지 못했다) null — 화면은 아무 말도 하지 않는다.
 */
export function updateCellInView(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  value: CellValue,
  view: { readonly id: string; readonly search?: string | null },
): Promise<ApiResult<{ readonly row: RowJson; readonly inView: boolean | null }>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}`,
    {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ cells: [{ propertyId, value }], view: { id: view.id, search: view.search ?? null } }),
    },
    (body) => ({ row: body.row as RowJson, inView: typeof body.inView === 'boolean' ? body.inView : null }),
  )
}

/**
 * 사람 칸에 더하고 뺀다(정본 [보강] 사람 속성 ⑫) — 서버가 행을 잠근 채 지금 값에 적용한다. 그사이 다른 사람이 더한 사람도 남는다.
 * 답은 합친 행이다.
 */
export function changePeople(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  change: { readonly add: readonly string[]; readonly remove: readonly string[] },
): Promise<ApiResult<RowJson>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ peopleChanges: [{ propertyId, ...change }] }) },
    (body) => body.row as RowJson,
  )
}

/** 행을 만든다. `cells` 는 미리 채울 값 — 보드 열의 `+` 가 그룹 값을 넣는다(F-04-03). */
/** 빈 행(또는 셀을 채운 행)을 만든다. `parent` 를 주면 그 행 밑의 하위 항목이다(2b-2b — 만들기와 연결이 한 트랜잭션). */
export function createRow(
  workspaceId: string,
  viewId: string,
  cells: readonly RowCell[] = [],
  options: { readonly parent?: string } = {},
): Promise<ApiResult<RowJson>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/rows`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ cells, ...(options.parent === undefined ? {} : { parent: options.parent }) }) },
    (body) => body.row as RowJson,
  )
}

/** 만든 행과, 템플릿에서 옮기지 못한 것의 개수. 빈 행이면 둘 다 0 이다. */
export type CreatedRow = { row: RowJson; skippedPages: number; skippedLinks: number }

/**
 * 행을 만든다 — **빈 행이든 템플릿 행이든 같은 요청이다**(`templateId` 한 칸만 다르다 · 서버 라우트가 그렇다).
 *
 * `New ▾` 가 부른다. 템플릿을 주면 서버가 그 행을 복제해 만들고(6c-2) `cells` 는 템플릿의 값을 **덮는다** —
 * 보드 열에서 만들면 그 열의 값이 이긴다(08 F-08-03 의 엣지 케이스).
 */
export function createRowFrom(
  workspaceId: string,
  viewId: string,
  input: { readonly templateId: string | null; readonly cells?: readonly RowCell[] },
): Promise<ApiResult<CreatedRow>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/rows`,
    {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        cells: input.cells ?? [],
        ...(input.templateId === null ? {} : { templateId: input.templateId }),
      }),
    },
    (body) => ({
      row: body.row as RowJson,
      // 빈 행의 응답에는 이 둘이 없다. 숫자가 아니면 0 으로 읽는다 — 문구 쪽도 `> 0` 으로만 묻는다(`new-row.ts`).
      skippedPages: Number(body.skippedPages ?? 0),
      skippedLinks: Number(body.skippedLinks ?? 0),
    }),
  )
}

/** 행을 복제한다(DR-1 · 표의 `Mod+D`) — 사본은 같은 표의 원본 바로 뒤 행이다. 빠진 것의 개수는 템플릿으로 만든 행과 같은 모양이다. */
export function duplicateRow(workspaceId: string, rowId: string): Promise<ApiResult<CreatedRow>> {
  return call(`${base(workspaceId)}/rows/${rowId}/duplicate`, { method: 'POST' }, (body) => ({
    row: body.row as RowJson,
    skippedPages: Number(body.skippedPages ?? 0),
    skippedLinks: Number(body.skippedLinks ?? 0),
  }))
}

/** 행을 휴지통으로 보낸다(RW-1 · 서버는 `trashRow` — 행의 하위 페이지도 함께, TR-2). */
export function trashRow(workspaceId: string, rowId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/rows/${rowId}`, { method: 'DELETE' }, () => null)
}

/** 방금 휴지통으로 보낸 행을 되살린다(RW-1 "되돌리기") — 휴지통 화면의 복원과 같은 길이다(`restorePage`). */
export function restoreRow(workspaceId: string, rowId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/pages/${rowId}/trash`, { method: 'DELETE' }, () => null)
}

export type RowPage = {
  rows: RowJson[]
  hasMore: boolean
  nextCursor: string | null
  /** 갤러리의 카드 미리보기(2f-2) — 행 id → 이미지 주소. 갤러리가 아니면 비어 있다. */
  covers?: CardCovers
  /** 첫 페이지에만 — 열 집계(2d-1)와 뷰의 컬럼 전부. 표 변경 알림(2k-2)이 다시 읽을 때 집계를 바꾸고 컬럼이 바뀌었는지 본다. */
  calculations?: Calculations
  columns?: ViewColumn[]
}

/**
 * 뷰의 다음 페이지. `parent` 를 주면 그 행의 하위 항목(자식)을 읽는다(2b-2 — 하위 항목이 켜진 표 · 목록만 · 아니면 400).
 * `cursor` 가 null 이면 첫 페이지다.
 */
export function loadRows(
  workspaceId: string,
  viewId: string,
  cursor: string | null,
  parent?: string,
  /** 뷰 검색어(2e-2) — 첫 페이지를 읽은 검색어를 다음 페이지에도 싣는다. */
  search?: string | null,
): Promise<ApiResult<RowPage>> {
  const query = new URLSearchParams()
  if (cursor !== null) query.set('cursor', cursor)
  if (parent !== undefined) query.set('parent', parent)
  if (search) query.set('q', search)
  return call(
    `${base(workspaceId)}/views/${viewId}/rows?${query.toString()}`,
    { method: 'GET' },
    (body) => ({
      rows: body.rows as RowJson[],
      hasMore: body.hasMore === true,
      nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null,
      ...(typeof body.covers === 'object' && body.covers !== null ? { covers: body.covers as CardCovers } : {}),
      ...(typeof body.calculations === 'object' && body.calculations !== null ? { calculations: body.calculations as Calculations } : {}),
      ...(Array.isArray(body.columns) ? { columns: body.columns as ViewColumn[] } : {}),
    }),
  )
}

/**
 * 표의 델타(RT-2 · `…/changes/delta`) — 커서(`after`) 뒤로 바뀐 행만, 이 뷰의 눈으로. 자리(`place`)를 늘 묻는다. `page` 는 화면이 "더 보기"로
 * 이어 읽을 커서(목록을 끝까지 들고 있으면 null). 모양이 틀린 응답은 `null`(부르는 쪽은 다시 읽는다 — `parseDelta`).
 */
export function loadDelta(
  workspaceId: string,
  dataSourceId: string,
  viewId: string,
  after: string,
  options: {
    readonly search?: string | null
    readonly page?: string | null
    readonly calculations?: boolean
    /** 그룹 안의 자리(RT-5 — 보드 · 그룹 표) — 그룹마다의 "더 보기" 커서와 함께. 주면 평평한 자리(`place`) 대신 묻는다. */
    readonly pages?: Readonly<Record<string, string>>
    /** 새로 선 카드의 미리보기(갤러리 — RT-5). */
    readonly covers?: boolean
  } = {},
): Promise<ApiResult<DeltaJson | null>> {
  const query = new URLSearchParams({ after, view: viewId, ...(options.pages === undefined ? { place: '1' } : { group: '1' }) })
  if (options.search) query.set('q', options.search)
  if (options.page) query.set('page', options.page)
  if (options.pages !== undefined && Object.keys(options.pages).length > 0) query.set('pages', JSON.stringify(options.pages))
  if (options.calculations === true) query.set('calc', '1')
  if (options.covers === true) query.set('covers', '1')
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/changes/delta?${query}`, { method: 'GET', cache: 'no-store' }, parseDelta)
}

// ── 보드 (4b) ──────────────────────────────────────────────────────────

/** 보드 한 열의 다음 페이지 — 그룹별 독립 커서(F-04-15). `cursor` 가 null 이면 첫 페이지다. */
export function loadGroupRows(
  workspaceId: string,
  viewId: string,
  groupKey: string,
  cursor: string | null,
  search?: string | null,
  /** 하위 그룹(B-4b)의 칸 — 가로줄 키(`''` 도 키다). 없으면 열 전체. */
  sub?: string | null,
): Promise<ApiResult<RowPage>> {
  const query = new URLSearchParams({ group: groupKey })
  if (sub !== undefined && sub !== null) query.set('sub', sub)
  if (cursor !== null) query.set('cursor', cursor)
  if (search) query.set('q', search)
  return call(`${base(workspaceId)}/views/${viewId}/groups?${query}`, { method: 'GET' }, (body) => ({
    rows: body.rows as RowJson[],
    hasMore: body.hasMore === true,
    nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null,
    // 덩이의 열 집계(G-2d) — 표 뷰의 첫 페이지에만 온다
    ...(typeof body.calculations === 'object' && body.calculations !== null ? { calculations: body.calculations as Calculations } : {}),
    // 갤러리 덩이의 카드 미리보기(G-3a) — 그 페이지의 것
    ...(typeof body.covers === 'object' && body.covers !== null ? { covers: body.covers as CardCovers } : {}),
  }))
}

/** 캘린더의 날짜 없는 행(C-2) — 머리의 "날짜 없음 N개" 가 여는 목록. `cursor` 가 null 이면 첫 페이지. */
export function loadUndatedRows(workspaceId: string, viewId: string, cursor: string | null, search?: string | null): Promise<ApiResult<RowPage>> {
  const query = new URLSearchParams()
  if (cursor !== null) query.set('cursor', cursor)
  if (search) query.set('q', search)
  return call(`${base(workspaceId)}/views/${viewId}/calendar/undated?${query}`, { method: 'GET' }, (body) => ({
    rows: body.rows as RowJson[],
    hasMore: body.hasMore === true,
    nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null,
  }))
}

/** 보드 그룹 머리의 계산만 다시 받는다(2d-3 · F-04-16) — 카드를 옮기거나 만든 뒤. 그룹 키 → 값(계산이 없으면 비어 있다). */
export function loadGroupCalculations(
  workspaceId: string,
  viewId: string,
  search?: string | null,
): Promise<ApiResult<Readonly<Record<string, CalculationResult>>>> {
  const query = new URLSearchParams({ calculations: '1' })
  if (search) query.set('q', search)
  return call(`${base(workspaceId)}/views/${viewId}/groups?${query}`, { method: 'GET' }, (body) =>
    typeof body.values === 'object' && body.values !== null ? (body.values as Record<string, CalculationResult>) : {},
  )
}

export type MoveResult = {
  readonly row: RowJson
  readonly groupKey: string
  readonly positioned: boolean
  /** 옮긴 카드가 아직 이 보드에 서는가(10n-15) — 거짓이면 화면이 안내한다. 모르면(옛 서버) 참으로 본다. */
  readonly inView: boolean
}

/**
 * 카드 이동 — **요청 하나**다. 셀 값과 열 안 자리를 서버가 한 트랜잭션으로 쓴다(마스터 문서 §5.2 4번 · §3.3-148).
 * 셀 PATCH 와 자리 저장을 따로 부르지 않는다.
 */
export function moveCard(
  workspaceId: string,
  viewId: string,
  input: {
    readonly rowId: string
    readonly groupKey: string
    readonly beforeRowId: string | null
    /** 화면이 쓰는 뷰 검색어 — 서버가 "아직 이 보드에 서는가" 를 물을 때 넣는다(10n-15). */
    readonly search?: string | null
    /** 덩이 안의 차례만(표의 그룹 G-2b) — 그 행이 그사이 다른 그룹 값이 됐으면 셀을 쓰지 않고 거부된다. */
    readonly within?: boolean
    /** 하위 그룹(B-4b)의 가로줄 — 그 칸으로. 주지 않으면 그 행의 지금 가로줄. */
    readonly subGroupKey?: string
    /** 끈 열(다중 선택 PT-1b) — 행이 여러 열에 서므로 어느 열의 값을 뺄지. */
    readonly fromGroupKey?: string
  },
): Promise<ApiResult<MoveResult>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/groups`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'move', ...input }) },
    (body) => ({
      row: body.row as RowJson,
      groupKey: body.groupKey as string,
      positioned: body.positioned === true,
      inView: body.inView !== false,
    }),
  )
}

// ── relation (5b-1) ────────────────────────────────────────────────────

/** 연결된 행들의 제목 · 아이콘(8c-3a). 첫 화면의 것은 서버 렌더가 준다 — 이것은 그 뒤에 온 행("더 보기" · 새 행)의 몫이다. */
export function loadRelationLabels(
  workspaceId: string,
  ids: readonly string[],
): Promise<ApiResult<{ labels: Record<string, string | null>; icons: Record<string, PageIcon> }>> {
  return call(
    `${base(workspaceId)}/relation-labels`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) },
    (body) => ({
      labels: (body.labels ?? {}) as Record<string, string | null>,
      icons: (body.icons ?? {}) as Record<string, PageIcon>,
    }),
  )
}

export type RelatedRow = { readonly id: string; readonly title: string; readonly icon: PageIcon | null }

export type RelationPage = {
  readonly items: readonly RelatedRow[]
  readonly total: number
  /** 대상 표를 볼 수 없어 제목을 받지 못한 개수. */
  readonly hidden: number
  readonly hasMore: boolean
  /** 다음 페이지의 커서 — 없으면 null(10n-40 · 편집기의 "더 보기"). */
  readonly nextCursor: string | null
}

/** 한 칸의 연결을 제목과 함께 — 행 고르기 팝오버의 위쪽. 권한 · 휴지통은 서버가 걸렀다. `cursor` 면 그 다음 페이지(10n-40). */
export function readRelation(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  cursor: string | null = null,
): Promise<ApiResult<RelationPage>> {
  const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`
  return call(`${base(workspaceId)}/rows/${rowId}/relations/${encodeURIComponent(propertyId)}${query}`, { method: 'GET' }, (body) => ({
    items: (body.items ?? []) as RelatedRow[],
    total: typeof body.total === 'number' ? body.total : 0,
    hidden: typeof body.hidden === 'number' ? body.hidden : 0,
    hasMore: body.hasMore === true,
    nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null,
  }))
}

/** 이 칸에 더할 수 있는 행을 제목으로 찾는다. 이미 연결된 행은 서버가 뺀다. */
export function searchCandidates(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  query: string,
): Promise<ApiResult<RelatedRow[]>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}/relations/${encodeURIComponent(propertyId)}/candidates?q=${encodeURIComponent(query)}`,
    { method: 'GET' },
    (body) => (body.items ?? []) as RelatedRow[],
  )
}

/** 필터 값으로 고를 행을 제목으로 찾는다(10n-45) — 행이 없는 자리라 그 표의 relation 속성으로 묻는다. 이어진 것을 빼지 않는다. */
export function searchFilterRows(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  query: string,
): Promise<ApiResult<RelatedRow[]>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/relations/${encodeURIComponent(propertyId)}/candidates?q=${encodeURIComponent(query)}`,
    { method: 'GET' },
    (body) => (body.items ?? []) as RelatedRow[],
  )
}

/**
 * 연결을 더하고 뺀다 — **"이 목록으로 바꿔라"는 없다**(값이 집합이라 통째로 덮으면 동시에 더한 남의 연결이 사라진다 ·
 * `relation.ts` 머리말). 답은 바뀐 행이다(캐시의 relation 칸이 갱신돼 있다).
 */
export function linkRows(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  /** `clear` 는 보이는 연결을 모두 뺀다(10n-38 · 표의 Delete). */
  change: { readonly add?: readonly string[]; readonly remove?: readonly string[]; readonly clear?: boolean },
): Promise<ApiResult<RowJson>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}/relations/${encodeURIComponent(propertyId)}`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(change) },
    (body) => body.row as RowJson,
  )
}

/** 이 칸에서 새 행을 만들며 잇는다(10n-41 · 행 고르기의 "+ 새로 만들기") — 답은 바뀐 이 행과 새로 만든 행. */
export function createLinkedRow(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  title: string,
): Promise<ApiResult<{ readonly row: RowJson; readonly created: RowJson }>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}/relations/${encodeURIComponent(propertyId)}/create`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ title }) },
    (body) => ({ row: body.row as RowJson, created: body.created as RowJson }),
  )
}

/** 볼 수 있는 데이터베이스 — relation 의 대상을 고를 때. */
export function listDatabases(workspaceId: string, query = ''): Promise<ApiResult<DatabaseListItem[]>> {
  // 이름으로 거르기(L-2 · N-1) — 목록에는 상한이 있어 데이터베이스가 많으면 찾는 것이 목록 밖에 있다
  const q = query.trim()
  return call(`${base(workspaceId)}/databases${q === '' ? '' : `?q=${encodeURIComponent(q)}`}`, { method: 'GET' }, (body) => (body.databases ?? []) as DatabaseListItem[])
}

export type AddRelationInput = {
  readonly name: string
  readonly targetDataSourceId: string
  readonly twoWay?: { readonly name: string }
  readonly limit?: 'one'
}

/**
 * relation 프로퍼티를 만든다. 돌려주는 것은 **이 표에 새로 생긴 프로퍼티들**이다 — 하나, 또는 같은 표에 양방향이면 둘.
 *
 * 스키마를 통째로 받아 "처음 보는 것"을 고르지 않는다. 표가 들고 있는 컬럼은 **보이는 것뿐**이라, 그렇게 고르면 감춰 둔
 * 속성이 새 컬럼인 척 붙는다. 서버가 만든 id(`property` · `syncedPropertyId`)로 집는다. 다른 표에 생긴 역방향은 이 표의
 * 스키마에 없으므로 자연히 빠진다.
 */
export function addRelation(
  workspaceId: string,
  dataSourceId: string,
  input: AddRelationInput,
): Promise<ApiResult<PropertySummary[]>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/relations`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    (body) => {
      const schema = body.schema as SchemaSnapshot
      const created = [(body.property as PropertySummary | undefined)?.id, body.syncedPropertyId as string | null]
      return schema.properties.filter((p) => created.includes(p.id))
    },
  )
}

// ── rollup (5c-2) ────────────────────────────────────────────────────

/**
 * 표의 스키마. **대상 표의 것도 읽는다** — rollup 폼이 "무엇을 모을까"를 고르게 하려면 그 표의 프로퍼티 목록이 필요하다.
 * 볼 수 없는 표면 없는 것과 같은 답이다.
 */
export function readProperties(workspaceId: string, dataSourceId: string): Promise<ApiResult<readonly PropertySummary[]>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties`,
    { method: 'GET' },
    (body) => (body.schema as SchemaSnapshot).properties,
  )
}

/** 그 표의 구조를 고칠 수 있나(10n-49) — 관계형 폼이 "반대쪽에도 표시"를 미리 끈다. 볼 수 없는 표면 실패(그 표를 알려 주지 않는다). */
export function canEditStructureOf(workspaceId: string, dataSourceId: string): Promise<ApiResult<boolean>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/properties`, { method: 'GET' }, (body) => body.canEditStructure === true)
}

export type AddRollupInput = {
  readonly name: string
  readonly relationPropertyId: string
  readonly targetPropertyId: string
  readonly function: RollupFunction
}

/** rollup 프로퍼티를 만든다. relation 과 달리 늘 하나다(반대쪽에 생기는 것이 없다). */
export function addRollup(
  workspaceId: string,
  dataSourceId: string,
  input: AddRollupInput,
): Promise<ApiResult<PropertySummary>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/rollups`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    (body) => body.property as PropertySummary,
  )
}

/**
 * 이 행들의 rollup 칸을 계산해 받는다. 읽기인데 POST 인 이유는 `relation-labels` 와 같다 — id 목록이 길다.
 *
 * 답은 **묻는 사람의 것**이다(볼 수 없는 행을 집계에서 뺀 결과). 공유 캐시에 넣지 않는다.
 */
export function rollupValues(
  workspaceId: string,
  dataSourceId: string,
  rowIds: readonly string[],
): Promise<ApiResult<RollupPage>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/rollup-values`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ rowIds }) },
    (body) => ({ columns: body.columns as RollupPage['columns'], values: body.values as RollupPage['values'] }),
  )
}

/**
 * 뷰를 만든다. 보드인데 `groupBy` 가 없으면 서버가 첫 select 를 고르고, 고를 것이 없으면 `group_required` 다.
 * `dataSourceId` 는 볼 소스다(8e-2) — 없으면 서버가 부착 순서의 첫째를 고른다.
 */
export function createView(
  workspaceId: string,
  databaseId: string,
  input: { readonly name?: string; readonly type: MvpViewType; readonly groupBy?: GroupBy; readonly dataSourceId?: string },
): Promise<ApiResult<ViewSummary>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/views`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    (body) => body.view as ViewSummary,
  )
}

/** 뷰를 지운다(8e-3b). 그 소스의 마지막 뷰면 서버가 `last_view` 로 거부한다 — 그때는 소스와 함께 휴지통으로 보낸다(`trashDataSource`). */
export function deleteView(workspaceId: string, viewId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/views/${viewId}`, { method: 'DELETE' }, () => null)
}

// ── 데이터 소스 (8e-2 · F-04-23) ──────────────────────────────────────

/** 데이터 소스를 더한다 — 함께 태어난 뷰의 id 를 준다(화면이 그 탭으로 옮긴다). 이름은 서버의 기본값이다. */
export function addDataSource(workspaceId: string, databaseId: string): Promise<ApiResult<{ dataSourceId: string; viewId: string }>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/data-sources`,
    { method: 'POST', headers: JSON_HEADERS, body: '{}' },
    (body) => ({ dataSourceId: (body.dataSource as { id: string }).id, viewId: body.viewId as string }),
  )
}

/** 데이터 소스를 휴지통으로 — 그 소스의 항목이 함께 간다(8e-3a). 마지막 소스면 `last_source` 다. */
export function trashDataSource(workspaceId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/trash`, { method: 'POST' }, () => null)
}

/** 다른 데이터베이스의 소스를 붙인다(2l-3 · F-04-13) — 함께 태어난 뷰의 id 를 준다(화면이 그 탭으로 옮긴다). */
export function attachLinkedSource(
  workspaceId: string,
  databaseId: string,
  dataSourceId: string,
): Promise<ApiResult<{ viewId: string }>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/linked-sources`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ dataSourceId }) },
    (body) => ({ viewId: body.viewId as string }),
  )
}

/** 붙인 소스를 뗀다 — 그 소스를 보는 뷰가 함께 사라진다(원본은 그대로). 이 데이터베이스의 소스면 `owned_source` 다. */
export function detachLinkedSource(workspaceId: string, databaseId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/databases/${databaseId}/linked-sources/${dataSourceId}`, { method: 'DELETE' }, () => null)
}

export function renameDataSource(workspaceId: string, dataSourceId: string, name: string): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ name }) },
    () => null,
  )
}

export function addColumn(
  workspaceId: string,
  dataSourceId: string,
  name: string,
  type: MvpPropertyType | AutoMetaType | 'unique_id' | 'button' | 'verification',
  /** 고유 ID 의 접두사(2a-2). 비우면 보내지 않는다 — 서버가 옛 접두사를 그대로 둔다. */
  prefix?: string,
): Promise<ApiResult<PropertySummary>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties`,
    {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ name, type, ...(prefix !== undefined && prefix.trim() !== '' ? { prefix } : {}) }),
    },
    (body) => body.property as PropertySummary,
  )
}

// ── 버튼 속성 (자동화 5a-3 · F-03-15) ──

/** 실행 기록 — 상태와 단계마다의 결과(서버 `automation/engine.ts` 의 `RunOutcome`). */
export type ButtonRun = {
  readonly runId: string
  readonly status: 'success' | 'partial' | 'failed'
  readonly steps: readonly { readonly index: number; readonly type: string; readonly status: string; readonly reason?: string; readonly pageId?: string }[]
  readonly duplicate: boolean
}

/** 버튼을 누른다 — 누를 때마다 새 멱등 키(정본 ⑤ ⑩). 거절은 서버의 까닭 코드를 그대로 준다(화면이 한 줄로 바꾼다). */
export async function pressButton(
  workspaceId: string,
  rowId: string,
  propertyId: string,
): Promise<{ readonly ok: true; readonly run: ButtonRun } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await fetch(`${base(workspaceId)}/rows/${rowId}/buttons/${propertyId}`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
    })
    const body = (await res.json().catch(() => null)) as { run?: ButtonRun; error?: string } | null
    if (!res.ok || body?.run === undefined) return { ok: false, error: body?.error ?? 'failed' }
    return { ok: true, run: body.run }
  } catch {
    return { ok: false, error: 'network' }
  }
}

/** 버튼의 액션(서버가 저장한 모양 그대로 — 편집기가 고칠 수 있는 것만 고치고 나머지는 그대로 다시 보낸다). */
export type ButtonActionJson = { readonly type: string; readonly config: Record<string, unknown> }

export function readButtonActions(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
): Promise<ApiResult<ButtonState>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`, { method: 'GET' }, buttonStateOf)
}

/** 버튼의 액션 · 켜짐 · 꺼진 까닭(웹훅이 실패로 멈췄으면 `webhook_failed` — 5c-3b). */
export type ButtonState = { readonly actions: readonly ButtonActionJson[]; readonly enabled: boolean; readonly disabledReason: string | null }
const buttonStateOf = (body: Record<string, unknown>): ButtonState => ({
  actions: (body.actions ?? []) as ButtonActionJson[],
  enabled: body.enabled !== false,
  disabledReason: typeof body.disabledReason === 'string' ? body.disabledReason : null,
})

/** 버튼을 켜거나 끈다 — 켜면 꺼진 까닭이 지워진다(5c-3b). */
export function setButtonEnabled(workspaceId: string, dataSourceId: string, propertyId: string, enabled: boolean): Promise<ApiResult<ButtonState>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) },
    buttonStateOf,
  )
}

/** 액션을 통째로 바꾼다. 틀린 액션은 몇 번째 · 무엇이 틀렸는지 말한다. */
export async function saveButtonActions(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  actions: readonly ButtonActionJson[],
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  try {
    const res = await fetch(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ actions }),
    })
    if (res.ok) return { ok: true }
    const body = (await res.json().catch(() => null)) as (ErrorBody & { problem?: string; index?: number }) | null
    if (body?.error === 'invalid_action') {
      // 단추 문구는 실패했을 때만 받는다(BD-4)
      const { buttonActionProblemMessage } = await import('./button-messages')
      return { ok: false, message: buttonActionProblemMessage(body.problem, body.index) }
    }
    return { ok: false, message: messageOf(res.status, body) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 버튼 설정이 저장되지 않았습니다.' }
  }
}

/** 수식 속성을 만든다(2i-3a · F-03-12). 식은 사람이 쓴 그대로 — 서버가 읽고 틀리면 자리를 준다. */
export function addFormula(
  workspaceId: string,
  dataSourceId: string,
  name: string,
  expression: string,
): Promise<ApiResult<PropertySummary>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name, type: 'formula', expression }) },
    (body) => body.property as PropertySummary,
  )
}

/** 이 속성을 읽는 수식 · 롤업(2j-1 · F-03-13) — 지우거나 유형을 바꾸기 전에 알린다. 다른 표의 롤업은 볼 수 있을 때만 이름이 있다. */
export function propertyDependents(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
): Promise<ApiResult<PropertyDependents>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/dependents`,
    { method: 'GET' },
    (body) => ({ dependents: body.dependents as PropertyDependents['dependents'], hidden: body.hidden as number }),
  )
}

/** 수식의 식을 고친다(2i-3b). 서버가 식을 읽고 · 표의 수식 그래프를 다시 본다(고리 · 깊이). */
export function updateFormula(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  expression: string,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ expression }) },
    () => null,
  )
}

/** 개인 설정 요청의 머리 — 이 탭의 id(RT-3). 나의 다른 탭은 신호를 받아 따라오고 이 탭은 버린다(저장 뒤 스스로 다시 그린다). */
const originHeaders = (): Record<string, string> => ({ [VIEW_ORIGIN_HEADER]: viewOrigin() })

/** 나에게만 적용하는 필터 · 정렬을 건다(2h-2 · F-04-17) — 볼 수 있으면 된다. `filter: null` 은 "필터 없음"(공유 필터를 끈다). */
export function setPersonalView(
  workspaceId: string,
  viewId: string,
  patch: { readonly filter?: FilterNode | null; readonly sorts?: readonly SortKey[] },
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/personal`,
    { method: 'PATCH', headers: { ...JSON_HEADERS, ...originHeaders() }, body: JSON.stringify(patch) },
    () => null,
  )
}

/** 나의 필터 · 정렬을 버리고 공유 것으로(2h-2). */
export function resetPersonalView(workspaceId: string, viewId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/views/${viewId}/personal`, { method: 'DELETE', headers: originHeaders() }, () => null)
}

/** 나의 필터 · 정렬을 모두에게 저장한다(2h-2 · Save for everyone) — 구조 권한. */
export function publishPersonalView(workspaceId: string, viewId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/views/${viewId}/personal`, { method: 'POST', headers: originHeaders() }, () => null)
}

/** 지운 속성의 조건을 뺀 알림을 띄웠다 — 다시 띄우지 않는다(RT-3 · F-05-16). */
export function ackViewNotices(workspaceId: string, viewId: string, ids: readonly string[]): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/notices`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) },
    () => null,
  )
}

/** 이 뷰에서 이 열의 집계 함수를 바꾼다(2d-2 · F-04-16). `null` 이면 지운다. 타입이 고를 수 없는 함수는 서버가 거부한다. */
export function setColumnCalculation(
  workspaceId: string,
  viewId: string,
  propertyId: string,
  calculation: string | null,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ calculation }) },
    () => null,
  )
}

/** 하위 항목을 켠다(2b-2 · 이미 켜져 있으면 그대로 성공). 같은 표의 relation 짝이 생긴다. */
export function enableSubItems(workspaceId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/sub-items`, { method: 'POST' }, () => null)
}

/** 하위 항목을 끈다 — 짝은 일반 relation 으로 남는다(연결은 그대로). */
export function disableSubItems(workspaceId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/sub-items`, { method: 'DELETE' }, () => null)
}

/** 종속 관계를 켠다 · 끈다(2b-3) — 같은 표의 "선행 작업" · "후행 작업" 짝. 끄면 일반 relation 으로 남는다. */
export function setDependencies(workspaceId: string, dataSourceId: string, on: boolean): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/dependencies`, { method: on ? 'POST' : 'DELETE' }, () => null)
}

/** 타입 바꾸기의 답 — 바뀌었다 · 값이 사라지는 칸이 있어 확인이 필요하다(개수) · 실패(사람이 읽을 이유). */
export type ConvertColumnResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly lost: number }
  | { readonly ok: false; readonly lost?: undefined; readonly message: string }

/**
 * 속성의 타입을 바꾼다(2c-2 · 서버 2c-1). 값이 사라지는 칸이 있으면 서버가 개수와 함께 거부한다(`lossy_conversion`) — 화면은 그 개수로
 * 묻고 `confirmLoss` 를 실어 다시 부른다. `call` 이 실패 본문을 감추므로 따로 둔다.
 */
export async function convertColumn(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  type: string,
  confirmLoss: boolean,
): Promise<ConvertColumnResult> {
  try {
    const res = await fetch(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/convert`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type, confirmLoss }),
    })
    const body = (await res.json().catch(() => null)) as (ErrorBody & { lost?: unknown }) | null
    if (res.ok) return { ok: true }
    if (body?.error === 'lossy_conversion' && typeof body.lost === 'number') return { ok: false, lost: body.lost }
    return { ok: false, message: messageOf(res.status, body) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 바뀐 내용이 저장되지 않았습니다.' }
  }
}

/** rollup 의 계산(함수)을 바꾼다(10n-31 · 정본 [보강] rollup v1 — 고치기). 대상 타입이 고를 수 없는 함수면 거부된다. */
export function updateRollup(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  /** 보낸 것만 바뀐다 — 계산 바꾸기(10n-31)는 계산만, 관계 · 대상 바꾸기(10n-39)는 셋 다. */
  change: { readonly function?: string; readonly relationPropertyId?: string; readonly targetPropertyId?: string },
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/rollups/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(change) },
    () => null,
  )
}

/** 고유 ID 의 접두사를 바꾼다(2a-2). 빈 글자는 "접두사 없음"이다. 모양은 서버가 판정한다(`normalizeUniqueIdPrefix`). */
export function setUniqueIdPrefix(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  prefix: string,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ prefix: prefix.trim() === '' ? null : prefix }) },
    () => null,
  )
}

/** status 의 기본 옵션(새 행의 초깃값)을 바꾼다(10n-21 · 정본 [보강] 옵션 고치기 · 지우기 ⑨). 그 속성의 옵션이 아니면 거부된다. */
export function setStatusDefault(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ defaultOptionId: optionId }) },
    () => null,
  )
}

/** 옵션을 만든다. status 면 그룹을 줄 수 있다(10n-22 — 없으면 서버가 할 일에). 같은 이름이면 서버가 기존 옵션을 준다(수렴). */
export function addOption(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  name: string,
  group?: StatusGroupKind,
): Promise<ApiResult<SelectOption>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/options`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(group === undefined ? { name } : { name, group }) },
    (body) => body.option as SelectOption,
  )
}

const optionPath = (workspaceId: string, dataSourceId: string, propertyId: string, optionId: string) =>
  `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/options/${optionId}`

/** 옵션의 이름 · 색 · (status 면) 그룹을 바꾼다(10n-6 · 10n-20 · 정본 [보강] 옵션 고치기 · 지우기 ① · ⑧). 겹치는 이름은 거부된다. */
export function updateOption(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
  change: { readonly name?: string; readonly color?: OptionColor; readonly group?: StatusGroupKind },
): Promise<ApiResult<SelectOption>> {
  return call(
    optionPath(workspaceId, dataSourceId, propertyId, optionId),
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(change) },
    (body) => body.option as SelectOption,
  )
}

/** 옵션을 기준 옵션의 앞 · 뒤로 옮긴다(OP-1 · 정본 §3.5 [보강 OP-1]). status 는 같은 그룹 안에서만 — 아니면 거부된다. */
export function moveOptionTo(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
  place: { readonly beforeOptionId: string } | { readonly afterOptionId: string },
): Promise<ApiResult<null>> {
  return call(
    `${optionPath(workspaceId, dataSourceId, propertyId, optionId)}/move`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(place) },
    () => null,
  )
}

/** 그 옵션을 쓰는 살아 있는 행 수 — 지우기 전에 묻는다(②). */
export function optionUsage(workspaceId: string, dataSourceId: string, propertyId: string, optionId: string): Promise<ApiResult<number>> {
  return call(optionPath(workspaceId, dataSourceId, propertyId, optionId), { method: 'GET' }, (body) => Number(body.rows ?? 0))
}

/** 옵션을 지운다 — 그 옵션을 쓰던 셀은 서버가 같은 트랜잭션에서 비운다(②). status 의 기본이었으면 새 기본을 준다(④). */
export function deleteOption(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<ApiResult<{ readonly clearedCells: number; readonly defaultOptionId?: string | null }>> {
  return call(optionPath(workspaceId, dataSourceId, propertyId, optionId), { method: 'DELETE' }, (body) => ({
    clearedCells: Number(body.clearedCells ?? 0),
    ...(body.defaultOptionId !== undefined ? { defaultOptionId: body.defaultOptionId as string | null } : {}),
  }))
}

/**
 * 뷰의 필터 · 정렬 · 종류 · 그룹을 저장한다. **보낸 키만** 바뀐다 — `filter: null` 은 "필터를 없애라",
 * 키가 없으면 "그대로 둬라"다(`PATCH /views` 라우트가 `'filter' in body` 로 가른다). `groupBy` 도 같다.
 */
export function updateView(
  workspaceId: string,
  viewId: string,
  patch: {
    /** 뷰 이름 — 대시보드의 위젯 이름(DB-3)도 이 명령이다. */
    readonly name?: string
    readonly type?: MvpViewType
    readonly filter?: FilterNode | null
    readonly sorts?: readonly SortKey[]
    readonly groupBy?: GroupBy | null
    /** 하위 그룹(B-4c · 보드의 가로줄). `null` 이 "없애라"다. */
    readonly subGroupBy?: GroupBy | null
    /** 이 뷰의 기본 템플릿(F-08-03). `null` 이 "빈 항목으로 돌려라"다. */
    readonly defaultTemplateId?: string | null
    /** 갤러리 레이아웃의 바꿀 키만(2f-2). */
    readonly gallery?: Partial<GalleryLayout>
    /** 차트 레이아웃의 바꿀 키만(CH-2). */
    readonly chart?: Partial<ChartLayout>
    /** 표의 고정 경계(FZ-1) — 이 속성의 자리까지 고정 · `null` 이 풀기. */
    readonly frozenUptoPropertyId?: string | null
    /** 지도 레이아웃의 바꿀 키만(MP-2). */
    readonly map?: Partial<MapLayout>
    /** 캘린더 레이아웃의 바꿀 키만(2g-2). */
    readonly calendar?: CalendarLayoutPatch
    /** 타임라인 레이아웃의 바꿀 키만(TL-2). */
    readonly timeline?: Partial<TimelineLayout>
    /** 행을 여는 방식(8n-2 · F-02-20). */
    readonly openPagesIn?: OpenPagesIn
    /** 하위 항목의 표시 범위(P-2 · 정본 §3.5 [보강 P-1]) — 필터를 거는 층. */
    readonly subItemFilterScope?: SubItemFilterScope
    /** 하위 항목의 표시 방식(P-3) — 토글로 중첩 · 평평한 목록. */
    readonly subItemDisplay?: SubItemDisplay
  },
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(patch) },
    () => null,
  )
}

/** 컬럼 하나를 보이거나 숨긴다 — 불변식 V1: 컬럼 하나가 주소다. */
export function setColumnVisible(
  workspaceId: string,
  viewId: string,
  propertyId: string,
  visible: boolean,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ visible }) },
    () => null,
  )
}

/** 이 뷰에서 이 열의 폭(px)을 바꾼다(CW-1). `null` 이면 자동 폭. 범위 밖은 서버가 `invalid_width` 로 거부한다. */
export function setColumnWidth(
  workspaceId: string,
  viewId: string,
  propertyId: string,
  width: number | null,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ width }) },
    () => null,
  )
}

/** 이 뷰에서 이 열의 줄바꿈을 켜고 끈다(CW-1). */
export function setColumnWrap(
  workspaceId: string,
  viewId: string,
  propertyId: string,
  wrap: boolean,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ wrap }) },
    () => null,
  )
}

/** 이 뷰에서 컬럼을 `beforeId` 앞으로 옮긴다(CW-1 · `null` 이면 맨 뒤). 숨긴 컬럼 사이의 자리는 서버가 계산한다. */
export function moveColumn(
  workspaceId: string,
  viewId: string,
  propertyId: string,
  beforeId: string | null,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ beforeId }) },
    () => null,
  )
}

/** relation 의 "하나만" 제한을 켜고 끈다(10n-42) — 켜도 이미 여럿이 이어진 칸은 그대로다. */
export function setRelationLimit(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  limit: 'one' | 'none',
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/relations/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ limit }) },
    () => null,
  )
}

export function renameColumn(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  name: string,
): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ name }) },
    () => null,
  )
}

/** 속성을 지운다 — soft delete 다. 셀 값은 서버에 남는다(`deleteProperty` 머리말). */
export function deleteColumn(workspaceId: string, dataSourceId: string, propertyId: string): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}`,
    { method: 'DELETE' },
    () => null,
  )
}

export function renameDatabase(workspaceId: string, databaseId: string, name: string): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ name }) },
    () => null,
  )
}

// ── 템플릿 (6c-3 · F-08-02) ───────────────────────────────────────────

/** `repeat` — 반복이 걸렸으면 그 규칙과 멈춘 까닭(RP-2 · 목록의 🔁 · 요약). 없으면 null. */
export type TemplateJson = { id: string; title: string; icon: PageIcon | null; lastEditedAt: string; repeat: TemplateRepeatBriefJson | null }

/** 이 표의 템플릿. `view` 만 있으면 읽는다 — 고를 수 있어야 `New ▾` 가 쓸모 있다. */
export function listTemplates(workspaceId: string, dataSourceId: string): Promise<ApiResult<TemplateJson[]>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/templates`,
    { method: 'GET' },
    (body) => body.templates as TemplateJson[],
  )
}

/** 빈 템플릿을 만든다. 채우는 것은 템플릿 편집 화면이다. */
export function createTemplate(
  workspaceId: string,
  dataSourceId: string,
  title: string,
): Promise<ApiResult<TemplateJson>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/templates`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ title }) },
    (body) => body.template as TemplateJson,
  )
}

/** 템플릿을 휴지통으로. 행 라우트로는 버릴 수 없다 — 템플릿의 길은 하나다. */
export function deleteTemplate(workspaceId: string, templateId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/templates/${templateId}`, { method: 'DELETE' }, () => null)
}

// ── 행의 레이아웃 (8f-2 · F-16-03 · F-16-01) ─────────────────────────

/**
 * 편집 모드의 초안을 한 번에 적용한다 — 고정 · 숨김 · 순서를 함께(전체 교체). `version` 은 초안을 시작할 때 읽은 것이다(머리가 없으면 `'0'`).
 * 남이 먼저 적용했으면 `layout_conflict` 로 거부된다(부분 병합 없음).
 */
/** 직전 레이아웃으로 되돌린다(3e-2 · F-16-12) — 지금 보고 있는 버전을 보낸다. 되돌릴 것이 없으면 `no_undo`. */
export function undoLayout(
  workspaceId: string,
  dataSourceId: string,
  version: string,
): Promise<ApiResult<{ changed: boolean; version: string }>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/layout/undo`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ version }) },
    (body) => ({ changed: body.changed === true, version: String((body.layout as { version?: unknown } | undefined)?.version ?? '') }),
  )
}

/** 레이아웃의 지금 버전(3e-2) — 열린 행 페이지가 표 변경 알림을 받으면 묻는다(바뀌었을 때만 다시 그린다). */
export function layoutVersion(workspaceId: string, dataSourceId: string): Promise<ApiResult<string>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/layout`, { method: 'GET' }, (body) =>
    String((body.layout as { version?: unknown } | undefined)?.version ?? ''),
  )
}

export function applyLayout(
  workspaceId: string,
  dataSourceId: string,
  draft: {
    readonly version: string
    readonly order: readonly string[]
    readonly hidden: readonly string[]
    /** 제목 아래에 고정할 속성 — 원하는 순서(3a-2). */
    readonly pinned: readonly string[]
    /** 페이지 설정(3b-2) — 준 칸만 바뀐다. */
    readonly settings?: PageSettings
    /** 본문 줄 — 속성 id 와 속성 묶음(`property_group`)(3c-2). */
    readonly main?: readonly string[]
    /** 상세 패널의 속성(3c-2). */
    readonly panel?: readonly string[]
  },
): Promise<ApiResult<{ changed: boolean; version: string }>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/layout`,
    { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(draft) },
    (body) => ({ changed: body.changed === true, version: String((body.layout as { version?: unknown } | undefined)?.version ?? '') }),
  )
}

// ── 리마인더 (4c-3 · F-11-10) ─────────────────────────────────────────

/** 행 → 속성 → 리마인더. */
export type ReminderMap = Readonly<Record<string, Readonly<Record<string, DateReminderJson>>>>

/** 보이는 행들의 리마인더 — 그 표를 볼 수 있으면 누구나(리마인더는 날짜 값의 일부다 · 정본 ⑨). */
export function loadReminders(workspaceId: string, dataSourceId: string, rowIds: readonly string[]): Promise<ApiResult<ReminderMap>> {
  const rows = encodeURIComponent(rowIds.join(','))
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/reminders?rows=${rows}`, { method: 'GET' }, (body) => (body.reminders ?? {}) as ReminderMap)
}

/** 날짜 칸에 리마인더를 건다(이미 있으면 바꾼다) — 타임존은 보는 사람의 것(계정 설정 > 기기 · `useViewerTimeZone` · LR-2). */
export function setReminder(workspaceId: string, rowId: string, propertyId: string, leadMinutes: number, timeZone: string): Promise<ApiResult<DateReminderJson>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}/reminders/${encodeURIComponent(propertyId)}`,
    { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ leadMinutes, timeZone }) },
    (body) => body.reminder as DateReminderJson,
  )
}

/** 날짜 칸의 리마인더를 푼다. */
export function clearReminder(workspaceId: string, rowId: string, propertyId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/rows/${rowId}/reminders/${encodeURIComponent(propertyId)}`, { method: 'DELETE' }, () => null)
}

// ── DB automation (자동화 5b-3a · F-08-09) ──────────────────────────────

export type DbAutomationTriggerJson =
  | { readonly type: 'page_added' }
  | { readonly type: 'property_edited'; readonly propertyId: string; readonly condition: TriggerCondition | null }

export type DbAutomationJson = {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly disabledReason: string | null
  readonly createdBy: { readonly id: string; readonly name: string }
  readonly triggers: readonly DbAutomationTriggerJson[]
  /** 트리거 모드(DA-1) — 옛 응답에는 없다(`any`). */
  readonly triggerMode?: TriggerMode
  readonly actions: readonly ButtonActionJson[]
  readonly updatedAt: string
}

export type DbAutomationRunsJson = {
  readonly runs: readonly {
    readonly id: string
    readonly status: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly triggerPageId: string | null
    /** `pageId` — `add_page_to` 가 만든 행(10n-74 · 제목은 `titles` 에) · `deliveryId` — 웹훅 단계의 배달. */
    readonly steps: readonly { readonly index: number; readonly type: string; readonly status: string; readonly reason?: string; readonly pageId?: string; readonly deliveryId?: string }[]
  }[]
  /** 보는 사람의 권한으로 — 트리거된 행 · 만든 행(10n-74). 볼 수 없으면 null · 지워졌으면 키가 없다. */
  readonly titles: Readonly<Record<string, string | null>>
  /** 웹훅 단계의 배달 상태(5c-3b) — 단계의 `deliveryId` 로 찾는다. */
  readonly deliveries: Readonly<Record<string, { readonly status: string; readonly lastStatus: number | null }>>
}

const automationsUrl = (workspaceId: string, dataSourceId: string) => `${base(workspaceId)}/data-sources/${dataSourceId}/automations`

export function listDbAutomations(workspaceId: string, dataSourceId: string): Promise<ApiResult<readonly DbAutomationJson[]>> {
  return call(automationsUrl(workspaceId, dataSourceId), { method: 'GET' }, (body) => (body.automations ?? []) as DbAutomationJson[])
}

/** 켜고 끈다 — 켜면 꺼진 까닭이 지워진다. */
export function setDbAutomationEnabled(
  workspaceId: string,
  dataSourceId: string,
  automationId: string,
  enabled: boolean,
): Promise<ApiResult<DbAutomationJson>> {
  return call(
    `${automationsUrl(workspaceId, dataSourceId)}/${automationId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) },
    (body) => body.automation as DbAutomationJson,
  )
}

/** 만들기 · 고치기의 몸 — 켜짐은 목록의 스위치만 바꾼다(정본 화면 ② ⓐ). */
export type DbAutomationBody = {
  readonly name: string
  readonly triggers: readonly DbAutomationTriggerJson[]
  readonly triggerMode: TriggerMode
  readonly actions: readonly ButtonActionJson[]
}

/**
 * 만든다(`automationId` 가 null) 또는 고친다. 틀리면 몇 번째 트리거 · 액션의 무엇인지 말한다 — 액션은 버튼과 같은 말이다(정본 화면 ② ⓔ).
 */
export async function saveDbAutomation(
  workspaceId: string,
  dataSourceId: string,
  automationId: string | null,
  body: DbAutomationBody,
): Promise<ApiResult<DbAutomationJson>> {
  try {
    const res = await fetch(automationId === null ? automationsUrl(workspaceId, dataSourceId) : `${automationsUrl(workspaceId, dataSourceId)}/${automationId}`, {
      method: automationId === null ? 'POST' : 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => null)) as (ErrorBody & { automation?: DbAutomationJson; problem?: string; index?: number }) | null
    if (res.ok && json?.automation !== undefined) return { ok: true, value: json.automation }
    if (json?.error === 'invalid_action') {
      const { buttonActionProblemMessage } = await import('./button-messages')
      return { ok: false, message: buttonActionProblemMessage(json.problem, json.index) }
    }
    // 자동화 문구는 실패했을 때만 받는다(BD-2) — 표 화면 · 템플릿의 첫 JS 에서 뺀다(자동화 패널은 이미 받아 두었다)
    const { automationProblemMessage } = await import('./automation-messages')
    return { ok: false, message: automationProblemMessage(json?.error, json?.problem, json?.index) ?? messageOf(res.status, json) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 자동화가 저장되지 않았습니다.' }
  }
}

/** 웹훅 액션의 서명 키를 만든다(WH-1) — 있으면 다시 만든다. 키는 이 응답에서 한 번만 온다. */
export function createDbAutomationWebhookKey(
  workspaceId: string,
  dataSourceId: string,
  automationId: string,
  ref: string,
): Promise<ApiResult<{ readonly key: string; readonly signedAt: string }>> {
  return call(
    `${automationsUrl(workspaceId, dataSourceId)}/${automationId}/webhook-key`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ref }) },
    (body) => ({ key: String(body.key ?? ''), signedAt: String(body.signedAt ?? '') }),
  )
}

export function deleteDbAutomation(workspaceId: string, dataSourceId: string, automationId: string): Promise<ApiResult<null>> {
  return call(`${automationsUrl(workspaceId, dataSourceId)}/${automationId}`, { method: 'DELETE' }, () => null)
}

export function listDbAutomationRuns(workspaceId: string, dataSourceId: string, automationId: string): Promise<ApiResult<DbAutomationRunsJson>> {
  return call(`${automationsUrl(workspaceId, dataSourceId)}/${automationId}/runs`, { method: 'GET' }, (body) => ({
    runs: (body.runs ?? []) as DbAutomationRunsJson['runs'],
    titles: (body.titles ?? {}) as DbAutomationRunsJson['titles'],
    deliveries: (body.deliveries ?? {}) as DbAutomationRunsJson['deliveries'],
  }))
}

// ── 검증 속성 (VF-2 · F-03-23) ──

/** 행을 검증한다(다시 검증도) — `expiresAt` 은 ISO 글자 · null 이면 무기한. 답은 칸(만료 여부 포함). */
export function verifyRowCell(
  workspaceId: string,
  rowId: string,
  propertyId: string,
  expiresAt: string | null,
): Promise<ApiResult<VerificationCell>> {
  return call(
    `${base(workspaceId)}/rows/${rowId}/verification`,
    { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ propertyId, expiresAt }) },
    (body) => body.cell as VerificationCell,
  )
}

/** 검증을 푼다 — 칸이 지워진다(플랜을 묻지 않는다). */
export function unverifyRowCell(workspaceId: string, rowId: string, propertyId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/rows/${rowId}/verification?propertyId=${encodeURIComponent(propertyId)}`, { method: 'DELETE' }, () => null)
}
