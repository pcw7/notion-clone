'use client'

/**
 * 보드 — 보드 4b조각 (F-04-03 Board · F-04-11 Group by · F-04-15 그룹별 "더 보기")
 *
 * 정본: 04-database-views.md F-04-03 · F-04-11 · F-04-15 / 00-canonical-data-model.md §3.6
 *
 * 규칙(어디에 놓이는가 · 상태가 어떻게 바뀌는가 · 되돌리려면 어디로)은 `lib/database/board-drag.ts` 에 있고 DOM 없이
 * 검사된다. 여기 남는 것은 좌표를 재고, 요청을 보내고, 실패하면 되돌리는 일이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 드롭은 요청 하나다 — 먼저 옮기고, 거부되면 `undo` 자리로 되돌린다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `api.moveCard` 하나가 셀 값과 자리를 한 트랜잭션으로 쓴다(마스터 문서 §5.2 4번 · §3.3-148). 화면은 `moveCard`(순수)로
 * 먼저 옮기고, 거부되면 그것이 돌려준 `undo` 자리로 다시 옮긴다 — **롤백 단위 = 서버 API 단위**(F-04-25 의 권고: 셀 값 +
 * 순서 둘을 따로 되돌리는 코드를 두지 않는다). 성공하면 서버가 준 행으로 갈아 끼우되, 들고 있는 것보다 낮은 `version` 은
 * 버린다(`database-table.tsx` 와 같은 규칙).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 정렬된 보드는 열 사이 이동만이다 (§3.3-149)
 * ──────────────────────────────────────────────────────────────────────
 *
 * `manualOrder: false` 면 열 안 드래그는 아무 일도 없다(`resolveDrop` 이 null). 열 사이 이동은 셀 값만 바꾸고, 옮긴 카드가
 * 그 열의 어디에 오는지는 정렬이 정한다 — 서버 응답에는 정렬 위치가 없으므로 **그 열의 첫 페이지를 다시 읽는다.**
 *
 * ──────────────────────────────────────────────────────────────────────
 * 그룹 설정은 서버 렌더를 다시 받고, 카드는 로컬 상태다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 숨기기 · 보이기는 `groupBy` 저장(`edit_structure` — F-04-03 의 분리)이고, 저장 뒤 `router.refresh()`. 보드는 `groupBy` 를
 * 담은 key 로 새로 마운트된다(`page.tsx`). 카드 이동 · 새 카드 · "더 보기"는 로컬이다 — 다시 읽으면 불러온 페이지를 잃는다.
 *
 * 숨긴 그룹 띠에는 `data-group-key` 가 없어 드롭 자리 측정(`measure`)에 잡히지 않는다 — F-04-03: *"숨긴 그룹으로
 * 드래그 → 드롭 타겟 없음."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 그룹 머리의 계산은 서버가 낸다 (2d-3 · F-04-16)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 계산이 걸리면 열 머리의 카드 수 자리에 그 값을 그린다(노션처럼 — 무엇의 계산인지는 `title`). 값은 필터를 지난 그 그룹의 행
 * **전부**로 계산한 것이라 불러온 카드로 셈하지 않는다. 카드를 옮기거나 만들면 카드 수는 로컬로 고치고, 머리 값은 서버에서 **다시
 * 받는다**(`loadGroupCalculations` — 행은 읽지 않는 질의 하나). 늦게 온 옛 답은 버린다(`calcSeq`). 고르는 곳은 도구줄의 "그룹"
 * 패널이다(보드 안에 팝오버를 두지 않는다 — 아래).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 보드 안에 팝오버를 두지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 보드는 가로 스크롤 상자다. 그 안의 절대 위치 팝오버는 세로로 잘린다(`database-table.tsx` 머리말의 CSS 규칙). 열 머리의
 * 동작은 버튼 둘(`+` · 숨기기)이고 메뉴가 없다. 그룹 기준 · 빈 그룹 숨김은 도구줄의 "그룹" 패널(`view-toolbar.tsx`)이
 * 보드 밖에서 연다. 새 카드의 제목 편집은 카드 안의 입력칸이다.
 */

import { rowOpenHref } from '@/lib/database/open-pages'
import Link from '@/app/link'
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useScreenRouter as useRouter } from './screen-router'

import type { DatabaseAccess } from '@/lib/database/database'
import { canSetDefaultOf, type ViewAccess } from '@/lib/database/linked-access'
import type { RowJson } from '@/lib/database/http'
import { PageIconView } from '../../page-icon-view'
import type { GroupBy } from '@/lib/database/group'
import type { ViewColumn } from '@/lib/database/view'
import type { GroupableType, SelectOption, StatusGroupKind } from '@/lib/database/property-types'
import type { DateUnit } from '@/lib/database/date-group'
import type { RowCell } from '@/lib/database/row'
import type { TextMode } from '@/lib/database/text-group'
import { cellText, parseDraft, readCell, sameValue } from '@/lib/database/cell-format'
import type { NumberFormat } from '@/lib/database/number-format'
import {
  fillKeyOf,
  groupLabel,
  moveCard,
  moveChoices,
  prefillCells,
  resolveDrop,
  type ColumnBox,
  type DropTarget,
} from '@/lib/database/board-drag'
import { EDITED_OUT_OF_VIEW_NOTICE, MOVED_OUT_OF_VIEW_NOTICE } from '@/lib/database/out-of-view'
import { duplicatedRowNote, templateRowNote, UNTITLED_TEMPLATE, type DefaultTemplate } from '@/lib/database/new-row'
import { CALCULATION_LABEL, formatCalculation, type Calculation, type CalculationResult } from '@/lib/database/calculations'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { OptionChip, type PeopleNames, type RelationIcons, type RelationLabels } from './cell-view'
import { NewRowMenu } from './new-row-menu'
import { rowMenuItems, type RowMenuItem } from '@/lib/database/row-menu'
import { RowMenuButton, RowTrashedNotice } from './row-menu-button'
import { CardBadges } from './card-badges'
import { CardEditButton, useCardEdit } from './use-card-edit'
import { showsCardEdit } from '@/lib/database/card-edit'
import { RowLockMark } from './row-lock-mark'
import { useRelationLabels } from './use-relation-labels'
import { usePeopleNames } from './use-people-names'
import { useRollupValues } from './use-rollup-values'
import { useRowReminders } from './use-row-reminders'
import { useRowColors, type ServerRowColors } from './use-row-colors'
import type { RowColor } from '@/lib/database/row-color-rules'
import type { DateReminderJson } from '@/lib/database/reminder'
import { EMPTY_ROLLUP_PAGE, type RollupPage } from '@/lib/database/rollup-functions'
import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import type { FormulaValue } from '@/lib/formula/formula'
import { useAdoptServerValue } from './use-table-changes'
import { writtenVersions } from '@/lib/database/written-versions'
import { useViewDeltaSync } from './use-view-delta-sync'
import { appendPage } from '@/lib/database/delta-merge'
import { groupedDeltaFallback, groupPages, mergeGroupedDelta } from '@/lib/database/grouped-delta-merge'
import { ownWrites } from '@/lib/database/remote-cells'
import { CARD_FLASH_LAYER, flashablePropertyIds, useCardFlash } from './card-flash'
import { CardCoverBox } from './card-cover'
import type { CardCover, CardCovers } from '@/lib/database/gallery-covers'
import { DEFAULT_BOARD_LAYOUT, type GalleryLayout } from '@/lib/database/gallery'
import { BoardLanesContext, type BoardLane, type LanePoint } from './group-lanes'
import { insertRow } from '@/lib/database/row-drag'
import { contentPoint, scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../../drag-autoscroll'
import { Highlighted } from './search-term'
import { useViewerToday } from './use-viewer-today'
import { useViewerTodayValue } from './viewer-today-value'
import type { DateFormat } from '@/lib/database/date-look'
import { ColumnSelectMenu } from './column-select-menu'
import { CARD_PICKED, CardCheck } from './row-check'
import { RowBulkHost } from './row-selection-host'
import { useRowParticipant, useSelectionStore } from './use-row-selection'

/** `GET /groups` 의 그룹 하나 — 행은 `rowJson`. 서버 렌더(`page.tsx`)도 같은 모양으로 내려준다. */
/** 미리보기를 안 받은 보드의 빈 맵 — 늘 같은 참조여야 서버 값 받아들이기(`useAdoptServerValue`)가 흔들리지 않는다. */
const NO_COVERS: CardCovers = {}

/** 열 폭(BC-1) — 카드 크기. 보통이 지금의 폭(16rem)이다. 노션은 대략 220 · 260 · 320px. */
const COLUMN_WIDTH: Readonly<Record<GalleryLayout['cover_size'], string>> = {
  small: 'w-56',
  medium: 'w-64',
  large: 'w-80',
}

export type BoardGroupJson = {
  readonly key: string
  readonly option: SelectOption | null
  /** 범주 열의 그룹(10n-27). 옵션 열 · `''` · checkbox 는 null. */
  readonly statusGroup: StatusGroupKind | null
  /** 이 열의 `+` · 드롭이 채울 옵션(10n-27 — 범주 열은 서버가 정한다). 없으면 null. */
  readonly fillOptionId: string | null
  readonly count: number
  readonly hidden: boolean
  /** 그룹 머리의 계산 값(2d-3). 계산이 없으면 null — 머리는 카드 수. */
  readonly calculation: CalculationResult | null
  readonly rows: readonly RowJson[]
  readonly hasMore: boolean
  readonly nextCursor: string | null
}

export type GroupProperty = {
  readonly id: string
  readonly name: string
  readonly type: GroupableType
  /** 날짜로 묶는 단위(B-1) — 머리의 이름(2026년 10월)을 만든다. 날짜가 아니면 없다. */
  readonly dateUnit?: DateUnit | null
  /** 숫자로 묶는 구간의 크기(B-2) — 머리의 이름(20 ~ 30)을 만든다. 숫자가 아니면 없다. */
  readonly numberSize?: number | null
  /** 그 숫자 속성의 표시 형식(NF-1) — 머리의 구간 끝에 건다. */
  readonly numberFormat?: NumberFormat
  /** 글로 묶는 방식(B-2b) — 첫 글자면 어느 열에도 새로 만들거나 끌어 놓지 못한다(`fillKeyOf`). 글이 아니면 없다. */
  readonly textMode?: TextMode | null
  /** 상대 날짜 그룹(B-3) — 서버가 쓴 오늘. 어제 · 오늘 · 내일 열의 "새로 만들기"가 이 날로 그 날을 셈한다(`fillKeyOf`). */
  readonly today?: string | null
  /** 그 뷰의 날짜 형식(DF-2) — 단위가 "일" 인 머리의 이름에 건다. */
  readonly dateFormat?: DateFormat
}

/** 이만큼 움직여야 드래그다. 그 전에 놓으면 클릭(포커스)이다. */
const DRAG_THRESHOLD_PX = 4
/**
 * 터치는 **길게 눌러** 끈다(10m-1 · 정본 §3.10 끝 [보강] 좁은 화면 ⑨ⓑ) — 카드 전체에 `touch-action: none` 을 주면 폰의 보드(거의 카드로
 * 덮인다)를 손가락으로 스크롤할 수 없다. 이 시간을 이 거리 안에서 버티면 끌기, 그 전에 넘게 움직이면 스크롤이다.
 */
const LONG_PRESS_MS = 350
const TOUCH_SLOP_PX = 8
const UNTITLED = '제목 없음'

/** 터치로 누른 채 기다리는 카드 — 시간이 차면 끌기가 된다(`startTouchDrag`). */
type Press = {
  readonly row: RowJson
  readonly key: string
  readonly pointerId: number
  readonly target: HTMLLIElement
  readonly startX: number
  readonly startY: number
  readonly timer: ReturnType<typeof setTimeout>
}

type Drag = {
  readonly id: string
  readonly fromKey: string
  readonly startX: number
  readonly startY: number
  moved: boolean
  layout: readonly ColumnBox[]
  /**
   * 좌표를 잰 때(끌기 시작)의 스크롤 — 굴리면(자동 스크롤 · 휠) 포인터를 굴린 만큼 옮겨 `layout` 의 좌표계로 판정한다(AS-1).
   * 놓을 자리 표시줄이 끼면 카드가 밀려 다시 재면 어긋나므로 사각형은 한 번만 잰다.
   */
  scroll: { readonly xBox: HTMLElement; readonly yBox: Element; readonly from: { readonly left: number; readonly top: number } } | null
  target: DropTarget | null
  /** 지금 표시를 그리게 한 다른 가로줄(B-4d) — 떠나면 그 표시를 지운다. */
  foreign: { readonly key: string; readonly lane: BoardLane } | null
  /** 함께 끌리는 카드(MR-3 · 화면의 차례) — 고르지 않은 카드를 잡으면 그것 하나. */
  moving: readonly string[]
  /** 흐림 · 배지를 거두는 함수(MR-3). */
  end?: () => void
}

type Editing = { readonly rowId: string; readonly draft: string }

/** 표시 순서가 뒤에 오는 응답인가. 버전은 bigint 문자열이다. */
const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

const sameTarget = (a: DropTarget | null, b: DropTarget | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.beforeRowId === b.beforeRowId)

export function DatabaseBoard(props: {
  workspaceId: string
  viewId: string
  /** 템플릿 목록을 묻는 데 쓴다(`New ▾` · 템플릿은 표의 것이다). */
  dataSourceId: string
  tableName: string
  /** 보이는 컬럼만, 뷰 순서로. 카드의 배지가 이 순서다. */
  columns: ViewColumn[]
  property: GroupProperty
  groupBy: GroupBy
  manualOrder: boolean
  groups: BoardGroupJson[]
  access: DatabaseAccess
  /** 뷰 안의 일(카드의 자리 · 그룹 숨기기 · 기본 템플릿)에 쓰는 그릇의 권한(N-2 · `linked-access.ts`) — 없으면 `access` 와 같다. */
  viewAccess?: ViewAccess
  /** 첫 화면의 relation 제목(서버 렌더가 준다). 그 뒤에 온 카드의 것은 `useRelationLabels` 가 받는다. */
  relationLabels: RelationLabels
  /** 그 행들의 아이콘(8c-3a) — 제목 맵과 같은 답에서 왔다. */
  relationIcons: RelationIcons
  /** 사람 칸의 이름(6g-2) — 첫 화면의 것은 서버가 준다. */
  peopleNames?: PeopleNames
  /** 이 뷰의 기본 템플릿(F-08-03). 열의 `+` 를 그냥 누르면 이것으로 만든다 — 그 열의 값이 템플릿의 값을 덮는다. */
  defaultTemplate?: DefaultTemplate | null
  /** 살아 있는 그룹 머리의 계산(2d-3) — 무엇의 계산인지(머리의 `title`). 없으면 머리는 카드 수. */
  calculation?: { readonly propertyId: string; readonly propertyName: string; readonly fn: Calculation; readonly numberFormat?: NumberFormat } | null
  /** 뷰 검색어(2e-2) — 서버 렌더가 이것으로 그룹을 읽었다. 열의 "더 보기" · 머리 값 다시 받기도 같은 검색어를 싣는다. */
  search?: string | null
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250 · `use-table-changes.ts`). */
  /** 행을 여는 주소의 바탕(8n-1 · F-02-20) — 지금 데이터베이스 화면의 주소면 피크로, null 이면 행 화면으로(전체 페이지). */
  peekBase?: string | null
  renderedAt?: number
  /** 첫 화면의 rollup 값(10n-33 · 서버 렌더가 계산해 준다) — 카드의 배지. 그 뒤에 온 카드의 것은 `useRollupValues` 가 받는다. */
  rollupValues?: RollupPage
  /** 수식의 계획(10n-34 · 서버 렌더가 뷰의 컬럼 전부로 만든다) — 카드의 수식 배지를 그 카드의 칸으로 계산한다. */
  formulaPlan?: FormulaPlan | null
  /**
   * 가로줄 모드(B-4b · 정본 [보강 B-4] ⑤) — 하위 그룹이 있는 보드의 가로줄 하나. 열의 "더 보기" · 다시 읽기는 그 칸(가로줄 키), `+` 는 가로줄의
   * 값(`cells`)도 채우고, 옮기기는 그 가로줄 안에서(`subGroupKey`). 카드에 가로줄 속성의 배지를 그리지 않는다(줄이 말한다).
   */
  lane?: {
    readonly key: string
    /** 가로줄의 이름 — 다른 가로줄의 카드 메뉴가 부른다(B-4e). */
    readonly label: string
    readonly propertyId: string
    readonly cells: readonly RowCell[]
    readonly accepts?: boolean
  } | null
  /** 표 변경을 스스로 구독하는가(기본 참) — 가로줄들은 바깥이 하나로 한다(B-4b). */
  live?: boolean
  /** 카드 미리보기 · 크기 · 맞춤(BC-1) — 갤러리와 같은 `configuration.gallery`. 없으면 보드의 기본(미리보기 없음 · 보통 폭). */
  layout?: GalleryLayout
  /** 첫 화면 카드의 미리보기(행 id → 그림 · 배경). `layout.cover` 가 'none' 이면 비었다. */
  covers?: CardCovers
  /** 조건부 색(RC-2) — 첫 화면의 색과 규칙의 열쇠. 규칙이 없으면 없다. */
  rowColors?: ServerRowColors
  /** 고른 카드의 "속성 바꾸기" 에 오르는 열(MR-2) — 보이는 열에 묶는 속성(숨겼어도)을 더한 것. 없으면 `columns`. */
  bulkColumns?: ViewColumn[]
  /** 가로줄의 자리 · 접힘(MR-2) — 접힌 가로줄의 카드는 고르지 않는다. */
  selectionRank?: number
  selectionHidden?: boolean
}) {
  const { workspaceId, viewId, dataSourceId, tableName, columns, property, groupBy, manualOrder, access } = props
  // 뷰 안의 일(카드의 자리 · 그룹 숨기기 · 기본 템플릿)은 그릇의 권한이다(N-2) — 소유한 소스의 뷰는 `access` 와 같다.
  const viewAccess: ViewAccess = props.viewAccess ?? access
  // 다른 열로 옮기는 것은 칸(원본)과 이 뷰 안의 자리(그릇 · `row_position`)를 함께 쓴다 — 둘 다(정본 ⑫).
  const canMoveAcross = access.canEditContent && viewAccess.canEditContent
  // 같은 열 안에서 자리만 옮기는 것은 이 뷰 안의 자리(`row_position`)만 쓴다 — 내 나만 보는 뷰는 볼 수만 있어도 된다(OV-2 `canReorderAlone` · 정렬이 없을 때만 — `manualOrder`)
  const canMoveCards = canMoveAcross || (viewAccess.canReorderAlone === true && viewAccess.canEditContent && manualOrder)
  const router = useRouter()
  /** 가로줄들이 서로를 찾는 자리(B-4d) — 하위 그룹이 있는 보드 밖이면 null. */
  const boardLanes = useContext(BoardLanesContext)

  const [groups, setGroupsState] = useState<readonly BoardGroupJson[]>(props.groups)
  const layout = props.layout ?? DEFAULT_BOARD_LAYOUT
  const showCover = layout.cover !== 'none'
  const [covers, setCovers] = useState<CardCovers>(props.covers ?? {})
  /** 불러오다 깨진 이미지 — 빈 자리로 돌린다(같은 주소를 다시 묻지 않는다). */
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())
  const markBroken = (src: string) => setBroken((current) => (current.has(src) ? current : new Set(current).add(src)))
  const addCovers = (more: CardCovers | undefined) => {
    if (more !== undefined) setCovers((current) => ({ ...current, ...more }))
  }
  const [error, setError] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [drop, setDrop] = useState<DropTarget | null>(null)
  const [editing, setEditingState] = useState<Editing | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  /** 템플릿으로 만들었는데 빠진 것이 있으면(`templateRowNote`). 오류가 아니다. */
  const [notice, setNotice] = useState<string | null>(null)
  /** 기본 템플릿 — 어느 열의 `▾` 에서 바꿔도 **모든 열**의 `+` 가 따른다. 그래서 열이 아니라 보드가 들고 있다. */
  const [defaultTemplate, setDefaultTemplate] = useState<DefaultTemplate | null>(props.defaultTemplate ?? null)

  /**
   * 지금 상태의 동기 사본. 드롭 → 낙관적 갱신 → 응답 → 갈아 끼우기가 한 상태에서 이어지도록 모든 갱신이 여기를 거친다
   * (`database-table.tsx` 의 `modeRef` 와 같은 이유 — 이벤트 여러 개가 렌더 전의 상태를 보면 두 번 적용된다).
   */
  const groupsRef = useRef(groups)
  /** 화면의 카드를 바꾼 횟수 — 델타를 묻는 사이 바뀌었으면 그 답(옛 목록의 것)을 버리고 다시 묻는다(RT-5). */
  const localSeq = useRef(0)
  const update = (next: (current: readonly BoardGroupJson[]) => readonly BoardGroupJson[]) => {
    localSeq.current += 1
    groupsRef.current = next(groupsRef.current)
    setGroupsState(groupsRef.current)
  }
  /** 이 보드에서 만든 카드 — 열에 "더 보기"가 남았으면 서버의 자리는 그 너머지만 열 끝에 남긴다(`delta-merge.ts` 의 머리말 · IB-5a). */
  const made = useRef(new Set<string>())
  const editingRef = useRef<Editing | null>(null)
  const setEditing = (next: Editing | null) => {
    editingRef.current = next
    setEditingState(next)
  }

  // 표 변경 알림(2k-3 · F-04-24) — 다른 곳에서 바뀌면 바뀐 카드만 그룹 안의 자리에 합친다(RT-5 · 아래 `useViewDeltaSync`). 확신이 없으면
  // 서버 렌더를 다시 부르고 새 그룹을 받아들인다. 끌기 · 편집 · 만들기 · 더 보기 중이면 끝난 뒤에. 다시 읽으면 "더 보기"로 더 읽은 카드는
  // 첫 페이지로 돌아간다(§7).
  // 옮기기를 보내는 동안도 바쁘다 — 그사이 온 서버 화면은 옮기기 전의 것일 수 있다(FX-21)
  const [pendingMoves, setPendingMoves] = useState(0)
  const boardBusy = draggingId !== null || editing !== null || busyKey !== null || loadingKey !== null || pendingMoves > 0
  const boardBusyRef = useRef(boardBusy)
  useEffect(() => {
    boardBusyRef.current = boardBusy
  })
  useAdoptServerValue(props.groups, boardBusy, (next) => update(() => next), {
    writing: pendingMoves > 0 || busyKey !== null,
    outdated: (next) => next.some((g) => writtenVersions.outdated(g.rows)),
    reread: () => router.refresh(),
  })
  useAdoptServerValue(props.covers ?? NO_COVERS, boardBusy, setCovers)

  /** 머리 값을 다시 받은 횟수 — 늦게 온 옛 답을 버린다(머리말). */
  const calcSeq = useRef(0)
  const calculation = props.calculation ?? null
  const refreshCalculations = async () => {
    if (calculation === null) return
    const seq = ++calcSeq.current
    const result = await panelsApi.loadGroupCalculations(workspaceId, viewId, props.search)
    if (seq !== calcSeq.current) return
    if (!result.ok) {
      setError(result.message)
      return
    }
    update((current) => current.map((g) => ({ ...g, calculation: result.value[g.key] ?? null })))
  }

  const boardRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const pressRef = useRef<Press | null>(null)
  const dropRef = useRef<DropTarget | null>(null)
  /** 끄는 동안 가장자리 자동 스크롤(AS-1)을 멈추는 함수 · 마지막 포인터 위치 · 지금 렌더의 판정(루프 · 스크롤 이벤트가 낡은 값을 쓰지 않게). */
  const stopScrollRef = useRef<(() => void) | null>(null)
  const lastPointRef = useRef({ x: 0, y: 0 })
  const decideRef = useRef<(x: number, y: number) => void>(() => {})
  const titleInputRef = useRef<HTMLInputElement>(null)

  const titleColumn = columns.find((c) => c.type === 'title') ?? null
  /** 카드의 배지 — 제목과 그룹 프로퍼티(열이 곧 그 값이다)는 뺀다. */
  const badgeColumns = columns.filter((c) => c.type !== 'title' && c.propertyId !== property.id && c.propertyId !== props.lane?.propertyId)
  // 카드의 날짜 종(10n-76) — 서버가 다시 그릴 때마다(`renderedAt`) 다시 읽는다(남이 건 리마인더는 행의 판을 바꾸지 않는다)
  const [reminders] = useRowReminders(workspaceId, dataSourceId, groups.flatMap((g) => g.rows), badgeColumns.some((c) => c.type === 'date'), props.renderedAt)
  // 조건부 색(RC-2) — 첫 색은 서버가 · 그 뒤는 버전이 바뀐 카드만 묻는다(`use-row-colors.ts`). 읽기만 하므로 카드 자리에 손대지 않는다
  const rowColors = useRowColors(workspaceId, viewId, props.rowColors, groups.flatMap((g) => g.rows))
  // 상대 형식의 날짜 머리(DF-2)는 보는 사람의 오늘로 — 끌기의 안내 글도 같은 이름이다
  const labelToday = useViewerTodayValue(property.dateFormat === 'relative')
  const labelOf = (group: BoardGroupJson) => groupLabel(property.type, property.name, group, { ...property, labelToday })

  useEffect(() => {
    if (editing !== null) titleInputRef.current?.focus()
  }, [editing])

  // ── 상태 도우미 ──────────────────────────────────────────────────────

  const mapRow = (
    current: readonly BoardGroupJson[],
    rowId: string,
    fn: (row: RowJson) => RowJson,
  ): readonly BoardGroupJson[] =>
    current.map((g) => (g.rows.some((r) => r.id === rowId) ? { ...g, rows: g.rows.map((r) => (r.id === rowId ? fn(r) : r)) } : g))

  const findRow = (rowId: string): RowJson | null => {
    for (const g of groupsRef.current) {
      const row = g.rows.find((r) => r.id === rowId)
      if (row) return row
    }
    return null
  }

  /** 서버가 준 행으로 갈아 끼운다. 늦게 온(버전이 낮은) 응답은 버린다. */
  const takeRow = (row: RowJson) => {
    writtenVersions.note(row)
    update((current) => mapRow(current, row.id, (r) => (notOlder(row.version, r.version) ? row : r)))
  }

  // ── 드래그 ──────────────────────────────────────────────────────────

  /** 열 · 카드의 사각형. 숨긴 그룹 띠는 `data-group-key` 가 없어 여기 없다(머리말). */
  const measure = (): ColumnBox[] => {
    const root = boardRef.current
    if (!root) return []
    return Array.from(root.querySelectorAll<HTMLElement>('[data-group-key]')).map((column) => {
      const box = column.getBoundingClientRect()
      return {
        key: column.dataset.groupKey ?? '',
        left: box.left,
        right: box.right,
        cards: Array.from(column.querySelectorAll<HTMLElement>('[data-row-id]')).map((card) => {
          const r = card.getBoundingClientRect()
          return { id: card.dataset.rowId ?? '', top: r.top, bottom: r.bottom }
        }),
      }
    })
  }

  const endDrag = (): Drag | null => {
    const d = dragRef.current
    stopScrollRef.current?.()
    stopScrollRef.current = null
    // 다른 가로줄에 그리게 한 표시도 지운다(B-4d)
    d?.foreign?.lane.preview(null)
    d?.end?.()
    dragRef.current = null
    dropRef.current = null
    setDrop(null)
    setDraggingId(null)
    return d
  }

  // Esc 로 드래그 취소. capture 로 받는다 — 카드 안 입력칸의 Esc 보다 먼저.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || dragRef.current === null) return
      event.preventDefault()
      endDrag()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  /** 터치로 누른 채 기다리던 것을 거둔다 — 손가락이 움직였거나(스크롤) · 뗐거나 · 브라우저가 가져갔다. */
  const cancelPress = (): Press | null => {
    const p = pressRef.current
    if (p !== null) clearTimeout(p.timer)
    pressRef.current = null
    return p
  }

  // 끄는 동안의 터치 이동은 스크롤로 가지 않게 막는다. 막을 수 있는지는 손가락이 닿는 순간의 처리기로 정해지므로 끌기를 시작할 때 붙이면
  // 늦다 — 보드가 늘 비수동으로 듣고, 끄는 동안만 막는다(그 밖에는 스크롤 그대로). React 의 터치 사건은 수동이라 막지 못한다.
  useEffect(() => {
    const board = boardRef.current
    if (!board) return
    const onTouchMove = (event: TouchEvent): void => {
      if (dragRef.current !== null && event.cancelable) event.preventDefault()
    }
    board.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      board.removeEventListener('touchmove', onTouchMove)
      const p = pressRef.current
      if (p !== null) clearTimeout(p.timer)
      pressRef.current = null
    }
  }, [])

  /** 길게 누르는 동안 · 끄는 동안에는 기기의 길게 누르기 메뉴를 띄우지 않는다. */
  const onCardContextMenu = (event: ReactMouseEvent<HTMLLIElement>) => {
    if (pressRef.current !== null || dragRef.current !== null) event.preventDefault()
  }

  /** 길게 누르기가 찼다 — 끌기로. 좌표는 지금 잰다(손가락은 아직 그 자리다). */
  const startTouchDrag = (): void => {
    const p = cancelPress()
    if (p === null) return
    try {
      p.target.setPointerCapture(p.pointerId)
    } catch {
      return // 그사이 손가락이 떨어졌다
    }
    dragRef.current = {
      id: p.row.id,
      fromKey: p.key,
      startX: p.startX,
      startY: p.startY,
      moved: true,
      layout: [],
      scroll: null,
      target: null,
      foreign: null,
      moving: [p.row.id],
    }
    armDrag(dragRef.current, p.startX, p.startY)
    setDraggingId(p.row.id)
  }

  /**
   * 끌기가 시작됐다 — 좌표는 지금 한 번 잰다(끄는 동안 카드는 자리를 바꾸지 않는다 — 놓을 때 옮긴다). 그때의 스크롤을 적어 두고(굴리면
   * 포인터를 그만큼 옮겨 판정한다 — `decide`) 가장자리 자동 스크롤을 켠다(AS-1): 가로는 보드 상자 · 세로는 보드를 담은 스크롤 틀. 휠로 굴려도 같은
   * 판정을 다시 한다(루프가 스크롤 이벤트도 듣는다).
   */
  const armDrag = (d: Drag, x: number, y: number): void => {
    const root = boardRef.current
    d.layout = measure()
    lastPointRef.current = { x, y }
    // 고른 카드를 잡았으면 고른 것이 함께 간다(MR-3) — 다른 열로 옮길 수 없는 사람(OV-2)은 끈 열의 것만
    const picked = selectionStore.dragging(d.id)
    const own = groupsRef.current.find((g) => g.key === d.fromKey)?.rows.map((r) => r.id) ?? []
    d.moving = canMoveAcross ? picked : picked.filter((id) => own.includes(id))
    if (d.moving.length > 1) {
      void import('./multi-drag').then(({ showDragging }) => {
        if (dragRef.current === d) d.end = showDragging(boardRef.current, d.moving, lastPointRef.current.x, lastPointRef.current.y)
      })
    }
    if (!root) return
    const yBox = scrollerOf(root)
    d.scroll = { xBox: root, yBox, from: { left: root.scrollLeft, top: yBox.scrollTop } }
    stopScrollRef.current = startEdgeScroll({
      targets: () => [
        { element: root, axis: 'x' },
        { element: yBox, axis: 'y' },
      ],
      point: () => lastPointRef.current,
      scrolled: () => decideRef.current(lastPointRef.current.x, lastPointRef.current.y),
    })
  }
  useEffect(() => () => stopScrollRef.current?.(), [])

  const onCardPointerDown = (row: RowJson, key: string, event: ReactPointerEvent<HTMLLIElement>) => {
    if (event.button !== 0 || !canMoveCards) return
    if (editingRef.current?.rowId === row.id) return
    // 카드 안의 버튼 · 링크는 제 일을 한다.
    if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return
    if (event.pointerType === 'touch') {
      // 막지 않는다 — 곧 움직이면 스크롤이다. 버티면 끌기(머리말의 LONG_PRESS_MS).
      cancelPress()
      pressRef.current = {
        row,
        key,
        pointerId: event.pointerId,
        target: event.currentTarget,
        startX: event.clientX,
        startY: event.clientY,
        timer: setTimeout(startTouchDrag, LONG_PRESS_MS),
      }
      return
    }
    // 끄는 동안 글자가 선택되지 않게. 포커스는 직접 준다.
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      id: row.id,
      fromKey: key,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      layout: [],
      scroll: null,
      target: null,
      foreign: null,
      moving: [row.id],
    }
  }

  const onCardPointerMove = (event: ReactPointerEvent<HTMLLIElement>) => {
    const p = pressRef.current
    if (p !== null && p.pointerId === event.pointerId) {
      // 길게 누르기가 차기 전에 움직였다 — 스크롤이다(브라우저가 곧 가져간다)
      if (Math.hypot(event.clientX - p.startX, event.clientY - p.startY) > TOUCH_SLOP_PX) cancelPress()
      return
    }
    const d = dragRef.current
    if (!d) return
    if (!d.moved) {
      if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < DRAG_THRESHOLD_PX) return
      d.moved = true
      armDrag(d, event.clientX, event.clientY)
      setDraggingId(d.id)
    }
    lastPointRef.current = { x: event.clientX, y: event.clientY }
    decide(event.clientX, event.clientY)
  }

  /** 이 포인터 자리에 놓으면 어디인가 — 움직였을 때 · 굴린 뒤(자동 스크롤 · 휠) · 놓을 때 같이 쓴다. 좌표는 화면 좌표다. */
  const decide = (clientX: number, clientY: number): void => {
    const d = dragRef.current
    if (!d || !d.moved) return
    // 다른 가로줄 위면(B-4d) 그 가로줄이 제 자리를 세고 표시한다 — 이 보드의 표시는 지운다
    const foreign = boardLanes !== null && props.lane ? boardLanes.laneAt(clientY, props.lane.key) : null
    if (d.foreign !== null && d.foreign.lane !== foreign?.lane) d.foreign.lane.preview(null)
    d.foreign = foreign
    if (foreign !== null) {
      d.target = null
      if (dropRef.current !== null) {
        dropRef.current = null
        setDrop(null)
      }
      foreign.lane.preview({ x: clientX, y: clientY }, d.moving)
      return
    }
    // 받을 수 없는 열(첫 글자 열 · 옵션이 없는 범주 열 — `fillKeyOf` 가 null)에는 끌어 놓지 못한다(B-2b ③) · 제 열 안의 차례는 바꾼다
    const layout = d.layout.filter((c) => c.key === d.fromKey || accepting.has(c.key))
    // 잰 뒤 굴렀으면 포인터를 굴린 만큼 옮겨 잰 좌표계로(AS-1) — 놓는 순간의 자리가 화면에 보인 표시와 같다
    const at =
      d.scroll === null
        ? { x: clientX, y: clientY }
        : contentPoint({ x: clientX, y: clientY }, d.scroll.from, { left: d.scroll.xBox.scrollLeft, top: d.scroll.yBox.scrollTop })
    d.target = resolveDrop(layout, { id: d.id, fromKey: d.fromKey, moving: d.moving }, at.x, at.y, manualOrder)
    if (!sameTarget(dropRef.current, d.target)) {
      dropRef.current = d.target
      setDrop(d.target)
    }
  }
  useEffect(() => {
    decideRef.current = decide
  })

  const onCardPointerUp = (event: ReactPointerEvent<HTMLLIElement>) => {
    // 길게 누르기가 차기 전에 뗐다 — 탭이다. 마우스의 누르기처럼 카드에 포커스를 준다.
    if (cancelPress() !== null) {
      event.currentTarget.focus()
      return
    }
    // 마지막으로 판정한 뒤에 굴렀을 수 있다(휠) — 놓는 순간의 자리를 다시 센다(AS-1)
    decide(event.clientX, event.clientY)
    const d = endDrag()
    if (!d || !d.moved) return
    // 다른 가로줄에 놓았다(B-4d) — 그 가로줄이 센 자리로 두 축을 한 번에
    if (d.foreign !== null) {
      const into = d.foreign.lane.dropAt({ x: event.clientX, y: event.clientY }, d.moving)
      if (into === null) return
      if (d.moving.length > 1) void dropMany(d.moving, d.fromKey, into, d.foreign.key)
      else void moveToLane(d.id, d.foreign.key, d.foreign.lane, into)
      return
    }
    if (d.target === null) return
    if (d.moving.length > 1) void dropMany(d.moving, d.fromKey, d.target, props.lane?.key)
    else void commitMove(d.id, d.fromKey, d.target)
  }

  /**
   * 고른 카드를 함께(MR-3 · 정본 [보강 MR-3]) — 놓은 열(가로줄이 있으면 `laneKey`)의 `target` 에. 먼저 그리기 · 요청 · 답의 반영은
   * `multi-drag.ts`(끌 때 받는다).
   */
  const dropMany = async (ids: readonly string[], fromKey: string, target: DropTarget, laneKey: string | undefined) => {
    setError(null)
    setNotice(null)
    const chunk = await import('./multi-drag').catch(() => null)
    if (chunk === null) return setError('끌어 옮기기를 불러오지 못했습니다')
    const send = chunk.moveMany({
      store: selectionStore,
      workspaceId,
      viewId,
      ids,
      target,
      from: property.type === 'multi_select' ? fromKey : null,
      ...(laneKey === undefined ? {} : { lane: laneKey }),
      grouped: { within: false, search: props.search ?? null },
    })
    setPendingMoves((n) => n + 1)
    const result = await send()
    setPendingMoves((n) => n - 1)
    if (result.error !== null) {
      setError(result.error)
      return
    }
    if (result.notice !== null) setNotice(result.notice)
    void refreshCalculations()
    // 가로줄의 수 · 다른 열에 선 같은 카드(다중 선택)는 서버 화면이 정한다. 정렬된 보드는 정렬이 자리를 정한다
    if (laneKey !== undefined) router.refresh()
    else if (!manualOrder) await reloadColumn(target.key)
  }

  /**
   * "옮기기" 메뉴로 옮긴다(10m-2) — 끌기와 같은 요청. 낙관적 갱신이 카드를 새 자리에 그리면 그 카드의 "옮기기" 단추에 포커스를 돌려준다 —
   * 키보드로 이어서 옮길 수 있게(카드가 다시 그려져 포커스를 잃는다).
   */
  const moveByMenu = (rowId: string, fromKey: string, target: DropTarget) => {
    void commitMove(rowId, fromKey, target)
    requestAnimationFrame(() =>
      boardRef.current?.querySelector<HTMLElement>(`[data-row-id="${rowId}"] [data-testid="db-card-move"]`)?.focus(),
    )
  }

  const commitMove = async (rowId: string, fromKey: string, target: DropTarget) => {
    const moved = moveCard(groupsRef.current, rowId, target, fromKey)
    if (moved === null) return
    setError(null)
    setNotice(null)
    // 이 탭의 쓰기 — 돌아온 델타에서 이 카드를 칠하지 않는다(RT-5 ㉖ · `remote-cells.ts`)
    ownWrites.note(rowId)
    update(() => moved.columns)

    setPendingMoves((n) => n + 1)
    const result = await api.moveCard(workspaceId, viewId, {
      rowId,
      groupKey: target.key,
      fromGroupKey: fromKey,
      beforeRowId: target.beforeRowId,
      // 서버가 "아직 이 보드에 서는가" 를 내가 보는 검색어까지 넣어 판정한다(10n-15)
      search: props.search ?? null,
      // 가로줄 모드(B-4b) — 그 가로줄 안에서
      ...(props.lane ? { subGroupKey: props.lane.key } : {}),
    })
    setPendingMoves((n) => n - 1)
    if (!result.ok) {
      // 롤백 단위 = 서버 API 단위(머리말). 그사이 다른 갱신이 있었어도 이 카드만 제자리로.
      update((current) => moveCard(current, rowId, moved.undo, target.key)?.columns ?? current)
      setError(result.message)
      return
    }
    takeRow(result.value.row)
    // 조건(필터 · 검색) 밖으로 옮겼다 — 그 까닭을 말한다(10n-15 · F-04-03). 카드는 표 변경 알림의 다시 읽기(정렬된 보드는 아래의 열 다시
    // 읽기)에서 곧 빠진다 — 여기서 지우지 않는다(서버의 답이 화면을 정한다)
    if (!result.value.inView) setNotice(MOVED_OUT_OF_VIEW_NOTICE)
    // 열 사이로 옮겼으면 두 열의 머리 값이 바뀐다(2d-3). 열 안 이동은 값이 그대로다.
    if (target.key !== fromKey) void refreshCalculations()
    // 정렬된 보드: 옮긴 카드의 자리는 정렬이 정한다(머리말). 열 안 이동은 여기 오지 않는다(resolveDrop 이 null).
    if (!manualOrder && target.key !== fromKey) await reloadColumn(target.key)
  }

  /**
   * 다른 가로줄로(B-4d · 정본 [보강 B-4] ⑦) — 두 축을 한 번에(놓은 열 · 그 가로줄). 이 가로줄에서 먼저 빼고, 서버의 답(새 값의 카드)을 그
   * 가로줄이 받는다. 거절되면 까닭을 말하고 서버 렌더를 다시 부른다(가로줄들이 제 칸을 받아들인다).
   */
  const moveToLane = async (rowId: string, laneKey: string, lane: BoardLane, target: DropTarget, focus = false) => {
    if (findRow(rowId) === null) return
    setError(null)
    setNotice(null)
    ownWrites.note(rowId)
    update((current) =>
      current.map((g) => (g.rows.some((r) => r.id === rowId) ? { ...g, count: Math.max(0, g.count - 1), rows: g.rows.filter((r) => r.id !== rowId) } : g)),
    )
    setPendingMoves((n) => n + 1)
    const result = await api.moveCard(workspaceId, viewId, {
      rowId,
      groupKey: target.key,
      beforeRowId: target.beforeRowId,
      search: props.search ?? null,
      subGroupKey: laneKey,
    })
    setPendingMoves((n) => n - 1)
    if (!result.ok) {
      setError(result.message)
      lane.reload()
      return
    }
    writtenVersions.note(result.value.row)
    lane.receive(result.value.row, target)
    // 메뉴로 옮겼으면(B-4e) 새 가로줄의 그 카드로 포커스를 넘긴다
    if (focus) lane.focus(rowId)
    if (!result.value.inView) setNotice(MOVED_OUT_OF_VIEW_NOTICE)
  }

  // ── 읽기 ────────────────────────────────────────────────────────────

  const reloadColumn = async (key: string) => {
    const result = await api.loadGroupRows(workspaceId, viewId, key, null, props.search, props.lane?.key)
    if (!result.ok) {
      setError(result.message)
      return
    }
    addCovers(result.value.covers)
    update((current) =>
      current.map((g) =>
        g.key === key
          ? { ...g, rows: result.value.rows, hasMore: result.value.hasMore, nextCursor: result.value.nextCursor }
          : g,
      ),
    )
  }

  const loadMore = async (group: BoardGroupJson) => {
    if (group.nextCursor === null || loadingKey !== null) return
    setLoadingKey(group.key)
    setError(null)
    const result = await api.loadGroupRows(workspaceId, viewId, group.key, group.nextCursor, props.search, props.lane?.key)
    setLoadingKey(null)
    if (!result.ok) {
      setError(result.message)
      return
    }
    addCovers(result.value.covers)
    update((current) =>
      current.map((g) => {
        if (g.key !== group.key) return g
        return {
          ...g,
          // 그사이 `+` 로 붙인 카드가 다음 페이지에 또 올 수 있다 — 왔으면 제자리에 선다.
          rows: appendPage(g.rows, result.value.rows, made.current),
          hasMore: result.value.hasMore,
          nextCursor: result.value.nextCursor,
        }
      }),
    )
  }

  // ── 새 카드 · 제목 ──────────────────────────────────────────────────

  /** `templateId` 가 `null` 이면 빈 카드다. 무엇으로 만들지는 열의 `New ▾` 가 정한다(`new-row-menu.tsx`). */
  const addCard = async (group: BoardGroupJson, templateId: string | null) => {
    if (busyKey !== null) return
    setBusyKey(group.key)
    setError(null)
    setNotice(null)
    // F-04-03: 그 그룹 값이 미리 채워진 새 카드. 값이 곧 그룹이라 열에서 사라지지 않는다.
    // 템플릿으로 만들어도 이 값이 **템플릿의 값을 덮는다**(08 F-08-03 — 서버가 호출자의 셀을 나중에 쓴다).
    const result = await api.createRowFrom(workspaceId, viewId, {
      templateId,
      // 범주 열(10n-27)은 서버가 정한 옵션으로 — `+` 는 그 옵션이 있을 때만 선다
      // 가로줄 모드(B-4b)면 가로줄의 값도 — 두 값이 곧 칸이라 그 칸에서 사라지지 않는다
      cells: [...prefillCells(property.type, property.id, fillKeyOf(group, property) ?? group.key), ...(props.lane?.cells ?? [])],
    })
    setBusyKey(null)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    ownWrites.note(row.id)
    made.current.add(row.id)
    update((current) =>
      current.map((g) => (g.key === group.key ? { ...g, rows: [...g.rows, row], count: g.count + 1 } : g)),
    )
    setNotice(templateRowNote(result.value.skippedPages, result.value.skippedLinks))
    void refreshCalculations()
    // 새 카드의 제목을 바로 받는다 — 이름 없는 카드가 쌓이지 않게(표와 같은 규칙).
    // ★ 초안은 그 카드의 **지금 제목**이다 — 템플릿이 준 제목을 빈 글자로 덮지 않는다(표의 `addRow` 와 같은 이유).
    if (access.canEditContent && titleColumn !== null) {
      setEditing({ rowId: row.id, draft: cellText(readCell('title', row.properties[titleColumn.propertyId])) })
    }
  }

  // ── 카드 메뉴의 복제 · 휴지통(RW-1) ───────────────────────────────────

  /** 방금 휴지통으로 보낸 카드 — "되돌리기" 의 대상(RW-1). 다음 휴지통 · 복제 · 되돌림이 이 안내를 갈아 끼운다. */
  const [trashed, setTrashed] = useState<{ readonly rowId: string; readonly title: string } | null>(null)
  const [undoing, setUndoing] = useState(false)

  /**
   * 카드 복제(DR-1) — 사본은 원본 바로 뒤 카드다(서버가 그 자리에 만들었다). 같은 열에 원본 뒤로 끼운다(그룹 값이 복사됐다) · 답의 카드를 그대로 붙인다.
   * 정렬이 자리를 정하는 보드는 그 열을 다시 읽는다(끌기와 같다). 만드는 일과 같은 줄(`busyKey`)에 선다 — 델타가 그 사이 끼어들지 않는다.
   */
  const duplicateCard = async (rowId: string, fromKey: string) => {
    if (busyKey !== null) return
    setBusyKey(fromKey)
    setError(null)
    setNotice(null)
    setTrashed(null)
    const result = await api.duplicateRow(workspaceId, rowId)
    setBusyKey(null)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    ownWrites.note(row.id)
    update((current) =>
      current.map((g) => {
        if (g.key !== fromKey || g.rows.some((r) => r.id === row.id)) return g
        const at = g.rows.findIndex((r) => r.id === rowId)
        if (at < 0) return g
        return { ...g, count: g.count + 1, rows: [...g.rows.slice(0, at + 1), row, ...g.rows.slice(at + 1)] }
      }),
    )
    setNotice(duplicatedRowNote(result.value.skippedPages, result.value.skippedLinks))
    void refreshCalculations()
    if (!manualOrder) await reloadColumn(fromKey)
  }

  /** 카드를 휴지통으로(TR-2 — 행의 하위 페이지도 서버가 함께). 성공하면 그 카드를 뺀다(삭제 델타와 같은 결과) · 안내에 "되돌리기". */
  const trashCard = async (rowId: string) => {
    const row = findRow(rowId)
    if (row === null || busyKey !== null) return
    setError(null)
    setNotice(null)
    const result = await api.trashRow(workspaceId, rowId)
    if (!result.ok) {
      setError(result.message)
      return
    }
    ownWrites.note(rowId)
    update((current) =>
      current.map((g) => (g.rows.some((r) => r.id === rowId) ? { ...g, count: Math.max(0, g.count - 1), rows: g.rows.filter((r) => r.id !== rowId) } : g)),
    )
    setTrashed({ rowId, title: row.title })
    void refreshCalculations()
  }

  /** 되돌리기 — 휴지통 복원과 같은 서버 길. 되살린 카드는 서버 화면을 다시 불러 제자리에 받는다(`router.refresh` — 표 변경 신호도 같은 결과를 준다). */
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

  /** 이 카드의 메뉴 — 서는 항목(권한) · 주소 · 복제 · 휴지통. 피크 항목은 뷰가 피크 방식일 때만(`peekBase`). */
  const cardMenu = (row: RowJson, groupKey: string): CardMenu => ({
    items: rowMenuItems({ canCreateRows: access.canCreateRows, canEditContent: access.canEditContent, peekAvailable: props.peekBase != null }),
    fullHref: rowOpenHref(workspaceId, row.id, null),
    peekHref: props.peekBase == null ? null : rowOpenHref(workspaceId, row.id, props.peekBase),
    onDuplicate: () => void duplicateCard(row.id, groupKey),
    onTrash: () => void trashCard(row.id),
    onNotice: setNotice,
    onError: setError,
  })

  const commitTitle = async () => {
    const e = editingRef.current
    if (e === null || titleColumn === null) return
    // Enter 와 blur 가 같은 편집을 두 번 저장하지 않게 먼저 닫는다.
    setEditing(null)
    const row = findRow(e.rowId)
    if (row === null) return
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
    update((current) => mapRow(current, e.rowId, (r) => withValue(r, parsed.value)))
    ownWrites.note(e.rowId, titleColumn.propertyId)
    // 뷰를 실어 보낸다 — 고친 카드가 조건 밖이면 곧 빠지므로 그 까닭을 말한다(10n-16)
    const result = await api.updateCellInView(workspaceId, e.rowId, titleColumn.propertyId, parsed.value, { id: viewId, search: props.search ?? null })
    ownWrites.note(e.rowId, titleColumn.propertyId)
    if (!result.ok) {
      update((current) => mapRow(current, e.rowId, (r) => withValue(r, previous)))
      setError(result.message)
      return
    }
    takeRow(result.value.row)
    if (result.value.inView === false) setNotice(EDITED_OUT_OF_VIEW_NOTICE)
    // 제목의 계산(값 세기 · 고유 값)이면 머리 값이 바뀐다(2d-3).
    if (calculation?.propertyId === titleColumn.propertyId) void refreshCalculations()
  }

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    if (event.key === 'Enter') void commitTitle()
    else setEditing(null)
    // 칸이 사라지면 포커스가 body 로 떨어진다 — 그 카드로 돌린다(이어서 키보드로 다닌다 · 본문 안에서는 다음 Esc 가 블록으로 나간다 · IB-5a)
    event.currentTarget.closest('li')?.focus({ preventScroll: true })
  }

  // ── 그룹 숨기기 · 보이기 (edit_structure) ──────────────────────────

  const setHidden = async (key: string, hidden: boolean) => {
    const next = new Set(groupBy.hidden ?? [])
    if (hidden) next.add(key)
    else next.delete(key)
    setError(null)
    const result = await api.updateView(workspaceId, viewId, { groupBy: { ...groupBy, hidden: [...next] } })
    if (!result.ok) {
      setError(result.message)
      return
    }
    router.refresh()
  }

  // ── 그리기 ──────────────────────────────────────────────────────────

  const { labels, icons: relationIcons } = useRelationLabels(
    workspaceId,
    props.relationLabels,
    props.relationIcons,
    groups.flatMap((g) => g.rows),
    columns,
  )
  // 사람 칸의 이름(6g-2) — 카드의 배지
  const { names: peopleNames } = usePeopleNames(workspaceId, props.peopleNames ?? {}, groups.flatMap((g) => g.rows), columns)
  // rollup 칸의 값(10n-33) — 카드의 배지. 신호로 서버 렌더를 다시 부르면 다시 계산된 것을 받아들인다(카드와 같은 때 · `use-rollup-values.ts` ③)
  const serverRollups = props.rollupValues ?? EMPTY_ROLLUP_PAGE
  const { page: rollups, adopt: adoptRollups, refresh: refreshRollups } = useRollupValues(
    workspaceId,
    dataSourceId,
    serverRollups,
    groups.flatMap((g) => g.rows),
    columns,
  )
  useAdoptServerValue(serverRollups, boardBusy, adoptRollups)

  // ── 바뀐 카드만(RT-5 · 정본 X-5 의 단계 ㉒~㉖) ──
  // 서버가 카드마다 그룹 키 · 그 그룹 안의 이웃 · 그룹 머리를 준다 — 그룹마다 평평한 합치기(`grouped-delta-merge.ts`). 어느 그룹이든 어긋나면
  // 보드 전체를 다시 읽는다. 여러 값 그룹(다중 선택 — 한 카드가 여러 열에 선다) · 가로줄(하위 그룹)은 묻지 않고 다시 읽는다(㉓).
  const cardFlash = useCardFlash(boardRef)
  const syncStats = useViewDeltaSync({
    workspaceId,
    dataSourceId,
    viewId,
    busy: boardBusy,
    enabled: props.live !== false,
    renderedAt: props.renderedAt,
    deltaCapable: property.type !== 'multi_select' && !props.lane,
    server: props.groups,
    attempt: async (after) => {
      const at = localSeq.current
      const pages = groupPages(groupsRef.current)
      if (pages === null) return { kind: 'full', cursor: null }
      const result = await api.loadDelta(workspaceId, dataSourceId, viewId, after, { search: props.search ?? null, pages, covers: showCover })
      // 묻는 사이 이 화면에서 옮기거나 더 읽었다 — 그 답은 옛 목록의 것이다
      if (localSeq.current !== at || boardBusyRef.current) return { kind: 'retry' }
      if (!result.ok || result.value === null) return { kind: 'full', cursor: null }
      const delta = result.value
      if (groupedDeltaFallback(delta, groupsRef.current) !== null) return { kind: 'full', cursor: delta.cursor }
      if (delta.rows.length > 0) {
        const merged = mergeGroupedDelta(groupsRef.current, delta.rows, made.current)
        if (merged === null) return { kind: 'full', cursor: delta.cursor }
        // 새로 선 카드의 미리보기(BC-1) — 델타가 싣는다
        addCovers(delta.covers)
        const heads = new Map((delta.groups ?? []).map((h) => [h.key, h]))
        const previous = groupsRef.current.flatMap((g) => g.rows)
        // 머리(개수 · 계산)는 서버의 것으로 — 다시 읽지 않는다(㉔)
        update((current) =>
          current.map((g) => {
            const head = heads.get(g.key)
            const rows = merged.rows.get(g.key) ?? g.rows
            return head === undefined ? { ...g, rows } : { ...g, rows, count: head.count, calculation: head.calculation }
          }),
        )
        const next = groupsRef.current.flatMap((g) => g.rows)
        cardFlash.flash(previous, next, flashablePropertyIds([...(titleColumn === null ? [] : [titleColumn]), ...badgeColumns]))
        refreshRollups(next.map((r) => r.id))
      }
      return { kind: 'applied', cursor: delta.cursor, behind: delta.behind }
    },
  })
  // 수식 칸의 값(10n-34) — 카드의 배지. 그 카드의 칸으로 여기서 계산한다(표와 같은 함수 — 열을 옮겨 칸이 바뀌면 따라 바뀐다)
  const formulas = useMemo(() => (props.formulaPlan ? formulaEvaluator(props.formulaPlan) : null), [props.formulaPlan])
  const formulaValues = useMemo(() => formulaValuesByRow(formulas, groups.flatMap((g) => g.rows), columns), [formulas, groups, columns])

  // 카드에서 속성 고치기(EC-1) — 레코드(`DatabaseTable variant="record"`)를 카드 곁에 띄운다. 열린 행은 여기(보드)가 들고 있어 카드가 다시 그려져도
  // 닫히지 않는다. 레코드에서 값이 바뀌면 그 카드의 배지가 바로 바뀐다(`takeRow` — 낙관적인 값 · 서버의 답 · 되돌림 모두)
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
      const shown = groupsRef.current.flatMap((g) => g.rows).find((r) => r.id === row.id)
      takeRow(row)
      // 버전이 그대로면 낙관적인 값이거나 되돌림이다 — 서버의 값은 아직 바뀌지 않았으니 묻지 않는다
      if (shown?.version === row.version) return
      // 열 머리의 계산 · rollup 은 이 카드의 값으로 만들어졌다 — 다시 받는다(셀 고치기 뒤의 갱신과 같은 길)
      void refreshCalculations()
      if (badgeColumns.some((c) => c.type === 'rollup')) refreshRollups([row.id])
    },
    // 팝오버의 저장도 이 화면의 쓰기다(FX-22)
    onSaving: (delta) => setPendingMoves((n) => n + delta),
    onOutOfView: () => setNotice(EDITED_OUT_OF_VIEW_NOTICE),
    onLateFailure: (rowId, revert, message) => {
      update((current) => mapRow(current, rowId, revert))
      setError(message)
    },
  })
  const canEditCard = (row: RowJson) => showsCardEdit({ canEditContent: access.canEditContent, locked: row.locked, columns: badgeColumns })

  // ── 여러 카드 고르기(MR-2) — 가로줄 모드면 저장소와 막대는 바깥(`sub-grouped-board.tsx`)에 하나 ──
  const { store: selectionStore, shared: sharedBar } = useSelectionStore()
  const selectable = access.canCreateRows || access.canEditContent
  /** 화면에 선 열(숨기지 않은 것) — 접힌 가로줄은 없다. */
  const shownForSelection = () => (props.selectionHidden ? [] : groupsRef.current.filter((g) => !g.hidden))
  useRowParticipant(selectionStore, selectable, {
    rank: () => props.selectionRank ?? 0,
    ids: () => shownForSelection().flatMap((g) => g.rows.map((r) => r.id)),
    hasMore: () => shownForSelection().some((g) => g.hasMore),
    apply: (change, patch) => {
      if (change.kind === 'reload') {
        router.refresh()
        return
      }
      // 함께 끌어 옮겼다(MR-3) — 제 가로줄 키를 주고 받은 것을 그린다
      if (change.kind === 'moved') {
        update((current) => patch.groups(current, props.lane?.key))
        for (const id of change.ids) ownWrites.note(id)
        refreshRollups(change.ids.filter((id) => findRow(id) !== null))
        return
      }
      update(patch.groups)
      if (change.kind === 'set') refreshRollups(change.rows.map((r) => r.id))
      // 열 · 자리를 정하는 것(묶는 값 · 정렬)과 서버만 아는 것(가로줄의 수 · 사본의 미리보기)은 서버 화면을 다시 읽는다
      const moved =
        change.kind === 'set'
          ? change.propertyId === property.id || change.propertyId === props.lane?.propertyId || !manualOrder
          : props.lane != null || (change.kind === 'duplicated' && (!manualOrder || showCover))
      if (moved) router.refresh()
      else void refreshCalculations()
    },
  })

  // 상대 날짜 그룹(B-3) — 서버의 오늘이 이 기기의 오늘과 다르면 쿠키를 맞추고 한 번 새로 받는다
  useViewerToday(property.today)
  const visible = groups.filter((g) => !g.hidden)
  const hiddenGroups = groups.filter((g) => g.hidden)
  /** 카드를 받을 수 있는 열 — 채울 값이 있다(`fillKeyOf`). 끌기 · "옮기기" 메뉴가 다른 열로 옮길 때 묻는다(B-2b ③). */
  // 다른 열로 옮기면 그 열의 값이 되므로(값 쓰기) 내용을 고칠 수 없으면 받는 열이 없다 — 내 나만 보는 뷰의 손 순서만 열린 사람(OV-2)은 제 열 안에서만 옮긴다(놓은 뒤 거부되는 화면을 만들지 않는다)
  const accepting = new Set(canMoveAcross ? visible.filter((g) => fillKeyOf(g, property) !== null).map((g) => g.key) : [])
  // 가로줄(B-4d) — 다른 가로줄에서 끌어 오는 카드를 받는 차선으로 올린다. 렌더마다 다시 올린다(지금의 열 · 받을 수 있는 열을 그대로 읽게)
  useEffect(() => {
    if (boardLanes === null || !props.lane) return
    const laneAccepts = props.lane.accepts !== false
    // 끄는 카드는 이 가로줄에 없다 — 자리 세기에서 뺄 카드 · 제자리 열이 없다. 접힌 가로줄(본문이 숨었다)에는 놓지 못한다 — 보이지 않는 칸으로 옮기지 않는다
    const shown = () => boardRef.current !== null && boardRef.current.closest('[hidden]') === null
    const takes = (columnKey: string) => laneAccepts && shown() && accepting.has(columnKey)
    const foreignDrop = (point: LanePoint, moving?: readonly string[]): DropTarget | null =>
      laneAccepts && shown() ? resolveDrop(measure().filter((c) => accepting.has(c.key)), { id: '', fromKey: '\u0000', moving }, point.x, point.y, manualOrder) : null
    return boardLanes.register(props.lane.key, {
      bounds: () => boardRef.current?.closest<HTMLElement>('[data-testid="db-lane"]')?.getBoundingClientRect() ?? null,
      label: props.lane.label,
      takes,
      // 받은 카드가 아직 그려지기 전이면(무거운 판에서 그림이 커밋보다 먼저 온다) 다음 그림에 다시 — 열 번까지
      focus: (rowId) => {
        let tries = 0
        const go = () => {
          const button = boardRef.current?.querySelector<HTMLElement>(`[data-row-id="${rowId}"] [data-testid="db-card-move"]`)
          if (button) button.focus()
          else if ((tries += 1) < 10) requestAnimationFrame(go)
        }
        requestAnimationFrame(go)
      },
      dropAt: foreignDrop,
      preview: (point, moving) => {
        const target = point === null ? null : foreignDrop(point, moving)
        if (!sameTarget(dropRef.current, target)) {
          dropRef.current = target
          setDrop(target)
        }
      },
      receive: (row, target) => {
        update((current) =>
          current.map((g) => (g.key === target.key ? { ...g, count: g.count + 1, rows: [...insertRow(g.rows, row, target.beforeRowId)] } : g)),
        )
        // 정렬된 보드는 정렬이 자리를 정한다 — 그 칸을 다시 읽는다(가로줄 안의 끌기와 같다)
        if (!manualOrder) void reloadColumn(target.key)
      },
      reload: () => router.refresh(),
    })
  })
  /** 카드의 "옮기기"가 고를 자리(10m-2) — 화면에 선 열만(숨긴 그룹으로는 옮기지 않는다 — 끌기와 같다). */
  const cardMove = (rowId: string, fromKey: string): CardMove | null => {
    const choices = moveChoices(visible, rowId, manualOrder, fromKey)
    if (choices === null) return null
    // 같은 열 안의 한 칸 말고는 갈 곳이 없다(받는 열이 없다) — 메뉴에 올릴 것이 없으면 메뉴가 서지 않는다
    if (!canMoveAcross && choices.up === null && choices.down === null) return null
    const labelByKey = new Map(visible.map((g) => [g.key, labelOf(g)]))
    const self = props.lane
    const column = visible.find((g) => g.key === fromKey && g.rows.some((r) => r.id === rowId))
    return {
      ...choices,
      // 다른 가로줄의 같은 열 맨 뒤(B-4e) — 열 때 센다(그때의 접힘 · 받는 열)
      lanes: () =>
        boardLanes === null || !self || column === undefined
          ? []
          : boardLanes
              .list()
              .filter((e) => e.key !== self.key && e.lane.takes(column.key))
              .map((e) => ({
                key: e.key,
                label: e.lane.label,
                go: () => void moveToLane(rowId, e.key, e.lane, { key: column.key, beforeRowId: null }, true),
              })),
      others: choices.others.filter((o) => accepting.has(o.key)).map((o) => ({ ...o, label: labelByKey.get(o.key) ?? o.key })),
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={tableName || UNTITLED}>
      <div
        ref={boardRef}
        data-testid="db-board"
        data-manual-order={manualOrder}
        // 마지막 맞추기가 델타였나 다시 읽기였나 · 센 수(RT-5 — 검사용 · 그리지 않는다)
        data-sync={syncStats.last ?? undefined}
        data-sync-delta={syncStats.delta}
        data-sync-full={syncStats.full}
        className={`flex items-start gap-3 overflow-x-auto pb-3 ${draggingId !== null ? 'select-none' : ''}`}
      >
        {visible.map((group) => {
          const label = labelOf(group)
          const isTarget = drop !== null && drop.key === group.key
          return (
            <section
              key={group.key}
              data-group-key={group.key}
              data-testid="db-board-column"
              data-drop-target={isTarget || undefined}
              data-card-size={layout.cover_size}
              aria-label={label}
              className={`flex ${COLUMN_WIDTH[layout.cover_size]} flex-none flex-col gap-2 rounded-md p-2 ${
                isTarget ? 'bg-blue-50 dark:bg-blue-950/40' : 'bg-neutral-50 dark:bg-neutral-900'
              }`}
            >
              <header className="flex items-center gap-1.5 px-1">
                {group.option ? (
                  <OptionChip option={group.option} />
                ) : (
                  <span className="truncate text-sm font-medium text-neutral-700 dark:text-neutral-200">{label}</span>
                )}
                {calculation !== null && group.calculation !== null ? (
                  <span
                    data-testid="db-board-calc"
                    title={`${calculation.propertyName} · ${CALCULATION_LABEL[calculation.fn]} · ${formatCalculation(group.calculation, calculation.numberFormat)}`}
                    className="truncate text-xs tabular-nums text-neutral-500 dark:text-neutral-400"
                  >
                    {formatCalculation(group.calculation, calculation.numberFormat)}
                  </span>
                ) : (
                  <span data-testid="db-board-count" className="text-xs tabular-nums text-neutral-400">
                    {group.count}
                  </span>
                )}
                <span className="ml-auto flex items-center">
                  {selectable && group.rows.length > 0 && <ColumnSelectMenu label={label} onSelectAll={() => selectionStore.add(group.rows.map((r) => r.id))} />}
                  {access.canCreateRows && fillKeyOf(group, property) !== null && (
                    <NewRowMenu
                      workspaceId={workspaceId}
                      viewId={viewId}
                      dataSourceId={dataSourceId}
                      defaultTemplate={defaultTemplate}
                      canSetDefault={canSetDefaultOf(viewAccess)}
                      canPickTemplate={access.canViewAllRows}
                      canSetRepeat={access.canEditStructure && access.canCreateRows}
                      busy={busyKey !== null}
                      onCreate={(templateId) => void addCard(group, templateId)}
                      onDefaultChange={setDefaultTemplate}
                      label="+"
                      ariaLabel={
                        defaultTemplate === null
                          ? `${label}에 새로 만들기`
                          : `${label}에 ${defaultTemplate.title || UNTITLED_TEMPLATE} 템플릿으로 새로 만들기`
                      }
                      // 오른쪽 열에서 왼쪽 기준으로 열면 목록이 화면 밖으로 나간다.
                      align="right"
                      testId="db-board-add"
                    />
                  )}
                  {viewAccess.canEditStructure && (
                    <button
                      type="button"
                      aria-label={`${label} 그룹 숨기기`}
                      data-testid="db-board-hide"
                      onClick={() => void setHidden(group.key, true)}
                      className="rounded px-1.5 text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                    >
                      –
                    </button>
                  )}
                </span>
              </header>

              <ul className="flex flex-col gap-1.5" aria-label={`${label} 카드`}>
                {group.rows.map((row) => (
                  <BoardCard
                    key={row.id}
                    row={row}
                    openHref={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                    groupKey={group.key}
                    badgeColumns={badgeColumns}
                    button={{ workspaceId, canPress: access.canEditContent }}
                    relationLabels={labels}
                    peopleNames={peopleNames}
                    relationIcons={relationIcons}
                    rollups={rollups}
                    formulaValues={formulaValues?.get(row.id)}
                    formulaErrors={formulas?.errors}
                    reminders={reminders[row.id]}
                    dragging={draggingId === row.id}
                    flashed={cardFlash.flashed.get(row.id)}
                    color={rowColors[row.id]?.row}
                    dropBefore={isTarget && drop.beforeRowId === row.id}
                    coverBox={
                      showCover
                        ? { cover: covers[row.id], aspect: layout.cover_aspect, isBroken: (src) => broken.has(src), onBroken: markBroken }
                        : null
                    }
                    editing={editing?.rowId === row.id ? editing : null}
                    canDrag={canMoveCards}
                    check={
                      selectable ? (
                        <CardCheck
                          store={selectionStore}
                          rowId={row.id}
                          title={row.title}
                          order={() => group.rows.map((r) => r.id)}
                          className="absolute -left-1.5 -top-1.5 z-10 group-hover/card:opacity-100"
                        />
                      ) : null
                    }
                    inputRef={titleInputRef}
                    onDraft={(draft) => setEditing({ rowId: row.id, draft })}
                    onTitleKeyDown={onTitleKeyDown}
                    onTitleBlur={() => void commitTitle()}
                    onPointerDown={onCardPointerDown}
                    onPointerMove={onCardPointerMove}
                    onPointerUp={onCardPointerUp}
                    onPointerCancel={() => {
                      cancelPress()
                      endDrag()
                    }}
                    onContextMenu={onCardContextMenu}
                    move={canMoveCards ? cardMove(row.id, group.key) : null}
                    onMove={(target) => moveByMenu(row.id, group.key, target)}
                    menu={cardMenu(row, group.key)}
                    onEdit={canEditCard(row) ? (anchor) => cardEdit.open(row, anchor) : null}
                  />
                ))}
                {isTarget && drop.beforeRowId === null && <DropLine />}
              </ul>

              {group.rows.length === 0 && !isTarget && (
                <p className="px-1 text-xs text-neutral-400">카드가 없습니다.</p>
              )}

              {group.hasMore && (
                <button
                  type="button"
                  data-testid="db-board-load-more"
                  disabled={loadingKey !== null}
                  onClick={() => void loadMore(group)}
                  className="self-start rounded-md px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-200 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  {loadingKey === group.key ? '불러오는 중…' : `더 보기 (${group.rows.length} / ${group.count})`}
                </button>
              )}
            </section>
          )
        })}
      </div>

      {visible.length === 0 && !props.lane && (
        <p className="px-2 text-sm text-neutral-400" data-testid="db-board-empty">
          보이는 그룹이 없습니다.
        </p>
      )}

      {/* 가로줄 모드(B-4b)면 숨긴 열은 보드 아래 한 번만 말한다(가로줄마다 되풀이하지 않는다 — `sub-grouped-board.tsx`) */}
      {hiddenGroups.length > 0 && !props.lane && (
        <div data-testid="db-board-hidden" className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
          <span>숨긴 그룹</span>
          {hiddenGroups.map((group) => {
            const label = labelOf(group)
            return (
              <span
                key={group.key}
                data-testid="db-board-hidden-group"
                className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800"
              >
                {label}
                <span className="tabular-nums text-neutral-400">{group.count}</span>
                {viewAccess.canEditStructure && (
                  <button
                    type="button"
                    aria-label={`${label} 그룹 보이기`}
                    data-testid="db-board-show"
                    onClick={() => void setHidden(group.key, false)}
                    className="ml-1 text-blue-700 hover:underline dark:text-blue-300"
                  >
                    보이기
                  </button>
                )}
              </span>
            )
          })}
        </div>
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
      {/* 남이 바꾼 카드(RT-5 ㉖) — 낭독기에는 카드마다가 아니라 한 줄로 */}
      <p role="status" className="sr-only">
        {cardFlash.summary}
      </p>
      {cardEdit.node}
      {selectable && !sharedBar && (
        <RowBulkHost
          store={selectionStore}
          workspaceId={workspaceId}
          dataSourceId={dataSourceId}
          columns={props.bulkColumns ?? columns}
          canCreateRows={access.canCreateRows}
          canEditContent={access.canEditContent}
          names={peopleNames}
        />
      )}
    </section>
  )
}

function DropLine() {
  return <li aria-hidden data-testid="db-board-drop" className="h-0.5 rounded bg-blue-500" />
}

function BoardCard({
  row,
  openHref,
  groupKey,
  badgeColumns,
  button,
  relationLabels,
  peopleNames,
  relationIcons,
  rollups,
  formulaValues,
  formulaErrors,
  reminders,
  dragging,
  flashed,
  color,
  dropBefore,
  coverBox,
  editing,
  canDrag,
  check,
  inputRef,
  onDraft,
  onTitleKeyDown,
  onTitleBlur,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onContextMenu,
  move,
  onMove,
  menu,
  onEdit,
}: {
  /** 카드에서 속성 고치기(EC-1) — 서지 않는 카드(권한 · 잠금 · 고칠 칸 없음)는 null. 단추도 메뉴 항목도 서지 않는다. */
  onEdit: ((anchor: HTMLElement | null) => void) | null
  row: RowJson
  /** 그 행 페이지(8f-1). */
  openHref: string
  groupKey: string
  badgeColumns: readonly ViewColumn[]
  /** 버튼 칸의 재료(5a-4) — 카드에도 단추가 선다. */
  button: { readonly workspaceId: string; readonly canPress: boolean }
  relationLabels: RelationLabels
  relationIcons: RelationIcons
  peopleNames: PeopleNames
  rollups: RollupPage
  formulaValues: Readonly<Record<string, FormulaValue>> | undefined
  formulaErrors: Readonly<Record<string, string | null>> | undefined
  reminders: Readonly<Record<string, DateReminderJson>> | undefined
  dragging: boolean
  /** 남이 바꾼 카드의 칠한 차례(RT-5 ㉖) — 없으면 칠하지 않았다. */
  flashed: number | undefined
  /** 조건부 색(RC-2) — 카드의 바탕(`globals.css`). */
  color: RowColor | undefined
  dropBefore: boolean
  /** 카드의 미리보기(BC-1) — 미리보기를 끈 보드는 null(자리도 없다). */
  coverBox: {
    readonly cover: CardCover | undefined
    readonly aspect: GalleryLayout['cover_aspect']
    readonly isBroken: (src: string) => boolean
    readonly onBroken: (src: string) => void
  } | null
  editing: Editing | null
  canDrag: boolean
  /** 고르기의 체크 상자(MR-2) — 왼쪽 위 모서리. 고를 수 없는 사람에게는 null. */
  check: ReactNode
  inputRef: RefObject<HTMLInputElement | null>
  onDraft: (draft: string) => void
  onTitleKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  onTitleBlur: () => void
  onPointerDown: (row: RowJson, key: string, event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerCancel: () => void
  onContextMenu: (event: ReactMouseEvent<HTMLLIElement>) => void
  /** 끌지 않고 옮길 자리(10m-2) — 옮길 수 없으면 null(단추가 서지 않는다). */
  move: CardMove | null
  onMove: (target: DropTarget) => void
  /** 행 메뉴(RW-1) — 열기 · 복제 · 링크 복사 · 휴지통. "옮기기" 와 한 메뉴다. */
  menu: CardMenu
}) {
  return (
    <>
      {dropBefore && <DropLine />}
      <li
        data-row-id={row.id}
        data-testid="db-board-card"
        data-dragging={dragging || undefined}
        data-remote-changed={flashed}
        data-row-color={color}
        data-paint-edge={color === undefined ? undefined : true}
        tabIndex={0}
        onPointerDown={(e) => onPointerDown(row, groupKey, e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={onContextMenu}
        // 터치 — 길게 누르는 동안 글자를 고르거나 기기의 미리 보기를 띄우지 않는다(10m-1)
        className={`group/card relative flex flex-col gap-1 rounded-md border border-neutral-200 bg-white px-2.5 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 touch:select-none [-webkit-touch-callout:none] dark:border-neutral-700 dark:bg-neutral-950 ${CARD_PICKED} ${
          canDrag ? 'cursor-grab' : ''
        } ${dragging ? 'opacity-40' : ''}`}
      >
        {flashed !== undefined && <span aria-hidden data-card-flash={flashed} className={CARD_FLASH_LAYER} />}
        {check}
        {coverBox !== null && (
          // 카드 가장자리까지 — 카드의 안쪽 여백(px-2.5 py-2)만큼 당겨 붙인다
          <CardCoverBox
            {...coverBox}
            className="-mx-2.5 -mt-2 mb-1 h-24 !w-[calc(100%+1.25rem)] overflow-hidden rounded-t-md"
            testId="db-board-cover"
            imageTestId="db-board-cover-image"
          />
        )}
        {editing !== null ? (
          <input
            ref={inputRef}
            value={editing.draft}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={onTitleKeyDown}
            onBlur={onTitleBlur}
            aria-label="카드 제목"
            data-testid="db-board-title-input"
            placeholder={UNTITLED}
            autoComplete="off"
            className="w-full bg-transparent outline-none"
          />
        ) : (
          // 카드 제목은 그 행 페이지의 아이콘을 앞에 단다(8c-3a — 없으면 기본 글리프).
          <div className="group/title flex items-start gap-1.5">
            <div
              data-testid="db-board-card-title"
              className={`flex min-w-0 flex-1 items-start gap-1.5 ${row.title ? 'break-words' : 'text-neutral-400'}`}
            >
              <PageIconView icon={row.icon} fallback className="mt-[0.2em]" />
              <span className="min-w-0">{row.title ? <Highlighted text={row.title} /> : UNTITLED}</span>
              {row.locked === true && <RowLockMark />}
            </div>
            {/* 그 행 페이지를 연다(8f-1) — 카드를 끄는 누르기로 번지지 않게 막는다. 제목 옆에 둔다(제목의 글자에 섞이지 않게). */}
            <Link
              href={openHref}
              scroll={false}
              data-testid="db-row-open"
              aria-label={`${row.title || UNTITLED} 열기`}
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 after:content-['열기'] hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
            />
            {onEdit !== null && (
              <CardEditButton
                title={row.title || UNTITLED}
                onOpen={onEdit}
                className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
              />
            )}
            <CardMenuButton title={row.title || UNTITLED} move={move} onMove={onMove} menu={menu} onEdit={onEdit === null ? null : () => onEdit(null)} />
          </div>
        )}
        <CardBadges
          row={row}
          columns={badgeColumns}
          relationLabels={relationLabels}
          relationIcons={relationIcons}
          peopleNames={peopleNames}
          rollups={rollups}
          formulaValues={formulaValues}
          formulaErrors={formulaErrors}
          reminders={reminders}
          testId="db-board-badge"
          button={button}
        />
      </li>
    </>
  )
}

/** 카드의 "옮기기"가 고를 자리 — 열의 이름을 붙였다(`moveChoices` 의 것). */
type CardMove = {
  readonly others: readonly { readonly key: string; readonly label: string; readonly target: DropTarget }[]
  /** 다른 가로줄로(B-4e) — 가로줄 모드에서만 있다 · 열 때 센다. */
  readonly lanes: () => readonly { readonly key: string; readonly label: string; readonly go: () => void }[]
  readonly up: DropTarget | null
  readonly down: DropTarget | null
}

/** 카드의 행 메뉴(RW-1)에 쓰는 것 — 서는 항목 · 주소 · 복제 · 휴지통 · 알림. 보드가 카드마다 만든다(`cardMenu`). */
type CardMenu = {
  readonly items: readonly RowMenuItem[]
  readonly fullHref: string
  readonly peekHref: string | null
  readonly onDuplicate: () => void
  readonly onTrash: () => void
  readonly onNotice: (message: string) => void
  readonly onError: (message: string) => void
}

/**
 * 카드 메뉴(RW-1 · 정본 [보강 RW-1] ④) — 카드의 `···` 단추가 연다. 앞에 **끌지 않고 옮기기**(10m-2 · WCAG 2.5.7 끌기 동작의 대안 · 2.1.1 키보드)가
 * 있다: 같은 열의 위 · 아래(수동 순서일 때) · 다른 열마다(그 열의 맨 뒤) · 다른 가로줄로(B-4e). 끌기와 같은 자리라 같은 요청으로 간다(`commitMove`).
 * 그 뒤에 행 메뉴(열기 · 복제 · 링크 복사 · 휴지통으로 — `row-menu-button.tsx`)가 선다. 옮길 수 없는 카드(정렬 · 권한)는 행 메뉴만이다.
 *
 * 목록은 몸으로 내보낸 층이다(`AnchoredLayer`) — 그래서 DOM 의 탭 순서가 단추 뒤로 이어지지 않는다. 열 때 첫 항목에 포커스를 두고,
 * Esc 는 단추로 돌려준다 · 포커스가 층과 단추 밖으로 나가면 닫는다 · 바깥을 누르면 닫는다(`RowMenuButton`).
 */
function CardMenuButton({
  title,
  move,
  onMove,
  menu,
  onEdit,
}: {
  title: string
  move: CardMove | null
  onMove: (target: DropTarget) => void
  menu: CardMenu
  /** "속성 고치기"(EC-1 · 키보드로 여는 길) — 없으면 그 항목이 서지 않는다. */
  onEdit: (() => void) | null
}) {
  const item = 'flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800'
  return (
    <RowMenuButton
      testId="db-card-move"
      label={`${title} 메뉴`}
      text="···"
      className="rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
      items={menu.items}
      fullHref={menu.fullHref}
      peekHref={menu.peekHref}
      onDuplicate={menu.onDuplicate}
      onTrash={menu.onTrash}
      onNotice={menu.onNotice}
      onError={menu.onError}
      extra={
        move === null && onEdit === null
          ? undefined
          : (close) => {
              // 속성 고치기(EC-1) — 카드의 연필과 같은 팝오버를 연다(키보드 · 연필이 안 보이는 화면의 길)
              const editItem =
                onEdit === null ? null : (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-card-edit-menu"
                    className={item}
                    onClick={() => {
                      close()
                      onEdit()
                    }}
                  >
                    ✎ 속성 고치기
                  </button>
                )
              if (move === null) return editItem
              // 다른 가로줄(B-4e) — 열 때 센다(이 함수는 층이 서 있는 동안에만 그린다)
              const lanes = move.lanes()
              const pick = (target: DropTarget) => {
                close()
                onMove(target)
              }
              return (
                <>
                {editItem}
                <div role="group" aria-label={`${title} 옮길 자리`} data-testid="db-card-move-menu">
                  {move.up !== null && (
                    <button type="button" role="menuitem" data-testid="db-card-move-up" className={item} onClick={() => pick(move.up!)}>
                      ↑ 위로
                    </button>
                  )}
                  {move.down !== null && (
                    <button type="button" role="menuitem" data-testid="db-card-move-down" className={item} onClick={() => pick(move.down!)}>
                      ↓ 아래로
                    </button>
                  )}
                  {move.others.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      role="menuitem"
                      data-testid="db-card-move-to"
                      data-group-key={o.key}
                      className={item}
                      onClick={() => pick(o.target)}
                    >
                      → {o.label}
                    </button>
                  ))}
                  {lanes.length > 0 && (
                    <p aria-hidden className="px-2 pb-0.5 pt-1.5 text-xs text-neutral-400">
                      다른 가로줄로
                    </p>
                  )}
                  {lanes.map((l) => (
                    <button
                      key={`lane:${l.key}`}
                      type="button"
                      role="menuitem"
                      data-testid="db-card-move-lane"
                      data-lane-key={l.key}
                      aria-label={`가로줄 ${l.label} — 같은 열의 맨 뒤로`}
                      className={item}
                      onClick={() => {
                        close()
                        l.go()
                      }}
                    >
                      ↳ {l.label}
                    </button>
                  ))}
                </div>
                </>
              )
            }
      }
    />
  )
}
