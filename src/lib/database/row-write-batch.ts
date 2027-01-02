/**
 * 여러 행 쓰기가 한 번만 읽는 것 (BU-1 · 정본 [보강 BU-1])
 *
 * 한 트랜잭션에서 행마다 `writeCellsIn` 을 부르는 명령(여러 행 고치기 · 붙여넣기 · 그룹 옮기기 · 조건에 맞는 행 고치기)이 행마다 같은 답을
 * 다시 읽지 않게 한다. 쓰는 길은 그대로 하나다 — 묶음은 선택 인자이고, 묶음의 것이 아니면 쓰기가 스스로 읽는다.
 *
 * 차례: `holdRowWriteSource`(소스) → 대상 행 잠금 → `readRowWriteBatch`. 스키마 명령도 소스 → 행(· 뷰)이라 교착하지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { effectiveCapsOf } from '../permissions/effective.ts'
import type { CapSet } from '../permissions/levels.ts'
import { loadLiveDataSource, readSchemaGate, type DataSourceGate } from './data-source-gate.ts'

declare const batchBrand: unique symbol
/** 밖에서 만들 수 없다 — `readRowWriteBatch` 만 낸다(내용은 이 모듈의 WeakMap 에만 있다). */
export type RowWriteBatch = { readonly [batchBrand]: true }

/** 묶음이 한 행에 대해 아는 것. */
type RowWriteEntry = {
  readonly gate: DataSourceGate
  readonly caps: CapSet
  readonly locked: boolean
  /** 이 소스의 셀 바뀜을 듣는 DB automation 이 하나라도 있는가. */
  readonly automations: boolean
  /** 이 소스에 켜진 AI 자동 채우기가 하나라도 있는가. */
  readonly autofill: boolean
}

type State = {
  readonly tx: Tx
  readonly ctx: SessionContext
  readonly dataSourceId: string
  readonly rows: ReadonlyMap<string, RowWriteEntry>
}

const STATES = new WeakMap<RowWriteBatch, State>()

/**
 * 소스를 `FOR KEY SHARE` 로 쥔다 — 스키마 명령의 `FOR UPDATE` 만 기다리고 행 추가(`FOR NO KEY UPDATE`)는 막지 않는다. **행 · 뷰를 잠그기
 * 전 · 어떤 칸을 쓰기 전에** 부른다.
 */
export async function holdRowWriteSource(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<void> {
  await tx.query(
    `SELECT 1 FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 FOR KEY SHARE OF ds`,
    [dataSourceId, ctx.workspaceId],
  )
}

/** 대상 행을 **모두 잠근 뒤** 부른다. 이 소스의 살아 있는 행이 아닌 id 는 묶음에 들지 않는다. */
export async function readRowWriteBatch(tx: Tx, ctx: SessionContext, dataSourceId: string, rowIds: readonly string[]): Promise<RowWriteBatch> {
  await holdRowWriteSource(tx, ctx, dataSourceId)
  const batch = Object.freeze({}) as RowWriteBatch
  const rows = new Map<string, RowWriteEntry>()
  STATES.set(batch, { tx, ctx, dataSourceId, rows })
  const ds = rowIds.length === 0 ? null : await loadLiveDataSource(tx, ctx, dataSourceId)
  if (ds === null) return batch
  const gate = await readSchemaGate(tx, dataSourceId, ds)
  const own = await tx.query<{ id: string; locked: boolean }>(
    `SELECT p.id, EXISTS (SELECT 1 FROM node_lock l WHERE l.node_id = p.id) AS locked
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = ANY($1::uuid[]) AND p.data_source_id = $2 AND b.workspace_id = $3 AND b.lifecycle = 'live'`,
    [rowIds, dataSourceId, ctx.workspaceId],
  )
  const caps = await effectiveCapsOf(tx, ctx, own.map((r) => r.id))
  // 듣는 것이 없으면 행마다의 질의를 건너뛴다 — 조건은 `routeCellsEdited` · `routeAutofillEdited` 보다 넓게(있다고 보면 그쪽이 다시 가른다)
  const watch = await tx.queryOne<{ automations: boolean; autofill: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM automation a JOIN automation_trigger t ON t.automation_id = a.id
                     WHERE a.host_data_source_id = $1 AND a.kind = 'db_automation' AND a.enabled AND t.type = 'property_edited') AS automations,
            EXISTS (SELECT 1 FROM property pr JOIN automation a ON a.host_property_id = pr.id AND a.kind = 'ai_autofill' AND a.enabled
                     WHERE pr.data_source_id = $1 AND pr.deleted_at IS NULL) AS autofill`,
    [dataSourceId],
  )
  for (const row of own) rows.set(row.id, { gate, caps: caps.get(row.id)!, locked: row.locked, ...watch })
  return batch
}

/** 같은 트랜잭션 · 같은 ctx · 같은 소스의 묶음에 든 행일 때만 — 아니면 null(부르는 쪽이 스스로 읽는다). */
export function rowWriteEntry(
  batch: RowWriteBatch | undefined,
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  dataSourceId: string,
): RowWriteEntry | null {
  const state = batch === undefined ? undefined : STATES.get(batch)
  if (state === undefined || state.tx !== tx || state.ctx !== ctx || state.dataSourceId !== dataSourceId) return null
  return state.rows.get(rowId) ?? null
}
