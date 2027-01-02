/**
 * 표의 여러 행 — 휴지통 · 복제 · 속성 바꾸기 · 되살리기 (MR-1 · F-04-02)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-1]
 *
 * 행마다의 규칙은 여기 없다 — 단건 명령의 본체(`trashRowIn` · `updateCellsIn` · `duplicateRowIn` · `restorePageIn`)를 **한 트랜잭션**에서 행마다
 * 부른다. 여기가 정하는 것은 셋뿐이다.
 *
 *   · 전부 아니면 전무 — 한 행이라도 거부되면 트랜잭션이 되돌아간다. 이 소스의 행이 아니거나 · 템플릿이거나 · 이 워크스페이스에 없는 id 가
 *     섞였으면 통째로 `not_found`. 이 소스의 행인데 **남이 먼저 버린 것**만 건너뛰고 그 수를 돌려준다.
 *   · 잠금 순서 — 대상 행을 **id 순**으로 한 문장에서 먼저 잡는다. 겹치는 행을 두 사람이 다른 순서로 보내도 서로를 기다리기만 한다.
 *   · 소스의 문은 한 번 — 휴지통 · 복제 · 되살리기는 소스의 권한을 한 번 묻는다. 셀 쓰기는 행의 권한이라(`writeCellsIn`) 행마다 따진다 —
 *     읽기는 한 번에(BU-1 · `row-write-batch.ts`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { restorePageIn, TrashError, type TrashErrorCode } from '../block/trash.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { MAX_BULK_DUPLICATE_ROWS, MAX_BULK_ROWS } from './limits.ts'
import { duplicateRowIn } from './row-duplicate.ts'
import { mergeList, type BulkSetMode } from './row-bulk-mode.ts'
import { isBulkSetType } from './row-selection.ts'
import { holdRowWriteSource, readRowWriteBatch } from './row-write-batch.ts'
import { isRowFailure, openDataSource, readRows, trashRowIn, writeCellsIn, type RowCell, type RowFailure, type RowSummary } from './row.ts'
import type { TemplateFailure } from './template.ts'

export type BulkFailure = RowFailure | TemplateFailure | TrashErrorCode | 'too_many_rows'

export type BulkRefusal = { readonly ok: false; readonly reason: BulkFailure; readonly issues?: readonly ValidationIssue[] }

type Done = { readonly ok: true; readonly done: readonly string[]; readonly skipped: number }

export type BulkTrashResult = Done | BulkRefusal
export type BulkRestoreResult = Done | BulkRefusal
export type BulkSetResult = (Done & { readonly rows: readonly RowSummary[]; readonly shifted: readonly string[] }) | BulkRefusal
export type BulkDuplicateResult =
  | (Done & { readonly copies: readonly { readonly sourceId: string; readonly row: RowSummary }[]; readonly skippedPages: number; readonly skippedLinks: number })
  | BulkRefusal

const refuse = (reason: BulkFailure): BulkRefusal => ({ ok: false, reason })

/** 요청의 행 id — 1 ~ 상한개의 겹치지 않는 uuid. */
export function checkIds(rowIds: readonly string[], max: number = MAX_BULK_ROWS): readonly string[] | BulkRefusal {
  if (rowIds.length > max) return refuse('too_many_rows')
  if (rowIds.length === 0 || !rowIds.every((id) => isUuid(id))) return refuse('invalid_value')
  const ids = rowIds.map((id) => id.toLowerCase())
  return new Set(ids).size === ids.length ? ids : refuse('invalid_value')
}

type Target = {
  id: string
  lifecycle: string
  trash_root_id: string | null
  data_source_id: string | null
  is_template: boolean
  parent_type: string
}

/** 대상 행을 id 순으로 잠그고 읽는다. 이 워크스페이스의 이 소스의 보통 행이 아닌 것이 하나라도 있으면 거부. 돌려주는 것은 id 순이다. */
export async function lockTargets(tx: Tx, ctx: SessionContext, dataSourceId: string, ids: readonly string[]): Promise<Target[] | BulkRefusal> {
  const rows = await tx.query<Target>(
    `SELECT b.id, b.lifecycle::text AS lifecycle, b.trash_root_id, p.data_source_id, p.is_template, b.parent_type
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = ANY($1::uuid[]) AND b.workspace_id = $2
      ORDER BY b.id
      FOR UPDATE OF b`,
    [ids, ctx.workspaceId],
  )
  if (rows.length !== ids.length) return refuse('not_found')
  if (rows.some((r) => r.data_source_id !== dataSourceId || r.parent_type !== 'data_source' || r.is_template)) return refuse('not_found')
  return rows
}

/** 여러 행을 휴지통으로 — 행마다 `trashRow` 와 같은 일(하위 페이지 · 활동 · 웹훅)이 난다. */
export async function bulkTrashRows(ctx: SessionContext, dataSourceId: string, rowIds: readonly string[]): Promise<BulkTrashResult> {
  const ids = checkIds(rowIds)
  if ('ok' in ids) return ids
  if (!isUuid(dataSourceId)) return refuse('not_found')
  return withCommandTransaction<BulkTrashResult>(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'edit_content')
    if (isRowFailure(gate)) return gate as BulkRefusal
    const targets = await lockTargets(tx, ctx, gate.dataSourceId, ids)
    if ('ok' in targets) return targets
    const done: string[] = []
    for (const target of targets) {
      if (target.lifecycle !== 'live') continue
      const trashed = await trashRowIn(tx, ctx, target.id, gate.dataSourceId)
      if (!trashed.ok) return trashed
      done.push(target.id)
    }
    return { ok: true, done, skipped: ids.length - done.length }
  })
}

/** 다중 선택 · 사람 값 안의 id 들 — 모양이 그 타입이 아니면 null. */
function listIds(value: unknown, type: string): string[] | null {
  const record = value as Record<string, unknown> | null | undefined
  const list = record?.type === type ? record[type] : null
  if (!Array.isArray(list) || !list.every((item) => typeof (item as { id?: unknown } | null)?.id === 'string')) return null
  return list.map((item) => (item as { id: string }).id)
}

/** 그 행의 지금 값에 더하거나 뺀 칸 — 바뀔 것이 없으면 빈 목록. 행을 잠근 뒤에 부른다(겹친 두 더하기가 서로를 지우지 않는다). */
async function mergedCells(tx: Tx, rowId: string, propertyId: string, type: string, picked: readonly string[], mode: 'add' | 'remove'): Promise<RowCell[]> {
  const stored = await tx.queryMaybe<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId])
  const next = mergeList(listIds(stored?.value, type) ?? [], picked, mode)
  return next === null ? [] : [{ propertyId, value: { type, [type]: next.map((id) => ({ id })) } as RowCell['value'] }]
}

/**
 * 한 속성의 값을 여러 행에 — 행마다 `updateCells` 와 같은 검사 · 같은 일. `replace` 는 값 전체(사람 칸도)다.
 * `add` · `remove` 는 다중 선택 · 사람만 — 행마다의 지금 값에서 셈하고, 값이 그대로인 행은 쓰지 않는다(`rows` 에도 싣지 않는다 · 권한 · 잠금은 묻는다).
 */
export async function bulkSetCells(
  ctx: SessionContext,
  dataSourceId: string,
  rowIds: readonly string[],
  cell: RowCell,
  mode: BulkSetMode = 'replace',
): Promise<BulkSetResult> {
  const ids = checkIds(rowIds)
  if ('ok' in ids) return ids
  if (!isUuid(dataSourceId)) return refuse('not_found')
  return withCommandTransaction<BulkSetResult>(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
    if (isRowFailure(gate)) return gate as BulkRefusal
    const property = gate.properties.get(cell.propertyId)
    if (property === undefined) return refuse('unknown_property')
    if (!isBulkSetType(property.type)) return refuse('readonly_property')
    let picked: readonly string[] = []
    if (mode !== 'replace') {
      const list = property.type === 'multi_select' || property.type === 'people' ? listIds(cell.value, property.type) : null
      if (list === null) return refuse('invalid_value')
      picked = list
    }
    await holdRowWriteSource(tx, ctx, gate.dataSourceId)
    const targets = await lockTargets(tx, ctx, gate.dataSourceId, ids)
    if ('ok' in targets) return targets
    const batch = await readRowWriteBatch(tx, ctx, gate.dataSourceId, ids)

    const selected = new Set(ids)
    const done: string[] = []
    const changed: string[] = []
    const shifted = new Set<string>()
    for (const target of targets) {
      if (target.lifecycle !== 'live') continue
      const cells = mode === 'replace' ? [cell] : await mergedCells(tx, target.id, cell.propertyId, property.type, picked, mode)
      const updated = await writeCellsIn(tx, ctx, target.id, { cells, shiftExclude: selected }, batch)
      if (!updated.ok) return { ok: false, reason: updated.reason, ...(updated.issues ? { issues: updated.issues } : {}) }
      done.push(target.id)
      if (cells.length > 0) changed.push(target.id)
      for (const id of updated.value.shifted) shifted.add(id)
    }
    const rows = await readRows(tx, changed)
    if (rows === null) return refuse('not_found')
    return { ok: true, done, skipped: ids.length - done.length, rows, shifted: [...shifted] }
  })
}

/** 여러 행을 복제 — 사본은 각 원본 바로 뒤. 보낸 순서(화면의 순서)로 만든다(고유 ID 가 그 순서로 선다). */
export async function bulkDuplicateRows(ctx: SessionContext, dataSourceId: string, rowIds: readonly string[]): Promise<BulkDuplicateResult> {
  const ids = checkIds(rowIds, MAX_BULK_DUPLICATE_ROWS)
  if ('ok' in ids) return ids
  if (!isUuid(dataSourceId)) return refuse('not_found')
  return withCommandTransaction<BulkDuplicateResult>(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'create_child')
    if (isRowFailure(gate)) return gate as BulkRefusal
    const targets = await lockTargets(tx, ctx, gate.dataSourceId, ids)
    if ('ok' in targets) return targets
    const live = new Set(targets.filter((t) => t.lifecycle === 'live').map((t) => t.id))

    const copies: { sourceId: string; row: RowSummary }[] = []
    let skippedPages = 0
    let skippedLinks = 0
    for (const id of ids) {
      if (!live.has(id)) continue
      const copied = await duplicateRowIn(tx, ctx, id, gate)
      if (!copied.ok) return copied
      copies.push({ sourceId: id, row: copied.value.row })
      skippedPages += copied.value.skippedPages
      skippedLinks += copied.value.skippedLinks
    }
    return { ok: true, done: copies.map((c) => c.sourceId), skipped: ids.length - copies.length, copies, skippedPages, skippedLinks }
  })
}

/**
 * 방금 버린 행들을 되살린다 — 받은 id 가운데 **지금 제 루트로 휴지통에 있는 것**만. 그 행에 딸려 들어간 하위 페이지는 함께, 전부터 따로
 * 버려져 있던 자손은 그대로다(B3 — `restorePageIn`). 이미 살아 있거나 영구 삭제된 것은 건너뛴다.
 */
export async function bulkRestoreRows(ctx: SessionContext, dataSourceId: string, rowIds: readonly string[]): Promise<BulkRestoreResult> {
  const ids = checkIds(rowIds)
  if ('ok' in ids) return ids
  if (!isUuid(dataSourceId)) return refuse('not_found')
  try {
    return await withCommandTransaction<BulkRestoreResult>(async (tx) => {
      const gate = await openDataSource(tx, ctx, dataSourceId, 'edit_content')
      if (isRowFailure(gate)) return gate as BulkRefusal
      const targets = await lockTargets(tx, ctx, gate.dataSourceId, ids)
      if ('ok' in targets) return targets
      const done: string[] = []
      for (const target of targets) {
        if (target.lifecycle !== 'trashed' || target.trash_root_id !== target.id) continue
        await restorePageIn(tx, ctx, asBlockId(target.id))
        done.push(target.id)
      }
      return { ok: true, done, skipped: ids.length - done.length }
    })
  } catch (e) {
    if (e instanceof TrashError) return refuse(e.code)
    throw e
  }
}
