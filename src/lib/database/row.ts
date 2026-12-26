/**
 * DB 행 · 셀 쓰기 — W8-a (F-03-16)
 *
 * 정본: 00-canonical-data-model.md §3.5 (`page` · `page_property_value`,
 *       불변식 R1~R4 · C1~C3) · 판결 C-3 (DB 행은 block 의 행) · X-4 (셀은 CRDT 밖)
 *       · X-6 (셀 쓰기는 `block.version` 을 올리는 3번째 쓰기자)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 행을 만드는 것은 블록을 만드는 것이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 판결 C-3: **DB 행은 `block` 테이블의 행이다.** `row_page` 같은 별도 엔티티를
 * 만들지 않는다(CLAUDE.md 절대 제약 3). 그래서 행 생성은
 * `block`(type='page', parent_type='data_source') + `page` 두 INSERT 이고,
 * 마이그레이션 0013 의 R3 트리거가 그 쌍이 어긋나는 것을 막는다.
 *
 * 순서는 `block.order_key` 이고 삭제는 `block.lifecycle` 이다 — `page` 표에
 * `order_idx`·`deleted_at` 이 **없는** 이유(R4).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 제목의 정본은 EAV 이고, `block.properties.title` 은 투영이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 행의 제목은 `title` 타입 프로퍼티의 **셀 값**이다. 그런데 블록 제목을 읽는
 * 코드가 이미 여럿이다 — breadcrumb(`listAncestors`) · 최근 방문 · 검색 색인
 * (`search_document.title_text`) · 페이지 화면. 그것들은 전부
 * `block.properties.title` 을 본다.
 *
 * 그래서 **셀을 쓸 때 `block.properties.title` 로 투영한다.** 방향은 한쪽뿐이다:
 *
 *   page_property_value(title 프로퍼티)  ──투영──▶  block.properties.title
 *
 * 반대 방향은 없다. 그래서 `renamePage()` 를 DB 행에 부르면 투영이 어긋나므로
 * 그 함수가 DB 행을 **거부한다**(`page.ts` 의 가드).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 사이드카는 같은 트랜잭션, 같은 문장에서 쓴다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본: *"정렬/필터/인덱싱용 사이드카. value 에서 파생, **같은 트랜잭션에서
 * 동시 갱신**."* 파생 규칙은 `property-types.ts` 의 `deriveSidecars()` 하나뿐이고
 * 이 파일은 그것을 부른다 — 규칙을 두 벌로 만들면 "정렬은 맞는데 필터는 틀린"
 * 구간이 생긴다.
 *
 * `properties_cache` 와 `search_tsv` 는 **쓰지 않는다.** 마이그레이션 0014 의
 * 트리거가 쓴다(불변식 R2). 여기서 쓰면 정본이 둘이 된다.
 */

import { randomUUID } from 'node:crypto'

import { recordPageEditIn } from '../analytics/page-edit.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { isUuid, type WorkspaceId } from '../ids.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import { recordActivity, recordCoalescedActivity, type ActivityActor } from '../notification/activity.ts'
import { apiPropertyIdsOf, emitNodeEventIn, emitPropertiesChangedIn } from '../api/webhook-emit.ts'
import { notifyAssigned } from '../notification/fanout.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { trashSubtreeRows } from '../block/trash-rows.ts'
import { titleFromPlainText } from '../block/page.ts'
import { readPageIcon, type PageIcon } from '../block/page-icon.ts'
import { toPlainText, type ValidationIssue } from '../contracts/rich-text.ts'
import { indexPageTitle } from '../search/index-page.ts'
import {
  deriveSidecars,
  emptyValue,
  isEmptyValue,
  isMvpPropertyType,
  optionValue,
  validateCellValue,
  type CellValue,
  type DateValue,
  type MvpPropertyType,
} from './property-types.ts'
import { issueUniqueSeq } from './unique-id.ts'
import { withVerificationExpiry } from './verification-cell.ts'
import { routeCellsEdited, routeRowAdded, type WriteOrigin } from '../automation/trigger-route.ts'
import { routeAutofillEdited, routeAutofillRowAdded } from '../ai/autofill-route.ts'
import { applyPeopleChanges, checkPeopleChanges, peopleIdsOf, peopleIssuesIn, withoutLeftPeople } from './people.ts'
import { fileIssuesIn } from './file-cells.ts'
import { optionIssuesIn, withoutMissingOptions } from './options.ts'
import { filterPrefill } from './filter-prefill.ts'
import type { FilterNode } from './filter.ts'
import { planShift } from './dependency-shift.ts'
import { loadShiftContext } from './dependency-shift-db.ts'
import { ROW_ORIGIN_COLUMNS, rowOriginOf } from './row-origin.ts'

/** 한 번에 읽는 행 수. 뷰의 "더 보기"는 W8-b 다. */
export const DEFAULT_ROW_LIMIT = 50
export const MAX_ROW_LIMIT = 200

export type RowCell = {
  readonly propertyId: string
  readonly value: CellValue
}

export type RowSummary = {
  readonly id: string
  /** `title` 프로퍼티 셀의 평문. 없으면 빈 문자열(화면이 "제목 없음"을 고른다). */
  readonly title: string
  /** 행 페이지의 아이콘(8c-3a · `format.page_icon` — 셀이 아니다). 없으면 null. 쓰기 응답도 이 모양이라 셀을 고쳐도 아이콘이 남는다. */
  readonly icon: PageIcon | null
  readonly orderKey: string
  /** `properties_cache` 를 그대로 준다 — 트리거가 유지하는 읽기 모델이다. */
  readonly properties: Readonly<Record<string, unknown>>
  /**
   * 고유 ID 의 번호(`page.unique_seq` · 2a-1). 셀이 아니라 행에 있다(불변식 C1) — 접두사는 컬럼(`UniqueIdColumn`)이 싣는다.
   * ID 프로퍼티가 없던 동안 만든 행 · 템플릿은 null.
   */
  readonly uniqueSeq: number | null
  readonly createdAt: Date
  /** 만든 사람(PT-3 · `block.created_by`) — 익명 폼 제출 행은 null. */
  readonly createdBy: string | null
  readonly lastEditedAt: Date
  /** 마지막으로 고친 사람(PT-3 · `block.last_edited_by`). */
  readonly lastEditedBy: string | null
  /** "API 로"(AC-4 · `row-origin.ts`) — 만든 · 마지막 편집이 개인 토큰으로 왔으면 참(참일 때만 싣는다). */
  readonly createdViaApi?: true
  readonly lastEditedViaApi?: true
  /** AI 자동 채우기가 쓴 칸의 속성 id(AF-1 · `filled_by = 'ai'` — 있을 때만 싣는다). 칸의 "AI 로 채움" 표. */
  readonly aiFilled?: readonly string[]
  /** 행 페이지가 잠겼다(LO-1 · `row-origin.ts` — 잠겼을 때만 싣는다). */
  readonly locked?: true
  /** `block.version` [X-6]. 낙관적 잠금에 쓴다. */
  readonly version: string
  /** 종속 관계로 따라 옮겨진 행 id(TL-5 ⑤) — 쓰기 응답에만 있다. 없으면 옮긴 행이 없다. */
  readonly shifted?: readonly string[]
}

export type RowFailure =
  | 'not_found'
  | 'forbidden'
  | 'schema_conflict'
  | 'unknown_property'
  /** 읽기 전용 프로퍼티는 셀을 쓸 수 없다(F-03-16 엣지 케이스). */
  | 'readonly_property'
  | 'invalid_value'
  | 'version_conflict'
  /** 데이터베이스(구조) · 행 페이지가 잠겼다(7f-2 · F-06-16) — 풀어야 고친다. */
  | 'locked'
  /** 날짜를 바꾸면 따라 옮겨질 행 중 이 사람이 못 고치는 행이 있다 — 원래 쓰기까지 통째로 거부(TL-5 ⑤ · 부분 적용 금지). */
  | 'shift_forbidden'
  /** 한 번에 옮길 행(200)을 넘는다 — 원래 쓰기까지 거부(TL-5 ④). */
  | 'shift_too_large'

export type RowResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly reason: RowFailure
      readonly issues?: readonly ValidationIssue[]
      readonly currentVersion?: string
    }

// ── 스키마 · 권한 ─────────────────────────────────────────────────────

type PropertyMeta = { id: string; type: string; writable: string; order_idx: string; config: unknown }

type DataSourceGate = {
  dataSourceId: string
  containerId: string
  schemaVersion: string
  properties: Map<string, PropertyMeta>
  titlePropertyId: string | null
}

/**
 * data_source 를 열고 권한과 스키마를 함께 읽는다.
 *
 * 셀 쓰기는 **`edit_content`** 를 묻는다. 스키마 변경(`edit_structure`)과 다른
 * capability 이고, 정본 §3.3 의 database 매트릭스가 그 둘을 갈라 놓은 이유가
 * "값은 고치지만 컬럼은 못 고치는 사람"이다(`property.ts` 머리말 참조).
 *
 * **행을 더하는 문(`create_child`)은 볼 수 없어도 연다**(6f-2b-1) — "만들기만"(`create` 레벨)은 데이터베이스를 못 보면서 행을 더한다
 * (06 F-06-10). 돌려주는 것은 스키마뿐이고, 만든 행을 다시 보는 것은 그 행의 판정(만든 사람 규칙)이다. 다른 문은 보는 것이 먼저다.
 * 셀 쓰기는 이 문이 아니라 그 행의 권한으로 묻는다(`openRowCells`).
 */
export async function openDataSource(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  need: 'view' | 'edit_content' | 'create_child' | 'edit_structure',
): Promise<DataSourceGate | RowResult<never>> {
  const ds = await loadLiveDataSource(tx, ctx, dataSourceId)
  if (ds === null) return { ok: false, reason: 'not_found' } as const

  const caps = await effectiveCaps(tx, ctx, ds.container_id)
  if (need === 'create_child') {
    if (!can(caps, 'create_child')) return { ok: false, reason: can(caps, 'view') ? 'forbidden' : 'not_found' } as const
  } else {
    if (!can(caps, 'view')) return { ok: false, reason: 'not_found' } as const
    if (need !== 'view' && !can(caps, need)) return { ok: false, reason: 'forbidden' } as const
  }
  // 이 문은 행(데이터)과 템플릿(구조)이 함께 쓴다 — 데이터베이스 잠금은 **구조를 여는 쪽만** 막는다(7f-2). 행 · 셀은 그대로다.
  if (need === 'edit_structure' && (await isLocked(tx, ds.container_id))) return { ok: false, reason: 'locked' } as const

  return readSchemaGate(tx, dataSourceId, ds)
}

/**
 * 셀을 쓰는 문 — **그 행의 권한으로 묻는다**(6f-2b-1). 셀은 그 행의 것이다. 행은 데이터베이스에서 상속하므로 보통은 데이터베이스와
 * 같은 답이고, 행 단위 규칙(만든 사람 → 편집) · 행에 따로 준 부여가 있으면 그 행의 답이다 — "만들기만 + 만든 사람 → 편집" 이 자기
 * 행의 칸을 고치는 길이다. 못 보면 not_found · 보지만 못 고치면 forbidden.
 */
async function openRowCells(tx: Tx, ctx: SessionContext, rowId: string, dataSourceId: string): Promise<DataSourceGate | RowResult<never>> {
  const ds = await loadLiveDataSource(tx, ctx, dataSourceId)
  if (ds === null) return { ok: false, reason: 'not_found' } as const
  const caps = await effectiveCaps(tx, ctx, rowId)
  if (!can(caps, 'view')) return { ok: false, reason: 'not_found' } as const
  if (!can(caps, 'edit_content')) return { ok: false, reason: 'forbidden' } as const
  return readSchemaGate(tx, dataSourceId, ds)
}

type LiveDataSource = { id: string; container_id: string; schema_version: string }

/** 이 워크스페이스의 살아 있는 data source(그 데이터베이스도 살아 있다). */
async function loadLiveDataSource(tx: Tx, ctx: Pick<SessionContext, 'workspaceId'>, dataSourceId: string): Promise<LiveDataSource | null> {
  return tx.queryMaybe<LiveDataSource>(
    `SELECT ds.id, ds.owner_database_id AS container_id, ds.schema_version
       FROM data_source ds
       JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
    [dataSourceId, ctx.workspaceId],
  )
}

/** 문을 지난 뒤의 스키마 — 살아 있는 속성들. */
async function readSchemaGate(tx: Tx, dataSourceId: string, ds: LiveDataSource): Promise<DataSourceGate> {
  const rows = await tx.query<PropertyMeta>(
    `SELECT id, type, writable, order_idx, config FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL`,
    [dataSourceId],
  )
  return {
    dataSourceId,
    containerId: ds.container_id,
    schemaVersion: ds.schema_version,
    properties: new Map(rows.map((r) => [r.id, r])),
    titlePropertyId: rows.find((r) => r.type === 'title')?.id ?? null,
  }
}

/** 행 명령의 실패인가. 게이트(`openDataSource`)의 결과를 좁히는 데 쓴다 — `template.ts` 도 같은 게이트를 연다. */
export function isRowFailure<T>(v: T | RowResult<never>): v is RowResult<never> {
  return typeof v === 'object' && v !== null && 'ok' in v
}

// ── 기본값 ────────────────────────────────────────────────────────────

/**
 * 새 행이 받는 기본 셀 — **status 의 기본 옵션 하나뿐이다**(F-03-05: *"status 는 노션에서 유일하게 기본 옵션을 갖는
 * 프로퍼티다. 신규 행은 그 옵션을 자동으로 받는다"* · F-03-21 의 유일한 예외).
 *
 * 호출자가 그 프로퍼티의 셀을 **보냈으면 그것이 이긴다 — 빈 값이어도.** 보드의 "상태 없음" 열의 `+` 가 빈 값을
 * 명시해 보내는 이유가 이것이다(`board-drag.ts` `prefillCells`): 안 보내면 새 카드가 기본 옵션의 열로 가 버린다.
 *
 * 기본 옵션은 **만들 때만** 적용한다. 셀을 비우는 것을 막지 않는다(`property.ts` `seedStatus` 머리말 · §3.2-29).
 */
export function defaultCells(gate: DataSourceGate, given: readonly RowCell[]): RowCell[] {
  const sent = new Set(given.map((cell) => cell.propertyId))
  const out: RowCell[] = []
  for (const meta of gate.properties.values()) {
    if (meta.type !== 'status' || sent.has(meta.id) || meta.writable === 'readonly') continue
    const id = (meta.config as { default_option_id?: unknown } | null)?.default_option_id
    if (typeof id === 'string' && id.length > 0) out.push({ propertyId: meta.id, value: optionValue('status', id) })
  }
  return out
}

// ── 셀 쓰기 ───────────────────────────────────────────────────────────

type PreparedCell = {
  readonly propertyId: string
  readonly value: CellValue
  readonly sidecars: ReturnType<typeof deriveSidecars>
}

/**
 * 셀들을 검증하고 사이드카를 파생한다. **쓰기 전에 전부 검사한다.**
 *
 * 하나씩 검사하며 쓰면 세 번째 셀이 틀렸을 때 앞의 둘이 이미 들어가 있다 —
 * 트랜잭션이 되돌리지만, 그 경로를 두면 "부분 적용"이 언제 가능한지를 따져야
 * 한다. 전부 통과한 뒤에만 쓴다.
 */
function prepareCells(
  gate: DataSourceGate,
  cells: readonly RowCell[],
): PreparedCell[] | RowResult<never> {
  const prepared: PreparedCell[] = []
  const issues: ValidationIssue[] = []

  for (const cell of cells) {
    const meta = gate.properties.get(cell.propertyId)
    if (meta === undefined) return { ok: false, reason: 'unknown_property' } as const

    // F-03-16: *"읽기 전용 프로퍼티 편집 시도 → 편집 모드 진입 차단."* 화면이
    // 막는 것과 별개로 서버가 막는다 — 화면만 막으면 API 로 우회된다.
    if (meta.writable === 'readonly') return { ok: false, reason: 'readonly_property' } as const

    // 불변식 C1: 자동 메타 4종과 unique_id 는 이 표에 행을 만들지 않는다.
    //            block/page 에서 투영하므로 쓰려는 것 자체가 잘못이다.
    // 불변식 C2: relation 은 relation_edge 가 정본이다.
    if (!isMvpPropertyType(meta.type)) return { ok: false, reason: 'unknown_property' } as const

    const type = meta.type as MvpPropertyType
    const found = validateCellValue(type, cell.value, `cells.${cell.propertyId}`)
    if (found.length > 0) {
      issues.push(...found)
      continue
    }
    prepared.push({
      propertyId: cell.propertyId,
      value: cell.value,
      sidecars: deriveSidecars(cell.value),
    })
  }

  if (issues.length > 0) return { ok: false, reason: 'invalid_value', issues } as const
  return prepared
}

/**
 * 셀을 누가 채웠나(`page_property_value.filled_by`) — 사람 · 자동화(정본 §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑦) · AI 자동 채우기(AF-1 ·
 * [보강 AF-0] ⑤ — 칸의 "AI 로 채움" 표). 사람이 그 칸을 다시 쓰면 `user` 로 돌아온다(그냥 값이다).
 */
export type CellFiller = 'user' | 'automation' | 'ai'

async function writeCells(tx: Tx, rowId: string, cells: readonly PreparedCell[], filledBy: CellFiller = 'user'): Promise<void> {
  for (const cell of cells) {
    // URL · 이메일 · 전화(PT-2)는 빈 글이 칸이 아니다 — 칸 가드(0137)가 빈 글을 막는다. 비우면 칸을 지운다
    // 장소(MP-1)도 — 이름이 비면 칸이 없다(칸 가드 0141)
    if ((cell.value.type === 'url' || cell.value.type === 'email' || cell.value.type === 'phone_number' || cell.value.type === 'place') && isEmptyValue(cell.value)) {
      await tx.query(`DELETE FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, cell.propertyId])
      continue
    }
    await tx.query(
      `INSERT INTO page_property_value (
         page_id, property_id, value,
         num_value, text_value, date_start, date_end, bool_value,
         filled_by, updated_at
       ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (page_id, property_id) DO UPDATE SET
         value      = EXCLUDED.value,
         num_value  = EXCLUDED.num_value,
         text_value = EXCLUDED.text_value,
         date_start = EXCLUDED.date_start,
         date_end   = EXCLUDED.date_end,
         bool_value = EXCLUDED.bool_value,
         filled_by  = EXCLUDED.filled_by,
         updated_at = now()`,
      [
        rowId,
        cell.propertyId,
        JSON.stringify(cell.value),
        cell.sidecars.num,
        cell.sidecars.text,
        cell.sidecars.dateStart,
        cell.sidecars.dateEnd,
        cell.sidecars.bool,
        filledBy,
      ],
    )
  }
}

/**
 * `title` 셀을 `block.properties.title` 로 투영한다.
 *
 * 머리말의 한쪽 방향 규칙. 이 투영이 없으면 행 페이지를 열었을 때 제목이
 * 비어 있고, breadcrumb·최근 방문·검색 색인이 전부 빈 제목을 본다.
 */
/**
 * 담당 알림(6h · 정본 §3.8 [보강] 담당 알림 ①) — 사람 칸마다 **새로 든 사람**에게. `before` 는 쓰기 전의 값(없으면 빈 칸 — 새 행).
 * 템플릿 행은 부르지 않는다(부르는 쪽이 거른다 — R1).
 */
async function notifyNewlyAssigned(
  tx: Tx,
  ctx: ActivityActor,
  rowId: string,
  cells: readonly PreparedCell[],
  before: ReadonlyMap<string, unknown>,
): Promise<void> {
  for (const cell of cells) {
    if (cell.value.type !== 'people') continue
    const had = new Set(peopleIdsOf([before.get(cell.propertyId)]))
    const added = cell.value.people.map((person) => person.id).filter((id) => !had.has(id))
    if (added.length > 0) await notifyAssigned(tx, ctx, { rowId, propertyId: cell.propertyId, userIds: added })
  }
}

/** 이 행의 칸들의 지금 값 — 사람 칸의 "쓰기 전" 을 붙든다(담당 알림). */
async function readCellValues(tx: Tx, rowId: string, propertyIds: readonly string[]): Promise<Map<string, unknown>> {
  if (propertyIds.length === 0) return new Map()
  const rows = await tx.query<{ property_id: string; value: unknown }>(
    `SELECT property_id, value FROM page_property_value WHERE page_id = $1 AND property_id = ANY($2::text[])`,
    [rowId, propertyIds],
  )
  return new Map(rows.map((r) => [r.property_id, r.value]))
}

async function projectTitle(
  tx: Tx,
  rowId: string,
  cells: readonly PreparedCell[],
  titlePropertyId: string | null,
): Promise<void> {
  if (titlePropertyId === null) return
  const titleCell = cells.find((c) => c.propertyId === titlePropertyId)
  if (titleCell === undefined) return

  const plain = titleCell.value.type === 'title' ? toPlainText(titleCell.value.title) : ''
  await tx.query(
    `UPDATE block SET properties = jsonb_set(properties, '{title}', $2::jsonb, true) WHERE id = $1`,
    [rowId, JSON.stringify(titleFromPlainText(plain))],
  )
  // 검색 색인의 제목도 같은 자리 · 같은 트랜잭션에서(10p-1 · 정본 §3.9 [보강] 데이터베이스 행의 제목 색인 ①) — 행은 `renamePage` 를
  // 지나지 않으므로 여기서 쓰지 않으면 전역 검색이 행을 이름으로 찾지 못한다
  await indexPageTitle(tx, rowId, plain)
}

/**
 * `block.version` 을 올린다 — X-6 의 쓰기자 ②(셀/relation/derived 쓰기).
 *
 * `search_document.version` 의 소스이고, 그 값이 오르지 않으면 색인이 이 행을
 * "안 바뀐 것"으로 본다.
 */
async function bumpRow(tx: Tx, ctx: SessionContext, rowId: string): Promise<string> {
  const row = await tx.queryOne<{ version: string }>(
    `UPDATE block SET version = version + 1, last_edited_by = $2, last_edited_at = now()
      WHERE id = $1 RETURNING version`,
    [rowId, ctx.userId],
  )
  return row.version
}

// ── 행 생성 ───────────────────────────────────────────────────────────

export type CreateRowInput = {
  readonly cells?: readonly RowCell[]
  /** 누가 채웠나 — 자동화의 `add_page_to` 가 `automation` 을 준다(5a-2). 없으면 사람. */
  readonly filledBy?: CellFiller
  /** 쓰기의 출처 — DB automation 이 받을지 정한다(5b-2 · 자동화가 쓴 것은 받지 않는다). 없으면 사람. */
  readonly origin?: WriteOrigin
  /** 주면 낙관적 잠금이 된다 — 낡은 스키마로 쓰는 것을 막는다. */
  readonly expectedSchemaVersion?: string
  /**
   * 이 뷰에서 만든다 — 만드는 사람이 보는 그 뷰의 필터(개인 필터 포함). 필터가 정하는 값을 `cells` 가 정하지 않은 칸에 채운다
   * (정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행 · `viewPrefillIn`). 없으면 채우지 않는다.
   */
  readonly viewFilter?: FilterNode | null
  /** 기준 행의 바로 위 · 아래에 선다(행 복제 DR-1 · 행 사이에 새 행 IR-1). 기준이 이 표의 살아 있는 행이 아니면 맨 뒤다. */
  readonly place?: RowPlace
}

/** 새 행이 설 자리 — 기준 행과 그 위 · 아래. */
export type RowPlace = { readonly rowId: string; readonly side: 'above' | 'below' }

/**
 * 뷰의 필터가 정하는 칸 중 지금 쓸 수 있는 것(정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행 ⑥) — `taken`(요청이 준 칸)은 빼고, 맞지 않는
 * 값은 **그 칸만 버린다**: 지워진 · 읽기 전용 · 알 수 없는 속성, 그 속성에 없는 옵션, 떠난 사람. 사용자가 고르지 않은 값 때문에 행 추가가
 * 거부되면 원인을 알 수 없다. 템플릿의 값을 거르는 것과 같은 거르개다(`withoutMissingOptions` · `withoutLeftPeople`).
 */
export async function viewPrefillIn(
  tx: Tx,
  ctx: SessionContext,
  gate: DataSourceGate,
  filter: FilterNode | null | undefined,
  taken: ReadonlySet<string>,
): Promise<RowCell[]> {
  const candidates = filterPrefill(filter, (id) => gate.properties.get(id)?.type, ctx.userId).filter((cell) => {
    if (taken.has(cell.propertyId)) return false
    const meta = gate.properties.get(cell.propertyId)
    return (
      meta !== undefined &&
      meta.writable !== 'readonly' &&
      isMvpPropertyType(meta.type) &&
      meta.type === cell.value.type &&
      validateCellValue(meta.type, cell.value, `prefill.${cell.propertyId}`).length === 0
    )
  })
  if (candidates.length === 0) return []
  const kept = await withoutLeftPeople(tx, ctx.workspaceId, await withoutMissingOptions(tx, candidates))
  // 떠난 사람만 있던 칸은 비었다 — 적지 않는다
  return kept.filter((cell) => cell.value.type !== 'people' || cell.value.people.length > 0)
}

/**
 * 행을 만든다. **맨 뒤**에 붙는다.
 *
 * `create_child` 를 묻는다. 정본 §3.3 의 database 매트릭스에 `create` 레벨이
 * 따로 있는 이유가 이것이다 — 폼 제출처럼 "내용은 못 보면서 행만 추가"하는
 * 경우가 있다(규칙 A2 가 경계하는 그 지점).
 *
 * ⚠ 지금은 그 레벨을 데이터베이스 노드에 **직접 부여할 수 없다**(HANDOFF §7 —
 *   `resolveCaps` 가 대상 종류를 'page' 로 고정한다). 상속받은 `edit`·
 *   `full_access` 에는 `create_child` 가 들어 있으므로 정상 동작한다.
 */
export async function createRow(
  ctx: SessionContext,
  dataSourceId: string,
  input: CreateRowInput = {},
): Promise<RowResult<RowSummary>> {
  return withCommandTransaction((tx) => createRowIn(tx, ctx, dataSourceId, input))
}

/**
 * `createRow` 의 트랜잭션 안쪽. **행을 만드는 다른 명령이 같은 트랜잭션에서 부른다.**
 *
 * 템플릿 행(`template.ts` · F-08-02)이 이 길로 태어난다. 템플릿도 행이므로(C-3 의 연장) 만드는 길을 따로 파지
 * 않는다 — 갈라지는 것은 `page.is_template` 한 칸과 **묻는 권한**뿐이다:
 *
 *   일반 행   `create_child`    — 폼 제출처럼 "내용은 못 보면서 행만 추가"하는 자리가 있다(규칙 A2)
 *   템플릿    `edit_structure`  — 모두의 `New ▾` 목록을 바꾸는 일이다. `create_child` 만 가진 사람이 다른 사람이
 *                                 만들 행의 초기 상태를 정하게 두지 않는다(08 F-08-02 의 *"DB 편집 권한 없음 →
 *                                 목록 노출은 하되 생성 불가"* 가 가르는 자리)
 *
 * 그 구분은 데이터베이스에 준 "내용 편집" · "만들기만" 레벨(6f-1 · 정본 §3.3 [보강] 데이터베이스의 레벨)에서 드러나고,
 * `template.db.test.ts` ③ 이 가른다. 템플릿 만들기는 `createTemplate` 이 같은 게이트를 먼저 묻는다(두 겹) — 이 줄 하나만
 * 풀어도 검사는 통과한다. 이 줄은 `createTemplate` 을 거치지 않는 새 길을 위한 겹이다.
 */
export async function createRowIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  input: CreateRowInput & {
    readonly isTemplate?: boolean
  } = {},
): Promise<RowResult<RowSummary>> {
  const isTemplate = input.isTemplate === true
  {
    const gate = await openDataSource(tx, ctx, dataSourceId, isTemplate ? 'edit_structure' : 'create_child')
    if (isRowFailure(gate)) return gate

    if (
      input.expectedSchemaVersion !== undefined &&
      input.expectedSchemaVersion !== gate.schemaVersion
    ) {
      return { ok: false, reason: 'schema_conflict', currentVersion: gate.schemaVersion } as const
    }

    // 요청이 준 칸 > 뷰의 필터가 정한 값 > 기본값(정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행 ⑤)
    const given = input.cells ?? []
    const prefill = await viewPrefillIn(tx, ctx, gate, input.viewFilter, new Set(given.map((cell) => cell.propertyId)))
    const chosen = [...given, ...prefill]
    const prepared = prepareCells(gate, [...chosen, ...defaultCells(gate, chosen)])
    if (isRowFailure(prepared)) return prepared
    // 사람 칸(6g-1) — 이 워크스페이스의 활동 중인 사람만(정본 §3.5 [보강] 사람 속성 ②)
    // 옵션 칸 — 그 속성의 옵션만(`optionIssuesIn` · HANDOFF §7 의 구멍)
    // 파일 칸(PT-4) — 이 워크스페이스의 파일만
    const strangers = [
      ...(await peopleIssuesIn(tx, ctx.workspaceId, prepared)),
      ...(await optionIssuesIn(tx, prepared)),
      ...(await fileIssuesIn(tx, ctx.workspaceId, prepared)),
    ]
    if (strangers.length > 0) return { ok: false, reason: 'invalid_value', issues: strangers } as const

    return insertRowIn(tx, ctx, gate, dataSourceId, prepared, {
      isTemplate,
      origin: input.origin ?? 'user',
      filledBy: input.filledBy,
      ...(input.place === undefined ? {} : { place: input.place }),
    })
  }
}

/**
 * 공개 폼의 익명 응답을 행으로 넣는다(7a-2a · 정본 §3.6 끝 [보강] 폼 ⑥ ⓑ) — **권한을 묻지 않는다**: 자격은 폼이고 그 판정은 부르는 쪽
 * (`form-submit.ts`)이 이미 했다. 만든 사람 · 활동의 행위자는 NULL · 템플릿이 아니다 · 자동화의 "행이 생겼다" 는 받는다(출처 `user`).
 * 넣기의 몸체는 `createRowIn` 과 같다(`insertRowIn`).
 */
export async function createAnonymousRowIn(
  tx: Tx,
  workspaceId: WorkspaceId,
  dataSourceId: string,
  cells: readonly RowCell[],
): Promise<RowResult<RowSummary>> {
  const ds = await loadLiveDataSource(tx, { workspaceId }, dataSourceId)
  if (ds === null) return { ok: false, reason: 'not_found' } as const
  const gate = await readSchemaGate(tx, dataSourceId, ds)
  const prepared = prepareCells(gate, [...cells, ...defaultCells(gate, cells)])
  if (isRowFailure(prepared)) return prepared
  const badOptions = [...(await optionIssuesIn(tx, prepared)), ...(await fileIssuesIn(tx, workspaceId, prepared))]
  if (badOptions.length > 0) return { ok: false, reason: 'invalid_value', issues: badOptions } as const
  return insertRowIn(tx, { workspaceId, userId: null }, gate, dataSourceId, prepared, { isTemplate: false, origin: 'user' })
}

/**
 * 워크스페이스 멤버만의 폼(7b-1 · 정본 [보강] 폼 ⑨)의 응답 — 익명 응답과 같은 길(쓰기의 자격은 그 폼 · 그 사람의 데이터베이스 권한을
 * 묻지 않는다)이되 **만든 사람 · 활동의 행위자가 그 사람**이다. 세션 컨텍스트는 신원으로만 쓴다(권한 판정에 넣지 않는다).
 */
export async function createRespondentRowIn(
  tx: Tx,
  respondent: SessionContext,
  dataSourceId: string,
  cells: readonly RowCell[],
): Promise<RowResult<RowSummary>> {
  const ds = await loadLiveDataSource(tx, { workspaceId: respondent.workspaceId }, dataSourceId)
  if (ds === null) return { ok: false, reason: 'not_found' } as const
  const gate = await readSchemaGate(tx, dataSourceId, ds)
  const prepared = prepareCells(gate, [...cells, ...defaultCells(gate, cells)])
  if (isRowFailure(prepared)) return prepared
  const badOptions = [...(await optionIssuesIn(tx, prepared)), ...(await fileIssuesIn(tx, respondent.workspaceId, prepared))]
  if (badOptions.length > 0) return { ok: false, reason: 'invalid_value', issues: badOptions } as const
  return insertRowIn(tx, { workspaceId: respondent.workspaceId, userId: respondent.userId }, gate, dataSourceId, prepared, {
    isTemplate: false,
    origin: 'user',
  })
}

/**
 * 행 넣기의 몸체 — 사람이 만드는 행(`createRowIn`)과 익명 응답(`createAnonymousRowIn`)이 함께 쓴다. 권한 · 값 검증은 부르는 쪽이 끝냈다.
 * `actor.userId` 가 null 이면 만든 사람 · 고친 사람 · 활동의 행위자가 비어 있다.
 */
async function insertRowIn(
  tx: Tx,
  actor: ActivityActor,
  gate: DataSourceGate,
  dataSourceId: string,
  prepared: readonly PreparedCell[],
  options: { readonly isTemplate: boolean; readonly origin: WriteOrigin; readonly filledBy?: CellFiller; readonly place?: RowPlace },
): Promise<RowResult<RowSummary>> {
  const { isTemplate } = options
  {
    const rowId = randomUUID()
    const container = await tx.queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(
      `SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`,
      [gate.containerId],
    )

    // 형제 삽입을 **줄 세운다** — 다음 줄에서 형제의 마지막 키를 읽어 그 뒤에 새 키를 만드는데, 두 요청이 같은 키를 읽으면
    // 같은 키를 만들어 `ux_block_sibling_order` 에 부딪힌다(한쪽이 500). 페이지 만들기가 부모 행을 잠그는 것과 같은 규칙이다
    // (`block/page.ts` `lockParent`). 부모가 블록이 아니라 data source 라 그 줄을 잡는다 — `FOR NO KEY UPDATE` 인 이유: 다른 표의
    // FK 검사(`FOR KEY SHARE`)는 막지 않고, 스키마 명령의 `FOR UPDATE`(`lockSchema`)와는 서로 기다린다.
    await tx.query(`SELECT 1 FROM data_source WHERE id = $1 FOR NO KEY UPDATE`, [dataSourceId])

    // 형제 중 마지막 키. data_source 직속 형제만 본다(`parent_id = dataSourceId`).
    const last = await tx.queryMaybe<{ order_key: string }>(
      `SELECT order_key FROM block WHERE parent_id = $1 ORDER BY order_key DESC LIMIT 1`,
      [dataSourceId],
    )

    // 자리를 준 행(행 복제 DR-1 · IR-1)은 기준 행의 바로 위 · 아래 — 그쪽 이웃 키와의 사이. 기준이 이 표의 살아 있는 행이 아니면 맨 뒤다.
    let orderKey = orderKeyBetween(last?.order_key ?? null, null)
    let anchorId: string | null = null
    const { place } = options
    if (place !== undefined && isUuid(place.rowId)) {
      const anchor = await tx.queryMaybe<{ id: string; order_key: string }>(
        `SELECT b.id, b.order_key FROM block b JOIN page p ON p.id = b.id
          WHERE b.id = $1 AND b.parent_id = $2 AND b.lifecycle = 'live' AND NOT p.is_template`,
        [place.rowId, dataSourceId],
      )
      if (anchor !== null) {
        const above = place.side === 'above'
        const near = await tx.queryOne<{ order_key: string | null }>(
          `SELECT ${above ? 'max' : 'min'}(order_key) AS order_key FROM block WHERE parent_id = $1 AND order_key ${above ? '<' : '>'} $2`,
          [dataSourceId, anchor.order_key],
        )
        orderKey = above ? orderKeyBetween(near.order_key, anchor.order_key) : orderKeyBetween(anchor.order_key, near.order_key)
        anchorId = anchor.id
      }
    }

    await tx.query(
      `INSERT INTO block (
         id, workspace_id, type, parent_type, parent_id, order_key,
         ancestor_path, perm_scope_id, properties, format,
         created_by, created_at, last_edited_by, last_edited_at
       ) VALUES (
         $1, $2, 'page', 'data_source', $3, $4,
         $5, $6, '{}'::jsonb, '{}'::jsonb,
         $7, now(), $7, now()
       )`,
      [
        rowId,
        actor.workspaceId,
        dataSourceId,
        orderKey,
        // 컨테이너의 경로에 컨테이너 자신을 이어 붙인다 [X-7]. data_source 는
        // 블록이 아니므로 경로에 들어가지 않는다 — 경로는 block id 배열이다.
        [...container.ancestor_path, gate.containerId],
        container.perm_scope_id,
        actor.userId,
      ],
    )
    // R3 트리거가 이 쌍을 검사한다(type · parent_type · data_source_id 일치).
    await tx.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, $3)`, [
      rowId,
      dataSourceId,
      isTemplate,
    ])
    if (anchorId !== null) await positionBeside(tx, anchorId, rowId, place!.side)
    // 고유 ID — 행을 넣은 **뒤에** 묻는다(`unique-id.ts` 머리말의 잠금 순서). 템플릿은 받지 않는다(불변식 U2).
    if (!isTemplate) await issueUniqueSeq(tx, dataSourceId, rowId)
    // 활동 — 행을 만들었다(4d-2). 템플릿은 행이 아니다(표에 서지 않는다)
    if (!isTemplate) await recordActivity(tx, actor, { pageId: rowId, type: 'page.created' })
    // DB automation — 행이 생겼다(5b-2 · 같은 트랜잭션 · 템플릿은 받지 않는다) · AI 자동 채우기의 "만들 때 · 고칠 때"(AF-2 · 같은 출처 규칙)
    if (!isTemplate) await routeRowAdded(tx, { dataSourceId, pageId: rowId, origin: options.origin, actorUserId: actor.userId })
    if (!isTemplate) await routeAutofillRowAdded(tx, { dataSourceId, pageId: rowId, origin: options.origin, actorUserId: actor.userId })
    // 웹훅 — 행(페이지)이 생겼다 · 그 소스의 행이 바뀌었다(API-9 · 폼 응답 · 자동화 · 공개 API 도 이 길이다)
    if (!isTemplate) await emitNodeEventIn(tx, actor, 'created', rowId, 'page')

    if (prepared.length > 0) {
      await writeCells(tx, rowId, prepared, options.filledBy)
      await projectTitle(tx, rowId, prepared, gate.titlePropertyId)
      // 담당 알림(6h) — 새 행의 사람 칸에 든 사람 모두가 새로 든 사람이다. 템플릿은 항목이 아니다(R1)
      if (!isTemplate) await notifyNewlyAssigned(tx, actor, rowId, prepared, new Map())
    }

    const summary = await readRow(tx, rowId)
    if (summary === null) return { ok: false, reason: 'not_found' } as const
    return { ok: true, value: summary } as const
  }
}

/**
 * 기준 행이 선 수동 순서의 자리(`row_position` — 뷰 · 그룹마다)마다 새 행을 바로 위 · 아래에 둔다(DR-1 · IR-1). 자리가 없는 뷰에서는 아무것도
 * 안 한다 — 자리 없는 행은 정상이고(0022) 새 행은 `order_key`(기준 행의 곁)로 선다.
 *
 * 뷰를 id 순으로 잠근다 — `moveViewRow` · 보드의 이동이 같은 뷰 행을 `FOR NO KEY UPDATE` 로 잠그고 자리를 계산하므로, 같은 뷰에서 동시에 자리를 주어도 겹치지 않는다.
 */
async function positionBeside(tx: Tx, anchorId: string, rowId: string, side: RowPlace['side']): Promise<void> {
  const views = await tx.query<{ view_id: string }>(`SELECT DISTINCT view_id FROM row_position WHERE row_id = $1`, [anchorId])
  if (views.length === 0) return
  await tx.query(`SELECT id FROM view WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE`, [views.map((v) => v.view_id)])
  // 잠근 뒤에 읽는다 — 앞의 옮기기가 바꾼 자리를 본다
  const own = await tx.query<{ view_id: string; group_key: string; order_idx: string }>(
    `SELECT view_id, group_key, order_idx FROM row_position WHERE row_id = $1 ORDER BY view_id, group_key`,
    [anchorId],
  )
  const above = side === 'above'
  for (const position of own) {
    const near = await tx.queryOne<{ order_idx: string | null }>(
      `SELECT ${above ? 'max' : 'min'}(order_idx) AS order_idx FROM row_position WHERE view_id = $1 AND group_key = $2 AND order_idx ${above ? '<' : '>'} $3`,
      [position.view_id, position.group_key, position.order_idx],
    )
    const key = above ? orderKeyBetween(near.order_idx, position.order_idx) : orderKeyBetween(position.order_idx, near.order_idx)
    await tx.query(
      `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [position.view_id, position.group_key, rowId, key],
    )
  }
}

// ── 셀 수정 ───────────────────────────────────────────────────────────

export type UpdateCellsInput = {
  readonly cells: readonly RowCell[]
  /**
   * 사람 칸의 더하기 · 빼기(정본 [보강] 사람 속성 ⑫) — 행을 잠근 채 **지금 값에** 적용한다. 두 사람이 같은 칸에 동시에 더해도 둘 다
   * 남는다(통째 값 `cells` 는 마지막 쓰기). 모양은 여기서 본다(`checkPeopleChanges`).
   */
  readonly peopleChanges?: readonly { readonly propertyId: unknown; readonly add?: unknown; readonly remove?: unknown }[]
  /** 누가 채웠나 — 자동화의 액션이 `automation` 을 준다(5a-1). 없으면 사람. */
  readonly filledBy?: CellFiller
  /** 쓰기의 출처 — DB automation 이 받을지 정한다(5b-2 · 자동화가 쓴 것은 받지 않는다). 없으면 사람. */
  readonly origin?: WriteOrigin
  readonly expectedSchemaVersion?: string
  /**
   * 클라이언트가 읽었을 때의 `block.version`.
   *
   * 주면 낙관적 잠금이 된다. 생략하면 LWW 다 — F-03-16 이 *"여러 사용자가 동일
   * 셀 동시 편집 → 셀 단위 잠금 없이 LWW"* 라고 한 기본값이다.
   */
  readonly expectedVersion?: string
  /** 종속 관계의 날짜 자동 이동을 하지 않는다 — 이동으로 옮기는 행의 쓰기가 다시 이동을 부르지 않게(TL-5). */
  readonly noShift?: boolean
  /** 따라 옮기지 않을 행 — 같은 값을 함께 쓰는 행들(여러 행 바꾸기 · MR-1). 고른 행은 고른 값 그대로여야 한다. */
  readonly shiftExclude?: ReadonlySet<string>
}

export async function updateCells(
  ctx: SessionContext,
  rowId: string,
  input: UpdateCellsInput,
): Promise<RowResult<RowSummary>> {
  return withCommandTransaction((tx) => updateCellsIn(tx, ctx, rowId, input))
}

/**
 * `updateCells` 의 트랜잭션 안쪽. **셀을 쓰는 다른 명령이 같은 트랜잭션에서 부른다.**
 *
 * 보드의 카드 이동(`group.ts` `moveRow`)이 "셀 값 + 순서"를 한 트랜잭션에 넣어야 한다(마스터 문서 §5.2 4번:
 * *"2 mutation 을 서버 단일 API 로"*). 셀을 쓰는 규칙(검증 · 사이드카 · 제목 투영 · 버전)을 그쪽에 복사하지
 * 않고 이 함수를 부른다 — 쓰는 길은 하나다.
 */
export async function updateCellsIn(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  input: UpdateCellsInput,
): Promise<RowResult<RowSummary>> {
  {
    // 행을 잠근다. 같은 행의 셀을 동시에 쓰면 `properties_cache` 재생성이
    // 겹치는데, 잠금이 있으면 순서가 정해져 마지막 재생성이 전부를 본다.
    const row = await tx.queryMaybe<{ data_source_id: string; version: string; is_template: boolean }>(
      `SELECT p.data_source_id, b.version, p.is_template
         FROM page p
         JOIN block b ON b.id = p.id
        WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live'
        FOR UPDATE OF b`,
      [rowId, ctx.workspaceId],
    )
    if (row === null) return { ok: false, reason: 'not_found' } as const

    const gate = await openRowCells(tx, ctx, rowId, row.data_source_id)
    if (isRowFailure(gate)) return gate
    // 잠긴 **행 페이지**의 셀(행 제목 포함)은 막는다(7f-2) — 페이지 잠금이 제목을 막는 것과 같다. 데이터베이스 잠금은 셀을 막지
    // 않는다(구조가 아니다). 행을 이미 잠갔으므로 잠그는 명령과 줄을 선다.
    if (await isLocked(tx, rowId)) return { ok: false, reason: 'locked' } as const

    if (
      input.expectedSchemaVersion !== undefined &&
      input.expectedSchemaVersion !== gate.schemaVersion
    ) {
      return { ok: false, reason: 'schema_conflict', currentVersion: gate.schemaVersion } as const
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== row.version) {
      return { ok: false, reason: 'version_conflict', currentVersion: row.version } as const
    }

    // 사람 칸의 더하기 · 빼기 — 행을 잠근 채 지금 값에 적용해 통째 값으로 바꾼다(정본 ⑫ · 바뀌는 칸만). 그 뒤는 통째 쓰기와 같은 길이다.
    const checked = checkPeopleChanges(input.peopleChanges ?? [], input.cells)
    if (!checked.ok) return { ok: false, reason: 'invalid_value', issues: checked.issues } as const
    const stored = await readCellValues(tx, rowId, checked.changes.map((change) => change.propertyId))
    const prepared = prepareCells(gate, [...input.cells, ...applyPeopleChanges(checked.changes, stored)])
    if (isRowFailure(prepared)) return prepared
    // 사람 칸의 쓰기 전 값 — 검사는 새로 드는 사람만 보고(정본 ⑫ⓒ) 담당 알림은 새로 든 사람만 받는다(6h)
    const peopleCells = prepared.filter((cell) => cell.value.type === 'people')
    const before = await readCellValues(tx, rowId, peopleCells.map((cell) => cell.propertyId))
    // 옵션 칸 — 그 속성의 옵션만(`optionIssuesIn` · HANDOFF §7 의 구멍)
    const strangers = [
      ...(await peopleIssuesIn(tx, ctx.workspaceId, prepared, before)),
      ...(await optionIssuesIn(tx, prepared)),
      ...(await fileIssuesIn(tx, ctx.workspaceId, prepared)),
    ]
    if (strangers.length > 0) return { ok: false, reason: 'invalid_value', issues: strangers } as const

    // 종속 관계의 날짜 자동 이동(TL-5) — **쓰기 전에** 계획하고 권한을 본다(하나라도 못 옮기면 원래 쓰기까지 거부)
    const shifting = input.noShift === true ? { ok: true as const, moves: [] as PlannedMove[] } : await planDependencyShift(tx, ctx, rowId, row.data_source_id, gate, prepared, input.shiftExclude)
    if ('reason' in shifting) return shifting

    if (prepared.length > 0) {
      // DB automation — 셀이 바뀐다(5b-2). **쓰기 전에** — 창 전 값을 붙든다
      await routeCellsEdited(tx, {
        dataSourceId: row.data_source_id,
        pageId: rowId,
        propertyIds: prepared.map((cell) => cell.propertyId),
        origin: input.origin ?? 'user',
        actorUserId: ctx.userId,
      })
      // AI 자동 채우기 — 행 페이지를 고쳤다(AF-2 · 자동화의 쓰기 · AI 가 쓴 칸 · 그 속성 자신만의 쓰기는 받지 않는다)
      await routeAutofillEdited(tx, {
        pageId: rowId,
        actorUserId: ctx.userId,
        origin: input.origin ?? 'user',
        filledBy: input.filledBy ?? null,
        propertyIds: prepared.map((cell) => cell.propertyId),
      })
      await writeCells(tx, rowId, prepared, input.filledBy)
      await projectTitle(tx, rowId, prepared, gate.titlePropertyId)
      // 템플릿은 항목이 아니다 — 담당 알림을 내지 않는다(R1)
      await notifyNewlyAssigned(tx, ctx, rowId, row.is_template ? [] : peopleCells, before)
      await bumpRow(tx, ctx, rowId)
      // 활동 — 셀을 고쳤다(4d-2 · 같은 사람 · 같은 행 5분 안이면 접는다) · 편집 수(VA-3 — 행 페이지의 편집 · 60초 창 · 위임은 빼고)
      await recordCoalescedActivity(tx, ctx, { pageId: rowId, type: 'property.updated' })
      await recordPageEditIn(tx, ctx, rowId)
      // 웹훅 — 행의 속성 · 그 소스의 행이 바뀌었다(API-9 · 묶는다)
      await emitPropertiesChangedIn(tx, ctx, rowId, apiPropertyIdsOf(prepared.map((cell) => cell.propertyId), gate.titlePropertyId), {
        dataSourceId: row.data_source_id,
        isTemplate: row.is_template,
      })
    }

    // 옮길 행들 — 같은 트랜잭션 · 같은 행위자, 평범한 셀 쓰기와 같은 길(사이드카 · 버전 · 활동)
    for (const move of shifting.moves) {
      const moved = await updateCellsIn(tx, ctx, move.rowId, {
        cells: [{ propertyId: move.propertyId, value: { type: 'date', date: move.date } }],
        noShift: true,
      })
      if (!moved.ok) return { ok: false, reason: 'shift_forbidden' } as const
    }

    const summary = await readRow(tx, rowId)
    if (summary === null) return { ok: false, reason: 'not_found' } as const
    return { ok: true, value: shifting.moves.length === 0 ? summary : { ...summary, shifted: shifting.moves.map((m) => m.rowId) } } as const
  }
}

type PlannedMove = { readonly rowId: string; readonly propertyId: string; readonly date: DateValue }

/**
 * 날짜 칸을 쓸 때 막힌 행들이 따라 옮겨질 자리를 계획한다(TL-5). 종속 관계가 꺼져 있거나 방식이 `never` 거나 날짜 칸이 아니면 빈 계획이다.
 * 옮길 행마다 `edit_content`(그 행의 권한 · 잠긴 행 포함)가 있어야 한다 — 하나라도 없으면 `shift_forbidden`.
 */
async function planDependencyShift(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  dataSourceId: string,
  gate: DataSourceGate,
  prepared: readonly PreparedCell[],
  exclude?: ReadonlySet<string>,
): Promise<{ ok: true; moves: PlannedMove[] } | { ok: false; reason: 'shift_forbidden' | 'shift_too_large' }> {
  const empty = { ok: true, moves: [] as PlannedMove[] } as const
  const dateCells = prepared.filter((cell) => cell.value.type === 'date')
  if (dateCells.length === 0) return empty

  const moves: PlannedMove[] = []
  for (const cell of dateCells) {
    if (cell.value.type !== 'date') continue
    const loaded = await loadShiftContext(tx, { dataSourceId, databaseId: gate.containerId, rowId, propertyId: cell.propertyId })
    if (loaded === null) continue
    if (loaded === 'tooLarge') return { ok: false, reason: 'shift_too_large' } as const
    const before = await readCellValues(tx, rowId, [cell.propertyId])
    const old = (before.get(cell.propertyId) as { date?: DateValue | null } | undefined)?.date ?? null
    const plan = planShift({
      rowId,
      oldValue: old !== null && typeof old.start === 'string' ? old : null,
      newValue: cell.value.date,
      mode: loaded.mode,
      avoidWeekends: loaded.avoidWeekends,
      edges: loaded.edges,
      values: loaded.values,
    })
    if (!plan.ok) return plan
    for (const [id, date] of plan.moves) if (exclude?.has(id) !== true) moves.push({ rowId: id, propertyId: cell.propertyId, date })
  }
  for (const move of moves) {
    const caps = await effectiveCaps(tx, ctx, move.rowId)
    if (!can(caps, 'view') || !can(caps, 'edit_content') || (await isLocked(tx, move.rowId))) {
      return { ok: false, reason: 'shift_forbidden' } as const
    }
  }
  return { ok: true, moves }
}

/**
 * 셀을 비운다.
 *
 * **행을 지우지 않는다.** 빈 값으로 덮어쓴다 — 타입별로 "비어 있다"의 모양이
 * 다르므로(`emptyValue`) 행을 지우는 것과 다르다. 특히 `checkbox` 는 빈 값이
 * `false` 라서 행을 지우면 `equals false` 필터에서 빠진다.
 */
export async function clearCell(
  ctx: SessionContext,
  rowId: string,
  propertyId: string,
): Promise<RowResult<RowSummary>> {
  return withReadTransaction(async (tx) => {
    const meta = await tx.queryMaybe<{ type: string }>(
      `SELECT pr.type
         FROM page p
         JOIN block b ON b.id = p.id
         JOIN property pr ON pr.data_source_id = p.data_source_id AND pr.id = $2
        WHERE p.id = $1 AND b.workspace_id = $3 AND pr.deleted_at IS NULL`,
      [rowId, propertyId, ctx.workspaceId],
    )
    if (meta === null) return { ok: false, reason: 'not_found' } as const
    if (!isMvpPropertyType(meta.type)) return { ok: false, reason: 'unknown_property' } as const
    return { type: meta.type }
  }).then((pre) =>
    isRowFailure(pre)
      ? pre
      : updateCells(ctx, rowId, {
          cells: [{ propertyId, value: emptyValue(pre.type as MvpPropertyType) }],
        }),
  )
}

// ── 조회 ──────────────────────────────────────────────────────────────

type RowRow = {
  id: string
  order_key: string
  properties_cache: Record<string, unknown> | null
  properties: { title?: unknown } | null
  page_icon: unknown
  /** bigint 라 pg 가 문자열로 준다. */
  unique_seq: string | null
  created_at: Date
  created_by: string | null
  last_edited_at: Date
  last_edited_by: string | null
  created_via_api?: boolean
  last_edited_via_api?: boolean
  row_locked?: boolean
  ai_filled?: string[] | null
  version: string
}

function toRowSummary(row: RowRow): RowSummary {
  const raw = row.properties?.title
  return {
    id: row.id,
    // 투영된 제목을 읽는다. 정본은 EAV 이지만 평문 제목이 필요한 곳은 많고
    // 그때마다 셀을 조인할 이유가 없다(투영의 목적이 그것이다).
    title: Array.isArray(raw)
      ? raw
          .map((r) =>
            typeof r === 'object' && r !== null
              ? String((r as { plain_text?: unknown }).plain_text ?? '')
              : '',
          )
          .join('')
      : '',
    icon: readPageIcon(row.page_icon),
    orderKey: row.order_key,
    properties: withVerificationExpiry(row.properties_cache ?? {}),
    uniqueSeq: row.unique_seq === null ? null : Number(row.unique_seq),
    createdAt: row.created_at,
    createdBy: row.created_by,
    lastEditedAt: row.last_edited_at,
    lastEditedBy: row.last_edited_by,
    ...rowOriginOf(row),
    version: row.version,
  }
}

export async function readRow(tx: Tx, rowId: string): Promise<RowSummary | null> {
  const row = await tx.queryMaybe<RowRow>(
    `SELECT b.id, b.order_key, p.properties_cache, b.properties, b.format -> 'page_icon' AS page_icon,
            p.unique_seq, b.created_at, b.created_by, b.last_edited_at, b.last_edited_by, b.version, ${ROW_ORIGIN_COLUMNS}
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1`,
    [rowId],
  )
  return row === null ? null : toRowSummary(row)
}

export type ListRowsInput = {
  readonly limit?: number
  /** 마지막으로 읽은 행의 `orderKey`. keyset 커서다. */
  readonly after?: string | null
}

/**
 * 행을 `order_key` 순으로 읽는다.
 *
 * 불변식 R1: *"모든 뷰/API 쿼리는 기본 조건으로 `is_template=false` 를 강제한다."*
 * 템플릿 행이 섞이면 사용자가 만든 적 없는 행이 표에 나타난다.
 *
 * 정렬·필터는 W8-b(뷰)의 일이다. 여기는 스키마 순서 그대로다.
 */
export async function listRows(
  ctx: SessionContext,
  dataSourceId: string,
  input: ListRowsInput = {},
): Promise<RowResult<{ rows: RowSummary[]; hasMore: boolean; nextCursor: string | null }>> {
  const limit = Math.min(
    Math.max(1, Math.floor(input.limit ?? DEFAULT_ROW_LIMIT)),
    MAX_ROW_LIMIT,
  )

  return withReadTransaction(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
    if (isRowFailure(gate)) return gate

    const rows = await tx.query<RowRow>(
      `SELECT b.id, b.order_key, p.properties_cache, b.properties, b.format -> 'page_icon' AS page_icon,
              p.unique_seq, b.created_at, b.created_by, b.last_edited_at, b.last_edited_by, b.version, ${ROW_ORIGIN_COLUMNS}
         FROM page p
         JOIN block b ON b.id = p.id
        WHERE p.data_source_id = $1
          AND p.is_template = false            -- 불변식 R1
          AND b.lifecycle = 'live'
          AND ($2::text IS NULL OR b.order_key COLLATE "C" > $2::text COLLATE "C")
        ORDER BY b.order_key COLLATE "C"
        LIMIT $3`,
      [dataSourceId, input.after ?? null, limit + 1],
    )

    const hasMore = rows.length > limit
    const page = rows.slice(0, limit).map(toRowSummary)
    return {
      ok: true,
      value: {
        rows: page,
        hasMore,
        nextCursor: hasMore ? (page[page.length - 1]?.orderKey ?? null) : null,
      },
    } as const
  })
}

// ── 삭제 ──────────────────────────────────────────────────────────────

/**
 * 행을 휴지통으로 보낸다.
 *
 * 행은 `type='page'` 블록이므로 `lifecycle` 축을 그대로 쓴다(X-3). 셀은
 * 건드리지 않는다 — 복원하면 값이 돌아와야 한다.
 *
 * **행도 하위 페이지를 가진다**(TR-2) — 행은 `type='page'` 블록이라 본문에 하위 페이지(그 아래 데이터베이스 · 그 행들까지)를 둘 수 있다.
 * 그래서 `trashPage` 와 같은 `trashSubtreeRows` 로 버린다: 그 아래 살아 있는 페이지가 함께 `trashed`(`trash_root_id` = 이 행) · 이미 따로
 * 버린 것은 그대로(B3). `trashPage` 자체를 쓰지 않는 것은 행의 게이트가 소스의 `edit_content` 이고 부모 본문에서 뗄 참조 노드가 없어서다.
 *
 * **템플릿 행은 이 길로 버리지 않는다**(`is_template = false` · F-08-02). 템플릿을 목록에서 빼는 것은 모두의
 * `New ▾` 를 바꾸는 일이라 `edit_structure` 를 묻는다 — `deleteTemplate`(`template.ts`)이 그 길이다. 행 목록에
 * 나오지 않는 것을 행 명령으로 지울 수 있으면 권한이 두 값이 된다.
 */
export async function trashRow(ctx: SessionContext, rowId: string): Promise<RowResult<null>> {
  return withCommandTransaction((tx) => trashRowIn(tx, ctx, rowId))
}

/**
 * `trashRow` 의 트랜잭션 안쪽 — 여러 행을 한 트랜잭션에서 버리는 명령(`row-bulk.ts` · MR-1)이 행마다 부른다. `gatedDataSourceId` 는 부르는 쪽이
 * 이 트랜잭션에서 `edit_content` 를 **이미 물은** 소스다(권한 판정은 소스마다 한 번) — 다른 소스의 행이면 다시 묻는다.
 */
export async function trashRowIn(tx: Tx, ctx: SessionContext, rowId: string, gatedDataSourceId?: string): Promise<RowResult<null>> {
  const row = await tx.queryMaybe<{ data_source_id: string }>(
    `SELECT p.data_source_id
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND p.is_template = false
      FOR UPDATE OF b`,
    [rowId, ctx.workspaceId],
  )
  if (row === null) return { ok: false, reason: 'not_found' } as const

  if (row.data_source_id !== gatedDataSourceId) {
    const gate = await openDataSource(tx, ctx, row.data_source_id, 'edit_content')
    if (isRowFailure(gate)) return gate
  }

  // TR-2 — 행의 하위 페이지(그 아래 데이터베이스 · 그 행들까지)도 함께 버린다. `trashPage` 와 같은 한 길이다(`trashSubtreeRows` —
  // 이미 따로 버린 자손은 그대로(B3) · 루트는 이 행 · 활동 `page.trashed` · 웹훅 `deleted` 도 거기서 루트에 한 번).
  await trashSubtreeRows(tx, ctx, rowId)
  return { ok: true, value: null } as const
}
