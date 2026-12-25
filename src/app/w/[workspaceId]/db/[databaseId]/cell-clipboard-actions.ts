/**
 * 칸 범위의 복사 · 붙여넣기 · 비우기 · 되돌리기의 몸 (CB-1 · F-03-16) — 칸을 처음 고를 때 받는다(`use-cell-range.tsx`)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1]
 *
 * 규칙(클립보드의 모양 · 붙일 자리 · 결과 글)은 `lib/database/cell-clipboard.ts`. 여기는 화면의 값을 읽고 · `…/cells` 를 부르고 · 답을 표에 되돌린다.
 */

import {
  CELLS_MIME,
  copyCell,
  copyPayload,
  pasteSummary,
  planClear,
  planPaste,
  readClipboard,
  undoSummary,
  type PastePlan,
} from '@/lib/database/cell-clipboard'
import { fillRows } from '@/lib/database/cell-fill'
import type { CellRect, FillSpan } from '@/lib/database/cell-range'
import { insertOption, type SelectOption } from '@/lib/database/property-types'
import type { RowJson } from '@/lib/database/http'
import { ownWrites } from '@/lib/database/remote-cells'
import * as api from './table-api'
import type { CellEnv, CellDone, UndoRecord } from './use-cell-range'

export { CELLS_MIME }
export { startFillDrag } from './cell-fill-drag'
export { fillUnion } from '@/lib/database/cell-fill'

/** 범위를 클립보드의 세 모양으로 — 동기다(`copy` 사건 안에서 끝난다). */
export function copyOf(env: CellEnv, rect: CellRect): { readonly text: string; readonly html: string | null; readonly json: string } {
  const columns = env.columns.slice(rect.left, rect.right + 1)
  const names = new Map(Object.entries(env.names))
  const rows = env.rows.slice(rect.top, rect.bottom + 1).map((row, i) =>
    columns.map((column, j) =>
      copyCell(column, row.properties[column.propertyId], {
        names,
        labels: env.labels,
        shown: env.cellRefs.get(`${rect.top + i}:${rect.left + j}`)?.textContent?.trim() ?? '',
      }),
    ),
  )
  return copyPayload(env.dataSourceId, columns, rows)
}

type CellsReply = {
  readonly rows: RowJson[]
  readonly changes: UndoRecord['rows']
  readonly created: UndoRecord['created']
  readonly pasted: number
  readonly unreadable: number
  readonly skippedRows: number
  readonly options: readonly { readonly propertyId: string; readonly option: SelectOption }[]
  readonly shifted: readonly string[]
  readonly trashed: readonly string[]
  readonly keptCells: number
  readonly keptRows: number
}

function send(env: CellEnv, body: Record<string, unknown>): Promise<api.ApiResult<CellsReply>> {
  return api.call(
    `${api.base(env.workspaceId)}/data-sources/${env.dataSourceId}/cells`,
    { method: 'POST', headers: api.JSON_HEADERS, body: JSON.stringify(body) },
    (reply) => reply as unknown as CellsReply,
  )
}

/** 답의 행을 표에 — 있던 행은 갈아 끼우고(늦게 온 답은 버전으로 거른다) 새 행은 맨 뒤에. */
function applyRows(env: CellEnv, rows: readonly RowJson[], marks: UndoRecord['rows']): void {
  for (const change of marks) for (const cell of change.cells) env.markTouched(change.rowId, cell.propertyId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const known = new Set(env.rows.map((r) => r.id))
  for (const row of rows) env.markTouched(row.id)
  env.setRows((current) => {
    const present = new Set(current.map((r) => r.id))
    const next = current.map((r) => {
      const updated = byId.get(r.id)
      return updated !== undefined && BigInt(updated.version) >= BigInt(r.version) ? updated : r
    })
    // 그 사이 사라진 행을 되살리지 않는다 — 새로 받은 것만 잇는다
    return [...next, ...rows.filter((r) => !present.has(r.id) && !known.has(r.id))]
  })
  env.refreshRollups(rows.map((r) => r.id))
}

async function run(env: CellEnv, op: 'paste' | 'clear' | 'fill', plan: PastePlan): Promise<CellDone | null> {
  env.setError(null)
  env.setNotice(null)
  if (!plan.ok) {
    env.setError(plan.message)
    return null
  }
  if (plan.rows.length === 0 && plan.creates.length === 0) {
    env.setError(plan.droppedRows > 0 ? '행을 만들 권한이 없습니다.' : '붙이거나 비울 수 있는 칸이 없습니다.')
    return null
  }
  for (const row of plan.rows) for (const cell of row.cells) ownWrites.note(row.rowId, cell.propertyId)
  const result = await send(env, { op: 'paste', viewId: env.viewId, rows: plan.rows, creates: plan.creates })
  if (!result.ok) {
    env.setError(result.message)
    return null
  }
  const reply = result.value
  if (reply.options.length > 0) {
    env.setColumns((current) =>
      current.map((column) => {
        const added = reply.options.filter((o) => o.propertyId === column.propertyId)
        return added.length === 0 ? column : { ...column, options: added.reduce((list, o) => insertOption(list, o.option), column.options) }
      }),
    )
  }
  applyRows(env, reply.rows, reply.changes)
  // 따라 옮겨진 행(종속 관계)은 답에 값이 없다 — 다시 읽는다
  if (reply.shifted.length > 0) env.reload()
  const text = pasteSummary(op, {
    pasted: reply.pasted,
    created: reply.created.length,
    unreadable: reply.unreadable,
    droppedCols: plan.droppedCols,
    droppedRows: plan.droppedRows,
    skippedRows: reply.skippedRows,
  })
  const undo = reply.changes.length === 0 && reply.created.length === 0 ? undefined : { rows: reply.changes, created: reply.created }
  return { text, ...(undo ? { undo } : {}) }
}

export function paste(env: CellEnv, rect: CellRect, json: string, plain: string): Promise<CellDone | null> {
  const clip = readClipboard(json, plain)
  if (clip === null) return Promise.resolve(null)
  return run(
    env,
    'paste',
    planPaste({
      clip,
      rect,
      rowIds: env.rows.map((r) => r.id),
      columns: env.columns,
      dataSourceId: env.dataSourceId,
      hasMore: env.hasMore,
      canCreate: env.access.canCreateRows,
      groupCells: env.group?.cells ?? [],
    }),
  )
}

/**
 * 범위의 값을 `span` 의 행에 되풀이해 쓴다(FH-1) — 복사한 것을 그 자리에 붙이는 것과 같은 길(속 값 그대로 · 상한 · 권한 · 되돌리기). 새 행은 없다.
 * `planned` 는 보낼 것이 있을 때만 — 그때 화면이 범위를 넓힌다.
 */
export function fill(env: CellEnv, source: CellRect, span: FillSpan, planned: () => void): Promise<CellDone | null> {
  const clip = readClipboard(copyOf(env, source).json, '')!
  const plan = planPaste({
    clip: { ...clip, rows: fillRows(clip.rows, source, span) },
    rect: { left: source.left, right: source.right, top: span.from, bottom: span.to },
    rowIds: env.rows.map((r) => r.id),
    columns: env.columns,
    dataSourceId: env.dataSourceId,
    hasMore: env.hasMore,
    canCreate: false,
    groupCells: [],
  })
  if (plan.ok && plan.rows.length > 0) planned()
  return run(env, 'fill', plan)
}

export const clear = (env: CellEnv, rect: CellRect): Promise<CellDone | null> =>
  run(env, 'clear', planClear(rect, env.rows.map((r) => r.id), env.columns))

export async function undo(env: CellEnv, record: UndoRecord): Promise<CellDone | null> {
  env.setError(null)
  const result = await send(env, { op: 'undo', rows: record.rows, created: record.created })
  if (!result.ok) {
    env.setError(result.message)
    // 되돌리지 못했으면 줄을 둔다 — 다시 누를 수 있게
    return { text: '되돌리지 못했습니다.', undo: record }
  }
  const reply = result.value
  if (reply.trashed.length > 0) env.removeRows(reply.trashed)
  applyRows(env, reply.rows, record.rows)
  return { text: undoSummary(reply) }
}
