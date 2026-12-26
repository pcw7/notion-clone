'use client'

/**
 * 캘린더 — DB 심화 2g-2조각 (F-04-06 Calendar view)
 *
 * 정본: 04-database-views.md F-04-06 · 00-canonical-data-model.md §3.6 [보강] 캘린더
 *
 * 한 달을 **일요일에 시작하는 6주**(`monthGrid`)로 그리고, 날짜 속성의 값으로 행을 막대로 놓는다. 여러 날에 걸친 값은 주마다 잘라 잇고
 * (`layoutWeek` — 줄 배치), 한 주에 줄이 넘치면 그 날짜 칸에 "+N" 을 단다. 칸에 놓는 날은 **칸 값의 날짜 글자**다(`cellDays` — 서버가 기간
 * 양끝을 넓혀 준 행을 여기서 다시 가른다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 보이는 달은 주소의 `m` 이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 이전 · 다음 · 오늘은 주소의 `m`(`YYYY-MM`)을 바꾸고(`router.replace`), 서버 렌더가 그 달의 격자 기간으로 행을 다시 읽는다 — 다시 마운트
 * 기준에 달이 있다. 검색(`q`)과 같은 자리다(2e-2 가 정한 것). "오늘"은 보는 사람의 날이다 — 서버가 아니라 브라우저가 정한다
 * (`useToday` — 서버 렌더에는 없고 붙은 뒤에 선다). 본문 안에서는(IB-5b) 페이지의 주소를 건드리지 않고 그 자리가 달 · 주를 든다
 * (`screen-router.ts` 의 `setPeriod`).
 *
 * 날짜 칸에 마우스를 올리면 "+" — 그 날이 채워진 새 행을 만들고 막대 자리에서 제목을 바로 받는다(표 · 보드 · 갤러리와 같은 규칙).
 * 날짜 없는 행은 달력에 없고 머리에 "날짜 없음 N개"로만 선다(04 *"달력에서 행이 조용히 사라지는 것이 가장 흔한 혼란"*).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 막대를 끌어 날짜를 옮긴다 (2g-3)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 막대를 잡은 날짜와 놓은 날짜 칸의 **차이만큼** 날짜 값을 옮긴다(`shiftDateValue` — 범위는 길이를 지키고 시각은 그대로). 4px 넘게 움직여야
 * 끌기다 — 그 전에 놓으면 막대의 링크(행 페이지)가 열린다. 끌고 놓은 뒤 따라오는 클릭은 삼킨다. 셀 쓰기 하나이고(`updateCell`) 화면이 먼저
 * 옮긴 뒤 거부되면 제자리로 되돌린다(04 *"낙관적 이동 → 서버 거절 시 원위치"*). 셀 값을 바꾸는 일이라 `edit_content` 다(04 *"카드
 * 드래그 · 리사이즈는 셀 값 변경이므로 허용 · 날짜 속성 변경은 차단 — 둘을 같은 권한으로 묶으면 안 된다"*). 링크의 기본 끌기(브라우저가
 * 주소를 끄는 것)는 막는다 — 그것이 시작되면 포인터 이벤트가 끊긴다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 카드에 보이는 속성 (CC-1)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 뷰의 보이는 속성을 뷰 순서로, 제목과 배치 기준 날짜 속성은 빼고, 값이 빈 것은 그리지 않는다(`badgeShown` — `CardBadges` 와 같은 판정이라
 * 세는 쪽과 그리는 쪽이 어긋나지 않는다). 한 줄에 배지 하나 · 긴 것은 줄임표. 월 보기는 카드마다 3줄 · 주 보기는 6줄까지이고 넘으면 마지막
 * 줄 끝에 "+N"(`cardLines`). 줄(lane)의 높이는 그 줄에 놓인 카드 중 가장 높은 것이다(`laneTops` — 어느 줄에 서는가는 `layoutWeek` 가 그대로
 * 정한다) — 속성이 하나도 안 보이면 모든 줄이 `CARD_LANE_PX` 라 예전 달력과 픽셀까지 같다. 막대를 끌어 날짜를 정하는 일은 날짜 칸의
 * 사각형으로 판정하므로(`measureDays`) 줄 높이를 상수로 계산하는 곳이 없다. 이름 · 값(관계 제목 · 사람 이름 · rollup · 수식)은 보드 · 갤러리와
 * 같은 훅 · 같은 서버 준비(`page.tsx`)다 — 보이는 속성에 그 종류가 없으면 읽지 않는다. 하루 목록(`DayOverflow`)과 "날짜 없음" 목록은 제목만이다.
 */

import { rowOpenHref } from '@/lib/database/open-pages'
import { todayIn } from '@/lib/database/date-group'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import Link from '@/app/link'
import { usePathname } from 'next/navigation'
import { useScreenHost, useScreenRouter as useRouter, type ScreenPeriod } from './screen-router'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { DatabaseAccess } from '@/lib/database/database'
import type { RowJson } from '@/lib/database/http'
import {
  CARD_LANE_PX,
  CARD_LINE_PX,
  CARD_MAX_LINES,
  cardLines,
  laneTops,
  cellDays,
  daysBetween,
  eventsOn,
  layoutWeek,
  monthGrid,
  resizeDateValue,
  shiftDateValue,
  shiftMonth,
  visibleDays,
  weekdayLabels,
  weekGrid,
  weekStartOf,
  weekTitle,
  addDays,
  type CalendarEvent,
  type CalendarWeekStart,
} from '@/lib/database/calendar'
import { cellText, parseDraft, readCell, sameValue } from '@/lib/database/cell-format'
import { PageIconView } from '../../page-icon-view'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { EDITED_OUT_OF_VIEW_NOTICE, MOVED_OUT_OF_VIEW_NOTICE } from '@/lib/database/out-of-view'
import { SearchEmpty } from './view-search'
import { useAdoptServerValue, useLiveServerRefresh } from './use-table-changes'
import { writtenVersions } from '@/lib/database/written-versions'
import { useRowReminders } from './use-row-reminders'
import { ReminderMark } from './reminder-bell'
import { AnchoredLayer, containsAcrossLayers } from '../../anchored-layer'
import { Highlighted } from './search-term'
import { CardBadges } from './card-badges'
import { useRelationLabels } from './use-relation-labels'
import { usePeopleNames } from './use-people-names'
import { useRollupValues } from './use-rollup-values'
import { useRowColors, type ServerRowColors } from './use-row-colors'
import type { RowColor } from '@/lib/database/row-color-rules'
import type { PeopleNames, RelationIcons, RelationLabels } from './cell-view'
import type { ViewColumn } from '@/lib/database/view'
import { EMPTY_ROLLUP_PAGE, type RollupPage } from '@/lib/database/rollup-functions'
import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import { shownBadgeColumns } from '@/lib/database/card-badge-shown'
import { showsCardEdit } from '@/lib/database/card-edit'
import { CardEditButton, useCardEdit } from './use-card-edit'

const UNTITLED = '제목 없음'
/** 한 주에 그리는 막대 줄 수. 넘치면 칸마다 "+N". */
const MAX_LANES = 3
/** 주 보기(C-5)는 한 줄이라 막대를 더 그린다. */
const WEEK_LANES = 8
/** 날짜 숫자 줄의 높이(px). 막대 한 줄 · 속성 한 줄의 높이는 `CARD_LANE_PX` · `CARD_LINE_PX`(`calendar.ts`). */
const HEAD_PX = 26
const LANE_PX = CARD_LANE_PX
/**
 * 속성 한 줄(`CARD_LINE_PX` 18px)에 맞춘 배지 — 칩의 보통 높이는 20px · 글자 14px 이고 여럿이면 다음 줄로 접힌다. 그대로 두면 위아래가 잘리고, 접힌
 * 칩은 두 줄의 가운데만 보인다. 여기서는 16px · 12px 로 낮추고 한 줄로 흐르게 한다(넘친 것은 줄 끝에서 잘린다). "+N" 은 이 칸 밖이라 늘 보인다.
 */
const LINE_BADGE =
  'flex min-w-0 flex-1 items-center overflow-hidden [&_.flex-wrap]:flex-nowrap [&_[data-testid=db-option-chip]]:h-4 [&_[data-testid=db-option-chip]]:text-xs [&_[data-testid=db-option-chip]]:leading-4 [&_[data-testid=db-person-chip]]:py-0 [&_[data-testid=db-relation-chip]]:py-0'

type Editing = { readonly rowId: string; readonly draft: string }

/** 이만큼 움직여야 끌기다. 그 전에 놓으면 클릭(행 페이지 열기)이다. */
const DRAG_THRESHOLD_PX = 4

type Drag = {
  readonly rowId: string
  /** 옮기기(2g-3) · 가장자리로 시작 · 끝 바꾸기(C-4). */
  readonly mode: 'move' | 'start' | 'end'
  /** 막대를 잡은 날짜 — 놓은 날짜와의 차이가 옮길 일수다. */
  readonly grabDay: string
  readonly startX: number
  readonly startY: number
  moved: boolean
  /** 끌기를 시작할 때 잰 날짜 칸들(끄는 동안 칸은 움직이지 않는다). */
  cells: { readonly day: string; readonly rect: DOMRect }[]
  target: string | null
}

const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

/** 보는 사람의 오늘(`YYYY-MM-DD` · 계정 설정 > 기기의 시간대 — LR-2). 서버 렌더에서는 null — 붙은 뒤에 선다(시간대가 서버와 다를 수 있다). */
function useToday(): string | null {
  const zone = useViewerTimeZone()
  return useSyncExternalStore(
    () => () => {},
    () => todayIn(zone),
    () => null,
  )
}

export function DatabaseCalendar(props: {
  workspaceId: string
  /** 이 뷰의 표 — 표 변경 알림(2k-3)을 구독한다. */
  dataSourceId: string
  viewId: string
  tableName: string
  /** 보이는 달(`YYYY-MM`). */
  month: string
  /** 보기 단위(C-5) — 주면 한 주(`week`)를 그린다. 없으면 달. */
  range?: 'month' | 'week'
  /** 주 보기의 그 주(첫 날 · 주소의 `w`). */
  week?: string
  /** 주의 시작 요일(C-3 · 뷰의 설정) — 없으면 일요일. */
  weekStart?: CalendarWeekStart
  /** 주말을 그리는가(C-3 · 뷰의 설정) — 없으면 그린다. */
  showWeekends?: boolean
  datePropertyId: string
  /** 그 날짜 속성의 이름 — 막대의 리마인더 종이 말한다(10n-77). 없으면 "날짜". */
  datePropertyName?: string
  /** 제목 컬럼 — 새 행의 제목을 받는다. */
  titlePropertyId: string | null
  rows: RowJson[]
  /** 뷰의 보이는 컬럼(CC-1) — 제목 · 날짜 속성을 뺀 것이 카드에 제목 아래로 선다. 없으면 속성은 그리지 않는다. */
  columns?: readonly ViewColumn[]
  /** 첫 화면의 relation 제목 · 아이콘 · 사람 이름 · rollup 값 · 수식 계획(보드 · 갤러리와 같은 길 — 보이는 속성에 그 종류가 있을 때만 읽는다). */
  relationLabels?: RelationLabels
  relationIcons?: RelationIcons
  peopleNames?: PeopleNames
  rollupValues?: RollupPage
  formulaPlan?: FormulaPlan | null
  undated: number
  truncated: boolean
  access: DatabaseAccess
  /** 조건부 색(RC-2) — 첫 화면의 색과 규칙의 열쇠. 규칙이 없으면 없다. */
  rowColors?: ServerRowColors
  search?: string | null
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250 · `use-table-changes.ts`). */
  /** 행을 여는 주소의 바탕(8n-1 · F-02-20) — 지금 데이터베이스 화면의 주소면 피크로, null 이면 행 화면으로(전체 페이지). */
  peekBase?: string | null
  renderedAt?: number
}) {
  const { workspaceId, viewId, tableName, month, datePropertyId, titlePropertyId, access } = props
  const router = useRouter()
  const host = useScreenHost()
  const pathname = usePathname()
  const today = useToday()
  const [rows, setRows] = useState<readonly RowJson[]>(props.rows)
  const [busyDay, setBusyDay] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 알릴 것 — 고치거나 옮긴 카드가 이 보기의 조건 밖이 되었을 때(10n-16). 오류가 아니므로 `error` 와 따로 둔다. */
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingRef = useRef<Editing | null>(null)
  const setEditing = (next: Editing | null) => {
    editingRef.current = next
    setEditingState(next)
  }
  const titleInputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLElement>(null)
  const dragRef = useRef<Drag | null>(null)
  /** 끌고 놓은 뒤 따라오는 클릭을 삼킨다(링크가 열리지 않게). */
  const swallowClick = useRef(false)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropDay, setDropDay] = useState<string | null>(null)
  // 표 변경 알림(2k-3 · F-04-24) — 다른 곳에서 바뀌면 서버 렌더(그 달의 격자)를 다시 부르고 새 막대를 받아들인다. 끌기 · 편집 · 만들기
  // 중이면 끝난 뒤에.
  // 날짜 쓰기를 보내는 동안도 바쁘다 — 그사이 온 서버 화면은 그 쓰기 전의 것일 수 있다(FX-21)
  const [pendingWrites, setPendingWrites] = useState(0)
  const calendarBusy = draggingId !== null || editing !== null || busyDay !== null || pendingWrites > 0
  useLiveServerRefresh(workspaceId, props.dataSourceId, calendarBusy, props.renderedAt)
  // 막대의 리마인더 종(10n-77) — 보드 · 갤러리와 같은 훅 · 서버가 다시 그릴 때마다(`renderedAt`) 다시 읽는다. 캘린더는 늘 날짜 속성이 있다
  const [reminders] = useRowReminders(workspaceId, props.dataSourceId, rows, true, props.renderedAt)
  // 조건부 색(RC-2) — 여러 주에 걸친 막대의 조각 · "+N" 목록도 행의 색을 함께 쓴다
  const rowColors = useRowColors(workspaceId, viewId, props.rowColors, rows)
  useAdoptServerValue(props.rows, calendarBusy, setRows, {
    writing: pendingWrites > 0 || busyDay !== null,
    outdated: (next) => writtenVersions.outdated(next),
    reread: () => router.refresh(),
  })
  // 카드의 속성(CC-1) — 보이는 컬럼에서 제목 · 배치 기준 날짜 속성을 뺀 것. 이름 · 값을 따라가는 훅은 보드 · 갤러리와 같은 것이고, 보이는 속성에
  // 그 종류가 없으면 읽지 않는다(훅이 컬럼의 종류를 본다 — 질의가 늘지 않는다)
  const badgeColumns = useMemo(
    () => (props.columns ?? []).filter((c) => c.type !== 'title' && c.propertyId !== datePropertyId),
    [props.columns, datePropertyId],
  )
  const { labels: relationLabels, icons: relationIcons } = useRelationLabels(
    workspaceId,
    props.relationLabels ?? {},
    props.relationIcons ?? {},
    rows,
    badgeColumns,
  )
  const { names: peopleNames } = usePeopleNames(workspaceId, props.peopleNames ?? {}, rows, badgeColumns)
  const serverRollups = props.rollupValues ?? EMPTY_ROLLUP_PAGE
  const { page: rollups, adopt: adoptRollups, refresh: refreshRollups } = useRollupValues(
    workspaceId,
    props.dataSourceId,
    serverRollups,
    rows,
    badgeColumns,
  )
  useAdoptServerValue(serverRollups, calendarBusy, adoptRollups)
  const formulas = useMemo(() => (props.formulaPlan ? formulaEvaluator(props.formulaPlan) : null), [props.formulaPlan])
  const formulaValues = useMemo(() => formulaValuesByRow(formulas, rows, badgeColumns), [formulas, rows, badgeColumns])
  /** 이 카드에 서는 배지의 컬럼들(뷰의 순서) — 그리기 전에 줄 수를 알아야 줄 높이를 정한다(`badgeShown` 은 `CardBadges` 와 같은 판정이다). */
  const shownOf = (row: RowJson): ViewColumn[] =>
    badgeColumns.length === 0
      ? []
      : shownBadgeColumns(row, badgeColumns, { relationLabels, rollups, formulaValues: formulaValues?.get(row.id), formulaErrors: formulas?.errors })
  // 카드에서 속성 고치기(DP-1) — 보드 · 갤러리와 같은 훅 · 같은 팝오버(레코드)다. 팝오버로 고치는 컬럼은 뷰의 보이는 컬럼에서 제목만 뺀 것이다(배치 기준
  // 날짜 속성도 든다 — 고치면 카드가 다른 칸 · 다른 달로 가고, 열린 행은 여기가 들고 있어 팝오버는 닫히지 않는다). 레코드에서 값이 바뀌면 카드가 바로 바뀐다
  const editColumns = useMemo(() => (props.columns ?? []).filter((c) => c.type !== 'title'), [props.columns])
  const cardEdit = useCardEdit({
    columns: editColumns,
    tableProps: {
      workspaceId,
      viewId,
      dataSourceId: props.dataSourceId,
      access,
      viewAccess: access,
      relationLabels,
      relationIcons,
      peopleNames,
      rollupValues: rollups,
      formulaPlan: props.formulaPlan,
      search: props.search ?? null,
    },
    onRowChange: (row) => {
      writtenVersions.note(row)
      const shown = rows.find((r) => r.id === row.id)
      // 서버가 준 행으로 갈아 끼운다 — 늦게 온(버전이 낮은) 응답은 버린다. 낙관적인 값 · 서버의 답 · 되돌림 모두 이 길이다
      setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
      // 버전이 그대로면 낙관적인 값이거나 되돌림이다 — 서버의 값은 아직 바뀌지 않았으니 묻지 않는다
      if (shown?.version === row.version) return
      if (badgeColumns.some((c) => c.type === 'rollup')) refreshRollups([row.id])
    },
    // 팝오버의 저장도 이 화면의 쓰기다(FX-22)
    onSaving: (delta) => setPendingWrites((n) => n + delta),
    onOutOfView: () => setNotice(EDITED_OUT_OF_VIEW_NOTICE),
    onLateFailure: (rowId, revert, message) => {
      setRows((current) => current.map((r) => (r.id === rowId ? revert(r) : r)))
      setError(message)
    },
  })
  const canEditCard = (row: RowJson): boolean => showsCardEdit({ canEditContent: access.canEditContent, locked: row.locked, columns: editColumns })
  useEffect(() => {
    if (editing !== null) titleInputRef.current?.focus()
  }, [editing?.rowId]) // eslint-disable-line react-hooks/exhaustive-deps -- 새 행이 설 때만 포커스를 준다

  // 주의 시작 요일 · 주말 숨기기(C-3) — 격자의 첫 칸과 그리는 칸 수
  const weekStart = props.weekStart ?? 'sunday'
  const showWeekends = props.showWeekends !== false
  const columnCount = showWeekends ? 7 : 5
  const columnsStyle = { gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }
  // 주 보기(C-5) — 보이는 기간이 한 주(주소의 `w`) · 달 보기는 6주(주소의 `m`)
  const isWeek = props.range === 'week'
  const grid = isWeek ? weekGrid(props.week ?? `${month}-01`, weekStart) : monthGrid(month, weekStart)
  const lanes = isWeek ? WEEK_LANES : MAX_LANES
  const events: CalendarEvent[] = []
  const rowById = new Map<string, RowJson>()
  for (const row of rows) {
    const days = cellDays(row.properties[datePropertyId])
    if (days === null) continue
    events.push({ id: row.id, start: days.start, end: days.end })
    rowById.set(row.id, row)
  }
  // 카드마다 서는 속성 배지(CC-1) — 월 보기 3줄 · 주 보기 6줄까지, 넘으면 마지막 줄 끝에 "+N"
  const lineCap = CARD_MAX_LINES[isWeek ? 'week' : 'month']
  const badgesOf = new Map<string, { columns: ViewColumn[]; more: number }>()
  for (const row of rowById.values()) {
    const shown = shownOf(row)
    const { lines, more } = cardLines(shown.length, lineCap)
    badgesOf.set(row.id, { columns: shown.slice(0, lines), more })
  }

  const goTo = (next: ScreenPeriod) => {
    if (host !== null) {
      host.setPeriod(next)
      return
    }
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) query.set(key, value)
    router.replace(`${pathname}?${query.toString()}`, { scroll: false })
  }
  const goMonth = (next: string) => goTo({ m: next })
  /** 주 보기(C-5)의 이동 — 주소의 `w`(그 주의 첫 날). */
  const goWeek = (next: string) => goTo({ w: weekStartOf(next, weekStart) })
  /** 한 칸 앞뒤로 — 본문 안에서는 답이 오기 전에 또 눌러도 **청한** 달 · 주에서 한 칸 더 간다(달력은 그동안 앞의 것을 보인다). */
  const step = (by: 1 | -1) => {
    const asked = host?.period()
    if (isWeek) goWeek(addDays(asked?.w ?? grid.from, by * 7))
    else goMonth(shiftMonth(asked?.m ?? month, by))
  }

  /** 그 날이 채워진 새 행 — 막대 자리에서 제목을 바로 받는다. */
  const addOn = async (day: string) => {
    if (busyDay !== null) return
    setBusyDay(day)
    setError(null)
    const result = await api.createRowFrom(workspaceId, viewId, {
      templateId: null,
      cells: [{ propertyId: datePropertyId, value: { type: 'date', date: { start: day } } }],
    })
    setBusyDay(null)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setRows((current) => [...current, result.value.row])
    if (access.canEditContent && titlePropertyId !== null) setEditing({ rowId: result.value.row.id, draft: '' })
  }

  const commitTitle = async () => {
    const e = editingRef.current
    if (e === null || titlePropertyId === null) return
    setEditing(null)
    const row = rows.find((r) => r.id === e.rowId)
    if (row === undefined) return
    const previous = readCell('title', row.properties[titlePropertyId])
    const parsed = parseDraft('title', e.draft, previous)
    if (!parsed.ok) {
      setError(parsed.message)
      return
    }
    if (sameValue(previous, parsed.value)) return
    const withValue = (r: RowJson, value: typeof parsed.value): RowJson => ({
      ...r,
      title: cellText(value),
      properties: { ...r.properties, [titlePropertyId]: value },
    })
    setRows((current) => current.map((r) => (r.id === e.rowId ? withValue(r, parsed.value) : r)))
    // 뷰를 실어 보낸다 — 고친 카드가 조건 밖이면 곧 빠지므로 그 까닭을 말한다(10n-16)
    const result = await api.updateCellInView(workspaceId, e.rowId, titlePropertyId, parsed.value, { id: viewId, search: props.search ?? null })
    if (!result.ok) {
      setRows((current) => current.map((r) => (r.id === e.rowId ? withValue(r, previous) : r)))
      setError(result.message)
      return
    }
    const saved = result.value.row
    writtenVersions.note(saved)
    if (result.value.inView === false) setNotice(EDITED_OUT_OF_VIEW_NOTICE)
    setRows((current) => current.map((r) => (r.id === saved.id && notOlder(saved.version, r.version) ? saved : r)))
  }

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void commitTitle()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setEditing(null)
    }
  }

  // ── 끌어 옮기기 (2g-3) ──────────────────────────────────────────────

  const measureDays = (): Drag['cells'] =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-testid="db-cal-day"]') ?? []).map((el) => ({
      day: el.dataset.day ?? '',
      rect: el.getBoundingClientRect(),
    }))
  const dayAt = (cells: Drag['cells'], x: number, y: number): string | null =>
    cells.find(({ rect }) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom)?.day ?? null

  /**
   * 막대를 누르면 **창에서** 움직임을 듣는다 — 막대에서 들으면 아래 줄로 끌 때 첫 움직임에 포인터가 막대 밖으로 나가 끌기가 시작되지 않는다
   * (검사가 잡았다). 포인터를 붙잡지(capture) 않는다 — 붙잡으면 움직이지 않고 놓아도 클릭이 링크가 아니라 막대로 가서 행 페이지가 열리지
   * 않는다(이것도 검사가 잡았다).
   */
  const onBarPointerDown = (row: RowJson, event: ReactPointerEvent<HTMLDivElement>) => {
    // 새로 누를 때마다 지운다 — 다른 칸에 놓은 끌기는 막대에 클릭을 남기지 않아 표시가 남고, 그대로면 다음 진짜 클릭을 삼킨다(검사가 잡았다).
    swallowClick.current = false
    if (!access.canEditContent || editingRef.current !== null || event.button !== 0) return
    const cells = measureDays()
    const grabDay = dayAt(cells, event.clientX, event.clientY)
    if (grabDay === null) return
    dragRef.current = { rowId: row.id, mode: 'move', grabDay, startX: event.clientX, startY: event.clientY, moved: false, cells, target: null }
    listenDrag()
  }

  /**
   * 막대의 가장자리 손잡이(C-4 · 정본 [보강] 캘린더 ⑧) — 끌어 놓은 날이 새 시작 · 끝이다. 막대의 끌기(옮기기)와 같은 창 듣기 · 같은 칸 재기.
   * 막대로 이벤트를 넘기지 않는다(옮기기가 시작되지 않게).
   */
  const onEdgePointerDown = (row: RowJson, edge: 'start' | 'end', event: ReactPointerEvent<HTMLSpanElement>) => {
    event.stopPropagation()
    swallowClick.current = false
    if (!access.canEditContent || editingRef.current !== null || event.button !== 0) return
    event.preventDefault()
    const cells = measureDays()
    const grabDay = dayAt(cells, event.clientX, event.clientY) ?? ''
    dragRef.current = { rowId: row.id, mode: edge, grabDay, startX: event.clientX, startY: event.clientY, moved: false, cells, target: null }
    listenDrag()
  }

  /** 누른 뒤 창에서 움직임을 듣는다 — 옮기기 · 가장자리가 같이 쓴다. */
  const listenDrag = () => {

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (d === null) return
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD_PX) return
        d.moved = true
        setDraggingId(d.rowId)
      }
      const target = dayAt(d.cells, e.clientX, e.clientY)
      if (target !== d.target) {
        d.target = target
        setDropDay(target)
      }
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
    const onUp = () => {
      stop()
      const d = endDrag()
      if (d === null || !d.moved) return
      swallowClick.current = true
      if (d.target === null) return
      if (d.mode !== 'move') {
        void resizeRow(d.rowId, d.mode, d.target)
        return
      }
      if (d.target === d.grabDay) return
      void moveRow(d.rowId, daysBetween(d.grabDay, d.target))
    }
    const onCancel = () => {
      stop()
      endDrag()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const endDrag = (): Drag | null => {
    const d = dragRef.current
    dragRef.current = null
    setDraggingId(null)
    setDropDay(null)
    return d
  }

  /**
   * 날짜 없는 행에 날짜를 준다(D-1 · 정본 [보강] 캘린더 ⑩) — "날짜 없음" 목록에서 날짜 칸으로 끌어 놓은 날. 셀 쓰기 하나(뷰를 실어 "조건 밖"
   * 판정) · 서버의 답(새 날짜의 행)을 달력에 더하고, 머리의 수 · 그 달의 행은 서버 렌더가 다시 센다.
   */
  const placeUndated = async (row: RowJson, day: string) => {
    setError(null)
    setNotice(null)
    const result = await api.updateCellInView(workspaceId, row.id, datePropertyId, { type: 'date', date: { start: day } }, { id: viewId, search: props.search ?? null })
    if (!result.ok) {
      setError(result.message)
      return
    }
    if (result.value.inView === false) setNotice(MOVED_OUT_OF_VIEW_NOTICE)
    const saved = result.value.row
    writtenVersions.note(saved)
    setRows((current) => [...current.filter((r) => r.id !== saved.id), saved])
    router.refresh()
  }

  /** 날짜 값을 며칠 옮긴다 — 먼저 옮기고, 거부되면 제자리로. */
  const moveRow = (rowId: string, days: number) => writeDate(rowId, (date) => shiftDateValue(date, days))

  /** 가장자리로 시작 · 끝을 바꾼다(C-4) — 바뀌지 않으면 쓰지 않는다. */
  const resizeRow = (rowId: string, edge: 'start' | 'end', day: string) => writeDate(rowId, (date) => resizeDateValue(date, edge, day))

  /** 날짜 칸 하나를 고친다 — 먼저 바꾸고, 거부되면 제자리로(옮기기 · 가장자리가 같이 쓴다). */
  const writeDate = async (
    rowId: string,
    next: (date: { start: string; end?: string | null }) => { start: string; end?: string } | null,
  ) => {
    const row = rows.find((r) => r.id === rowId)
    const before = row?.properties[datePropertyId] as { type: 'date'; date: { start: string; end?: string | null } } | undefined
    if (row === undefined || before?.type !== 'date' || typeof before.date?.start !== 'string') return
    const date = next(before.date)
    if (date === null) return
    const after = { type: 'date' as const, date }
    const put = (value: unknown) =>
      setRows((current) => current.map((r) => (r.id === rowId ? { ...r, properties: { ...r.properties, [datePropertyId]: value } } : r)))
    setError(null)
    setNotice(null)
    put(after)
    // 뷰를 실어 보낸다 — 필터에 걸리는 날짜로 끌면 카드가 곧 빠지므로 그 까닭을 말한다(10n-16 · 04 *"필터에 걸리는 날짜로 드래그"*)
    setPendingWrites((n) => n + 1)
    const result = await api.updateCellInView(workspaceId, rowId, datePropertyId, after, { id: viewId, search: props.search ?? null })
    setPendingWrites((n) => n - 1)
    if (!result.ok) {
      put(before)
      setError(result.message)
      return
    }
    const saved = result.value.row
    writtenVersions.note(saved)
    if (result.value.inView === false) setNotice(MOVED_OUT_OF_VIEW_NOTICE)
    setRows((current) => current.map((r) => (r.id === saved.id && notOlder(saved.version, r.version) ? saved : r)))
  }

  const [year, monthNumber] = month.split('-')
  const todayMonth = today?.slice(0, 7) ?? null

  return (
    <section
      ref={rootRef}
      className={`flex min-w-0 flex-col gap-2 ${draggingId !== null ? 'select-none' : ''}`}
      aria-label={tableName || UNTITLED}
      data-testid="db-calendar"
      data-month={month}
      data-range={isWeek ? 'week' : 'month'}
    >
      <div className="flex flex-wrap items-center gap-2 px-1">
        <h2 className="text-base font-semibold" data-testid="db-cal-title">
          {isWeek ? weekTitle(grid.from, grid.to) : `${Number(year)}년 ${Number(monthNumber)}월`}
        </h2>
        <span className="flex items-center gap-1 text-sm">
          <button
            type="button"
            data-testid="db-cal-prev"
            aria-label={isWeek ? '이전 주' : '이전 달'}
            onClick={() => step(-1)}
            className="rounded px-2 py-0.5 hover:bg-neutral-100 dark:hover:bg-neutral-800">
            ‹
          </button>
          <button
            type="button"
            data-testid="db-cal-today"
            disabled={todayMonth === null}
            onClick={() => (isWeek ? today !== null && goWeek(today) : todayMonth !== null && goMonth(todayMonth))}
            className="rounded px-2 py-0.5 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
          >
            오늘
          </button>
          <button
            type="button"
            data-testid="db-cal-next"
            aria-label={isWeek ? '다음 주' : '다음 달'}
            onClick={() => step(1)}
            className="rounded px-2 py-0.5 hover:bg-neutral-100 dark:hover:bg-neutral-800">
            ›
          </button>
        </span>
        {props.undated > 0 && (
          <UndatedChip
            count={props.undated}
            load={(cursor) => panelsApi.loadUndatedRows(workspaceId, viewId, cursor, props.search ?? null)}
            hrefOf={(rowId) => rowOpenHref(workspaceId, rowId, props.peekBase ?? null)}
            // 목록에서 달력으로 끌어 날짜 주기(D-1) — 고칠 수 있을 때만 · 막대 끌기와 같은 칸 재기 · 같은 표시
            place={
              access.canEditContent
                ? {
                    start: () => {
                      const cells = measureDays()
                      return (x: number, y: number) => dayAt(cells, x, y)
                    },
                    hover: setDropDay,
                    drop: (row, day) => void placeUndated(row, day),
                  }
                : undefined
            }
          />
        )}
      </div>

      <div data-testid="db-cal-weekdays" className="grid text-center text-xs text-neutral-500" style={columnsStyle} aria-hidden>
        {weekdayLabels(weekStart, showWeekends).map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      <div role="grid" aria-label={`${Number(year)}년 ${Number(monthNumber)}월`} className="flex flex-col border-l border-t border-neutral-200 dark:border-neutral-800">
        {grid.weeks.map((fullWeek) => {
          // 그리는 날(주말을 숨기면 다섯) — 막대의 칸도 이 차례로 센다
          const week = visibleDays(fullWeek, showWeekends)
          const { placed, hidden } = layoutWeek(week, events, lanes)
          // 줄마다 그 줄의 가장 높은 카드의 높이(CC-1) — 속성이 하나도 안 보이면 늘 `LANE_PX`
          const laneBox = laneTops(placed, (id) => badgesOf.get(id)?.columns.length ?? 0, lanes, LANE_PX, CARD_LINE_PX)
          return (
            <div key={week[0]} role="row" className="relative grid" style={{ ...columnsStyle, minHeight: HEAD_PX + laneBox.total + 22 }}>
              {week.map((day, i) => {
                // 그 달 밖의 날은 흐리게 — 주 보기에는 "그 달"이 없다
                const outside = !isWeek && day.slice(0, 7) !== month
                return (
                  <div
                    key={day}
                    role="gridcell"
                    data-testid="db-cal-day"
                    data-day={day}
                    data-today={day === today || undefined}
                    data-drop-target={day === dropDay || undefined}
                    className={`group/day relative border-b border-r border-neutral-200 dark:border-neutral-800 ${
                      day === dropDay ? 'bg-blue-50 dark:bg-blue-950/40' : outside ? 'bg-neutral-50 dark:bg-neutral-900/50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between px-1.5 pt-1 text-xs">
                      {access.canCreateRows ? (
                        <button
                          type="button"
                          data-testid="db-cal-add"
                          aria-label={`${day}에 새로 만들기`}
                          disabled={busyDay !== null}
                          onClick={() => void addOn(day)}
                          className="rounded px-1 text-neutral-400 opacity-0 hover:bg-neutral-100 focus:opacity-100 group-hover/day:opacity-100 dark:hover:bg-neutral-800"
                        >
                          +
                        </button>
                      ) : (
                        <span />
                      )}
                      <span
                        className={`tabular-nums ${day === today ? 'rounded-full bg-red-500 px-1.5 text-white' : outside ? 'text-neutral-400' : 'text-neutral-600 dark:text-neutral-300'}`}
                      >
                        {Number(day.slice(8))}
                      </span>
                    </div>
                    {hidden[i]! > 0 && (
                      <DayOverflow
                        day={day}
                        count={hidden[i]!}
                        rows={eventsOn(day, events).map((e) => rowById.get(e.id)!)}
                        hrefOf={(rowId) => rowOpenHref(workspaceId, rowId, props.peekBase ?? null)}
                        colorOf={(rowId) => rowColors[rowId]?.row}
                      />
                    )}
                  </div>
                )
              })}
              {placed.map((p) => {
                const row = rowById.get(p.id)!
                const isEditing = editing !== null && editing.rowId === row.id
                const badges = badgesOf.get(row.id)!
                // 연필(DP-1) — 여러 날에 걸친 막대는 첫 조각에만 · 제목을 고치는 중에는 없다
                const canPencil = !isEditing && !p.continuesBefore && canEditCard(row)
                return (
                  <div
                    key={`${week[0]}-${p.id}`}
                    data-testid="db-cal-event"
                    data-row-id={row.id}
                    data-week={week[0]}
                    data-dragging={draggingId === row.id || undefined}
                    data-row-color={rowColors[row.id]?.row}
                    data-paint-edge={rowColors[row.id]?.row === undefined ? undefined : true}
                    onPointerDown={(e) => onBarPointerDown(row, e)}
                    onClickCapture={(e) => {
                      if (!swallowClick.current) return
                      swallowClick.current = false
                      e.preventDefault()
                      e.stopPropagation()
                    }}
                    className={`group/event absolute flex flex-col [container-type:inline-size] overflow-hidden border border-neutral-200 bg-white px-1.5 text-xs shadow-sm dark:border-neutral-700 dark:bg-neutral-950 ${
                      p.continuesBefore ? 'rounded-l-none' : 'rounded-l'
                    } ${p.continuesAfter ? 'rounded-r-none' : 'rounded-r'} ${access.canEditContent ? 'cursor-grab' : ''} ${
                      draggingId === row.id ? 'opacity-40' : ''
                    }`}
                    style={{
                      left: `calc(${(p.col * 100) / columnCount}% + 2px)`,
                      width: `calc(${(p.span * 100) / columnCount}% - 4px)`,
                      top: HEAD_PX + laneBox.tops[p.lane]!,
                      // 제목 줄 + 속성 줄들(CC-1) — 속성이 없으면 늘 `LANE_PX - 3`(막대 사이 3px 틈)
                      height: LANE_PX - 3 + badges.columns.length * CARD_LINE_PX,
                    }}
                  >
                    {/* 제목 줄 — 속성이 없을 때의 막대 한 줄과 같은 높이 · 같은 정렬이다 */}
                    <div
                      data-testid="db-cal-event-head"
                      // 연필이 설 때(마우스를 올리거나 포커스가 들면) 제목 끝을 연필 자리만큼 비운다 — 제목을 가리지 않는다(높이는 그대로).
                      // 카드가 80px 보다 좁으면(폰의 한 칸 · 컬럼 안) 연필을 세우지 않는다 — 자리가 제목을 다 먹는다. 카드를 누르면 행이 열려 거기서 고친다
                      className={`flex h-[17px] w-full shrink-0 items-center ${canPencil ? '@min-[80px]:group-hover/event:pr-7 @min-[80px]:group-focus-within/event:pr-7 @min-[80px]:touch:pr-7' : ''}`}
                    >
                    {isEditing ? (
                      <input
                        ref={titleInputRef}
                        value={editing.draft}
                        onChange={(e) => setEditing({ rowId: row.id, draft: e.target.value })}
                        onKeyDown={onTitleKeyDown}
                        onBlur={() => void commitTitle()}
                        aria-label="새 행 제목"
                        data-testid="db-cal-title-input"
                        placeholder={UNTITLED}
                        autoComplete="off"
                        className="w-full bg-transparent outline-none"
                      />
                    ) : (
                      <Link
                        href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                        scroll={false}
                        data-testid="db-cal-event-open"
                        draggable={false}
                        onDragStart={(e) => e.preventDefault()}
                        title={row.title || UNTITLED}
                        className={`flex min-w-0 items-center gap-1 truncate hover:underline ${row.title ? '' : 'text-neutral-400'}`}
                      >
                        <PageIconView icon={row.icon} fallback />
                        <span className="truncate" data-testid="db-cal-event-title">
                          {row.title ? <Highlighted text={row.title} /> : UNTITLED}
                        </span>
                      </Link>
                    )}
                    {/* 리마인더 종(10n-77) — 보이기만 · 주를 넘어 잘린 막대는 시작하는 조각에만 */}
                    {!isEditing && !p.continuesBefore && reminders[row.id]?.[datePropertyId] !== undefined && (
                      <ReminderMark
                        reminder={reminders[row.id]![datePropertyId]!}
                        propertyName={props.datePropertyName ?? '날짜'}
                        start={(row.properties[datePropertyId] as { date?: { start?: string } } | undefined)?.date?.start ?? null}
                      />
                    )}
                    </div>
                    {/* 연필(DP-1) — 카드의 오른쪽 위 · 끝을 늘이는 손잡이(6px) 안쪽에 둔다. 카드 안에 떠 있어 높이가 바뀌지 않고, 누르기는 막대의 끌기로 번지지 않는다 */}
                    {canPencil && (
                      <span className="absolute top-px right-2 z-10 hidden @min-[80px]:block" onPointerDown={(e) => e.stopPropagation()}>
                        <CardEditButton
                          title={row.title || UNTITLED}
                          onOpen={(anchor) => cardEdit.open(row, anchor)}
                          className="h-[15px] rounded border border-neutral-200 bg-white px-1 text-[11px] leading-[13px] text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/event:opacity-100 group-focus-within/event:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
                        />
                      </span>
                    )}
                    {/* 가장자리 손잡이(C-4) — 첫 조각의 왼쪽 · 마지막 조각의 오른쪽(주를 넘어 이어진 쪽에는 없다) */}
                    {access.canEditContent && !isEditing && !p.continuesBefore && (
                      <span
                        aria-hidden
                        data-testid="db-cal-resize-start"
                        onPointerDown={(e) => onEdgePointerDown(row, 'start', e)}
                        className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize rounded-l hover:bg-blue-400/50"
                      />
                    )}
                    {access.canEditContent && !isEditing && !p.continuesAfter && (
                      <span
                        aria-hidden
                        data-testid="db-cal-resize-end"
                        onPointerDown={(e) => onEdgePointerDown(row, 'end', e)}
                        className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize rounded-r hover:bg-blue-400/50"
                      />
                    )}
                    {/* 속성 줄(CC-1) — 제목 아래로 보이는 속성을 뷰 순서로 한 줄에 하나씩 · 넘친 수는 마지막 줄 끝에 "+N" */}
                    {badges.columns.map((column, i) => (
                      <div
                        key={column.propertyId}
                        data-testid="db-cal-event-line"
                        className="flex w-full min-w-0 shrink-0 items-center gap-1 overflow-hidden"
                        style={{ height: CARD_LINE_PX }}
                      >
                        <span className={LINE_BADGE}>
                          <CardBadges
                            row={row}
                            columns={[column]}
                            relationLabels={relationLabels}
                            relationIcons={relationIcons}
                            peopleNames={peopleNames}
                            rollups={rollups}
                            formulaValues={formulaValues?.get(row.id)}
                            formulaErrors={formulas?.errors}
                            reminders={reminders[row.id]}
                            testId="db-cal-badge"
                          />
                        </span>
                        {i === badges.columns.length - 1 && badges.more > 0 && (
                          <span data-testid="db-cal-event-more" className="ml-auto shrink-0 pl-1 tabular-nums text-neutral-500">
                            +{badges.more}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>

      {cardEdit.node}
      {rows.length === 0 && props.search ? <SearchEmpty search={props.search} /> : null}
      {props.truncated && (
        <p role="status" data-testid="db-cal-truncated" className="text-sm text-amber-700 dark:text-amber-300">
          이 달에 행이 너무 많아 일부만 보입니다. 필터로 좁혀 보세요.
        </p>
      )}
      {notice && (
        <p role="status" data-testid="db-notice" className="text-sm text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" data-testid="db-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}

/**
 * 하루에 넘치는 카드(C-1 · 정본 [보강] 캘린더 ⑤) — "+N"(그날 그려지지 않은 수) 단추가 그날에 걸친 카드 **전부**의 목록을 연다(날짜순 — 막대로
 * 보이는 것도 함께). 항목은 행을 연다(막대의 링크와 같은 곳). 목록은 몸으로 내보낸 층(`AnchoredLayer`)이라 DOM 의 탭 순서가 단추 뒤로 잇지
 * 않는다 — 열 때 첫 항목에 포커스 · Esc 는 단추로 · 바깥을 누르거나 포커스가 층과 단추 밖으로 나가면 닫는다(보드의 "옮기기"와 같다).
 */
function DayOverflow({
  day,
  count,
  rows,
  hrefOf,
  colorOf,
}: {
  day: string
  count: number
  rows: readonly RowJson[]
  hrefOf: (rowId: string) => string
  /** 조건부 색(RC-2). */
  colorOf: (rowId: string) => RowColor | undefined
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>('a')?.focus()
    const onDown = (e: MouseEvent) => {
      if (boxRef.current === null || !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const label = `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`
  return (
    <span
      ref={boxRef}
      className="absolute bottom-0.5 left-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
      onBlur={(e) => {
        if (open && boxRef.current !== null && !(e.relatedTarget instanceof Node && containsAcrossLayers(boxRef.current, e.relatedTarget))) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid="db-cal-more"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${label}의 카드 ${count}개 더 — 그날의 카드 모두 보기`}
        onClick={() => setOpen((o) => !o)}
        className="rounded px-0.5 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700 aria-expanded:bg-neutral-100 dark:hover:bg-neutral-800 dark:hover:text-neutral-300 dark:aria-expanded:bg-neutral-800"
      >
        +{count}
      </button>
      {open && (
        <AnchoredLayer align="start">
          <div
            ref={listRef}
            role="group"
            aria-label={`${label}의 카드`}
            data-testid="db-cal-day-list"
            className="w-60 popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950"
          >
            <p className="px-2 pb-1 pt-0.5 text-xs text-neutral-400">{label}</p>
            {rows.map((row) => (
              <Link
                key={row.id}
                href={hrefOf(row.id)}
                scroll={false}
                data-testid="db-cal-day-item"
                data-row-id={row.id}
                data-row-color={colorOf(row.id)}
                onClick={() => setOpen(false)}
                className="flex min-w-0 items-center gap-1 rounded px-2 py-1.5 hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
              >
                <PageIconView icon={row.icon} fallback />
                <span className={`truncate ${row.title ? '' : 'text-neutral-400'}`}>{row.title || UNTITLED}</span>
              </Link>
            ))}
          </div>
        </AnchoredLayer>
      )}
    </span>
  )
}

/**
 * 날짜 없는 행(C-2 · 정본 [보강] 캘린더 ⑥) — 머리의 "날짜 없음 N개" 단추가 그 행들의 목록을 연다. 열 때마다 처음부터 읽고(`…/calendar/undated`
 * — 수와 같은 조건 · 표의 차례 · 50개씩) "더 보기"로 이어 읽는다. 항목은 그 행을 연다. 층 규칙은 "+N" 의 목록과 같다(`DayOverflow`).
 */
function UndatedChip({
  count,
  load,
  hrefOf,
  place,
}: {
  count: number
  load: (cursor: string | null) => Promise<api.ApiResult<api.RowPage>>
  hrefOf: (rowId: string) => string
  /**
   * 항목을 달력으로 끌어 날짜 주기(D-1) — `start` 가 칸을 재 "그 자리의 날" 함수를 주고, `hover` 가 놓일 칸을 표시하고, `drop` 이 그 날을
   * 쓴다. 없으면(고칠 수 없다) 끌리지 않는다.
   */
  place?: {
    readonly start: () => (x: number, y: number) => string | null
    readonly hover: (day: string | null) => void
    readonly drop: (row: RowJson, day: string) => void
  }
}) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<readonly RowJson[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const firstLoad = rows === null
  /** 끈 뒤에 따라오는 누르기는 삼킨다(행을 열지 않는다). */
  const swallowClick = useRef(false)

  /** 항목을 누르면 창에서 움직임을 듣는다 — 4px 넘게 움직이면 끌기(막대 끌기와 같은 문턱) · 아니면 누르기(행을 연다). */
  const onItemPointerDown = (row: RowJson, event: ReactPointerEvent<HTMLAnchorElement>) => {
    swallowClick.current = false
    if (place === undefined || event.button !== 0) return
    const locate = place.start()
    const sx = event.clientX
    const sy = event.clientY
    let moved = false
    let target: string | null = null
    const onMove = (e: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < DRAG_THRESHOLD_PX) return
        moved = true
      }
      const day = locate(e.clientX, e.clientY)
      if (day !== target) {
        target = day
        place.hover(day)
      }
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
    const onUp = () => {
      stop()
      place.hover(null)
      if (!moved) return
      swallowClick.current = true
      if (target === null) return
      setOpen(false)
      place.drop(row, target)
    }
    const onCancel = () => {
      stop()
      place.hover(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current === null || !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // 첫 페이지가 오면 첫 항목에 포커스(키보드로 연 사람이 이어서 고르게)
  useEffect(() => {
    if (open && !firstLoad) listRef.current?.querySelector<HTMLElement>('a')?.focus()
  }, [open, firstLoad])

  const fetchPage = async (cursor: string | null) => {
    setBusy(true)
    setError(null)
    const result = await load(cursor)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setRows((current) => (cursor === null ? result.value.rows : [...(current ?? []), ...result.value.rows]))
    setNext(result.value.hasMore ? result.value.nextCursor : null)
  }

  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    // 열 때마다 처음부터 — 그사이 날짜가 생긴 행이 남지 않게
    setRows(null)
    setNext(null)
    setOpen(true)
    void fetchPage(null)
  }

  return (
    <span
      ref={boxRef}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
      onBlur={(e) => {
        if (open && boxRef.current !== null && !(e.relatedTarget instanceof Node && containsAcrossLayers(boxRef.current, e.relatedTarget))) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid="db-cal-undated"
        aria-haspopup="true"
        aria-expanded={open}
        title="날짜 속성이 비어 있어 달력에 놓이지 않은 행 — 눌러 보기"
        onClick={toggle}
        className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800 hover:bg-amber-100 aria-expanded:bg-amber-100 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900 dark:aria-expanded:bg-amber-900"
      >
        날짜 없음 {count}개
      </button>
      {open && (
        <AnchoredLayer align="start">
          <div
            ref={listRef}
            role="group"
            aria-label="날짜 없는 행"
            aria-busy={busy}
            data-testid="db-cal-undated-list"
            className="max-h-80 w-64 overflow-y-auto popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950"
          >
            <p className="px-2 pb-1 pt-0.5 text-xs text-neutral-400">날짜가 비어 있어 달력에 놓이지 않은 행</p>
            {firstLoad && busy && (
              <p role="status" className="px-2 py-1.5 text-neutral-400">
                불러오는 중…
              </p>
            )}
            {error && (
              <p role="alert" className="px-2 py-1.5 text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            {rows?.map((row) => (
              <Link
                key={row.id}
                href={hrefOf(row.id)}
                scroll={false}
                data-testid="db-cal-undated-item"
                data-row-id={row.id}
                // 끌기(D-1) — 링크의 기본 끌기(주소 끌기)를 막는다 · 끈 뒤의 누르기는 행을 열지 않는다
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onPointerDown={(e) => onItemPointerDown(row, e)}
                onClick={(e) => {
                  if (swallowClick.current) {
                    swallowClick.current = false
                    e.preventDefault()
                    return
                  }
                  setOpen(false)
                }}
                className="flex min-w-0 items-center gap-1 rounded px-2 py-1.5 hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
              >
                <PageIconView icon={row.icon} fallback />
                <span className={`truncate ${row.title ? '' : 'text-neutral-400'}`}>{row.title || UNTITLED}</span>
              </Link>
            ))}
            {rows !== null && rows.length === 0 && <p className="px-2 py-1.5 text-neutral-400">날짜 없는 행이 없습니다</p>}
            {next !== null && (
              <button
                type="button"
                data-testid="db-cal-undated-more"
                disabled={busy}
                onClick={() => void fetchPage(next)}
                className="mt-0.5 w-full rounded px-2 py-1.5 text-left text-neutral-500 hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
              >
                {busy ? '불러오는 중…' : '더 보기'}
              </button>
            )}
          </div>
        </AnchoredLayer>
      )}
    </span>
  )
}
