'use client'

/**
 * 타임라인 — 40번 트랙 TL-2 (F-04-07 Timeline view)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 TL-1] · [보강 TL-2]
 *
 * 날짜 속성 하나의 기간(`DateValue { start, end? }`)을 가로 막대로 그린다. 왼쪽은 행의 제목 칸(`show_table`), 오른쪽은 가로로 스크롤되는
 * 시간축 — 한 행이 한 줄이고 두 쪽의 줄 높이는 같다(`ROW_PX`). 좌표 · 눈금은 `lib/database/timeline-geometry.ts`(DOM 없이 검사)가 낸다.
 *
 * 창(서버에 묻는 기간)은 이 컴포넌트의 상태다 — 처음엔 서버 렌더가 보는 사람의 오늘 근처로 읽어 준 것이고, 이전 · 다음 · 오늘 · 줌을 누르면
 * `GET …/views/{id}/timeline` 으로 그 창을 다시 묻는다(창마다 한 번 · 스크롤로 늘이지 않는다). 창의 자리는 아무도 저장하지 않는다.
 * 줌 · 표 보이기 · 날짜 속성은 뷰의 설정이라 편집자(`edit_structure`)가 바꾸면 PATCH 로 저장하고, 볼 수만 있는 사람은 자기 화면에서만 바뀐다.
 * 다른 사람이 행을 바꾸면(표 변경 알림) 지금 창을 다시 묻는다.
 *
 * TL-3(끌기) — 행을 고칠 수 있는 사람(`canEditContent`)은 막대의 가운데를 끌어 옮기고(`dragDate` 'move') 양끝 손잡이를 끌어 늘이며('start' · 'end'),
 * 막대에 포커스를 두고 Alt+←/→(하루 옮기기) · Alt+Shift+←/→(끝 하루 줄이기 · 늘이기)를 누를 수 있다. "날짜 없음 N" 은 그 행들의 목록을 여는 단추이고
 * 항목을 시간축에 끌어 놓은 날이 시작일이 된다. 쓰는 길은 캘린더와 같은 셀 쓰기 하나(`updateCellInView`) — 먼저 옮기고 거부되면 제자리로.
 *
 * 이 화면은 지연 로드되는 조각이다(`database-timeline-lazy.tsx`) — 도구줄(늘 실리는 쪽)에는 아무것도 더하지 않는다(정본 [보강 TL-2] ⑤).
 */

import Link from '@/app/link'
import { useScreenRouter as useRouter } from './screen-router'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { DatabaseAccess } from '@/lib/database/database'
import type { ViewColumn } from '@/lib/database/view'
import { EDITED_OUT_OF_VIEW_NOTICE } from '@/lib/database/out-of-view'
import { showsCardEdit } from '@/lib/database/card-edit'
import { shownBadgeColumns } from '@/lib/database/card-badge-shown'
import { EMPTY_ROLLUP_PAGE, type RollupPage } from '@/lib/database/rollup-functions'
import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import { cellDays, daysBetween } from '@/lib/database/calendar'
import { todayIn } from '@/lib/database/date-group'
import { useViewerTimeZone, useViewerWeekStart } from '@/lib/settings/viewer-locale-client'
import { rowOpenHref } from '@/lib/database/open-pages'
import { MOVED_OUT_OF_VIEW_NOTICE } from '@/lib/database/out-of-view'
import type { RowJson } from '@/lib/database/http'
import { OPTION_DOT_RGB } from '@/lib/database/option-dot'
import type { OptionColor } from '@/lib/database/property-types'
import { TIMELINE_ZOOMS, type TimelineZoom } from '@/lib/database/timeline'
import { keepOwnRows } from '@/lib/database/written-versions'
import {
  arrowHeadPoints,
  arrowPoints,
  pathOf,
  dependencyOverlaps,
  DAY_PX,
  dayAtX,
  dayDeltaFromPx,
  dragDate,
  headerTicks,
  placeBar,
  shiftWindow,
  todayX,
  windowForToday,
  windowFrom,
  windowWidth,
  type DragMode,
  type TimelineWindow,
} from '@/lib/database/timeline-geometry'
import { AnchoredLayer, containsAcrossLayers } from '../../anchored-layer'
import { PageIconView } from '../../page-icon-view'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { useTableChanges } from './use-table-changes'
import { CardBadges } from './card-badges'
import { CardEditButton, useCardEdit } from './use-card-edit'
import { useRelationLabels } from './use-relation-labels'
import { usePeopleNames } from './use-people-names'
import { useRollupValues } from './use-rollup-values'
import { useRowColors, type ServerRowColors } from './use-row-colors'
import type { PeopleNames, RelationIcons, RelationLabels } from './cell-view'

const UNTITLED = '제목 없음'
/** 한 줄의 높이(px) · 머리의 높이(px) — 왼쪽 표와 오른쪽 시간축이 같다. */
const ROW_PX = 32
/** 막대 색 위의 글자 — 아홉 색 모두에서 4.5:1 이상(흰 글자는 노랑에서 2.3:1 이었다). */
const BAR_TEXT = '#111111'
const HEAD_PX = 32
/** 왼쪽 표의 폭(px). */
const TABLE_PX = 224
/** 높이가 묶인 틀(`maxHeight`)에서 — 가로 스크롤바의 자리(px · 브라우저마다 15 안팎) · 줄을 굴려도 남는 머리. */
const SCROLLBAR_PX = 16
const STICKY_HEAD = 'sticky top-0 z-10 bg-background'
/** 두 쪽은 같은 줄을 보인다 — 한쪽을 굴리면 다른 쪽이 따라간다(같으면 쓰지 않는다 — 서로를 되부르지 않게). */
const follow = (from: HTMLElement | null, to: HTMLElement | null): void => {
  if (from !== null && to !== null && from.scrollTop !== to.scrollTop) to.scrollTop = from.scrollTop
}
/** 이보다 좁은 막대는 제목을 막대 오른쪽 바깥에 적는다. */
const LABEL_INSIDE_MIN_PX = 56

const ZOOM_LABEL: Readonly<Record<TimelineZoom, string>> = { day: '일', week: '주', month: '월', quarter: '분기', year: '연' }

/** 이만큼(px) 움직여야 끌기다 — 그보다 작으면 누르기(행을 연다). 캘린더와 같다. */
const DRAG_THRESHOLD_PX = 4

const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

/** 종속 간선 — from = 막는 행, to = 막힌 행(TL-4). */
type Dependency = { from: string; to: string }
type DateJson = { start: string; end?: string | null }
type DragState = { rowId: string; mode: DragMode; startX: number; startY: number; moved: boolean; delta: number; before: DateJson }

/** 종속 화살표 — 막대에서 나와 꺾이는 폭(px). */
const ARROW_GAP_PX = 8

/**
 * 막대 안 · 막대 오른쪽 글의 속성 배지(DP-1) — 막대의 높이(20px)에 맞춘 한 줄이다. 칩은 16px · 12px 로 낮추고 접지 않는다(캘린더의 `LINE_BADGE` 와 같다).
 * 막대는 색이 있는 바탕이고 칩의 바탕은 반투명이라, 막대 안의 배지에는 흰 바탕을 깐다(`BAR_BADGES_ON_BAR`).
 */
const BAR_BADGES =
  'flex min-w-0 items-center gap-1 overflow-hidden [&_.flex-wrap]:flex-nowrap [&_[data-testid=db-option-chip]]:h-4 [&_[data-testid=db-option-chip]]:text-xs [&_[data-testid=db-option-chip]]:leading-4 [&_[data-testid=db-person-chip]]:py-0 [&_[data-testid=db-relation-chip]]:py-0'
/** 막대 안의 배지는 흰 바탕 위에 — 막대가 무슨 색이든(막대 색 · 파랑) 칩과 글자가 읽힌다(막대 밖의 글은 이미 흰 바탕이다). */
const BAR_BADGES_ON_BAR = `${BAR_BADGES} [&_[data-testid=timeline-badge]]:rounded [&_[data-testid=timeline-badge]]:bg-white/90 [&_[data-testid=timeline-badge]]:px-0.5 [&_[data-testid=timeline-badge]]:leading-4 [&_[data-testid=timeline-badge]]:text-neutral-800 dark:[&_[data-testid=timeline-badge]]:bg-neutral-900/85 dark:[&_[data-testid=timeline-badge]]:text-neutral-100`

const BUTTON =
  'rounded border border-neutral-300 px-2 py-0.5 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800'

/** 보는 사람의 오늘(`YYYY-MM-DD` · 계정 설정 > 기기의 시간대 — LR-2). 서버 렌더에서는 서버가 정한 오늘(같은 순서로 푼 시간대)이다. */
function useToday(serverToday: string): string {
  const zone = useViewerTimeZone()
  return useSyncExternalStore(
    () => () => {},
    () => todayIn(zone),
    () => serverToday,
  )
}

/** 종속 관계의 날짜 이동 방식(TL-5) — 종속 관계가 꺼져 있으면 null. `databaseId` 는 설정이 사는 데이터베이스. */
type DependencyShift = { mode: 'overlap_only' | 'maintain_gap' | 'never'; avoidWeekends?: boolean; databaseId: string }
const SHIFT_LABEL: Record<DependencyShift['mode'], string> = { overlap_only: '겹칠 때만', maintain_gap: '간격 유지', never: '옮기지 않음' }

type TimelineBody = { ok?: boolean; datePropertyId?: string; rows?: RowJson[]; undated?: number; truncated?: boolean; dependencies?: Dependency[]; dependencyShift?: DependencyShift | null; error?: string }

export function DatabaseTimeline(props: {
  workspaceId: string
  dataSourceId: string
  viewId: string
  /** 보는 사람의 오늘 — 서버가 처음 창을 정한 날. */
  today: string
  from: string
  to: string
  zoom: TimelineZoom
  showTable: boolean
  /** 막대 색을 정하는 선택 · 상태 속성(TL-7) — 없으면 한 색. */
  colorBy: string | null
  /** 막대 색으로 고를 수 있는 속성들과 옵션의 색. */
  colorProperties: readonly { readonly id: string; readonly name: string; readonly options: readonly { readonly id: string; readonly color: OptionColor }[] }[]
  datePropertyId: string
  /** 이 표의 날짜 속성들 — 둘 이상이면 편집자가 고른다. */
  dateProperties: readonly { readonly id: string; readonly name: string }[]
  rows: RowJson[]
  undated: number
  truncated: boolean
  /** 종속 관계 간선(TL-4) — 종속 관계가 꺼져 있으면 비어 있다. */
  dependencies?: readonly Dependency[]
  /** 날짜 이동 방식(TL-5) — 종속 관계가 꺼져 있으면 null. */
  dependencyShift?: DependencyShift | null
  /** 이 뷰의 설정을 고칠 수 있다(`edit_structure` · 내 나만 보는 뷰는 볼 수 있으면 — OV-2) — 아니면 줌 · 표 보이기는 이 화면에서만 바뀐다. */
  canEditStructure: boolean
  /** 날짜 이동 방식 · 주말 피하기(데이터베이스의 설정)를 고칠 수 있다 — 표의 구조 권한이다(OV-2). 없으면 `canEditStructure` 와 같다. */
  canEditDependencies?: boolean
  /** 행의 내용을 고칠 수 있다(`edit_content`) — 막대 끌기 · 키 · 날짜 없는 행 놓기(TL-3). 캘린더 카드와 같은 판정. */
  canEditContent?: boolean
  /** 조건부 색(RC-2) — 첫 창의 색과 규칙의 열쇠. 규칙이 없으면 없다. */
  rowColors?: ServerRowColors
  search?: string | null
  /** 행을 여는 주소의 바탕(8n-1 · F-02-20) — null 이면 행 화면으로. */
  peekBase?: string | null
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250). */
  renderedAt?: number
  /** 줄들의 틀이 설 수 있는 높이(px · 본문 안 — IB-5b) — 넘치면 틀 안에서 굴린다. 없으면(데이터베이스 화면) 행 수만큼 길어진다. */
  maxHeight?: number
  /** 뷰의 보이는 컬럼(DP-1) — 제목 · 막대의 날짜 속성을 뺀 것이 막대에 배지로 선다. 없으면 속성은 그리지 않는다. */
  columns?: readonly ViewColumn[]
  /** 첫 창의 relation 제목 · 아이콘 · 사람 이름 · rollup 값 · 수식 계획(캘린더 · 보드와 같은 길 — 다음 창의 것은 아래의 훅이 묻는다). */
  relationLabels?: RelationLabels
  relationIcons?: RelationIcons
  peopleNames?: PeopleNames
  rollupValues?: RollupPage
  formulaPlan?: FormulaPlan | null
  /** 원본의 권한 — 연필이 여는 팝오버(레코드)가 받는다. 막대 끌기의 `canEditContent` 와 같은 판정이다. */
  access?: DatabaseAccess
}) {
  const { workspaceId, viewId, canEditStructure } = props
  const canEditDependencies = props.canEditDependencies ?? canEditStructure
  const framed = props.maxHeight !== undefined
  const canEditContent = props.canEditContent === true
  const router = useRouter()
  const today = useToday(props.today)
  // 주 눈금의 시작 요일 — 보는 사람의 설정(없으면 일요일 · LR-2). 타임라인 뷰는 따로 고른 값이 없다
  const weekStart = useViewerWeekStart(null, 'sunday')
  const [win, setWin] = useState<TimelineWindow>({ from: props.from, to: props.to })
  const [zoom, setZoom] = useState<TimelineZoom>(props.zoom)
  const [showTable, setShowTable] = useState(props.showTable)
  const [colorBy, setColorBy] = useState<string | null>(props.colorBy)
  const [datePropertyId, setDatePropertyId] = useState(props.datePropertyId)
  const [rows, setRowsState] = useState<readonly RowJson[]>(props.rows)
  const [undated, setUndated] = useState(props.undated)
  const [truncated, setTruncated] = useState(props.truncated)
  const [dependencies, setDependencies] = useState<readonly Dependency[]>(props.dependencies ?? [])
  const [dependencyShift, setDependencyShift] = useState<DependencyShift | null>(props.dependencyShift ?? null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [live, setLive] = useState('')
  const [preview, setPreview] = useState<{ rowId: string; date: DateJson } | null>(null)
  const [dropDay, setDropDay] = useState<string | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const swallowClick = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef<HTMLDivElement>(null)
  const rowsRef = useRef<readonly RowJson[]>(props.rows)
  const winRef = useRef(win)
  const seq = useRef(0)
  /** 보내는 중인 쓰기 — 행 id → 수. 그동안 온 창은 그 행을 바꾸지 않는다(FX-22 · `keepOwnRows`). */
  const writing = useRef(new Map<string, number>())
  const noteWriting = (delta: 1 | -1, rowId: string) => {
    const left = (writing.current.get(rowId) ?? 0) + delta
    if (left > 0) writing.current.set(rowId, left)
    else writing.current.delete(rowId)
  }

  /** 행들을 바꾼다 — 키를 빠르게 거푸 눌러도 늘 가장 새 행을 보도록 ref 도 함께 바꾼다. */
  const setRows = useCallback((next: (current: readonly RowJson[]) => readonly RowJson[]) => {
    rowsRef.current = next(rowsRef.current)
    setRowsState(rowsRef.current)
  }, [])

  // 막대의 속성(DP-1) — 팝오버로 고칠 수 있는 컬럼은 뷰의 보이는 컬럼에서 제목만 뺀 것(막대의 날짜 속성도 고친다 — 날짜를 고치면 막대가 옮겨 간다)이고,
  // 막대에 배지로 서는 것은 거기서 막대의 날짜 속성도 뺀 것이다(캘린더와 같다). 이름 · 값을 따라가는 훅도 캘린더 · 보드와 같은 것이다 — 창을 옮겨
  // 새로 읽은 행의 관계 제목 · 사람 이름 · rollup 은 이 훅이 묻는다(첫 창의 것은 서버 렌더가 이미 준다 · 보이는 속성에 그 종류가 없으면 읽지 않는다)
  const editColumns = useMemo(() => (props.columns ?? []).filter((c) => c.type !== 'title'), [props.columns])
  const badgeColumns = useMemo(() => editColumns.filter((c) => c.propertyId !== datePropertyId), [editColumns, datePropertyId])
  const { labels: relationLabels, icons: relationIcons } = useRelationLabels(
    workspaceId,
    props.relationLabels ?? {},
    props.relationIcons ?? {},
    rows,
    badgeColumns,
  )
  const { names: peopleNames } = usePeopleNames(workspaceId, props.peopleNames ?? {}, rows, badgeColumns)
  const { page: rollups, refresh: refreshRollups } = useRollupValues(
    workspaceId,
    props.dataSourceId,
    props.rollupValues ?? EMPTY_ROLLUP_PAGE,
    rows,
    badgeColumns,
  )
  // 조건부 색(RC-2) — 창을 옮겨 온 행 · 버전이 바뀐 행만 묻는다(`use-row-colors.ts`)
  const rowColors = useRowColors(workspaceId, viewId, props.rowColors, rows)
  const refreshRollupsRef = useRef(refreshRollups)
  useEffect(() => {
    refreshRollupsRef.current = refreshRollups
  })
  const formulas = useMemo(() => (props.formulaPlan ? formulaEvaluator(props.formulaPlan) : null), [props.formulaPlan])
  const formulaValues = useMemo(() => formulaValuesByRow(formulas, rows, badgeColumns), [formulas, rows, badgeColumns])
  /** 이 막대에 서는 배지의 컬럼들(뷰의 순서) — `CardBadges` 와 같은 판정(`badgeShown`)이라 빈 배지 틀이 남지 않는다. */
  const shownOf = (row: RowJson): ViewColumn[] =>
    badgeColumns.length === 0
      ? []
      : shownBadgeColumns(row, badgeColumns, { relationLabels, rollups, formulaValues: formulaValues?.get(row.id), formulaErrors: formulas?.errors })

  const badgeNodes = (row: RowJson, shown: readonly ViewColumn[]) => (
    <CardBadges
      row={row}
      columns={shown}
      relationLabels={relationLabels}
      relationIcons={relationIcons}
      peopleNames={peopleNames}
      rollups={rollups}
      formulaValues={formulaValues?.get(row.id)}
      formulaErrors={formulas?.errors}
      testId="timeline-badge"
    />
  )

  // 연필로 속성 고치기(DP-1) — 보드 · 갤러리 · 캘린더와 같은 훅 · 같은 팝오버(레코드)다. 열린 행은 여기가 들고 있어 창을 옮기거나 막대가 사라져도 닫히지 않는다.
  // 제안 모드의 본문(`canEditContent` 가 닫혔다)이면 권한도 닫힌다 — 연필이 서지 않는다
  const cardAccess = useMemo<DatabaseAccess | null>(
    () =>
      props.access === undefined
        ? null
        : { ...props.access, canEditContent: canEditContent && props.access.canEditContent, canEditStructure: canEditStructure && props.access.canEditStructure, canCreateRows: canEditContent && props.access.canCreateRows },
    [props.access, canEditContent, canEditStructure],
  )
  const cardEdit = useCardEdit({
    columns: editColumns,
    tableProps: {
      workspaceId,
      viewId,
      dataSourceId: props.dataSourceId,
      access: cardAccess ?? { canViewAllRows: true, canEditContent: false, canCreateRows: false, canEditStructure: false },
      viewAccess: cardAccess ?? { canViewAllRows: true, canEditContent: false, canCreateRows: false, canEditStructure: false },
      relationLabels,
      relationIcons,
      peopleNames,
      rollupValues: rollups,
      formulaPlan: props.formulaPlan,
      search: props.search ?? null,
    },
    onRowChange: (row) => {
      const shown = rowsRef.current.find((r) => r.id === row.id)
      // 서버가 준 행으로 갈아 끼운다 — 늦게 온(버전이 낮은) 응답은 버린다. 낙관적인 값 · 서버의 답 · 되돌림 모두 이 길이다
      setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
      // 버전이 그대로면 낙관적인 값이거나 되돌림이다 — 서버의 값은 아직 바뀌지 않았으니 묻지 않는다
      if (shown?.version === row.version) return
      if (badgeColumns.some((c) => c.type === 'rollup')) refreshRollups([row.id])
    },
    onSaving: noteWriting,
    onOutOfView: () => setNotice(EDITED_OUT_OF_VIEW_NOTICE),
    onLateFailure: (rowId, revert, message) => {
      setRows((current) => current.map((r) => (r.id === rowId ? revert(r) : r)))
      setError(message)
    },
  })
  const canEditCard = (row: RowJson): boolean =>
    cardAccess !== null && showsCardEdit({ canEditContent: cardAccess.canEditContent, locked: row.locked, columns: editColumns })

  /** 창을 다시 묻는다 — 늦게 온 앞 요청의 답은 버린다. */
  const load = useCallback(
    async (target: TimelineWindow) => {
      const id = ++seq.current
      setLoading(true)
      const query = new URLSearchParams({ from: target.from, to: target.to })
      if (props.search) query.set('q', props.search)
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/views/${viewId}/timeline?${query.toString()}`)
        const body = (await res.json().catch(() => null)) as TimelineBody | null
        if (id !== seq.current) return
        if (!res.ok || body === null || body.ok !== true || body.rows === undefined) {
          setError('타임라인을 불러오지 못했습니다.')
        } else {
          setError(null)
          const incoming = body.rows
          setRows((current) => keepOwnRows(current, incoming, writing.current))
          setUndated(body.undated ?? 0)
          setTruncated(body.truncated === true)
          setDependencies(body.dependencies ?? [])
          setDependencyShift(body.dependencyShift ?? null)
          if (body.datePropertyId !== undefined) setDatePropertyId(body.datePropertyId)
        }
      } catch {
        if (id === seq.current) setError('연결에 실패했습니다.')
      } finally {
        if (id === seq.current) setLoading(false)
      }
    },
    [workspaceId, viewId, props.search, setRows],
  )

  const moveTo = (next: TimelineWindow) => {
    winRef.current = next
    setWin(next)
    void load(next)
  }

  // 표 변경 알림(2k-3) — 다른 곳에서 바뀌면 지금 창을 다시 묻는다
  useTableChanges(
    workspaceId,
    props.dataSourceId,
    // 내 개인 설정(RT-3)이 다른 탭에서 바뀌면 서버 화면째(도구줄 · 막대)
    // 남이 바꿨다 — 다시 읽은 행의 rollup 은 값이 바뀌었을 수 있어 다시 묻는다(그 훅은 이미 물은 행을 다시 묻지 않는다 · rollup 속성이 보이지 않으면 아무것도 하지 않는다)
    { onChanged: () => void load(winRef.current).then(() => refreshRollupsRef.current(rowsRef.current.map((r) => r.id))), onPersonal: () => router.refresh(), onRevoked: () => router.refresh() },
    true,
    props.renderedAt,
  )
  useEffect(() => {
    winRef.current = win
  }, [win])

  /** 뷰의 설정을 저장한다 — 편집자만. 실패하면 알린다(화면은 그대로 둔다). */
  const persist = async (patch: { zoom?: TimelineZoom; show_table?: boolean; date_property_id?: string; color_by?: string | null }): Promise<boolean> => {
    if (!canEditStructure) return true
    const result = await api.updateView(workspaceId, viewId, { timeline: patch })
    if (!result.ok) {
      setError(result.message)
      return false
    }
    setError(null)
    return true
  }

  const changeZoom = (next: TimelineZoom) => {
    if (next === zoom) return
    setZoom(next)
    moveTo(windowFrom(win.from, next))
    void persist({ zoom: next })
  }
  const changeColorBy = (next: string | null) => {
    setColorBy(next)
    void persist({ color_by: next })
  }
  const colorOf = (row: RowJson): OptionColor | 'default' => {
    const prop = colorBy === null ? undefined : props.colorProperties.find((p) => p.id === colorBy)
    if (prop === undefined || colorBy === null) return 'default'
    const v = row.properties[colorBy] as { type?: string; select?: { id: string } | null; status?: { id: string } | null } | undefined
    const ref = v?.type === 'status' ? v.status : v?.type === 'select' ? v.select : null
    return prop.options.find((o) => o.id === ref?.id)?.color ?? 'default'
  }
  const toggleTable = () => {
    const next = !showTable
    setShowTable(next)
    void persist({ show_table: next })
  }
  const changeDateProperty = async (id: string) => {
    if (id === datePropertyId) return
    if (await persist({ date_property_id: id })) {
      setDatePropertyId(id)
      void load(win)
    }
  }

  /** 날짜 이동 방식을 바꾼다(TL-5) — 편집자만. 먼저 바꾸고 거부되면 제자리로. */
  const changeShiftMode = async (mode: DependencyShift['mode']) => {
    const current = dependencyShift
    if (current === null || current.mode === mode) return
    setDependencyShift({ ...current, mode })
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/databases/${current.databaseId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dependencyShiftMode: mode }),
      })
      if (!res.ok) throw new Error('rejected')
    } catch {
      setDependencyShift(current)
      setError('날짜 이동 방식을 바꾸지 못했습니다.')
    }
  }

  /** 주말 피하기(TL-6) — 이동 방식과 같다. */
  const changeAvoidWeekends = async (on: boolean) => {
    const current = dependencyShift
    if (current === null) return
    setDependencyShift({ ...current, avoidWeekends: on })
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/databases/${current.databaseId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ avoidWeekends: on }),
      })
      if (!res.ok) throw new Error('rejected')
    } catch {
      setDependencyShift(current)
      setError('주말 피하기를 바꾸지 못했습니다.')
    }
  }

  const dateOf = (rowId: string): DateJson | null => {
    const value = rowsRef.current.find((r) => r.id === rowId)?.properties[datePropertyId] as { type?: string; date?: DateJson } | undefined
    return value?.type === 'date' && typeof value.date?.start === 'string' ? value.date : null
  }

  /** 날짜 칸 하나를 고친다 — 먼저 바꾸고, 거부되면 제자리로. 바뀐 값을 돌려준다(안 바뀌거나 거부되면 null). */
  const writeDate = async (rowId: string, next: (date: DateJson) => { start: string; end?: string } | null): Promise<{ start: string; end?: string } | null> => {
    const before = dateOf(rowId)
    if (before === null) return null
    const date = next(before)
    if (date === null) return null
    const original = rowsRef.current.find((r) => r.id === rowId)?.properties[datePropertyId]
    const put = (value: unknown) =>
      setRows((current) => current.map((r) => (r.id === rowId ? { ...r, properties: { ...r.properties, [datePropertyId]: value } } : r)))
    setError(null)
    setNotice(null)
    put({ type: 'date', date })
    noteWriting(1, rowId)
    const result = await api.updateCellInView(workspaceId, rowId, datePropertyId, { type: 'date', date }, { id: viewId, search: props.search ?? null })
    noteWriting(-1, rowId)
    if (!result.ok) {
      put(original)
      setError(result.message)
      return null
    }
    const saved = result.value.row
    if (result.value.inView === false) setNotice(MOVED_OUT_OF_VIEW_NOTICE)
    setRows((current) => current.map((r) => (r.id === saved.id && notOlder(saved.version, r.version) ? saved : r)))
    // 종속 관계의 날짜 자동 이동(TL-5) — 따라 옮겨진 행이 있을 수 있으니 창을 다시 읽는다
    if (dependencyShift !== null && dependencyShift.mode !== 'never' && dependencies.length > 0) void load(winRef.current)
    return date
  }

  /** 막대(또는 손잡이)를 누르면 창에서 움직임을 듣는다 — 막대에서 들으면 포인터가 막대 밖으로 나가 끌기가 끊긴다. 포인터를 붙잡지 않는다(클릭이 링크로 가야 한다). */
  const onBarPointerDown = (rowId: string, mode: DragMode, event: ReactPointerEvent<HTMLElement>) => {
    swallowClick.current = false
    if (!canEditContent || event.button !== 0) return
    const before = dateOf(rowId)
    if (before === null) return
    if (mode !== 'move') {
      event.stopPropagation()
      event.preventDefault()
    }
    dragRef.current = { rowId, mode, startX: event.clientX, startY: event.clientY, moved: false, delta: 0, before }
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (d === null) return
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD_PX) return
        d.moved = true
      }
      const delta = dayDeltaFromPx(e.clientX - d.startX, zoom)
      if (delta !== d.delta) {
        d.delta = delta
        setPreview({ rowId: d.rowId, date: dragDate(d.before, d.mode, delta) ?? d.before })
      }
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      dragRef.current = null
      setPreview(null)
    }
    const onUp = () => {
      const d = dragRef.current
      stop()
      if (d === null || !d.moved) return
      swallowClick.current = true
      if (d.delta !== 0) void writeDate(d.rowId, (date) => dragDate(date, d.mode, d.delta))
    }
    const onCancel = () => stop()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  /** 키보드(F-12-13) — Alt+←/→ 하루 옮기기 · Alt+Shift+←/→ 끝 하루 줄이기 · 늘이기. 바뀐 날짜를 스크린 리더에 알린다. */
  const onBarKeyDown = async (row: RowJson, event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canEditContent || !event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const dir = event.key === 'ArrowLeft' ? -1 : 1
    const mode: DragMode = event.shiftKey ? 'end' : 'move'
    const saved = await writeDate(row.id, (date) => dragDate(date, mode, dir))
    if (saved === null) return
    setLive(`${row.title || UNTITLED} · ${saved.start.slice(0, 10)} ~ ${(saved.end ?? saved.start).slice(0, 10)}`)
  }

  /** 날짜 없는 행을 놓은 날에 시작일(하루짜리)로 둔다 — 서버의 답을 줄로 더하고 창을 다시 묻는다. */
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
    setRows((current) => (current.some((r) => r.id === saved.id) ? current.map((r) => (r.id === saved.id ? saved : r)) : [...current, saved]))
    setUndated((n) => Math.max(0, n - 1))
    setLive(`${row.title || UNTITLED} · ${day}`)
    void load(winRef.current)
  }

  /** 날짜 없는 항목을 끌 때 "그 자리의 날"을 재는 함수 — 시간축 영역 밖이면 null. */
  const locateDay = (): ((x: number, y: number) => string | null) => {
    const el = scrollRef.current
    const w = winRef.current
    return (x, y) => {
      if (el === null) return null
      const r = el.getBoundingClientRect()
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null
      return dayAtX(x - r.left + el.scrollLeft, w, zoom)
    }
  }

  const width = windowWidth(win, zoom)
  const ticks = headerTicks(win, zoom, weekStart)
  const nowX = todayX(today, win, zoom)
  const bodyHeight = rows.length * ROW_PX

  // 종속 화살표(TL-4) — 막대와 같은 그리기(끄는 중의 미리보기 포함)에서 나온다
  const bars = new Map<string, { place: NonNullable<ReturnType<typeof placeBar>>; lane: number; start: string; end: string }>()
  rows.forEach((row, lane) => {
    const shown = preview !== null && preview.rowId === row.id ? { type: 'date', date: preview.date } : row.properties[datePropertyId]
    const days = cellDays(shown)
    const place = days === null ? null : placeBar(days.start, days.end, win, zoom)
    if (days !== null && place !== null) bars.set(row.id, { place, lane, start: days.start, end: days.end })
  })
  const arrows = dependencies.flatMap((dep) => {
    const from = bars.get(dep.from)
    const to = bars.get(dep.to)
    if (from === undefined || to === undefined) return []
    const points = arrowPoints(from, to, { rowPx: ROW_PX, headPx: HEAD_PX, gap: ARROW_GAP_PX })
    return [{ dep, points, overlap: dependencyOverlaps(from.end, to.start) }]
  })

  return (
    <div
      data-testid="db-timeline"
      data-zoom={zoom}
      data-from={win.from}
      data-to={win.to}
      data-loading={loading ? 'true' : 'false'}
      className={`flex flex-col gap-2 ${preview !== null ? 'select-none' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" data-testid="timeline-prev" className={BUTTON} onClick={() => moveTo(shiftWindow(win, zoom, -1))}>
          이전
        </button>
        <button type="button" data-testid="timeline-today-button" className={BUTTON} onClick={() => moveTo(windowForToday(today, zoom))}>
          오늘
        </button>
        <button type="button" data-testid="timeline-next" className={BUTTON} onClick={() => moveTo(shiftWindow(win, zoom, 1))}>
          다음
        </button>
        <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
          줌
          <select
            data-testid="timeline-zoom"
            value={zoom}
            onChange={(e) => changeZoom(e.target.value as TimelineZoom)}
            className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-sm dark:border-neutral-700"
          >
            {TIMELINE_ZOOMS.map((z) => (
              <option key={z} value={z}>
                {ZOOM_LABEL[z]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" data-testid="timeline-table-toggle" aria-pressed={showTable} className={BUTTON} onClick={toggleTable}>
          표
        </button>
        {(props.colorProperties.length > 0 || colorBy !== null) && (
          <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
            막대 색
            <select
              data-testid="timeline-color-by"
              value={colorBy ?? ''}
              onChange={(e) => changeColorBy(e.target.value === '' ? null : e.target.value)}
              className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-sm dark:border-neutral-700"
            >
              <option value="">없음</option>
              {props.colorProperties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {canEditStructure && props.dateProperties.length > 1 && (
          <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
            날짜
            <select
              data-testid="timeline-date-property"
              value={datePropertyId}
              onChange={(e) => void changeDateProperty(e.target.value)}
              className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-sm dark:border-neutral-700"
            >
              {props.dateProperties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {canEditDependencies && dependencyShift !== null && (
          <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
            날짜 이동
            <select
              data-testid="timeline-shift-mode"
              value={dependencyShift.mode}
              onChange={(e) => void changeShiftMode(e.target.value as DependencyShift['mode'])}
              className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-sm dark:border-neutral-700"
            >
              {(Object.keys(SHIFT_LABEL) as DependencyShift['mode'][]).map((m) => (
                <option key={m} value={m}>
                  {SHIFT_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
        )}
        {canEditDependencies && dependencyShift !== null && (
          <label className="flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
            <input
              type="checkbox"
              data-testid="timeline-avoid-weekends"
              checked={dependencyShift.avoidWeekends === true}
              onChange={(e) => void changeAvoidWeekends(e.target.checked)}
            />
            주말 피하기
          </label>
        )}
        {undated > 0 && (
          <UndatedList
            count={undated}
            load={(cursor) => panelsApi.loadUndatedRows(workspaceId, viewId, cursor, props.search ?? null)}
            hrefOf={(rowId) => rowOpenHref(workspaceId, rowId, props.peekBase ?? null)}
            place={canEditContent ? { start: locateDay, hover: setDropDay, drop: (row, day) => void placeUndated(row, day) } : undefined}
          />
        )}
        {truncated && <span className="text-amber-700 dark:text-amber-400">행이 많아 일부만 보입니다</span>}
        {error !== null && (
          <span role="alert" className="text-red-600 dark:text-red-400">
            {error}
          </span>
        )}
      </div>

      {cardEdit.node}
      <div className="isolate flex overflow-hidden rounded border border-neutral-200 dark:border-neutral-800">
        {showTable && (
          <div
            ref={tableRef}
            data-testid="timeline-table"
            onScroll={framed ? () => follow(tableRef.current, scrollRef.current) : undefined}
            className={`shrink-0 border-r border-neutral-200 dark:border-neutral-800 ${framed ? 'overflow-y-auto [scrollbar-width:none]' : ''}`}
            // 아래의 여백은 시간축의 가로 스크롤바 자리다 — 끝까지 굴려도 두 쪽의 줄이 나란하게
            style={{ width: TABLE_PX, ...(framed ? { maxHeight: props.maxHeight, paddingBottom: SCROLLBAR_PX } : {}) }}
          >
            <div
              className={`flex items-center border-b border-neutral-200 px-2 text-xs text-neutral-500 dark:border-neutral-800 ${framed ? STICKY_HEAD : ''}`}
              style={{ height: HEAD_PX }}
            >
              제목
            </div>
            {rows.map((row) => (
              <div
                key={row.id}
                data-testid="timeline-table-row"
                data-row-id={row.id}
                data-row-color={rowColors[row.id]?.row}
                className="group/trow flex items-center gap-1 border-b border-neutral-100 px-2 text-sm dark:border-neutral-900"
                style={{ height: ROW_PX }}
              >
                <Link
                  href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                  scroll={false}
                  className={`flex min-w-0 items-center gap-1 truncate hover:underline ${row.title ? '' : 'text-neutral-400'}`}
                >
                  <PageIconView icon={row.icon} fallback />
                  <span className="truncate">{row.title || UNTITLED}</span>
                </Link>
                {/* 연필(DP-1) — 왼쪽 표의 제목 칸에 둔다: 막대에는 끌기 · 양끝 손잡이 · 누르면 행이 열리는 링크가 겹쳐 있어 손이 다투고, 이 칸은 줄마다 제자리라 시간축을
                    굴려도 움직이지 않는다. 제목 줄 끝에 자리를 잡고 있어(보이지 않을 때도) 마우스를 올려도 제목이 밀리지 않는다. 표를 끄면(`표` 단추) 연필도 없다. */}
                {canEditCard(row) && (
                  <span className="ml-auto shrink-0">
                    <CardEditButton
                      title={row.title || UNTITLED}
                      onOpen={(anchor) => cardEdit.open(row, anchor)}
                      className="rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/trow:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
                    />
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        <div
          ref={scrollRef}
          data-testid="timeline-scroll"
          onScroll={framed ? () => follow(scrollRef.current, tableRef.current) : undefined}
          className={`min-w-0 flex-1 ${framed ? 'overflow-auto' : 'overflow-x-auto'}`}
          style={framed ? { maxHeight: props.maxHeight, scrollPaddingTop: HEAD_PX } : undefined}
        >
          <div className="relative" style={{ width, minHeight: HEAD_PX + bodyHeight }}>
            {/* 눈금 — 머리의 글자와 세로 구분선 */}
            {ticks.map((t) => (
              <div
                key={t.key}
                className="absolute top-0 bottom-0 border-l border-neutral-100 dark:border-neutral-900"
                style={{ left: t.left, width: t.width }}
              >
                <div
                  className={`overflow-hidden border-b border-neutral-200 px-1 text-xs whitespace-nowrap text-neutral-500 dark:border-neutral-800 ${framed ? STICKY_HEAD : ''}`}
                  style={{ height: HEAD_PX, lineHeight: `${HEAD_PX}px` }}
                >
                  {t.label}
                </div>
              </div>
            ))}
            {/* 줄 — 행마다 한 줄 */}
            {rows.map((row, index) => {
              const shown = preview !== null && preview.rowId === row.id ? { type: 'date', date: preview.date } : row.properties[datePropertyId]
              const days = cellDays(shown)
              const place = days === null ? null : placeBar(days.start, days.end, win, zoom)
              const title = row.title || UNTITLED
              const inside = place !== null && place.width >= LABEL_INSIDE_MIN_PX
              const barColor = colorOf(row)
              // 조건부 색(RC-2)이 있으면 막대의 바탕은 그것이고, 막대 색(`color_by`)은 테두리로 남는다. 글자는 흰색이 아니라 본문 색
              const painted = rowColors[row.id]?.row
              const badges = place === null ? [] : shownOf(row)
              return (
                <div
                  key={row.id}
                  data-testid="timeline-row"
                  data-row-id={row.id}
                  className="absolute right-0 left-0 border-b border-neutral-100 dark:border-neutral-900"
                  style={{ top: HEAD_PX + index * ROW_PX, height: ROW_PX }}
                >
                  {place !== null && days !== null && (
                    <>
                      <Link
                        href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                        scroll={false}
                        draggable={false}
                        data-testid="timeline-bar"
                        data-color={barColor}
                        data-row-id={row.id}
                        data-row-color={painted}
                        data-paint-edge={painted === undefined ? undefined : true}
                        onPointerDown={(e) => onBarPointerDown(row.id, 'move', e)}
                        onDragStart={(e) => e.preventDefault()}
                        onKeyDown={(e) => void onBarKeyDown(row, e)}
                        onClick={(e) => {
                          if (!swallowClick.current) return
                          swallowClick.current = false
                          e.preventDefault()
                        }}
                        data-start={days.start}
                        data-end={days.end}
                        aria-label={`${title} · ${days.start} ~ ${days.end}`}
                        title={title}
                        className={`absolute top-1.5 flex items-center overflow-hidden px-1 ${canEditContent ? 'cursor-grab touch-none' : ''} text-xs whitespace-nowrap hover:brightness-90 ${
                          painted === undefined ? 'bg-blue-500/80 text-white hover:bg-blue-600' : 'border'
                        } ${
                          place.clippedStart ? '' : 'rounded-l'
                        } ${place.clippedEnd ? '' : 'rounded-r'}`}
                        style={{
                          left: place.left,
                          width: Math.max(place.width, 3),
                          height: ROW_PX - 12,
                          // 글자 색도 여기서 정한다 — `data-color` 에는 편집기의 전역 글자 색(`editor.css`)이 걸려 막대와 같은 색이 된다
                          ...(painted !== undefined
                            ? { color: 'var(--foreground)', ...(barColor === 'default' ? {} : { borderColor: OPTION_DOT_RGB[barColor], borderWidth: 2 }) }
                            : barColor === 'default'
                              ? {}
                              : { backgroundColor: OPTION_DOT_RGB[barColor], color: BAR_TEXT }),
                        }}
                      >
                        {inside ? (
                          badges.length === 0 ? (
                            title
                          ) : (
                            <>
                              <span className="shrink-0">{title}</span>
                              <span className={`ml-1 ${BAR_BADGES_ON_BAR}`}>{badgeNodes(row, badges)}</span>
                            </>
                          )
                        ) : null}
                        {canEditContent && !place.clippedStart && (
                          <span
                            data-testid="timeline-bar-start"
                            aria-hidden
                            className="absolute top-0 bottom-0 left-0 w-1.5 cursor-ew-resize touch-none hover:bg-blue-800/60"
                            onPointerDown={(e) => onBarPointerDown(row.id, 'start', e)}
                          />
                        )}
                        {canEditContent && !place.clippedEnd && (
                          <span
                            data-testid="timeline-bar-end"
                            aria-hidden
                            className="absolute top-0 right-0 bottom-0 w-1.5 cursor-ew-resize touch-none hover:bg-blue-800/60"
                            onPointerDown={(e) => onBarPointerDown(row.id, 'end', e)}
                          />
                        )}
                      </Link>
                      {!inside && (
                        <span
                          aria-hidden
                          data-testid="timeline-bar-label"
                          className={`pointer-events-none absolute text-xs text-neutral-600 dark:text-neutral-400 ${badges.length === 0 ? 'truncate' : 'flex items-center gap-1 overflow-hidden whitespace-nowrap'}`}
                          // 배지가 있으면 줄 끝(시간축의 오른쪽 끝)을 넘지 않게 자른다 — 넘치면 가로 스크롤이 늘어난다
                          style={{
                            left: place.left + Math.max(place.width, 3) + 4,
                            top: 0,
                            height: ROW_PX,
                            lineHeight: `${ROW_PX}px`,
                            ...(badges.length === 0 ? {} : { maxWidth: Math.max(0, width - (place.left + Math.max(place.width, 3) + 4)) }),
                          }}
                        >
                          {badges.length === 0 ? (
                            title
                          ) : (
                            <>
                              <span className="shrink-0">{title}</span>
                              <span className={BAR_BADGES}>{badgeNodes(row, badges)}</span>
                            </>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </div>
              )
            })}
            {/* 종속 관계 화살표(TL-4) — 장식이다(같은 정보가 행의 "선행 작업" 칸에 있다) */}
            {arrows.length > 0 && (
              <svg aria-hidden className="pointer-events-none absolute top-0 left-0" width={width} height={HEAD_PX + bodyHeight}>
                {arrows.map(({ dep, points, overlap }) => (
                  <g
                    key={`${dep.from}>${dep.to}`}
                    data-testid="timeline-arrow"
                    data-from={dep.from}
                    data-to={dep.to}
                    data-overlap={overlap ? 'true' : 'false'}
                    className={overlap ? 'text-red-500' : 'text-neutral-400 dark:text-neutral-500'}
                  >
                    <path d={pathOf(points)} fill="none" stroke="currentColor" strokeWidth={1.5} />
                    <polygon points={arrowHeadPoints(points[points.length - 1]!)} fill="currentColor" />
                  </g>
                ))}
              </svg>
            )}
            {/* 날짜 없는 행을 놓을 날 */}
            {dropDay !== null && (
              <div
                data-testid="timeline-drop-day"
                aria-hidden
                className="pointer-events-none absolute top-0 bottom-0 bg-blue-500/20"
                style={{ left: daysBetween(win.from, dropDay) * DAY_PX[zoom], width: DAY_PX[zoom] }}
              />
            )}
            {/* 오늘 세로선 */}
            {nowX !== null && (
              <div
                data-testid="timeline-today"
                aria-hidden
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-red-500"
                style={{ left: nowX }}
              />
            )}
          </div>
        </div>
      </div>
      {notice && (
        <p role="status" data-testid="db-notice" className="text-sm text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}
      <div data-testid="timeline-live" role="status" aria-live="polite" className="sr-only">
        {live}
      </div>
      {rows.length === 0 && (
        <p className="px-2 text-sm text-neutral-500" data-testid="timeline-empty">
          이 기간에 걸친 행이 없습니다.
        </p>
      )}
    </div>
  )
}

/**
 * 날짜 없는 행(TL-3 ③) — "날짜 없음 N" 단추가 그 행들의 목록을 연다(캘린더의 길 `…/calendar/undated` · 50개씩 · "더 보기"). 열 때마다 처음부터 읽는다.
 * 항목은 누르면 그 행을 열고, 4px 넘게 끌어 시간축에 놓으면 그 날이 시작일이 된다(끄는 동안 목록은 가려 시간축을 비운다).
 */
function UndatedList({
  count,
  load,
  hrefOf,
  place,
}: {
  count: number
  load: (cursor: string | null) => Promise<api.ApiResult<api.RowPage>>
  hrefOf: (rowId: string) => string
  place?: {
    readonly start: () => (x: number, y: number) => string | null
    readonly hover: (day: string | null) => void
    readonly drop: (row: RowJson, day: string) => void
  }
}) {
  const [open, setOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [rows, setRows] = useState<readonly RowJson[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const swallowClick = useRef(false)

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
        setDragging(true)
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
      place.hover(null)
      setDragging(false)
    }
    const onUp = () => {
      stop()
      if (!moved) return
      swallowClick.current = true
      if (target === null) return
      setOpen(false)
      place.drop(row, target)
    }
    const onCancel = () => stop()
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
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid="timeline-undated"
        aria-haspopup="true"
        aria-expanded={open}
        title="날짜 속성이 비어 있어 시간축에 놓이지 않은 행 — 눌러 보기"
        onClick={toggle}
        className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800 hover:bg-amber-100 aria-expanded:bg-amber-100 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900 dark:aria-expanded:bg-amber-900"
      >
        날짜 없음 {count}
      </button>
      {open && (
        // 층이다 — 단추가 오른쪽에 가까우면(좁은 화면 · 본문 안) 그 자리의 목록은 화면 밖으로 나간다
        <AnchoredLayer align="start">
          <div
            role="group"
            aria-label="날짜 없는 행"
            aria-busy={busy}
            data-testid="timeline-undated-panel"
            className={`max-h-80 w-64 overflow-y-auto popover-surface p-1 text-left text-sm font-normal dark:bg-neutral-950 ${dragging ? 'invisible' : ''}`}
          >
            <p className="px-2 pt-0.5 pb-1 text-xs text-neutral-400">날짜가 비어 있어 시간축에 놓이지 않은 행{place ? ' — 끌어 놓으면 그 날이 시작일' : ''}</p>
            {rows === null && busy && (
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
                data-testid="timeline-undated-item"
                data-row-id={row.id}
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
                data-testid="timeline-undated-more"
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
