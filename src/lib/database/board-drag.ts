/**
 * 보드 드래그의 규칙 — 보드 4b조각 (F-04-03 Board, DOM 없음)
 *
 * 정본: 04-database-views.md F-04-03 (드롭 = 셀 값 + 순서) · F-04-11 (그룹 키)
 *
 * 화면(`database-board.tsx`)이 하는 일은 ① 포인터 좌표를 받고 ② 열 · 카드의 사각형을 재고 ③ 그리는 것뿐이다.
 * **어디에 놓이는가 · 상태가 어떻게 바뀌는가 · 되돌리려면 어디로 보내는가**는 여기서 정하고 DOM 없이 검사한다
 * (`lib/editor/block-handle.ts` 와 같은 나눔).
 *
 * ──────────────────────────────────────────────────────────────────────
 * dnd-kit 을 쓰지 않는다 (HANDOFF §3.2-28)
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-04-03 의 현실적 대안은 dnd-kit(MIT)이다. 쓰지 않은 이유: 이 보드의 드래그는 **카드 하나를 한 열의 한 자리로**
 * 옮기는 것뿐이고, 그 자리는 서버가 준 `key` 와 "이 카드 앞"(`beforeRowId`) 두 값으로 끝난다. dnd-kit 의 sortable 은
 * 끄는 동안 항목을 컨테이너 사이로 옮겨 가며 로컬 배열을 재정렬하는 모델이라, "순서의 정본은 서버(`row_position`)
 * 이고 화면은 드롭 한 번에 요청 하나"인 우리 모델과 어긋난다(§3.3-148). 블록 드래그도 같은 이유로 직접 만들었다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 드롭 자리 = (열, 이 카드 앞)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 열은 포인터 x 에 **가장 가까운** 열이다 — 열 사이 틈이나 보드 밖에서도 드롭이 된다(끌고 있는 동안 포인터가
 * 잠깐 벗어나도 자리가 사라지지 않는다). 열 안 자리는 카드 **중앙선** 기준이다: 중앙선보다 위면 그 카드 앞.
 * 끌고 있는 카드는 후보에서 뺀다 — 안 그러면 한 칸 아래로 옮기는 드롭이 "자기 앞"으로 계산되어 제자리다.
 *
 * **제자리 드롭은 null 이다.** 같은 열에서 원래 뒤 카드 앞에 놓는 것은 아무것도 바꾸지 않는데 요청을 보내면 서버가
 * 자리를 다시 쓰고(자리 없는 행들에 자리가 생긴다) 헛된 왕복이 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 정렬이 걸린 보드는 열 사이 이동만이다 (§3.3-149)
 * ──────────────────────────────────────────────────────────────────────
 *
 * `manualOrder: false` 면 열 안 자리는 정렬이 정하므로 `beforeRowId` 는 늘 null 이고, 같은 열로의 드롭은 null
 * (아무 일도 없다)이다. 서버도 그때는 자리를 쓰지 않는다 — 화면은 옮긴 카드를 일단 열 끝에 두고, 그 열을 다시 읽는다.
 */

import type { RowCell } from './row.ts'
import { reorderMany, staysPut } from './row-drag.ts'
import { STATUS_GROUP_LABEL, optionValue, type GroupableType, type SelectOption, type StatusGroupKind } from './property-types.ts'
import { DEFAULT_DATE_UNIT, dateGroupLabel, relativeDayOf, type DateUnit } from './date-group.ts'
import { formatDateAs, type DateFormat } from './date-format.ts'
import { DEFAULT_NUMBER_SIZE, numberGroupLabel } from './number-group.ts'
import type { NumberFormat } from './number-format.ts'
import { DEFAULT_TEXT_MODE, textGroupLabel, type TextMode } from './text-group.ts'
import { textRun } from '../contracts/rich-text.ts'

// ── 좌표 ──────────────────────────────────────────────────────────────

export type CardBox = {
  readonly id: string
  readonly top: number
  readonly bottom: number
}

export type ColumnBox = {
  readonly key: string
  readonly left: number
  readonly right: number
  /** 화면 순서(위 → 아래). */
  readonly cards: readonly CardBox[]
}

export type Dragging = {
  readonly id: string
  readonly fromKey: string
  /** 함께 끄는 카드(MR-3) — 화면의 차례 · 잡은 것을 포함한다. 없으면 잡은 것 하나. */
  readonly moving?: readonly string[]
}

export type DropTarget = {
  readonly key: string
  /** 이 카드 앞에 놓는다. null 이면 열의 맨 뒤. 서버의 `MoveRowInput.beforeRowId` 와 같은 뜻. */
  readonly beforeRowId: string | null
}

/** 포인터 x 에 가장 가까운 열. 열 안이면 거리 0. 같은 거리면 앞의 열. */
function nearestColumn(columns: readonly ColumnBox[], x: number): ColumnBox | null {
  let best: ColumnBox | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const column of columns) {
    const distance = x < column.left ? column.left - x : x > column.right ? x - column.right : 0
    if (distance < bestDistance) {
      best = column
      bestDistance = distance
    }
  }
  return best
}

/**
 * 포인터가 가리키는 드롭 자리. 아무것도 바꾸지 않는 자리(제자리 · 정렬된 보드의 같은 열)는 null.
 */
export function resolveDrop(
  columns: readonly ColumnBox[],
  dragging: Dragging,
  x: number,
  y: number,
  manualOrder: boolean,
): DropTarget | null {
  const column = nearestColumn(columns, x)
  if (column === null) return null

  const moving = dragging.moving ?? [dragging.id]
  const ids = column.cards.map((card) => card.id)
  if (!manualOrder) {
    // 함께 끌 때 제 열이어도 다른 열의 카드가 섞여 있으면 모으는 것이다
    return column.key === dragging.fromKey && moving.every((id) => ids.includes(id)) ? null : { key: column.key, beforeRowId: null }
  }

  const next = column.cards.find((card) => !moving.includes(card.id) && y < (card.top + card.bottom) / 2)
  const beforeRowId = next === undefined ? null : next.id

  if (column.key === dragging.fromKey && staysPut(ids, moving, beforeRowId)) return null
  return { key: column.key, beforeRowId }
}

// ── 상태 ──────────────────────────────────────────────────────────────

export type BoardColumn<Row extends { readonly id: string }> = {
  readonly key: string
  readonly rows: readonly Row[]
  /** 필터를 지난 행 수. 불러온 행 수와 다를 수 있다("더 보기"). */
  readonly count: number
}

export type MoveResult<Column> = {
  readonly columns: readonly Column[]
  /** 이 자리로 다시 옮기면 원래대로다 — 요청이 거부됐을 때 되돌리는 곳. */
  readonly undo: DropTarget
}

/**
 * 카드를 자리로 옮긴 새 상태. 행이 없거나 열이 없으면 null. `beforeRowId` 가 열에 없으면(그사이 사라졌다) 맨 뒤.
 *
 * 카운트도 함께 옮긴다 — 헤더의 숫자가 카드 수와 어긋나면 사용자는 "더 보기"가 남았다고 읽는다.
 */
export function moveCard<Row extends { readonly id: string }, Column extends BoardColumn<Row>>(
  columns: readonly Column[],
  rowId: string,
  target: DropTarget,
  fromKey?: string,
): MoveResult<Column> | null {
  // 다중 선택(PT-1b)은 한 카드가 여러 열에 서므로 끈 열을 알려 준다 — 없으면 처음 만나는 열
  const from = columns.find((column) => (fromKey === undefined || column.key === fromKey) && column.rows.some((row) => row.id === rowId))
  const to = columns.find((column) => column.key === target.key)
  if (from === undefined || to === undefined) return null

  const at = from.rows.findIndex((row) => row.id === rowId)
  const undo: DropTarget = { key: from.key, beforeRowId: from.rows[at + 1]?.id ?? null }
  // 한 장은 여러 장의 길이 1 이다(MR-3) — 끈 열만 비우는 규칙은 값이 하나인 속성에서도 같다(그 행은 끈 열에만 선다)
  return { columns: moveCards(columns, [from.rows[at]!], target, from.key), undo }
}

/**
 * 다중 선택 · 사람으로 묶은 화면에서 **놓을 열에 서게 되는** 행(MR-3). 값 없음 열(`''`)로는 남는 값이 없는 것만 간다 — 끈 열(또는 값 없음)에
 * 서 있고 다른 값 열에는 없는 행. 그 밖의 열 · 값이 하나인 속성(`from` null)은 모두.
 */
export function enteringRows<Row extends { readonly id: string }>(
  columns: readonly { readonly key: string; readonly rows: readonly Row[] }[],
  rows: readonly Row[],
  to: string,
  from: string | null,
): readonly Row[] {
  if (to !== '' || from === null) return rows
  const stands = (key: string, id: string) => columns.some((c) => c.key === key && c.rows.some((r) => r.id === id))
  return rows.filter(
    (row) =>
      (stands(from, row.id) || stands('', row.id)) && !columns.some((c) => c.key !== from && c.key !== '' && c.rows.some((r) => r.id === row.id)),
  )
}

/**
 * 여러 카드를 (화면의 차례 `rows`) 놓을 열의 `beforeRowId` 앞에 — 표 · 갤러리의 덩이도 이것을 쓴다(열 하나짜리).
 *
 * `from` 은 다중 선택의 **끈 열**이다: 그 열(과 값 없음 열)에서만 빠지고 다른 열의 같은 카드는 남는다. null 이면 값이 하나인 속성이라 놓을 열
 * 밖의 모든 열에서 빠진다. 카드 수도 함께 옮긴다. 바뀌지 않은 열은 **같은 객체**다.
 */
export function moveCards<Row extends { readonly id: string }, Column extends BoardColumn<Row>>(
  columns: readonly Column[],
  rows: readonly Row[],
  target: DropTarget,
  from: string | null,
  entering: readonly Row[] = enteringRows(columns, rows, target.key, from),
): readonly Column[] {
  return columns.map((column): Column => {
    if (column.key !== target.key) {
      return from === null || column.key === from || column.key === '' ? dropCards(column, rows) : column
    }
    const next = reorderMany(column.rows, entering, target.beforeRowId)
    return next === column.rows ? column : { ...column, rows: next, count: column.count + next.length - column.rows.length }
  })
}

/** 열에서 이 카드들을 뺀다 — 카드 수도. 하나도 없으면 같은 객체. */
export function dropCards<Row extends { readonly id: string }, Column extends BoardColumn<Row>>(column: Column, rows: readonly { readonly id: string }[]): Column {
  const gone = new Set(rows.map((r) => r.id))
  const kept = column.rows.filter((r) => !gone.has(r.id))
  return kept.length === column.rows.length ? column : { ...column, rows: kept, count: column.count - (column.rows.length - kept.length) }
}

/**
 * 다중 선택 카드를 `from` 열에서 `to` 열로 끈 새 값(PT-1b · F-04-11) — 끈 열의 옵션을 빼고 놓은 열의 옵션을 끝에 더한다. 다른 값과 그 차례는
 * 지킨다 · 놓은 열이 이미 있으면 빼기만 · `''`(값 없음)에서 끌면 빼지 않고 `''` 으로 끌면 더하지 않는다.
 */
export function movedMultiSelect(current: readonly { readonly id: string }[], from: string, to: string): { id: string }[] {
  const kept = current.filter((o) => o.id !== from || from === '')
  const has = kept.some((o) => o.id === to)
  return to === '' || has ? kept.map((o) => ({ id: o.id })) : [...kept.map((o) => ({ id: o.id })), { id: to }]
}

// ── 끌지 않고 옮기기 ──────────────────────────────────────────────────

export type MoveChoices = {
  /** 다른 열마다 그 열의 맨 뒤 — 화면의 열 순서대로. */
  readonly others: readonly { readonly key: string; readonly target: DropTarget }[]
  /** 같은 열에서 한 칸 위 — 수동 순서이고 맨 위가 아닐 때만. */
  readonly up: DropTarget | null
  /** 같은 열에서 한 칸 아래 — 수동 순서이고 맨 아래가 아닐 때만. */
  readonly down: DropTarget | null
}

/**
 * 끌지 않고 옮길 자리 — 카드의 "옮기기" 메뉴가 고른다(10m-2 · WCAG 2.5.7 끌기 동작의 대안 · 2.1.1 키보드 · F-04-03). 끌기와 같은
 * 자리(`DropTarget`)라 같은 요청 · 같은 낙관적 갱신(`moveCard`)으로 간다.
 *
 * ① 다른 열마다 그 열의 맨 뒤. 정렬된 보드는 정렬이 자리를 정한다(끌기와 같다 — 머리말)
 * ② 수동 순서면 같은 열의 위 · 아래 한 칸. 아래로는 "다음 카드의 다음 카드 앞"이다 — 그것이 없으면 맨 뒤. 다만 **불러온 카드의 끝인데
 *    더 남았으면**("더 보기") 아래로는 없다 — 그 다음 카드를 모르니 맨 뒤로 보내면 한 칸이 아니라 열 끝까지 간다
 *
 * `columns` 는 화면에 선 열(숨긴 그룹은 뺀다)이다. 카드가 없으면 null.
 */
export function moveChoices<Row extends { readonly id: string }, Column extends BoardColumn<Row>>(
  columns: readonly Column[],
  rowId: string,
  manualOrder: boolean,
  fromKey?: string,
): MoveChoices | null {
  const from = columns.find((column) => (fromKey === undefined || column.key === fromKey) && column.rows.some((row) => row.id === rowId))
  if (from === undefined) return null
  const others = columns.filter((c) => c.key !== from.key).map((c) => ({ key: c.key, target: { key: c.key, beforeRowId: null } }))
  if (!manualOrder) return { others, up: null, down: null }
  const at = from.rows.findIndex((row) => row.id === rowId)
  const up = at > 0 ? { key: from.key, beforeRowId: from.rows[at - 1].id } : null
  const loadedAll = from.count <= from.rows.length
  const down =
    at + 2 < from.rows.length
      ? { key: from.key, beforeRowId: from.rows[at + 2].id }
      : at + 1 < from.rows.length && loadedAll
        ? { key: from.key, beforeRowId: null }
        : null
  return { others, up, down }
}

// ── 새 카드 · 이름 ────────────────────────────────────────────────────

/**
 * 열의 `+` 가 미리 채우는 셀(F-04-03: "그 그룹 값이 미리 채워진 새 카드"). `''` 그룹은 값이 없는 것이 곧 그 그룹이다.
 */
export function prefillCells(propertyType: GroupableType, propertyId: string, key: string): RowCell[] {
  if (propertyType === 'checkbox') {
    return [{ propertyId, value: { type: 'checkbox', checkbox: key === 'true' } }]
  }
  // 날짜(B-1) — 그 버킷의 첫 날(키 그대로 · 날짜만). 값 없음 그룹은 안 보내는 것이 곧 빈 값이다
  if (propertyType === 'date') return key === '' ? [] : [{ propertyId, value: { type: 'date', date: { start: key } } }]
  // 숫자(B-2) — 그 구간의 아래 끝
  if (propertyType === 'number') return key === '' ? [] : [{ propertyId, value: { type: 'number', number: Number(key) } }]
  // 글(B-2b · 글 그대로) — 그 글. 첫 글자 열은 `fillKeyOf` 가 null 이라 여기 오지 않는다
  if (propertyType === 'rich_text') return key === '' ? [] : [{ propertyId, value: { type: 'rich_text', rich_text: [textRun(key)] } }]
  // status 는 새 행이 기본 옵션을 받는다(`row.ts` `defaultCells`). "상태 없음" 열의 `+` 는 빈 값을 **명시해** 보내야
  // 카드가 그 열에 남는다. select 는 기본값이 없어 안 보내는 것이 곧 빈 값이다.
  if (key === '') return propertyType === 'status' ? [{ propertyId, value: optionValue('status', null) }] : []
  // 다중 선택(PT-1b) — 그 옵션 하나가 미리 채워진다
  if (propertyType === 'multi_select') return [{ propertyId, value: { type: 'multi_select', multi_select: [{ id: key }] } }]
  return [{ propertyId, value: optionValue(propertyType, key) }]
}

/**
 * 열의 `+` 가 채울 키 — 범주 열(10n-27)이면 서버가 정한 옵션(`fillOptionId` — 없으면 null: 그 열에는 만들 수 없다), 그 밖은 열의 키.
 * 첫 글자로 묶은 열(B-2b)은 null — 첫 글자만 정할 수는 없다. null 이면 그 열에 만들지도, 다른 열에서 끌어 놓지도 못한다. 상대 날짜(B-3)는
 * 어제 · 오늘 · 내일 열만 그 날(서버가 쓴 오늘 `today` 로 셈한다) · 범위 열(지난 7일 …)은 null.
 */
export function fillKeyOf(
  group: {
    readonly key: string
    readonly statusGroup?: StatusGroupKind | null
    readonly fillOptionId?: string | null
  },
  bucket: { readonly textMode?: TextMode | null; readonly dateUnit?: DateUnit | null; readonly today?: string | null } = {},
): string | null {
  if (bucket.textMode === 'first') return null
  if (bucket.dateUnit === 'relative' && group.key !== '') return bucket.today ? relativeDayOf(group.key, bucket.today) : null
  if (group.statusGroup !== undefined && group.statusGroup !== null) return group.fillOptionId ?? null
  return group.key
}

/**
 * 열 머리의 이름. 노션의 "No Status" 자리. 범주 열(10n-27)은 그룹 이름. 날짜(B-1)는 그 단위의 버킷 이름(2026년 10월) · 숫자(B-2)는 구간
 * (20 ~ 30) — 버킷 설정(`bucket`)은 서버가 읽은 단위 · 크기다.
 */
export function groupLabel(
  propertyType: GroupableType,
  propertyName: string,
  group: { readonly key: string; readonly option: SelectOption | null; readonly statusGroup?: StatusGroupKind | null },
  bucket: {
    readonly dateUnit?: DateUnit | null
    readonly numberSize?: number | null
    readonly textMode?: TextMode | null
    readonly numberFormat?: NumberFormat
    /** 그 뷰의 날짜 형식(DF-2) — 단위가 "일" 일 때만 머리에 건다. 상대 형식은 `labelToday`(보는 사람의 오늘)가 있어야 — 없으면 `short`. */
    readonly dateFormat?: DateFormat
    readonly labelToday?: string | null
  } = {},
): string {
  if (propertyType === 'checkbox') return group.key === 'true' ? '체크됨' : '체크 안 됨'
  if (propertyType === 'date') {
    if (group.key === '') return `${propertyName} 없음`
    const unit = bucket.dateUnit ?? DEFAULT_DATE_UNIT
    return unit === 'day' && bucket.dateFormat !== undefined
      ? formatDateAs({ start: group.key }, { date: bucket.dateFormat, today: bucket.labelToday })
      : dateGroupLabel(group.key, unit)
  }
  if (propertyType === 'number') return group.key === '' ? `${propertyName} 없음` : numberGroupLabel(group.key, bucket.numberSize ?? DEFAULT_NUMBER_SIZE, bucket.numberFormat)
  if (propertyType === 'rich_text') return group.key === '' ? `${propertyName} 없음` : textGroupLabel(group.key, bucket.textMode ?? DEFAULT_TEXT_MODE)
  if (group.statusGroup !== undefined && group.statusGroup !== null) return STATUS_GROUP_LABEL[group.statusGroup]
  return group.option?.name ?? `${propertyName} 없음`
}
