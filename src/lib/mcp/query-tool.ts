/**
 * MCP 서버의 데이터 소스 질의 도구 — `query-data-source` (MC-3 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3]
 *
 * **새 질의기를 만들지 않는다** — 두 길 모두 앱이 쓰는 것을 그대로 부른다:
 *   · `data_source_id` → 공개 API 의 질의(`POST /v1/data_sources/{id}/query`)와 **같은 번역기**(`translateFilter` · `translateSorts`)와 같은 행 읽기
 *     (`queryRows` — 권한 술어가 필터보다 먼저 · 볼 수 없는 행은 소리 없이 빠진다) · 같은 커서 인코딩(`encodeQueryCursor`)
 *   · `view_id`        → 그 뷰가 **이 사람에게** 보이는 행(`readViewRows` — 개인 필터 · 정렬 · 수동 순서 · 하위 항목 규칙이 화면 · 뷰 CSV 와 같다).
 *                        폼 · 차트 · 대시보드는 내보내기처럼 거부한다. 커서는 마지막 행의 id(keyset)이다
 *
 * 출력은 Markdown 표다. 칸의 글자는 `fetch` 와 같은 `propertyText`(공개 API 의 속성 객체 → 사람이 읽는 값 — 사람 이름 · relation 의 id · 수식 · rollup 까지
 * 한 길)이다. 칸 안의 `|` · 줄바꿈은 표가 깨지지 않게 이스케이프한다. 행마다 id 를 싣는다(`fetch` 로 이어 읽게).
 * 도구의 오류는 `isError` 결과 — 모델이 읽고 고칠 수 있게 영어 문장 · 있는 속성 이름을 붙인다. 볼 수 없는 것은 없는 것과 같은 글이다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { apiLinks } from '../api/pages.ts'
import { openDatabaseIn, openSourceIn } from '../api/data-sources.ts'
import { readApiOptions, readApiProperties, readApiRowPages } from '../api/page-object.ts'
import { findProperty, type ApiProperty } from '../api/property-values.ts'
import { decodeQueryCursor, encodeQueryCursor, queryFingerprint, translateFilter, translateSorts } from '../api/query-dsl.ts'
import { parseApiId } from '../api/v1-protocol.ts'
import { MAX_QUERY_PAGINATION } from '../database/limits.ts'
import { queryRows } from '../database/query.ts'
import { getView } from '../database/view-read.ts'
import { withReadTransaction } from '../db/tx.ts'
import { exportPolicyAllows } from '../export/download.ts'
import { isExportableViewType, viewCsvColumns } from '../export/view-csv-columns.ts'
import { readViewRowsPage } from '../export/view-rows.ts'
import type { McpCallStatus } from './call-log.ts'
import { POLICY_TEXT, propertyText, type ToolOutcome } from './tools.ts'

export const QUERY_DEFAULT_LIMIT = 25
export const QUERY_MAX_LIMIT = 100
/** 열을 고르지 않았을 때 보여 주는 열의 수(제목 포함). */
export const QUERY_DEFAULT_COLUMNS = 6
const MAX_PROPERTIES = 50

const SOURCE_NOT_FOUND = "Data source not found or you don't have access. Use fetch on a database id to see its data sources."
const VIEW_NOT_FOUND = "View not found or you don't have access. Use fetch on a database id to see its views."

/** 도구 정의 — `server.ts` 가 읽기 둘 다음에 끼운다(결정적인 순서). */
export const MCP_QUERY_TOOLS = [
  {
    name: 'query-data-source',
    title: 'Query a database',
    description:
      'List the rows of a database as a Markdown table. Pass exactly one of data_source_id (use filter and sorts in the Notion API format) or view_id (the rows that view shows you, with its own filter and sort). Only rows the token owner can see are returned. Choose columns with properties (default: the title and the first columns). Each row shows its id; use fetch with that id to read a row. If more rows remain, pass the returned cursor with the same arguments.',
    inputSchema: {
      type: 'object',
      properties: {
        data_source_id: { type: 'string', description: 'A data source UUID (see fetch on a database). Not together with view_id.' },
        view_id: { type: 'string', description: 'A view UUID (see fetch on a database). Not together with data_source_id, filter or sorts.' },
        filter: { type: 'object', description: 'A Notion API filter object, e.g. {"property":"Status","status":{"equals":"Done"}}. Only with data_source_id.' },
        sorts: {
          type: 'array',
          description: 'A Notion API sorts array, e.g. [{"property":"Due","direction":"ascending"}]. Only with data_source_id.',
          items: { type: 'object' },
        },
        properties: {
          type: 'array',
          description: `Names of the properties to show as columns (up to ${MAX_PROPERTIES}). The title is always shown.`,
          items: { type: 'string' },
        },
        limit: { type: 'integer', description: `Maximum rows to return (1-${QUERY_MAX_LIMIT}, default ${QUERY_DEFAULT_LIMIT}).`, minimum: 1, maximum: QUERY_MAX_LIMIT },
        cursor: { type: 'string', description: 'The cursor returned by the previous call with the same arguments.' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Query a database', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
] as const

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const fail = (text: string, status: McpCallStatus = 'error', targetId: string | null = null): ToolOutcome => ({ text, isError: true, status, targetId })

// ── 인자 ───────────────────────────────────────────────────────────

export type QueryArgs = {
  readonly dataSourceId: string | null
  readonly viewId: string | null
  readonly filter: unknown
  readonly sorts: unknown
  readonly properties: readonly string[] | null
  readonly limit: number
  readonly cursor: string | null
}

const ARG_KEYS = new Set(['data_source_id', 'view_id', 'filter', 'sorts', 'properties', 'limit', 'cursor'])

/** 인자의 모양 검사 — 틀리면 모델이 고칠 수 있는 글. 실행(DB)과 따로 두어 순수 시험이 쉽다. */
export function parseQueryArgs(args: unknown): { readonly ok: true; readonly value: QueryArgs } | { readonly ok: false; readonly message: string } {
  const no = (message: string) => ({ ok: false, message: `Invalid arguments: ${message}` }) as const
  if (!isObject(args)) return no('expected an object like {"data_source_id": "..."} or {"view_id": "..."}.')
  for (const key of Object.keys(args)) if (!ARG_KEYS.has(key)) return no(`unknown argument "${key}". Allowed: ${[...ARG_KEYS].join(', ')}.`)

  const hasDs = args.data_source_id !== undefined && args.data_source_id !== null
  const hasView = args.view_id !== undefined && args.view_id !== null
  if (hasDs && hasView) return no('pass either "data_source_id" or "view_id", not both.')
  if (!hasDs && !hasView) return no('pass "data_source_id" (a data source UUID) or "view_id" (a view UUID). Use fetch on a database id to find them.')
  let dataSourceId: string | null = null
  let viewId: string | null = null
  if (hasDs) {
    dataSourceId = parseApiId(args.data_source_id)
    if (dataSourceId === null) return no('"data_source_id" must be a UUID. Use fetch on a database id to find its data source ids.')
  } else {
    viewId = parseApiId(args.view_id)
    if (viewId === null) return no('"view_id" must be a UUID. Use fetch on a database id to see its views.')
  }
  const given = (v: unknown) => v !== undefined && v !== null
  if (viewId !== null && (given(args.filter) || given(args.sorts))) {
    return no('"filter" and "sorts" can only be used with "data_source_id". A view applies its own filter and sort — change the view in the app, or query the data source instead.')
  }
  if (given(args.filter) && !isObject(args.filter)) return no('"filter" must be a Notion API filter object.')
  if (given(args.sorts) && !Array.isArray(args.sorts)) return no('"sorts" must be an array of Notion API sort objects.')

  let properties: string[] | null = null
  if (given(args.properties)) {
    if (!Array.isArray(args.properties) || args.properties.length > MAX_PROPERTIES || args.properties.some((p) => typeof p !== 'string' || p.trim() === '')) {
      return no(`"properties" must be an array of up to ${MAX_PROPERTIES} property names.`)
    }
    properties = (args.properties as string[]).map((p) => p.trim())
  }
  let limit = QUERY_DEFAULT_LIMIT
  if (given(args.limit)) {
    if (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > QUERY_MAX_LIMIT) {
      return no(`"limit" must be an integer between 1 and ${QUERY_MAX_LIMIT}.`)
    }
    limit = args.limit
  }
  let cursor: string | null = null
  if (given(args.cursor)) {
    if (typeof args.cursor !== 'string' || args.cursor === '') return no('"cursor" must be the cursor string returned by the previous call.')
    cursor = args.cursor
  }
  return { ok: true, value: { dataSourceId, viewId, filter: given(args.filter) ? args.filter : undefined, sorts: given(args.sorts) ? args.sorts : undefined, properties, limit, cursor } }
}

// ── 표 ─────────────────────────────────────────────────────────────

/** 표의 한 칸 — `|` 는 `\|` · 줄바꿈은 `<br>`(표가 깨지지 않게). */
export function markdownCell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>')
}

const namesOf = (schema: readonly ApiProperty[]): string => schema.map((p) => `${p.name} (${p.type})`).join(', ')

/** 열 — 제목이 늘 첫째. 고르지 않았으면 `preferred`(뷰의 보이는 열 · 스키마의 차례)의 앞에서 `QUERY_DEFAULT_COLUMNS` 개. */
export function pickColumns(
  schema: readonly ApiProperty[],
  wanted: readonly string[] | null,
  preferred: readonly ApiProperty[],
): { readonly ok: true; readonly columns: ApiProperty[] } | { readonly ok: false; readonly message: string } {
  const title = schema.find((p) => p.type === 'title')
  let chosen: ApiProperty[]
  if (wanted === null) {
    chosen = preferred.filter((p) => p.type !== 'button').slice(0, QUERY_DEFAULT_COLUMNS)
  } else {
    chosen = []
    for (const key of wanted) {
      const p = findProperty(schema, key)
      if (p === null) return { ok: false, message: `Unknown property "${key}" in "properties". Available properties: ${namesOf(schema)}.` }
      if (!chosen.includes(p)) chosen.push(p)
    }
  }
  if (title !== undefined) chosen = [title, ...chosen.filter((p) => p !== title)]
  return { ok: true, columns: chosen }
}

async function renderRows(
  ctx: SessionContext,
  request: Request,
  dataSourceId: string,
  rowIds: readonly string[],
  columns: readonly ApiProperty[],
): Promise<{ readonly header: string[]; readonly lines: string[] }> {
  const pages = await readApiRowPages(ctx, dataSourceId, rowIds, apiLinks(ctx, request), new Set(columns.map((c) => c.id)))
  const header = [...columns.map((c) => c.name), 'id']
  const lines = pages.map((page) => {
    const props = isObject(page.properties) ? page.properties : {}
    const cells = columns.map((c) => {
      const text = propertyText(props[c.name]).trim()
      return markdownCell(c.type === 'title' && text === '' ? 'Untitled' : text)
    })
    return `| ${[...cells, String(page.id)].join(' | ')} |`
  })
  return { header, lines }
}

function tableText(head: string, header: readonly string[], lines: readonly string[], more: { readonly hasMore: boolean; readonly cursor: string | null }): string {
  const out = [head, '', `| ${header.map(markdownCell).join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...lines, '']
  out.push(`Rows returned: ${lines.length}. has_more: ${more.hasMore ? 'true' : 'false'}.`)
  if (more.hasMore && more.cursor !== null) out.push(`Next cursor: ${more.cursor}`, 'Pass it as "cursor" with the same arguments to read the next rows.')
  return `${out.join('\n')}\n`
}

// ── 뷰 커서 — 앱의 keyset 커서를 뷰 id 에 묶어 감싼다 ───────────────────

export function encodeViewCursor(viewId: string, engineCursor: string): string {
  return Buffer.from(JSON.stringify({ v: viewId, c: engineCursor }), 'utf8').toString('base64url')
}
/** 이 뷰의 커서면 앱의 keyset 커서를, 아니면(다른 뷰 · 모양이 아니다) null. */
export function decodeViewCursor(raw: string, viewId: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(raw) || raw.length > 8192) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (!isObject(parsed) || parsed.v !== viewId || typeof parsed.c !== 'string' || parsed.c === '' || parsed.c.length > 4096) return null
    return parsed.c
  } catch {
    return null
  }
}

const BAD_CURSOR = 'The cursor does not belong to this query (or the data changed). Call again without "cursor", or send the same arguments as the call that returned it.'

// ── 실행 ───────────────────────────────────────────────────────────

export async function runQueryDataSource(ctx: SessionContext, args: unknown, request: Request): Promise<ToolOutcome> {
  const parsed = parseQueryArgs(args)
  if (!parsed.ok) return fail(parsed.message)
  if (!(await exportPolicyAllows(ctx))) return fail(POLICY_TEXT, 'denied')
  const a = parsed.value
  return a.viewId !== null ? queryView(ctx, request, a, a.viewId) : queryDataSource(ctx, request, a, a.dataSourceId as string)
}

async function queryView(ctx: SessionContext, request: Request, a: QueryArgs, viewId: string): Promise<ToolOutcome> {
  const found = await getView(ctx, viewId)
  if (!found.ok) return fail(VIEW_NOT_FOUND, 'denied')
  const view = found.value
  if (!isExportableViewType(view.type)) {
    return fail(`A ${view.type} view does not list rows. Use a table, board, list, calendar, timeline or gallery view, or query the data source with data_source_id.`, 'error', view.databaseId)
  }
  const schema = await withReadTransaction(async (tx) => ((await openSourceIn(tx, ctx, view.dataSourceId)) === null ? null : readApiProperties(tx, view.dataSourceId)))
  if (schema === null) return fail(VIEW_NOT_FOUND, 'denied')

  const preferred = viewCsvColumns(view.columns).flatMap((c) => schema.filter((p) => p.id === c.propertyId))
  const picked = pickColumns(schema, a.properties, preferred)
  if (!picked.ok) return fail(picked.message, 'error', view.databaseId)

  let engine: string | null = null
  if (a.cursor !== null) {
    engine = decodeViewCursor(a.cursor, view.id)
    if (engine === null) return fail(BAD_CURSOR, 'error', view.databaseId)
  }
  // 한 쪽만 읽는다 — 화면 · 뷰 CSV 와 같은 질의 옵션(`viewQueryOptions`)에 keyset 커서를 이어 붙인다
  const read = await readViewRowsPage(ctx, view, { cursor: engine, limit: a.limit })
  if (!read.ok) return fail(VIEW_NOT_FOUND, 'denied')
  const slice = read.value.rows
  const hasMore = read.value.hasMore && read.value.nextCursor !== null
  if (slice.length === 0) {
    return { text: `The view "${view.name}" shows no rows${a.cursor === null ? '' : ' after this cursor'}.\n`, isError: false, status: 'ok', targetId: view.databaseId }
  }
  const table = await renderRows(ctx, request, view.dataSourceId, slice.map((r) => r.id), picked.columns)
  const cursor = hasMore && read.value.nextCursor !== null ? encodeViewCursor(view.id, read.value.nextCursor) : null
  return {
    text: tableText(`Rows of the view "${view.name}" (${view.type}), as this token's owner sees them:`, table.header, table.lines, { hasMore, cursor }),
    isError: false,
    status: 'ok',
    targetId: view.databaseId,
  }
}

async function queryDataSource(ctx: SessionContext, request: Request, a: QueryArgs, id: string): Promise<ToolOutcome> {
  const opened = await withReadTransaction(async (tx) => {
    const source = await openSourceIn(tx, ctx, id)
    if (source === null) return { found: null, isDatabase: (await openDatabaseIn(tx, ctx, id, true)) !== null }
    const properties = await readApiProperties(tx, id)
    return { found: { databaseId: source.database.id, properties, options: await readApiOptions(tx, properties) }, isDatabase: false }
  })
  if (opened.found === null) {
    return fail(
      opened.isDatabase
        ? 'This is a database id, not a data source id. Use fetch on it to see its data source ids, then pass one as data_source_id.'
        : SOURCE_NOT_FOUND,
      'denied',
    )
  }
  const { databaseId, properties: schema, options } = opened.found

  const filter = translateFilter(a.filter, schema, options)
  if (!filter.ok) return fail(`Invalid filter — ${filter.message} Available properties: ${namesOf(schema)}.`, 'error', databaseId)
  const sorts = translateSorts(a.sorts, schema)
  if (!sorts.ok) return fail(`Invalid sorts — ${sorts.message} Available properties: ${namesOf(schema)}.`, 'error', databaseId)
  const picked = pickColumns(schema, a.properties, schema)
  if (!picked.ok) return fail(picked.message, 'error', databaseId)

  const fingerprint = queryFingerprint(id, filter.value, sorts.value, false)
  let consumed = 0
  let engine: string | null = null
  if (a.cursor !== null) {
    const cursor = decodeQueryCursor(a.cursor)
    if (cursor === null || cursor.fingerprint !== fingerprint || cursor.consumed >= MAX_QUERY_PAGINATION) return fail(BAD_CURSOR, 'error', databaseId)
    consumed = cursor.consumed
    engine = cursor.engine
  }
  const page = await queryRows(ctx, id, { filter: filter.value, sorts: sorts.value, limit: Math.min(a.limit, MAX_QUERY_PAGINATION - consumed), cursor: engine, trashed: false })
  if (!page.ok) return fail(SOURCE_NOT_FOUND, 'denied')

  const rows = page.value.rows
  if (rows.length === 0) {
    const narrowed = a.filter !== undefined || a.cursor !== null
    return {
      text: narrowed ? 'No rows match this query. Check the filter values (option names must exist), or query without a filter.\n' : 'This data source has no rows you can see.\n',
      isError: false,
      status: 'ok',
      targetId: databaseId,
    }
  }
  const given = consumed + rows.length
  const hasMore = page.value.hasMore && given < MAX_QUERY_PAGINATION && page.value.nextCursor !== null
  const cursor = hasMore && page.value.nextCursor !== null ? encodeQueryCursor({ fingerprint, consumed: given, engine: page.value.nextCursor }) : null
  const table = await renderRows(ctx, request, id, rows.map((r) => r.id), picked.columns)
  return { text: tableText('Rows of the data source:', table.header, table.lines, { hasMore, cursor }), isError: false, status: 'ok', targetId: databaseId }
}
