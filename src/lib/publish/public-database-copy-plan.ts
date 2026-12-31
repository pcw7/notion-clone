/**
 * 공개 표 → 사본의 모양 (DU-3 · F-06-08 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-3]
 *
 * 재료는 공개 화면이 받는 값(`PublicTable`)뿐이다. 화면이 **보여 주는 것**만 남긴다:
 *   · 열 — 탭들에 보이는 열의 합(검증은 뺀다)
 *   · 행 — 탭마다 화면에 서는 행(처음 100줄 · 보드의 숨긴 열 · 달력이 숨긴 주말의 행은 서지 않는다)
 *   · 옵션 — 옮긴 행의 칸이 쓰는 것과 보드의 열 머리에 선 것. 필터 · 정렬이 가리키는 값은 이름도 남기지 않는다
 *   · 뷰 — 재료 속성이 사본에 있을 때만 그 모양으로, 아니면 표(보드 · 달력 · 타임라인) · 없음(차트 · 지도)
 */

import { randomUUID } from 'node:crypto'

import type { CalendarLayout, CalendarWeekStart } from '../database/calendar.ts'
import type { ChartLayout } from '../database/chart.ts'
import type { DateFormat, TimeFormat } from '../database/date-look.ts'
import type { GalleryAspect, GalleryCover, GalleryLayout, GallerySize } from '../database/gallery.ts'
import type { GroupBy } from '../database/group.ts'
import type { MapLayout } from '../database/map.ts'
import type { VerticalLinesConfig } from '../database/vertical-lines.ts'
import type { CellValue, FileRef } from '../database/property-types.ts'
import { isFileLinkUrl, isImageName } from '../database/file-chip.ts'
import { DEFAULT_TIMELINE_SHOW_TABLE, type TimelineLayout, type TimelineZoom } from '../database/timeline.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { MAX_TITLE_LENGTH } from '../block/page.ts'
import { buildBoardColumns } from './public-board.ts'
import type { PublicColumn, PublicLayout, PublicRow, PublicTable } from './public-database.ts'
import { monthCells } from './public-window.ts'

/** 한 번의 복제가 만드는 행의 상한(모든 표의 합). */
export const MAX_DUPLICATE_DATABASE_ROWS = 300
/** 탭 하나에서 옮기는 행 — 공개 표가 보이는 처음 100줄과 같다. */
export const COPY_ROWS_PER_TAB = 100

/** 원본 뷰 하나의 재료. 속성 id 는 원본의 것이고 **사본의 열에 든 것만** 싣는다(밖의 것은 null). */
export type SourceView = {
  readonly name: string
  readonly type: PublicLayout
  /** 보이는 열의 차례 — 차트 · 지도는 비어 있다(사본에서는 모든 열을 보인다). */
  readonly columns: readonly { readonly id: string; readonly dateFormat?: DateFormat; readonly timeFormat?: TimeFormat }[]
  readonly cardSize: GallerySize
  readonly cardAspect: GalleryAspect
  /** 표의 세로 구분선을 끈 뷰(VL-1). */
  readonly verticalLines?: false
  readonly cover: { readonly cover: GalleryCover; readonly propertyId: string | null } | null
  /** 보드 · 차트의 묶기. */
  readonly group: GroupBy | null
  /** 달력 · 타임라인. */
  readonly date: {
    readonly propertyId: string | null
    readonly weekStart: CalendarWeekStart
    readonly showWeekends: boolean
    readonly zoom: TimelineZoom
    readonly colorBy: string | null
  } | null
  readonly chart: { readonly layout: ChartLayout; readonly calculation: { readonly propertyId: string; readonly function: string } | null } | null
  readonly map: { readonly propertyId: string | null; readonly height: number } | null
}

/** 달력이 그리는 행 — 달 밖 · 숨긴 주말에만 걸친 일정은 화면에 없다. */
function calendarRows(table: PublicTable): readonly PublicRow[] {
  const win = table.window!
  const events = table.rows.flatMap((r) => (r.span === null ? [] : [{ id: r.id, start: r.span.start, end: r.span.end }]))
  const month = win.month ?? win.from.slice(0, 7)
  const shown = new Set(monthCells(month, win.weekStart, win.showWeekends, events).flat().flatMap((cell) => cell.ids))
  return table.rows.filter((r) => shown.has(r.id))
}

/** 이 탭의 화면에 서는 행(상한 전). */
function visibleRows(table: PublicTable): readonly PublicRow[] {
  if (table.layout === 'chart' || table.layout === 'map') return []
  if (table.layout === 'board' && table.board !== null) {
    const standing = new Set(buildBoardColumns(table.board.spec, table.rows, (row) => row.groupKey ?? '').flatMap((c) => c.rows.map((r) => r.id)))
    return table.rows.filter((r) => standing.has(r.id))
  }
  return table.layout === 'calendar' && table.window !== null ? calendarRows(table) : table.rows
}

/** 탭마다 옮길 행과, 잘린 것이 있는가. */
export function shownRowsOf(table: PublicTable): { readonly rows: readonly PublicRow[]; readonly truncated: boolean } {
  if (table.layout === 'chart' || table.layout === 'map') return { rows: [], truncated: false }
  const rows = visibleRows(table)
  return { rows: rows.slice(0, COPY_ROWS_PER_TAB), truncated: table.truncated || rows.length > COPY_ROWS_PER_TAB }
}

/** 탭들에 보이는 열의 합 — 첫 탭의 차례, 그다음 탭의 새 열. 검증 배지는 사람의 행위라 옮기지 않는다. */
export function mergeCopyColumns(tables: readonly PublicTable[]): PublicColumn[] {
  const seen = new Set<string>()
  return tables.flatMap((table) =>
    table.columns.filter((column) => {
      if (column.type === 'verification' || seen.has(column.id)) return false
      seen.add(column.id)
      return true
    }),
  )
}

/**
 * 좌표를 아는 칸이 하나도 없는 장소 열은 이름을 담은 글 열로 만든다 — 공개 표는 이름만 싣고 좌표는 지도 탭의 핀만 안다. 장소로 두고 좌표를
 * 지어내면 사본의 지도에 엉뚱한 핀이 선다.
 */
export function placesAsText(columns: readonly PublicColumn[], pinned: ReadonlySet<string>): PublicColumn[] {
  return columns.map((c) => (c.type === 'place' && !pinned.has(c.id) ? { ...c, type: 'rich_text' } : c))
}

const placeNameOf = (value: Record<string, unknown>): string => {
  const name = (value.place as { name?: unknown } | null | undefined)?.name
  return typeof name === 'string' ? name : ''
}

type CellShape = { select?: { id?: unknown } | null; status?: { id?: unknown } | null; multi_select?: readonly { id?: unknown }[] }

function optionIdsOfCell(cell: unknown): string[] {
  const c = (cell ?? {}) as CellShape
  return [c.select, c.status, ...(Array.isArray(c.multi_select) ? c.multi_select : [])].flatMap((ref) => (typeof ref?.id === 'string' ? [ref.id] : []))
}

/** 화면에 이름이 서는 옵션 — 옮긴 행의 칸과, 행이 하나라도 있는 보드의 열 머리. */
export function shownOptionIds(tables: readonly PublicTable[], cells: readonly Readonly<Record<string, unknown>>[]): Set<string> {
  const ids = new Set(cells.flatMap((row) => Object.values(row).flatMap(optionIdsOfCell)))
  for (const table of tables) {
    if (table.layout !== 'board' || table.board === null || table.rows.length === 0) continue
    for (const column of buildBoardColumns(table.board.spec, table.rows, (row) => row.groupKey ?? '')) ids.add(column.key)
  }
  return ids
}

export type CopyViewPlan = {
  readonly name: string
  readonly type: PublicLayout
  /** 보이는 열(원본 id)과 차례. */
  readonly columns: SourceView['columns']
  readonly group: GroupBy | null
  /** `view.configuration` — 속성 id 는 원본의 것. */
  readonly configuration: Record<string, unknown>
}

const FALLBACK_NAME: Readonly<Record<PublicLayout, string>> = {
  table: '표', board: '보드', list: '목록', gallery: '갤러리', calendar: '캘린더', timeline: '타임라인', chart: '차트', map: '지도',
}

const GROUP_TYPES: ReadonlySet<string> = new Set(['select', 'status', 'checkbox', 'date', 'number', 'rich_text', 'multi_select'])

/** 탭마다 뷰 하나 — `columnTypes` 는 사본에 만드는 속성(원본 id → 타입). 하나도 안 남으면 표 뷰 하나. */
export function planViews(views: readonly SourceView[], columnTypes: ReadonlyMap<string, string>): CopyViewPlan[] {
  const all = [...columnTypes.keys()].map((id) => ({ id }))
  const has = (id: string | null | undefined, ...types: string[]): id is string => id != null && columnTypes.has(id) && (types.length === 0 || types.includes(columnTypes.get(id)!))
  // 뷰 설정마다 저장 타입으로 `satisfies` — 늘 있어야 하는 키가 빠지면 CHECK(`ck_view_*_layout`)이 복제를 통째로 막는다
  const out = views.flatMap((view): CopyViewPlan[] => {
    const columns = view.columns.filter((c) => columnTypes.has(c.id))
    const base = { name: view.name === '' ? FALLBACK_NAME[view.type] : view.name, columns: columns.length === 0 ? all : columns }
    const plain = (type: PublicLayout, configuration: Record<string, unknown> = {}, group: GroupBy | null = null): CopyViewPlan[] => [{ ...base, type, group, configuration }]
    switch (view.type) {
      case 'board':
        return view.group !== null && has(view.group.property_id) ? plain('board', {}, view.group) : plain('table')
      case 'gallery': {
        const cover = view.cover?.cover ?? 'page_content'
        const property = view.cover?.propertyId ?? null
        const gallery: Pick<GalleryLayout, 'cover' | 'cover_property_id'> =
          cover === 'property'
            ? has(property, 'files') ? { cover, cover_property_id: property } : { cover: 'none' }
            : { cover }
        return plain('gallery', { gallery: { ...gallery, cover_size: view.cardSize, cover_aspect: view.cardAspect } satisfies GalleryLayout })
      }
      case 'calendar': {
        const date = view.date
        return date !== null && has(date.propertyId, 'date')
          ? plain('calendar', { calendar: { date_property_id: date.propertyId, view_range: 'month', week_start: date.weekStart, show_weekends: date.showWeekends } satisfies CalendarLayout })
          : plain('table')
      }
      case 'timeline': {
        const date = view.date
        return date !== null && has(date.propertyId, 'date')
          ? plain('timeline', {
              timeline: {
                date_property_id: date.propertyId,
                zoom: date.zoom,
                // 공개 화면은 왼쪽 표를 접는 설정을 보이지 않는다 — 기본값
                show_table: DEFAULT_TIMELINE_SHOW_TABLE,
                ...(has(date.colorBy, 'select', 'status') ? { color_by: date.colorBy } : {}),
              } satisfies TimelineLayout,
            })
          : plain('table')
      }
      case 'chart': {
        const chart = view.chart
        if (chart === null) return []
        const calc = chart.calculation
        if (calc !== null && !has(calc.propertyId)) return []
        const calculation = calc === null ? null : { property_id: calc.propertyId, function: calc.function }
        let group = view.group !== null && has(view.group.property_id) ? view.group : null
        if (group === null) {
          if (chart.layout.kind !== 'number') return []
          // 숫자 차트는 묶지 않는다 — 계산을 담을 자리(`group_by`)에 아무 묶는 속성이나 둔다
          const any = [...columnTypes].find(([, type]) => GROUP_TYPES.has(type))?.[0]
          if (calculation !== null && any === undefined) return []
          group = any === undefined ? null : { property_id: any }
        }
        const { x_axis_name, y_axis_name, ...layout } = chart.layout
        return plain(
          'chart',
          { chart: { ...layout, ...(x_axis_name === null ? {} : { x_axis_name }), ...(y_axis_name === null ? {} : { y_axis_name }) } satisfies Partial<ChartLayout> },
          group === null ? null : ({ ...group, ...(calculation === null ? {} : { calculation }) } as GroupBy),
        )
      }
      case 'map':
        return view.map !== null && has(view.map.propertyId, 'place') ? plain('map', { map: { map_by: view.map.propertyId, height: view.map.height } satisfies MapLayout }) : []
      default:
        return plain(view.type, view.verticalLines === false ? ({ show_vertical_lines: false } satisfies VerticalLinesConfig) : {})
    }
  })
  return out.length > 0 ? out : [{ name: FALLBACK_NAME.table, type: 'table', columns: all, group: null, configuration: {} }]
}

export type OptionPlan = { readonly id: string; readonly name: string; readonly color: string }

/** 속성마다 원본 옵션 id → 새 옵션 — 이름 · 색 · 차례 그대로(화면에 서는 것만 남긴 열을 받는다). */
export function planOptions(columns: readonly PublicColumn[]): Map<string, Map<string, OptionPlan>> {
  return new Map(
    columns
      .filter((c) => c.type === 'select' || c.type === 'status' || c.type === 'multi_select')
      .map((c) => [c.id, new Map(c.options.map((o) => [o.id, { id: randomUUID(), name: o.name, color: o.color }]))]),
  )
}

/**
 * 묶기의 저장값 — 속성 id · 옵션 id 를 사본의 것으로. 숨긴 그룹의 키는 옵션 · 체크박스만 옮긴다(날짜 · 숫자 · 글의 키는 **값 그 자체**라
 * 남기지 않는다). 계산은 차트만 둔다(보드의 머리 계산은 공개 화면에 없다).
 */
export function remapGroup(
  group: GroupBy,
  columnType: string,
  keepCalculation: boolean,
  properties: ReadonlyMap<string, string>,
  options: ReadonlyMap<string, OptionPlan> | undefined,
): GroupBy {
  const hidden = (group.hidden ?? []).flatMap((key) => {
    if (columnType === 'checkbox') return [key]
    if (columnType !== 'select' && columnType !== 'status' && columnType !== 'multi_select') return []
    if (key === '') return [key]
    const copy = options?.get(key)
    return copy === undefined ? [] : [copy.id]
  })
  const calc = group.calculation
  return {
    property_id: properties.get(group.property_id)!,
    ...(hidden.length > 0 ? { hidden } : {}),
    ...(group.hide_empty ? { hide_empty: true } : {}),
    ...(group.date_unit === undefined ? {} : { date_unit: group.date_unit }),
    ...(group.week_start === undefined ? {} : { week_start: group.week_start }),
    ...(group.number_size === undefined ? {} : { number_size: group.number_size }),
    ...(group.text_by === undefined ? {} : { text_by: group.text_by }),
    ...(group.sort === 'descending' ? { sort: group.sort } : {}),
    ...(keepCalculation && calc != null ? { calculation: { property_id: properties.get(calc.property_id)!, function: calc.function } } : {}),
  }
}

export type CellContext = {
  readonly options: ReadonlyMap<string, OptionPlan> | undefined
  readonly remapRuns: (runs: unknown) => RichTextRun[]
  /** 원본 워크스페이스의 id 가 들지 않은 바깥 주소인가. */
  readonly portable: (url: string) => boolean
  /** 옮긴 파일(카드 미리보기로 열린 것) — 없으면 칸을 비운다. */
  readonly files: readonly { readonly id: string; readonly name: string }[]
  /** 지도 탭의 핀이 준 좌표 — 표의 장소 칸은 이름만 싣는다. 모르면 장소 칸을 비운다. */
  readonly pin: { readonly lat: number; readonly lng: number } | null
}

/**
 * 파일 칸 — 바깥 링크(EF-1)는 그대로 · 올린 파일은 옮긴 것만. 공개 값의 올린 파일은 이름뿐이라, 옮긴 카드의 첫 이미지는 그림 이름의 첫 자리
 * (없으면 첫 올린 파일 자리)에 끼운다 — 링크와의 차례를 지키려는 것이다.
 */
function copyFiles(shown: unknown, context: CellContext): FileRef[] {
  const entries = (Array.isArray(shown) ? shown : []) as readonly ({ name?: unknown; url?: unknown } | null)[]
  const uploaded = entries.flatMap((f, i) => (f !== null && f.url === undefined && typeof f.name === 'string' ? [{ i, name: f.name }] : []))
  const at = (uploaded.find((f) => isImageName(f.name)) ?? uploaded[0])?.i
  const copies: FileRef[] = context.files.map(({ id, name }) => ({ id, name }))
  const out = entries.flatMap((f, i): FileRef[] => {
    if (i === at) return copies
    const { name, url } = f ?? {}
    return typeof name === 'string' && isFileLinkUrl(url) && context.portable(url) ? [{ url, name }] : []
  })
  return at === undefined ? [...out, ...copies] : out
}

/** 공개 칸 값 → 저장할 값. 아는 칸만 새로 짓는다(없으면 null). 값을 새로 매기는 타입(시각 · ID)은 칸이 없다. */
export function copyCell(column: PublicColumn, raw: unknown, context: CellContext): CellValue | null {
  if (column.type === 'files') {
    const files = copyFiles((raw as { files?: unknown } | null)?.files, context)
    return files.length === 0 ? null : { type: 'files', files }
  }
  const value = (raw ?? null) as Record<string, unknown> | null
  if (value === null) return null
  const option = (ref: unknown): { id: string } | null => {
    const id = (ref as { id?: unknown } | null | undefined)?.id
    const copy = typeof id === 'string' ? context.options?.get(id) : undefined
    return copy === undefined ? null : { id: copy.id }
  }
  switch (column.type) {
    case 'rich_text': {
      // 장소에서 온 글 열(`placesAsText`)의 칸은 이름이다
      const runs = value.type === 'place' ? [placeNameOf(value)].filter((name) => name !== '').map((name) => textRun(name)) : context.remapRuns(value.rich_text)
      return runs.length === 0 ? null : { type: 'rich_text', rich_text: runs }
    }
    case 'number':
      return typeof value.number === 'number' && Number.isFinite(value.number) ? { type: 'number', number: value.number } : null
    case 'select': {
      const ref = option(value.select)
      return ref === null ? null : { type: 'select', select: ref }
    }
    case 'status': {
      const ref = option(value.status)
      return ref === null ? null : { type: 'status', status: ref }
    }
    case 'multi_select': {
      const refs = (Array.isArray(value.multi_select) ? value.multi_select : []).flatMap((r) => option(r) ?? [])
      return refs.length === 0 ? null : { type: 'multi_select', multi_select: refs }
    }
    case 'url':
      return typeof value.url === 'string' && value.url !== '' && context.portable(value.url) ? { type: 'url', url: value.url } : null
    case 'email':
      return typeof value.email === 'string' && value.email !== '' ? { type: 'email', email: value.email } : null
    case 'phone_number':
      return typeof value.phone_number === 'string' && value.phone_number !== '' ? { type: 'phone_number', phone_number: value.phone_number } : null
    case 'checkbox':
      return value.checkbox === true ? { type: 'checkbox', checkbox: true } : null
    case 'date': {
      const date = value.date as { start?: unknown; end?: unknown; time_zone?: unknown } | null | undefined
      if (typeof date?.start !== 'string') return null
      return {
        type: 'date',
        date: {
          start: date.start,
          ...(typeof date.end === 'string' ? { end: date.end } : {}),
          ...(typeof date.time_zone === 'string' ? { time_zone: date.time_zone } : {}),
        },
      }
    }
    case 'place': {
      const name = placeNameOf(value)
      return name !== '' && context.pin !== null ? { type: 'place', place: { name, address: '', lat: context.pin.lat, lng: context.pin.lng } } : null
    }
    default:
      return null
  }
}

/** 이름을 글로 푼 제목이 상한을 넘을 수 있다. */
export function fitTitle(runs: readonly RichTextRun[]): readonly RichTextRun[] {
  const plain = toPlainText(runs)
  return plain.length > MAX_TITLE_LENGTH ? [textRun(plain.slice(0, MAX_TITLE_LENGTH))] : runs
}
