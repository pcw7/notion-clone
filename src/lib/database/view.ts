/**
 * 뷰 — W8-b (F-04-01 Table · F-04-12 표시 프로퍼티 · F-04-09/10 저장된 필터·정렬)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view` · `view_property`,
 *       불변식 VW1~VW3 · V1 · V2) · 판결 C-6
 *       03-database-core.md F-03-17 (뷰는 1급 API 리소스다)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 뷰는 공유 상태다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-03-17 엣지 케이스: *"동시편집 중 다른 사용자가 필터를 바꿈 → **뷰 설정은 공유
 * 상태다.** 내 화면의 행 집합이 갑자기 변한다."*
 *
 * 그래서 필터를 고치는 권한은 셀을 고치는 권한과 다르다. `edit_structure` 를
 * 묻는다 — 정본 §3.3 의 database 매트릭스에서 `edit_content` **레벨**은
 * `edit_structure` 를 주지 않으므로, "값은 고치지만 **모두가 보는 표의 모양**은
 * 못 고치는 사람"이 데이터로 표현된다. 스키마 변경과 같은 무게다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 나만 보는 뷰는 그 사람의 것이다 (OV-1 · 정본 §3.6 [보강 OV-1])
 * ──────────────────────────────────────────────────────────────────────
 *
 * `owner_user_id` 가 있는 뷰는 그 사람에게만 있다 — 소유자 · 관리자에게도 `not_found` 다(`view-owner.ts`). 모두가 보는 모양이 아니므로 주인은
 * **데이터베이스를 볼 수 있으면** 고친다: 구조 권한도 잠금도 묻지 않는다. 그 완화는 `openView` 한 곳에 있고 **뷰 자신의 설정**(이름 · 필터 ·
 * 정렬 · 그룹 · 열 · 탭의 자리)에만 닿는다 — 속성 · 옵션 · 소스 · 행의 값을 고치는 명령은 이 문을 지나지 않는다. 모두에게 내놓기(`shareView`)
 * 와 공유 뷰로 복제하기는 모두가 보는 표의 모양이라 `edit_structure` 를 따로 묻는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * `view_property` 는 뷰가 아는 컬럼마다 **행이 있다**
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본의 `visible boolean NOT NULL DEFAULT false` 가 그 모델을 가리킨다 — 행이
 * 있고 기본은 꺼짐이므로, 보여 줄 컬럼은 **명시적으로** `true` 인 행을 갖는다.
 *
 * 그래서 두 곳에서 행을 만든다:
 *   · `createView` — 그 시점의 살아있는 프로퍼티 전부
 *   · `addProperty` — 그 data_source 의 **모든 뷰**에 한 행씩
 *
 * 두 번째가 팬아웃이지만 뷰 수는 한 줌이고, 이렇게 하면 "컬럼을 추가했는데 표에
 * 안 보인다"가 없어진다. 대안(행이 없으면 보이는 것으로 치기)은 순서 키가 두
 * 공간으로 갈라져서(`view_property.order_idx` vs `property.order_idx`) 컬럼 정렬이
 * 설명 불가능해진다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { canOpenDatabase } from './row-access.ts'
import { isLocked } from '../permissions/lock.ts'
import { COPY_SUFFIX } from '../block/duplicate-remap.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { lockPersonalTabs, MAX_PERSONAL_VIEWS, sharedViewSql, touchPersonalView, visibleViewSql } from './view-owner.ts'
import {
  MAX_SORT_KEYS,
  isGroup,
  validateFilter,
  validateSorts,
  type FilterNode,
  type SortKey,
} from './filter.ts'
import { readPropertyTypes } from './query.ts'
import { parseRowColorInput, readRowColorRules, stableText, type RowColorRule } from './row-color-rules.ts'
import { fitGroupByToType, isGroupableType, normalizeGroupBy, validateGroupBy, type GroupBy } from './group.ts'
import { isColorType, mergeTimelineLayout, readTimelineLayout, validateTimelinePatch, type LiveTimelineLayout, type TimelineLayout } from './timeline.ts'
import { mergeChartLayout, readChartLayout, validateChartPatch, type ChartLayout } from './chart.ts'
import { mergeMapLayout, readMapLayout, validateMapPatch, type MapLayout } from './map.ts'
import { galleryMergeIssues, mergeGalleryLayout, readGalleryLayout, validateGalleryPatch, type GalleryLayout } from './gallery.ts'
import { readFormulaConfig } from './formula-schema.ts'
import { displayFormula } from '../formula/formula.ts'
import {
  readCalendarLayout,
  storedCalendarWeekStart,
  validateCalendarPatch,
  type CalendarLayout,
  type CalendarLayoutPatch,
  type CalendarWeekStart,
  type ViewCalendarLayout,
} from './calendar.ts'
import { readWeekStartSettingFor } from '../settings/locale-read.ts'
import { resolveWeekStart } from '../settings/week-start.ts'
import { hasOptionRegistry, isAutoMetaType, isMvpPropertyType, readStatusDefault } from './property-types.ts'
import { canCalculateColumn, isCalculation } from './calculations.ts'
import { relationOf, rollupOf, type ViewColumn } from './view-columns.ts'
import { readOptionsOf } from './options.ts'
import { isOpenPagesIn, type OpenPagesIn } from './open-pages.ts'
import {
  isSubItemDisplay,
  isSubItemFilterScope,
  readSubItemDisplay,
  readSubItemFilterScope,
  storedSubItemDisplay,
  storedSubItemFilterScope,
  type SubItemDisplay,
  type SubItemFilterScope,
} from './sub-item-scope.ts'
import { COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN } from './cell-format.ts'
import { readLiveTemplate } from './template.ts'
import { canViewOwnerDatabase } from './source-access.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import { VIEW_NOTICE_DAYS } from './view-notice-text.ts'
import { readAutofillConfig, type AutofillSettings } from '../ai/autofill-config.ts'
import { isNumberFormat, readNumberFormat, type NumberFormat } from './number-format.ts'
import { storedResultKindIn } from './derived-shape.ts'
import { readShowAs, type ShowAs } from './gauge.ts'
import { dateLookOf, hasDateLook, isDateFormat, isTimeFormat } from './date-format.ts'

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

/** MVP 가 만드는 뷰 타입. 정본의 `type` 은 10종이지만 Table 하나로 제품이 성립한다. */
/**
 * 받는 뷰 타입. 정본의 10종 중 셋 — 마이그레이션 0022 의 CHECK 이 전체 집합이고 이것은 그 부분집합이다.
 * `board` 는 그룹이 필수다(F-04-03). `list` 는 표의 축약 렌더러라 서버 쪽은 타입 이름뿐이다(F-04-04).
 */
// 갤러리(2f-1 · F-04-05)를 더했다 — `ck_view_type`(0022)이 이미 받는 이름이라 마이그레이션이 없다.
// 캘린더(2g-1 · F-04-06)도 — 이것도 `ck_view_type` 이 이미 받는 이름이다.
export const MVP_VIEW_TYPES = ['table', 'board', 'list', 'gallery', 'calendar', 'chart', 'timeline', 'map'] as const
export type MvpViewType = (typeof MVP_VIEW_TYPES)[number]
/**
 * 새 탭으로 만들 수 있는 타입 — 위 여덟에 대시보드(DB-1)를 더한다. 대시보드는 행을 그리지 않는 탭이라 `MvpViewType`(화면의 타입별 표가 쓰는
 * 이름)에는 넣지 않는다 — 그리기는 DB-2 의 일이다. 타입을 **바꿀** 때(`updateView`)는 여전히 `MVP_VIEW_TYPES` 만 받는다.
 */
export const CREATE_VIEW_TYPES = [...MVP_VIEW_TYPES, 'dashboard'] as const
export type CreateViewType = (typeof CREATE_VIEW_TYPES)[number]
export const DEFAULT_DASHBOARD_NAME = '대시보드'

export const DEFAULT_VIEW_NAME = '표'
export const MAX_VIEW_NAME_LENGTH = 200
/** 정본의 `load_limit` CHECK 과 같은 범위. */
export const MIN_LOAD_LIMIT = 1
export const MAX_LOAD_LIMIT = 200

// 컬럼의 모양은 `view-columns.ts` 에 있다 — 화면(클라이언트)이 `isCellColumn` 을 **값으로** 쓰는데, 이 파일은 DB 모듈을
// 끌어오므로 클라이언트 번들이 가져갈 수 없다(`next build` 가 "Can't resolve 'dns'" 로 죽는다).
export { isCellColumn, type CellColumn, type RelationColumn, type RollupColumn, type ViewColumn } from './view-columns.ts'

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
  /** 이 사람이 실제로 보는 필터 — 개인 필터가 있으면 그것(빈 묶음이면 "필터 없음"), 아니면 공유 필터. */
  readonly effectiveFilter: FilterNode | null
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

const fail = (reason: ViewFailure, issues?: readonly ValidationIssue[]): ViewResult<never> =>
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
async function openView(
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

function normalizeName(raw: unknown, fallback: string): string | null {
  if (raw === undefined) return fallback
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length === 0 || name.length > MAX_VIEW_NAME_LENGTH) return null
  return name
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
async function readColumns(tx: Tx, viewId: string): Promise<ViewColumn[]> {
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
            -- 살아 있는 템플릿을 가리킬 때만 준다(ViewDetail.defaultTemplateId). 0026 의 트리거가 "이 표의
            -- 템플릿 행"까지는 지키지만 휴지통은 보지 못한다 — 행이 남아 있기 때문이다(X-3).
            (SELECT v.default_template_page_id
               FROM page p JOIN block b ON b.id = p.id
              WHERE p.id = v.default_template_page_id AND p.is_template AND b.lifecycle = 'live')
              AS default_template_page_id
       FROM view v
       LEFT JOIN view_user_override o ON o.view_id = v.id AND o.user_id = $2::uuid
      WHERE v.id = $1`,
    [viewId, userId],
  )
  if (row === null) return null
  const columns = await readColumns(tx, viewId)
  const sharedFilter = (row.filter as FilterNode | null) ?? null
  const sharedSorts = Array.isArray(row.sorts) ? (row.sorts as SortKey[]) : []
  const personalFilter = row.personal_filter as FilterNode | null
  const personalSorts = Array.isArray(row.personal_sorts) ? (row.personal_sorts as SortKey[]) : null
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
    effectiveFilter: personalFilter !== null ? personalFilter : sharedFilter,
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
async function resolveTimelineLayout(tx: Tx, dataSourceId: string, stored: LiveTimelineLayout): Promise<TimelineLayout | null> {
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
async function resolveCalendarLayout(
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
async function pickGroupProperty(tx: Tx, dataSourceId: string): Promise<GroupBy | null> {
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

// ── 생성 ──────────────────────────────────────────────────────────────

export type CreateViewInput = {
  readonly name?: string
  readonly type?: CreateViewType
  /** 보드가 아니어도 둘 수 있다(F-04-11: "table view 도 group 을 가질 수 있다"). 보드인데 없으면 자동으로 고른다. */
  readonly groupBy?: GroupBy
  /**
   * 이 뷰가 볼 data source(8e-1 · F-04-23 *"뷰 생성 시 어떤 data source 를 볼지 선택"*). 이 데이터베이스에 붙은 것이어야 한다 — 아니면
   * `not_found`(남의 표의 소스가 있는지 알려 주지 않는다). 생략하면 부착 순서의 첫째다.
   */
  readonly dataSourceId?: string
  /** 나만 보는 뷰로 만든다(OV-1) — 데이터베이스를 볼 수 있으면 된다(잠겨도) · 대시보드는 안 된다 · `MAX_PERSONAL_VIEWS` 까지. */
  readonly personal?: boolean
}

/**
 * 뷰를 만든다. 그 시점의 살아있는 프로퍼티 전부를 **보이는 컬럼**으로 시딩한다.
 *
 * 시딩하지 않으면 `visible` 기본값이 `false` 라 **컬럼이 하나도 없는 표**가 나온다.
 *
 * 개인 뷰(OV-1)도 같은 길이다 — 묻는 권한과 서는 자리(내 개인 탭의 맨 뒤)만 다르다.
 */
export async function createView(
  ctx: SessionContext,
  databaseId: string,
  input: CreateViewInput = {},
): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction((tx) => createViewIn(tx, ctx, databaseId, input))
}

/** 같은 일을 주어진 트랜잭션 안에서(AI 로 만들기 BA-1 — 데이터베이스 · 속성 · 뷰를 한 트랜잭션에 묶는다 · `createDatabaseIn` 과 같은 까닭). */
export async function createViewIn(
  tx: Tx,
  ctx: SessionContext,
  databaseId: string,
  input: CreateViewInput = {},
): Promise<ViewResult<ViewDetail>> {
  const type = input.type ?? 'table'
  if (!CREATE_VIEW_TYPES.includes(type)) return fail('unsupported_type')
  const personal = input.personal === true
  // 대시보드는 여럿이 함께 쓰는 탭이다 — 개인 뷰가 될 수 없다(0208 `ck_view_personal_kind`)
  if (personal && type === 'dashboard') return fail('unsupported_type')
  const name = normalizeName(input.name, type === 'dashboard' ? DEFAULT_DASHBOARD_NAME : DEFAULT_VIEW_NAME)
  if (name === null) return fail('invalid_name')

  {
    const gate = await openDatabase(tx, ctx, databaseId, personal ? 'view' : 'edit_structure')
    if (isFailure(gate)) return gate

    // 대시보드(DB-1 ①) — 행을 그리지 않는 탭. `ck_view_needs_source` 때문에 소스는 그 데이터베이스의 첫 소유 소스(읽지 않는다) · 배치는 빈 줄 없음.
    if (type === 'dashboard') {
      const own = await tx.queryMaybe<{ data_source_id: string }>(
        `SELECT dds.data_source_id FROM database_data_source dds
           JOIN data_source ds ON ds.id = dds.data_source_id
          WHERE dds.database_id = $1 AND ds.owner_database_id = $1 AND ds.lifecycle = 'live'
          ORDER BY dds.order_idx, dds.data_source_id LIMIT 1`,
        [databaseId],
      )
      if (own === null) return fail('not_found')
      const orderKey = await reserveLastTab(tx, databaseId, null)
      if (isFailure(orderKey)) return orderKey
      const dashboardId = randomUUID()
      await tx.query(
        `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, dashboard_layout, configuration, created_at, updated_at)
         VALUES ($1, 'database_view', $2, $3, $4, 'dashboard', $5, '{"rows":[]}'::jsonb, '{}'::jsonb, now(), now())`,
        [dashboardId, databaseId, own.data_source_id, name, orderKey],
      )
      const created = await readView(tx, dashboardId, ctx.userId)
      return created === null ? fail('not_found') : ({ ok: true, value: created } as const)
    }

    // 0042 의 복합 FK 가 같은 것을 막지만, 거기까지 가면 예외라 화면이 받을 말이 없다 — 먼저 묻는다.
    const source = await tx.queryMaybe<{ data_source_id: string; owner: string }>(
      `SELECT dds.data_source_id, ds.owner_database_id AS owner FROM database_data_source dds
         JOIN data_source ds ON ds.id = dds.data_source_id
        WHERE dds.database_id = $1 AND ($2::uuid IS NULL OR dds.data_source_id = $2::uuid) AND ds.lifecycle = 'live'
        ORDER BY dds.order_idx, dds.data_source_id LIMIT 1`,
      [databaseId, input.dataSourceId ?? null],
    )
    if (source === null) return fail('not_found')
    // 붙인 소스면 원본도 볼 수 있어야 한다(2l-2 · `openView` 와 같은 규칙) — 만든 뷰를 원본의 컬럼째 돌려준다.
    if (source.owner !== databaseId && !(await canViewOwnerDatabase(tx, ctx, source.owner))) return fail('not_found')
    const dataSourceId = source.data_source_id

    const viewId = await insertViewRow(tx, {
      databaseId,
      dataSourceId,
      name,
      type,
      groupBy: input.groupBy,
      ...(personal ? { personalTo: ctx.userId } : {}),
    })
    if (isFailure(viewId)) return viewId

    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  }
}

export type InsertViewRowInput = {
  readonly databaseId: string
  readonly dataSourceId: string
  readonly name: string
  readonly type: MvpViewType
  readonly groupBy?: GroupBy
  /** 대시보드 위젯이면 그 대시보드 뷰의 id — 탭 줄에 서지 않고 그 대시보드의 위젯으로 만든다(DB-1 ②). */
  readonly widgetOf?: string
  /** 개인 뷰의 주인(OV-1) — 그 사람의 개인 탭 맨 뒤에 선다. 위젯에는 주지 않는다. */
  readonly personalTo?: string
}

/**
 * 새 탭이 설 맨 뒤의 키 — 공유 탭(`owner` 가 null)과 한 사람의 개인 탭은 저마다 따로 줄을 선다(OV-1). 같은 무리에 동시에 만들거나 옮기는 다른
 * 쓰기와 한 줄로 세운 **다음 문장**에서 읽는다(10n-18 — 그렇지 않으면 같은 키가 둘 생긴다). 개인 탭은 여기서 상한도 본다.
 */
async function reserveLastTab(tx: Tx, databaseId: string, owner: string | null): Promise<string | ViewResult<never>> {
  if (owner === null) {
    await lockTabs(tx, databaseId)
  } else {
    await lockPersonalTabs(tx, databaseId, owner)
    const { n } = await tx.queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM view WHERE owner_user_id = $1 AND database_id = $2`, [owner, databaseId])
    if (n >= MAX_PERSONAL_VIEWS) return fail('too_many_views')
  }
  const last = await tx.queryMaybe<{ order_idx: string }>(
    `SELECT order_idx FROM view
      WHERE database_id = $1 AND owner_kind = 'database_view' AND owner_user_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY order_idx DESC LIMIT 1`,
    [databaseId, owner],
  )
  return orderKeyBetween(last?.order_idx ?? null, null)
}

/**
 * 새 뷰 한 줄을 넣는다 — 탭 뷰(`createView`)와 대시보드 위젯(`addDashboardWidget`)이 같은 기본값을 쓴다(보드의 그룹 · 캘린더 · 타임라인의 날짜 속성 ·
 * 보이는 속성 시딩). 호출자가 권한 · 소스를 이미 봤다. 새 뷰의 id 를 돌려준다.
 */
export async function insertViewRow(tx: Tx, input: InsertViewRowInput): Promise<string | ViewResult<never>> {
  const { databaseId, dataSourceId, name, type } = input
  const grouped = await resolveGroupBy(tx, dataSourceId, type, input.groupBy, null)
  if (isFailure(grouped)) return grouped

  // 캘린더는 날짜 속성이 필수다(2g-1) — 첫 날짜 속성을 고르고, 없으면 거부한다.
  const calendar = type === 'calendar' ? await resolveCalendarLayout(tx, dataSourceId, { ...readCalendarLayout(null), week_start: null }) : null
  if (type === 'calendar' && calendar === null) return fail('date_required')
  // 타임라인도 날짜 속성이 필수다(TL-1) — 같은 규칙. 세 키를 모두 쓴다.
  const timeline = type === 'timeline' ? await resolveTimelineLayout(tx, dataSourceId, readTimelineLayout(null)) : null
  if (type === 'timeline' && timeline === null) return fail('date_required')

  let orderKey: string | ViewResult<never>
  if (input.widgetOf === undefined) {
    orderKey = await reserveLastTab(tx, databaseId, input.personalTo ?? null)
    if (isFailure(orderKey)) return orderKey
  } else {
    // 위젯의 차례는 그 대시보드 안에서만 뜻이 있다(보이는 차례는 배치가 정한다) — 호출자가 대시보드 행을 잠갔다
    const last = await tx.queryMaybe<{ order_idx: string }>(
      `SELECT order_idx FROM view WHERE dashboard_view_id = $1 ORDER BY order_idx DESC LIMIT 1`,
      [input.widgetOf],
    )
    orderKey = orderKeyBetween(last?.order_idx ?? null, null)
  }

  const viewId = randomUUID()
  await tx.query(
    `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx,
                       group_by, configuration, dashboard_view_id, owner_user_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, now(), now())`,
    [
      viewId,
      input.widgetOf === undefined ? 'database_view' : 'dashboard_widget',
      databaseId,
      dataSourceId,
      name,
      type,
      orderKey,
      grouped === null ? null : JSON.stringify(grouped),
      JSON.stringify(calendar !== null ? { calendar } : timeline !== null ? { timeline } : {}),
      input.widgetOf ?? null,
      input.personalTo ?? null,
    ],
  )

  await seedViewProperties(tx, viewId, dataSourceId)
  return viewId
}

/**
 * 이 뷰에 그 data_source 의 살아있는 프로퍼티를 전부 넣는다(보이는 상태로).
 *
 * 컬럼 순서는 **스키마 순서를 물려받는다** — 새 뷰가 기존 표와 같은 순서로 보이는
 * 편이 예측 가능하다. 그 뒤로는 뷰마다 따로 움직인다(C-6).
 */
export async function seedViewProperties(tx: Tx, viewId: string, dataSourceId: string): Promise<void> {
  await tx.query(
    `INSERT INTO view_property (view_id, property_id, visible, order_idx)
     SELECT $1, p.id, true, p.order_idx
       FROM property p
      WHERE p.data_source_id = $2 AND p.deleted_at IS NULL
     ON CONFLICT (view_id, property_id) DO NOTHING`,
    [viewId, dataSourceId],
  )
}

/**
 * 프로퍼티가 추가될 때 그 data_source 의 **모든 뷰**에 컬럼을 넣는다.
 *
 * `property.ts` 의 `addProperty` 와 `restoreProperty` 가 부른다. 이것이 없으면
 * "컬럼을 추가했는데 표에 안 보인다" 가 된다 — `visible` 기본값이 `false` 이고
 * 행이 없으면 `readColumns` 의 조인에서 빠지기 때문이다.
 *
 * 맨 뒤에 붙인다. 뷰마다 마지막 키가 다르므로 뷰별로 계산한다. `place` 가 가리키는 뷰 하나만 그 자리에 선다(HM-1) —
 * 뷰가 이 표의 것이 아니거나 기준 속성이 그 뷰에 없으면(그 사이 지워졌을 수 있다) 맨 뒤다.
 */
export async function addPropertyToViews(
  tx: Tx,
  dataSourceId: string,
  propertyId: string,
  place?: PropertyPlace,
): Promise<void> {
  const views = await tx.query<{ id: string; last: string | null }>(
    `SELECT v.id,
            (SELECT max(vp.order_idx) FROM view_property vp WHERE vp.view_id = v.id) AS last
       FROM view v WHERE v.data_source_id = $1 AND v.type <> 'dashboard'`,
    [dataSourceId],
  )
  for (const view of views) {
    const placed = place !== undefined && view.id === place.viewId ? await keyBeside(tx, view.id, place) : null
    // 줄바꿈은 그 뷰의 "모든 열 줄바꿈" 을 물려받는다(WR-1) · 되살린 속성은 남아 있던 열의 값 그대로
    await tx.query(
      `INSERT INTO view_property (view_id, property_id, visible, order_idx, wrap)
       SELECT v.id, $2::text, true, $3::text, coalesce(v.configuration ->> 'wrap_cells' = 'true', false) FROM view v WHERE v.id = $1
       ON CONFLICT (view_id, property_id) DO UPDATE SET visible = true`,
      [view.id, propertyId, placed ?? orderKeyBetween(view.last, null)],
    )
  }
}

/** 새 속성이 설 자리(HM-1) — 이 뷰의 `propertyId` 왼쪽 · 오른쪽. */
export type PropertyPlace = { readonly viewId: string; readonly propertyId: string; readonly side: 'left' | 'right' }

/** 기준 속성 곁의 순서 키. 기준이 그 뷰에 없으면 null. 지워진 속성의 열도 이웃이다(키는 그 사이에 든다). */
export async function keyBeside(tx: Tx, viewId: string, place: Pick<PropertyPlace, 'propertyId' | 'side'>): Promise<string | null> {
  const base = await tx.queryMaybe<{ order_idx: string }>(
    `SELECT order_idx FROM view_property WHERE view_id = $1 AND property_id = $2`,
    [viewId, place.propertyId],
  )
  if (base === null) return null
  const left = place.side === 'left'
  const next = await tx.queryMaybe<{ order_idx: string }>(
    `SELECT order_idx FROM view_property WHERE view_id = $1 AND order_idx ${left ? '<' : '>'} $2
      ORDER BY order_idx ${left ? 'DESC' : 'ASC'} LIMIT 1`,
    [viewId, base.order_idx],
  )
  return left ? orderKeyBetween(next?.order_idx ?? null, base.order_idx) : orderKeyBetween(base.order_idx, next?.order_idx ?? null)
}

// ── 수정 ──────────────────────────────────────────────────────────────

export type UpdateViewInput = {
  readonly name?: string
  /** 뷰 타입 전환(F-04-01). 보드로 바꾸는데 그룹이 없으면 자동으로 고른다. */
  readonly type?: MvpViewType
  /** `null` 을 주면 필터를 없앤다. 생략하면 그대로 둔다. */
  readonly filter?: FilterNode | null
  readonly sorts?: readonly SortKey[]
  readonly loadLimit?: number
  /** `null` 을 주면 그룹을 없앤다(보드는 거부 — `group_required`). 생략하면 그대로 둔다. */
  readonly groupBy?: GroupBy | null
  /**
   * 하위 그룹(B-4a · 정본 [보강 B-4]) — 보드에서만 · 그룹 기준과 다른 속성 · `group_by` 와 같은 모양(계산은 버린다). `null` 이면 없앤다 ·
   * 생략하면 그대로 둔다.
   */
  readonly subGroupBy?: GroupBy | null
  /**
   * 이 뷰의 `New` 가 쓸 기본 템플릿(F-08-03). `null` 이 "빈 페이지로 돌려라"이고, 생략하면 그대로 둔다.
   *
   * 값은 **이 뷰가 보는 표의 살아 있는 템플릿**이어야 한다 — 아니면 `invalid_template`. 0026 의 트리거가 같은
   * 것을 DB 에서 막지만, 거기까지 가면 예외가 되어 화면이 받을 말이 없다. 애플리케이션이 먼저 답한다.
   */
  readonly defaultTemplateId?: string | null
  /**
   * 갤러리 레이아웃의 바꿀 키만(2f-2) — 지금 값 위에 합쳐서 `configuration.gallery` 한 키만 쓴다(다른 키 · 다른 사람이 바꾼 키를 덮지
   * 않는다 — 04 *"JSON 전체 교체 금지"*). 뷰의 종류와 무관하게 받는다.
   */
  readonly gallery?: Partial<GalleryLayout>
  /** 차트 레이아웃의 바꿀 키만(CH-1) — 갤러리와 같은 규칙(지금 값 위에 합쳐 `configuration.chart` 한 키만). */
  readonly chart?: Partial<ChartLayout>
  /** 표의 고정 경계(FZ-1 · `view.frozen_upto_property_id`) — 이 속성의 자리까지 고정 · `null` 이 풀기 · 이 데이터베이스의 살아 있는 속성이 아니면 `invalid_layout`. 생략하면 그대로 둔다. */
  readonly frozenUptoPropertyId?: string | null
  /**
   * 모든 열 줄바꿈(WR-1 · F-04-02) — 이 뷰의 **지금 있는 모든 열**(숨긴 것도)의 `wrap` 을 이 값으로 바꾸고 `configuration.wrap_cells` 에 적어
   * 뒤에 더하는 열이 이 값으로 시작한다. 열 하나를 바꾸는 `setViewColumn` 은 이 값을 건드리지 않는다. 생략하면 그대로 둔다.
   */
  readonly wrapCells?: boolean
  /** 지도 레이아웃의 바꿀 키만(MP-2) — 같은 규칙(`configuration.map` 한 키만). `map_by` 는 이 표의 장소 속성이어야 한다. */
  readonly map?: Partial<MapLayout>
  /**
   * 캘린더 레이아웃의 바꿀 키만(2g-1) — 갤러리와 같은 규칙(지금 값 위에 합쳐 `configuration.calendar` 한 키만). 날짜 속성은 이 표의 살아 있는
   * 날짜 속성이어야 한다.
   */
  readonly calendar?: CalendarLayoutPatch
  /** 타임라인 레이아웃의 바꿀 키만(TL-1) — 캘린더와 같은 규칙(지금 값 위에 합쳐 `configuration.timeline` 한 키만 · 날짜 속성은 살아 있는 날짜 속성). */
  readonly timeline?: Partial<TimelineLayout>
  /** 행을 여는 방식(8n-1 · F-02-20) — 사이드 피크 · 가운데 피크 · 전체 페이지. 생략하면 그대로 둔다. */
  readonly openPagesIn?: OpenPagesIn
  /**
   * 조건부 색 규칙 **목록 전체**(RC-1 · 필터처럼 바꾼다) — `configuration.row_colors` 한 키만 쓴다. 조건은 `validateFilter` 로 보되 저장된 것과
   * 똑같은 조건(같은 id)은 보지 않는다 — 지워진 속성의 옛 규칙 하나 때문에 다른 규칙을 못 고치지 않게. 생략하면 그대로 둔다.
   */
  readonly rowColors?: unknown
  /** 하위 항목의 표시 범위(P-1) — 부모만 · 부모와 하위 · 하위만. 생략하면 그대로 둔다. `both` 는 NULL 로 저장한다. */
  readonly subItemFilterScope?: SubItemFilterScope
  /** 하위 항목의 표시 방식(P-3) — 토글로 중첩 · 평평한 목록. 생략하면 그대로 둔다. `nested` 는 NULL 로 저장한다. */
  readonly subItemDisplay?: SubItemDisplay
}

/**
 * 저장할 `group_by` 를 정한다 — 주어진 것을 검증하고, 보드인데 없으면 고르고, 그래도 없으면 거부.
 *
 * `current` 는 지금 저장된 값이다(만들 때는 null). 주어진 것이 없으면(undefined) 그것을 쓴다 — 죽은 프로퍼티를
 * 가리키는 저장값은 **그대로 둔다**(읽기에서 무시 · 복원하면 돌아온다). 단 보드로 **바꾸는** 순간에는 살아 있는
 * 것을 요구한다 — 그룹 없는 보드를 만들지 않는다. `null` 은 "없애라"다.
 */
async function resolveGroupBy(
  tx: Tx,
  dataSourceId: string,
  type: string,
  given: GroupBy | null | undefined,
  current: unknown,
): Promise<GroupBy | null | ViewResult<never>> {
  const types = await readPropertyTypes(tx, dataSourceId)
  if (given !== undefined && given !== null) {
    const issues = validateGroupBy(given, types)
    if (issues.length > 0) return fail('invalid_group', issues)
    return normalizeGroupBy(given)
  }
  const kept =
    given === undefined && typeof current === 'object' && current !== null ? (current as GroupBy) : null
  if (type !== 'board' && type !== 'chart') return kept

  // 보드(와 차트 — CH-1)의 그룹을 "없애라"(null)는 거부다 — 조용히 다른 것을 고르면 사용자가 지운 설정이 되살아난다.
  if (given === null) return fail('group_required')
  if (kept !== null && isGroupableType(types.get(kept.property_id))) return kept
  const picked = await pickGroupProperty(tx, dataSourceId)
  return picked === null ? fail('group_required') : picked
}

/**
 * 뷰 설정을 고친다.
 *
 * 필터·정렬은 **쓰기 경로에서 검증한다**(정본 §3.5: 읽기에 걸면 상한을 낮출 때
 * 기존 뷰가 통째로 안 열린다). 검증에 쓰는 타입 맵은 `readPropertyTypes` 가
 * 살아있는 프로퍼티만 담아 주므로, 지워진 컬럼으로 규칙을 **새로 만드는** 것은
 * 여기서 막힌다.
 */
export async function updateView(
  ctx: SessionContext,
  viewId: string,
  input: UpdateViewInput,
): Promise<ViewResult<ViewDetail>> {
  const name = input.name === undefined ? undefined : normalizeName(input.name, DEFAULT_VIEW_NAME)
  if (input.name !== undefined && name === null) return fail('invalid_name')
  if (input.type !== undefined && !MVP_VIEW_TYPES.includes(input.type)) return fail('unsupported_type')

  if (
    input.loadLimit !== undefined &&
    (!Number.isInteger(input.loadLimit) ||
      input.loadLimit < MIN_LOAD_LIMIT ||
      input.loadLimit > MAX_LOAD_LIMIT)
  ) {
    return fail('invalid_sorts')
  }
  if (input.openPagesIn !== undefined && !isOpenPagesIn(input.openPagesIn)) return fail('invalid_layout')
  if (input.wrapCells !== undefined && typeof input.wrapCells !== 'boolean') {
    return fail('invalid_layout', [{ path: 'wrapCells', message: 'true 또는 false 여야 합니다' }])
  }
  if (input.subItemFilterScope !== undefined && !isSubItemFilterScope(input.subItemFilterScope)) return fail('invalid_layout')
  if (input.subItemDisplay !== undefined && !isSubItemDisplay(input.subItemDisplay)) return fail('invalid_layout')
  if (input.frozenUptoPropertyId !== undefined && input.frozenUptoPropertyId !== null && typeof input.frozenUptoPropertyId !== 'string') {
    return fail('invalid_layout', [{ path: 'frozenUptoPropertyId', message: '속성 id 또는 null 이어야 합니다' }])
  }

  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    // 기본 템플릿은 "이 뷰에서 새로 만들면"의 모두의 설정이다 — 개인 뷰에는 걸지 않는다(OV-1 · 0208 `ck_view_personal_no_template`)
    if (gate.personal && input.defaultTemplateId !== undefined && input.defaultTemplateId !== null) return fail('personal_view')

    const types = await readPropertyTypes(tx, gate.dataSourceId)

    if (input.filter !== undefined && input.filter !== null) {
      const issues = validateFilter(input.filter, types)
      if (issues.length > 0) return fail('invalid_filter', issues)
    }
    if (input.sorts !== undefined) {
      const issues = validateSorts(input.sorts, types)
      if (issues.length > 0) return fail('invalid_sorts', issues)
    }
    if (input.gallery !== undefined) {
      // 속성 id 는 이 데이터베이스의 살아 있는 files 속성이어야 한다(GF-1) — `types` 는 살아 있는 속성만 담는다
      const issues = validateGalleryPatch(input.gallery, types)
      if (issues.length > 0) return fail('invalid_layout', issues)
    }
    if (input.chart !== undefined) {
      const issues = validateChartPatch(input.chart)
      if (issues.length > 0) return fail('invalid_layout', issues)
    }
    if (input.map !== undefined) {
      const issues = validateMapPatch(input.map)
      // 기준은 이 데이터베이스(데이터 소스)의 살아 있는 장소 속성이어야 한다 — 남의 표 · 다른 타입의 속성 id 는 거부
      const mapBy = (input.map as { map_by?: unknown }).map_by
      if (issues.length === 0 && typeof mapBy === 'string' && types.get(mapBy) !== 'place') {
        issues.push({ path: 'map.map_by', message: '이 데이터베이스의 장소 속성이어야 합니다' })
      }
      if (issues.length > 0) return fail('invalid_layout', issues)
    }
    if (input.calendar !== undefined) {
      const issues = validateCalendarPatch(input.calendar, types)
      if (issues.length > 0) return fail('invalid_layout', issues)
    }
    if (input.timeline !== undefined) {
      const issues = validateTimelinePatch(input.timeline, types)
      if (issues.length > 0) return fail('invalid_layout', issues)
    }

    // 타입 · 그룹은 서로에 기댄다(보드 ⇒ 그룹) — 지금 값과 합쳐서 본다.
    const current = await tx.queryOne<{ type: string; group_by: unknown; configuration: unknown }>(
      `SELECT type, group_by, configuration FROM view WHERE id = $1 FOR UPDATE`,
      [viewId],
    )
    // 폼(7a-1)은 다른 종류로 바꾸지 않는다 — 설정 · 공개 토큰이 남은 채 행을 그리는 뷰가 되면 안 된다(정본 §3.6 끝 [보강] 폼 ①)
    if (current.type === 'form' && input.type !== undefined) return fail('unsupported_type')
    // 대시보드(DB-1 ①)는 이름만 고친다 — 필터 · 정렬 · 묶기 · 타입이 없다(배치는 `updateDashboardLayout`)
    if (current.type === 'dashboard' && Object.entries(input).some(([key, value]) => key !== 'name' && value !== undefined)) {
      return fail('unsupported_type')
    }
    // 갤러리 레이아웃 — 잠근 행의 지금 값 위에 바꿀 키만 얹는다(동시에 다른 키를 바꾼 사람의 것을 덮지 않는다).
    const gallery =
      input.gallery === undefined ? null : mergeGalleryLayout(readGalleryLayout(current.configuration, input.type ?? current.type), input.gallery)
    if (gallery !== null && input.gallery !== undefined) {
      const issues = galleryMergeIssues(gallery, input.gallery)
      if (issues.length > 0) return fail('invalid_layout', issues)
    }
    const chart =
      input.chart === undefined ? null : mergeChartLayout(readChartLayout(current.configuration), input.chart)
    const map = input.map === undefined ? null : mergeMapLayout(readMapLayout(current.configuration), input.map)
    // 캘린더 레이아웃 — 바꿀 키를 얹거나(2g-1), 캘린더로 **바꿀 때** 날짜 속성을 고른다(저장된 것이 살아 있으면 그대로).
    // 주 시작은 **저장된 값 그대로**(없으면 null) 병합한다 — 읽기의 기본값(일요일)이 저장값에 새지 않게(LR-2)
    const storedCalendar = { ...readCalendarLayout(current.configuration), week_start: storedCalendarWeekStart(current.configuration) }
    const patchedCalendar = input.calendar === undefined ? storedCalendar : { ...storedCalendar, ...input.calendar }
    const becomesCalendar = input.type === 'calendar' && current.type !== 'calendar'
    const calendar =
      input.calendar !== undefined || becomesCalendar ? await resolveCalendarLayout(tx, gate.dataSourceId, patchedCalendar) : undefined
    if (calendar === null) return fail('date_required')
    // 타임라인 레이아웃 — 캘린더와 같다(TL-1): 바꿀 키를 얹거나, 타임라인으로 **바꿀 때** 날짜 속성을 고른다.
    const becomesTimeline = input.type === 'timeline' && current.type !== 'timeline'
    const timeline =
      input.timeline !== undefined || becomesTimeline
        ? await resolveTimelineLayout(
            tx,
            gate.dataSourceId,
            mergeTimelineLayout(readTimelineLayout(current.configuration), input.timeline ?? {}),
          )
        : undefined
    if (timeline === null) return fail('date_required')
    // 조건부 색(RC-1) — 목록 전체. 저장된 것과 같은 조건은 검증하지 않는다(지워진 속성의 옛 규칙)
    let rowColors: RowColorRule[] | null = null
    if (input.rowColors !== undefined) {
      const shaped = parseRowColorInput(input.rowColors)
      if (!shaped.ok) return fail('invalid_layout', shaped.issues)
      const stored = new Map(readRowColorRules(current.configuration).map((rule) => [rule.id, stableText(rule.condition)]))
      const issues = shaped.rules.flatMap((rule, i) =>
        stored.get(rule.id) === stableText(rule.condition) ? [] : validateFilter(rule.condition, types, `rowColors[${i}].condition`),
      )
      if (issues.length > 0) return fail('invalid_filter', issues)
      rowColors = shaped.rules
    }
    // `configuration` 은 바뀐 키만 덮는다(최상위 `||`) — 다른 종류의 키는 그대로다.
    const configurationPatch = {
      ...(rowColors === null ? {} : { row_colors: rowColors }),
      ...(gallery === null ? {} : { gallery }),
      ...(chart === null ? {} : { chart }),
      ...(map === null ? {} : { map }),
      ...(calendar === undefined ? {} : { calendar }),
      ...(timeline === undefined ? {} : { timeline }),
      ...(input.wrapCells === undefined ? {} : { wrap_cells: input.wrapCells }),
    }
    const type = input.type ?? current.type
    const touchesGroup = input.groupBy !== undefined || input.type !== undefined
    const grouped = touchesGroup
      ? await resolveGroupBy(tx, gate.dataSourceId, type, input.groupBy, current.group_by)
      : null
    if (isFailure(grouped)) return grouped
    // 하위 그룹(B-4a) — 주었을 때만 본다. 보드에서만 · 그룹 기준(이번에 바꾼 것 또는 지금 것)과 다른 속성 · 계산은 버린다
    const touchesSub = input.subGroupBy !== undefined
    let subGrouped: GroupBy | null = null
    if (input.subGroupBy !== undefined && input.subGroupBy !== null) {
      if (type !== 'board' && type !== 'chart') return fail('invalid_group', [{ path: 'subGroupBy', message: '보드 · 차트에서만 하위 그룹을 둘 수 있습니다' }])
      const issues = validateGroupBy(input.subGroupBy, await readPropertyTypes(tx, gate.dataSourceId)).map((i) => ({
        ...i,
        path: i.path.replace(/^groupBy/, 'subGroupBy'),
      }))
      if (issues.length > 0) return fail('invalid_group', issues)
      const groupNow = touchesGroup ? grouped : (current.group_by as GroupBy | null)
      if (groupNow !== null && groupNow.property_id === input.subGroupBy.property_id) {
        return fail('invalid_group', [{ path: 'subGroupBy.property_id', message: '그룹 기준과 다른 속성이어야 합니다' }])
      }
      const { calculation: _calculation, ...rest } = normalizeGroupBy(input.subGroupBy)
      void _calculation
      subGrouped = rest
    }

    // 고정 경계(FZ-1) — 이 데이터 소스의 살아 있는 속성이어야 한다(`types` 는 살아 있는 속성만 담는다). null 은 풀기
    if (input.frozenUptoPropertyId !== undefined && input.frozenUptoPropertyId !== null && !types.has(input.frozenUptoPropertyId)) {
      return fail('invalid_layout', [{ path: 'frozenUptoPropertyId', message: '이 데이터베이스의 살아 있는 속성이어야 합니다' }])
    }

    // 기본 템플릿(F-08-03). 0026 의 트리거와 **같은 조건**을 먼저 묻는다 — 트리거까지 가면 예외라 화면이 받을
    // 말이 없다. 휴지통은 트리거가 보지 못하므로 그것까지 여기서 본다(`readLiveTemplate`).
    if (input.defaultTemplateId !== undefined && input.defaultTemplateId !== null) {
      const template = await readLiveTemplate(tx, ctx, gate.dataSourceId, input.defaultTemplateId)
      if (template === null) return fail('invalid_template')
    }

    await tx.query(
      `UPDATE view
          SET name = coalesce($2, name),
              -- filter 는 null 로 **지울 수 있어야** 하므로 coalesce 로 접으면
              -- 안 된다. "안 보냈다"와 "없애라"를 구분한다.
              filter = CASE WHEN $3::boolean THEN $4::jsonb ELSE filter END,
              sorts = CASE WHEN $5::boolean THEN $6::jsonb ELSE sorts END,
              load_limit = coalesce($7, load_limit),
              type = coalesce($8, type),
              group_by = CASE WHEN $9::boolean THEN $10::jsonb ELSE group_by END,
              default_template_page_id =
                CASE WHEN $11::boolean THEN $12::uuid ELSE default_template_page_id END,
              configuration = configuration || $13::jsonb,
              open_pages_in = coalesce($14, open_pages_in),
              sub_group_by = CASE WHEN $15::boolean THEN $16::jsonb ELSE sub_group_by END,
              sub_item_filter_scope = CASE WHEN $17::boolean THEN $18::text ELSE sub_item_filter_scope END,
              sub_item_display = CASE WHEN $19::boolean THEN $20::text ELSE sub_item_display END,
              frozen_upto_property_id = CASE WHEN $21::boolean THEN $22::text ELSE frozen_upto_property_id END,
              updated_at = now()
        WHERE id = $1`,
      [
        viewId,
        name ?? null,
        input.filter !== undefined,
        input.filter === undefined || input.filter === null ? null : JSON.stringify(input.filter),
        input.sorts !== undefined,
        input.sorts === undefined ? null : JSON.stringify(input.sorts),
        input.loadLimit ?? null,
        input.type ?? null,
        touchesGroup,
        grouped === null ? null : JSON.stringify(grouped),
        input.defaultTemplateId !== undefined,
        input.defaultTemplateId ?? null,
        JSON.stringify(configurationPatch),
        input.openPagesIn ?? null,
        touchesSub,
        subGrouped === null ? null : JSON.stringify(subGrouped),
        input.subItemFilterScope !== undefined,
        input.subItemFilterScope === undefined ? null : storedSubItemFilterScope(input.subItemFilterScope),
        input.subItemDisplay !== undefined,
        input.subItemDisplay === undefined ? null : storedSubItemDisplay(input.subItemDisplay),
        input.frozenUptoPropertyId !== undefined,
        input.frozenUptoPropertyId ?? null,
      ],
    )

    // 모든 열 줄바꿈(WR-1) — 숨긴 열 · 지운 속성의 열까지(되살리거나 다시 보였을 때 옛 값이 섞이지 않게). 위의 뷰 행 갱신이 신호를 낸다
    if (input.wrapCells !== undefined) {
      await tx.query(`UPDATE view_property SET wrap = $2 WHERE view_id = $1 AND wrap IS DISTINCT FROM $2`, [viewId, input.wrapCells])
    }

    // 공유 필터 · 정렬을 바꾼 사람은 **자기 개인 것**의 그 쪽을 지운다(2h-1) — 방금 고친 공유 것을 자기만 못 보는 일이 없게. 두 쪽이 다 비면
    // 행을 지운다(빈 행은 CHECK 이 막는다).
    const filterTouched = input.filter !== undefined
    const sortsTouched = input.sorts !== undefined
    if (filterTouched || sortsTouched) {
      await tx.query(
        `DELETE FROM view_user_override
          WHERE view_id = $1 AND user_id = $2 AND (filter IS NULL OR $3) AND (sorts IS NULL OR $4)`,
        [viewId, ctx.userId, filterTouched, sortsTouched],
      )
      await tx.query(
        `UPDATE view_user_override
            SET filter = CASE WHEN $3 THEN NULL ELSE filter END,
                sorts = CASE WHEN $4 THEN NULL ELSE sorts END,
                updated_at = now()
          WHERE view_id = $1 AND user_id = $2`,
        [viewId, ctx.userId, filterTouched, sortsTouched],
      )
    }

    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

// ── 개인 필터 · 정렬 (2h-1 · F-04-17) ────────────────────────────────

/** 개인 필터의 "필터 없음" — 빈 묶음이다(NULL 은 "덮어쓰지 않았다"라 쓸 수 없다 · 0059 머리말). 컴파일러는 빈 묶음을 조건 없음으로 읽는다. */
const NO_FILTER: FilterNode = { op: 'and', children: [] }

export type PersonalViewInput = {
  /** `null` 은 "나는 필터를 걸지 않는다"(공유 필터를 끈다) · 생략하면 그대로. */
  readonly filter?: FilterNode | null
  readonly sorts?: readonly SortKey[]
}

/** 개인 설정 명령의 곁 — 바꾼 탭(RT-3 · `view-origin.ts`). 판정에 쓰지 않는다. */
export type PersonalViewOptions = { readonly origin?: string | null }

/**
 * 바꾼 탭을 트랜잭션에 묻는다 — 0154 의 트리거가 개인 신호에 싣는다(그 탭은 신호를 버린다). 트랜잭션이 끝나면 사라진다(`is_local`).
 */
async function markViewOrigin(tx: Tx, options: PersonalViewOptions): Promise<void> {
  if (typeof options.origin === 'string' && options.origin !== '') {
    await tx.query(`SELECT set_config('notion.view_origin', $1, true)`, [options.origin])
  }
}

/**
 * 나에게만 적용하는 필터 · 정렬을 건다(04 F-04-17). **볼 수 있으면 된다** — 읽기 권한만 있어도 개인 필터는 건다(04 *"읽기 권한만 있는
 * 사용자도 개인 필터는 적용할 수 있어야 한다"*). 공유 것을 **대체**한다. 주지 않은 쪽은 그대로 둔다. 검증은 공유 것과 같은 함수다.
 *
 * 내 개인 뷰(OV-1)에는 덮을 공유 층이 없다 — **뷰 자신**의 필터 · 정렬을 고친다(`view_user_override` 행을 만들지 않는다). 두 층을 두면 같은 뷰가
 * "뷰의 필터"와 "나에게만 건 필터"를 따로 갖는데 보는 사람은 하나뿐이다.
 */
export async function setPersonalView(
  ctx: SessionContext,
  viewId: string,
  input: PersonalViewInput,
  options: PersonalViewOptions = {},
): Promise<ViewResult<ViewDetail>> {
  if (input.filter === undefined && input.sorts === undefined) return fail('invalid_filter')
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (gate.type === 'dashboard') return fail('unsupported_type') // 대시보드는 필터 · 정렬이 없다(DB-1)
    const types = await readPropertyTypes(tx, gate.dataSourceId)
    if (input.filter !== undefined && input.filter !== null) {
      const issues = validateFilter(input.filter, types)
      if (issues.length > 0) return fail('invalid_filter', issues)
    }
    if (input.sorts !== undefined) {
      const issues = validateSorts(input.sorts, types)
      if (issues.length > 0) return fail('invalid_sorts', issues)
    }
    const filter = input.filter === undefined ? null : JSON.stringify(input.filter ?? NO_FILTER)
    const sorts = input.sorts === undefined ? null : JSON.stringify(input.sorts)
    await markViewOrigin(tx, options)
    if (gate.personal) {
      const clears = input.filter === null
      await tx.query(
        `UPDATE view
            SET filter = CASE WHEN $2::boolean THEN $3::jsonb ELSE filter END,
                sorts = coalesce($4::jsonb, sorts),
                updated_at = now()
          WHERE id = $1`,
        [viewId, input.filter !== undefined, clears ? null : filter, sorts],
      )
      const view = await readView(tx, viewId, ctx.userId)
      return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
    }
    await tx.query(
      `INSERT INTO view_user_override (view_id, user_id, filter, sorts)
       VALUES ($1, $2, $3::jsonb, $4::jsonb)
       ON CONFLICT (view_id, user_id) DO UPDATE
          SET filter = coalesce(EXCLUDED.filter, view_user_override.filter),
              sorts = coalesce(EXCLUDED.sorts, view_user_override.sorts),
              updated_at = now()`,
      [viewId, ctx.userId, filter, sorts],
    )
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/**
 * 개인 필터 · 정렬을 버리고 공유 것으로 돌아간다(04 *"`Reset` 으로 개인 변경 폐기"*). 없으면 아무 일 없다. 개인 뷰(OV-1)는 거부한다 — 돌아갈
 * 공유 것이 없는데 성공이라 답하면 화면은 필터가 지워졌다고 읽는다.
 */
export async function resetPersonalView(
  ctx: SessionContext,
  viewId: string,
  options: PersonalViewOptions = {},
): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (gate.personal) return fail('personal_view')
    await markViewOrigin(tx, options)
    await tx.query(`DELETE FROM view_user_override WHERE view_id = $1 AND user_id = $2`, [viewId, ctx.userId])
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/**
 * 내 개인 필터 · 정렬을 **모두에게** 저장한다(04 *"Save for everyone"*) — 뷰의 구조를 고치는 일이라 `edit_structure` 다(잠긴 데이터베이스는
 * 거부). 덮어쓴 쪽만 옮기고(빈 묶음은 "필터 없음" — 공유 필터를 지운다) 개인 것은 지운다. 개인 것이 없으면 아무 일 없다. 개인 뷰(OV-1)는
 * 거부한다 — 그것을 모두에게 주는 길은 뷰째 내놓기(`shareView`)다.
 */
export async function publishPersonalView(
  ctx: SessionContext,
  viewId: string,
  options: PersonalViewOptions = {},
): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    if (gate.personal) return fail('personal_view')
    await markViewOrigin(tx, options)
    const mine = await tx.queryMaybe<{ filter: FilterNode | null; sorts: unknown }>(
      `DELETE FROM view_user_override WHERE view_id = $1 AND user_id = $2 RETURNING filter, sorts`,
      [viewId, ctx.userId],
    )
    if (mine !== null) {
      const clears = mine.filter !== null && isGroup(mine.filter) && mine.filter.children.length === 0
      await tx.query(
        `UPDATE view
            SET filter = CASE WHEN $2::boolean THEN $3::jsonb ELSE filter END,
                sorts = CASE WHEN $4::boolean THEN $5::jsonb ELSE sorts END,
                updated_at = now()
          WHERE id = $1`,
        [
          viewId,
          mine.filter !== null,
          mine.filter === null || clears ? null : JSON.stringify(mine.filter),
          mine.sorts !== null,
          mine.sorts === null ? null : JSON.stringify(mine.sorts),
        ],
      )
    }
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

// ── 지운 속성의 조건을 뺀 알림 (RT-3 · F-05-16) ─────────────────────

/**
 * 속성을 지우거나 타입을 바꿔 이 뷰의 조건을 뺐다는 알림(0154 `view_filter_notice` · `view-prune.ts`). 개인 층은 그 사람에게만, 공유 층은
 * 그 층이 걸려 있는 사람에게(개인 것이 대체한 쪽은 그 사람의 화면이 바뀌지 않았다). 한 사람에게 한 번 — 화면이 보이면 `ackViewNotices`.
 */
export type ViewFilterNotice = {
  readonly id: string
  readonly propertyName: string
  readonly reason: 'property_deleted' | 'type_changed'
  /** 뺀 필터 규칙 · 정렬 키 수. */
  readonly filters: number
  readonly sorts: number
  /** 나만 보는 층(개인 필터 · 정렬)에서 뺐다 — 아니면 뷰의 공유 층. */
  readonly personal: boolean
}

const MAX_VIEW_NOTICES = 20

/**
 * 이 사람이 아직 보지 않은 알림 — 볼 수 없는 뷰면 없다. 뷰 화면이 그릴 때마다 부르므로 알림 질의(인덱스 하나)를 먼저 하고, 있을 때만 권한을
 * 판정한다(대개 없다 — 판정의 질의 여럿을 아낀다).
 */
export async function listViewNotices(ctx: SessionContext, viewId: string): Promise<ViewFilterNotice[]> {
  return withReadTransaction(async (tx) => {
    const rows = await tx.query<{
      id: string
      property_name: string
      reason: ViewFilterNotice['reason']
      filters: number
      sorts: number
      personal: boolean
    }>(
      `SELECT n.id, n.property_name, n.reason, n.filters, n.sorts, n.user_id IS NOT NULL AS personal
         FROM view_filter_notice n
         LEFT JOIN view_user_override o ON o.view_id = n.view_id AND o.user_id = $2
        WHERE n.view_id = $1
          AND n.created_at > now() - make_interval(days => $3)
          AND (n.user_id = $2
               OR (n.user_id IS NULL AND ((n.filters > 0 AND o.filter IS NULL) OR (n.sorts > 0 AND o.sorts IS NULL))))
          AND NOT EXISTS (SELECT 1 FROM view_filter_notice_seen s WHERE s.notice_id = n.id AND s.user_id = $2)
        ORDER BY n.created_at, n.id
        LIMIT $4`,
      [viewId, ctx.userId, VIEW_NOTICE_DAYS, MAX_VIEW_NOTICES],
    )
    if (rows.length === 0) return []
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return []
    return rows.map((r) => ({
      id: r.id,
      propertyName: r.property_name,
      reason: r.reason,
      filters: r.filters,
      sorts: r.sorts,
      personal: r.personal,
    }))
  })
}

/** 화면이 알림을 보였다 — 다시 보이지 않는다. 이 뷰의 · 나에게 온(내 것이거나 공유 층) 알림만 적는다. 이미 봤으면 그대로. */
export async function ackViewNotices(ctx: SessionContext, viewId: string, ids: readonly string[]): Promise<ViewResult<{ readonly seen: number }>> {
  const wanted = ids.filter((id) => typeof id === 'string' && UUID_LIKE.test(id)).slice(0, MAX_VIEW_NOTICES)
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (wanted.length === 0) return { ok: true, value: { seen: 0 } } as const
    const rows = await tx.query<{ notice_id: string }>(
      `INSERT INTO view_filter_notice_seen (notice_id, user_id)
       SELECT n.id, $2 FROM view_filter_notice n
        WHERE n.id = ANY($3::uuid[]) AND n.view_id = $1 AND (n.user_id IS NULL OR n.user_id = $2)
       ON CONFLICT (notice_id, user_id) DO NOTHING
       RETURNING notice_id`,
      [viewId, ctx.userId, wanted],
    )
    return { ok: true, value: { seen: rows.length } } as const
  })
}

const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── 컬럼 ──────────────────────────────────────────────────────────────

export type SetColumnInput = {
  readonly visible?: boolean
  /** `null` 을 주면 자동 폭으로 돌린다. */
  readonly width?: number | null
  readonly wrap?: boolean
  /** 열 집계 함수(2d-1 · F-04-16). `null` 이면 지운다. 그 열의 타입이 고를 수 있는 것이어야 한다(`calculationsFor`). */
  readonly calculation?: unknown
  /** 날짜 · 시간 표시 형식(DF-1) — 날짜 · 만든 · 고친 시각 열만. `null` 이나 기본 이름이면 NULL 로 적는다. */
  readonly dateFormat?: unknown
  readonly timeFormat?: unknown
}

/**
 * 컬럼 하나의 표시 설정을 고친다.
 *
 * 불변식 V1: *"순서 변경은 반드시 **단일 행 UPDATE**. 배열이면 'A는 폭, B는 순서'가
 * 전체 LWW 로 충돌한다."* 그래서 이 함수는 한 행만 만진다 — 두 사람이 다른 컬럼을
 * 각각 고치는 것이 서로를 지우지 않는다.
 */
export async function setViewColumn(
  ctx: SessionContext,
  viewId: string,
  propertyId: string,
  input: SetColumnInput,
): Promise<ViewResult<ViewDetail>> {
  // CW-1: 폭은 정수이고 [COLUMN_WIDTH_MIN, COLUMN_WIDTH_MAX] 안이어야 한다(`null` 은 자동 폭).
  if (
    input.width !== undefined &&
    input.width !== null &&
    !(Number.isInteger(input.width) && input.width >= COLUMN_WIDTH_MIN && input.width <= COLUMN_WIDTH_MAX)
  ) {
    return fail('invalid_width')
  }

  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    if (gate.type === 'dashboard') return fail('unsupported_type') // 대시보드는 보이는 속성이 없다(DB-1)

    const existing = await tx.queryMaybe<{ type: string; config: unknown }>(
      `SELECT p.type::text AS type, p.config
         FROM view_property vp JOIN property p ON p.id = vp.property_id
        WHERE vp.view_id = $1 AND vp.property_id = $2 AND p.deleted_at IS NULL`,
      [viewId, propertyId],
    )
    if (existing === null) return fail('not_found')
    // F-04-12 엣지 케이스: *"title 프로퍼티 숨김 시도 → 거부(페이지 진입 경로 상실)."*
    // 행을 여는 길이 제목 칸이고, 모든 컬럼을 숨긴 표에서도 제목 열은 남아야 한다
    // (F-04-02: "모든 프로퍼티 숨김 → title 열만 남음"). 화면이 메뉴를 숨기는 것과
    // 별개로 여기서 막는다 — API 로 직접 부르면 화면의 규칙은 없다.
    if (input.visible === false && existing.type === 'title') return fail('title_required')
    // 집계 함수는 그 타입이 고를 수 있는 것만(04 *"사용 가능 함수는 프로퍼티 타입에 의존한다"*) — 셀이 아닌 열(relation · rollup ·
    // 고유 ID)은 아직 없다.
    if (
      input.calculation !== undefined &&
      input.calculation !== null &&
      !(isCalculation(input.calculation) && canCalculateColumn(existing.type, input.calculation))
    ) {
      return fail('invalid_calculation')
    }
    // 날짜 표시 형식(DF-1 · DF-2) — 결과가 날짜인 열(날짜 · 시각 · 날짜 수식 · 날짜 롤업)에 아는 이름만. 기본은 NULL 로 적는다
    const { dateFormat, timeFormat } = input
    if (
      ((dateFormat !== undefined || timeFormat !== undefined) && (await storedResultKindIn(tx, existing.type, existing.config)) !== 'date') ||
      (dateFormat !== undefined && dateFormat !== null && !isDateFormat(dateFormat)) ||
      (timeFormat !== undefined && timeFormat !== null && !isTimeFormat(timeFormat))
    ) {
      return fail('invalid_date_format')
    }
    const look = dateLookOf(dateFormat, timeFormat)

    await tx.query(
      `UPDATE view_property
          SET visible = coalesce($3, visible),
              width = CASE WHEN $4::boolean THEN $5 ELSE width END,
              wrap = coalesce($6, wrap),
              calculation = CASE WHEN $7::boolean THEN $8 ELSE calculation END,
              date_format = CASE WHEN $9::boolean THEN $10 ELSE date_format END,
              time_format = CASE WHEN $11::boolean THEN $12 ELSE time_format END
        WHERE view_id = $1 AND property_id = $2`,
      [
        viewId,
        propertyId,
        input.visible ?? null,
        input.width !== undefined,
        input.width ?? null,
        input.wrap ?? null,
        input.calculation !== undefined,
        input.calculation ?? null,
        dateFormat !== undefined,
        look.dateFormat ?? null,
        timeFormat !== undefined,
        look.timeFormat ?? null,
      ],
    )
    // 줄바꿈은 동료의 표와 도구줄의 "모든 열 줄바꿈" 이 따라와야 한다(WR-1) — 열 표의 쓰기는 신호가 없어 뷰 행도 고쳤다고 적는다
    if (input.wrap !== undefined) await tx.query(`UPDATE view SET updated_at = now() WHERE id = $1`, [viewId])
    else if (gate.personal) await touchPersonalView(tx, viewId)

    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/**
 * 컬럼을 `beforeId` 앞으로 옮긴다. `null` 이면 맨 뒤로.
 *
 * `moveProperty`(스키마 순서)와 **별개 축**이다 — 뷰마다 컬럼 순서가 다를 수 있다는
 * 것이 C-6 의 요점이고, 같은 함수로 묶으면 한 뷰에서 옮긴 것이 전부에 퍼진다.
 */
export async function moveViewColumn(
  ctx: SessionContext,
  viewId: string,
  propertyId: string,
  beforeId: string | null,
): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    if (gate.type === 'dashboard') return fail('unsupported_type')

    const columns = await readColumns(tx, viewId)
    if (!columns.some((c) => c.propertyId === propertyId)) return fail('not_found')
    if (beforeId !== null && !columns.some((c) => c.propertyId === beforeId)) return fail('not_found')

    // 자기 앞으로 옮기기는 아무 일도 아니다 — `moveProperty` 에서 같은 버그를
    // 겪었다(자신을 목록에서 빼면 `findIndex` 가 -1 이 되어 맨 앞으로 날아간다).
    if (beforeId === propertyId) {
      const view = await readView(tx, viewId, ctx.userId)
      return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
    }

    const others = columns.filter((c) => c.propertyId !== propertyId)
    const at = beforeId === null ? others.length : others.findIndex((c) => c.propertyId === beforeId)
    const prev = at > 0 ? (others[at - 1]?.orderKey ?? null) : null
    const next = at < others.length ? (others[at]?.orderKey ?? null) : null

    await tx.query(
      `UPDATE view_property SET order_idx = $3 WHERE view_id = $1 AND property_id = $2`,
      [viewId, propertyId, orderKeyBetween(prev, next)],
    )
    if (gate.personal) await touchPersonalView(tx, viewId)

    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

// ── 삭제 ──────────────────────────────────────────────────────────────

/**
 * 뷰를 지운다. `view_property` 는 CASCADE 로 함께 사라진다.
 *
 * **data source 의 마지막 뷰는 지울 수 없다**(8e-1 — 그 전에는 데이터베이스의 마지막 뷰). 뷰가 없는 data source 는 어느 탭에서도 열 수
 * 없고, 그 행 · 속성 · 템플릿에 닿을 길이 사라진다. 데이터베이스의 마지막 뷰도 그 소스의 마지막 뷰이므로 함께 막힌다. 노션은 이때
 * "뷰만 지울지, data source 까지 지울지"를 묻는다 — data source 를 지우는 길이 생기면 그 물음이 이 거부를 대신한다(HANDOFF §7).
 *
 * 세는 것은 **공유 뷰만**이다(OV-1) — 개인 뷰는 남에게 없는 것이라 그것만 남으면 남들은 그 소스를 열 수 없다. 개인 뷰는 언제나 지운다.
 */
export async function deleteView(ctx: SessionContext, viewId: string): Promise<ViewResult<null>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    // 위젯은 대시보드의 일부다 — 지우는 길은 `removeDashboardWidget`(배치에서도 뺀다)
    if (gate.ownerKind !== 'database_view') return fail('not_found')

    // 그 소스의 행을 그리는 공유 뷰가 하나는 남아야 한다 — 대시보드는 행을 그리지 않으므로 세지 않는다(DB-1)
    if (!gate.personal && gate.type !== 'dashboard') {
      const count = await tx.queryOne<{ n: string }>(
        `SELECT count(*) AS n FROM view v
          WHERE v.database_id = $1 AND v.data_source_id = $2 AND v.owner_kind = 'database_view' AND v.type <> 'dashboard'
            AND ${sharedViewSql('v')}`,
        [gate.databaseId, gate.dataSourceId],
      )
      if (Number(count.n) <= 1) return fail('last_view')
    }

    await tx.query(`DELETE FROM view WHERE id = $1`, [viewId])
    return { ok: true, value: null } as const
  })
}

// ── 복제 · 모두에게 내놓기 (OV-1) ─────────────────────────────────────

/**
 * 뷰를 복제한다 — 설정 전부 · 열의 설정(`view_property`) · 손으로 둔 차례(`row_position`)를 새 뷰로 베낀다. 자기 무리(공유 탭 · 내 개인 탭)의
 * 맨 뒤에 선다. 이름은 데이터베이스 복제와 같은 꼬리(`COPY_SUFFIX`)를 붙인다.
 *
 *   · `personal: true`  — 내 개인 뷰로. 볼 수 있으면 된다. 내 개인 필터 · 정렬을 **합친** 값(내가 보던 그대로)이 새 뷰의 것이 된다. 기본
 *                         템플릿은 싣지 않는다(개인 뷰에 걸지 않는다).
 *   · `personal: false` — 공유 뷰로. `edit_structure`(잠기면 거부) · 공유 층만 베낀다(내 개인 필터는 나의 것이다).
 *
 * 폼 · 대시보드 · 위젯은 복제하지 않는다(폼의 질문 · 공개 토큰, 대시보드의 위젯이 따로 산다). 줄은 문장 하나(`INSERT … SELECT`)로 베낀다 —
 * 손 순서가 행마다 하나라 많은 표에서도 왕복이 늘지 않는다. 뷰의 칸은 이름을 적지 않고 **행째** 베낀다 — 칸이 늘어도 빠지지 않는다.
 */
export async function duplicateView(ctx: SessionContext, viewId: string, options: { readonly personal: boolean }): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (!options.personal) {
      const open = await openDatabase(tx, ctx, gate.databaseId, 'edit_structure')
      if (isFailure(open)) return open
    }
    if (gate.ownerKind !== 'database_view' || gate.type === 'form' || gate.type === 'dashboard') return fail('unsupported_type')

    const source = await readView(tx, viewId, ctx.userId)
    if (source === null) return fail('not_found')
    const orderKey = await reserveLastTab(tx, gate.databaseId, options.personal ? ctx.userId : null)
    if (isFailure(orderKey)) return orderKey

    const copyId = randomUUID()
    // 글자(코드 포인트)를 자르지 않게 — 상한은 `normalizeName` 과 같은 UTF-16 길이다
    let name = source.name
    while (name.length + COPY_SUFFIX.length > MAX_VIEW_NAME_LENGTH) name = [...name].slice(0, -1).join('')
    const changed: Record<string, unknown> = {
      id: copyId,
      name: `${name}${COPY_SUFFIX}`,
      order_idx: orderKey,
      owner_user_id: options.personal ? ctx.userId : null,
      ...(options.personal ? { filter: copiedFilter(source.effectiveFilter), sorts: source.effectiveSorts, default_template_page_id: null } : {}),
    }
    await tx.query(
      `INSERT INTO view
       SELECT r.* FROM view v, jsonb_populate_record(v, $2::jsonb || jsonb_build_object('created_at', now(), 'updated_at', now())) r
        WHERE v.id = $1`,
      [viewId, JSON.stringify(changed)],
    )
    await tx.query(
      `INSERT INTO view_property
       SELECT r.* FROM view_property vp, jsonb_populate_record(vp, jsonb_build_object('view_id', $2::uuid)) r WHERE vp.view_id = $1`,
      [viewId, copyId],
    )
    await tx.query(
      `INSERT INTO row_position (view_id, group_key, row_id, order_idx)
       SELECT $2, rp.group_key, rp.row_id, rp.order_idx FROM row_position rp WHERE rp.view_id = $1`,
      [viewId, copyId],
    )

    const view = await readView(tx, copyId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/** 개인 층의 "필터 없음"(빈 묶음 — `NO_FILTER`)은 뷰 자신의 필터로는 없음(null)이다. */
function copiedFilter(filter: FilterNode | null): FilterNode | null {
  return filter !== null && isGroup(filter) && filter.children.length === 0 ? null : filter
}

/**
 * 내 개인 뷰를 **모두에게** 내놓는다 — 공유 탭의 맨 뒤에 선다. 모두가 보는 표의 모양이 하나 느는 일이라 공유 뷰를 만들 때와 같은 것을 묻는다
 * (`edit_structure` · 잠기면 거부). 거꾸로(공유 → 개인)는 없다 — 남이 쓰던 탭이 사라진다. 이미 공유 뷰면 그대로 둔다(자리도).
 */
export async function shareView(ctx: SessionContext, viewId: string): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    const open = await openDatabase(tx, ctx, gate.databaseId, 'edit_structure')
    if (isFailure(open)) return open
    if (gate.personal) {
      const orderKey = await reserveLastTab(tx, gate.databaseId, null)
      if (isFailure(orderKey)) return orderKey
      await tx.query(`UPDATE view SET owner_user_id = NULL, order_idx = $2, updated_at = now() WHERE id = $1`, [viewId, orderKey])
    }
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

// ── 탭의 자리 ─────────────────────────────────────────────────────────

/**
 * 그 데이터베이스의 **공유** 탭 순서를 바꾸는 쓰기를 한 줄로 세운다 — 데이터베이스 행의 잠금(10n-18). 탭을 옮기기 · 새 탭(맨 뒤 키)이 쓴다. 잠근
 * 뒤 탭을 읽는 것은 **다음 문장**이어야 한다(그 문장의 스냅샷이 앞선 쓰기를 본다).
 *
 * `FOR NO KEY UPDATE` — 저희끼리는 줄을 서되, 그 행을 가리키는 새 줄의 FK 검사(`FOR KEY SHARE`)와는 서로 기다리지 않는다. 개인 뷰를 넣는
 * 명령도 그 검사를 하므로(OV-1) `FOR UPDATE` 면 보기만 하는 사람의 만들기 · 복제가 끝날 때까지 모두의 탭 명령이 선다.
 */
async function lockTabs(tx: Tx, databaseId: string): Promise<void> {
  await tx.query(`SELECT id FROM database WHERE id = $1 FOR NO KEY UPDATE`, [databaseId])
}

/**
 * 뷰 탭을 옮긴다 — "이 뷰를 `before` 앞에"(null 이면 맨 뒤) · §7 정리 10n-18 (F-04-01 *"탭 드래그 재정렬"*).
 *
 * 정본: §3.6 [보강] 뷰 탭 순서 바꾸기 — 그 데이터베이스의 탭(폼 포함) 사이의 키를 새로 낸다. 권한은 `edit_structure`(잠기면 막는다).
 * 그 데이터베이스의 뷰 행을 잠근 뒤 이웃을 읽는다 — 두 사람이 같은 자리로 옮겨도 키가 겹치지 않는다. 이미 그 자리면 쓰지 않는다.
 *
 * 공유 탭과 내 개인 탭은 저마다의 무리다(OV-1) — 옮기기는 같은 무리 안에서만이고, `before` 가 다른 무리의 탭이면 거부한다(`invalid_position` ·
 * 남의 개인 탭을 주어도 같은 답이라 있는지 알 수 없다). 개인 탭은 내 것만 움직이므로 구조 권한 · 잠금을 묻지 않는다.
 * 답은 옮긴 뒤의 **그 무리**의 탭 순서(id 들)다.
 */
export async function moveView(
  ctx: SessionContext,
  viewId: string,
  before: string | null,
): Promise<ViewResult<readonly string[]>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    if (gate.ownerKind !== 'database_view') return fail('not_found') // 위젯은 탭이 아니다

    // 그 데이터베이스의 탭 바꾸기를 한 줄로 세운다 — 잠근 **다음 문장**의 스냅샷이 앞선 옮기기를 모두 본다(READ COMMITTED 는 문장마다 새
    // 스냅샷). 뷰 행을 `FOR UPDATE` 로 잠그는 것으로는 모자랐다 — 기다린 뒤 값은 새것이 오지만 정렬은 옛 값으로 이미 끝나, 여럿이 같은
    // 이웃을 보고 같은 키를 냈다(탭 여덟을 한꺼번에 옮긴 검사 · HANDOFF §3.3)
    const owner = gate.personal ? ctx.userId : null
    if (owner === null) await lockTabs(tx, gate.databaseId)
    else await lockPersonalTabs(tx, gate.databaseId, owner)
    // 자기 자신을 `before` 로 주면 아래의 이웃(자기를 뺀 탭)에서 찾지 못해 거부된다
    const tabs = await tx.query<{ id: string; order_idx: string }>(
      `SELECT id, order_idx FROM view
        WHERE database_id = $1 AND owner_kind = 'database_view' AND owner_user_id IS NOT DISTINCT FROM $2::uuid
        ORDER BY order_idx, id`,
      [gate.databaseId, owner],
    )
    const others = tabs.filter((t) => t.id !== viewId)
    const at = before === null ? others.length : others.findIndex((t) => t.id === before)
    if (at < 0) return fail('invalid_position')

    // 이미 그 자리 — 옮긴 뒤의 차례가 지금과 같다
    const order = [...others.slice(0, at).map((t) => t.id), viewId, ...others.slice(at).map((t) => t.id)]
    if (order.every((id, i) => tabs[i]?.id === id)) return { ok: true, value: order } as const

    const prev = others[at - 1]?.order_idx ?? null
    const next = others[at]?.order_idx ?? null
    // 같은 키가 둘이면(옛 자료 · 동시 쓰기의 흔적) 그 사이에 낼 수 없다 — 뒤의 키를 기준으로만 낸다
    const key = prev !== null && next !== null && prev >= next ? orderKeyBetween(prev, null) : orderKeyBetween(prev, next)
    await tx.query(`UPDATE view SET order_idx = $2, updated_at = now() WHERE id = $1`, [viewId, key])
    return { ok: true, value: order } as const
  })
}

/** 정렬 키 상한을 화면이 읽을 수 있게 다시 내보낸다. */
export { MAX_SORT_KEYS }
