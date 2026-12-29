/**
 * 늦게 오는 패널 · 뷰 탭 · 다른 보기만 부르는 API — `table-api.ts` 에서 떼었다(TB-1 의 번들 다이어트 · BD-8).
 *
 * 관계 · 사람 고르개, 리마인더 · 확인 메뉴, 행의 배치, 뷰 탭과 도구줄, 보드의 계산 · 달력과 타임라인의 "날짜 없음"이 부른다. 표의 본체
 * (`database-table.tsx`)가 부르는 함수는 `table-api.ts` 에 둔다 — 여기 것을 거기서 부르면 표 · 템플릿 화면의 첫 JS 로 되돌아온다.
 */

import type { FilterNode, SortKey } from '@/lib/database/filter'
import type { GroupBy } from '@/lib/database/group'
import type { CalculationResult } from '@/lib/database/calculations'
import type { ShowAs } from '@/lib/database/gauge'
import type { DateLook } from '@/lib/database/date-look'
import type { RowJson } from '@/lib/database/http'
import type { DatabaseListItem } from '@/lib/database/database'
import type { PropertySummary, SchemaSnapshot } from '@/lib/database/property-schema'
import type { MvpViewType } from '@/lib/database/view'
import type { ViewSummary } from '@/lib/database/view-read'
import type { PageSettings } from '@/lib/database/page-settings'
import type { DateReminderJson } from '@/lib/database/reminder'
import type { VerificationCell } from '@/lib/database/verification-cell'
import { JSON_HEADERS, call, base, originHeaders, type ApiResult, type PersonCandidateJson, type RowPage, type RelatedRow, type RelationPage, type TemplateJson } from './table-api'

export function searchPeople(workspaceId: string, q: string): Promise<ApiResult<PersonCandidateJson[]>> {
  return call(`${base(workspaceId)}/people?q=${encodeURIComponent(q)}`, {}, (body) => (body.people as PersonCandidateJson[]) ?? [])
}

/** 뷰 탭을 옮긴다 — 이 뷰를 `before` 앞에(null 이면 맨 뒤) · 10n-18. 답은 옮긴 뒤의 탭 순서(id 들). */
export function moveViewTab(workspaceId: string, viewId: string, before: string | null): Promise<ApiResult<readonly string[]>> {
  return call(
    `${base(workspaceId)}/views/${viewId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ position: { before } }) },
    (body) => (Array.isArray(body.order) ? (body.order as string[]) : []),
  )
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

/**
 * 뷰를 만든다. 보드인데 `groupBy` 가 없으면 서버가 첫 select 를 고르고, 고를 것이 없으면 `group_required` 다.
 * `dataSourceId` 는 볼 소스다(8e-2) — 없으면 서버가 부착 순서의 첫째를 고른다.
 */
export function createView(
  workspaceId: string,
  databaseId: string,
  input: {
    readonly name?: string
    readonly type: MvpViewType
    readonly groupBy?: GroupBy
    readonly dataSourceId?: string
    /** 나만 보는 뷰로(OV-1 · OV-2) — 볼 수 있으면 만든다(잠겨도) · 20개까지(`too_many_views`). 없으면 모두의 뷰. */
    readonly personal?: boolean
  },
): Promise<ApiResult<ViewSummary>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/views`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    (body) => body.view as ViewSummary,
  )
}

/**
 * 뷰를 복제한다(OV-1 · OV-2) — `personal: true` 면 내가 보던 그대로(내 개인 필터 · 정렬까지) 내 나만 보는 뷰로(볼 수 있으면 된다 · 20개까지), 아니면 모두의 뷰로(구조를
 * 고칠 수 있는 사람 · 공유 값만). 폼 · 대시보드는 `unsupported_type`. 답은 새 뷰의 id.
 */
export function duplicateView(workspaceId: string, viewId: string, personal: boolean): Promise<ApiResult<{ readonly id: string }>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/duplicate`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ personal }) },
    (body) => ({ id: (body.view as { id: string }).id }),
  )
}

/** 내 나만 보는 뷰를 모두에게 보인다(OV-1 · OV-2) — 구조를 고칠 수 있고 잠기지 않았을 때만. **되돌릴 수 없다**(서버에 거꾸로 가는 길이 없다). */
export function shareView(workspaceId: string, viewId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/views/${viewId}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ personal: false }) }, () => null)
}

/** 뷰를 지운다(8e-3b). 그 소스의 마지막 뷰면 서버가 `last_view` 로 거부한다 — 그때는 소스와 함께 휴지통으로 보낸다(`trashDataSource`). */
export function deleteView(workspaceId: string, viewId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/views/${viewId}`, { method: 'DELETE' }, () => null)
}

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

/** 이 뷰에서 날짜 열의 표시 형식을 바꾼다(DF-1). 날짜가 아닌 열 · 모르는 이름은 서버가 거부한다. */
export function setColumnDateLook(workspaceId: string, viewId: string, propertyId: string, look: DateLook): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/columns/${encodeURIComponent(propertyId)}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(look) },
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

/** 막대 · 고리 설정을 바꾼다(NG-1). `null` 은 "숫자". 보일 수 없는 속성 · 틀린 값은 서버가 거부한다. */
export function setShowAs(workspaceId: string, dataSourceId: string, propertyId: string, showAs: ShowAs | null): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ showAs }) },
    () => null,
  )
}

/** 이 표의 템플릿. `view` 만 있으면 읽는다 — 고를 수 있어야 `New ▾` 가 쓸모 있다. */
export function listTemplates(workspaceId: string, dataSourceId: string): Promise<ApiResult<TemplateJson[]>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/templates`,
    { method: 'GET' },
    (body) => body.templates as TemplateJson[],
  )
}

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
    /** 비었을 때만 숨길 속성(HE-1). */
    readonly hideEmpty: readonly string[]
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
