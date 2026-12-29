/**
 * 공개 데이터베이스의 사본 쓰기 (DU-3 · F-06-08) — 받는 쪽 트랜잭션 안에서
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-3]
 *
 * 데이터베이스는 보통의 명령(`createDatabaseIn` · `createInlineDatabaseIn`)으로 만들고, 속성 · 옵션 · 뷰 · 열 · 행은 가져오기(CV-1)처럼
 * **표마다 문장 하나**로 넣는다. 방금 만든 표라 걸린 자동화가 없고 행마다의 활동 · 웹훅 · 알림도 내지 않는다(데이터베이스 복제와 같다).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { PageError } from '../block/page.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import type { PageIcon } from '../block/page-icon.ts'
import { pageIconJson } from '../block/page-icon.ts'
import type { RichTextRun } from '../contracts/rich-text.ts'
import { createDatabaseIn, createInlineDatabaseIn } from '../database/database.ts'
import { DEFAULT_TITLE_PROPERTY_NAME } from '../database/data-source.ts'
import { newPropertyId } from '../database/property.ts'
import { STATUS_GROUP_KINDS, type CellValue } from '../database/property-types.ts'
import { fillUniqueIds } from '../database/unique-id.ts'
import type { Tx } from '../db/tx.ts'
import { addIconFileReference } from '../file/icon-reference.ts'
import { insertRows } from '../import/csv-database.ts'
import { remapGroup, type CopyViewPlan, type OptionPlan } from './public-database-copy-plan.ts'
import type { PublicColumn } from './public-database.ts'

export type DatabasePlan = {
  readonly copyId: string
  /** 사본 본문에 놓을 페이지. null 이면 개인 최상위(게시 루트가 데이터베이스). */
  readonly hostId: string | null
  /** 본문의 링크 한 줄(TI-1)이었나 · 전체 폭(FW-1)이었나. */
  readonly line: boolean
  readonly wide: boolean
  readonly name: string
  readonly icon: PageIcon | null
  readonly description: string | null
  /** 원본 속성 id 를 열쇠로 — 새 id 는 쓸 때 매긴다. */
  readonly columns: readonly PublicColumn[]
  readonly options: ReadonlyMap<string, ReadonlyMap<string, OptionPlan>>
  readonly views: readonly CopyViewPlan[]
  readonly rows: readonly { readonly id: string; readonly title: readonly RichTextRun[]; readonly cells: readonly { readonly column: string; readonly value: CellValue }[] }[]
}

/** 사본을 놓을 수 없다(깊이) — 부르는 쪽이 전부를 되돌린다. */
export class DatabasePlacementError extends Error {}

/** 저장 설정 안의 원본 속성 id 를 사본의 것으로. */
function remapPropertyIds(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return ids.get(value) ?? value
  if (Array.isArray(value)) return value.map((v) => remapPropertyIds(v, ids))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapPropertyIds(v, ids)]))
}

function configOf(column: PublicColumn): Record<string, unknown> {
  if (column.type !== 'number') return {}
  return { ...(column.numberFormat === undefined ? {} : { format: column.numberFormat }), ...(column.showAs === undefined ? {} : { show_as: column.showAs }) }
}

export async function writePublicDatabaseIn(tx: Tx, ctx: SessionContext, plan: DatabasePlan): Promise<void> {
  const created =
    plan.hostId === null
      ? await createDatabaseIn(tx, ctx, { id: plan.copyId, name: plan.name, privateTop: true })
      : await createInlineDatabaseIn(tx, ctx, { id: plan.copyId, name: plan.name, parentPageId: plan.hostId, inline: !plan.line })
  if (!created.ok) {
    if (created.reason === 'too_deep') throw new DatabasePlacementError('too_deep')
    throw new PageError('parent_not_found', `사본 데이터베이스를 놓지 못했습니다(${created.reason}).`)
  }
  const { dataSourceId, defaultViewId } = created.value

  if (plan.icon !== null || plan.description !== null || plan.wide) {
    await tx.query(`UPDATE database SET icon = $2::jsonb, description = $3, is_full_width = $4, updated_at = now() WHERE id = $1`, [
      plan.copyId,
      plan.icon === null ? null : JSON.stringify(pageIconJson(plan.icon)),
      plan.description,
      plan.wide,
    ])
    await addIconFileReference(tx, ctx, plan.icon)
  }

  const properties = await writeProperties(tx, plan, dataSourceId)
  await writeViews(tx, plan, { databaseId: plan.copyId, dataSourceId, defaultViewId, properties })

  const titleId = properties.title
  await insertRows(
    tx,
    ctx,
    plan.rows.map((row) => ({
      id: row.id,
      title: row.title,
      cells: [
        ...(row.title.length === 0 ? [] : [{ propertyId: titleId, value: { type: 'title' as const, title: row.title } }]),
        ...row.cells.map(({ column, value }) => ({ propertyId: properties.ids.get(column)!, value })),
      ],
    })),
    { databaseId: plan.copyId, dataSourceId, after: null },
  )
  if (plan.columns.some((c) => c.type === 'unique_id')) await fillUniqueIds(tx, dataSourceId)
}

type Written = { readonly ids: ReadonlyMap<string, string>; readonly title: string; readonly order: readonly string[] }

/** 속성 · 상태 그룹 · 옵션. 첫 속성(제목)은 이미 서 있다 — 이름과 자리만 고친다. `ids` 는 원본 → 사본, `order` 는 사본의 스키마 순서. */
async function writeProperties(tx: Tx, plan: DatabasePlan, dataSourceId: string): Promise<Written> {
  const title = await tx.queryOne<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'title'`, [dataSourceId])
  const titleColumn = plan.columns.find((c) => c.type === 'title')
  const taken = new Set(plan.columns.map((c) => c.name))
  let titleName = titleColumn?.name ?? DEFAULT_TITLE_PROPERTY_NAME
  while (titleColumn === undefined && taken.has(titleName)) titleName += ' 2'

  const ids = new Map(plan.columns.map((c) => [c.id, c.type === 'title' ? title.id : newPropertyId()]))
  const order = [...(titleColumn === undefined ? [title.id] : []), ...plan.columns.map((c) => ids.get(c.id)!)]
  const keys = orderKeysBetween(null, null, order.length)
  const keyOf = new Map(order.map((id, i) => [id, keys[i]!]))
  await tx.query(`UPDATE property SET name = $2, order_idx = $3, updated_at = now() WHERE id = $1`, [title.id, titleName, keyOf.get(title.id)])
  const added = plan.columns
    .filter((c) => c.type !== 'title')
    .map((c) => ({ id: ids.get(c.id)!, name: c.name, type: c.type, config: configOf(c), order_idx: keyOf.get(ids.get(c.id)!) }))
  if (added.length > 0) {
    await tx.query(
      `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
       SELECT x.id, $2, x.name, x.type::property_type, x.config, x.order_idx, now(), now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, type text, config jsonb, order_idx text)`,
      [JSON.stringify(added), dataSourceId],
    )
  }

  const prefix = plan.columns.find((c) => c.type === 'unique_id')?.prefix
  if (prefix != null) await tx.query(`UPDATE data_source SET unique_id_prefix = $2, updated_at = now() WHERE id = $1`, [dataSourceId, prefix])

  // 상태는 그룹이 있어야 한다 — 공개 열에는 그룹이 없어 모두 첫 그룹(할 일)에 둔다(이름으로 추측하지 않는다)
  const groups = plan.columns
    .filter((c) => c.type === 'status')
    .flatMap((c) => STATUS_GROUP_KINDS.map((kind) => ({ id: randomUUID(), property_id: ids.get(c.id)!, kind })))
  if (groups.length > 0) {
    await tx.query(
      `INSERT INTO status_group (id, property_id, kind)
       SELECT x.id, x.property_id, x.kind::status_group_kind FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, property_id text, kind text)`,
      [JSON.stringify(groups)],
    )
  }
  const options = plan.columns.flatMap((c) => {
    const list = [...(plan.options.get(c.id)?.values() ?? [])]
    const orders = orderKeysBetween(null, null, list.length)
    const group = groups.find((g) => g.property_id === ids.get(c.id) && g.kind === 'todo')?.id ?? null
    return list.map((o, i) => ({ id: o.id, property_id: ids.get(c.id)!, name: o.name, color: o.color, group_id: group, order_idx: orders[i]! }))
  })
  if (options.length > 0) {
    await tx.query(
      `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
       SELECT x.id, x.property_id, x.name, x.color::option_color, x.group_id, x.order_idx
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, property_id text, name text, color text, group_id uuid, order_idx text)`,
      [JSON.stringify(options)],
    )
  }
  return { ids, title: title.id, order }
}

/** 뷰 · 뷰의 열. 첫 뷰는 데이터베이스가 만들 때 선 기본 뷰를 고쳐 쓴다. */
async function writeViews(
  tx: Tx,
  plan: DatabasePlan,
  target: { readonly databaseId: string; readonly dataSourceId: string; readonly defaultViewId: string; readonly properties: Written },
): Promise<void> {
  const { ids, order } = target.properties
  const columnOf = new Map(plan.columns.map((c) => [c.id, c]))
  const keys = orderKeysBetween(null, null, plan.views.length)
  const views = plan.views.map((view, i) => {
    const group =
      view.group === null
        ? null
        : remapGroup(view.group, columnOf.get(view.group.property_id)!.type, view.type === 'chart', ids, plan.options.get(view.group.property_id))
    return {
      id: i === 0 ? target.defaultViewId : randomUUID(),
      name: view.name,
      type: view.type,
      order_idx: keys[i]!,
      group_by: group,
      configuration: remapPropertyIds(view.configuration, ids),
    }
  })
  const [first, ...rest] = views
  await tx.query(`UPDATE view SET name = $2, type = $3, order_idx = $4, group_by = $5::jsonb, configuration = $6::jsonb, updated_at = now() WHERE id = $1`, [
    first!.id,
    first!.name,
    first!.type,
    first!.order_idx,
    first!.group_by === null ? null : JSON.stringify(first!.group_by),
    JSON.stringify(first!.configuration),
  ])
  if (rest.length > 0) {
    await tx.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, group_by, configuration, created_at, updated_at)
       SELECT x.id, 'database_view', $2, $3, x.name, x.type, x.order_idx, x.group_by, x.configuration, now(), now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, name text, type text, order_idx text, group_by jsonb, configuration jsonb)`,
      // 묶기가 없으면 칸을 싣지 않는다(JSON null 이 아니라 SQL NULL 이 되게)
      [JSON.stringify(rest.map(({ group_by, ...view }) => ({ ...view, ...(group_by === null ? {} : { group_by }) }))), target.databaseId, target.dataSourceId],
    )
  }

  const columns = plan.views.flatMap((view, i) => {
    const shown = view.columns.map((c) => ({ property_id: ids.get(c.id)!, visible: true, date_format: c.dateFormat ?? null, time_format: c.timeFormat ?? null }))
    const visible = new Set(shown.map((c) => c.property_id))
    const all = [...shown, ...order.filter((id) => !visible.has(id)).map((id) => ({ property_id: id, visible: false, date_format: null, time_format: null }))]
    const orders = orderKeysBetween(null, null, all.length)
    return all.map((column, j) => ({ view_id: views[i]!.id, order_idx: orders[j]!, ...column }))
  })
  await tx.query(`DELETE FROM view_property WHERE view_id = $1`, [target.defaultViewId])
  await tx.query(
    `INSERT INTO view_property (view_id, property_id, visible, order_idx, date_format, time_format)
     SELECT x.view_id, x.property_id, x.visible, x.order_idx, x.date_format, x.time_format
       FROM jsonb_to_recordset($1::jsonb) AS x(view_id uuid, property_id text, visible boolean, order_idx text, date_format text, time_format text)`,
    [JSON.stringify(columns)],
  )
}
