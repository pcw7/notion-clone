/**
 * 뷰 — W8-b (F-04-01 Table · F-04-12 표시 프로퍼티 · F-04-09/10 저장된 필터·정렬)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view` · `view_property`,
 *       불변식 VW1~VW3 · V1 · V2) · 판결 C-6
 *       03-database-core.md F-03-17 (뷰는 1급 API 리소스다)
 *
 * 이 파일은 **생성과 수정**이다(HC-8). 계약 · 게이트 · 읽기는 `view-read.ts`, 개인 필터 · 정렬은 `view-personal.ts`, 알림은
 * `view-notices.ts`, 컬럼 설정은 `view-column-settings.ts`, 탭의 삭제 · 복제 · 자리는 `view-tabs.ts`.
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
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import {
  MAX_SORT_KEYS,
  validateFilter,
  validateSorts,
  type FilterNode,
  type SortKey,
} from './filter.ts'
import { readPropertyTypes } from './query.ts'
import { parseRowColorInput, readRowColorRules, stableText, type RowColorRule } from './row-color-rules.ts'
import { isGroupableType, normalizeGroupBy, validateGroupBy, type GroupBy } from './group.ts'
import { mergeTimelineLayout, readTimelineLayout, validateTimelinePatch, type TimelineLayout } from './timeline.ts'
import { mergeChartLayout, readChartLayout, validateChartPatch, type ChartLayout } from './chart.ts'
import { mergeMapLayout, readMapLayout, validateMapPatch, type MapLayout } from './map.ts'
import { galleryMergeIssues, mergeGalleryLayout, readGalleryLayout, validateGalleryPatch, type GalleryLayout } from './gallery.ts'
import {
  readCalendarLayout,
  storedCalendarWeekStart,
  validateCalendarPatch,
  type CalendarLayoutPatch,
} from './calendar.ts'
import { isOpenPagesIn, type OpenPagesIn } from './open-pages.ts'
import {
  isSubItemDisplay,
  isSubItemFilterScope,
  storedSubItemDisplay,
  storedSubItemFilterScope,
  type SubItemDisplay,
  type SubItemFilterScope,
} from './sub-item-scope.ts'
import { readLiveTemplate } from './template.ts'
import { canViewOwnerDatabase } from './source-access.ts'
import {
  DEFAULT_VIEW_NAME,
  MAX_VIEW_NAME_LENGTH,
  fail,
  isFailure,
  openDatabase,
  openView,
  pickGroupProperty,
  readView,
  resolveCalendarLayout,
  resolveTimelineLayout,
  type ViewDetail,
  type ViewResult,
} from './view-read.ts'
import { reserveLastTab } from './view-tabs.ts'
import type { VerticalLinesConfig } from './vertical-lines.ts'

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

/** 정본의 `load_limit` CHECK 과 같은 범위. */
export const MIN_LOAD_LIMIT = 1
export const MAX_LOAD_LIMIT = 200

// 컬럼의 모양은 `view-columns.ts` 에 있다 — 화면(클라이언트)이 `isCellColumn` 을 **값으로** 쓰는데, 이 파일은 DB 모듈을
// 끌어오므로 클라이언트 번들이 가져갈 수 없다(`next build` 가 "Can't resolve 'dns'" 로 죽는다).
export { isCellColumn, type CellColumn, type RelationColumn, type RollupColumn, type ViewColumn } from './view-columns.ts'

function normalizeName(raw: unknown, fallback: string): string | null {
  if (raw === undefined) return fallback
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length === 0 || name.length > MAX_VIEW_NAME_LENGTH) return null
  return name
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
  /** 표의 세로 구분선(VL-1 · F-04-02) — 끄면 `configuration.show_vertical_lines: false` 를 적고 켜면 키를 지운다. 생략하면 그대로 둔다. */
  readonly showVerticalLines?: boolean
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
  if (input.showVerticalLines !== undefined && typeof input.showVerticalLines !== 'boolean') {
    return fail('invalid_layout', [{ path: 'showVerticalLines', message: 'true 또는 false 여야 합니다' }])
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
      ...(input.showVerticalLines === false ? ({ show_vertical_lines: false } satisfies VerticalLinesConfig) : {}),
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
              configuration = CASE WHEN $23::boolean THEN (configuration || $13::jsonb) - 'show_vertical_lines' ELSE configuration || $13::jsonb END,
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
        // 세로 구분선을 다시 켜면 키를 지운다(VL-1)
        input.showVerticalLines === true,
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

/** 정렬 키 상한을 화면이 읽을 수 있게 다시 내보낸다. */
export { MAX_SORT_KEYS }
