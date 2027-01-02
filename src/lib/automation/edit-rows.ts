/**
 * 조건에 맞는 행 고치기 — 조건의 검사와 행 고르기 (EP-1 · F-08-07 `Edit pages in`)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 EP-1]
 *
 * ★ 조건은 조용히 넓어지면 안 된다. 행 읽기(`compileFilter`)는 지워진 속성의 규칙을 빼고 나머지로 거른다 — 여기서 그러면 표의 행 전부가
 * 고쳐진다. 그래서 저장할 때(`action-check.ts`)와 **실행 직전**에 같은 검사(`conditionProblem`)를 하고, 하나라도 맞지 않으면 아무 행도 고치지
 * 않는다. 타입이 바뀌어도 연산자 이름이 겹치면 검사를 지나므로(글 → 선택의 `does_not_equal`) 저장할 때의 속성 타입을 액션에 적어 두고 견준다.
 * 지워진 선택지 · 상태를 가리키는 규칙도 맞지 않는 것이다(`does_not_equal` 이 모든 행이 된다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { refreshDerivedValuesIn } from '../database/derived-values.ts'
import { filterTypeOf, formulaTypeKey, isGroup, isStatusGroupOperator, propertyIdsIn, validateFilter, type FilterLeaf, type FilterNode, type PropertyTypes } from '../database/filter.ts'
import { MAX_BULK_ROWS } from '../database/limits.ts'
import { readOptionsOf } from '../database/options.ts'
import { hasOptionRegistry } from '../database/property-types.ts'
import { compileRowsQuery, readPropertyTypes } from '../database/query.ts'
import { isRowFailure, openDataSource } from '../database/row.ts'
import type { EditPagesInConfig } from './actions.ts'

const leavesOf = (node: FilterNode): FilterLeaf[] => (isGroup(node) ? node.children.flatMap(leavesOf) : [node])

/** 값이 그 타입의 칸과 견줄 수 있는 모양인가 — `validateFilter` 가 보지 않는 것. 어긋난 값은 부정 연산자에서 모든 행이 된다. */
function valueFits(type: string, value: unknown): boolean {
  switch (type) {
    case 'number':
    case 'unique_id':
      return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value))
    case 'checkbox':
      return value === true || value === false || value === 'true' || value === 'false'
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    default:
      return true
  }
}

/**
 * 조건이 기대는 속성 전부의 모양 — 잎의 속성과, 수식이 읽는 속성을 끝까지 따라간다(롤업은 거를 수도 수식이 읽을 수도 없다). 원본이
 * 지워지거나 바뀌면 잎은 그대로인데 값이 비어 `같지 않음` 이 모든 행이 되기 때문이다. 하나라도 지워졌으면 null.
 */
async function shapesOf(tx: Tx, propertyIds: readonly string[]): Promise<Record<string, string> | null> {
  const shapes: Record<string, string> = {}
  let next = [...new Set(propertyIds)]
  while (next.length > 0) {
    const rows = await tx.query<{ id: string; type: string; result_type: string | null; sources: (string | null)[] }>(
      `SELECT p.id, p.type::text AS type, p.config->>'result_type' AS result_type,
              ARRAY(SELECT unnest(ARRAY[d.source_property_id, d.via_relation_id]) FROM property_dependency d WHERE d.dependent_property_id = p.id) AS sources
         FROM property p WHERE p.id = ANY($1::text[]) AND p.deleted_at IS NULL`,
      [next],
    )
    if (rows.length !== next.length) return null
    for (const r of rows) shapes[r.id] = r.type === 'formula' ? formulaTypeKey(r.result_type ?? '') : r.type
    next = [...new Set(rows.flatMap((r) => r.sources))].filter((id): id is string => id !== null && shapes[id] === undefined)
  }
  return shapes
}

const sameShapes = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, shape]) => b[id] === shape)

/**
 * 조건이 그 표의 **지금** 스키마에 맞는가 — 맞지 않으면 true.
 *
 * @param saved 저장할 때 적어 둔 속성의 모양(`filterTypes`) — 실행할 때만 준다. 하나라도 다르거나 빠졌으면 맞지 않는다.
 */
export async function conditionProblem(
  tx: Tx,
  dataSourceId: string,
  filter: FilterNode,
  saved?: Readonly<Record<string, string>>,
): Promise<boolean> {
  const types: PropertyTypes = await readPropertyTypes(tx, dataSourceId)
  if (validateFilter(filter, types, 'filter', 1, { allowCurrentPage: true }).length > 0) return true
  const leaves = leavesOf(filter)
  const shapes = await shapesOf(tx, propertyIdsIn(filter))
  if (shapes === null || (saved !== undefined && !sameShapes(saved, shapes))) return true
  const withValue = leaves.filter((leaf) => leaf.value !== undefined && leaf.value !== null)
  const optionLeaves = withValue.filter((leaf) => hasOptionRegistry(types.get(leaf.property_id)) && !isStatusGroupOperator(leaf.operator))
  const options = await readOptionsOf(tx, [...new Set(optionLeaves.map((leaf) => leaf.property_id))])
  if (optionLeaves.some((leaf) => !(options.get(leaf.property_id) ?? []).some((o) => o.id === leaf.value))) return true
  return withValue.some((leaf) => !valueFits(filterTypeOf(types.get(leaf.property_id))?.type ?? '', leaf.value))
}

/** 액션에 적어 둘 조건의 속성 모양 — `conditionProblem` 을 지난 조건에 대고 부른다. */
export async function filterTypesOf(tx: Tx, filter: FilterNode | null): Promise<Record<string, string>> {
  return filter === null ? {} : ((await shapesOf(tx, propertyIdsIn(filter))) ?? {})
}

export type RowsPick =
  | { readonly ok: true; readonly ids: readonly string[] }
  | { readonly ok: false; readonly reason: 'not_found' | 'forbidden' | 'invalid_filter' | 'too_many_rows' }

/**
 * 조건에 맞는 행의 id — 실행하는 사람이 **볼 수 있는** 살아 있는 행만(행 읽기와 같은 술어 · 템플릿 · 휴지통 제외). 상한(200)을 넘으면 하나도
 * 고치지 않게 거절한다(201개까지만 읽는다). 부르는 쪽(`engine.ts`)이 그 표를 쥐고 있어야 한다 — 검사와 고르기 사이에 스키마가 바뀌지 않게.
 *
 * @param where.currentPageId "이 페이지"(일하는 행) — 없으면 그 조건은 아무것도 맞지 않는다
 * @param where.today 실행하는 사람의 오늘(상대 날짜 조건)
 */
export async function pickRows(
  tx: Tx,
  ctx: SessionContext,
  config: EditPagesInConfig,
  where: { readonly currentPageId: string | null; readonly today: string; readonly now: Date },
): Promise<RowsPick> {
  const { dataSourceId, filter } = config
  // 표를 볼 수 있는지부터 — 볼 수 없는 표의 스키마가 어떤지를 까닭으로 알려주지 않는다
  const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
  if (isRowFailure(gate)) return { ok: false, reason: !gate.ok && gate.reason === 'forbidden' ? 'forbidden' : 'not_found' }
  if (filter !== null) {
    if (await conditionProblem(tx, dataSourceId, filter, config.filterTypes ?? {})) return { ok: false, reason: 'invalid_filter' }
    // 수식 조건은 캐시로 거른다 — 빠진 캐시는 부정 조건에 맞아 버리므로, 잠긴 행도 기다려 모두 채운다(앞 액션이 바꾼 값도 여기서 반영된다)
    await refreshDerivedValuesIn(tx, ctx, dataSourceId, propertyIdsIn(filter), where.now, { wait: true })
  }
  const compiled = await compileRowsQuery(tx, ctx, dataSourceId, { filter, today: where.today, currentPageId: where.currentPageId })
  if (compiled === null) return { ok: false, reason: 'not_found' }
  const limit = compiled.params.bind(MAX_BULK_ROWS + 1)
  const rows = await tx.query<{ id: string }>(
    `SELECT b.id FROM page p JOIN block b ON b.id = p.id WHERE ${compiled.where.join(' AND ')} ORDER BY b.id LIMIT ${limit}`,
    [dataSourceId, ...compiled.params.values],
  )
  if (rows.length > MAX_BULK_ROWS) return { ok: false, reason: 'too_many_rows' }
  return { ok: true, ids: rows.map((r) => r.id) }
}
