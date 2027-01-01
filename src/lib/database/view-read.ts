/**
 * 뷰의 계약 · 게이트 · 읽기 — `view.ts` 에서 나눈 바닥 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view` · `view_property`) · 판결 C-6
 *
 * 여기에 있는 것: 결과의 타입과 실패 모양 · 데이터베이스와 뷰를 여는 문(`openDatabase` · `openView`) · 컬럼과 뷰 한 줄의 읽기 · 탭 목록.
 * 생성 · 수정은 `view.ts`, 개인 필터 · 정렬은 `view-personal.ts`, 알림은 `view-notices.ts`, 컬럼 설정은 `view-column-settings.ts`, 탭의 삭제 ·
 * 복제 · 자리는 `view-tabs.ts`. 그 넷과 `view.ts` 가 이 파일을 부르고, 이 파일은 그들을 부르지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { canOpenDatabase } from './row-access.ts'
import { isLocked } from '../permissions/lock.ts'
import { visibleViewSql } from './view-owner.ts'
import { combineFilters, translateDashboardFilter } from './dashboard-filter.ts'
import type { FilterNode, SortKey } from './filter.ts'
import { readPropertyTypes } from './query.ts'
import { readRowColorRules, type RowColorRule } from './row-color-rules.ts'
import { fitGroupByToType, isGroupableType, normalizeGroupBy, type GroupBy } from './group.ts'
import { isColorType, readTimelineLayout, type LiveTimelineLayout, type TimelineLayout } from './timeline.ts'
import { readChartLayout, type ChartLayout } from './chart.ts'
import { readMapLayout, type MapLayout } from './map.ts'
import { readGalleryLayout, type GalleryLayout } from './gallery.ts'
import { showsVerticalLines } from './vertical-lines.ts'
import { readFormulaConfig } from './formula-schema.ts'
import { displayFormula } from '../formula/formula.ts'
import {
  readCalendarLayout,
  storedCalendarWeekStart,
  type CalendarLayout,
  type CalendarWeekStart,
  type ViewCalendarLayout,
} from './calendar.ts'
import { readWeekStartSettingFor } from '../settings/locale-read.ts'
import { resolveWeekStart } from '../settings/week-start.ts'
import { hasOptionRegistry, isAutoMetaType, isMvpPropertyType, readStatusDefault } from './property-types.ts'
import { isCalculation } from './calculations.ts'
import { relationOf, rollupOf, type ViewColumn } from './view-columns.ts'
import { readOptionsOf } from './options.ts'
import type { OpenPagesIn } from './open-pages.ts'
import { readSubItemDisplay, readSubItemFilterScope, type SubItemDisplay, type SubItemFilterScope } from './sub-item-scope.ts'
import { canViewOwnerDatabase } from './source-access.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import { readAutofillConfig, type AutofillSettings } from '../ai/autofill-config.ts'
import { isNumberFormat, readNumberFormat, type NumberFormat } from './number-format.ts'
import { readShowAs, type ShowAs } from './gauge.ts'
import { dateLookOf, hasDateLook } from './date-format.ts'

/**
 * 컬럼의 자동 채우기 칸(AF-1 · 언제는 AF-2 · 선택 · 다중 선택 · 숫자 · 날짜는 AF-3) — 그 타입에 맞는 설정이 있으면 고른 것만(켠 사람 · 시각은
 * 빼고), 아니면 없음.
 */
function autofillOf(type: string, config: unknown): { autofill?: AutofillSettings } {
  const found = readAutofillConfig(config, type)
  if (found === null) return {}
  const { kind, trigger, language, sourcePropertyId, instruction } = found
  return {
    autofill: {
      kind,
      trigger,
      language,
      sourcePropertyId,
      instruction,
      // 에이전트(AF-4) — 대상 · 예약 · 하루 상한(패널이 지금 설정을 그린다 · 다른 컬럼의 패널이 "이미 대상" 을 안다)
      ...(kind === 'agent' ? { targets: found.targets ?? [], schedule: found.schedule ?? null, dailyCap: found.dailyCap ?? null } : {}),
    },
  }
}

/**
 * 컬럼의 숫자 표시 형식(NF-1 · DF-2) — 숫자 · 수식(결과가 수)은 기본(`number`)이면 싣지 않는다. 롤업은 고른 것을 `number` 까지 싣는다
 * (없으면 대상 속성의 것을 물려받는다 — 결과가 수인지는 `RollupColumnInfo` 가 있어야 안다).
 */
function numberFormatOf(type: string, config: unknown): { numberFormat?: NumberFormat } {
  if (type === 'rollup') {
    const own = (config as { format?: unknown } | null)?.format
    return isNumberFormat(own) ? { numberFormat: own } : {}
  }
  const derivedNumber = type === 'formula' && readFormulaConfig(config)?.result_type === 'number'
  const format = type === 'number' || derivedNumber ? readNumberFormat(config) : 'number'
  return format === 'number' ? {} : { numberFormat: format }
}

/** 컬럼의 막대 · 고리 설정(NG-1) — 숫자 · 결과가 수인 수식 · 롤업(결과가 수 · 퍼센트인지는 화면이 `RollupColumnInfo` 로 안다). */
function showAsOf(type: string, config: unknown): { showAs?: ShowAs } {
  const takes = type === 'number' || type === 'rollup' || (type === 'formula' && readFormulaConfig(config)?.result_type === 'number')
  const showAs = takes ? readShowAs(config) : undefined
  return showAs === undefined ? {} : { showAs }
}

export const DEFAULT_VIEW_NAME = '표'
export const MAX_VIEW_NAME_LENGTH = 200

export type ViewDetail = {
  readonly id: string
  readonly databaseId: string
  readonly dataSourceId: string
  readonly name: string
  readonly type: string
  readonly orderKey: string
  readonly filter: FilterNode | null
  readonly sorts: readonly SortKey[]
  readonly loadLimit: number
  /**
   * 그룹 설정. **살아 있는 · 묶을 수 있는 프로퍼티를 가리킬 때만** 값이 있다 — 그룹 프로퍼티가 지워지면 저장된
   * 값은 그대로 두고 여기서 null 로 준다(복원하면 돌아온다 · `group.ts` 머리말). 보드가 이것을 null 로 받으면
   * "그룹 속성을 고르라"는 상태다.
   */
  readonly groupBy: GroupBy | null
  /**
   * 하위 그룹(B-4a · 보드의 가로줄 · 정본 §3.6 [보강 B-4]) — 보드이고 살아 있는 · 묶을 수 있는 · 그룹 기준과 다른 속성을 가리킬 때만 값이
   * 있다(아니면 저장값은 두고 null — `groupBy` 와 같은 규칙). 머리의 계산은 없다.
   */
  readonly subGroupBy: GroupBy | null
  /**
   * 이 뷰의 `New` 가 쓸 기본 템플릿(F-08-03). **살아 있는 템플릿을 가리킬 때만** 값이 있다 — 템플릿을 휴지통에
   * 보내면 저장된 값은 그대로 두고 여기서 null 로 준다(`liveDefaultTemplate`). `groupBy` 와 같은 규칙이다:
   * 복원하면 지정이 돌아온다. 화면이 null 을 받으면 `New` 는 빈 행을 만든다.
   */
  readonly defaultTemplateId: string | null
  /** 스키마 순서가 아니라 **뷰 순서**다. 숨긴 컬럼도 들어 있다(화면이 거른다). */
  readonly columns: readonly ViewColumn[]
  /**
   * 갤러리 레이아웃(2f-2 · `configuration.gallery`) — 저장된 것이 없으면 기본값이다(`readGalleryLayout` — 보드는 미리보기 없음 · BC-1). 갤러리가 아닌 뷰에도 온다 —
   * 갤러리 · 보드로 바꾸면 그대로 쓰인다.
   */
  readonly gallery: GalleryLayout
  /** 차트 레이아웃(CH-1 · `configuration.chart`) — 저장된 것이 없으면 기본값이다(`readChartLayout`). 차트가 아닌 뷰에도 온다. */
  readonly chart: ChartLayout
  /**
   * 표의 고정 경계(FZ-1 · `view.frozen_upto_property_id` — 정본 C-6 부속 · V2) — 이 속성의 자리까지 앞의 보이는 컬럼을 고정한다. 없으면 null.
   * 날것의 저장값이다(지운 속성 · 숨긴 속성도 그대로) — 그리는 쪽이 `frozenEdge` 로 풀어 읽는다. 표 모양만 읽는다.
   */
  readonly frozenUptoPropertyId: string | null
  /** 표의 세로 구분선(VL-1 · `configuration.show_vertical_lines`) — 끈 적이 없으면 `true`. 표 모양만 읽는다. */
  readonly showVerticalLines: boolean
  /** 지도 레이아웃(MP-2 · `configuration.map`) — 저장된 것이 없으면 기본값이다(`readMapLayout`). 지도가 아닌 뷰에도 온다. */
  readonly map: MapLayout
  /**
   * 캘린더 레이아웃(2g-1 · `configuration.calendar`). 날짜 속성이 살아 있는 날짜 컬럼이 아니면(지워졌다 · 타입을 바꿨다) `date_property_id`
   * 가 null 이다 — 저장값은 남는다(그룹 속성과 같은 규칙). 캘린더가 아닌 뷰는 날짜 속성 null · 달.
   */
  readonly calendar: ViewCalendarLayout
  /**
   * 타임라인 레이아웃(TL-1 · `configuration.timeline`) — 캘린더와 같은 규칙: 날짜 속성이 살아 있는 날짜 컬럼이 아니면(저장 전 · 지워졌다)
   * `date_property_id` 가 null 이다. 타임라인이 아닌 뷰에도 온다(기본 줌 · 표 보임).
   */
  readonly timeline: LiveTimelineLayout
  /**
   * 이 사람의 개인 필터 · 정렬(2h-1 · F-04-17 · `view_user_override`) — 어느 쪽을 덮어썼는지. 없으면 null. `filter` · `sorts` 는 늘
   * **공유** 것이고, 행을 고를 때는 `effectiveFilter` · `effectiveSorts` 를 쓴다(개인 것이 공유 것을 **대체**한다).
   */
  readonly personal: { readonly filter: boolean; readonly sorts: boolean } | null
  /**
   * 행을 고를 때의 필터 — `ownFilter` 에, 위젯이면 대시보드의 전체 필터(DG-1 · 이 표의 id 로 옮긴 것)를 "그리고" 로 묶은 것. 대시보드 뷰는 null
   * (그 필터는 열쇠 · 이름이라 `dashboard-filter-read.ts` 가 보는 사람에 맞춰 준다).
   */
  readonly effectiveFilter: FilterNode | null
  /** 이 뷰 자신의 것 — 개인 필터가 있으면 그것(빈 묶음이면 "필터 없음"), 아니면 공유 필터. 필터 단추 · 칩은 이것을 그린다. */
  readonly ownFilter: FilterNode | null
  /** 위젯에 걸린 대시보드의 전체 필터(DG-1) — 걸린 규칙 수 · 이 표에 속성이 없어 빠진 규칙 수. 없으면 null. */
  readonly dashboardFilter: { readonly rules: number; readonly dropped: number } | null
  /** 이 사람이 실제로 보는 정렬 — 개인 정렬이 있으면 그것, 아니면 공유 정렬. */
  readonly effectiveSorts: readonly SortKey[]
  /** 행을 여는 방식(8n-1 · F-02-20 · `open_pages_in`) — 사이드 피크(기본) · 가운데 피크 · 전체 페이지. */
  readonly openPagesIn: OpenPagesIn
  /**
   * 하위 항목의 표시 범위(P-1 · `sub_item_filter_scope` · 정본 §3.5 [보강 P-1]) — 필터를 거는 층. 하위 항목이 켜진 표 · 목록에서만 뜻이
   * 있다(보드 · 갤러리 · 캘린더는 늘 부모만). 읽기는 늘 셋 중 하나다(NULL 은 `both`).
   */
  readonly subItemFilterScope: SubItemFilterScope
  /**
   * 하위 항목의 표시 방식(P-3 · `sub_item_display` · 정본 §3.5 [보강 P-1] ⑦) — 토글로 중첩(기본) · 평평한 목록. 평평한 목록이면 트리가 없고
   * 표시 범위가 "포함" 이 된다. 하위 항목이 켜진 표 · 목록에서만 뜻이 있다.
   */
  readonly subItemDisplay: SubItemDisplay
  /** 대시보드 위젯(DB-1 ②)이면 그 대시보드 뷰의 id · 탭 뷰는 null — 화면이 `?view=` 로 연 위젯의 탭을 고른다(DB-2). */
  readonly dashboardViewId: string | null
  /**
   * 나만 보는 뷰인가(OV-1 · `owner_user_id`) — 읽은 사람의 것이다(남의 것은 열리지 않는다). 위의 `personal` 은 **공유 뷰에 덮은** 개인 필터 ·
   * 정렬이라 다른 것이다 — 개인 뷰에는 그 층이 없다(늘 null).
   */
  readonly personalView: boolean
  /**
   * 조건부 색 규칙(RC-1 · `configuration.row_colors` · 정본 §3.6 [보강 RC-1]) — 차례가 우선순위다. 깨진 규칙은 빼고 읽는다. 저장값 그대로라
   * 지워진 속성의 규칙도 온다(칠하지 않는 것은 판정이 가른다). 표 · 목록만 칠한다.
   */
  readonly rowColors: readonly RowColorRule[]
}

export type ViewSummary = {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly orderKey: string
  /** 이 뷰가 보는 data source(8e-1 · F-04-23) — 데이터베이스가 여럿을 가지면 탭마다 다를 수 있다. */
  readonly dataSourceId: string
  /** 나만 보는 뷰인가(OV-1) — 묻는 사람의 것이다. 공유 탭 뒤에 선다. */
  readonly personal: boolean
}

export type ViewFailure =
  | 'not_found'
  | 'forbidden'
  | 'invalid_name'
  | 'unsupported_type'
  | 'invalid_filter'
  | 'invalid_sorts'
  /** 컬럼 폭이 정수가 아니거나 `COLUMN_WIDTH_MIN`~`COLUMN_WIDTH_MAX` 밖이다(CW-1). */
  | 'invalid_width'
  | 'last_view'
  /** 제목 컬럼은 숨길 수 없다(F-04-12). */
  | 'title_required'
  /** `groupBy` 의 모양 · 프로퍼티 타입이 틀렸다. `issues` 가 어디인지 말한다. */
  | 'invalid_group'
  /** 보드는 그룹이 필수인데 고를 수 있는 프로퍼티가 없다(F-04-03). */
  | 'group_required'
  /** 기본 템플릿으로 준 id 가 이 표의 살아 있는 템플릿이 아니다(F-08-03 · 0026 의 트리거와 같은 조건). */
  | 'invalid_template'
  /** 집계 함수가 목록에 없거나 그 열의 타입이 고를 수 없는 것이다(2d-1 · F-04-16). */
  | 'invalid_calculation'
  /** 날짜 · 시간 형식의 이름을 모르거나 그 열이 날짜 · 만든 · 고친 시각이 아니다(DF-1). */
  | 'invalid_date_format'
  /** 갤러리 · 캘린더 레이아웃의 키 · 값이 틀렸다(2f-2 · 2g-1). `issues` 가 어디인지 말한다. */
  | 'invalid_layout'
  /** 캘린더는 날짜 속성이 필수인데 고를 것이 없다(2g-1 · F-04-06 — 보드의 `group_required` 와 같은 태도). */
  | 'date_required'
  /** 데이터베이스(구조) · 행 페이지가 잠겼다(7f-2 · F-06-16) — 풀어야 고친다. */
  | 'locked'
  /** 탭을 옮길 자리(`before`)가 이 데이터베이스의 다른 탭이 아니다(10n-18) · 공유 탭과 개인 탭의 사이를 넘는다(OV-1). */
  | 'invalid_position'
  /** 개인 뷰에는 없는 일이다(OV-1) — 기본 템플릿 걸기 · 개인 필터의 초기화와 모두에게 저장. */
  | 'personal_view'
  /** 한 사람이 한 데이터베이스에 둘 수 있는 개인 뷰(`MAX_PERSONAL_VIEWS`)를 넘는다(OV-1). */
  | 'too_many_views'

export type ViewResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly reason: ViewFailure
      readonly issues?: readonly ValidationIssue[]
    }

export const fail = (reason: ViewFailure, issues?: readonly ValidationIssue[]): ViewResult<never> =>
  issues === undefined ? ({ ok: false, reason } as const) : ({ ok: false, reason, issues } as const)

export function isFailure<T>(v: T | ViewResult<never>): v is ViewResult<never> {
  return typeof v === 'object' && v !== null && 'ok' in v
}

// ── 게이트 ────────────────────────────────────────────────────────────

type DatabaseGate = { databaseId: string }

/**
 * 데이터베이스를 열고 권한을 본다.
 *
 * ACL 은 **컨테이너 블록**에 걸린다(`database.id` = `block.id`, X-2). `data_source`
 * 에는 ACL 이 없다 — 같은 표의 행은 전부 같은 권한이라는 전제가 거기서 온다.
 *
 * `view` 는 **표를 여는 문**이다 — 스키마 · 뷰 설정만 준다(행은 돌려주지 않는다). "만들기만"(`create_child` 는 있고 `view` 는 없다 ·
 * 6f-2b-1)인 사람도 연다 — 행을 더하려면 속성을 알아야 하고, 행은 행 질의가 자기가 열 수 있는 것만 준다(`row-access.ts`).
 *
 * data source 를 고르지 않는다(8e-1) — 데이터베이스는 여럿을 가질 수 있고, 어느 것인지는 뷰가 안다(`openView`).
 */
export async function openDatabase(
  tx: Tx,
  ctx: SessionContext,
  databaseId: string,
  need: 'view' | 'edit_structure',
): Promise<DatabaseGate | ViewResult<never>> {
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT d.id
       FROM database d
       JOIN block b ON b.id = d.id
      WHERE d.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live'`,
    [databaseId, ctx.workspaceId],
  )
  if (row === null) return fail('not_found')

  const caps = await effectiveCaps(tx, ctx, databaseId)
  if (!canOpenDatabase(caps)) return fail('not_found')
  if (need === 'edit_structure' && !can(caps, 'edit_structure')) return fail('forbidden')
  // 뷰를 고치는 것은 구조다 — 잠긴 데이터베이스는 거부한다(7f-2). 읽기(`view`)는 묻지 않는다.
  if (need === 'edit_structure' && (await isLocked(tx, databaseId))) return fail('locked')

  return { databaseId }
}

/**
 * 뷰 id 로 열고 권한을 본다. 뷰가 어느 DB 의 것이고 **어느 data source 를 보는지**는 뷰 행이 안다 — 필터 · 정렬 · 그룹 · 기본 템플릿을 그
 * data source 의 스키마로 검사한다(8e-1 전에는 데이터베이스의 첫 data source 를 골랐다 — 둘째 소스의 뷰가 남의 스키마로 검사됐을 것이다).
 *
 * 붙인 소스의 뷰(2l-2 · F-04-13)는 **원본도 볼 수 있어야** 연다 — 권한은 그 뷰의 데이터베이스(그릇)로 묻지만 뷰가 돌려주는 컬럼(속성 이름 ·
 * 옵션 · 수식)은 원본의 스키마다. 읽기만이 아니다: 이름 바꾸기 · 필터 걸기도 고친 뷰를 컬럼째 돌려준다. 원본을 못 보게 된 사람이 그
 * 탭을 치우는 길은 떼기다(`detachLinkedDataSource` — 이 게이트를 지나지 않는다).
 *
 * 개인 뷰(OV-1)는 주인에게만 열린다(남에게는 `not_found`). 주인이면 `edit_structure` 를 묻는 자리에서도 **데이터베이스를 볼 수 있으면** 된다 —
 * 잠금도 막지 않는다(머리말). 모두가 보는 것이 되는 명령은 이 완화 뒤에 `openDatabase(…, 'edit_structure')` 를 스스로 묻는다.
 */
export async function openView(
  tx: Tx,
  ctx: SessionContext,
  viewId: string,
  need: 'view' | 'edit_structure',
): Promise<(DatabaseGate & { dataSourceId: string; viewId: string; type: string; ownerKind: string; personal: boolean }) | ViewResult<never>> {
  // 대시보드 위젯(DB-1)도 연다 — 위젯은 탭 뷰와 같은 길로 읽고 고친다(필터 · 정렬 · 묶기 · 보이는 속성). 탭 목록에만 서지 않는다.
  const row = await tx.queryMaybe<{ database_id: string; data_source_id: string; owner: string; type: string; owner_kind: string; personal: boolean }>(
    `SELECT v.database_id, v.data_source_id, ds.owner_database_id AS owner, v.type, v.owner_kind, v.owner_user_id IS NOT NULL AS personal
       FROM view v
       JOIN block b ON b.id = v.database_id
       JOIN data_source ds ON ds.id = v.data_source_id
      WHERE v.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'
        AND v.owner_kind IN ('database_view', 'dashboard_widget')
        AND ${visibleViewSql('v', '$3')}`,
    [viewId, ctx.workspaceId, ctx.userId],
  )
  if (row === null) return fail('not_found')

  const gate = await openDatabase(tx, ctx, row.database_id, row.personal ? 'view' : need)
  if (isFailure(gate)) return gate
  // 붙인 소스 — 원본을 못 보면 없는 것과 같은 답(남의 표의 스키마가 있는지 알리지 않는다)
  if (row.owner !== row.database_id && !(await canViewOwnerDatabase(tx, ctx, row.owner))) return fail('not_found')
  return { ...gate, dataSourceId: row.data_source_id, viewId, type: row.type, ownerKind: row.owner_kind, personal: row.personal }
}

// ── 읽기 ──────────────────────────────────────────────────────────────

type ViewRow = {
  id: string
  database_id: string
  data_source_id: string
  name: string | null
  type: string
  order_idx: string
  filter: unknown
  sorts: unknown
  group_by: unknown
  sub_group_by: unknown
  load_limit: number
  open_pages_in: OpenPagesIn
  sub_item_filter_scope: string | null
  sub_item_display: string | null
  frozen_upto_property_id: string | null
  default_template_page_id: string | null
  configuration: unknown
  personal_filter: unknown
  personal_sorts: unknown
  dashboard_view_id: string | null
  dashboard_filter: unknown
  personal_view: boolean
}

/**
 * 뷰의 컬럼 목록.
 *
 * `view_property` 와 `property` 를 조인한다. **살아있는 프로퍼티만** 나온다 —
 * soft delete 된 컬럼의 `view_property` 행은 남아 있지만(복원하면 설정이 돌아온다)
 * 화면에 그려서는 안 된다.
 *
 * 정렬은 `view_property.order_idx` 다 — 뷰마다 컬럼 순서가 다를 수 있고, 그것이
 * 스키마 순서(`property.order_idx`)와 별개라는 것이 C-6 의 요점이다.
 */
export async function readColumns(tx: Tx, viewId: string): Promise<ViewColumn[]> {
  const rows = await tx.query<ColumnRow>(
    `SELECT vp.property_id, p.name, p.description, p.type::text AS type, p.config,
            vp.visible, vp.order_idx, vp.width, vp.wrap, ds.unique_id_prefix, vp.calculation, vp.date_format, vp.time_format
       FROM view_property vp
       JOIN property p ON p.id = vp.property_id
       JOIN data_source ds ON ds.id = p.data_source_id
      WHERE vp.view_id = $1 AND p.deleted_at IS NULL
      ORDER BY vp.order_idx, vp.property_id`,
    [viewId],
  )
  return toColumns(tx, rows)
}

/**
 * 행 하나를 세로로 그릴 때의 속성 목록 — 행 페이지의 속성 묶음(8f-1 · F-16-03)과 템플릿 편집 화면이 읽는다.
 *
 * **뷰가 아니라 스키마의 순서**(`property.order_idx`)이고 모두 보인다. 행 페이지의 모양은 데이터 소스의 것이지 어느 뷰의 것이 아니다
 * (16 *"뷰별 레이아웃도, 행별 레이아웃도 존재하지 않는다"* · F-16-03 *"정렬은 `property.order_idx` 를 그대로 재사용"*) — 뷰에서 숨긴
 * 속성도 여기서는 채울 수 있어야 한다. 무엇을 숨길지는 레이아웃의 몫이다(8f-2).
 */
export async function readRecordColumns(tx: Tx, dataSourceId: string): Promise<ViewColumn[]> {
  const rows = await tx.query<ColumnRow>(
    `SELECT p.id AS property_id, p.name, p.description, p.type::text AS type, p.config,
            true AS visible, p.order_idx, NULL::int AS width, false AS wrap, ds.unique_id_prefix, NULL::text AS calculation,
            NULL::text AS date_format, NULL::text AS time_format
       FROM property p
       JOIN data_source ds ON ds.id = p.data_source_id
      WHERE p.data_source_id = $1 AND p.deleted_at IS NULL
      ORDER BY p.order_idx, p.id`,
    [dataSourceId],
  )
  return toColumns(tx, rows)
}

type ColumnRow = {
  property_id: string
  name: string
  description: string | null
  type: string
  config: unknown
  visible: boolean
  order_idx: string
  width: number | null
  wrap: boolean
  /** 표(data source)의 고유 ID 접두사 — `unique_id` 컬럼만 쓴다. */
  unique_id_prefix: string | null
  /** 이 뷰에서 이 열의 집계 함수(2d-1). */
  calculation: string | null
  /** 이 뷰의 날짜 표시 형식(DF-1). */
  date_format: string | null
  time_format: string | null
}

/** 읽은 줄 → 컬럼. 뷰의 컬럼과 행의 속성 목록이 같은 함수로 만든다(옵션 · relation · rollup 을 읽는 곳이 한 곳). */
async function toColumns(tx: Tx, rows: readonly ColumnRow[]): Promise<ViewColumn[]> {
  // 옵션을 읽는 곳은 `options.ts` 하나다(그쪽 머리말 — status 옵션은 그룹 순서가 먼저다).
  const optionsOf = await readOptionsOf(tx, rows.filter((r) => hasOptionRegistry(r.type)).map((r) => r.property_id))

  // 수식의 식을 사람이 읽는 모양으로 되돌릴 때 쓰는 이름(뷰의 컬럼은 표의 속성 전부다 — 숨긴 것도)
  const nameOf = new Map(rows.map((r) => [r.property_id, r.name]))
  const columns: ViewColumn[] = []
  for (const r of rows) {
    const base = {
      propertyId: r.property_id,
      name: r.name,
      // 설명(DD-1) — 빈 글(공백뿐)은 없는 것이다(API 로 넣을 수 있다)
      ...(r.description !== null && r.description.trim() !== '' ? { description: r.description } : {}),
      visible: r.visible,
      orderKey: r.order_idx,
      width: r.width,
      wrap: r.wrap,
      options: optionsOf.get(r.property_id) ?? [],
      calculation: isCalculation(r.calculation) ? r.calculation : null,
      // status 의 기본 옵션(10n-21) — 고르개의 "기본" 표
      ...(r.type === 'status' ? { defaultOptionId: readStatusDefault(r.config) } : {}),
      // 숫자 표시 형식(NF-1)
      ...numberFormatOf(r.type, r.config),
      // 막대 · 고리(NG-1)
      ...showAsOf(r.type, r.config),
      // 날짜 표시 형식(DF-1) — 뷰의 것. 날짜가 아닌 타입에 남은 값은 싣지 않는다
      // DF-2 — 결과가 날짜인 수식 · 롤업도. 롤업의 결과는 화면이 `RollupColumnInfo` 로 알아서 날짜일 때만 건다
      ...(hasDateLook(r.type) || r.type === 'rollup' || (r.type === 'formula' && readFormulaConfig(r.config)?.result_type === 'date')
        ? dateLookOf(r.date_format, r.time_format)
        : {}),
      // AI 자동 채우기(AF-1) — 텍스트 컬럼에 켜져 있을 때만(켠 사람 · 시각은 싣지 않는다)
      ...autofillOf(r.type, r.config),
    }
    if (isMvpPropertyType(r.type)) {
      columns.push({ ...base, type: r.type })
      continue
    }
    // 셀이 아닌 타입. config 가 그 타입의 모양이 아니면(손상) 그리지 않는다 — 모르는 타입과 같은 취급이다.
    if (r.type === 'relation') {
      const relation = relationOf(r.config)
      if (relation !== null) columns.push({ ...base, type: 'relation', relation })
      continue
    }
    if (r.type === 'rollup') {
      const rollup = rollupOf(r.config)
      // 값은 여기서 읽지 않는다 — 읽을 때 계산하고(`rollup.ts` `computeRollups`) 보는 사람마다 다르다.
      if (rollup !== null) columns.push({ ...base, type: 'rollup', rollup })
      continue
    }
    if (r.type === 'unique_id') {
      columns.push({ ...base, type: 'unique_id', uniqueId: { prefix: r.unique_id_prefix } })
      continue
    }
    // 만든 · 고친 시각과 사람(PT-3) — 설정이 없다. 값은 행 페이지 블록의 열이다
    if (isAutoMetaType(r.type)) {
      columns.push({ ...base, type: r.type })
      continue
    }
    // 버튼(5a-3) — 설정(액션)은 여기 싣지 않는다. 편집기가 열 때 읽는다(`…/properties/{id}/actions`).
    if (r.type === 'button') {
      columns.push({ ...base, type: 'button' })
      continue
    }
    // 검증(VF-1) — 설정(소유자 속성)은 화면이 읽지 않는다. 칸은 읽기 전용이다.
    if (r.type === 'verification') {
      columns.push({ ...base, type: 'verification' })
      continue
    }
    // 수식(2i-2) — 값은 읽을 때 계산한다(`computeFormulaValues`). 여기는 사람이 읽는 식(지금 이름으로)과 결과 타입만.
    if (r.type === 'formula') {
      const config = readFormulaConfig(r.config)
      if (config !== null) {
        columns.push({
          ...base,
          type: 'formula',
          formula: {
            expression: displayFormula(config.expression, (id) => nameOf.get(id) ?? null),
            source: config.expression,
            resultType: config.result_type,
          },
        })
      }
      continue
    }
  }
  return columns
}

/** 뷰 한 줄을 읽는다 — **권한을 묻지 않는다**(부르는 쪽이 이미 물었다). 탭 뷰(`layout-tab.ts` · LT-1)도 같은 읽기를 쓴다. */
export async function readView(tx: Tx, viewId: string, userId: string | null = null): Promise<ViewDetail | null> {
  const row = await tx.queryMaybe<ViewRow>(
    `SELECT v.id, v.database_id, v.data_source_id, v.name, v.type, v.order_idx,
            v.filter, v.sorts, v.group_by, v.sub_group_by, v.load_limit, v.configuration, v.open_pages_in,
            v.sub_item_filter_scope, v.sub_item_display, v.frozen_upto_property_id, v.dashboard_view_id,
            v.owner_user_id IS NOT NULL AS personal_view,
            -- 이 사람의 개인 필터 · 정렬(2h-1) — NULL 이면 덮어쓰지 않았다
            o.filter AS personal_filter, o.sorts AS personal_sorts,
            -- 위젯이면 그 대시보드의 전체 필터(DG-1) — 개인 것이 있으면 그것 · 없으면 공유
            coalesce(od.filter, d.filter) AS dashboard_filter,
            -- 살아 있는 템플릿을 가리킬 때만 준다(ViewDetail.defaultTemplateId). 0026 의 트리거가 "이 표의
            -- 템플릿 행"까지는 지키지만 휴지통은 보지 못한다 — 행이 남아 있기 때문이다(X-3).
            (SELECT v.default_template_page_id
               FROM page p JOIN block b ON b.id = p.id
              WHERE p.id = v.default_template_page_id AND p.is_template AND b.lifecycle = 'live')
              AS default_template_page_id
       FROM view v
       LEFT JOIN view_user_override o ON o.view_id = v.id AND o.user_id = $2::uuid
       LEFT JOIN view d ON d.id = v.dashboard_view_id
       LEFT JOIN view_user_override od ON od.view_id = d.id AND od.user_id = $2::uuid
      WHERE v.id = $1`,
    [viewId, userId],
  )
  if (row === null) return null
  const columns = await readColumns(tx, viewId)
  // 대시보드 뷰의 필터는 속성 열쇠 · 옵션 이름이다 — 여기서 내주지 않는다(볼 수 없는 표의 이름이 새지 않게 · DG-1)
  const isDashboard = row.type === 'dashboard'
  const sharedFilter = isDashboard ? null : ((row.filter as FilterNode | null) ?? null)
  const sharedSorts = Array.isArray(row.sorts) ? (row.sorts as SortKey[]) : []
  const personalFilter = row.personal_filter as FilterNode | null
  const personalSorts = Array.isArray(row.personal_sorts) ? (row.personal_sorts as SortKey[]) : null
  const ownFilter = isDashboard ? null : (personalFilter ?? sharedFilter)
  const wide = row.dashboard_filter === null ? null : translateDashboardFilter(row.dashboard_filter as FilterNode, columns)
  return {
    id: row.id,
    databaseId: row.database_id,
    dataSourceId: row.data_source_id,
    name: row.name ?? DEFAULT_VIEW_NAME,
    type: row.type,
    orderKey: row.order_idx,
    // 저장된 AST 를 그대로 준다. 검증은 쓰기 경로에서 이미 했고, 읽기에서
    // 다시 검증하면 상한을 낮추는 날 기존 뷰가 열리지 않는다(정본 §3.5).
    filter: sharedFilter,
    sorts: sharedSorts,
    loadLimit: row.load_limit,
    openPagesIn: row.open_pages_in,
    subItemFilterScope: readSubItemFilterScope(row.sub_item_filter_scope),
    subItemDisplay: readSubItemDisplay(row.sub_item_display),
    groupBy: liveGroupBy(row.group_by, columns),
    subGroupBy: liveSubGroupBy(row.type, row.group_by, row.sub_group_by, columns),
    defaultTemplateId: row.default_template_page_id,
    columns,
    gallery: readGalleryLayout(row.configuration, row.type),
    chart: readChartLayout(row.configuration),
    frozenUptoPropertyId: row.frozen_upto_property_id,
    showVerticalLines: showsVerticalLines(row.configuration),
    map: readMapLayout(row.configuration),
    rowColors: readRowColorRules(row.configuration),
    // 주 시작(LR-1) — 뷰가 고른 값(월요일뿐 저장 · `readCalendarLayout`)이 없으면 보는 사람의 설정 · 없으면 일요일
    calendar: liveCalendarLayout(
      row.configuration,
      columns,
      row.type === 'calendar' && userId !== null
        ? resolveWeekStart(null, await readWeekStartSettingFor(tx, userId), 'sunday')
        : 'sunday',
    ),
    timeline: liveTimelineLayout(row.configuration, columns),
    personal: personalFilter === null && personalSorts === null ? null : { filter: personalFilter !== null, sorts: personalSorts !== null },
    effectiveFilter: combineFilters(ownFilter, wide?.filter ?? null),
    ownFilter,
    dashboardFilter: wide === null || (wide.rules === 0 && wide.dropped === 0) ? null : { rules: wide.rules, dropped: wide.dropped },
    effectiveSorts: personalSorts ?? sharedSorts,
    dashboardViewId: row.dashboard_view_id,
    personalView: row.personal_view,
  }
}

/** 저장된 캘린더 레이아웃 — 날짜 속성이 살아 있는 날짜 컬럼일 때만 그 id(`ViewDetail.calendar` 주석). */
function liveCalendarLayout(configuration: unknown, columns: readonly ViewColumn[], defaultWeekStart: CalendarWeekStart = 'sunday'): ViewCalendarLayout {
  const stored = { ...readCalendarLayout(configuration, defaultWeekStart), week_start_chosen: storedCalendarWeekStart(configuration) !== null }
  const id = stored.date_property_id
  return id !== null && columns.some((c) => c.propertyId === id && c.type === 'date') ? stored : { ...stored, date_property_id: null }
}

/** 저장된 타임라인 레이아웃 — 날짜 속성이 살아 있는 날짜 컬럼일 때만 그 id(`ViewDetail.timeline` 주석). */
function liveTimelineLayout(configuration: unknown, columns: readonly ViewColumn[]): LiveTimelineLayout {
  const stored = readTimelineLayout(configuration)
  const id = stored.date_property_id
  const colorId = stored.color_by
  const color_by = colorId !== null && columns.some((c) => c.propertyId === colorId && isColorType(c.type)) ? colorId : null
  return { ...stored, date_property_id: id !== null && columns.some((c) => c.propertyId === id && c.type === 'date') ? id : null, color_by }
}

/**
 * 날짜 뷰(캘린더 · 타임라인)가 쓸 날짜 속성 — 저장된 것이 살아 있는 날짜 속성이면 그대로, 아니면 **첫 날짜 속성**(스키마 순서), 그것도
 * 없으면 null(호출자가 `date_required` 로 거부한다).
 */
async function pickDateProperty(tx: Tx, dataSourceId: string, stored: string | null): Promise<string | null> {
  const types = await readPropertyTypes(tx, dataSourceId)
  if (stored !== null && types.get(stored) === 'date') return stored
  const first = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM property WHERE data_source_id = $1 AND deleted_at IS NULL AND type = 'date' ORDER BY order_idx, id LIMIT 1`,
    [dataSourceId],
  )
  return first?.id ?? null
}

/** 타임라인으로 만들거나 바꿀 때의 레이아웃(TL-1) — 날짜 속성은 `pickDateProperty`, 없으면 null. 세 키 모두 싣는다. */
export async function resolveTimelineLayout(tx: Tx, dataSourceId: string, stored: LiveTimelineLayout): Promise<TimelineLayout | null> {
  const id = await pickDateProperty(tx, dataSourceId, stored.date_property_id)
  if (id === null) return null
  // 색 속성은 살아 있는 선택 · 상태일 때만 남긴다(없으면 키를 쓰지 않는다 — 0132)
  const types = await readPropertyTypes(tx, dataSourceId)
  const color = stored.color_by !== null && isColorType(types.get(stored.color_by)) ? { color_by: stored.color_by } : {}
  return { date_property_id: id, zoom: stored.zoom, show_table: stored.show_table, ...color }
}

/**
 * 캘린더로 만들거나 바꿀 때의 레이아웃 — 저장된 날짜 속성이 살아 있으면 그대로, 아니면 **첫 날짜 속성**(스키마 순서), 그것도 없으면
 * null(호출자가 `date_required` 로 거부한다). 보드가 첫 select 를 고르는 것과 같은 태도다.
 */
export async function resolveCalendarLayout(
  tx: Tx,
  dataSourceId: string,
  stored: Pick<ViewCalendarLayout, 'date_property_id' | 'view_range'> &
    Partial<Pick<ViewCalendarLayout, 'show_weekends'>> & { readonly week_start?: CalendarWeekStart | null },
): Promise<CalendarLayout | null> {
  // 주의 시작(LR-2) — 고른 값은 그대로 싣는다(일요일도 · 없으면 "설정을 따름"). 주말(C-3)은 기본값(그린다)을 싣지 않는다
  const week = {
    ...(stored.week_start === 'monday' || stored.week_start === 'sunday' ? { week_start: stored.week_start } : {}),
    ...(stored.show_weekends === false ? { show_weekends: false } : {}),
  }
  const id = await pickDateProperty(tx, dataSourceId, stored.date_property_id)
  return id === null ? null : { date_property_id: id, view_range: stored.view_range, ...week }
}

/** 저장된 `sub_group_by` 가 보드의 · 살아 있는 · 그룹 기준과 다른 컬럼을 가리킬 때만(B-4a · `ViewDetail.subGroupBy` 주석). 계산은 뺀다. */
function liveSubGroupBy(type: string, groupRaw: unknown, raw: unknown, columns: readonly ViewColumn[]): GroupBy | null {
  if (type !== 'board' && type !== 'chart') return null
  const sub = liveGroupBy(raw, columns)
  if (sub === null) return null
  const group = typeof groupRaw === 'object' && groupRaw !== null ? (groupRaw as GroupBy) : null
  if (group !== null && group.property_id === sub.property_id) return null
  const { calculation: _calculation, ...rest } = sub
  void _calculation
  return rest
}

/** 저장된 `group_by` 가 살아 있는 · 묶을 수 있는 컬럼을 가리킬 때만 돌려준다(`ViewDetail.groupBy` 주석). */
function liveGroupBy(raw: unknown, columns: readonly ViewColumn[]): GroupBy | null {
  if (typeof raw !== 'object' || raw === null) return null
  const g = raw as GroupBy
  if (typeof g.property_id !== 'string') return null
  const column = columns.find((c) => c.propertyId === g.property_id)
  if (column === undefined || !isGroupableType(column.type)) return null
  // 지금 타입의 키만(S-1 ④) — 타입을 바꾼 뒤의 낡은 단위 · 순서가 화면의 저장을 막지 않게
  return normalizeGroupBy(fitGroupByToType(g, column.type))
}

/**
 * 보드가 그룹 프로퍼티 없이 만들어질 때 고르는 규칙 — F-04-03: *"status → select → multi_select → person"*.
 * 지금 있는 타입은 status · select 다 — **status 가 먼저**이고 같은 타입 안에서는 스키마 순서다. checkbox 는 묶을
 * 수는 있지만 자동으로 고르지는 않는다(원문 목록에 없다).
 */
export async function pickGroupProperty(tx: Tx, dataSourceId: string): Promise<GroupBy | null> {
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL AND type IN ('status', 'select')
      ORDER BY (type = 'status') DESC, order_idx, id LIMIT 1`,
    [dataSourceId],
  )
  return row === null ? null : { property_id: row.id }
}

export async function getView(ctx: SessionContext, viewId: string): Promise<ViewResult<ViewDetail>> {
  return withReadTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/**
 * 이 데이터베이스의 뷰 탭.
 *
 * 불변식 VW2: *"`owner_kind='layout_tab'` 인 뷰는 DB 뷰 탭 목록에 노출되지 않는다."*
 * 그래서 `owner_kind = 'database_view'` 를 건다 — 마이그레이션 0015 의 부분 인덱스가
 * 정확히 이 질의의 모양이다.
 *
 * 공유 뷰가 먼저, 그 뒤에 **묻는 사람의** 개인 뷰다(OV-1). 남의 개인 뷰는 싣지 않는다 — 첫 탭은 늘 공유 뷰다(데이터베이스를 열 때의 기본).
 */
export async function listViews(
  ctx: SessionContext,
  databaseId: string,
): Promise<ViewResult<ViewSummary[]>> {
  return withReadTransaction(async (tx) => {
    const gate = await openDatabase(tx, ctx, databaseId, 'view')
    if (isFailure(gate)) return gate

    const rows = await tx.query<{ id: string; name: string | null; type: string; order_idx: string; data_source_id: string; personal: boolean }>(
      // 휴지통의 소스를 보는 뷰는 탭에 서지 않는다 — 지우지 않고 숨긴다(되살리면 돌아온다 · 8e-3a).
      `SELECT v.id, v.name, v.type, v.order_idx, v.data_source_id, v.owner_user_id IS NOT NULL AS personal FROM view v
         JOIN data_source ds ON ds.id = v.data_source_id
        WHERE v.database_id = $1 AND v.owner_kind = 'database_view' AND ds.lifecycle = 'live'
          AND ${visibleViewSql('v', '$2')}
        ORDER BY personal, v.order_idx, v.id`,
      [databaseId, ctx.userId],
    )
    return {
      ok: true,
      value: rows.map((r) => ({
        id: r.id,
        name: r.name ?? DEFAULT_VIEW_NAME,
        type: r.type,
        orderKey: r.order_idx,
        dataSourceId: r.data_source_id,
        personal: r.personal,
      })),
    } as const
  })
}
