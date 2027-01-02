/**
 * data_source 의 살아 있는 문과 스키마 — 행 명령(`row.ts`)과 여러 행 쓰기의 묶음(`row-write-batch.ts`)이 함께 읽는다.
 * 권한은 여기서 묻지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'

type PropertyMeta = { id: string; type: string; writable: string; order_idx: string; config: unknown }

export type DataSourceGate = {
  dataSourceId: string
  containerId: string
  schemaVersion: string
  properties: Map<string, PropertyMeta>
  titlePropertyId: string | null
}

type LiveDataSource = { id: string; container_id: string; schema_version: string }

/** 이 워크스페이스의 살아 있는 data source(그 데이터베이스도 살아 있다). */
export async function loadLiveDataSource(tx: Tx, ctx: Pick<SessionContext, 'workspaceId'>, dataSourceId: string): Promise<LiveDataSource | null> {
  return tx.queryMaybe<LiveDataSource>(
    `SELECT ds.id, ds.owner_database_id AS container_id, ds.schema_version
       FROM data_source ds
       JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
    [dataSourceId, ctx.workspaceId],
  )
}

/** 문을 지난 뒤의 스키마 — 살아 있는 속성들. */
export async function readSchemaGate(tx: Tx, dataSourceId: string, ds: LiveDataSource): Promise<DataSourceGate> {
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
