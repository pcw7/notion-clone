'use client'

/**
 * 갤러리 — DB 심화 2f-1조각 (F-04-05 Gallery view)
 *
 * 정본: 04-database-views.md F-04-05 · 00-canonical-data-model.md §3.6 [보강] 갤러리
 *
 * 04: *"각 행을 커버 이미지가 있는 카드 그리드로 표시한다."* 카드 = 미리보기(2f-2) + 제목(아이콘) + 보이는 속성의 배지(`CardBadges` —
 * 보드와 같은 것).
 *
 * 미리보기는 레이아웃(`view.configuration.gallery` · `gallery.ts`)이 정한다 — **본문의 첫 이미지**(`page_content` · 서버가 행마다 주소를
 * 준다 · `gallery-covers.ts`) 또는 없음. 미리보기가 켜져 있으면 이미지가 없는 카드도 같은 높이의 빈 자리를 둔다 — 04 *"카드 높이는
 * 유지해야 그리드가 흔들리지 않음"*. 이미지가 깨지면(외부 URL 만료) 빈 자리로 돌린다. 카드 폭(작게 · 보통 · 크게)과 맞춤(채우기 · 전체)도
 * 레이아웃이다. 고르는 곳은 도구줄의 "카드" 패널이다.
 *
 * 행은 표와 같은 길로 읽는다(`queryRows` · 필터 · 정렬 · 검색 · "더 보기"). 하위 항목이 켜진 표면 **부모만**이다(03 F-03-18 — 행 라우트 ·
 * 서버 렌더가 `showsParentsOnly` 로 고른다). 카드를 누르면 그 행 페이지가 열린다(8f-1). 카드의 손잡이를 끌거나 제목에서 Alt+← · Alt+→
 * 로 손으로 둔 차례를 바꾼다(10n-61 · 정렬이 없을 때만 — 서버는 표와 같은 `moveViewRow`).
 *
 * "+ 새로 만들기"는 그리드 끝의 카드다(노션처럼). 만들면 그 카드의 제목을 바로 받는다 — 이름 없는 카드가 쌓이지 않게(표 · 보드와 같은
 * 규칙). 템플릿 · 기본 템플릿은 `NewRowMenu` 가 맡는다.
 *
 * 그룹 덩이(G-3a · 정본 [보강 G-3]) — `group` 이 있으면 그 그룹의 카드만: "더 보기"는 그룹 행 라우트 · "새로 만들기"는 그 그룹의 값을
 * 채운다 · 카드 끌기는 덩이 안의 차례(보드 열의 자리 · `within`) · 다른 덩이에 놓으면 그 그룹의 값이 된다(G-3b · 덩이들이 서로를 찾는
 * 자리 `group-lanes.ts` — 표의 덩이 사이 끌기와 같다). 구독은 바깥이 하나로 한다(`live` 거짓).
 */

import type { CardCovers } from '@/lib/database/gallery-covers'
import { CardCoverBox } from './card-cover'
import { rowOpenHref } from '@/lib/database/open-pages'
import Link from '@/app/link'
import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useScreenRouter as useRouter } from './screen-router'

import type { DatabaseAccess } from '@/lib/database/database'
import { canSetDefaultOf, type ViewAccess } from '@/lib/database/linked-access'
import type { RowJson } from '@/lib/database/http'
import type { ViewColumn } from '@/lib/database/view'
import { cellText, parseDraft, readCell, sameValue } from '@/lib/database/cell-format'
import { MAX_QUERY_PAGINATION } from '@/lib/database/limits'
import type { GalleryLayout } from '@/lib/database/gallery'
import { duplicatedRowNote, templateRowNote, type DefaultTemplate } from '@/lib/database/new-row'
import { rowMenuItems } from '@/lib/database/row-menu'
import { RowMenuButton, RowTrashedNotice } from './row-menu-button'
import { PageIconView } from '../../page-icon-view'
import * as api from './table-api'
import type { RowCell } from '@/lib/database/row'
import { EDITED_OUT_OF_VIEW_NOTICE } from '@/lib/database/out-of-view'
import type { PeopleNames, RelationIcons, RelationLabels } from './cell-view'
import { CardBadges } from './card-badges'
import { RowLockMark } from './row-lock-mark'
import { NewRowMenu } from './new-row-menu'
import { SearchEmpty } from './view-search'
import { useRelationLabels } from './use-relation-labels'
import { useRollupValues } from './use-rollup-values'
import { useRowReminders } from './use-row-reminders'
import { EMPTY_ROLLUP_PAGE, type RollupPage } from '@/lib/database/rollup-functions'
import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import { usePeopleNames } from './use-people-names'
import { useAdoptServerValue } from './use-table-changes'
import { writtenVersions } from '@/lib/database/written-versions'
import { useViewDeltaSync } from './use-view-delta-sync'
import { appendPage, deltaFallback, mergeDelta } from '@/lib/database/delta-merge'
import { ownWrites } from '@/lib/database/remote-cells'
import { CardEditButton, useCardEdit } from './use-card-edit'
import { showsCardEdit } from '@/lib/database/card-edit'
import { CARD_FLASH_LAYER, flashablePropertyIds, useCardFlash } from './card-flash'
import {
  cardDropBefore,
  cardDropMark,
  foreignCardDropBefore,
  foreignCardDropMark,
  insertRow,
  reorderRows,
  stepTarget,
  type CardBox,
} from '@/lib/database/row-drag'
import { onDragEscape } from './drag-escape'
import { GroupLanesContext, type GroupLane } from './group-lanes'
import { TAB_DRAG_THRESHOLD } from '@/lib/database/tab-drag'
import { scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../../drag-autoscroll'
import { Highlighted } from './search-term'
import { CARD_PICKED, CardCheck } from './row-check'
import { RowBulkHost } from './row-selection-host'
import { useRowParticipant, useSelectionStore } from './use-row-selection'

const UNTITLED = '제목 없음'

type Editing = { readonly rowId: string; readonly draft: string }

/** 카드 폭 — 그리드 칸의 최소 폭. 칸 수는 컨테이너 폭이 정한다(04 *"그리드 컬럼 수는 컨테이너 폭 기준 자동"*). */
const CARD_GRID: Readonly<Record<GalleryLayout['cover_size'], string>> = {
  small: 'grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]',
  medium: 'grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]',
  large: 'grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]',
}

/** 카드 사이의 간격(px) — 격자의 `gap-3`. 끄는 동안의 막대가 그 가운데에 선다. */
const CARD_GAP = 12

/** 표시 순서가 뒤에 오는 응답인가. 버전은 bigint 문자열이다. */
const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

export function DatabaseGallery(props: {
  workspaceId: string
  viewId: string
  dataSourceId: string
  tableName: string
  /** 보이는 컬럼만, 뷰 순서로. 카드의 배지가 이 순서다(제목은 카드 머리라 뺀다). */
  columns: ViewColumn[]
  /** 첫 페이지 — 새 배열을 주면 받아들인다(서버 화면을 다시 불렀다). 같은 것이면 같은 배열을 준다. */
  rows: readonly RowJson[]
  hasMore: boolean
  nextCursor: string | null
  relationLabels: RelationLabels
  relationIcons: RelationIcons
  /** 사람 칸의 이름(6g-2) — 첫 화면의 것은 서버가 준다. */
  peopleNames?: PeopleNames
  access: DatabaseAccess
  /** 뷰 안의 일(카드의 차례 · 기본 템플릿)에 쓰는 그릇의 권한(N-2 · `linked-access.ts`) — 없으면 `access` 와 같다. */
  viewAccess?: ViewAccess
  defaultTemplate?: DefaultTemplate | null
  /** 뷰 검색어(2e-2) — "더 보기"도 같은 검색어를 싣는다. */
  search?: string | null
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250 · `use-table-changes.ts`). */
  /** 행을 여는 주소의 바탕(8n-1 · F-02-20) — 지금 데이터베이스 화면의 주소면 피크로, null 이면 행 화면으로(전체 페이지). */
  peekBase?: string | null
  renderedAt?: number
  /** 레이아웃(2f-2) — 미리보기 · 카드 폭 · 맞춤. */
  layout: GalleryLayout
  /** 첫 페이지의 카드 미리보기(행 id → 이미지 주소 · 내장 커버의 배경 — PC-5). "더 보기"의 것은 응답이 함께 준다. */
  covers: CardCovers
  /** 첫 페이지의 rollup 값(10n-33 · 서버 렌더가 계산해 준다) — 카드의 배지. 그 뒤에 온 카드의 것은 `useRollupValues` 가 받는다. */
  rollupValues?: RollupPage
  /** 수식의 계획(10n-34 · 서버 렌더가 뷰의 컬럼 전부로 만든다) — 카드의 수식 배지를 그 카드의 칸으로 계산한다. */
  formulaPlan?: FormulaPlan | null
  /** 손으로 둔 차례로 서는가 — 살아 있는 정렬이 없다(10n-61). 참이면 고칠 수 있는 사람에게 카드 끌기를 연다. */
  manualOrder?: boolean
  /** 그룹 덩이(G-3a) — 그 그룹의 카드만 읽고 · "새로 만들기"는 그 그룹의 값(`cells`)을 채운다 · 끌기는 덩이 안의 차례. */
  group?: { readonly key: string; readonly cells: readonly RowCell[]; readonly accepts?: boolean; readonly multi?: boolean } | null
  /** 표 변경을 스스로 구독하는가(기본 참) — 그룹 덩이는 바깥이 하나로 한다(G-3a ③). */
  live?: boolean
  /** 그룹 덩이의 여러 행 고르기(MR-2) — 덩이의 자리(사이 고르기의 순서) · 접힌 덩이(그 카드는 고르지 않는다). */
  selectionRank?: number
  selectionHidden?: boolean
}) {
  const { workspaceId, viewId, dataSourceId, tableName, columns, access } = props
  // 뷰 안의 일(카드의 차례 · 기본 템플릿)은 그릇의 권한이다(N-2) — 소유한 소스의 뷰는 `access` 와 같다.
  const viewAccess: ViewAccess = props.viewAccess ?? access
  const router = useRouter()
  const [rows, setRowsState] = useState<readonly RowJson[]>(props.rows)
  /**
   * 지금 카드의 동기 사본 · 바꾼 횟수(RT-5) — 모든 갱신이 여기를 거친다(보드의 `update` 와 같다). 델타를 묻는 사이 바뀌었으면 그 답(옛 목록의
   * 것)을 버리고 다시 묻는다.
   */
  const rowsRef = useRef(rows)
  const localSeq = useRef(0)
  const setRows = (next: readonly RowJson[] | ((current: readonly RowJson[]) => readonly RowJson[])) => {
    localSeq.current += 1
    rowsRef.current = typeof next === 'function' ? next(rowsRef.current) : next
    setRowsState(rowsRef.current)
  }
  const [cursor, setCursor] = useState<string | null>(props.hasMore ? props.nextCursor : null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditingState] = useState<Editing | null>(null)
  const [defaultTemplate, setDefaultTemplate] = useState<DefaultTemplate | null>(props.defaultTemplate ?? null)
  /** 보낼 카드 옮기기의 줄(10n-61) — 보내는 동안은 서버 렌더를 받아들이지 않는다(옛 차례로 튀지 않게). */
  const moveChain = useRef<Promise<void>>(Promise.resolve())
  const [pendingMoves, setPendingMoves] = useState(0)
  const [covers, setCovers] = useState<CardCovers>(props.covers)
  /** 불러오다 깨진 이미지 — 빈 자리로 돌린다(같은 주소를 다시 묻지 않는다). */
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())
  const markBroken = (src: string) => setBroken((current) => (current.has(src) ? current : new Set(current).add(src)))
  // 표 변경 알림(2k-3 · F-04-24) — 다른 곳에서 바뀌면 바뀐 카드만 합친다(RT-5 · 아래 `useViewDeltaSync`). 확신이 없으면 서버 렌더를 다시
  // 부르고 첫 페이지 · 미리보기를 받아들인다. 만들기 · 편집 · 더 보기 중이면 끝난 뒤에. 다시 읽으면 "더 보기"로 더 읽은 카드는 첫 페이지로
  // 돌아간다(§7).
  const galleryBusy = loadingMore || busy || editing !== null || pendingMoves > 0
  const galleryBusyRef = useRef(galleryBusy)
  const cursorRef = useRef(cursor)
  useEffect(() => {
    galleryBusyRef.current = galleryBusy
    cursorRef.current = cursor
  })
  useAdoptServerValue(props.rows, galleryBusy, (next) => {
    setRows(next)
    setCursor(props.hasMore ? props.nextCursor : null)
  }, {
    // 옮기기 · 만들기보다 먼저 그려진 서버 화면은 버리고 다시 부른다(FX-21)
    writing: pendingMoves > 0 || busy,
    outdated: (next) => writtenVersions.outdated(next),
    reread: () => router.refresh(),
  })
  useAdoptServerValue(props.covers, galleryBusy, setCovers)
  const { layout } = props
  const showCover = layout.cover !== 'none'
  /** 이 갤러리에서 만든 카드 — "더 보기"가 남았으면 서버의 자리는 그 너머지만 끝에 남긴다(`delta-merge.ts` 의 머리말 · IB-5a). */
  const made = useRef(new Set<string>())
  const editingRef = useRef<Editing | null>(null)
  const setEditing = (next: Editing | null) => {
    editingRef.current = next
    setEditingState(next)
  }
  const titleInputRef = useRef<HTMLInputElement>(null)

  /** Enter · Esc 로 제목 칸을 닫은 카드 — 포커스가 body 로 떨어지지 않게 그 카드의 제목으로 돌린다(보드와 같다 · IB-5a). */
  const closedBy = useRef<string | null>(null)
  const gridRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const closed = closedBy.current
    closedBy.current = null
    if (editing !== null) titleInputRef.current?.focus()
    else if (closed !== null) gridRef.current?.querySelector<HTMLElement>(`[data-row-id="${closed}"] [data-testid="db-gallery-open"]`)?.focus({ preventScroll: true })
  }, [editing?.rowId]) // eslint-disable-line react-hooks/exhaustive-deps -- 새 카드가 설 때 · 제목 칸을 닫을 때만 포커스를 준다

  const titleColumn = columns.find((c) => c.type === 'title') ?? null
  const badgeColumns = columns.filter((c) => c.type !== 'title')
  const { labels, icons: relationIcons } = useRelationLabels(workspaceId, props.relationLabels, props.relationIcons, rows, columns)
  // 사람 칸의 이름(6g-2) — 카드의 배지
  const { names: peopleNames } = usePeopleNames(workspaceId, props.peopleNames ?? {}, rows, columns)
  // rollup 칸의 값(10n-33) — 카드의 배지. 신호로 서버 렌더를 다시 부르면 다시 계산된 것을 받아들인다(카드와 같은 때)
  const serverRollups = props.rollupValues ?? EMPTY_ROLLUP_PAGE
  const { page: rollups, adopt: adoptRollups, refresh: refreshRollups } = useRollupValues(workspaceId, dataSourceId, serverRollups, rows, columns)
  // 카드의 날짜 종(10n-76) — 서버가 다시 그릴 때마다(`renderedAt`) 다시 읽는다
  const [reminders] = useRowReminders(workspaceId, dataSourceId, rows, columns.some((c) => c.type === 'date'), props.renderedAt)
  useAdoptServerValue(serverRollups, galleryBusy, adoptRollups)

  // ── 바뀐 카드만(RT-5 · 정본 X-5 의 단계 ㉑ ㉖) ──
  // 묶지 않은 갤러리는 평평한 목록이다 — 표와 같은 자리(`place` · 더 보기 커서)와 합치기(`mergeDelta`). 새로 선 카드의 미리보기는 델타가
  // 싣는다. 카드의 부모만(하위 항목)은 서버가 자리를 주지 않는다(`placed: false` → 다시 읽기). 그룹 덩이는 바깥이 다시 읽는다(G-3a).
  const cardFlash = useCardFlash(gridRef)
  const syncStats = useViewDeltaSync({
    workspaceId,
    dataSourceId,
    viewId,
    busy: galleryBusy,
    enabled: props.live !== false,
    renderedAt: props.renderedAt,
    deltaCapable: !props.group,
    server: props.rows,
    attempt: async (after) => {
      const at = localSeq.current
      const page = cursorRef.current
      const result = await api.loadDelta(workspaceId, dataSourceId, viewId, after, { search: props.search ?? null, page, covers: showCover })
      // 묻는 사이 이 화면에서 바꾸거나 더 읽었다 — 그 답은 옛 목록의 것이다
      if (localSeq.current !== at || cursorRef.current !== page || galleryBusyRef.current) return { kind: 'retry' }
      if (!result.ok || result.value === null) return { kind: 'full', cursor: null }
      const delta = result.value
      if (deltaFallback(delta) !== null) return { kind: 'full', cursor: delta.cursor }
      if (delta.rows.length > 0) {
        const previous = rowsRef.current
        // 빠진 카드는 남기지 않는다(조건 밖 표시가 없다 — 고친 카드는 안내만 · 10n-16)
        const merged = mergeDelta({ previous, outside: new Set(), touched: new Set(), rows: delta.rows, hasMore: page !== null, made: made.current })
        if (!merged.ok) return { kind: 'full', cursor: delta.cursor }
        if (delta.covers !== undefined) {
          const more = delta.covers
          setCovers((current) => ({ ...current, ...more }))
        }
        if (merged.changed) {
          rowsRef.current = merged.rows
          setRowsState(merged.rows)
          cardFlash.flash(previous, merged.rows, flashablePropertyIds(columns))
          refreshRollups(merged.rows.map((r) => r.id))
        }
      }
      return { kind: 'applied', cursor: delta.cursor, behind: delta.behind }
    },
  })
  // 수식 칸의 값(10n-34) — 카드의 배지. 그 카드의 칸으로 여기서 계산한다(표와 같은 함수)
  const formulas = useMemo(() => (props.formulaPlan ? formulaEvaluator(props.formulaPlan) : null), [props.formulaPlan])
  const formulaValues = useMemo(() => formulaValuesByRow(formulas, rows, columns), [formulas, rows, columns])

  /** 서버가 준 행으로 갈아 끼운다. 늦게 온(버전이 낮은) 응답은 버린다. */
  const takeRow = (row: RowJson) => {
    writtenVersions.note(row)
    setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
  }

  // 카드에서 속성 고치기(EC-1) — 레코드(`DatabaseTable variant="record"`)를 카드 곁에 띄운다. 열린 행은 여기(갤러리)가 들고 있어 카드가 다시
  // 그려지거나 필터 밖으로 나가도 닫히지 않는다. 레코드에서 값이 바뀌면 카드의 배지가 바로 바뀐다(`takeRow` — 낙관적인 값 · 서버의 답 · 되돌림 모두)
  const cardEdit = useCardEdit({
    columns: badgeColumns,
    tableProps: {
      workspaceId,
      viewId,
      dataSourceId,
      access,
      viewAccess,
      relationLabels: labels,
      relationIcons,
      peopleNames,
      rollupValues: rollups,
      formulaPlan: props.formulaPlan,
      search: props.search ?? null,
    },
    onRowChange: (row) => {
      const shown = rows.find((r) => r.id === row.id)
      takeRow(row)
      // 버전이 그대로면 낙관적인 값이거나 되돌림이다 — 서버의 값은 아직 바뀌지 않았으니 묻지 않는다
      if (shown?.version === row.version) return
      if (badgeColumns.some((c) => c.type === 'rollup')) refreshRollups([row.id])
    },
    // 팝오버의 저장도 이 화면의 쓰기다(FX-22)
    onSaving: (delta) => setPendingMoves((n) => n + delta),
    onOutOfView: () => setNotice(EDITED_OUT_OF_VIEW_NOTICE),
    onLateFailure: (rowId, revert, message) => {
      setRows((current) => current.map((r) => (r.id === rowId ? revert(r) : r)))
      setError(message)
    },
  })
  const canEditCard = (row: RowJson) => showsCardEdit({ canEditContent: access.canEditContent, locked: row.locked, columns: badgeColumns })

  // F-03-17: 누적 10,000건 상한. 여기서 멈춘다(표와 같다).
  const reachedCap = rows.length >= MAX_QUERY_PAGINATION

  const loadMore = async () => {
    if (cursor === null || loadingMore || reachedCap) return
    setLoadingMore(true)
    setError(null)
    // 그룹 덩이(G-3a)면 그 그룹의 다음 페이지 — 그룹별 커서(F-04-15)
    const result = props.group
      ? await api.loadGroupRows(workspaceId, viewId, props.group.key, cursor, props.search)
      : await api.loadRows(workspaceId, viewId, cursor, undefined, props.search)
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    // 그사이 "+ 새로 만들기"로 붙인 행이 다음 페이지에 또 올 수 있다 — 왔으면 제자리에 선다.
    setRows((current) => appendPage(current, result.value.rows, made.current))
    setCursor(result.value.hasMore ? result.value.nextCursor : null)
    if (result.value.covers) {
      const more = result.value.covers
      setCovers((current) => ({ ...current, ...more }))
    }
  }

  /** `templateId` 가 `null` 이면 빈 카드다. */
  const addCard = async (templateId: string | null) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    // 그룹 덩이(G-3a)면 그 그룹의 값을 채운다 — 템플릿의 값을 덮는다(표의 그룹과 같다)
    const result = await api.createRowFrom(workspaceId, viewId, { templateId, cells: props.group ? [...props.group.cells] : [] })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    // 이 탭의 쓰기 — 돌아온 델타에서 이 카드를 칠하지 않는다(RT-5 ㉖)
    ownWrites.note(row.id)
    made.current.add(row.id)
    setRows((current) => [...current, row])
    setNotice(templateRowNote(result.value.skippedPages, result.value.skippedLinks))
    // ★ 초안은 그 카드의 **지금 제목**이다 — 템플릿이 준 제목을 빈 글자로 덮지 않는다(표 · 보드와 같은 이유).
    if (access.canEditContent && titleColumn !== null) {
      setEditing({ rowId: row.id, draft: cellText(readCell('title', row.properties[titleColumn.propertyId])) })
    }
  }

  // ── 카드 메뉴의 복제 · 휴지통(RW-1) ───────────────────────────────────

  /** 방금 휴지통으로 보낸 카드 — "되돌리기" 의 대상. 다음 복제 · 휴지통 · 되돌림이 이 안내를 갈아 끼운다. */
  const [trashed, setTrashed] = useState<{ readonly rowId: string; readonly title: string } | null>(null)
  const [undoing, setUndoing] = useState(false)

  /** 카드 복제(DR-1) — 사본은 원본 바로 뒤 카드다. 서버의 답을 그대로 끼운다(다시 읽지 않는다 — "더 보기" 로 모은 카드를 버리지 않는다). */
  const duplicateCard = async (rowId: string) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    setTrashed(null)
    const result = await api.duplicateRow(workspaceId, rowId)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    ownWrites.note(row.id)
    setRows((current) => {
      const at = current.findIndex((r) => r.id === rowId)
      if (at < 0 || current.some((r) => r.id === row.id)) return current
      return [...current.slice(0, at + 1), row, ...current.slice(at + 1)]
    })
    setNotice(duplicatedRowNote(result.value.skippedPages, result.value.skippedLinks))
  }

  /** 카드를 휴지통으로(TR-2) — 성공하면 그 카드를 뺀다(삭제 델타와 같은 결과) · 안내에 "되돌리기". */
  const trashCard = async (rowId: string) => {
    const row = rowsRef.current.find((r) => r.id === rowId)
    if (row === undefined || busy) return
    setError(null)
    setNotice(null)
    const result = await api.trashRow(workspaceId, rowId)
    if (!result.ok) {
      setError(result.message)
      return
    }
    ownWrites.note(rowId)
    setRows((current) => current.filter((r) => r.id !== rowId))
    setTrashed({ rowId, title: row.title })
  }

  /** 되돌리기 — 휴지통 복원과 같은 서버 길. 되살린 카드는 서버 화면을 다시 불러 제자리에 받는다(표 변경 신호도 같은 결과를 준다). */
  const undoTrash = async () => {
    if (trashed === null || undoing) return
    setUndoing(true)
    setError(null)
    const result = await api.restoreRow(workspaceId, trashed.rowId)
    setUndoing(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setTrashed(null)
    router.refresh()
  }

  const menuItems = rowMenuItems({ canCreateRows: access.canCreateRows, canEditContent: access.canEditContent, peekAvailable: props.peekBase != null })

  // ── 여러 카드 고르기(MR-2) — 그룹 덩이면 저장소와 막대는 바깥(`grouped-rows.tsx`)에 하나 ──
  const { store: selectionStore, shared: sharedBar } = useSelectionStore()
  const selectable = access.canCreateRows || access.canEditContent
  useRowParticipant(selectionStore, selectable, {
    rank: () => props.selectionRank ?? 0,
    ids: () => (props.selectionHidden ? [] : rowsRef.current.map((r) => r.id)),
    hasMore: () => !props.selectionHidden && cursor !== null,
    apply: (change, patch) => {
      if (change.kind === 'reload') {
        router.refresh()
        return
      }
      // 함께 끌어 옮겼다(MR-3) — 제 덩이 키를 주고 받은 것을 그린다
      if (change.kind === 'moved') {
        setRows((current) => patch.rows(current, props.group?.key))
        for (const id of change.ids) ownWrites.note(id)
        refreshRollups(change.ids.filter((id) => rowsRef.current.some((r) => r.id === id)))
        return
      }
      setRows(patch.rows)
      if (change.kind === 'set') {
        refreshRollups(change.rows.map((r) => r.id))
        // 값이 바뀌어 차례(정렬) · 덩이(그룹)가 달라질 수 있다 — 서버 화면이 정한다
        if (!props.manualOrder || props.group) router.refresh()
      } else if (props.group || (change.kind === 'duplicated' && showCover)) {
        // 덩이 머리의 개수 · 사본의 미리보기는 서버가 안다
        router.refresh()
      }
    },
  })

  const commitTitle = async () => {
    const e = editingRef.current
    if (e === null || titleColumn === null) return
    // Enter 와 blur 가 같은 편집을 두 번 저장하지 않게 먼저 닫는다.
    setEditing(null)
    const row = rows.find((r) => r.id === e.rowId)
    if (row === undefined) return
    const previous = readCell('title', row.properties[titleColumn.propertyId])
    const parsed = parseDraft('title', e.draft, previous)
    if (!parsed.ok) {
      setError(parsed.message)
      return
    }
    if (sameValue(previous, parsed.value)) return
    const withValue = (r: RowJson, value: typeof parsed.value): RowJson => ({
      ...r,
      title: cellText(value),
      properties: { ...r.properties, [titleColumn.propertyId]: value },
    })
    setRows((current) => current.map((r) => (r.id === e.rowId ? withValue(r, parsed.value) : r)))
    ownWrites.note(e.rowId, titleColumn.propertyId)
    // 뷰를 실어 보낸다 — 고친 카드가 조건 밖이면 곧 빠지므로 그 까닭을 말한다(10n-16)
    const result = await api.updateCellInView(workspaceId, e.rowId, titleColumn.propertyId, parsed.value, { id: viewId, search: props.search ?? null })
    ownWrites.note(e.rowId, titleColumn.propertyId)
    if (!result.ok) {
      setRows((current) => current.map((r) => (r.id === e.rowId ? withValue(r, previous) : r)))
      setError(result.message)
      return
    }
    takeRow(result.value.row)
    if (result.value.inView === false) setNotice(EDITED_OUT_OF_VIEW_NOTICE)
  }

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    closedBy.current = editingRef.current?.rowId ?? null
    if (event.key === 'Enter') void commitTitle()
    else setEditing(null)
  }

  // ── 카드 끌기(10n-61 · F-04-01 · HANDOFF §3.2-297) ─────────────────
  /** 손으로 둔 차례를 바꿀 수 있는가 — 고칠 수 있고 정렬이 없다(서버 렌더가 `manualOrder` 로 준다 · 서버도 `sorted` 로 거부). */
  const canReorder = viewAccess.canEditContent && props.manualOrder === true
  /**
   * 잡은 카드 · 잡은 자리 · 끌기가 시작됐는가 · 지금 표시를 그리게 한 다른 덩이(G-3b — 떠나면 그 표시를 지운다) · 함께 끌리는 카드(MR-3 · 화면의
   * 차례) · 흐림 · 배지를 거두는 함수.
   */
  const cardGrab = useRef<{ id: string; x: number; y: number; active: boolean; lane: GroupLane | null; moving: readonly string[]; end?: () => void } | null>(null)
  /** 카드 끌기의 가장자리 자동 스크롤(AS-1) — 멈추는 함수 · 마지막 포인터 위치 · 지금 렌더의 판정(루프가 낡은 값을 쓰지 않게). */
  const cardScrollStop = useRef<(() => void) | null>(null)
  const cardPoint = useRef({ x: 0, y: 0 })
  const cardTrack = useRef<((grab: NonNullable<typeof cardGrab.current>, x: number, y: number) => void) | null>(null)
  useEffect(() => () => cardScrollStop.current?.(), [])
  /** 그룹 덩이들이 서로를 찾는 자리(G-3b) — 그룹 화면 밖이면 null. */
  const lanes = useContext(GroupLanesContext)
  /** 다른 덩이에서 끌어 오는 카드가 놓일 세로 막대(G-3b) — 격자의 왼쪽 위에서 잰 자리. */
  const [laneMark, setLaneMark] = useState<{ x: number; top: number; height: number } | null>(null)
  const [draggingCard, setDraggingCard] = useState<string | null>(null)
  /** 놓일 자리의 세로 막대 — 격자의 왼쪽 위에서 잰 자리. */
  const [cardMark, setCardMark] = useState<{ x: number; top: number; height: number } | null>(null)
  const cardBoxes = (without?: readonly string[]): CardBox[] =>
    [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-testid="db-gallery-card"]') ?? [])]
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { id: el.dataset.rowId ?? '', left: r.left, top: r.top, width: r.width, height: r.height }
      })
      .filter((box) => without?.includes(box.id) !== true)
  /** 고른 카드를 함께(MR-3 · 정본 [보강 MR-3]) — `key` 덩이(묶지 않았으면 `''`)의 `before` 앞에. 그리기 · 요청은 `multi-drag.ts`. */
  const dropMany = (ids: readonly string[], key: string, before: string | null) => {
    const drop = {
      store: selectionStore, workspaceId, viewId, ids, target: { key, beforeRowId: before },
      group: props.group, here: rowsRef.current, search: props.search ?? null,
      chain: moveChain, setPendingMoves, setError, setNotice,
    }
    import('./multi-drag').then(({ dropOnList }) => dropOnList(drop), () => setError('끌어 옮기기를 불러오지 못했습니다'))
  }
  /** 이 카드를 `before` 앞에 — 화면을 먼저 그 차례로 그리고 요청은 줄 세워 차례로(표 10n-60 과 같다). 거절되면 까닭을 말하고 서버 렌더를 다시 부른다. */
  const moveCardTo = (rowId: string, before: string | null) => {
    setRows((current) => reorderRows(current, rowId, before))
    setPendingMoves((n) => n + 1)
    const group = props.group
    moveChain.current = moveChain.current.then(async () => {
      // 그룹 덩이면 덩이 안의 차례 — 보드 열의 자리 · 셀은 쓰지 않는다(`within` · G-3a ④)
      const result = group
        ? await api.moveCard(workspaceId, viewId, { rowId, groupKey: group.key, beforeRowId: before, search: props.search ?? null, within: true })
        : await api.moveTableRow(workspaceId, viewId, rowId, before)
      setPendingMoves((n) => n - 1)
      if (!result.ok) {
        setError(result.message)
        router.refresh()
      }
    })
  }
  /**
   * 다른 덩이로(G-3b · 정본 [보강 G-3] ⑤) — 그 그룹의 값이 된다(`within` 없이 · 표의 덩이 사이 끌기와 같다). 이 덩이에서 먼저 빼고, 서버의
   * 답(새 값의 카드)을 그 덩이가 받는다. 거절되면 까닭을 말하고 서버 렌더를 다시 부른다(덩이들이 제 첫 페이지를 받아들인다).
   */
  const moveCardToLane = (rowId: string, key: string, lane: GroupLane, before: string | null) => {
    if (!rows.some((r) => r.id === rowId)) return
    ownWrites.note(rowId)
    setRows((current) => current.filter((r) => r.id !== rowId))
    setPendingMoves((n) => n + 1)
    moveChain.current = moveChain.current.then(async () => {
      const result = await api.moveCard(workspaceId, viewId, {
        rowId,
        groupKey: key,
        beforeRowId: before,
        search: props.search ?? null,
        ...(props.group ? { fromGroupKey: props.group.key } : {}),
      })
      setPendingMoves((n) => n - 1)
      if (!result.ok) {
        setError(result.message)
        lane.reload()
        return
      }
      writtenVersions.note(result.value.row)
      lane.receive(result.value.row, before, result.value.inView)
    })
  }
  const onGripPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, rowId: string) => {
    if (!canReorder || event.button !== 0) return
    event.preventDefault()
    cardGrab.current = { id: rowId, x: event.clientX, y: event.clientY, active: false, lane: null, moving: [rowId] }
  }
  useEffect(() => {
    if (!canReorder) return
    /** 이 포인터 자리에서 놓으면 어디인가 — 움직였을 때 · 굴린 뒤(자동 스크롤 · 휠 · AS-1)에 같이 쓴다. 카드 자리는 늘 지금 화면에서 잰다. */
    const track = (g: NonNullable<typeof cardGrab.current>, clientX: number, clientY: number) => {
      // 다른 덩이 위면(G-3b) 그 덩이가 제 막대를 그린다 — 이 덩이의 막대는 지운다
      const foreign = lanes !== null && props.group ? lanes.laneAt(clientY, props.group.key) : null
      if (g.lane !== null && g.lane !== foreign?.lane) g.lane.preview(null)
      g.lane = foreign?.lane ?? null
      if (foreign !== null) {
        setCardMark(null)
        foreign.lane.preview({ x: clientX, y: clientY }, g.moving)
        return
      }
      const mark = cardDropMark(cardBoxes(), g.moving, clientX, clientY, cursor !== null, CARD_GAP)
      const origin = gridRef.current?.getBoundingClientRect()
      setCardMark(mark === null || origin === undefined ? null : { x: mark.x - origin.left, top: mark.top - origin.top, height: mark.height })
    }
    cardTrack.current = track
    const onPointerMove = (event: PointerEvent) => {
      const g = cardGrab.current
      if (g === null) return
      if (!g.active && Math.hypot(event.clientX - g.x, event.clientY - g.y) <= TAB_DRAG_THRESHOLD) return
      cardPoint.current = { x: event.clientX, y: event.clientY }
      if (!g.active) {
        g.active = true
        setDraggingCard(g.id)
        // 고른 카드를 잡았으면 고른 것이 함께 간다(MR-3) — 값을 못 쓰는 사람은 다른 덩이의 카드를 끌어오지 못한다
        const picked = selectionStore.dragging(g.id)
        g.moving = props.group && !access.canEditContent ? picked.filter((id) => rowsRef.current.some((r) => r.id === id)) : picked
        if (g.moving.length > 1) {
          void import('./multi-drag').then(({ showDragging }) => {
            if (cardGrab.current === g) g.end = showDragging(gridRef.current, g.moving, cardPoint.current.x, cardPoint.current.y)
          })
        }
        // 가장자리 자동 스크롤(AS-1) — 세로는 갤러리를 담은 스크롤 틀. 굴리면 포인터 아래 카드가 바뀌니 마지막 포인터 자리로 다시 판정한다
        const grid = gridRef.current
        const yBox = grid === null ? document.scrollingElement : scrollerOf(grid)
        cardScrollStop.current?.()
        cardScrollStop.current =
          yBox === null
            ? null
            : startEdgeScroll({
                targets: () => [{ element: yBox, axis: 'y' }],
                point: () => cardPoint.current,
                scrolled: () => {
                  const grab = cardGrab.current
                  if (grab !== null && grab.active) cardTrack.current?.(grab, cardPoint.current.x, cardPoint.current.y)
                },
              })
      }
      track(g, event.clientX, event.clientY)
    }
    const onPointerUp = (event: PointerEvent) => {
      const g = cardGrab.current
      cardGrab.current = null
      cardScrollStop.current?.()
      cardScrollStop.current = null
      if (g === null || !g.active) return
      g.end?.()
      setDraggingCard(null)
      setCardMark(null)
      g.lane?.preview(null)
      const foreign = lanes !== null && props.group ? lanes.laneAt(event.clientY, props.group.key) : null
      if (foreign !== null) {
        const into = foreign.lane.dropAt({ x: event.clientX, y: event.clientY }, g.moving)
        if (into === undefined) return
        if (g.moving.length > 1) dropMany(g.moving, foreign.key, into)
        else moveCardToLane(g.id, foreign.key, foreign.lane, into)
        return
      }
      const before = cardDropBefore(cardBoxes(), g.moving, event.clientX, event.clientY, cursor !== null)
      if (before === undefined) return
      if (g.moving.length > 1) dropMany(g.moving, props.group?.key ?? '', before)
      else moveCardTo(g.id, before)
    }
    const onPointerCancel = () => {
      cardGrab.current?.lane?.preview(null)
      cardGrab.current?.end?.()
      cardGrab.current = null
      cardScrollStop.current?.()
      cardScrollStop.current = null
      setDraggingCard(null)
      setCardMark(null)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    const stopEscape = onDragEscape(() => cardGrab.current?.active === true, onPointerCancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      stopEscape()
    }
  })
  // 이 덩이를 차선으로 올린다(G-3b) — 끄는 덩이가 이 격자에 막대를 그리게 하고 옮긴 카드를 넘긴다. 렌더마다 다시 올린다(지금의 카드 · 더 보기를
  // 그대로 읽게 — 표의 차선과 같다)
  useEffect(() => {
    if (lanes === null || !props.group || !canReorder) return
    // 채울 값이 없는 범주(10n-27)에는 놓지 못한다 — 막대도 서지 않는다. 다른 덩이에 놓으면 그 그룹의 값이 되므로 내용을 고칠 수 없으면(내 나만 보는 뷰의 손 순서만 열린
    // 사람 — OV-2) 놓는 자리가 서지 않는다
    const accepts = props.group.accepts !== false && access.canEditContent
    const more = cursor !== null
    return lanes.register(props.group.key, {
      bounds: () => gridRef.current?.closest<HTMLElement>('[data-testid="db-group"]')?.getBoundingClientRect() ?? null,
      dropAt: (point, moving) => (accepts ? foreignCardDropBefore(cardBoxes(moving), point.x, point.y, more) : undefined),
      preview: (point, moving) => {
        const origin = gridRef.current?.getBoundingClientRect()
        // 카드가 없으면 격자의 머리에(새 카드 칸의 높이)
        const empty = origin === undefined ? null : { x: origin.left + CARD_GAP / 2, top: origin.top, height: 96 }
        const mark = point === null || !accepts ? null : foreignCardDropMark(cardBoxes(moving), point.x, point.y, more, CARD_GAP, empty)
        setLaneMark(mark === null || origin === undefined ? null : { x: mark.x - origin.left, top: mark.top - origin.top, height: mark.height })
      },
      receive: (row, before, inView) => {
        setRows((current) => [...insertRow(current, row, before)])
        // 옮긴 카드가 뷰의 조건 밖이 됐다 — 곧 빠지므로 까닭을 말한다(10n-16 과 같은 말)
        if (!inView) setNotice(EDITED_OUT_OF_VIEW_NOTICE)
      },
      reload: () => router.refresh(),
    })
  })
  const dropMark = cardMark ?? laneMark

  /** 카드 제목에서 Alt+← · Alt+→ — 읽는 차례로 한 칸. 초점은 React 가 커밋 뒤에 돌려준다(10n-57). */
  const onCardKeyDown = (event: KeyboardEvent<HTMLAnchorElement>, rowId: string) => {
    if (!canReorder || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const ids = rows.map((r) => r.id)
    const target = stepTarget(ids, ids.indexOf(rowId), event.key === 'ArrowLeft' ? 'up' : 'down', cursor !== null)
    if (target !== undefined) moveCardTo(rowId, target)
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={tableName || UNTITLED}>
      <ul
        data-testid="db-gallery"
        data-card-size={layout.cover_size}
        ref={gridRef}
        aria-busy={pendingMoves > 0 || undefined}
        // 마지막 맞추기가 델타였나 다시 읽기였나 · 센 수(RT-5 — 검사용 · 그리지 않는다)
        data-sync={syncStats.last ?? undefined}
        data-sync-delta={syncStats.delta}
        data-sync-full={syncStats.full}
        className={`relative grid gap-3 ${CARD_GRID[layout.cover_size]}`}
      >
        {/* 놓을 자리 — 이 덩이의 카드를 끌 때(`cardMark`) · 다른 덩이의 카드를 이리로 끌 때(`laneMark` · G-3b) */}
        {dropMark !== null && (
          <li
            aria-hidden
            data-testid="db-gallery-drop-mark"
            style={{ left: dropMark.x - 1, top: dropMark.top, height: dropMark.height }}
            className="pointer-events-none absolute z-10 w-0.5 bg-blue-500"
          />
        )}
        {rows.map((row) => (
          <li
            key={row.id}
            data-row-id={row.id}
            data-testid="db-gallery-card"
            data-dragging={draggingCard === row.id ? 'true' : undefined}
            data-remote-changed={cardFlash.flashed.get(row.id)}
            style={draggingCard === row.id ? { opacity: 0.5 } : undefined}
            className={`group relative flex min-h-24 flex-col overflow-hidden rounded-md border border-neutral-200 bg-white text-sm shadow-sm dark:border-neutral-700 dark:bg-neutral-950 ${CARD_PICKED}`}
          >
            {cardFlash.flashed.has(row.id) && (
              <span aria-hidden data-card-flash={cardFlash.flashed.get(row.id)} className={`z-20 ${CARD_FLASH_LAYER}`} />
            )}
            {/* 카드 메뉴(RW-1) — 마우스를 올리면 선다(터치 · 포커스는 늘). 끌기 손잡이는 오른쪽 위 · 메뉴는 왼쪽 위 */}
            <span className="absolute left-1 top-1 z-10 flex items-center gap-1">
              {/* 고르기(MR-2) — 왼쪽 위 모서리. 올려놓은 카드 · 하나라도 골랐으면 모든 카드 · 터치는 늘 */}
              {selectable && <CardCheck store={selectionStore} rowId={row.id} title={row.title} className="group-hover:opacity-100" />}
              <RowMenuButton
                testId="db-gallery-menu"
                label={`${row.title || UNTITLED} 메뉴`}
                text="···"
                className="rounded bg-white/80 px-1 text-xs leading-none text-neutral-500 opacity-0 hover:text-neutral-800 focus:opacity-100 group-hover:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:bg-neutral-900/80 dark:hover:text-neutral-200"
                align="start"
                extra={
                  canEditCard(row)
                    ? (close) => (
                        // 속성 고치기(EC-1) — 카드의 연필과 같은 팝오버(키보드로 여는 길)
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="db-card-edit-menu"
                          className="flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
                          onClick={() => {
                            close()
                            cardEdit.open(row, null)
                          }}
                        >
                          ✎ 속성 고치기
                        </button>
                      )
                    : undefined
                }
                items={menuItems}
                fullHref={rowOpenHref(workspaceId, row.id, null)}
                peekHref={props.peekBase == null ? null : rowOpenHref(workspaceId, row.id, props.peekBase)}
                onDuplicate={() => void duplicateCard(row.id)}
                onTrash={() => void trashCard(row.id)}
                onNotice={setNotice}
                onError={setError}
              />
              {canEditCard(row) && (
                <CardEditButton
                  title={row.title || UNTITLED}
                  onOpen={(anchor) => cardEdit.open(row, anchor)}
                  className="rounded bg-white/80 px-1 text-xs leading-none text-neutral-500 opacity-0 hover:text-neutral-800 focus:opacity-100 group-hover:opacity-100 touch:opacity-100 dark:bg-neutral-900/80 dark:hover:text-neutral-200"
                />
              )}
            </span>
            {canReorder && (
              // 끌기 손잡이(10n-61) — 마우스를 올리면 선다(터치는 늘). 글리프는 CSS(표의 손잡이와 같다). 키보드는 제목에서 Alt+← · Alt+→
              <button
                type="button"
                data-testid="db-gallery-grip"
                aria-label={`${row.title || UNTITLED} 끌어서 옮기기`}
                title="끌어서 옮기기 · 제목에서 Alt+← · Alt+→"
                tabIndex={-1}
                onPointerDown={(e) => onGripPointerDown(e, row.id)}
                className="absolute right-1 top-1 z-10 cursor-grab touch-none rounded bg-white/80 px-1 text-xs leading-none text-neutral-400 opacity-0 after:content-['⋮⋮'] hover:text-neutral-700 group-hover:opacity-100 touch:opacity-100 dark:bg-neutral-900/80 dark:hover:text-neutral-200"
              />
            )}
            {showCover && (
              <CardCoverBox
                cover={covers[row.id]}
                aspect={layout.cover_aspect}
                className="h-32"
                testId="db-gallery-cover"
                imageTestId="db-gallery-cover-image"
                isBroken={(src) => broken.has(src)}
                onBroken={markBroken}
              />
            )}
            {/* 미리보기가 없으면 왼쪽 위의 상자 · 메뉴가 제목을 덮는다 — 그만큼 내린다 */}
            <div className={`flex flex-col gap-1.5 p-3 ${!showCover && selectable ? 'pt-6' : ''}`}>
              {editing !== null && editing.rowId === row.id ? (
                <input
                  ref={titleInputRef}
                  value={editing.draft}
                  onChange={(e) => setEditing({ rowId: row.id, draft: e.target.value })}
                  onKeyDown={onTitleKeyDown}
                  onBlur={() => void commitTitle()}
                  aria-label="카드 제목"
                  data-testid="db-gallery-title-input"
                  placeholder={UNTITLED}
                  autoComplete="off"
                  className="w-full bg-transparent font-medium outline-none"
                />
              ) : (
                // 카드의 제목이 그 행 페이지로 가는 길이다(8f-1) — 아이콘을 앞에 단다(8c-3a).
                <Link
                  href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                  scroll={false}
                  data-testid="db-gallery-open"
                  aria-keyshortcuts={canReorder ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                  onKeyDown={(e) => onCardKeyDown(e, row.id)}
                  className={`flex min-w-0 items-start gap-1.5 font-medium hover:underline ${row.title ? 'break-words' : 'text-neutral-400'}`}
                >
                  <PageIconView icon={row.icon} fallback className="mt-[0.2em]" />
                  <span className="min-w-0" data-testid="db-gallery-card-title">
                    {row.title ? <Highlighted text={row.title} /> : UNTITLED}
                  </span>
                  {row.locked === true && <RowLockMark />}
                </Link>
              )}
              <CardBadges
                row={row}
                columns={badgeColumns}
                relationLabels={labels}
                relationIcons={relationIcons}
                peopleNames={peopleNames}
                rollups={rollups}
                formulaValues={formulaValues?.get(row.id)}
                formulaErrors={formulas?.errors}
                reminders={reminders[row.id]}
                testId="db-gallery-badge"
                button={{ workspaceId, canPress: access.canEditContent }}
              />
            </div>
          </li>
        ))}
        {access.canCreateRows && (
          <li className="flex min-h-24 items-center justify-center rounded-md border border-dashed border-neutral-300 dark:border-neutral-700">
            <NewRowMenu
              workspaceId={workspaceId}
              viewId={viewId}
              dataSourceId={dataSourceId}
              defaultTemplate={defaultTemplate}
              canSetDefault={canSetDefaultOf(viewAccess)}
              canPickTemplate={access.canViewAllRows}
              canSetRepeat={access.canEditStructure && access.canCreateRows}
              busy={busy}
              onCreate={(templateId) => void addCard(templateId)}
              onDefaultChange={setDefaultTemplate}
              label="+ 새로 만들기"
              ariaLabel="새 카드 만들기"
              testId="db-gallery-add"
            />
          </li>
        )}
      </ul>

      {rows.length === 0 &&
        (props.search ? (
          <SearchEmpty search={props.search} />
        ) : (
          <p className="px-2 text-sm text-neutral-400" data-testid="db-empty">
            아직 행이 없습니다.
          </p>
        ))}

      {cursor !== null && !reachedCap && (
        <button
          type="button"
          data-testid="db-load-more"
          disabled={loadingMore}
          onClick={() => void loadMore()}
          className="self-start rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {loadingMore ? '불러오는 중…' : '더 보기'}
        </button>
      )}

      {error && (
        <p role="alert" data-testid="db-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" data-testid="db-notice" className="text-sm text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}
      {trashed !== null && <RowTrashedNotice title={trashed.title} busy={undoing} onUndo={() => void undoTrash()} onDismiss={() => setTrashed(null)} />}
      {/* 남이 바꾼 카드(RT-5 ㉖) — 낭독기에는 한 줄로 */}
      <p role="status" className="sr-only">
        {cardFlash.summary}
      </p>
      {cardEdit.node}
      {selectable && !sharedBar && (
        <RowBulkHost
          selectAll
          store={selectionStore}
          workspaceId={workspaceId}
          dataSourceId={dataSourceId}
          columns={columns}
          canCreateRows={access.canCreateRows}
          canEditContent={access.canEditContent}
          names={peopleNames}
        />
      )}
    </section>
  )
}
