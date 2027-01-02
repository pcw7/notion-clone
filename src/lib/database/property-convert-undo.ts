/**
 * 타입 바꾸기의 되돌리기 정보 — 쌓고 · 읽고 · 되살린다 (UC-1 · F-03-14)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 UC-1] · 마이그레이션 0232
 *
 * 길은 하나다 — **원래 타입으로 바꾸기가 곧 되돌리기다**(`property-convert.ts`). 이 파일은 그 명령이 쓰는 조각들이다. 칸은 행마다
 * 질의하지 않고 한 문장으로 옮긴다(1만 칸).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readCell } from './cell-format.ts'
import { isSchemaFailure, lockSchema } from './property-schema.ts'
import type { CellValue, MvpPropertyType, StatusGroupKind } from './property-types.ts'
import { CONVERSION_UNDO_DAYS, CONVERSION_UNDO_DEPTH, type ConvertibleType } from './type-conversion.ts'

export type ConversionSnapshot = {
  readonly id: string
  readonly fromType: MvpPropertyType
  readonly toType: string
  readonly fromConfig: Record<string, unknown>
  readonly fromGroups: Record<string, StatusGroupKind> | null
  readonly viewFormats: unknown[] | null
  readonly lost: number
  readonly expiresAt: Date
}

/** 속성의 맨 위(마지막) 되돌리기 — 기한이 지난 것은 없는 것으로 본다(보존 잡이 늦어도). */
export async function readTopConversion(tx: Tx, propertyId: string): Promise<ConversionSnapshot | null> {
  const row = await tx.queryMaybe<{
    id: string
    from_type: MvpPropertyType
    to_type: string
    from_config: Record<string, unknown>
    from_groups: Record<string, StatusGroupKind> | null
    view_formats: unknown[] | null
    lost: number
    expires_at: Date
  }>(
    `SELECT id, from_type::text AS from_type, to_type::text AS to_type, from_config, from_groups, view_formats, lost, expires_at
       FROM property_conversion WHERE property_id = $1 AND expires_at > now() ORDER BY seq DESC LIMIT 1`,
    [propertyId],
  )
  if (row === null) return null
  return {
    id: row.id,
    fromType: row.from_type,
    toType: row.to_type,
    fromConfig: row.from_config,
    fromGroups: row.from_groups,
    viewFormats: row.view_formats,
    lost: row.lost,
    expiresAt: row.expires_at,
  }
}

export type UndoCell = {
  /** 바꾸기 앞의 칸(저장된 모양 그대로). */
  readonly before: unknown
  /** 지금 칸이 그때의 결과와 같다(칸이 없던 결과면 지금도 없다) — 같으면 `before` 로 되돌린다. */
  readonly untouched: boolean
}

/** 행마다의 옛 칸 — 견주기는 DB 의 `jsonb` 같음으로. 부르는 쪽이 지금 칸을 이미 잠갔다. */
export async function readUndoCells(tx: Tx, conversionId: string, propertyId: string): Promise<Map<string, UndoCell>> {
  const rows = await tx.query<{ page_id: string; before: unknown; untouched: boolean }>(
    `SELECT c.page_id, c.before, v.value IS NOT DISTINCT FROM c.after AS untouched
       FROM property_conversion_cell c
       LEFT JOIN page_property_value v ON v.page_id = c.page_id AND v.property_id = $2
      WHERE c.conversion_id = $1`,
    [conversionId, propertyId],
  )
  return new Map(rows.map((r) => [r.page_id, { before: r.before, untouched: r.untouched }]))
}

export type RestoredCell = { readonly value: CellValue; /** 저장할 모양 — 손대지 않았으면 옛 칸 그대로. */ readonly raw: unknown }

/** 옛 칸을 되살린다 — 그사이 지운 옵션은 되살리지 않는다(선택 · 상태는 칸을 비우고 다중 선택은 남은 것만). 비면 null. */
export function restoreCell(type: MvpPropertyType, before: unknown, optionIds: ReadonlySet<string>): RestoredCell | null {
  const value = readCell(type, before)
  switch (value.type) {
    case 'select':
      if (value.select !== null && !optionIds.has(value.select.id)) return null
      break
    case 'status':
      if (value.status !== null && !optionIds.has(value.status.id)) return null
      break
    case 'multi_select': {
      const alive = value.multi_select.filter((ref) => optionIds.has(ref.id))
      if (alive.length === value.multi_select.length) break
      if (alive.length === 0) return null
      const next: CellValue = { type: 'multi_select', multi_select: alive }
      return { value: next, raw: next }
    }
    default:
      break
  }
  return { value, raw: before }
}

/**
 * 바꾸기 하나를 쌓는다. **타입 · config · 그룹 · 뷰 형식 · 칸을 고치기 전에** 부른다 — 옛것을 DB 에서 곧장 옮겨 적는다.
 * `after` 는 새로 쓸 칸(없는 행은 NULL 로 남는다). `stale` 이면 쌓여 있던 것이 지금 타입과 맞지 않는다 — 버린다.
 */
export async function saveConversion(
  tx: Tx,
  input: {
    readonly dataSourceId: string
    readonly propertyId: string
    readonly from: MvpPropertyType
    readonly to: ConvertibleType
    readonly lost: number
    readonly after: readonly { readonly pageId: string; readonly value: unknown }[]
    readonly stale: boolean
  },
): Promise<void> {
  await tx.query(`DELETE FROM property_conversion WHERE property_id = $1 AND ($2::boolean OR expires_at <= now())`, [input.propertyId, input.stale])
  const id = randomUUID()
  await tx.query(
    `INSERT INTO property_conversion (id, property_id, seq, from_type, to_type, from_config, from_groups, view_formats, lost, expires_at)
     SELECT $1, p.id, COALESCE((SELECT max(seq) FROM property_conversion WHERE property_id = p.id), 0) + 1,
            $3::property_type, $4::property_type, COALESCE(p.config, '{}'::jsonb),
            CASE WHEN $3::property_type = 'status' THEN COALESCE(
              (SELECT jsonb_object_agg(o.id, g.kind) FROM select_option o JOIN status_group g ON g.id = o.group_id WHERE o.property_id = p.id),
              '{}'::jsonb) END,
            CASE WHEN $3::property_type = 'date' THEN
              (SELECT jsonb_agg(jsonb_build_object('view_id', vp.view_id, 'date_format', vp.date_format, 'time_format', vp.time_format))
                 FROM view_property vp
                WHERE vp.view_id IN (SELECT id FROM view WHERE data_source_id = $6) AND vp.property_id = p.id
                  AND (vp.date_format IS NOT NULL OR vp.time_format IS NOT NULL)) END,
            $5, now() + make_interval(days => $7)
       FROM property p WHERE p.id = $2`,
    [id, input.propertyId, input.from, input.to, input.lost, input.dataSourceId, CONVERSION_UNDO_DAYS],
  )
  await tx.query(
    `INSERT INTO property_conversion_cell (conversion_id, page_id, before, after)
     SELECT $1, v.page_id, v.value, t.after
       FROM page_property_value v
       LEFT JOIN unnest($3::uuid[], $4::jsonb[]) AS t(page_id, after) ON t.page_id = v.page_id
      WHERE v.property_id = $2`,
    [id, input.propertyId, input.after.map((c) => c.pageId), input.after.map((c) => JSON.stringify(c.value))],
  )
  await tx.query(
    `DELETE FROM property_conversion WHERE property_id = $1
       AND seq <= (SELECT seq FROM property_conversion WHERE property_id = $1 ORDER BY seq DESC OFFSET $2 LIMIT 1)`,
    [input.propertyId, CONVERSION_UNDO_DEPTH],
  )
}

/** 되돌리며 날짜의 뷰별 형식을 돌려놓는다 — **아직 비어 있는** 뷰에만(그 뒤에 고른 형식이 이긴다). */
export async function restoreViewFormats(tx: Tx, propertyId: string, formats: readonly unknown[]): Promise<void> {
  await tx.query(
    `UPDATE view_property vp SET date_format = f.date_format, time_format = f.time_format
       FROM jsonb_to_recordset($2::jsonb) AS f(view_id uuid, date_format text, time_format text)
      WHERE vp.view_id = f.view_id AND vp.property_id = $1 AND vp.date_format IS NULL AND vp.time_format IS NULL`,
    [propertyId, JSON.stringify(formats)],
  )
}

/** 되돌리며 상태 옵션의 범주를 돌려놓는다 — 그룹을 만들고 모두 할 일에 넣은 **뒤에** 부른다(그 뒤에 생긴 옵션은 할 일에 남는다). */
export async function restoreStatusGroups(
  tx: Tx,
  propertyId: string,
  groups: Readonly<Record<string, StatusGroupKind>>,
  groupIds: ReadonlyMap<StatusGroupKind, string>,
): Promise<void> {
  const entries = Object.entries(groups)
  await tx.query(
    `UPDATE select_option o SET group_id = t.group_id FROM unnest($2::uuid[], $3::uuid[]) AS t(id, group_id)
      WHERE o.id = t.id AND o.property_id = $1`,
    [propertyId, entries.map(([id]) => id), entries.map(([, kind]) => groupIds.get(kind))],
  )
}

export type ConversionUndo = { readonly from_type: string; readonly lost: number; readonly expires_at: string }

/**
 * 지금 되돌릴 수 있는 바꾸기 — 타입 고르기를 열 때 묻는다(스키마 읽기에는 얹지 않는다). 구조를 고칠 수 있는 사람만 — 아니면 `null`
 * 대신 `not_found`.
 */
export async function getConversionUndo(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
): Promise<{ readonly ok: true; readonly undo: ConversionUndo | null } | { readonly ok: false; readonly reason: 'not_found' }> {
  const missing = { ok: false, reason: 'not_found' } as const
  if (!isUuid(dataSourceId)) return missing
  return withReadTransaction(async (tx) => {
    if (isSchemaFailure(await lockSchema(tx, ctx, dataSourceId, undefined, false))) return missing
    const property = await tx.queryMaybe<{ type: string }>(
      `SELECT type::text AS type FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [propertyId, dataSourceId],
    )
    if (property === null) return missing
    const top = await readTopConversion(tx, propertyId)
    const undo =
      top === null || top.toType !== property.type ? null : { from_type: top.fromType, lost: top.lost, expires_at: top.expiresAt.toISOString() }
    return { ok: true, undo } as const
  })
}
