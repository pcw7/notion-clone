/**
 * 열 집계 — 필터를 지난 행 전부의 통계를 한 질의로 (DB 심화 2d-1조각 · F-04-16)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 열 집계 · 04-database-views.md F-04-16
 *
 * 열마다 통계 한 줄(`ColumnStats`)을 내고 함수의 값은 `calculations.ts` 가 만든다. 질의는 열 수와 무관하게 **하나**다 — 필터를 지난 행을
 * CTE 로 한 번 고르고 열마다 그 행들의 칸을 한 번 모은다. 사이드카를 본다(값 있는 칸 = 사이드카 중 하나라도 있음 · 고유 값 = 사이드카의
 * 고유 값 — 선택은 옵션 id 라 이름을 바꿔도 같다).
 *
 * 권한은 표 단위다 — 표를 볼 수 있으면 그 행 전부를 볼 수 있다(행 단위 권한이 없다 · HANDOFF §7). 그래서 못 보는 행이 집계에 섞이는
 * 길이 없다(04 *"볼 수 없는 행은 집계 이전에 제외"*). 행 단위 권한이 생기면 이 CTE 가 그것을 거른다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { AUTO_META_COLUMN, isAutoMetaType } from './property-types.ts'
import { calculationResult, canCalculateColumn, type Calculation, type CalculationResult, type ColumnStats } from './calculations.ts'
import { compileFilter, ParamBag, propertyIdsIn, type FilterContext, type FilterNode } from './filter.ts'
import { todayOrUtc } from './relative-date.ts'
import { weekStartForFilter } from '../settings/locale-read.ts'
import { refreshDerivedValues } from './derived-values.ts'
import { levelSql, readPropertyTypes } from './query.ts'
import type { SubItemFilterScope } from './sub-item-scope.ts'
import { readOptionsOf } from './options.ts'
import { compileSearch } from './search.ts'
import { restrictedRowsSql, rowsAccessForDataSource, type RowsAccess } from './row-access.ts'
import { readableScopes } from '../permissions/effective.ts'

/** 계산을 단 열 — 컬럼의 `calculation` 과 타입. */
export type CalculatedColumn = { readonly propertyId: string; readonly type: string; readonly calculation?: Calculation | null }

export type Calculations = Readonly<Record<string, CalculationResult>>

/**
 * 이 표 · 이 필터로 열들의 집계를 계산한다. 계산이 없거나 타입에 맞지 않는 열(타입을 바꾼 뒤)은 빠진다 — 저장값은 남는다.
 * 못 보는 표면 빈 결과다(존재를 알리지 않는다). 뷰 검색어(2e-1)가 있으면 그것도 건다 — 표에 보이는 행과 같은 행이다.
 */
export async function computeCalculations(
  ctx: SessionContext,
  dataSourceId: string,
  filter: FilterNode | null,
  columns: readonly CalculatedColumn[],
  search: string | null = null,
  /** 보는 사람의 오늘(R-1 · 상대 날짜 필터 · 없으면 UTC) — 표에 보이는 행과 같은 행을 센다. */
  today: string | null = null,
  /**
   * 하위 항목 트리의 표시 범위(P-1 · 정본 §3.5 [보강 P-1] ⑤) — 결과 행은 범위가 필터를 거는 층의 행이다(부모만: 최상위 · 하위만: 최상위가
   * 아닌 행 · 부모와 하위: 모든 층). 맥락 행 · 필터가 걸리지 않는 층의 행은 세지 않는다. 트리가 아닌 뷰는 null.
   */
  level: { readonly parentPropertyId: string; readonly scope: SubItemFilterScope } | null = null,
): Promise<Calculations> {
  const wanted = columns.filter(
    (c): c is CalculatedColumn & { calculation: Calculation } =>
      c.calculation !== null && c.calculation !== undefined && canCalculateColumn(c.type, c.calculation),
  )
  if (wanted.length === 0) return {}
  // 수식으로 거르면 그 캐시를 먼저 채운다(2j-2 — 표에 보이는 행과 같은 행을 센다)
  await refreshDerivedValues(ctx, dataSourceId, propertyIdsIn(filter))
  return withReadTransaction(async (tx) => {
    // "만들기만" 이면 자기가 열 수 있는 행만 센다(6f-2b-1) — 표에 보이는 행과 같은 행이다. 남의 행이 합 · 개수로 새지 않는다.
    const access = await rowsAccessForDataSource(tx, ctx, dataSourceId)
    if (access === null) return {}
    // relation 의 제목(V-2)을 찾을 읽기 범위 — 검색어가 있을 때만
    const scopes = search === null ? null : await readableScopes(tx, ctx)
    const stats = await readStats(tx, dataSourceId, access, filter, { me: ctx.userId, today: todayOrUtc(today), weekStart: await weekStartForFilter(tx, ctx.userId, filter) }, search, wanted.map((c) => c.propertyId), scopes, level)
    const out: Record<string, CalculationResult> = {}
    for (const column of wanted) {
      const s = stats.get(column.propertyId)
      if (s !== undefined) out[column.propertyId] = calculationResult(column.calculation, s)
    }
    return out
  })
}

/** `statsJsonSql` 이 내는 JSON 한 줄. */
export type StatsRow = {
  filled: number
  distinct: number
  sum: number | null
  avg: number | null
  median: number | null
  min: number | null
  max: number | null
  dmin: string | null
  dmax: string | null
  checked: number
  /** 완료 그룹에 든 칸 수(10n-30) — 상태 열에만 센다(그 밖은 0). */
  complete: number
  /** 할 일 · 진행 중 그룹에 든 칸 수(CG-1) — 상태 열에만(그 밖은 0). */
  todo?: number
  in_progress?: number
  /** 다중 선택 열의 칩 수의 합(PT-1). */
  values?: number
}

/**
 * 칸 묶음의 통계 한 줄을 JSON 으로 내는 **집계 식**(2d-3 에서 꺼냈다). `v` 는 `page_property_value` 의 별칭이다. 표 아래(열마다 —
 * 행들의 칸을 JOIN)와 보드 그룹 머리(그룹마다 — 칸을 LEFT JOIN 해서 `GROUP BY`)가 같이 쓴다 — 통계의 뜻이 한 곳이다.
 *
 * LEFT JOIN 으로 칸이 없는 행(NULL)이 섞여도 같은 답이다 — 세기는 `FILTER` 가, 합 · 평균 · 중앙값 · 최소 · 최대는 집계 함수가 NULL 을 뺀다.
 */
export function statsJsonSql(v: string, groupIds: string | null = null): string {
  // `groupIds` 는 `StatusGroupIds` 를 담은 jsonb 매개변수(`$n`) — 상태 열에만 완료 · 할 일 · 진행 중 칸을 센다(10n-30 · CG-1)
  const inGroup = (group: keyof StatusGroupIds): string =>
    groupIds === null ? '0' : `count(*) FILTER (WHERE ${v}.text_value = ANY(ARRAY(SELECT jsonb_array_elements_text(${groupIds}::jsonb -> '${group}'))))`
  return `json_build_object(
               'filled', count(*) FILTER (WHERE ${v}.num_value IS NOT NULL OR ${v}.text_value IS NOT NULL OR ${v}.date_start IS NOT NULL OR ${v}.bool_value),
               'distinct', count(DISTINCT coalesce(${v}.num_value::text, ${v}.text_value, ${v}.date_start::text)),
               'sum', sum(${v}.num_value), 'avg', avg(${v}.num_value),
               'median', percentile_cont(0.5) WITHIN GROUP (ORDER BY ${v}.num_value),
               'min', min(${v}.num_value), 'max', max(${v}.num_value),
               'dmin', min(${v}.date_start), 'dmax', max(coalesce(${v}.date_end, ${v}.date_start)),
               'checked', count(*) FILTER (WHERE ${v}.bool_value),
               'values', coalesce(sum(CASE WHEN jsonb_typeof(${v}.value -> 'multi_select') = 'array' THEN jsonb_array_length(${v}.value -> 'multi_select') END), 0),
               'complete', ${inGroup('complete')}, 'todo', ${inGroup('todo')}, 'in_progress', ${inGroup('in_progress')})`
}

/** 상태 속성의 그룹마다 옵션 id(10n-30 · CG-1) — `statsJsonSql` 이 jsonb 매개변수로 받는다. */
export type StatusGroupIds = { readonly todo: string[]; readonly in_progress: string[]; readonly complete: string[] }
export const NO_STATUS_GROUP_IDS: StatusGroupIds = { todo: [], in_progress: [], complete: [] }

/**
 * 상태 속성마다 그룹(할 일 · 진행 중 · 완료)의 옵션 id(10n-30 · CG-1) — 완료 비율 · 그룹마다 세기를 셀 열에만 묶는다. 그 밖의 열에
 * 하위 질의를 돌리지 않으려고 질의에 목록을 넣는다(옵션은 한 번에 읽는다 · 그룹은 지금 것이라 옵션을 옮기면 따라온다).
 */
export async function statusGroupIdsOf(tx: Tx, statusPropertyIds: readonly string[]): Promise<Map<string, StatusGroupIds>> {
  const options = await readOptionsOf(tx, statusPropertyIds)
  return new Map(
    statusPropertyIds.map((id) => {
      const list = options.get(id) ?? []
      const of = (g: 'todo' | 'in_progress' | 'complete'): string[] => list.filter((o) => o.group === g).map((o) => o.id)
      return [id, { todo: of('todo'), in_progress: of('in_progress'), complete: of('complete') }]
    }),
  )
}

/** 행이 하나도 없는 묶음의 통계(보드의 빈 그룹 — `GROUP BY` 가 줄을 내지 않는다). */
export const EMPTY_STATS_ROW: StatsRow = {
  filled: 0, distinct: 0, sum: null, avg: null, median: null, min: null, max: null, dmin: null, dmax: null, checked: 0, complete: 0, todo: 0, in_progress: 0,
}

/** `statsJsonSql` 의 JSON 한 줄 + 그 묶음의 행 수 → `ColumnStats`. */
export function columnStatsOf(total: number, s: StatsRow): ColumnStats {
  const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
  return {
    total,
    filled: Number(s.filled),
    distinct: Number(s.distinct),
    sum: num(s.sum),
    avg: num(s.avg),
    median: num(s.median),
    min: num(s.min),
    max: num(s.max),
    dateMin: s.dmin === null ? null : new Date(s.dmin).toISOString(),
    dateMax: s.dmax === null ? null : new Date(s.dmax).toISOString(),
    checked: Number(s.checked),
    complete: Number(s.complete ?? 0),
    todo: Number(s.todo ?? 0),
    inProgress: Number(s.in_progress ?? 0),
    values: Number(s.values ?? 0),
  }
}

/** 열마다 통계 한 줄 — 질의 하나. 지워진 프로퍼티를 가리키는 필터 규칙은 컴파일러가 건너뛴다(표의 행 질의와 같은 규칙). */
async function readStats(
  tx: Tx,
  dataSourceId: string,
  access: RowsAccess,
  filter: FilterNode | null,
  context: FilterContext,
  search: string | null,
  propertyIds: readonly string[],
  searchScopes: readonly string[] | null = null,
  level: { readonly parentPropertyId: string; readonly scope: SubItemFilterScope } | null = null,
): Promise<Map<string, ColumnStats>> {
  const types = await readPropertyTypes(tx, dataSourceId)
  const params = new ParamBag(2)
  const accessSql = restrictedRowsSql(access, params)
  const filterSql = compileFilter(filter, types, params, context)
  const searchSql = search === null ? null : compileSearch(search, types, params, searchScopes)
  // 표시 범위의 층(P-1 ⑤) — 부모만이면 최상위만, 하위만이면 최상위가 아닌 행만 결과다
  const levelPart = level === null ? null : levelSql(level, params)
  // 상태 열의 완료 그룹(10n-30) — 그 열에만 완료 개수를 센다
  const completeOf = await statusGroupIdsOf(tx, propertyIds.filter((id) => types.get(id) === 'status'))
  const columns = propertyIds.map((id, i) => {
    // 만든 · 고친 시각과 사람(PT-3) — 칸이 없다. 행 페이지 블록의 열을 사이드카 모양(`date_start` · `text_value`)으로 빌려 같은 통계 식을 쓴다
    const type = types.get(id)
    if (isAutoMetaType(type)) {
      const time = type === 'created_time' || type === 'last_edited_time'
      const col = `fb.${AUTO_META_COLUMN[type]}`
      return `(SELECT ${statsJsonSql('v')}
               FROM r JOIN LATERAL (SELECT ${time ? `${col} AS date_start, NULL::text AS text_value` : `NULL::timestamptz AS date_start, ${col}::text AS text_value`},
                                           NULL::timestamptz AS date_end, NULL::numeric AS num_value, false AS bool_value, NULL::jsonb AS value
                                      FROM block fb WHERE fb.id = r.id) v ON true) AS c${i}`
    }
    const p = params.bind(id)
    const complete = completeOf.get(id)
    const completeParam = complete === undefined ? null : params.bind(complete)
    return `(SELECT ${statsJsonSql('v', completeParam)}
             FROM r JOIN page_property_value v ON v.page_id = r.id AND v.property_id = ${p}) AS c${i}`
  })
  const row = await tx.queryOne<Record<string, unknown>>(
    `WITH r AS (
       SELECT p.id FROM page p JOIN block b ON b.id = p.id
        WHERE p.data_source_id = $1 AND p.is_template = false AND b.lifecycle = 'live'${accessSql === null ? '' : ` AND ${accessSql}`}${
          filterSql === null ? '' : ` AND ${filterSql}`
        }${
          searchSql === null ? '' : ` AND ${searchSql}`
        }${
          levelPart === null ? '' : ` AND ${levelPart}`
        }
     )
     SELECT (SELECT count(*) FROM r)::int AS total, ${columns.join(', ')}`,
    [dataSourceId, ...params.values],
  )
  const total = Number(row.total)
  const out = new Map<string, ColumnStats>()
  for (const [i, id] of propertyIds.entries()) out.set(id, columnStatsOf(total, row[`c${i}`] as StatsRow))
  return out
}
