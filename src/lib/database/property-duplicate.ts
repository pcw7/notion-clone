/**
 * 속성 복제 (HM-1 · F-03-02)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 HM-1]
 *
 * 설명 · 설정 · 옵션(상태는 그룹까지) · **값까지** 한 트랜잭션에서 새 id 로 만든다. 옵션 · 그룹의 id 는 새것이라 값 · 설정의 id 도 바꾼다
 * (데이터베이스 복제와 같은 지도 · `duplicate-database-remap.ts`) — 안 바꾸면 사본의 옵션 고치기가 원본의 값에 닿는다.
 *
 * 값을 쓰는 의무는 타입 바꾸기(`property-convert.ts`)와 같다: 사이드카는 쓰는 값에서 · 캐시 · 검색 색인 · 파일 참조 수는 DB 트리거 · 표 변경
 * 신호는 `bumpSchema`. 행의 버전은 올리지 않고 자동화 · 알림은 돌지 않는다(사람이 값을 고친 것이 아니다).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { COPY_SUFFIX } from '../block/duplicate-remap.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { remapIds } from './duplicate-database-remap.ts'
import { MAX_CONVERT_CELLS } from './property-convert.ts'
import {
  insertPropertyIn,
  newPropertyId,
} from './property.ts'
import {
  MAX_PROPERTY_NAME_LENGTH,
  bumpSchema,
  isSchemaFailure,
  lockSchema,
  readSchema,
  schemaChange,
  type PropertyFailure,
  type SchemaSnapshot,
} from './property-schema.ts'
import { deriveSidecars, isDuplicableType, isOptionType, type AppPropertyType, type CellValue } from './property-types.ts'
import { keyBeside } from './view.ts'

export type DuplicatePropertyFailure = PropertyFailure | 'too_large'

export type DuplicatePropertyResult =
  | { readonly ok: true; readonly value: { readonly schema: SchemaSnapshot; readonly propertyId: string; readonly name: string } }
  | { readonly ok: false; readonly reason: DuplicatePropertyFailure }

export async function duplicateProperty(ctx: SessionContext, dataSourceId: string, propertyId: string): Promise<DuplicatePropertyResult> {
  return withCommandTransaction((tx) => duplicatePropertyIn(tx, ctx, dataSourceId, propertyId))
}

type Row = Record<string, unknown>

/** 같은 일을 주어진 트랜잭션 안에서. `maxCells` 는 시험이 상한을 낮출 때만 준다. */
export async function duplicatePropertyIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  maxCells: number = MAX_CONVERT_CELLS,
): Promise<DuplicatePropertyResult> {
  const ds = await lockSchema(tx, ctx, dataSourceId)
  if (isSchemaFailure(ds)) return ds as DuplicatePropertyResult
  // 값을 쓴다 — 구조 권한만으로는 모자란다
  if (!can(await effectiveCaps(tx, ctx, ds.container_id), 'edit_content')) return { ok: false, reason: 'forbidden' } as const

  const source = await tx.queryMaybe<{ name: string; description: string | null; type: AppPropertyType; config: Row | null }>(
    `SELECT name, description, type::text AS type, config FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (source === null) return { ok: false, reason: 'not_found' } as const
  if (!isDuplicableType(source.type)) return { ok: false, reason: 'unsupported_type' } as const

  // 상한은 쓰기 전에 — 아무것도 만들지 않는다
  const cells = await tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM page_property_value WHERE property_id = $1`, [propertyId])
  if (Number(cells.n) > maxCells) return { ok: false, reason: 'too_large' } as const

  const groups = await readRows(tx, `SELECT to_jsonb(g) AS row FROM status_group g WHERE g.property_id = $1`, [propertyId])
  const options = await readRows(tx, `SELECT to_jsonb(o) AS row FROM select_option o WHERE o.property_id = $1 ORDER BY o.order_idx, o.id`, [propertyId])
  const copyId = newPropertyId()
  const ids = new Map<string, string>([[propertyId, copyId]])
  for (const row of [...groups, ...options]) ids.set(String(row.id), randomUUID())

  // AI 자동 채우기 설정은 복사하지 않는다(켠 사람 · 비용이 따라온다)
  const config: Row = { ...(source.config ?? {}) }
  delete config.ai_autofill
  const copied = remapIds(config, ids)

  const name = await freeName(tx, dataSourceId, source.name)
  const inserted = await insertPropertyIn(tx, dataSourceId, {
    id: copyId,
    name,
    type: source.type,
    description: source.description,
    // status 의 기본 옵션은 옵션이 생긴 뒤에 적는다
    config: source.type === 'status' ? {} : copied,
  })
  if (isSchemaFailure(inserted)) return inserted as DuplicatePropertyResult
  await tx.query(
    `UPDATE property n SET origin = o.origin, writable = o.writable, can_pin = o.can_pin, can_place_in_panel = o.can_place_in_panel
       FROM property o WHERE n.id = $1 AND o.id = $2`,
    [copyId, propertyId],
  )

  // 상태 그룹 → 옵션(옵션의 FK 가 그룹을 가리킨다)
  await insertRows(tx, 'status_group', groups.map((g) => remapIds(g, ids)))
  await insertRows(tx, 'select_option', options.map((o) => remapIds(o, ids)))
  if (source.type === 'status') await tx.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [copyId, JSON.stringify(copied)])
  // 수식 · 롤업이 읽는 것 — 사본도 같은 것을 읽는다(지우기 전 알림 · 순환 검사)
  await tx.query(
    `INSERT INTO property_dependency (dependent_property_id, source_property_id, via_relation_id)
     SELECT $1, source_property_id, via_relation_id FROM property_dependency WHERE dependent_property_id = $2`,
    [copyId, propertyId],
  )

  await copyCells(tx, propertyId, copyId, source.type, ids)
  await copyViewColumns(tx, dataSourceId, propertyId, copyId)

  await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'created', copyId))
  return { ok: true, value: { schema: await readSchema(tx, dataSourceId), propertyId: copyId, name } } as const
}

/** "이름 (1)" — 데이터베이스 복제의 꼬리표. 겹치면 다음 수. 상한을 넘으면 이름의 뒤를 자른다. */
async function freeName(tx: Tx, dataSourceId: string, name: string): Promise<string> {
  const taken = new Set((await tx.query<{ name: string }>(`SELECT name FROM property WHERE data_source_id = $1 AND deleted_at IS NULL`, [dataSourceId])).map((r) => r.name))
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? COPY_SUFFIX : ` (${n})`
    const candidate = `${name.slice(0, MAX_PROPERTY_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
}

async function copyCells(tx: Tx, from: string, to: string, type: AppPropertyType, ids: ReadonlyMap<string, string>): Promise<void> {
  // 다중 선택도 옵션 id 를 담는다(`isOptionType` 은 값이 하나인 둘만)
  if (!isOptionType(type) && type !== 'multi_select') {
    // id 를 담지 않는 값 — DB 안에서 그대로 옮긴다(사이드카까지)
    await tx.query(
      `INSERT INTO page_property_value (page_id, property_id, value, num_value, text_value, date_start, date_end, bool_value, filled_by, updated_at)
       SELECT page_id, $2, value, num_value, text_value, date_start, date_end, bool_value, 'user', now()
         FROM page_property_value WHERE property_id = $1`,
      [from, to],
    )
    return
  }
  const rows = await tx.query<{ page_id: string; value: CellValue }>(`SELECT page_id, value FROM page_property_value WHERE property_id = $1`, [from])
  if (rows.length === 0) return
  const next = rows.map((r) => ({ pageId: r.page_id, value: remapIds(r.value, ids) }))
  const sidecars = next.map((c) => deriveSidecars(c.value))
  await tx.query(
    `INSERT INTO page_property_value (page_id, property_id, value, num_value, text_value, date_start, date_end, bool_value, filled_by, updated_at)
     SELECT t.page_id, $1, t.value, t.num, t.txt, t.ds, t.de, t.bool, 'user', now()
       FROM unnest($2::uuid[], $3::jsonb[], $4::numeric[], $5::text[], $6::timestamptz[], $7::timestamptz[], $8::boolean[])
         AS t(page_id, value, num, txt, ds, de, bool)`,
    [
      to,
      next.map((c) => c.pageId),
      next.map((c) => JSON.stringify(c.value)),
      sidecars.map((s) => s.num),
      sidecars.map((s) => s.text),
      sidecars.map((s) => s.dateStart),
      sidecars.map((s) => s.dateEnd),
      sidecars.map((s) => s.bool),
    ],
  )
}

/** 모든 뷰에서 원본 바로 오른쪽 · 원본의 보임 · 폭 · 줄바꿈 · 표시 형식 그대로. 원본의 열이 없는 뷰(숨김)에서는 사본도 숨긴다. */
async function copyViewColumns(tx: Tx, dataSourceId: string, from: string, to: string): Promise<void> {
  const originals = await readRows(
    tx,
    `SELECT to_jsonb(vp) AS row FROM view_property vp JOIN view v ON v.id = vp.view_id
      WHERE v.data_source_id = $1 AND v.type <> 'dashboard' AND vp.property_id = $2`,
    [dataSourceId, from],
  )
  const copies: Row[] = []
  for (const original of originals) {
    const viewId = String(original.view_id)
    const key = await keyBeside(tx, viewId, { propertyId: from, side: 'right' })
    if (key !== null) copies.push({ ...original, property_id: to, order_idx: key })
  }
  const viewIds = copies.map((c) => String(c.view_id))
  await tx.query(`DELETE FROM view_property WHERE property_id = $1 AND view_id = ANY($2::uuid[])`, [to, viewIds])
  await insertRows(tx, 'view_property', copies)
  await tx.query(`UPDATE view_property SET visible = false WHERE property_id = $1 AND NOT (view_id = ANY($2::uuid[]))`, [to, viewIds])
}

async function readRows(tx: Tx, sql: string, params: readonly unknown[]): Promise<Row[]> {
  return (await tx.query<{ row: Row }>(sql, params)).map((r) => r.row)
}

async function insertRows(tx: Tx, table: string, rows: readonly Row[]): Promise<void> {
  if (rows.length === 0) return
  await tx.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows)])
}
