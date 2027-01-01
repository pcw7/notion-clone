/**
 * 데이터베이스 API 의 HTTP 경계 — 거부 코드 매핑 · 요청 모양 검사 · 응답 모양
 *
 * `auth/route-session.ts` 와 같은 이유로 한 곳에 둔다. 라우트마다 매핑을 복사하면
 * 한 라우트만 `not_found` 를 403 으로 줘도 **그 라우트만** 표의 존재를 흘린다.
 *
 *   not_found  → 404   못 보는 경우를 포함한다(라이브러리가 이미 그렇게 돌려준다)
 *   forbidden  → 403   볼 수는 있다 — 그러니 존재는 이미 알고 있다
 *   상태 충돌  → 409   입력은 맞는데 지금 상태가 허락하지 않는다. 다시 읽으면 풀린다 · 잠겼다(`locked` — 7f-2 · 풀면 풀린다)
 *   입력 오류  → 400
 */

import type { PageIcon } from '../block/page-icon.ts'
import type { CalendarFailure } from './calendar-query.ts'
import type { DatabaseFailure } from './database.ts'
import type { DataSourceFailure } from './data-source.ts'
import type { LayoutFailure } from './layout.ts'
import type { LayoutTabFailure } from './layout-tab.ts'
import type { PropertyFailure } from './property-schema.ts'
import type { ConvertFailure } from './property-convert.ts'
import type { RowCell, RowFailure } from './row.ts'
import type { RelationFailure } from './relation.ts'
import type { GroupFailure } from './group.ts'
import type { TemplateFailure } from './template.ts'
import type { ViewFailure } from './view-read.ts'
import type { DashboardFailure } from './dashboard.ts'
import type { TreeMatch } from './query.ts'
import type { PropertyPlace } from './view.ts'

/** 새 속성의 자리(HM-1) — 모양이 틀리면 없는 것(맨 뒤)이다. 내부 라우트만 쓴다(공개 API 에는 열지 않는다). */
export function placeOf(raw: unknown): { place?: PropertyPlace } {
  if (typeof raw !== 'object' || raw === null) return {}
  const { viewId, propertyId, side } = raw as Record<string, unknown>
  if (typeof viewId !== 'string' || typeof propertyId !== 'string' || (side !== 'left' && side !== 'right')) return {}
  return { place: { viewId, propertyId, side } }
}

export function rowFailureStatus(reason: RowFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    case 'schema_conflict':
    case 'version_conflict':
    case 'locked':
      return 409
    // 날짜 자동 이동(TL-5) — 따라 옮길 행을 못 고친다 · 너무 많다. 입력이 아니라 지금 상태가 허락하지 않는다.
    case 'shift_forbidden':
      return 403
    case 'shift_too_large':
      return 409
    case 'unknown_property':
    case 'readonly_property':
    case 'invalid_value':
      return 400
  }
}

/** relation 연결의 거부(5a) — 연결 라우트와 하위 항목 `+`(2b-2b · 행 라우트)가 같은 답을 준다. */
export function relationFailureStatus(reason: RelationFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    // 잠긴 행 페이지(7f-2) — 입력은 맞는데 지금 상태가 허락하지 않는다.
    case 'locked':
    case 'shift_too_large':
      return 409
    case 'shift_forbidden':
      return 403
    case 'unknown_property':
    case 'readonly_property':
    case 'invalid_value':
      return 400
  }
}

export function groupFailureStatus(reason: GroupFailure): number {
  // 그룹이 없는 뷰에 보드 질의 · 카드 이동 — 입력이 아니라 뷰의 상태가 허락하지 않는다.
  if (reason === 'not_grouped') return 409
  if (reason === 'too_many_rows') return 400
  return rowFailureStatus(reason)
}

export function propertyFailureStatus(reason: PropertyFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    case 'duplicate_name':
    case 'schema_conflict':
    case 'too_many_properties':
    case 'locked':
    // ID 프로퍼티는 하나뿐이다(U1) — 입력이 아니라 지금 상태가 허락하지 않는다. 있는 것을 지우면 같은 요청이 통과한다.
    case 'unique_id_exists':
    // 하위 항목 짝(2b-1) — 지금 상태(기능이 켜져 있다)가 허락하지 않는다. 끄면 같은 요청이 통과한다.
    case 'managed_property':
    // 검증 속성(VF-1) — 표에 하나뿐 · 소유자 속성은 검증 속성을 지워야 지운다. 상태가 허락하지 않는 것이다.
    case 'verification_exists':
    case 'owner_linked':
    // AI 자동 채우기의 대상(AF-4) — 그 속성을 가진 자동 채우기를 끄거나 대상에서 빼면 같은 요청이 통과한다
    case 'target_taken':
      return 409
    // 요금제가 허락하지 않는다 — 올리면 같은 요청이 통과한다(`form.ts` 의 plan_required 와 같다)
    case 'plan_required':
      return 403
    case 'invalid_name':
    case 'invalid_color':
    case 'invalid_group':
    case 'invalid_position':
    case 'invalid_config':
    case 'invalid_target':
    case 'unsupported_type':
    case 'title_immutable':
    // 수식(2i-2) — 식이 틀렸다 · 순환 · 깊이는 입력의 문제다(식을 고치면 통과한다)
    case 'invalid_formula':
    case 'formula_cycle':
    case 'formula_too_deep':
      return 400
  }
}

/** 타입 바꾸기의 거부(2c-1). 손실 확인 · 상한은 입력이 아니라 지금 상태가 허락하지 않는 것이다 — 확인을 실으면 · 칸이 줄면 통과한다. */
export function convertFailureStatus(reason: ConvertFailure): number {
  if (reason === 'lossy_conversion' || reason === 'too_large') return 409
  return propertyFailureStatus(reason)
}

export function templateFailureStatus(reason: TemplateFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    // 상한은 입력이 아니라 **지금 상태**가 허락하지 않는 것이다 — 하나 지우면 같은 요청이 통과한다.
    // 복제 상한 · 깊이도 같다: 요청은 맞고 템플릿이 커졌을 뿐이다.
    case 'too_many':
    case 'too_large':
    case 'too_deep':
    case 'locked':
      return 409
    case 'invalid_value':
      return 400
  }
}

/** data source 명령의 거부(8e-1) — 빠짐없는 switch 다. */
export function dataSourceFailureStatus(reason: DataSourceFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    // 잠김 · 마지막 살아 있는 소스(8e-3a) — 입력이 아니라 지금 상태가 허락하지 않는다. 이미 붙었다 · 소유한 소스(2l-1)도 상태다.
    case 'locked':
    case 'last_source':
    case 'already_attached':
    case 'owned_source':
      return 409
    case 'invalid_name':
    case 'invalid_target':
      return 400
  }
}

export function layoutFailureStatus(reason: LayoutFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    // 잠김 · 남이 먼저 적용했다(8f-2) — 입력이 아니라 지금 상태가 허락하지 않는다. 다시 읽으면 풀린다.
    case 'locked':
    case 'layout_conflict':
    // 되돌릴 직전 버전이 없다(3e-1) — 지금 상태의 문제다
    case 'no_undo':
      return 409
    case 'invalid_layout':
    case 'too_many_pinned':
    case 'panel_type':
      return 400
  }
}

/** 관련 데이터베이스 탭(LT-1) — 잠김 · 남이 먼저 적용했다는 지금 상태의 문제(409) · 입력의 문제는 400. */
export function layoutTabFailureStatus(reason: LayoutTabFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    case 'locked':
    case 'layout_conflict':
    // 상한에 닿았다 — 지금 상태가 허락하지 않는다(탭을 지우면 풀린다)
    case 'too_many_tabs':
      return 409
    case 'invalid_tab':
    case 'relation_not_two_way':
    case 'invalid_filter':
    case 'invalid_sorts':
      return 400
  }
}

export function databaseFailureStatus(reason: DatabaseFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    case 'locked':
      return 409
    case 'invalid_name':
    case 'invalid_description':
    case 'invalid_icon':
    case 'invalid_shift_mode':
    case 'invalid_full_width':
    case 'invalid_inline':
    case 'not_in_page':
    case 'linked_only':
    case 'too_deep':
      return 400
  }
}

/**
 * 뷰 명령의 거부 — 빠짐없는 switch 다(7f-2). 전에는 뷰 라우트 셋이 저마다 `default: 400` 으로 매핑해, 새 거부(`locked`)가
 * **조용히 400 이 되었다** — 한 곳에 두고 새 코드가 생기면 컴파일이 멈추게 한다.
 */
export function viewFailureStatus(reason: ViewFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    // 규칙상 불가능한 요청(마지막 뷰) · 잠긴 데이터베이스 — 입력이 틀린 것이 아니라 지금 상태가 허락하지 않는다.
    case 'last_view':
    case 'locked':
    case 'too_many_views':
      return 409
    case 'invalid_name':
    case 'unsupported_type':
    case 'invalid_filter':
    case 'invalid_sorts':
    case 'invalid_width':
    case 'title_required':
    case 'invalid_group':
    case 'group_required':
    case 'invalid_template':
    case 'invalid_calculation':
    case 'invalid_date_format':
    case 'invalid_layout':
    case 'date_required':
    case 'invalid_position':
    case 'personal_view':
      return 400
  }
}

/** 대시보드 명령의 거부(DB-1) — 뷰의 것에 더해 판이 낡았다(`conflict` — 다시 읽으면 풀린다) · 자리가 없다(`full`)는 지금 상태가 허락하지 않는 409. */
export function dashboardFailureStatus(reason: DashboardFailure): number {
  return reason === 'conflict' || reason === 'full' ? 409 : viewFailureStatus(reason)
}

/** 캘린더 · 타임라인 행 읽기의 거부. */
export const CALENDAR_FAILURE_STATUS: Readonly<Record<CalendarFailure, number>> = {
  not_found: 404,
  not_calendar: 400,
  not_timeline: 400,
  no_date_property: 409,
  invalid_value: 400,
}

/** 본문은 선택이다 — 비었으면 버전 검사 없이, 있으면 `{ expectedVersion }` 을 읽는다. JSON 이 아니면 400. */
export async function expectedVersionOf(request: Request): Promise<{ ok: true; value: string | undefined } | { ok: false; response: Response }> {
  const text = await request.text()
  if (text.trim() === '') return { ok: true, value: undefined }
  try {
    const body = JSON.parse(text) as { expectedVersion?: unknown } | null
    return { ok: true, value: typeof body?.expectedVersion === 'string' ? body.expectedVersion : undefined }
  } catch {
    return { ok: false, response: Response.json({ error: 'invalid_body' }, { status: 400 }) }
  }
}

/** 실패 결과를 응답으로. 라이브러리가 준 `issues` · `currentVersion` 을 그대로 싣는다. */
export function failureResponse(
  status: number,
  failure: {
    readonly reason: string
    readonly issues?: readonly unknown[]
    readonly currentVersion?: string
    /** 수식이 틀린 자리와 이유(2i-2) — 편집기가 그 자리에 밑줄을 긋는다. */
    readonly formulaError?: unknown
  },
): Response {
  return Response.json(
    {
      error: failure.reason,
      ...(failure.issues ? { issues: failure.issues } : {}),
      ...(failure.currentVersion !== undefined ? { currentVersion: failure.currentVersion } : {}),
      ...(failure.formulaError !== undefined ? { formulaError: failure.formulaError } : {}),
    },
    { status },
  )
}

/** 한 요청이 쓸 수 있는 셀 수. 프로퍼티 상한(`MAX_PROPERTIES_PER_DATA_SOURCE`)과 같다. */
export const MAX_CELLS_PER_REQUEST = 500

/**
 * 셀 목록의 **모양**만 본다. 값의 계약은 보지 않는다.
 *
 * 값을 검사하려면 프로퍼티 타입을 알아야 하고, 타입은 권한 게이트를 지난 뒤에
 * 라이브러리가 읽는다(`prepareCells`). 여기서 먼저 보려고 타입을 읽으면 권한보다
 * 스키마 조회가 앞서게 된다.
 *
 * @returns 모양이 틀리면 `null`. `undefined` 는 빈 목록이다.
 */
export function parseCells(raw: unknown): RowCell[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > MAX_CELLS_PER_REQUEST) return null
  const cells: RowCell[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    const { propertyId, value } = item as Record<string, unknown>
    if (typeof propertyId !== 'string') return null
    cells.push({ propertyId, value: value as RowCell['value'] })
  }
  return cells
}

/**
 * 사람 칸의 더하기 · 빼기(`[{ propertyId, add?, remove? }]` · 정본 [보강] 사람 속성 ⑫). 여기서는 겉모양(객체의 배열 · 개수)만 —
 * id 의 모양 · 겹침은 명령이 본다(`checkPeopleChanges` — 어느 칸이 틀렸는지 말해 준다).
 */
export function parsePeopleChanges(raw: unknown): { propertyId: unknown; add?: unknown; remove?: unknown }[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > MAX_CELLS_PER_REQUEST) return null
  if (raw.some((item) => typeof item !== 'object' || item === null || Array.isArray(item))) return null
  return raw as { propertyId: unknown; add?: unknown; remove?: unknown }[]
}

export type RowJson = {
  readonly id: string
  readonly title: string
  /** 행 페이지의 아이콘(8c-3a) — 없으면 null(화면이 기본 글리프를 고른다). */
  readonly icon: PageIcon | null
  readonly properties: Readonly<Record<string, unknown>>
  /** 고유 ID 의 번호(2a-1 · `page.unique_seq`). 접두사는 컬럼에 있다. 없으면 null. */
  readonly uniqueSeq: number | null
  /** 만든 시각 · 만든 사람 · 마지막으로 고친 사람(PT-3) — 만든 · 고친 속성 칸의 값. 만든 사람이 없으면(익명 폼) null. */
  readonly createdAt: string
  readonly createdBy: string | null
  readonly lastEditedAt: string
  readonly lastEditedBy: string | null
  /** "API 로"(AC-4) — 만든 · 마지막 편집이 개인 토큰으로 왔으면 참(참일 때만 싣는다 · `row-origin.ts`). */
  readonly createdViaApi?: true
  readonly lastEditedViaApi?: true
  /** "AI 로 채움"(AF-1) — AI 자동 채우기가 쓴 칸의 속성 id(있을 때만 싣는다 · `row-origin.ts`). */
  readonly aiFilled?: readonly string[]
  /** 행 페이지가 잠겼다(LO-1) — 잠겼을 때만 싣는다. 화면이 자물쇠를 세우고 칸을 읽기 전용으로 그린다(서버 판정이 진실). */
  readonly locked?: true
  readonly version: string
  /** 하위 항목 트리의 맞춤(H-1 · P-1)이 걸린 읽기에서만 — 맥락 행인가 · 아래에 맞은 행이 있는가. 쓰기 응답에는 없다. */
  readonly treeMatch?: TreeMatch
}

/** 표가 그리는 행 한 줄. 읽기(`GET /rows`)와 쓰기 응답이 **같은 모양**이어야 화면이 그대로 갈아 끼운다. */
export function rowJson(row: {
  readonly id: string
  readonly title: string
  readonly icon: PageIcon | null
  readonly properties: Readonly<Record<string, unknown>>
  readonly uniqueSeq: number | null
  readonly createdAt: Date
  readonly createdBy: string | null
  readonly lastEditedAt: Date
  readonly lastEditedBy: string | null
  readonly createdViaApi?: true
  readonly lastEditedViaApi?: true
  readonly aiFilled?: readonly string[]
  readonly locked?: true
  readonly version: string
  readonly treeMatch?: TreeMatch
}): RowJson {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    properties: row.properties,
    uniqueSeq: row.uniqueSeq,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    lastEditedAt: row.lastEditedAt.toISOString(),
    lastEditedBy: row.lastEditedBy,
    ...(row.createdViaApi === true ? { createdViaApi: true } : {}),
    ...(row.lastEditedViaApi === true ? { lastEditedViaApi: true } : {}),
    ...(row.aiFilled !== undefined && row.aiFilled.length > 0 ? { aiFilled: row.aiFilled } : {}),
    ...(row.locked === true ? { locked: true } : {}),
    version: row.version,
    ...(row.treeMatch === undefined ? {} : { treeMatch: row.treeMatch }),
  }
}
