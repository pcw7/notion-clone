/**
 * 공개 데이터베이스의 사본 재료 (DU-3 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-3]
 *
 * 판정(`resolvePublicPageIn`)을 지난 뒤 **공개 화면의 읽기**(`publicTableOf`)를 탭마다 불러 모은다. 화면이 받지 않는 것(묶는 속성 id ·
 * 뷰의 설정)은 따로 읽되 **사본에 만드는 열에 든 것만** 밖으로 낸다 — 숨긴 속성의 id 도, 필터 · 정렬도 이 결과에 없다.
 */

import { readCalendarLayout } from '../database/calendar.ts'
import { readChartLayout } from '../database/chart.ts'
import { readGalleryLayout } from '../database/gallery.ts'
import type { GroupBy } from '../database/group.ts'
import { readMapLayout, resolveMapBy } from '../database/map.ts'
import { readTimelineLayout } from '../database/timeline.ts'
import { sharedViewSql } from '../database/view-owner.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { resolvePublicPageIn } from './public-access.ts'
import type { Unlocks } from './public-unlock.ts'
import { mergeCopyColumns, placesAsText, shownOptionIds, shownRowsOf, type SourceView } from './public-database-copy-plan.ts'
import { publicTableOf, type PublicColumn, type PublicRow, type PublicTable } from './public-database.ts'

export type MaterialRow = {
  readonly id: string
  readonly title: PublicRow['title']
  /** 탭들이 보인 칸의 합(원본 속성 id → 공개 값). */
  readonly cells: Readonly<Record<string, unknown>>
  /** 갤러리 카드 미리보기로 열리는 파일 속성(원본 id) — 그 첫 이미지만 바이트를 얻을 수 있다. */
  readonly cardFiles: readonly string[]
}

export type DatabaseMaterial = {
  readonly columns: readonly PublicColumn[]
  readonly rows: readonly MaterialRow[]
  readonly views: readonly SourceView[]
  /** 지도의 핀이 알려 준 장소 좌표 — 열쇠는 `${행} ${속성}`. */
  readonly pins: ReadonlyMap<string, { readonly lat: number; readonly lng: number }>
  /** 탭 하나라도 처음 100줄만 보였다. */
  readonly truncated: boolean
  /** 원본의 id — 사본의 주소에 남지 않게 거른다. */
  readonly sourceIds: readonly string[]
}

type ViewRow = { id: string; group_by: unknown; configuration: unknown }

/** 토큰으로 열리는 데이터베이스의 재료. 열리지 않거나 그릴 공개 표가 없으면 null. */
export async function readPublicDatabaseCopy(token: string, unlocks: Unlocks, databaseId: string): Promise<DatabaseMaterial | null> {
  return withReadTransaction(async (tx) => {
    const access = await resolvePublicPageIn(tx, token, unlocks, databaseId)
    if (!access.ok) return null
    const node = await tx.queryMaybe<{ type: string }>(`SELECT type FROM block WHERE id = $1`, [databaseId])
    if (node?.type !== 'database') return null
    const first = await publicTableOf(tx, databaseId)
    if (first === null) return null
    const ids = first.tabs.length === 0 ? [first.viewId] : first.tabs.map((tab) => tab.id)
    const tables: PublicTable[] = []
    for (const id of ids) tables.push(id === first.viewId ? first : (await publicTableOf(tx, databaseId, null, [id]))!)
    // 행을 싣는 탭이 하나도 없으면(차트 · 지도만) 첫 탭을 표 모양으로 한 번 읽는다
    const carrying = tables.filter((t) => t.layout !== 'chart' && t.layout !== 'map')
    const sources = carrying.length > 0 ? tables : [...tables, (await publicTableOf(tx, databaseId, null, [ids[0]!], true))!]
    return materialOf(tx, databaseId, tables, sources, first.tabs.length === 0)
  })
}

async function materialOf(tx: Tx, databaseId: string, tables: readonly PublicTable[], rowTables: readonly PublicTable[], noTabs: boolean): Promise<DatabaseMaterial> {
  const columns = mergeCopyColumns(rowTables)
  const rows = new Map<string, { title: PublicRow['title']; cells: Record<string, unknown>; cardFiles: Set<string> }>()
  let truncated = false
  for (const table of rowTables) {
    const shown = shownRowsOf(table)
    truncated ||= shown.truncated
    for (const row of shown.rows) {
      const entry = rows.get(row.id) ?? { title: row.title, cells: {}, cardFiles: new Set<string>() }
      Object.assign(entry.cells, row.cells)
      if (row.preview?.kind === 'card') entry.cardFiles.add(row.preview.propertyId)
      rows.set(row.id, entry)
    }
  }
  const viewRows = await tx.query<ViewRow>(
    `SELECT v.id, v.group_by, v.configuration FROM view v
      WHERE v.database_id = $1 AND v.id = ANY($2::uuid[]) AND ${sharedViewSql('v')}`,
    [databaseId, tables.map((t) => t.viewId)],
  )
  const byId = new Map(viewRows.map((v) => [v.id, v]))
  const kept = new Set(columns.map((c) => c.id))
  const inCopy = (id: string | null | undefined): string | null => (id != null && kept.has(id) ? id : null)
  const placeColumns = columns.filter((c) => c.type === 'place').map((c) => c.id)
  const pins = new Map<string, { lat: number; lng: number }>()
  /** 핀이 하나라도 선 장소 열. */
  const pinned = new Set<string>()
  const views: SourceView[] = []
  // 폼 뷰만 있는 데이터베이스는 탭이 없다 — 표 하나를 만들면 되니 뷰 재료를 싣지 않는다
  for (const table of noTabs ? [] : tables) {
    const stored = byId.get(table.viewId)
    if (stored === undefined) continue
    const group = groupOf(stored.group_by, inCopy)
    const date = ((): SourceView['date'] => {
      if (table.window === null) return null
      const calendar = readCalendarLayout(stored.configuration)
      const timeline = readTimelineLayout(stored.configuration)
      const isCalendar = table.window.kind === 'calendar'
      return {
        propertyId: inCopy(isCalendar ? calendar.date_property_id : timeline.date_property_id),
        weekStart: table.window.weekStart,
        showWeekends: table.window.showWeekends,
        zoom: table.window.zoom,
        colorBy: isCalendar ? null : inCopy(timeline.color_by),
      }
    })()
    let map: SourceView['map'] = null
    if (table.map !== null) {
      // 지도 뷰의 보이는 열 중 사본에 있는 장소 열 — 화면이 쓰는 것과 같은 고르기
      const visible = await tx.query<{ property_id: string }>(
        `SELECT property_id FROM view_property WHERE view_id = $1 AND visible AND property_id = ANY($2::text[]) ORDER BY order_idx, property_id`,
        [table.viewId, placeColumns],
      )
      const mapBy = resolveMapBy(readMapLayout(stored.configuration).map_by, visible.map((r) => r.property_id))
      map = { propertyId: mapBy, height: table.map.height }
      if (mapBy !== null) {
        for (const pin of table.map.pins) pins.set(`${pin.rowId} ${mapBy}`, { lat: pin.lat, lng: pin.lng })
        if (table.map.pins.length > 0) pinned.add(mapBy)
      }
    }
    const gallery = readGalleryLayout(stored.configuration, 'gallery')
    views.push({
      name: table.viewName,
      type: table.layout,
      ...(table.verticalLines === false ? { verticalLines: false as const } : {}),
      columns: table.columns.map((c) => ({
        id: c.id,
        ...(c.dateFormat === undefined ? {} : { dateFormat: c.dateFormat }),
        ...(c.timeFormat === undefined ? {} : { timeFormat: c.timeFormat }),
      })),
      cardSize: table.cardSize,
      cardAspect: table.cardAspect,
      cover: table.layout === 'gallery' ? { cover: gallery.cover, propertyId: inCopy(gallery.cover_property_id) } : null,
      group,
      date,
      chart: chartOf(table, stored, inCopy),
      map,
    })
  }
  return {
    columns: placesAsText(columns, pinned).map((column) => ({ ...column, options: shownOptions(column, rowTables, rows) })),
    rows: [...rows].map(([id, r]) => ({ id, title: r.title, cells: r.cells, cardFiles: [...r.cardFiles] })),
    views,
    pins,
    truncated,
    sourceIds: [databaseId, ...tables.map((t) => t.viewId), ...rows.keys(), ...columns.flatMap((c) => [c.id, ...c.options.map((o) => o.id)])],
  }
}

/** 화면에 이름이 서는 옵션만 남긴다. */
function shownOptions(column: PublicColumn, tables: readonly PublicTable[], rows: ReadonlyMap<string, { cells: Record<string, unknown> }>): PublicColumn['options'] {
  if (column.options.length === 0) return column.options
  const shown = shownOptionIds(tables, [...rows.values()].map((r) => ({ [column.id]: r.cells[column.id] })))
  return column.options.filter((o) => shown.has(o.id))
}

const recordOf = (raw: unknown): Record<string, unknown> | null => (typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null)

/** 저장된 묶기 — 묶는 속성이 사본에 없으면 통째로 없다. 계산의 속성도 사본에 있을 때만. */
function groupOf(raw: unknown, inCopy: (id: string | null) => string | null): GroupBy | null {
  const g = recordOf(raw)
  if (g === null || typeof g.property_id !== 'string' || inCopy(g.property_id) === null) return null
  const calc = recordOf(g.calculation)
  const rest: Record<string, unknown> = { ...g }
  delete rest.calculation
  return {
    ...(rest as unknown as GroupBy),
    ...(calc !== null && typeof calc.property_id === 'string' && inCopy(calc.property_id) !== null ? { calculation: calc as unknown as NonNullable<GroupBy['calculation']> } : {}),
  }
}

/** 차트의 재료 — 재는 속성이 사본에 없으면 차트를 만들 재료가 없다(null — 그 뷰는 뺀다). */
function chartOf(table: PublicTable, stored: ViewRow, inCopy: (id: string | null) => string | null): SourceView['chart'] {
  if (table.chart === null) return null
  const layout = readChartLayout(stored.configuration)
  if (table.chart.calculation === null) return { layout, calculation: null }
  const id = recordOf(recordOf(stored.group_by)?.calculation)?.property_id
  const propertyId = typeof id === 'string' ? inCopy(id) : null
  return propertyId === null ? null : { layout, calculation: { propertyId, function: table.chart.calculation.function } }
}
