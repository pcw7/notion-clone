/**
 * 뷰의 컬럼 설정 — 보이기 · 폭 · 줄바꿈 · 집계 · 날짜 형식 · 차례 — `view.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view_property` · 불변식 V1) · 판결 C-6
 *
 * 컬럼의 **모양**(클라이언트도 읽는다)은 `view-columns.ts` 다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { touchPersonalView } from './view-owner.ts'
import { canCalculateColumn, isCalculation } from './calculations.ts'
import { COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN } from './cell-format.ts'
import { storedResultKindIn } from './derived-shape.ts'
import { dateLookOf, isDateFormat, isTimeFormat } from './date-format.ts'
import { fail, isFailure, openView, readColumns, readView, type ViewDetail, type ViewResult } from './view-read.ts'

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
 * 뷰의 열 하나(살아 있는 속성) — 보이기를 고치는 길(데이터베이스 뷰 · 관련 데이터베이스 탭)이 같이 묻는다. 이 뷰의 열이 아니면 `not_found`.
 *
 * F-04-12 엣지 케이스: *"title 프로퍼티 숨김 시도 → 거부(페이지 진입 경로 상실)."* 행을 여는 길이 제목 칸이고, 모든 컬럼을 숨긴 표에서도 제목 열은
 * 남아야 한다(F-04-02: "모든 프로퍼티 숨김 → title 열만 남음"). 화면이 메뉴를 숨기는 것과 별개로 여기서 막는다 — API 로 직접 부르면 화면의 규칙은 없다.
 */
export async function columnFor(
  tx: Tx,
  viewId: string,
  propertyId: string,
  visible: boolean | undefined,
): Promise<{ readonly type: string; readonly config: unknown } | 'not_found' | 'title_required'> {
  const column = await tx.queryMaybe<{ type: string; config: unknown }>(
    `SELECT p.type::text AS type, p.config
       FROM view_property vp JOIN property p ON p.id = vp.property_id
      WHERE vp.view_id = $1 AND vp.property_id = $2 AND p.deleted_at IS NULL`,
    [viewId, propertyId],
  )
  if (column === null) return 'not_found'
  return visible === false && column.type === 'title' ? 'title_required' : column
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

    const existing = await columnFor(tx, viewId, propertyId, input.visible)
    if (typeof existing === 'string') return fail(existing)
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
