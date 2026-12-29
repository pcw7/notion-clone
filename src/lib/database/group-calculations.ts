/**
 * 그룹의 계산 — 차트의 요약 · 머리의 값 · 그룹마다 열 집계 (2d-3 · CH-1 · G-2d) — `group.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 ([보강 CH-1] ④ · [보강 G-1] ⑨)
 *
 * 뷰 열기 · 그룹 키 · SQL 조각 · 카운트(`readGroupCounts`)는 `group.ts` 것을 쓴다 — 값과 카드 수가 같은 행들을 본다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { ParamBag } from './filter.ts'
import { refreshDerivedForView } from './derived-values.ts'
import type { SelectOption, StatusGroupKind } from './property-types.ts'
import { calculationResult, canCalculate, type Calculation, type CalculationResult } from './calculations.ts'
import {
  columnStatsOf,
  statusGroupIdsOf,
  NO_STATUS_GROUP_IDS,
  EMPTY_STATS_ROW,
  statsJsonSql,
  type CalculatedColumn,
  type Calculations,
  type StatsRow,
} from './calculate.ts'
import {
  catalogOf,
  compileBoard,
  fail,
  groupCalculationOf,
  isFailure,
  isGroupKeyOf,
  openBoard,
  readGroupCounts,
  type Board,
  type BoardReadInput,
  type GroupCalculation,
  type GroupResult,
  type GroupsPage,
} from './group.ts'

/** 그룹 머리의 계산만(2d-3) — 카드를 옮긴 뒤 머리의 값을 다시 받는다. 행은 읽지 않는다. */
export type GroupCalculationsPage = {
  readonly calculation: GroupCalculation | null
  /** 그룹 키 → 값. 계산이 없으면 비어 있다. */
  readonly values: Readonly<Record<string, CalculationResult>>
}

/** 차트의 한 그룹(CH-1) — 행은 없다. `value` 는 `group_by.calculation` 의 값(없으면 null — 화면은 `count` 를 쓴다). */
export type GroupSummary = {
  readonly key: string
  readonly option: SelectOption | null
  readonly statusGroup: StatusGroupKind | null
  readonly count: number
  readonly hidden: boolean
  readonly value: CalculationResult | null
}

export type GroupSummaryPage = Pick<
  GroupsPage,
  'propertyId' | 'propertyType' | 'calculation' | 'statusBy' | 'dateUnit' | 'numberSize' | 'textMode' | 'today'
> & {
  readonly groups: readonly GroupSummary[]
  /** 값 하나 차트(CH-4)의 값 — 뷰를 지나는 모든 행에 `calculation`(없으면 모두 세기)을 한 번. 그룹 값을 더하지 않는다. */
  readonly total: CalculationResult
  /** 쌓기(CH-5) — 하위 그룹이 있을 때만. 칸(그룹 × 하위 그룹)마다 행 수와 계산 값. 숨긴 하위 그룹도 싣는다(`hidden`) — 그리지는 않는다. */
  readonly sub: {
    readonly propertyId: string
    readonly propertyType: GroupsPage['propertyType']
    readonly statusBy: 'group' | 'option'
    readonly dateUnit: GroupsPage['dateUnit']
    readonly numberSize: GroupsPage['numberSize']
    readonly textMode: GroupsPage['textMode']
    readonly today: string | null
    readonly groups: readonly {
      readonly key: string
      readonly option: SelectOption | null
      readonly statusGroup: StatusGroupKind | null
      readonly count: number
      readonly hidden: boolean
    }[]
    readonly cells: Readonly<Record<string, Readonly<Record<string, { readonly count: number; readonly value: CalculationResult | null }>>>>
  } | null
}

/**
 * 그룹마다 개수와 계산 값만(차트 · CH-1 · 정본 §3.6 [보강 CH-1] ④) — 행은 읽지 않는다. `queryGroups` 의 머리와 같은 질의(`readGroupCounts`)라
 * 막대의 값과 보드 머리의 값은 같은 행에서 나온다(권한 · 필터 · 검색어 · 하위 항목의 부모만). 숨긴 그룹도 싣는다 · `hide_empty` 면 행이 0개인 그룹은 뺀다.
 */
export async function queryGroupSummary(
  ctx: SessionContext,
  viewId: string,
  input: BoardReadInput = {},
): Promise<GroupResult<GroupSummaryPage>> {
  await refreshDerivedForView(ctx, viewId)
  return withReadTransaction(async (tx) => {
    const board = await openBoard(tx, ctx, viewId, 'view', input.search ?? null, input.today ?? null)
    if (isFailure(board)) return board
    const counted = await readGroupCounts(tx, board)
    const total = await readTotal(tx, board)
    const subPage = await readSubSummary(tx, board)
    const hidden = new Set(board.groupBy.hidden ?? [])
    const groups: GroupSummary[] = catalogOf(board, counted)
      .map((g) => ({
        key: g.key,
        option: g.option,
        statusGroup: g.statusGroup,
        count: counted.get(g.key)?.n ?? 0,
        hidden: hidden.has(g.key),
        value: board.calculation === null ? null : groupCalculationOf(board, counted.get(g.key)),
      }))
      .filter((g) => !(board.groupBy.hide_empty && g.count === 0))
    return {
      ok: true,
      value: {
        propertyId: board.groupBy.property_id,
        propertyType: board.propertyType,
        calculation: board.calculation,
        statusBy: board.statusByGroup ? 'group' : 'option',
        dateUnit: board.dateUnit,
        numberSize: board.numberSize,
        textMode: board.textMode,
        today: board.dateUnit === 'relative' ? board.today : null,
        groups,
        total,
        sub: subPage,
      },
    } as const
  })
}

/**
 * 쌓기(CH-5)의 하위 그룹 목록과 칸 값 — 칸(그룹 × 하위 그룹)마다 행 수와 계산을 같은 통계 식(`statsJsonSql`)으로 **한 질의**에 묶는다.
 * 하위 그룹 목록은 보드의 가로줄과 같은 규칙(숨김 · 빈 줄 숨기기).
 */
async function readSubSummary(tx: Tx, board: Board): Promise<GroupSummaryPage['sub']> {
  const sub = board.sub
  if (sub === null) return null
  const params = new ParamBag(2)
  const c = compileBoard(board, params, false)
  if (c.subKeyExpr === null) return null
  const calc = board.calculation
  const prop = calc === null ? null : params.bind(calc.property_id)
  const completeParam =
    calc !== null && board.types.get(calc.property_id) === 'status'
      ? params.bind((await statusGroupIdsOf(tx, [calc.property_id])).get(calc.property_id) ?? NO_STATUS_GROUP_IDS)
      : null
  const rows = await tx.query<{ key: string; sub: string; n: number; s: StatsRow | null }>(
    `SELECT ${c.keyExpr} AS key, ${c.subKeyExpr} AS sub, count(*)::int AS n${prop === null ? '' : `, ${statsJsonSql('cv', completeParam)} AS s`}
       ${c.from}${prop === null ? '' : `
       LEFT JOIN page_property_value cv ON cv.page_id = p.id AND cv.property_id = ${prop}`}
      WHERE ${c.where} GROUP BY 1, 2`,
    [board.dataSourceId, ...params.values],
  )
  const totals = new Map<string, number>()
  const cells: Record<string, Record<string, { count: number; value: CalculationResult | null }>> = {}
  for (const r of rows) {
    totals.set(r.sub, (totals.get(r.sub) ?? 0) + r.n)
    const value = calc === null ? null : calculationResult(calc.function, columnStatsOf(r.n, r.s ?? EMPTY_STATS_ROW))
    ;(cells[r.key] ??= {})[r.sub] = { count: r.n, value }
  }
  const hidden = new Set(sub.groupBy.hidden ?? [])
  const groups = catalogOf(sub, totals)
    .map((l) => ({ key: l.key, option: l.option, statusGroup: l.statusGroup, count: totals.get(l.key) ?? 0, hidden: hidden.has(l.key) }))
    .filter((l) => !(sub.groupBy.hide_empty && l.count === 0))
  return {
    propertyId: sub.groupBy.property_id,
    propertyType: sub.propertyType,
    statusBy: sub.statusByGroup ? 'group' : 'option',
    dateUnit: sub.dateUnit,
    numberSize: sub.numberSize,
    textMode: sub.textMode,
    today: sub.dateUnit === 'relative' ? sub.today : null,
    groups,
    cells,
  }
}

/**
 * 뷰를 지나는 모든 행의 계산 하나(CH-4) — 그룹 질의와 같은 WHERE(권한 · 필터 · 검색어 · 하위 항목의 부모만)에서 행을 한 번씩만 고르고
 * (여러 선택 그룹이 행을 겹쳐 세지 않게 `DISTINCT`) 열 집계와 같은 통계 식(`statsJsonSql`)으로 센다. 계산이 없으면 모두 세기.
 */
async function readTotal(tx: Tx, board: Board): Promise<CalculationResult> {
  const params = new ParamBag(2)
  const c = compileBoard(board, params, false)
  const calc = board.calculation
  const prop = calc === null ? null : params.bind(calc.property_id)
  const completeParam =
    calc !== null && board.types.get(calc.property_id) === 'status'
      ? params.bind((await statusGroupIdsOf(tx, [calc.property_id])).get(calc.property_id) ?? NO_STATUS_GROUP_IDS)
      : null
  const row = await tx.queryOne<{ n: number; s: StatsRow | null }>(
    `WITH r AS (SELECT DISTINCT p.id ${c.from} WHERE ${c.where})
     SELECT count(*)::int AS n${prop === null ? '' : `, ${statsJsonSql('cv', completeParam)} AS s`}
       FROM r${prop === null ? '' : ` LEFT JOIN page_property_value cv ON cv.page_id = r.id AND cv.property_id = ${prop}`}`,
    [board.dataSourceId, ...params.values],
  )
  return calculationResult(calc?.function ?? 'count_all', columnStatsOf(row.n, row.s ?? EMPTY_STATS_ROW))
}

/**
 * 그룹 머리의 계산만 다시 낸다(2d-3) — 카드를 옮기거나 만든 뒤 화면이 부른다. 카운트와 같은 질의 하나(`readGroupCounts`)라
 * 머리의 값과 카드 수가 같은 행들을 본다. 그룹 목록(옵션)에 있는 키만 낸다 — 행이 없는 그룹도(빈 통계).
 */
export async function queryGroupCalculations(
  ctx: SessionContext,
  viewId: string,
  input: BoardReadInput = {},
): Promise<GroupResult<GroupCalculationsPage>> {
  await refreshDerivedForView(ctx, viewId)
  return withReadTransaction(async (tx) => {
    const board = await openBoard(tx, ctx, viewId, 'view', input.search ?? null, input.today ?? null)
    if (isFailure(board)) return board
    if (board.calculation === null) return { ok: true, value: { calculation: null, values: {} } } as const
    const counted = await readGroupCounts(tx, board)
    const values: Record<string, CalculationResult> = {}
    for (const g of catalogOf(board, counted)) {
      const result = groupCalculationOf(board, counted.get(g.key))
      if (result !== null) values[g.key] = result
    }
    return { ok: true, value: { calculation: board.calculation, values } } as const
  })
}

/**
 * 그룹마다 열 집계(표 · 목록의 그룹 G-2d · 정본 §3.6 [보강 G-1] ⑨) — 덩이 아래의 집계 줄. 그 그룹의 행 전부(머리의 개수와 같은 행 —
 * 권한 · 필터 · 검색어 · 하위 항목의 부모만)로 계산한다. 질의는 열 · 그룹 수와 무관하게 하나 — 행과 그룹 키를 CTE 로 한 번 고르고 그룹마다 ·
 * 열마다 그 행들의 칸을 모은다(평평한 표의 `computeCalculations` 와 같은 통계 식). `groupKey` 를 주면 그 그룹만(덩이의 다시 읽기).
 * 행이 없는 그룹은 빈 통계다. 계산이 없거나 타입에 맞지 않는 열은 빠진다.
 */
export async function queryGroupColumnCalculations(
  ctx: SessionContext,
  viewId: string,
  columns: readonly CalculatedColumn[],
  input: BoardReadInput & { readonly groupKey?: string } = {},
): Promise<GroupResult<Readonly<Record<string, Calculations>>>> {
  const wanted = columns.filter(
    (c): c is CalculatedColumn & { calculation: Calculation } =>
      c.calculation !== null && c.calculation !== undefined && canCalculate(c.type, c.calculation),
  )
  await refreshDerivedForView(ctx, viewId)
  return withReadTransaction(async (tx) => {
    const board = await openBoard(tx, ctx, viewId, 'view', input.search ?? null, input.today ?? null)
    if (isFailure(board)) return board
    if (input.groupKey !== undefined && !isGroupKeyOf(board, input.groupKey)) return fail('invalid_value')
    // 날짜(B-1)의 그룹은 데이터에서 나온다 — 아래 질의가 낸 키를 더한다
    const keys = catalogOf(board)
      .map((g) => g.key)
      .filter((k) => input.groupKey === undefined || k === input.groupKey)
    if (input.groupKey !== undefined && keys.length === 0) keys.push(input.groupKey)
    const out: Record<string, Calculations> = Object.fromEntries(keys.map((k) => [k, {}]))
    if (wanted.length === 0) return { ok: true, value: out } as const

    const params = new ParamBag(2)
    const c = compileBoard(board, params, false)
    const only = input.groupKey === undefined ? null : params.bind(input.groupKey)
    // 상태 열의 완료 그룹(10n-30) — 그 열에만 완료 개수를 센다
    const completeOf = await statusGroupIdsOf(tx, wanted.filter((w) => w.type === 'status').map((w) => w.propertyId))
    const select = wanted.map((w, i) => {
      const p = params.bind(w.propertyId)
      const complete = completeOf.get(w.propertyId)
      const completeParam = complete === undefined ? null : params.bind(complete)
      return `(SELECT ${statsJsonSql('v', completeParam)}
                 FROM r JOIN page_property_value v ON v.page_id = r.id AND v.property_id = ${p} WHERE r.key = k.key) AS c${i}`
    })
    const rows = await tx.query<Record<string, unknown> & { key: string; n: number }>(
      `WITH r AS (SELECT p.id, ${c.keyExpr} AS key ${c.from} WHERE ${c.where}${only === null ? '' : ` AND ${c.keyExpr} = ${only}`})
       SELECT k.key, k.n, ${select.join(', ')} FROM (SELECT key, count(*)::int AS n FROM r GROUP BY key) k`,
      [board.dataSourceId, ...params.values],
    )
    const byKey = new Map(rows.map((r) => [r.key, r]))
    if ((board.dateUnit !== null || board.numberSize !== null || board.textMode !== null) && input.groupKey === undefined) {
      for (const r of rows) if (!keys.includes(r.key)) keys.push(r.key)
    }
    for (const key of keys) {
      const row = byKey.get(key)
      const values: Record<string, CalculationResult> = {}
      for (const [i, w] of wanted.entries()) {
        const stats = (row?.[`c${i}`] as StatsRow | null | undefined) ?? EMPTY_STATS_ROW
        values[w.propertyId] = calculationResult(w.calculation, columnStatsOf(row?.n ?? 0, stats))
      }
      out[key] = values
    }
    return { ok: true, value: out } as const
  })
}
