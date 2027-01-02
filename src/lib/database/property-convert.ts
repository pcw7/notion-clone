/**
 * 프로퍼티 타입 바꾸기 — DB 심화 2c-1조각 (F-03-14 의 서버 명령)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강] 프로퍼티 타입 바꾸기 · 마이그레이션 0053 · 03-database-core.md F-03-14
 *
 * ──────────────────────────────────────────────────────────────────────
 * 같은 id · 한 트랜잭션
 * ──────────────────────────────────────────────────────────────────────
 *
 * 프로퍼티의 `type` 을 바꾸고 그 칸 전부를 같은 트랜잭션에서 다시 쓴다 — id 는 그대로라(P2) 뷰의 컬럼 · 정렬 · rollup 의 참조가 끊기지
 * 않는다. 한 트랜잭션이라 "반쯤 바뀐 표"가 없다. 순서가 중요하다: **타입을 먼저 바꾸고** 칸을 다시 쓴다 — 칸의 봉투가 프로퍼티의 타입과
 * 같아야 한다(CV1 · 0053 의 트리거).
 *
 * 변환과 엇갈린 셀 쓰기(변환 전에 읽은 스키마로 옛 타입의 봉투를 쓰는 요청)는 CV1 이 거부한다. 이 명령은 칸을 `FOR UPDATE` 로 잠그고
 * 읽어 그사이의 쓰기를 기다리게 한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 손실은 확인을 받는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 값이 있던 칸이 비게 되는 변환(`"약 3개"` → 숫자)이 하나라도 있으면 `lossy_conversion` 과 그 개수로 거부한다 — 아무것도 바꾸지 않는다.
 * 확인(`confirmLoss`)을 실어 다시 부르면 바꾼다. 노션은 묻지 않고 바꾸고 되돌릴 수 없다(03).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 원래 타입으로 바꾸기가 곧 되돌리기다 (UC-1)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 바꾸기마다 옛 칸을 쌓고(`property-convert-undo.ts` · 30일 · 속성마다 셋), 맨 위의 바꾸기를 거꾸로 하는 부름이면 **푼다** — 손대지 않은
 * 칸은 옛 값 그대로, 그 뒤에 고친 칸은 보통의 변환으로. 나중에 고친 값을 옛 값으로 덮지 않는다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import { readCell } from './cell-format.ts'
import { operatorsFor } from './filter.ts'
import { pruneViewConditions } from './view-prune.ts'
import { readOptionsOf } from './options.ts'
import { bumpSchema, isSchemaFailure, lockSchema, readSchema, schemaChange, type PropertyFailure, type SchemaSnapshot } from './property-schema.ts'
import {
  OPTION_COLORS,
  STATUS_DEFAULT_OPTIONS,
  STATUS_GROUP_KINDS,
  deriveSidecars,
  isMvpPropertyType,
  type CellValue,
  type StatusGroupKind,
} from './property-types.ts'
import { canConvert, convertCell, isBlank, type ConvertibleType } from './type-conversion.ts'
import { readTopConversion, readUndoCells, restoreCell, restoreStatusGroups, restoreViewFormats, saveConversion } from './property-convert-undo.ts'

/** 한 번에 바꿀 수 있는 칸 수(정본 ⑦). 그 위는 백그라운드 잡이 필요하다(03 · 아직 없다). */
export const MAX_CONVERT_CELLS = 10_000

export type ConvertInput = {
  readonly type: unknown
  /** 값이 사라지는 칸이 있어도 바꾼다. 없으면 그런 칸이 있을 때 `lossy_conversion` 으로 거부한다. */
  readonly confirmLoss?: boolean
  readonly expectedVersion?: string
}

export type ConvertOutcome = {
  readonly schema: SchemaSnapshot
  /** 값이 있던 칸 중 새 타입으로 옮겨진 수. */
  readonly converted: number
  /** 값이 사라진 칸 수(확인을 받은 것). */
  readonly lost: number
  /** 지운 필터 규칙 수(이 속성을 가리키던 것 — 정본 ⑤ · 공유 층과 모든 사람의 개인 층 · RT-3). */
  readonly filtersRemoved: number
  /** 앞의 바꾸기를 푼 것이다(UC-1). */
  readonly undone: boolean
}

export type ConvertFailure = PropertyFailure | 'lossy_conversion' | 'too_large'

export type ConvertResult =
  | { readonly ok: true; readonly value: ConvertOutcome }
  /** `undo` — 되돌리는 길에서 난 손실(그 뒤에 고친 칸)이라 이번 것은 되돌릴 수 없다. */
  | { readonly ok: false; readonly reason: ConvertFailure; readonly lost?: number; readonly undo?: boolean; readonly currentVersion?: string }

const fail = (reason: ConvertFailure, extra: { lost?: number; undo?: boolean } = {}): ConvertResult => ({ ok: false, reason, ...extra })

export async function convertProperty(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: ConvertInput,
): Promise<ConvertResult> {
  return withCommandTransaction((tx) => convertPropertyIn(tx, ctx, dataSourceId, propertyId, input))
}

/**
 * 같은 일을 주어진 트랜잭션 안에서 — 공개 API 의 구조 쓰기(API-4b · `api/schema-writes.ts`)가 한 요청의 속성 변경을 한 트랜잭션에 묶는다
 * (`property.ts` `addPropertyIn` 과 같은 까닭).
 */
export async function convertPropertyIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: ConvertInput,
): Promise<ConvertResult> {
  const own = await lockSchema(tx, ctx, dataSourceId, input.expectedVersion)
  if (isSchemaFailure(own)) return own as ConvertResult

  const property = await tx.queryMaybe<{ name: string; type: string }>(
    `SELECT name, type::text AS type FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (property === null) return fail('not_found')
  // 제목은 바꿀 수도 바꿔 올 수도 없다(API 문서 명시 · P1).
  if (property.type === 'title' || input.type === 'title') return fail('title_immutable')
  if (property.type === input.type) {
    return { ok: true, value: { schema: await readSchema(tx, dataSourceId), converted: 0, lost: 0, filtersRemoved: 0, undone: false } } as const
  }
  if (!isMvpPropertyType(property.type)) return fail('unsupported_type')
  const from = property.type
  // ── 되돌리기(UC-1) — 맨 위의 바꾸기를 거꾸로 하는 부름인가. 바꿀 수 있는 쌍인지보다 먼저 본다(장소에서는 글로만 나가지만 되돌리기는 된다)
  const top = await readTopConversion(tx, propertyId)
  const undo = top !== null && top.toType === from && top.fromType === input.type ? top : null
  if (undo === null && !canConvert(from, input.type)) return fail('unsupported_type')
  const to = input.type as ConvertibleType

  // ── 칸 — 잠그고 읽는다(그사이의 셀 쓰기를 기다리게) ──
  // **표의 행 순서대로** 읽는다 — 선택으로 바꿀 때 옵션의 순서와 이름의 표기(대소문자만 다른 둘 중 어느 것)가 그 순서로 정해진다.
  // 순서 없이 읽으면 판마다 다른 옵션이 생긴다(검사가 두 번째 판에서 잡았다).
  const cells = await tx.query<{ page_id: string; value: unknown }>(
    `SELECT v.page_id, v.value FROM page_property_value v JOIN block b ON b.id = v.page_id
      WHERE v.property_id = $1 ORDER BY b.order_key COLLATE "C", v.page_id FOR UPDATE OF v`,
    [propertyId],
  )
  if (cells.length > MAX_CONVERT_CELLS) return fail('too_large')

  // ── 옵션 — 옛 이름(선택에서 바꿀 때)과 새 옵션(선택으로 바꿀 때) ──
  // 이 프로퍼티의 옵션은 타입을 바꿔도 지우지 않는다 — 선택으로 되돌리면 같은 이름이 같은 옵션(색 그대로)으로 돌아온다(정본 ③).
  const options = (await readOptionsOf(tx, [propertyId])).get(propertyId) ?? []
  const nameOf = new Map(options.map((o) => [o.id, o.name]))
  const idOfName = new Map(options.map((o) => [o.name.toLowerCase(), o.id]))
  const created: { id: string; name: string }[] = []
  const optionIdFor = (name: string): string => {
    const known = idOfName.get(name.toLowerCase())
    if (known !== undefined) return known
    const id = randomUUID()
    idOfName.set(name.toLowerCase(), id)
    created.push({ id, name })
    return id
  }

  let converted = 0
  let lost = 0
  /** `raw` 는 저장할 모양 — 되살린 칸은 옛 칸 그대로다. */
  const next: { pageId: string; value: CellValue; raw: unknown }[] = []
  const undoCells = undo === null ? null : await readUndoCells(tx, undo.id, propertyId)
  const optionIds = new Set(nameOf.keys())
  const restore = (pageId: string, before: unknown) => {
    const cell = restoreCell(to, before, optionIds)
    if (cell === null) return
    if (!isBlank(cell.value)) converted += 1
    next.push({ pageId, ...cell })
  }
  for (const cell of cells) {
    const old = undoCells?.get(cell.page_id)
    undoCells?.delete(cell.page_id)
    if (old?.untouched === true) {
      restore(cell.page_id, old.before)
      continue
    }
    const before = readCell(from, cell.value)
    const after = convertCell(before, to, { optionName: (id) => nameOf.get(id) ?? null, optionIdFor })
    if (after.lost) lost += 1
    else if (after.value !== null && !isBlank(before)) converted += 1
    if (after.value !== null) next.push({ pageId: cell.page_id, value: after.value, raw: after.value })
  }
  // 지금 칸이 없는 행 — 그때의 결과도 "칸 없음" 이면 옛 값을 되살린다(사람이 비운 칸은 빈 채로)
  for (const [pageId, old] of undoCells ?? []) {
    if (old.untouched) restore(pageId, old.before)
  }
  if (lost > 0 && input.confirmLoss !== true) return fail('lossy_conversion', { lost, ...(undo === null ? {} : { undo: true }) })

  // ── 되돌리기 정보 — 푼 것은 지우고, 아니면 고치기 **전에** 하나 쌓는다(UC-1) ──
  if (undo !== null) await tx.query(`DELETE FROM property_conversion WHERE id = $1`, [undo.id])
  else await saveConversion(tx, { dataSourceId, propertyId, from, to, lost, stale: top !== null && top.toType !== from, after: next.map((c) => ({ pageId: c.pageId, value: c.raw })) })

  // ── 쓰기 — 타입 먼저, 그다음 칸(CV1) ──
  await tx.query(
    `UPDATE property SET type = $3::property_type, config = $4::jsonb, updated_at = now() WHERE id = $1 AND data_source_id = $2`,
    [propertyId, dataSourceId, to, JSON.stringify(undo?.fromConfig ?? {})],
  )
  // ── 날짜 표시 형식(DF-1 · 04 F-04-12 "타입 전용 설정 무효화") — 날짜에서 나가면 모든 뷰의 형식을 비운다. 그 data source 의 뷰만 본다(PK) ──
  if (from === 'date') {
    await tx.query(
      `UPDATE view_property SET date_format = NULL, time_format = NULL
        WHERE view_id IN (SELECT id FROM view WHERE data_source_id = $2) AND property_id = $1
          AND (date_format IS NOT NULL OR time_format IS NOT NULL)`,
      [propertyId, dataSourceId],
    )
  }
  if (undo?.viewFormats != null) await restoreViewFormats(tx, propertyId, undo.viewFormats)
  // ── 상태의 그룹(정본 ⑧ · 10n-24) — 타입을 바꾼 **뒤에** 한다: 그룹은 status 에만 생기고(SG4) status 옵션은 그룹이 있어야 한다(SG3) ──
  const groupIds = new Map<StatusGroupKind, string>()
  if (to === 'status') {
    for (const kind of STATUS_GROUP_KINDS) {
      const id = randomUUID()
      groupIds.set(kind, id)
      await tx.query(`INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, $3::status_group_kind)`, [id, propertyId, kind])
    }
    // 있던 옵션은 모두 할 일에(03 F-03-05 *"전부 To-do 로"*) — 그룹은 바꾼 뒤 옵션 고치기로 옮긴다
    await tx.query(`UPDATE select_option SET group_id = $2 WHERE property_id = $1`, [propertyId, groupIds.get('todo')])
  } else if (from === 'status') {
    // 상태에서 나간다 — 옵션은 지우지 않고(③) 그룹만 비운 뒤 그룹 행을 지운다(옵션의 복합 FK 가 그룹을 가리킨다)
    await tx.query(`UPDATE select_option SET group_id = NULL WHERE property_id = $1`, [propertyId])
    await tx.query(`DELETE FROM status_group WHERE property_id = $1`, [propertyId])
  }
  if (created.length > 0) {
    const last = await tx.queryOne<{ last: string | null; n: string }>(
      `SELECT max(order_idx COLLATE "C") AS last, count(*) AS n FROM select_option WHERE property_id = $1`,
      [propertyId],
    )
    const keys = orderKeysBetween(last.last, null, created.length)
    for (const [i, option] of created.entries()) {
      await tx.query(
        `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx) VALUES ($1, $2, $3, $4::option_color, $6, $5)`,
        [option.id, propertyId, option.name, OPTION_COLORS[(Number(last.n) + i) % OPTION_COLORS.length], keys[i], groupIds.get('todo') ?? null],
      )
    }
  }
  if (to === 'status') {
    // 옵션이 하나도 없으면 새 상태 속성처럼 기본 셋(정본 ⑧ — `seedStatus` 와 같은 이름 · 색 · 그룹)
    const count = await tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM select_option WHERE property_id = $1`, [propertyId])
    if (Number(count.n) === 0) {
      const keys = orderKeysBetween(null, null, STATUS_DEFAULT_OPTIONS.length)
      for (const [i, option] of STATUS_DEFAULT_OPTIONS.entries()) {
        await tx.query(
          `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx) VALUES ($1, $2, $3, $4::option_color, $5, $6)`,
          [randomUUID(), propertyId, option.name, option.color, groupIds.get(option.group), keys[i]],
        )
      }
    }
    if (undo?.fromGroups != null) await restoreStatusGroups(tx, propertyId, undo.fromGroups, groupIds)
    // 기본 옵션은 첫 옵션(새 상태 속성 · 옵션 지우기 ④ 와 같은 규칙) — 새 행의 초깃값일 뿐 있던 행은 그대로다
    const first = await tx.queryMaybe<{ id: string }>(
      `SELECT o.id FROM select_option o JOIN status_group g ON g.id = o.group_id
        WHERE o.property_id = $1 ORDER BY g.kind, o.order_idx, o.id LIMIT 1`,
      [propertyId],
    )
    // 되돌릴 때는 옛 기본 옵션 — 그사이 지워졌으면 첫 옵션(옛 config 에 기본이 없었으면 없는 채로)
    const old = undo?.fromConfig.default_option_id
    const keep = undo !== null && (typeof old !== 'string' || optionIds.has(old))
    if (!keep) {
      await tx.query(`UPDATE property SET config = config || $2::jsonb WHERE id = $1`, [propertyId, JSON.stringify({ default_option_id: first?.id ?? null })])
    }
  }
  await tx.query(`DELETE FROM page_property_value WHERE property_id = $1`, [propertyId])
  if (next.length > 0) {
    const sidecars = next.map((c) => deriveSidecars(c.value))
    await tx.query(
      `INSERT INTO page_property_value (page_id, property_id, value, num_value, text_value, date_start, date_end, bool_value, filled_by, updated_at)
       SELECT t.page_id, $1, t.value, t.num, t.txt, t.ds, t.de, t.bool, 'user', now()
         FROM unnest($2::uuid[], $3::jsonb[], $4::numeric[], $5::text[], $6::timestamptz[], $7::timestamptz[], $8::boolean[])
           AS t(page_id, value, num, txt, ds, de, bool)`,
      [
        propertyId,
        next.map((c) => c.pageId),
        next.map((c) => JSON.stringify(c.raw)),
        sidecars.map((s) => s.num),
        sidecars.map((s) => s.text),
        sidecars.map((s) => s.dateStart),
        sidecars.map((s) => s.dateEnd),
        sidecars.map((s) => s.bool),
      ],
    )
  }

  // ── 필터 — 이 속성의 규칙은 지운다(값의 뜻이 바뀌었다 · 정본 ⑤) ──
  // 선택 ↔ 상태는 값이 같은 옵션 id 라 두 타입에 다 있는 연산자의 규칙은 남기고, 새 타입에 없는 것(그룹 단위)만 지운다(⑧).
  // 공유 층과 **모든 사람의 개인 층**에서 · 알림을 남긴다(RT-3 · `view-prune.ts`). 정렬은 남긴다(⑤ — 새 타입으로 정렬된다)
  const optionPair = (from === 'select' || from === 'status') && (to === 'select' || to === 'status')
  const kept = new Set(optionPair ? operatorsFor(to as 'select' | 'status') : [])
  const pruned = await pruneViewConditions(tx, ctx, {
    dataSourceId,
    propertyId,
    propertyName: property.name,
    reason: 'type_changed',
    drop: { leaf: (leaf) => leaf.property_id === propertyId && !kept.has(leaf.operator), sort: () => false },
  })
  const filtersRemoved = pruned.filters

  await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId))
  return { ok: true, value: { schema: await readSchema(tx, dataSourceId), converted, lost, filtersRemoved, undone: undo !== null } } as const
}
