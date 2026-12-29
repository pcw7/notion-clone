/**
 * CSV · TSV 하나 → 데이터베이스 하나 — CV-1 (F-09-12)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-1] · 09-api-integrations.md F-09-12 *"CSV — 1 파일 = 1 데이터베이스. 행 = 페이지, 열 = 프로퍼티"*
 *
 * 두 걸음이다 — `planCsv`(순수 · 읽고 거부를 가린다 — 아무것도 쓰기 전) · `writeCsvDatabase`(주어진 트랜잭션 안에서 만든다).
 *
 *   · 첫 줄은 머리 · 첫 열이 제목 속성 · 나머지 열은 알아본 유형(`csv-types.ts`)의 속성
 *   · 데이터베이스 · 속성은 보통의 명령(`createDatabaseIn` · `createInlineDatabaseIn` · `insertPropertyIn`) — 권한 · 깊이 규칙이 그대로다
 *   · **행은 묶음으로 넣는다**(블록 · page · 칸 · 검색 색인의 제목 — 묶음마다 문장 하나). 행마다의 활동 · 자동화 · 웹훅은 내지 않는다(복제와
 *     같다 — 방금 만든 데이터베이스에는 걸린 것이 없다). 캐시 · 검색의 속성 값 · 변경 기록은 트리거의 몫이다
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import { MAX_TITLE_LENGTH, titleFromPlainText } from '../block/page.ts'
import { MAX_CELL_TEXT, splitText, textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { createDatabaseIn, createInlineDatabaseIn } from '../database/database.ts'
import { MAX_PROPERTY_DESCRIPTION_LENGTH, newPropertyId } from '../database/property.ts'
import { MAX_PROPERTY_NAME_LENGTH } from '../database/property-schema.ts'
import { deriveSidecars, type CellValue } from '../database/property-types.ts'
import type { Tx } from '../db/tx.ts'
import { indexPageTitles } from '../search/index-page.ts'
import { delimiterOf, parseCsv } from './csv-parse.ts'
import { columnNames, csvCheckbox, csvDate, csvNumber, detectColumnType, type CsvColumnType } from './csv-types.ts'
import { decodeText } from './text-decode.ts'

/**
 * 행 · 칸의 상한은 **트랜잭션 10초 안쪽**에서 정했다([보강 CV-1] ⑥) — 열린 쓰기 트랜잭션이 있는 동안 실시간 갱신의 기준점(xid 지평 ·
 * `change-log.ts`)이 그 트랜잭션에 묶여 **모든 사람의 화면이 멈춘다**(Postgres 전체에 걸린다). 시간은 행 수와 칸 수에 비례한다. 둘 다 한 번의
 * 요청(파일 여럿)의 합이고, 칸은 값이 든 칸과 모든 제목 칸이다.
 */
export const MAX_CSV_ROWS = 10_000
export const MAX_CSV_CELLS = 30_000
export const MAX_CSV_COLUMNS = 200
/** 글 칸 하나의 상한(`MAX_CELL_TEXT` — 칸 편집과 같다). */
export const MAX_CSV_TEXT = MAX_CELL_TEXT
/** 한 문장에 담는 행 수. */
const ROW_BATCH = 200

export type CsvFailure =
  | 'invalid_encoding'
  /** 따옴표가 닫히지 않았다. */
  | 'invalid_csv'
  | 'too_many_rows'
  | 'too_many_columns'
  | 'too_many_cells'
  /** 칸 하나가 담을 수 있는 길이를 넘는다(제목 2,000자 · 글 20만 자) — 잘라 넣지 않는다. */
  | 'value_too_long'

export type CsvColumn = { readonly name: string; readonly full: string | null; readonly type: CsvColumnType | 'title' }
export type CsvPlan = {
  readonly columns: readonly CsvColumn[]
  /** 머리를 뺀 줄 — 칸 수는 열보다 적을 수 있다. */
  readonly rows: readonly (readonly string[])[]
  /** 비지 않은 칸의 수. */
  readonly cells: number
  /** 오프셋 없는 시각이 속하는 시간대 — 가져온 사람의 것(DE-2 · 주지 않으면 UTC). */
  readonly zone?: string
}

export type CsvPlanResult = { readonly ok: true; readonly plan: CsvPlan } | { readonly ok: false; readonly reason: CsvFailure; readonly limit?: number }

const fail = (reason: CsvFailure, limit?: number): CsvPlanResult => ({ ok: false, reason, ...(limit === undefined ? {} : { limit }) })

const titleText = (raw: string): string => raw.replace(/\s+/g, ' ').trim()

/** 파일 → 머리 줄 · 데이터 줄 · 열 수 — 판독 · 파서 · 행 · 열의 상한. 새 데이터베이스(`planCsv`)와 합치기(`csv-merge.ts` · CV-2)가 함께 쓴다. */
export type CsvRead =
  | { readonly ok: true; readonly header: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly width: number }
  | { readonly ok: false; readonly reason: CsvFailure; readonly limit?: number }

export function readCsv(fileName: string, bytes: Uint8Array): CsvRead {
  const text = decodeText(bytes)
  // 데이터베이스가 NUL 을 담지 못한다 — 값은 바꿔 넣지 않고 거부한다
  if (text === null || text.includes('\u0000')) return { ok: false, reason: 'invalid_encoding' }
  const records = parseCsv(text, delimiterOf(fileName))
  if (records === null) return { ok: false, reason: 'invalid_csv' }
  const rows = records.slice(1)
  if (rows.length > MAX_CSV_ROWS) return { ok: false, reason: 'too_many_rows', limit: MAX_CSV_ROWS }
  const width = records.reduce((max, r) => Math.max(max, r.length), 0)
  if (width > MAX_CSV_COLUMNS) return { ok: false, reason: 'too_many_columns', limit: MAX_CSV_COLUMNS }
  return { ok: true, header: records[0] ?? [], rows, width }
}

export function planCsv(fileName: string, bytes: Uint8Array, zone?: string): CsvPlanResult {
  const read = readCsv(fileName, bytes)
  if (!read.ok) return read
  const { header, rows, width } = read

  let cells = 0
  for (const row of rows) {
    for (let i = 0; i < row.length; i += 1) {
      const value = row[i]!
      // 제목 칸은 비어도 센다 — 행 하나를 만드는 값이 칸 하나만큼 든다
      if (i > 0 && value.trim() === '') continue
      cells += 1
      if (i === 0 ? titleText(value).length > MAX_TITLE_LENGTH : value.length > MAX_CSV_TEXT) {
        return fail('value_too_long', i === 0 ? MAX_TITLE_LENGTH : MAX_CSV_TEXT)
      }
    }
  }
  if (cells > MAX_CSV_CELLS) return fail('too_many_cells', MAX_CSV_CELLS)

  const columns = columnNames(header, width, MAX_PROPERTY_NAME_LENGTH).map(
    (column, i): CsvColumn => ({ ...column, type: i === 0 ? 'title' : detectColumnType(rows.map((r) => r[i] ?? '')) }),
  )
  return { ok: true, plan: { columns, rows, cells, ...(zone === undefined ? {} : { zone }) } }
}

/** 칸 하나의 값 — 비면 칸이 없다(체크 안 함도 칸을 두지 않는다 — 빈 값이 곧 false). */
export function cellValue(type: CsvColumn['type'], raw: string, zone?: string): CellValue | null {
  const text = raw.trim()
  if (text === '') return null
  switch (type) {
    case 'title':
      return { type: 'title', title: titleFromPlainText(raw) }
    case 'rich_text':
      return { type: 'rich_text', rich_text: splitText(raw).map((part) => textRun(part)) }
    case 'number':
      return { type: 'number', number: csvNumber(text)! }
    case 'checkbox':
      return csvCheckbox(text) === true ? { type: 'checkbox', checkbox: true } : null
    case 'date':
      return { type: 'date', date: csvDate(text, zone)! }
    case 'url':
      return { type: 'url', url: text }
    case 'email':
      return { type: 'email', email: text }
  }
}

export type CsvDatabaseResult =
  | { readonly ok: true; readonly id: string; readonly name: string }
  | { readonly ok: false; readonly reason: 'not_found' | 'too_deep' }

/**
 * 계획대로 데이터베이스를 만든다 — `parentPageId` 가 있으면 그 페이지 밑의 풀페이지 데이터베이스, 없으면 내 개인 최상위(다른 가져오기와 같은 자리).
 * 주어진 트랜잭션 안에서 돈다 — 거부 · 오류면 부르는 쪽이 전부를 되돌린다. `ids` 는 데이터베이스와 행(계획의 차례)의 id 를 밖에서 정할 때만
 * 준다(ZIP 가져오기 ZC-1 — 본문의 링크와 행 본문이 id 를 먼저 알아야 한다).
 */
export async function writeCsvDatabase(
  tx: Tx,
  ctx: SessionContext,
  plan: CsvPlan,
  name: string,
  parentPageId: string | null,
  ids: { readonly database?: string; readonly rows?: readonly string[] } = {},
): Promise<CsvDatabaseResult> {
  const given = ids.database === undefined ? {} : { id: ids.database }
  const created =
    parentPageId === null
      ? await createDatabaseIn(tx, ctx, { name, privateTop: true, ...given })
      : await createInlineDatabaseIn(tx, ctx, { name, parentPageId, inline: false, ...given })
  if (!created.ok) return { ok: false, reason: created.reason === 'too_deep' ? 'too_deep' : 'not_found' }
  const { id: databaseId, dataSourceId } = created.value

  const propertyIds = await insertColumns(tx, plan.columns, { dataSourceId, viewId: created.value.defaultViewId })
  const rows = plan.rows.map((row, r): BulkRow => {
    const title = cellValue('title', row[0] ?? '')
    const id = ids.rows?.[r]
    return {
      ...(id === undefined ? {} : { id }),
      title: title?.type === 'title' ? title.title : [],
      cells: plan.columns.flatMap((column, c) => {
        const value = cellValue(column.type, row[c] ?? '', plan.zone)
        return value === null ? [] : [{ propertyId: propertyIds[c]!, value }]
      }),
    }
  })
  await insertRows(tx, ctx, rows, { databaseId, dataSourceId, after: null })
  return { ok: true, id: databaseId, name: created.value.name }
}

const description = (column: CsvColumn): string | null => column.full?.slice(0, MAX_PROPERTY_DESCRIPTION_LENGTH) ?? null

/**
 * 첫 열은 이미 선 제목 속성의 이름이 되고 나머지는 속성 · 표 뷰의 열로 한 문장씩 넣는다 — `insertPropertyIn` 을 열마다 부르면 뷰를 찾는 질의가
 * 열마다 돈다(개발 DB 에서 열 하나에 약 13ms). 이름의 겹침 · 상한은 `planCsv` 가 이미 지켰다(방금 만든 표라 다른 속성이 없다).
 */
async function insertColumns(
  tx: Tx,
  columns: readonly CsvColumn[],
  target: { readonly dataSourceId: string; readonly viewId: string },
): Promise<string[]> {
  const title = await tx.queryOne<{ id: string; order_idx: string }>(
    `SELECT id, order_idx FROM property WHERE data_source_id = $1 AND type = 'title'`,
    [target.dataSourceId],
  )
  const [first, ...rest] = columns
  if (first !== undefined) {
    await tx.query(`UPDATE property SET name = $2, description = $3, updated_at = now() WHERE id = $1`, [title.id, first.name, description(first)])
  }
  const orders = orderKeysBetween(title.order_idx, null, rest.length)
  const added = rest.map((column, i) => ({
    id: newPropertyId(),
    name: column.name,
    description: description(column),
    type: column.type,
    order_idx: orders[i]!,
  }))
  if (added.length > 0) {
    await tx.query(
      `INSERT INTO property (id, data_source_id, name, description, type, config, order_idx, created_at, updated_at)
       SELECT x.id, $2, x.name, x.description, x.type::property_type, '{}'::jsonb, x.order_idx, now(), now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, description text, type text, order_idx text)`,
      [JSON.stringify(added), target.dataSourceId],
    )
    await tx.query(
      `INSERT INTO view_property (view_id, property_id, visible, order_idx)
       SELECT $2, x.id, true, x.order_idx FROM jsonb_to_recordset($1::jsonb) AS x(id text, order_idx text)`,
      [JSON.stringify(added), target.viewId],
    )
  }
  return [title.id, ...added.map((p) => p.id)]
}

/** 묶음으로 넣을 행 하나 — `title` 은 블록의 제목, `cells` 는 값이 든 칸(제목 속성의 칸도 여기 넣는다). */
export type BulkRow = {
  /** 행(페이지)의 id 를 밖에서 정한다 — 생략하면 새로 짓는다. */
  readonly id?: string
  readonly title: readonly RichTextRun[]
  readonly cells: readonly { readonly propertyId: string; readonly value: CellValue }[]
}

/**
 * 행을 묶음으로 넣는다(블록 · page · 검색 색인의 제목 · 칸) — 새 데이터베이스(CV-1)와 합치기(CV-2)가 함께 쓴다. `after` 는 지금 마지막 형제의 순서 키
 * (없으면 빈 표) — 행은 그 뒤에 주어진 차례대로 선다. 권한 · 값의 검사와 형제 줄 세우기(data source 잠금)는 부르는 쪽의 몫이다. 만든 행의 id 를 준다.
 */
export async function insertRows(
  tx: Tx,
  ctx: SessionContext,
  rows: readonly BulkRow[],
  target: { readonly databaseId: string; readonly dataSourceId: string; readonly after: string | null },
): Promise<string[]> {
  if (rows.length === 0) return []
  const container = await tx.queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(
    `SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`,
    [target.databaseId],
  )
  const path = [...container.ancestor_path, target.databaseId]
  const orderKeys = orderKeysBetween(target.after, null, rows.length)
  const ids: string[] = []

  for (let from = 0; from < rows.length; from += ROW_BATCH) {
    const batch = rows.slice(from, from + ROW_BATCH).map((row, i) => {
      return { id: row.id ?? randomUUID(), order_key: orderKeys[from + i]!, title: row.title, cells: row.cells }
    })
    ids.push(...batch.map((r) => r.id))
    await tx.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_by, created_at, last_edited_by, last_edited_at)
       SELECT x.id, $2, 'page', 'data_source', $3, x.order_key, $4, $5, jsonb_build_object('title', x.title), '{}'::jsonb, $6, now(), $6, now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, order_key text, title jsonb)`,
      [JSON.stringify(batch.map(({ id, order_key, title }) => ({ id, order_key, title }))), ctx.workspaceId, target.dataSourceId, path, container.perm_scope_id, ctx.userId],
    )
    await tx.query(
      `INSERT INTO page (id, data_source_id, is_template) SELECT x.id, $2, false FROM jsonb_to_recordset($1::jsonb) AS x(id uuid)`,
      [JSON.stringify(batch.map(({ id }) => ({ id }))), target.dataSourceId],
    )
    await indexPageTitles(tx, batch.map((r) => ({ id: r.id, title: toPlainText(r.title) })))

    const cells = batch.flatMap((r) =>
      r.cells.map(({ propertyId, value }) => {
        const side = deriveSidecars(value)
        return {
          page_id: r.id,
          property_id: propertyId,
          value,
          num_value: side.num,
          text_value: side.text,
          date_start: side.dateStart,
          date_end: side.dateEnd,
          bool_value: side.bool,
        }
      }),
    )
    await tx.query(
      `INSERT INTO page_property_value (page_id, property_id, value, num_value, text_value, date_start, date_end, bool_value, filled_by, updated_at)
       SELECT x.page_id, x.property_id, x.value, x.num_value, x.text_value, x.date_start, x.date_end, x.bool_value, 'user', now()
         FROM jsonb_to_recordset($1::jsonb) AS x(page_id uuid, property_id text, value jsonb, num_value numeric, text_value text,
                                                 date_start timestamptz, date_end timestamptz, bool_value boolean)`,
      [JSON.stringify(cells)],
    )
  }
  return ids
}
