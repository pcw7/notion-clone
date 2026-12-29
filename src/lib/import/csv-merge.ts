/**
 * 있는 데이터베이스에 CSV 의 행 더하기 — CV-2 (F-09-12 *"CSV 재임포트는 기존 행을 갱신하지 않고 행을 추가한다"*)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-2]
 *
 * 두 걸음이다 — `previewCsvMerge`(맞춰 보기 · 읽기 트랜잭션 · 아무것도 쓰지 않는다) · `mergeCsv`(한 트랜잭션 · 전부 아니면 전무). 둘 다 파일을
 * **처음부터 다시 판독**하고 권한 · 속성을 지금 것으로 본다(맞춰 보기의 결과를 믿지 않는다).
 *
 *   · 판독 · 상한은 CV-1(`readCsv`) · 값은 붙여넣기의 `readPastedText`(`csv-merge-match.ts`) · 행 쓰기는 CV-1 의 묶음(`insertRows`)
 *   · 새 속성(`addPropertyIn`) · 새 옵션(`addSelectOptionIn`)은 보통의 명령이 권한 · 잠금을 다시 본다
 *   · 행마다의 알림 · 자동화 · 웹훅은 내지 않는다(가져오기와 같다) · 활동 한 줄 · 다른 화면은 행 트리거의 `db_rows` 신호(트랜잭션에 한 번)
 */

import type { SessionContext } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { MAX_TITLE_LENGTH, titleFromPlainText } from '../block/page.ts'
import { toPlainText } from '../contracts/rich-text.ts'
import { peopleLookup } from '../database/cell-paste.ts'
import type { PasteLookup } from '../database/cell-paste-read.ts'
import { MAX_PASTE_NEW_OPTIONS, MAX_PASTE_ROWS } from '../database/limits.ts'
import { readOptionsOf } from '../database/options.ts'
import { addPropertyIn, MAX_PROPERTIES_PER_DATA_SOURCE, MAX_PROPERTY_DESCRIPTION_LENGTH, normalizePropertyName } from '../database/property.ts'
import { addSelectOptionIn } from '../database/property-options.ts'
import { isSchemaFailure, lockSchema, MAX_PROPERTY_NAME_LENGTH, type PropertyFailure } from '../database/property-schema.ts'
import { isEmptyValue, type CellValue, type MvpPropertyType } from '../database/property-types.ts'
import { defaultCells, isRowFailure, openDataSource } from '../database/row.ts'
import { fillUniqueIds } from '../database/unique-id.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { recordActivity } from '../notification/activity.ts'
import { cellValue, insertRows, MAX_CSV_CELLS, MAX_CSV_TEXT, readCsv, type BulkRow, type CsvFailure, type CsvRead } from './csv-database.ts'
import {
  blockedReason,
  checkChoices,
  matchColumns,
  measureCells,
  newOptionNames,
  readRows,
  sampleValues,
  type BlockedReason,
  type ColumnMatch,
  type MergeChoice,
  type MergeProperty,
  type Target,
} from './csv-merge-match.ts'
import { columnNames, detectColumnType, type CsvColumnType } from './csv-types.ts'

export type { BlockedReason, MergeChoice } from './csv-merge-match.ts'

export type MergeFailure =
  | CsvFailure
  | 'not_found'
  | 'forbidden'
  | 'locked'
  | 'too_large'
  | 'invalid_value'
  /** 맞춰 본 뒤 속성이 지워졌거나 유형이 바뀌었다 — 아무것도 넣지 않았다. */
  | 'schema_changed'
  | 'too_many_properties'

export type MergeRefusal = { readonly ok: false; readonly reason: MergeFailure; readonly limit?: number }

export type MergeColumn = {
  readonly name: string
  readonly samples: readonly string[]
  readonly choice: MergeChoice
  /** 이름이 같은 속성이 짝이 될 수 없어 건너뛰기로 선 까닭. */
  readonly blocked: BlockedReason | null
  /** 지금 짝으로 넣으면 읽지 못해 비우는 값의 수. */
  readonly unreadable: number
  /** 새 속성으로 만들면 될 유형. */
  readonly newType: CsvColumnType
}

export type MergePreview = {
  readonly ok: true
  readonly rows: number
  readonly columns: readonly MergeColumn[]
  readonly properties: readonly { readonly id: string; readonly name: string; readonly type: string; readonly blocked: BlockedReason | null }[]
  readonly canAddProperty: boolean
  /** 지금 짝으로 넣을 칸의 수와 상한 — 넘으면 넣기가 거부된다. */
  readonly cells: number
  readonly maxCells: number
}

export type MergeResult =
  | {
      readonly ok: true
      readonly added: number
      readonly unreadable: number
      /** 열마다 읽지 못한 수(있는 열만). */
      readonly unreadableColumns: readonly { readonly name: string; readonly count: number }[]
      readonly newProperties: number
      readonly newOptions: number
      /** 되돌리기의 재료(CB-1 ⑥ — 그 뒤에 아무도 고치지 않은 행만 버린다). 한 번에 되돌릴 수 있는 수를 넘으면 null. */
      readonly created: readonly { readonly rowId: string; readonly version: string; readonly lastEditedAt: string }[] | null
    }
  | MergeRefusal

export type MergeFile = { readonly name: string; readonly bytes: Uint8Array }

const refuse = (reason: MergeFailure, limit?: number): MergeRefusal => ({ ok: false, reason, ...(limit === undefined ? {} : { limit }) })

const fromRowFailure = (reason: string): MergeRefusal => refuse(reason === 'not_found' ? 'not_found' : reason === 'locked' ? 'locked' : 'forbidden')

type Csv = Extract<CsvRead, { ok: true }>

/** 크기 상한 → 판독. 가져오기 라우트의 것과 같다. */
async function readFile(tx: Tx, ctx: SessionContext, file: MergeFile): Promise<Csv | MergeRefusal> {
  const limit = await entitlement(ctx.workspaceId, 'import.max_bytes', tx)
  if (limit !== null && file.bytes.byteLength > limit) return refuse('too_large', limit)
  const csv = readCsv(file.name, file.bytes)
  return csv.ok ? csv : refuse(csv.reason, csv.limit)
}

/** 행을 만들 수 있는 사람인가 — 붙여넣기로 새 행을 만드는 것과 같은 검사(보기 + 만들기 · 데이터베이스 잠금은 행을 막지 않는다). */
async function openForRows(tx: Tx, ctx: SessionContext, dataSourceId: string) {
  const seen = await openDataSource(tx, ctx, dataSourceId, 'view')
  if (isRowFailure(seen)) return fromRowFailure((seen as { reason: string }).reason)
  const gate = await openDataSource(tx, ctx, dataSourceId, 'create_child')
  return isRowFailure(gate) ? fromRowFailure((gate as { reason: string }).reason) : gate
}

/** 속성 · 옵션을 만들 수 있나(구조 권한 · 잠금) — 잠그지 않고 판정만. */
const mayChangeSchema = async (tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<boolean> =>
  !isSchemaFailure(await lockSchema(tx, ctx, dataSourceId, undefined, false))

const readProperties = (tx: Tx, dataSourceId: string): Promise<MergeProperty[]> =>
  tx.query<MergeProperty>(
    `SELECT id, name, type::text AS type, writable::text AS writable FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL ORDER BY order_idx`,
    [dataSourceId],
  )

type Mapped = {
  readonly names: readonly { readonly name: string; readonly full: string | null }[]
  readonly matches: readonly ColumnMatch[]
  readonly properties: readonly MergeProperty[]
  /** 있는 속성으로 가는 열. */
  readonly targets: readonly Target[]
}

/** 열의 이름 · 짝(고른 것이 없으면 처음 값)을 지금의 속성에 댄다. */
function mapColumns(csv: Csv, properties: readonly MergeProperty[], choices: readonly MergeChoice[] | null, canAdd: boolean): Mapped | MergeRefusal {
  const names = columnNames(csv.header, csv.width, MAX_PROPERTY_NAME_LENGTH)
  let matches: ColumnMatch[]
  if (choices === null) {
    matches = matchColumns(names.map((n) => n.name), properties, canAdd)
  } else {
    const problem = checkChoices(choices, properties, csv.width, canAdd)
    if (problem !== null) return refuse(problem)
    matches = choices.map((choice) => ({ choice, blocked: null }))
  }
  const targets = matches.flatMap(({ choice }, column): Target[] =>
    choice.kind === 'property' ? [{ column, propertyId: choice.propertyId, type: choice.type as MvpPropertyType }] : [],
  )
  return { names, matches, properties, targets }
}

const columnKinds = (matches: readonly ColumnMatch[]): ('title' | 'value' | null)[] =>
  matches.map(({ choice }) => (choice.kind === 'skip' ? null : choice.kind === 'property' && choice.type === 'title' ? 'title' : 'value'))

/** 옵션 이름 → id · 사람 이름 → id. */
async function lookups(tx: Tx, ctx: SessionContext, targets: readonly Target[]) {
  const options = await readOptionsOf(tx, targets.filter((t) => t.type === 'select' || t.type === 'status' || t.type === 'multi_select').map((t) => t.propertyId))
  const byName = new Map(targets.map((t) => [t.propertyId, new Map((options.get(t.propertyId) ?? []).map((o) => [o.name.toLowerCase(), o.id]))]))
  const personId = targets.some((t) => t.type === 'people') ? await peopleLookup(tx, ctx) : () => null
  const optionId = (propertyId: string, name: string) => byName.get(propertyId)?.get(name.toLowerCase()) ?? null
  const of = (propertyId: string): PasteLookup => ({ optionId: (name) => optionId(propertyId, name), personId })
  const add = (propertyId: string, name: string, id: string) => byName.get(propertyId)?.set(name.toLowerCase(), id)
  return { of, add, optionId }
}

const acceptsOption = (name: string): boolean => normalizePropertyName(name) !== null

export async function previewCsvMerge(
  ctx: SessionContext,
  dataSourceId: string,
  file: MergeFile,
  choices: readonly MergeChoice[] | null,
  timeZone?: string,
): Promise<MergePreview | MergeRefusal> {
  if (!isUuid(dataSourceId)) return refuse('not_found')
  return withReadTransaction(async (tx): Promise<MergePreview | MergeRefusal> => {
    const gate = await openForRows(tx, ctx, dataSourceId)
    if ('ok' in gate) return gate
    const csv = await readFile(tx, ctx, file)
    if ('reason' in csv) return csv
    const canAdd = await mayChangeSchema(tx, ctx, dataSourceId)
    const mapped = mapColumns(csv, await readProperties(tx, dataSourceId), choices, canAdd)
    if ('ok' in mapped) return mapped

    // 새 옵션은 만들지 않고 만든 셈 치고 센다 — 넣기와 같은 규칙(`newOptionNames`)
    const known = await lookups(tx, ctx, mapped.targets)
    for (const [i, option] of newOptionNames(csv.rows, mapped.targets, known.optionId, acceptsOption, canAdd, MAX_PASTE_NEW_OPTIONS).entries()) {
      known.add(option.propertyId, option.name, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    }
    const { unreadable } = readRows(csv.rows, mapped.targets, known.of, timeZone)

    return {
      ok: true,
      rows: csv.rows.length,
      columns: mapped.names.map(({ name }, column) => ({
        name,
        samples: sampleValues(csv.rows, column),
        choice: mapped.matches[column]!.choice,
        blocked: mapped.matches[column]!.blocked,
        unreadable: unreadable.get(column) ?? 0,
        newType: detectColumnType(csv.rows.map((r) => r[column] ?? '')),
      })),
      properties: mapped.properties.map((p) => ({ id: p.id, name: p.name, type: p.type, blocked: blockedReason(p) })),
      canAddProperty: canAdd,
      cells: measureCells(csv.rows, columnKinds(mapped.matches), MAX_CSV_TEXT).cells,
      maxCells: MAX_CSV_CELLS,
    }
  })
}

const schemaRefusal = (reason: PropertyFailure): MergeRefusal =>
  reason === 'too_many_properties'
    ? refuse('too_many_properties', MAX_PROPERTIES_PER_DATA_SOURCE)
    : refuse(reason === 'not_found' || reason === 'forbidden' || reason === 'locked' ? reason : 'invalid_value')

/** 겹치지 않는 속성 이름 — `이름 (2)`. */
function freeName(wanted: string, used: Set<string>): string {
  let name = wanted
  for (let n = 2; used.has(name); n += 1) {
    const suffix = ` (${n})`
    name = `${wanted.slice(0, MAX_PROPERTY_NAME_LENGTH - suffix.length).trim()}${suffix}`
  }
  used.add(name)
  return name
}

/** 활동이 설 곳 — 본문 안의 데이터베이스이고 그 페이지와 볼 수 있는 사람이 같으면(같은 권한 범위) 그 페이지, 아니면 데이터베이스 자신. */
async function activityPage(tx: Tx, databaseId: string): Promise<string> {
  const host = await tx.queryMaybe<{ id: string }>(
    `SELECT p.id FROM block d JOIN block p ON p.id = d.parent_id
      WHERE d.id = $1 AND d.parent_type = 'block' AND p.type = 'page' AND p.perm_scope_id = d.perm_scope_id`,
    [databaseId],
  )
  return host?.id ?? databaseId
}

export async function mergeCsv(
  ctx: SessionContext,
  dataSourceId: string,
  file: MergeFile,
  choices: readonly MergeChoice[],
  /** 오프셋 없는 시각이 속하는 시간대 — 가져오는 사람의 것(DE-2). */
  timeZone?: string,
): Promise<MergeResult> {
  if (!isUuid(dataSourceId)) return refuse('not_found')
  return withCommandTransaction<MergeResult>(async (tx) => {
    const first = await openForRows(tx, ctx, dataSourceId)
    if ('ok' in first) return first
    const csv = await readFile(tx, ctx, file)
    if ('reason' in csv) return csv

    // 잠근 **뒤에** 속성을 읽는다 — 속성 지우기 · 유형 바꾸기(`lockSchema` 의 `FOR UPDATE`)와 행 만들기(형제 순서 키 · 고유 ID)가 이 줄에서 선다.
    // 속성 · 옵션을 만들 수 있으면 처음부터 `FOR UPDATE`(나중에 올려 잡지 않는다)
    const canAdd = await mayChangeSchema(tx, ctx, dataSourceId)
    if (canAdd) {
      const locked = await lockSchema(tx, ctx, dataSourceId)
      if (isSchemaFailure(locked)) return schemaRefusal((locked as { reason: PropertyFailure }).reason)
    } else {
      await tx.query(`SELECT 1 FROM data_source WHERE id = $1 FOR NO KEY UPDATE`, [dataSourceId])
    }
    const gate = await openForRows(tx, ctx, dataSourceId)
    if ('ok' in gate) return gate
    const properties = await readProperties(tx, dataSourceId)
    const mapped = mapColumns(csv, properties, choices, canAdd)
    if ('ok' in mapped) return mapped

    const measured = measureCells(csv.rows, columnKinds(mapped.matches), MAX_CSV_TEXT)
    if (measured.tooLong !== null) return refuse('value_too_long', measured.tooLong)
    if (measured.cells > MAX_CSV_CELLS) return refuse('too_many_cells', MAX_CSV_CELLS)
    if (csv.rows.length === 0) return refuse('invalid_value')

    // 새 속성 — CV-1 의 유형 알아보기(모든 값이 맞을 때만 그 유형이라 읽지 못할 값이 없다)
    const used = new Set(properties.map((p) => p.name))
    const fresh: { column: number; propertyId: string; type: CsvColumnType }[] = []
    for (const [column, { choice }] of mapped.matches.entries()) {
      if (choice.kind !== 'new') continue
      const { name: wanted, full } = mapped.names[column]!
      const name = freeName(wanted, used)
      const type = detectColumnType(csv.rows.map((r) => r[column] ?? ''))
      const added = await addPropertyIn(tx, ctx, dataSourceId, {
        name,
        type,
        ...(full === null ? {} : { description: full.slice(0, MAX_PROPERTY_DESCRIPTION_LENGTH) }),
      })
      if (!added.ok) return schemaRefusal(added.reason)
      fresh.push({ column, propertyId: added.value.properties.find((p) => p.name === name)!.id, type })
    }

    const known = await lookups(tx, ctx, mapped.targets)
    let newOptions = 0
    for (const option of newOptionNames(csv.rows, mapped.targets, known.optionId, acceptsOption, canAdd, MAX_PASTE_NEW_OPTIONS)) {
      const added = await addSelectOptionIn(tx, ctx, dataSourceId, option.propertyId, { name: option.name })
      if (!added.ok) return schemaRefusal(added.reason)
      known.add(option.propertyId, option.name, added.value.option.id)
      if (added.value.created) newOptions += 1
    }

    const read = readRows(csv.rows, mapped.targets, known.of, timeZone)
    const titleTarget = mapped.targets.find((t) => t.type === ('title' as MvpPropertyType))
    const rows = csv.rows.map((line, i): BulkRow => {
      const cells = read.cells[i]!
      for (const added of fresh) {
        const value = cellValue(added.type, line[added.column] ?? '', timeZone)
        if (value !== null) cells.push({ propertyId: added.propertyId, value })
      }
      const titled = titleTarget === undefined ? undefined : cells.find((c) => c.propertyId === titleTarget.propertyId)?.value
      // 상태의 기본 옵션은 `새로 만들기` 처럼 준다 — 파일이 값을 주지 않은 칸에만
      const defaults = defaultCells(gate, cells) as { propertyId: string; value: CellValue }[]
      return {
        title: titled?.type === 'title' ? titleFromPlainText(toPlainText(titled.title).slice(0, MAX_TITLE_LENGTH)) : [],
        cells: [...cells, ...defaults.filter((c) => !isEmptyValue(c.value))],
      }
    })

    // 맨 뒤에, 파일의 차례대로
    const last = await tx.queryMaybe<{ order_key: string }>(`SELECT order_key FROM block WHERE parent_id = $1 ORDER BY order_key DESC LIMIT 1`, [dataSourceId])
    const ids = await insertRows(tx, ctx, rows, { databaseId: gate.containerId, dataSourceId, after: last?.order_key ?? null })
    // 고유 ID — 번호 없는 행은 방금 넣은 것뿐이다(행 만들기는 위의 잠금에서 기다린다). 만든 시각이 같아 순서 키 = 파일의 차례로 받는다
    if (properties.some((p) => p.type === 'unique_id')) await fillUniqueIds(tx, dataSourceId)
    await recordActivity(tx, ctx, { pageId: await activityPage(tx, gate.containerId), type: 'property.updated', payload: { csvRows: String(ids.length) } })

    const marks =
      ids.length > MAX_PASTE_ROWS
        ? null
        : await tx.query<{ id: string; version: string; last_edited_at: Date }>(`SELECT id, version, last_edited_at FROM block WHERE id = ANY($1::uuid[])`, [ids])
    return {
      ok: true,
      added: ids.length,
      unreadable: [...read.unreadable.values()].reduce((sum, n) => sum + n, 0),
      unreadableColumns: [...read.unreadable].sort(([a], [b]) => a - b).map(([column, count]) => ({ name: mapped.names[column]!.name, count })),
      newProperties: fresh.length,
      newOptions,
      created: marks?.map((m) => ({ rowId: m.id, version: m.version, lastEditedAt: m.last_edited_at.toISOString() })) ?? null,
    }
  })
}
