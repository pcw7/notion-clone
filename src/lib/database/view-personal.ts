/**
 * 뷰의 개인 필터 · 정렬 (2h-1 · F-04-17) — `view.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view_user_override`) · 개인 뷰는 [보강 OV-1]
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { checkDashboardFilter } from './dashboard-filter-read.ts'
import { isGroup, validateFilter, validateSorts, type FilterNode, type SortKey } from './filter.ts'
import { readPropertyTypes } from './query.ts'
import { fail, isFailure, openView, readView, type ViewDetail, type ViewResult } from './view-read.ts'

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
    let next: unknown = input.filter
    if (gate.type === 'dashboard') {
      // 대시보드는 필터만 받는다(DG-1) — 속성 열쇠 · 옵션 이름으로 검사한다
      if (input.sorts !== undefined) return fail('unsupported_type')
      const checked = await checkDashboardFilter(tx, ctx, gate.databaseId, viewId, input.filter)
      if (!checked.ok) return fail('invalid_filter', checked.issues)
      next = checked.filter
    } else {
      const types = await readPropertyTypes(tx, gate.dataSourceId)
      if (input.filter !== undefined && input.filter !== null) {
        const issues = validateFilter(input.filter, types)
        if (issues.length > 0) return fail('invalid_filter', issues)
      }
      if (input.sorts !== undefined) {
        const issues = validateSorts(input.sorts, types)
        if (issues.length > 0) return fail('invalid_sorts', issues)
      }
    }
    const filter = input.filter === undefined ? null : JSON.stringify(next ?? NO_FILTER)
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
      const saved = await tx.queryMaybe<{ type: string }>(
        `UPDATE view
            SET filter = CASE WHEN $2::boolean THEN $3::jsonb ELSE filter END,
                sorts = CASE WHEN $4::boolean THEN $5::jsonb ELSE sorts END,
                updated_at = now()
          WHERE id = $1
          RETURNING type`,
        [
          viewId,
          mine.filter !== null,
          mine.filter === null || clears ? null : JSON.stringify(mine.filter),
          mine.sorts !== null,
          mine.sorts === null ? null : JSON.stringify(mine.sorts),
        ],
      )
      // 대시보드의 전체 필터는 위젯의 행을 바꾼다 — 열어 둔 화면은 위젯 뷰의 변경만 보고, 다른 소스의 위젯은 대시보드의 기록을 받지
      // 못한다. 위젯 뷰를 건드려 저마다의 소스에 "뷰가 바뀜" 을 남긴다(정본 §3.6 [보강 DG-1])
      if (saved?.type === 'dashboard') await tx.query(`UPDATE view SET updated_at = now() WHERE dashboard_view_id = $1`, [viewId])
    }
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}
