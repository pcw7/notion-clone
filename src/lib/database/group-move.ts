/**
 * 보드의 카드 옮기기 — 셀 값과 열 안 자리 (F-04-03 · MR-3) — `group.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`row_position` · [보강 MR-3]) · §3.5 불변식 R1
 *
 * 뷰 열기 · 그룹 키 · SQL 조각은 `group.ts` 것을 쓴다(읽기와 같은 규칙). 드롭이 한 트랜잭션인 까닭과 권한(`edit_content`)은 그 파일의 머리말.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import { textRun } from '../contracts/rich-text.ts'
import { ParamBag, UNGROUPED_ORDER_KEY } from './filter.ts'
import { movedMultiSelect } from './board-drag.ts'
import { optionValue, type CellValue, type DateValue, type StatusGroupKind } from './property-types.ts'
import { relativeDayOf, shiftDateValue } from './date-group.ts'
import { shiftNumber } from './number-group.ts'
import { readRows, writeCellsIn, type RowSummary } from './row.ts'
import { holdRowWriteSource, readRowWriteBatch } from './row-write-batch.ts'
import { checkIds, lockTargets } from './row-bulk.ts'
import { canViewRow } from './row-access.ts'
import { touchPersonalView } from './view-owner.ts'
import {
  NO_VALUE_KEY,
  cellKeyOf,
  cellSql,
  compileBoard,
  fail,
  fillOptionOf,
  hasLiveSort,
  isFailure,
  isGroupKeyOf,
  openBoard,
  splitCell,
  type Board,
  type GroupAxis,
  type GroupResult,
} from './group.ts'

export type MoveRowInput = {
  readonly rowId: string
  /** 놓을 그룹. 옵션 id · `'true'`/`'false'` · `''`. */
  readonly groupKey: string
  /** 이 행 **앞**에 놓는다. `null` 이면 열의 맨 뒤. 정렬이 걸린 뷰에서는 무시된다. */
  readonly beforeRowId?: string | null
  /** 화면이 쓰고 있는 뷰 검색어(2e-1) — 옮긴 뒤 "아직 이 보드에 서는가"(`inView`)를 물을 때만 쓴다. 이동 자체에는 상관없다. */
  readonly search?: string | null
  /**
   * 덩이 안의 차례만 바꾼다(표의 그룹 G-2b · 정본 [보강 G-1] ⑦) — 그 행이 지금 이 그룹이 아니면 셀을 쓰지 않고 거부한다(`not_found` —
   * 화면이 낡았다). 표는 고쳐서 다른 그룹 값이 된 행을 고친 덩이에 남기므로(④), 그 행을 덩이 안에서 끌면 보드의 규칙으론 값이 되돌아간다.
   */
  readonly within?: boolean
  /** 보는 사람의 오늘(B-3 · `YYYY-MM-DD`) — 상대 날짜 그룹의 키를 셀 때. 없으면 UTC 의 오늘. */
  readonly today?: string | null
  /** 놓을 가로줄(B-4a · 하위 그룹이 있는 보드). 주지 않으면 그 행의 지금 가로줄에 남는다. */
  readonly subGroupKey?: string
  /** 끈 열(PT-1b · 다중 선택) — 행이 여러 열에 서므로 어느 열에서 끌었는지 알려야 그 값만 빼고 놓은 열의 값을 더한다. 열이 하나뿐이면 생략할 수 있다. */
  readonly fromGroupKey?: string
}

export type MoveOutcome = {
  readonly row: RowSummary
  readonly groupKey: string
  /** 놓인 가로줄(B-4a) — 하위 그룹이 없으면 null. */
  readonly subGroupKey: string | null
  /** 순서를 저장했는가. 정렬이 걸린 뷰면 false — 셀 값만 바뀌었다. */
  readonly positioned: boolean
  /**
   * 옮긴 행이 아직 이 보드에 서는가(10n-15 · 정본 §3.6 [보강] 옮긴 카드가 보드의 조건 밖으로 나가면) — 보드가 행을 고르는 술어 그대로
   * (권한 · 이 사람이 실제로 보는 필터 · 하위 항목 · 화면이 보낸 검색어). 거짓이면 화면이 안내한다(F-04-03 · F-04-24).
   */
  readonly inView: boolean
}

/** 여러 카드를 함께 옮긴다(MR-3) — `rowIds` 는 화면의 차례이고 놓은 자리에 그 차례로 붙어 선다. 나머지는 한 장과 같다. */
export type MoveRowsInput = Omit<MoveRowInput, 'rowId'> & { readonly rowIds: readonly string[] }

export type MoveRowsOutcome = Omit<MoveOutcome, 'row' | 'inView'> & {
  /** 옮긴 행들(보낸 차례) · 행마다 아직 이 보드에 서는가. */
  readonly moved: readonly { readonly row: RowSummary; readonly inView: boolean }[]
}

// ── 이동 ──────────────────────────────────────────────────────────────

/**
 * 날짜 버킷 사이로 옮긴 행의 새 값(B-1) — 지금 값을 버킷 차이만큼 민다(시각 · 끝 날짜 · 시간대를 지킨다 · `shiftDateValue`).
 * 칸을 그사이 읽을 수 없으면(지금 키가 있는데 값이 없다 — 일어나지 않아야 한다) 그 버킷의 첫 날로.
 */
async function shiftedDateOf(tx: Tx, board: GroupAxis, rowId: string, from: string, to: string): Promise<CellValue | null> {
  const cell = await tx.queryMaybe<{ value: { date?: DateValue | null } }>(
    `SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
    [rowId, board.groupBy.property_id],
  )
  const date = cell?.value.date ?? null
  // 상대 날짜(B-3) — 어제 · 오늘 · 내일이면 그 날로(적힌 날에서 그 날까지의 날수만큼 민다) · 범위 덩이는 받을 날이 없다
  if (board.dateUnit === 'relative') {
    const day = relativeDayOf(to, board.today)
    if (day === null) return null
    return { type: 'date', date: date === null ? { start: day } : shiftDateValue(date, date.start.slice(0, 10), day, 'day') }
  }
  if (date === null || board.dateUnit === null) return { type: 'date', date: { start: to } }
  return { type: 'date', date: shiftDateValue(date, from, to, board.dateUnit) }
}

/** 숫자 구간 사이로 옮긴 행의 새 값(B-2) — 지금 값에 구간 차이만큼 더한다(`shiftNumber` · 소수 오차 없이). 값을 못 읽으면 아래 끝. */
async function shiftedNumberOf(tx: Tx, board: GroupAxis, rowId: string, from: string, to: string): Promise<CellValue> {
  const cell = await tx.queryMaybe<{ value: { number?: number | null } }>(
    `SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
    [rowId, board.groupBy.property_id],
  )
  const value = cell?.value.number ?? null
  return { type: 'number', number: value === null ? Number(to) : shiftNumber(value, from, to) }
}

/** 그 열에 놓은 카드의 셀 값. 범주 열에 옵션이 없으면 null — 놓을 수 없다(10n-27). */
function cellValueFor(board: GroupAxis, groupKey: string): CellValue | null {
  // 날짜(B-1) — 값이 없던 행은 그 버킷의 첫 날(날짜만) · 값 없음 열은 비운다. 값이 있던 행은 `moveRow` 가 단위만큼 민다
  if (board.propertyType === 'date') {
    if (groupKey === NO_VALUE_KEY) return { type: 'date', date: null }
    // 상대 날짜(B-3) — 어제 · 오늘 · 내일만 그 날 · 범위 덩이는 받을 날이 없다
    if (board.dateUnit === 'relative') {
      const day = relativeDayOf(groupKey, board.today)
      return day === null ? null : { type: 'date', date: { start: day } }
    }
    return { type: 'date', date: { start: groupKey } }
  }
  // 숫자(B-2) — 값이 없던 행은 구간의 아래 끝 · 값 없음 열은 비운다. 값이 있던 행은 `moveRow` 가 구간 차이만큼 더한다
  if (board.propertyType === 'number') return { type: 'number', number: groupKey === NO_VALUE_KEY ? null : Number(groupKey) }
  // 글(B-2b) — 글 그대로면 그 글(서식 없이) · 값 없음 열은 비운다. 첫 글자면 받을 값이 없다(첫 글자만 정할 수는 없다 — 범주 열과 같다)
  if (board.propertyType === 'rich_text') {
    if (board.textMode === 'first') return null
    return { type: 'rich_text', rich_text: groupKey === NO_VALUE_KEY ? [] : [textRun(groupKey)] }
  }
  if (board.propertyType === 'checkbox') return { type: 'checkbox', checkbox: groupKey === 'true' }
  if (board.propertyType === 'multi_select') return { type: 'multi_select', multi_select: groupKey === NO_VALUE_KEY ? [] : [{ id: groupKey }] }
  if (groupKey === NO_VALUE_KEY) return optionValue(board.propertyType, null)
  if (board.statusByGroup) {
    const fill = fillOptionOf(board, groupKey as StatusGroupKind)
    return fill === null ? null : optionValue('status', fill)
  }
  return optionValue(board.propertyType, groupKey)
}

/**
 * 카드를 옮긴다 — 그룹(= 셀 값)과 열 안 자리를 **한 트랜잭션**으로. 한 장은 `moveRows` 의 길이 1 이다(MR-3 — 규칙은 한 벌).
 */
export async function moveRow(
  ctx: SessionContext,
  viewId: string,
  input: MoveRowInput,
): Promise<GroupResult<MoveOutcome>> {
  const { rowId, ...rest } = input
  const result = await moveRows(ctx, viewId, { ...rest, rowIds: [rowId] })
  if (!result.ok) return result
  const { moved, ...outcome } = result.value
  return { ok: true, value: { ...outcome, row: moved[0]!.row, inView: moved[0]!.inView } }
}

/**
 * 카드 여럿을 함께 옮긴다(MR-3 · 정본 [보강 MR-3]) — 전부 아니면 전무. 잠금은 뷰 → 행(id 순)이다. 행마다의 값 · 권한 · 잠금 · 놓을 수 없는
 * 열의 판정은 한 장일 때와 같고, 한 행이라도 안 되면 아무것도 바뀌지 않는다.
 */
export async function moveRows(
  ctx: SessionContext,
  viewId: string,
  input: MoveRowsInput,
): Promise<GroupResult<MoveRowsOutcome>> {
  const checked = checkIds(input.rowIds)
  if ('ok' in checked) return fail(checked.reason === 'too_many_rows' ? 'too_many_rows' : 'invalid_value')
  const ids = checked
  const before = input.beforeRowId?.toLowerCase() ?? null
  // 거부를 돌려주면 롤백된다(`withCommandTransaction` 머리말) — 아래의 "쓰기 전에 검사"가 깨져도 반쯤 옮긴 카드는 없다.
  return withCommandTransaction(async (tx) => {
    // 검색어는 끝의 "아직 이 보드에 서는가" 에만 닿는다 — 아래의 자리 계산은 보드 질의를 쓰지 않는다.
    const board = await openBoard(tx, ctx, viewId, 'edit_content', input.search ?? null, input.today ?? null)
    if (isFailure(board)) return board
    if (!isGroupKeyOf(board, input.groupKey)) return fail('invalid_value')
    // 하위 그룹(B-4a) — 가로줄 키를 주면 그 축의 키여야 한다. 여럿이면 가로줄이 다를 수 있어 놓을 가로줄을 꼭 받는다
    const sub = board.sub
    if (input.subGroupKey !== undefined && (sub === null || !isGroupKeyOf(sub, input.subGroupKey))) return fail('invalid_value')
    if (sub !== null && input.subGroupKey === undefined && ids.length > 1) return fail('invalid_value')
    if (before !== null && ids.includes(before)) return fail('invalid_value')
    if (board.personal) {
      // 내용 권한이 없는 사람도 오는 길이다(OV-1 · `openBoard`) — 답이 행을 싣고 "그 열에 있는가"를 말하므로 볼 수 있는 행이어야 한다
      for (const id of before === null ? ids : [...ids, before]) if (!(await canViewRow(tx, ctx, id))) return fail('not_found')
    }
    // 소스(BU-1 · 스키마 명령은 소스 → 뷰 · 행) → 뷰 → 행(id 순)으로 잠근다 — 평평한 뷰의 옮기기(`moveViewRow`)와 같은 차례라 겹친 두 요청이
    // 교착하지 않는다
    await holdRowWriteSource(tx, ctx, board.dataSourceId)
    await tx.query(`SELECT 1 FROM view WHERE id = $1 FOR NO KEY UPDATE`, [viewId])
    if (board.personal) await touchPersonalView(tx, viewId)

    // 행을 잠근다 — 같은 카드를 두 사람이 끌면 순서가 정해진다(셀은 LWW, 자리는 나중 것).
    const targets = await lockTargets(tx, ctx, board.dataSourceId, ids)
    if ('ok' in targets) return fail('not_found')
    if (targets.some((t) => t.lifecycle !== 'live')) return fail('not_found')

    // 행마다 지금 칸 · 놓을 칸(B-4a — 하위 그룹이면 열 + 가로줄 · 가로줄 키를 주지 않으면 지금 가로줄에 남는다)
    const multi = board.propertyType === 'multi_select'
    const cellMap = await cellsOfMany(tx, board, ids)
    const plans: { id: string; cells: readonly string[]; current: string; inFrom: boolean; currentCell: string }[] = []
    let subTarget: string | null = null
    for (const id of ids) {
      const cells0 = cellMap.get(id)
      if (cells0 === undefined) return fail('not_found')
      let currentCell = cells0[0]!
      let inFrom = true
      if (multi) {
        // 다중 선택(PT-1b) — 행이 여러 열에 선다: 끈 열(`fromGroupKey`)이 "지금 칸" · 덩이 안 옮기기는 놓을 열이 곧 그 열 · 열이 하나뿐이면
        // 생략할 수 있다(한 장). 여럿이면(MR-3) 끈 열에 없는 행은 놓은 열의 값을 더하기만 한다
        const from =
          input.within === true ? input.groupKey : (input.fromGroupKey ?? (ids.length === 1 && cells0.length === 1 ? splitCell(board, currentCell)[0] : null))
        if (from === null) return fail('invalid_value')
        const at = cells0.find((c) => splitCell(board, c)[0] === from)
        if (at === undefined && ids.length === 1) return fail('not_found')
        inFrom = at !== undefined
        currentCell = at ?? currentCell
      }
      const [current, currentSub] = splitCell(board, currentCell)
      subTarget = sub === null ? null : (input.subGroupKey ?? currentSub ?? NO_VALUE_KEY)
      plans.push({ id, cells: cells0, current, inFrom, currentCell })
    }
    const targetCell = cellKeyOf(board, input.groupKey, subTarget)

    // ★ **쓰기 전에** 놓을 자리를 검사한다. 화면이 낡아 `beforeRowId` 의 카드가 그사이 다른 열(칸)로 갔을 수 있다 — 셀을 쓴
    //   뒤에 알면 "값은 바뀌었는데 거부된" 이동이 된다(#103).
    const manual = !hasLiveSort(board)
    if (manual && !(await isInCell(tx, board, before, targetCell))) return fail('not_found')
    if (input.within === true && !plans.every((p) => (multi ? p.cells.includes(targetCell) : p.currentCell === targetCell))) return fail('not_found')

    // ── ① 셀 값. 이미 그 그룹(가로줄)이면 건드리지 않는다 · 두 축을 한 번에 쓴다(B-4a) ──
    // 날짜 속성으로 묶었으면 종속 관계의 자동 이동이 함께 옮기는 행끼리 서로 밀지 않는다(MR-1 과 같다)
    const shiftExclude = ids.length > 1 ? new Set(ids) : undefined
    const batch = await readRowWriteBatch(tx, ctx, board.dataSourceId, ids)
    for (const plan of plans) {
      const [, currentSub] = splitCell(board, plan.currentCell)
      const cells: { propertyId: string; value: CellValue }[] = []
      const writesColumn = !multi
        ? plan.current !== input.groupKey
        : plan.inFrom
          ? plan.current !== input.groupKey
          : input.groupKey !== NO_VALUE_KEY && !plan.cells.some((c) => splitCell(board, c)[0] === input.groupKey)
      if (writesColumn) {
        // 끈 열에 없던 행(다중 선택)은 빼지 않고 더하기만 — `''` 에서 끈 것처럼 셈한다
        const value = await movedValueOf(tx, board, plan.id, multi && !plan.inFrom ? NO_VALUE_KEY : plan.current, input.groupKey)
        // 옵션이 없는 범주 열 · 첫 글자 열(B-2b) · 상대 날짜의 범위(B-3)에는 놓을 수 없다(10n-27) — 받을 값이 없다
        if (value === null) return fail('invalid_value')
        cells.push({ propertyId: board.groupBy.property_id, value })
      }
      if (sub !== null && subTarget !== null && currentSub !== subTarget) {
        const value = await movedValueOf(tx, sub, plan.id, currentSub ?? NO_VALUE_KEY, subTarget)
        if (value === null) return fail('invalid_value')
        cells.push({ propertyId: sub.groupBy.property_id, value })
      }
      if (cells.length > 0) {
        const written = await writeCellsIn(tx, ctx, plan.id, { cells, ...(shiftExclude === undefined ? {} : { shiftExclude }) }, batch)
        if (!written.ok) return written
      }
    }

    // ── ② 자리. 옛 그룹의 자리는 지운다 — PK 가 (뷰, 그룹, 행)이라 두 열에 남을 수 있다. 평평한 표의 자리(`'*'` · 10n-59)는 남긴다 —
    //    그룹을 풀면 그 차례가 돌아와야 한다(정본 [보강 G-1] ⑦) ──
    // 다중 선택(PT-1b)은 남는 열에 자리를 둔다 — 끈 열과 놓을 열의 자리만 지운다(놓을 열에 이미 서 있었으면 PK 가 겹친다)
    if (multi) {
      const gone = plans.flatMap((p) => [...new Set(p.inFrom ? [p.currentCell, targetCell] : [targetCell])].map((key) => ({ id: p.id, key })))
      await tx.query(
        `DELETE FROM row_position rp USING unnest($2::uuid[], $3::text[]) AS t(row_id, group_key)
          WHERE rp.view_id = $1 AND rp.row_id = t.row_id AND rp.group_key = t.group_key`,
        [viewId, gone.map((g) => g.id), gone.map((g) => g.key)],
      )
    } else {
      await tx.query(`DELETE FROM row_position WHERE view_id = $1 AND row_id = ANY($2::uuid[]) AND group_key <> $3`, [viewId, ids, UNGROUPED_ORDER_KEY])
    }

    if (manual) {
      // 다중 선택의 "값 없음" 열은 남는 값이 있는 행을 받지 않는다 — 쓴 뒤 그 칸에 서는 행에만 자리를 준다
      const after = multi ? await cellsOfMany(tx, board, ids) : null
      const standing = after === null ? ids : ids.filter((id) => after.get(id)?.includes(targetCell) === true)
      await placeRows(tx, board, targetCell, standing, before)
    }

    const summaries = await readRows(tx, ids)
    if (summaries === null) return fail('not_found')
    // ── ③ 아직 이 보드에 서는가(10n-15) — 판정은 서버의 컴파일러 하나에 있다(화면이 필터를 다시 풀지 않는다) ──
    const standing = await standsInBoard(tx, board, ids)
    const moved = summaries.map((row, i) => ({ row, inView: standing.has(ids[i]!) }))
    return { ok: true, value: { moved, groupKey: input.groupKey, subGroupKey: subTarget, positioned: manual } } as const
  })
}

/**
 * 그 행이 이 보드에 서는가 — 보드가 카드를 고르는 WHERE 그대로(`compileBoard` — 권한 · 실제로 보는 필터 · 하위 항목 · 검색어). 수식 ·
 * rollup 의 필터는 지금 저장된 파생 값으로 판정한다(읽기가 새로 계산하므로 틀릴 수 있다 — 다음 읽기가 정한다 · 정본 ③).
 */
async function standsInBoard(tx: Tx, board: Board, rowIds: readonly string[]): Promise<ReadonlySet<string>> {
  const params = new ParamBag(2)
  const q = compileBoard(board, params, false)
  const rowParam = params.bind(rowIds)
  const hits = await tx.query<{ id: string }>(
    `SELECT DISTINCT p.id ${q.from} WHERE ${q.where} AND p.id = ANY(${rowParam}::uuid[])`,
    [board.dataSourceId, ...params.values],
  )
  return new Set(hits.map((h) => h.id))
}

/** 옮긴 행이 받을 한 축의 값 — 날짜 · 숫자는 민다(B-1 · B-2) · 그 밖은 그 그룹의 값. 받을 값이 없으면 null(범주 · 첫 글자 · 상대 날짜의 범위). */
async function movedValueOf(tx: Tx, axis: GroupAxis, rowId: string, from: string, to: string): Promise<CellValue | null> {
  if (axis.propertyType === 'multi_select') {
    const cell = await tx.queryMaybe<{ value: { multi_select?: { id: string }[] } }>(
      `SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
      [rowId, axis.groupBy.property_id],
    )
    return { type: 'multi_select', multi_select: movedMultiSelect(cell?.value.multi_select ?? [], from, to) }
  }
  const shifts = from !== NO_VALUE_KEY && to !== NO_VALUE_KEY
  if (shifts && axis.dateUnit !== null) return shiftedDateOf(tx, axis, rowId, from, to)
  if (shifts && axis.numberSize !== null) return shiftedNumberOf(tx, axis, rowId, from, to)
  return cellValueFor(axis, to)
}

/** 그 행들이 선 칸 키들(행 id → 칸) — 다중 선택(PT-1b)이면 값마다 하나(값이 없으면 `''` 하나) · 그 밖은 하나. 없는 행은 없다. */
async function cellsOfMany(tx: Tx, board: Board, rowIds: readonly string[]): Promise<ReadonlyMap<string, string[]>> {
  const params = new ParamBag(3)
  const cell = cellSql(board, params)
  const rows = await tx.query<{ id: string; key: string }>(
    `SELECT p.id, ${cell.cellExpr} AS key
       FROM page p
       ${cell.joins}
      WHERE p.id = ANY($1::uuid[]) AND p.data_source_id = $2`,
    [rowIds, board.dataSourceId, ...params.values],
  )
  const cells = new Map<string, string[]>()
  for (const r of rows) {
    const list = cells.get(r.id)
    if (list === undefined) cells.set(r.id, [r.key])
    else list.push(r.key)
  }
  return cells
}

/** `before` 가 그 칸(하위 그룹이 없으면 열)의 살아 있는 카드인가. null(맨 뒤)이면 언제나 참이다. `moveRow` 가 **쓰기 전에** 묻는다. */
async function isInCell(tx: Tx, board: Board, before: string | null, cell: string): Promise<boolean> {
  if (before === null) return true
  const target = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1 AND p.data_source_id = $2 AND p.is_template = false AND b.lifecycle = 'live'`,
    [before, board.dataSourceId],
  )
  return target !== null && (await cellsOfMany(tx, board, [before])).get(before)?.includes(cell) === true
}

/**
 * 그 칸(하위 그룹이 없으면 열)에 이 행들을 차례대로 놓는다 — `before` 앞에(null 이면 맨 뒤). 옮기는 행들의 옛 자리는 이미 지워져 있고
 * `before` 는 `moveRows` 가 검사했다(`isInCell`). 키는 한 번에 만들어 한 문장으로 넣는다.
 *
 *   beforeRowId 있음 → 그 행의 자리 앞. 그 행에 자리가 없으면 거기까지 자리를 먼저 준다
 *   null            → 열의 맨 뒤. 자리 없는 행이 있으면 그것들에 먼저 자리를 준다 —
 *                     안 그러면 "맨 뒤"로 놓은 카드가 자리 없는 행들 **앞**에 그려진다
 */
async function placeRows(tx: Tx, board: Board, groupKey: string, rowIds: readonly string[], before: string | null): Promise<void> {
  if (rowIds.length === 0) return
  await materializePositions(tx, board, groupKey, rowIds, before)

  let keys: string[]
  if (before === null) {
    const last = await tx.queryOne<{ max: string | null }>(
      `SELECT max(order_idx) AS max FROM row_position WHERE view_id = $1 AND group_key = $2`,
      [board.viewId, groupKey],
    )
    keys = orderKeysBetween(last.max, null, rowIds.length)
  } else {
    const after = await tx.queryOne<{ order_idx: string }>(
      `SELECT order_idx FROM row_position WHERE view_id = $1 AND group_key = $2 AND row_id = $3`,
      [board.viewId, groupKey, before],
    )
    const prev = await tx.queryOne<{ max: string | null }>(
      `SELECT max(order_idx) AS max FROM row_position
        WHERE view_id = $1 AND group_key = $2 AND order_idx < $3`,
      [board.viewId, groupKey, after.order_idx],
    )
    keys = orderKeysBetween(prev.max, after.order_idx, rowIds.length)
  }
  await tx.query(
    `INSERT INTO row_position (view_id, group_key, row_id, order_idx)
     SELECT $1, $2, t.row_id, t.order_idx FROM unnest($3::uuid[], $4::text[]) AS t(row_id, order_idx)`,
    [board.viewId, groupKey, rowIds, keys],
  )
}

/**
 * 그룹의 자리 없는 행들에 트리 순서대로 자리를 준다 — `upTo` 까지(포함), null 이면 전부.
 *
 * 화면 순서를 바꾸지 않는다: 자리 없는 행은 자리 있는 행 **뒤에 트리 순서**로 보였고, 마지막 자리 뒤에 그 순서로
 * 키를 주니 그대로다. 필터는 보지 않는다 — 자리는 (뷰, 그룹)의 것이고 필터에 가린 행도 그 열의 행이다.
 */
async function materializePositions(
  tx: Tx,
  board: Board,
  groupKey: string,
  movingRowIds: readonly string[],
  upTo: string | null,
): Promise<void> {
  const params = new ParamBag(4)
  // 칸 키(B-4a — 하위 그룹이면 열 + 가로줄)로 묻는다 — `groupKey` 도 칸 키다
  const cell = cellSql(board, params)
  const unpositioned = await tx.query<{ id: string }>(
    `SELECT p.id
       FROM page p
       JOIN block b ON b.id = p.id
       ${cell.joins}
       LEFT JOIN row_position rp ON rp.view_id = $1 AND rp.row_id = p.id AND rp.group_key = $2
      WHERE p.data_source_id = $3 AND p.is_template = false AND b.lifecycle = 'live'
        AND ${cell.cellExpr} = $2 AND rp.row_id IS NULL AND p.id <> ALL(${params.bind(movingRowIds)}::uuid[])
      ORDER BY b.order_key COLLATE "C"`,
    [board.viewId, groupKey, board.dataSourceId, ...params.values],
  )
  const stop = upTo === null ? unpositioned.length : unpositioned.findIndex((r) => r.id === upTo) + 1
  const targets = unpositioned.slice(0, Math.max(0, stop))
  if (targets.length === 0) return

  const last = await tx.queryOne<{ max: string | null }>(
    `SELECT max(order_idx) AS max FROM row_position WHERE view_id = $1 AND group_key = $2`,
    [board.viewId, groupKey],
  )
  const keys = orderKeysBetween(last.max, null, targets.length)
  await tx.query(
    `INSERT INTO row_position (view_id, group_key, row_id, order_idx)
     SELECT $1, $2, t.row_id, t.order_idx FROM unnest($3::uuid[], $4::text[]) AS t(row_id, order_idx)`,
    [board.viewId, groupKey, targets.map((r) => r.id), keys],
  )
}
