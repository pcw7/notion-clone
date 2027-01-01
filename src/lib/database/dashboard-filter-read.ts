/**
 * 대시보드의 전체 필터 — 서버 (DG-1 · F-13-11)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 DG-1]
 *
 * 저장 자리는 대시보드 뷰의 `view.filter` 와 `view_user_override.filter` 다(열쇠 · 옵션 이름). 위젯의 행을 읽는 길은 `view-read.ts` 의
 * `readView` 와 `group.ts` 의 `openBoard` 가 순수 함수(`dashboard-filter.ts`)로 옮긴다. 여기는 **보는 사람**이 필요한 것 — 패널에 줄 합친 컬럼 ·
 * 가린 필터 · 위젯의 힌트 · 저장 전의 검사. 속성 · 옵션의 이름은 볼 수 있는 위젯의 소스에서만 나온다(N-2).
 */

import { createHmac } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import {
  isDashboardFilterType,
  knownBy,
  maskUnknownRules,
  mergeDashboardColumns,
  parseDashboardKey,
  takesOptionName,
  translateDashboardFilter,
  unmaskRules,
  widgetHint,
  NO_OPTION_ID,
  type DashboardProperty,
  type LeafKnown,
  type LeafToken,
  type MergedColumn,
} from './dashboard-filter.ts'
import { isGroup, validateFilter, type FilterLeaf, type FilterNode } from './filter.ts'
import { readNumberFormat } from './number-format.ts'
import { readOptionsOf } from './options.ts'
import { hasOptionRegistry } from './property-types.ts'
import { canViewOwnerDatabase } from './source-access.ts'
import type { ViewColumn } from './view-columns.ts'

/** 표들의 살아 있는 속성 — 전체 필터가 받는 타입만. 데이터 소스 id → 속성(스키마 순서). */
async function readProperties(tx: Tx, dataSourceIds: readonly string[]): Promise<Map<string, DashboardProperty[]>> {
  const rows = (
    await tx.query<{ id: string; data_source_id: string; name: string; type: string; config: unknown }>(
      `SELECT id, data_source_id, name, type::text AS type, config FROM property
        WHERE data_source_id = ANY($1::uuid[]) AND deleted_at IS NULL
        ORDER BY order_idx, id`,
      [dataSourceIds],
    )
  ).filter((row) => isDashboardFilterType(row.type))
  const options = await readOptionsOf(tx, rows.filter((r) => hasOptionRegistry(r.type)).map((r) => r.id))
  const out = new Map<string, DashboardProperty[]>(dataSourceIds.map((id) => [id, []]))
  for (const row of rows) {
    const format = row.type === 'number' ? readNumberFormat(row.config) : 'number'
    out.get(row.data_source_id)?.push({
      propertyId: row.id,
      name: row.name,
      type: row.type,
      options: options.get(row.id) ?? [],
      ...(format === 'number' ? {} : { numberFormat: format }),
    })
  }
  return out
}

/** 위젯 하나의 표의 속성 — 묶음 읽기(`openBoard`)가 전체 필터를 옮길 때. */
export async function readDashboardProperties(tx: Tx, dataSourceId: string): Promise<DashboardProperty[]> {
  return (await readProperties(tx, [dataSourceId])).get(dataSourceId) ?? []
}

type Visible = {
  /** 볼 수 있고 살아 있는 소스의 위젯. */
  readonly widgets: readonly { readonly widgetId: string; readonly properties: readonly DashboardProperty[] }[]
  readonly columns: readonly MergedColumn[]
  readonly known: LeafKnown
  readonly token: LeafToken
  readonly shared: FilterNode | null
  /** 이 사람이 보는 필터 — 개인 것이 있으면 그것 · 없으면 공유. */
  readonly effective: FilterNode | null
}

/** 가린 규칙의 표시 — `AUTH_SECRET` 의 HMAC 이라 이름 · 값을 짐작해 맞춰 볼 수 없다. */
function tokenFor(dashboardId: string): LeafToken {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 없다 — 가린 필터 규칙의 표시를 만들 수 없다')
  return (leaf: FilterLeaf) =>
    createHmac('sha256', secret)
      .update(`notion-clone/dashboard-filter/v1\0${dashboardId}\0${JSON.stringify([leaf.property_id, leaf.operator, leaf.value ?? null])}`)
      .digest('base64url')
      .slice(0, 22)
}

/** 대시보드를 **볼 수 있다고 확인한 뒤** 부른다. */
async function readVisible(tx: Tx, ctx: SessionContext, databaseId: string, dashboardId: string): Promise<Visible> {
  const stored = await tx.queryOne<{ shared: FilterNode | null; personal: FilterNode | null }>(
    `SELECT v.filter AS shared, o.filter AS personal
       FROM view v LEFT JOIN view_user_override o ON o.view_id = v.id AND o.user_id = $2
      WHERE v.id = $1`,
    [dashboardId, ctx.userId],
  )
  const rows = await tx.query<{ id: string; data_source_id: string; owner: string; live: boolean }>(
    `SELECT w.id, w.data_source_id, ds.owner_database_id AS owner, ds.lifecycle = 'live' AS live
       FROM view w JOIN data_source ds ON ds.id = w.data_source_id
      WHERE w.dashboard_view_id = $1
      ORDER BY w.order_idx, w.id`,
    [dashboardId],
  )
  const owners = new Map<string, boolean>([[databaseId, true]])
  const shown: { id: string; dataSourceId: string }[] = []
  let hidden = false
  for (const row of rows) {
    let accessible = owners.get(row.owner)
    if (accessible === undefined) owners.set(row.owner, (accessible = await canViewOwnerDatabase(tx, ctx, row.owner)))
    if (!accessible) hidden = true
    else if (row.live) shown.push({ id: row.id, dataSourceId: row.data_source_id })
  }
  const properties = await readProperties(tx, [...new Set(shown.map((w) => w.dataSourceId))])
  const widgets = shown.map((w) => ({ widgetId: w.id, properties: properties.get(w.dataSourceId) ?? [] }))
  const columns = mergeDashboardColumns(widgets.map((w) => w.properties))
  return {
    widgets,
    columns,
    known: knownBy(columns, hidden),
    token: tokenFor(dashboardId),
    shared: stored.shared,
    effective: stored.personal ?? stored.shared,
  }
}

export type DashboardFilterState = {
  /** 이 사람이 보는 필터(가린 것) — 패널 · 칩이 그린다. */
  readonly filter: FilterNode | null
  /** 합친 컬럼 — `propertyId` 는 열쇠 · 옵션의 `id` 는 이름. */
  readonly columns: readonly ViewColumn[]
  /** 볼 수 있는 위젯 수와 열쇠마다 그 속성을 가진 위젯 수 — "위젯 4개 중 3개". */
  readonly widgetTotal: number
  readonly widgetCounts: Readonly<Record<string, number>>
  /** 위젯 id → "이 위젯에는 안 걸린다" 는 글. */
  readonly hints: Readonly<Record<string, string>>
}

/** 대시보드 화면의 필터 — `view` 권한은 `readDashboard` 가 먼저 물었다(부르는 쪽 `view-screen.ts`). */
export async function readDashboardFilterState(ctx: SessionContext, databaseId: string, dashboardId: string): Promise<DashboardFilterState> {
  return withReadTransaction(async (tx) => {
    const visible = await readVisible(tx, ctx, databaseId, dashboardId)
    const filter = maskUnknownRules(visible.effective, visible.known, visible.token)
    const hints: Record<string, string> = {}
    for (const widget of visible.widgets) {
      const hint = widgetHint(translateDashboardFilter(filter, widget.properties))
      if (hint !== null) hints[widget.widgetId] = hint
    }
    return {
      filter,
      columns: visible.columns.map(
        (column, i) =>
          ({
            propertyId: column.propertyId,
            name: column.name,
            type: column.type,
            options: column.options,
            ...(column.numberFormat === undefined ? {} : { numberFormat: column.numberFormat }),
            visible: true,
            orderKey: String(i).padStart(4, '0'),
            width: null,
            wrap: false,
            calculation: null,
          }) as ViewColumn,
      ),
      widgetTotal: visible.widgets.length,
      widgetCounts: Object.fromEntries(visible.columns.map((c) => [c.propertyId, c.widgets])),
      hints,
    }
  })
}

const NO_FILTER: FilterNode = { op: 'and', children: [] }

const storedKeys = (node: FilterNode | null): string[] =>
  node === null ? [] : isGroup(node) ? node.children.flatMap(storedKeys) : [node.property_id]

/** 옵션 이름을 받는 규칙의 값은 글이어야 한다. 검증 함수는 다중 선택의 값을 옵션 id 로 보므로 그 자리에 빈 id 를 세워 준다. */
function forValidation(node: unknown, types: ReadonlyMap<string, string>, issues: ValidationIssue[], depth = 1): unknown {
  if (typeof node !== 'object' || node === null || Array.isArray(node) || depth > 10) return node
  const obj = node as { op?: unknown; children?: unknown; property_id?: unknown; operator?: unknown; value?: unknown }
  if ('op' in obj) {
    return Array.isArray(obj.children) ? { ...obj, children: obj.children.map((child) => forValidation(child, types, issues, depth + 1)) } : node
  }
  const type = typeof obj.property_id === 'string' ? types.get(obj.property_id) : undefined
  if (type === undefined || obj.value === undefined || obj.value === null || !takesOptionName(type, String(obj.operator))) return node
  if (typeof obj.value !== 'string' || obj.value.trim() === '') {
    issues.push({ path: 'filter', message: '옵션 이름이어야 합니다' })
    return node
  }
  return type === 'multi_select' ? { ...obj, value: NO_OPTION_ID } : node
}

/**
 * 대시보드의 개인 필터를 저장하기 전의 검사 — 가린 규칙을 돌려놓고, 열쇠 → 타입 지도(볼 수 있는 위젯의 속성 + 이미 저장돼 있던 규칙의 열쇠)로
 * `validateFilter` 를 돌린다. `filter: null` 은 "필터 없음"(빈 묶음).
 */
export async function checkDashboardFilter(
  tx: Tx,
  ctx: SessionContext,
  databaseId: string,
  dashboardId: string,
  input: unknown,
): Promise<{ readonly ok: true; readonly filter: FilterNode } | { readonly ok: false; readonly issues: readonly ValidationIssue[] }> {
  if (input === null) return { ok: true, filter: NO_FILTER }
  const visible = await readVisible(tx, ctx, databaseId, dashboardId)
  const filter = unmaskRules(input, visible.effective, visible.known, visible.token)
  const types = new Map<string, string>()
  for (const key of [...storedKeys(visible.shared), ...storedKeys(visible.effective)]) {
    const parsed = parseDashboardKey(key)
    if (parsed !== null) types.set(key, parsed.type)
  }
  for (const column of visible.columns) types.set(column.propertyId, column.type)
  const issues: ValidationIssue[] = []
  const checked = forValidation(filter, types, issues)
  issues.push(...validateFilter(checked, types))
  return issues.length > 0 ? { ok: false, issues } : { ok: true, filter: filter as FilterNode }
}
