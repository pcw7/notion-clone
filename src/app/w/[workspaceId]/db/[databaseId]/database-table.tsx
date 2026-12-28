'use client'

/**
 * 표 그리드 — W8-b (F-04-02 Table · F-03-16 셀 편집 · F-04-15 "더 보기")
 *
 * 정본: 04-database-views.md F-04-02 · F-04-15 / 03-database-core.md F-03-16 · F-03-17
 *
 * ──────────────────────────────────────────────────────────────────────
 * 평범한 `<table>` 이다 — TanStack 을 쓰지 않는다 (HANDOFF §3.2-11)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 필터·정렬·페이지네이션이 전부 서버 쪽이고 한 번에 50행만 그린다. TanStack 의 핵심
 * 가치(클라이언트 테이블 상태 · 가상화)를 쓰지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * List 뷰도 이 컴포넌트다 — `variant="list"` (보드 4c-2조각 · F-04-04)
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-04-04: *"table view 렌더러에 `variant='list'` 를 두어 셀 컴포넌트를 재사용하고 그리드 레이아웃만 교체한다. 별도
 * 컴포넌트 트리를 만들면 셀 에디터를 두 벌 유지하게 된다."* 그래서 List 는 **같은 DOM(격자 · 행 · 칸)에 배치만 다르다** —
 * 선택 · 편집 · 키보드 이동 · 저장 · "더 보기"가 전부 한 벌이다. 다른 것은 셋: 머리 행을 화면에서 감춘다(이름은 스크린
 * 리더에 남긴다 · 머리 메뉴와 속성 추가는 List 에 없다), 행이 가로로 흐른다(제목 왼쪽 · 속성 오른쪽), 빈 칸을 접는다.
 * 어느 칸을 접는지는 `lib/database/list-layout.ts` 가 정한다(DOM 없이 검사).
 *
 * `display` 를 바꾼 `<table>` 은 브라우저가 표의 암묵 역할을 떼어낼 수 있다. 그래서 `grid` · `rowgroup` · `row` ·
 * `gridcell` 을 **명시한다.**
 *
 * ──────────────────────────────────────────────────────────────────────
 * 규칙은 순수 함수에 있고, 이 파일은 조립만 한다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   키 → 다음 상태      `grid-nav.ts` 의 `handleGridKey`
 *   값 ↔ 글자           `cell-format.ts`
 *   값의 계약           `validateCellValue` (서버와 같은 함수 — `cell-format.ts` 가 부른다)
 *
 * 여기 남는 것은 포커스를 옮기고, 요청을 보내고, 실패하면 되돌리는 일이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 포커스는 칸이 갖는다 (roving tabindex)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 선택된 칸 하나만 `tabIndex=0` 이고 나머지는 `-1` 이다. Tab 으로 표에 들어오면 첫 칸
 * 으로 오고, 표 끝의 Tab 은 표 밖으로 나간다(`grid-nav.ts` 머리말). 포커스가 실제로
 * 칸에 있어야 키가 이 표의 처리기를 **반드시** 지난다 — `aria-activedescendant` 로
 * 표 컨테이너가 포커스를 쥐는 방식도 되지만, 편집칸이 열리면 포커스가 어차피 칸
 * 안으로 들어가므로 두 방식을 섞게 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 셀 쓰기는 낙관적이고, 늦게 온 응답은 버전으로 거른다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 칸을 먼저 칠하고 PATCH 한다. 같은 행의 두 칸을 빠르게 고치면 응답이 순서를 바꿔
 * 도착할 수 있고, 먼저 보낸 요청의 응답이 나중에 오면 **두 번째 변경이 빠진 행**으로
 * 덮어쓴다. 지금 들고 있는 행보다 `version`(X-6)이 낮은 응답은 버린다.
 *
 * 실패하면 **그 칸만** 되돌린다. 행 전체를 되돌리면 같은 행에서 성공한 다른 칸의
 * 변경까지 지운다.
 *
 * ⚠ 본문의 저장 큐(F-05-04 outbox)는 여기 없다. 끊긴 동안 고친 칸은 되돌아가고
 *   오류 문구가 뜬다 — 조용히 사라지지 않고 **저장되지 않았다고 말한다.**
 */

import { rowOpenHref } from '@/lib/database/open-pages'
import Link from '@/app/link'
import { RowLockMark, ROW_LOCKED_MESSAGE } from './row-lock-mark'
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'
import { OpenToolsContext, useScreenRouter as useRouter } from './screen-router'
import { expectColumn, requestFilter, takeArrival } from './column-signals'
import type { PropertyPlace } from '@/lib/database/view'

import type { DatabaseAccess } from '@/lib/database/database'
import { canLayoutOf, canSetDefaultOf, type ViewAccess } from '@/lib/database/linked-access'
import type { SortKey } from '@/lib/database/filter'
import { sortFirst } from '@/lib/database/sort-first'
import type { RowJson } from '@/lib/database/http'
import type { TreeMatch } from '@/lib/database/query'
import { PageIconView } from '../../page-icon-view'
import { filterColumnsOf, isCellColumn, isSortable, relationOf, rollupOf, type AutoMetaColumn, type CellColumn, type ViewColumn } from '@/lib/database/view-columns'
import { formatUniqueId, normalizeUniqueIdPrefix } from '@/lib/database/unique-id-format'
import { convertTargets, isConvertibleType } from '@/lib/database/type-conversion'
import type { Calculations } from '@/lib/database/calculate'
import type { CalculationCell } from './calculation-cell'
import { SearchEmpty } from './view-search'
import { MAX_QUERY_PAGINATION } from '@/lib/database/limits'
import {
  emptyValue,
  hasOptionRegistry,
  insertOption,
  isAutoMetaType,
  isDuplicableType,
  isEmptyValue,
  isMvpPropertyType,
  isOptionType,
  optionIdOf,
  optionValue,
  readRelationValue,
  type AutoMetaType,
  type CellValue,
  type FileRef,
  type MvpPropertyType,
  type OptionColor,
  type OptionType,
  type PlaceRef,
  type SelectOption,
  type StatusGroupKind,
} from '@/lib/database/property-types'
import { useFrozenOffsets } from './use-frozen-offsets'
import { useListBadgeFit } from './use-list-badge-fit'
import { cellText, defaultColumnWidth, draftOf, parseDraft, readCell, sameValue } from '@/lib/database/cell-format'
import { handleGridKey, type CellPos, type GridMode, type KeyResult } from '@/lib/database/grid-nav'
import { isCollapsed, isRelationCollapsed, isRollupCollapsed, listColumns, type TableVariant } from '@/lib/database/list-layout'
import { ROLLUP_FUNCTION_LABEL, rollupFunctionsFor, rollupIsEmpty, type RollupPage } from '@/lib/database/rollup-functions'
import { duplicatedRowNote, newRowLabel, templateRowNote, type DefaultTemplate } from '@/lib/database/new-row'
import { rowMenuItems } from '@/lib/database/row-menu'
import { RowMenuAtLazy, RowTrashedNotice } from './row-menu-button'
import { headerState, type BulkChange, type BulkPatch } from '@/lib/database/row-selection'
import { RowBulkHost, useRowSelection } from './row-selection-host'
import { RowCheck } from './row-check'
import { useRowParticipant, useSelectionStore } from './use-row-selection'
import { toVerificationCell, type VerificationCell } from '@/lib/database/verification-cell'
import * as api from './table-api'
import type { RowCell } from '@/lib/database/row'
import {
  AutoMetaDisplay,
  CellDisplay,
  FormulaDisplay,
  RelationChips,
  RollupDisplay,
  VerificationDisplay,
  TYPE_ICON,
  TYPE_LABEL,
  type PeopleNames,
  type RelationIcons,
  type RelationLabels,
} from './cell-view'
import { usePeopleNames } from './use-people-names'
import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import type { NewRowMenu } from './new-row-menu'
import type { CellRange, useCellRange } from './use-cell-range'
import type { RowColors } from '@/lib/database/row-color-rules'
import type { ServerRowColors, useRowColors } from './use-row-colors'
import { useRelationLabels } from './use-relation-labels'
import { useRollupValues } from './use-rollup-values'
import type { OptionEditActions } from './select-editor'
import {
  AutofillPanelLazy,
  ButtonEditFormLazy,
  FilesEditorLazy,
  FormulaEditFormLazy,
  PeopleEditorLazy as PeopleEditor,
  PlaceEditorLazy,
  PropertyDescriptionFormLazy,
  RelationEditorLazy,
  RollupSourceEditorLazy,
  SelectEditorLazy,
} from './editors-lazy'
import { PropertyInfo } from './property-info'
import { descriptionSignature, withServerDescriptions } from '@/lib/database/description'
import { AddColumn, ColumnMenu, InsertColumn } from './column-controls-lazy'
import { containsAcrossLayers } from '../../anchored-layer'
import { noteSync, syncStatsOf, useRenderedChangeCursor, useTableChanges } from './use-table-changes'
import { mergeReloaded } from '@/lib/database/live-rows'
import {
  afterDelta,
  afterFullRead,
  columnsVerdict,
  withServerOptions,
  createSyncLedger,
  crossedAbove,
  deltaFallback,
  fullReadCursor,
  heldPlaceIn,
  mergeDelta,
  noteSignal,
  pinHeld,
  releaseEntry,
  strongerSync,
  type DeltaRowJson,
  type SyncMode,
} from '@/lib/database/delta-merge'
import { ownWrites, remoteChanges, REMOTE_FLASH_MS } from '@/lib/database/remote-cells'
import { reducesMotion } from '@/lib/settings/device-preferences'
import {
  foreignDropBefore,
  foreignDropLineY,
  insertRow,
  reorderRows,
  rowDropBefore,
  rowDropLineY,
  stepTarget,
  type RowBox,
} from '@/lib/database/row-drag'
// 하위 항목 트리의 끌기 규칙(DT-1)은 트리를 고칠 수 있을 때만 받는다 — 처음 받는 JS 에 넣지 않는다(아래 `treeDrop`)
import type { SubItemDrop, TreeDropMark, TreeRowBox } from '@/lib/database/sub-item-drop'
import { onDragEscape } from './drag-escape'
import { GroupLanesContext, GroupSyncContext, type GroupLane } from './group-lanes'
import { TAB_DRAG_THRESHOLD } from '@/lib/database/tab-drag'
import { scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../../drag-autoscroll'
import type { ColumnResizeHandle } from './column-resize-handle'
import { columnDropAt, COLUMN_DRAG_THRESHOLD_PX, reorderIds, stepBeforeId, type ColumnDrop } from './column-drag'
import { ButtonCell } from './button-cell'
import { VerificationPickerLazy } from './verification-lazy'
import { ReminderBell } from './reminder-bell'
import { AutofillCell } from './autofill-cell'
import { autofillTitle, canAutofillType } from '@/lib/ai/autofill-config'
import { useRowReminders } from './use-row-reminders'
import { PercentHint, percentInputProps } from './percent-hint'
import { loadCellText, LoadedCellTextarea, LoadedDatePicker, type DatePickerHandle } from './cell-text-load'
import type { NumberFormat } from '@/lib/database/number-format'
import { dateLookSignature, withDateLooks, type DateLook } from '@/lib/database/date-look'
import { announceColumnWraps, onColumnWraps, withWraps, wrapsOf } from '@/lib/database/column-wraps'
import { gaugeChoice, numberFormatChoice, takesDateLook } from '@/lib/database/derived-format'
import type { ShowAs } from '@/lib/database/gauge'
import type { DateReminderJson } from '@/lib/database/reminder'

const keyOf = (at: CellPos): string => `${at.row}:${at.col}`
const samePos = (a: CellPos, b: CellPos): boolean => a.row === b.row && a.col === b.col
/**
 * 남이 바꾼 칸의 바탕(RT-4 · 정본 X-5 의 단계 ⑳) — `data-remote-changed` 가 있는 동안. 움직이면 효과가 이 색에서 투명으로 흐리고, 움직임
 * 줄이기면 이대로 2초 가만히 있다가 표시가 떨어진다. 전역 CSS 를 건드리지 않으려 애니메이션은 Web Animations 로 한다.
 */
const REMOTE_CELL = 'data-[remote-changed]:bg-amber-100 dark:data-[remote-changed]:bg-amber-400/20'

/**
 * 줄바꿈을 켠 컬럼의 칸(CW-1) — 칸 안의 `truncate` 글(글 · 제목 · 숫자 · URL · 이메일 · 전화 · 수식 · 칩의 이름)을 자르지 않고 접는다.
 * 칸마다 표시 컴포넌트에 `wrap` 을 흘리는 대신 칸이 자손의 자르기만 뒤집는다(고정 높이 칩 `h-5` 는 그대로 둔다). 칩 목록은 이미 flex-wrap 이다
 * — 끈 컬럼은 `CLIP_CELL` 이 한 줄로 되돌린다.
 */
const WRAP_CELL =
  '[&_.truncate:not(.h-5)]:overflow-visible [&_.truncate:not(.h-5)]:text-clip [&_.truncate:not(.h-5)]:whitespace-pre-wrap [&_.truncate:not(.h-5)]:break-words'

/**
 * 줄바꿈을 끈 컬럼의 칸(CW-2) — 칩 목록(다중 선택 · 파일 · 사람)도 한 줄이다. 칩은 줄이지 않고 칸 끝에서 자른다. 전에는 줄바꿈과 상관없이 감겨 파일
 * 여섯 개인 행이 300px 로 부풀었다.
 */
const CLIP_CELL = '[&_.flex-wrap]:flex-nowrap [&_.flex-wrap]:overflow-hidden [&_.flex-wrap>*]:flex-none'

/**
 * `record` 에서 **값이 놓이는 자리**. 켜지면 값만 감싸고, 꺼지면 아무것도 감싸지 않는다.
 *
 * 편집칸은 `absolute inset-0` 이라 가장 가까운 `relative` 조상을 채운다. 표 · List 에서는 칸(`td`)이 그것이고,
 * `record` 에서는 칸이 [속성 이름 | 값] 둘로 나뉘므로 **값 쪽**이 그것이어야 한다 — 칸을 덮으면 이름이 가려진다.
 *
 * 높이는 **값만큼** 는다(PH-1 · 정본 §3.4 [보강 PH-1]) — 한 줄이면 36px 그대로, 파일 · 옵션 · 사람이 여러 줄로 감기거나 글이 길면 펼친다. 높이가
 * 고정이던 때는 감긴 줄이 위아래로 넘쳐 옆 속성에 겹쳤다(첫 파일을 누를 수 없었다).
 */
/** 설명(DD-1)이 있는 열만 이름을 따로 감싸 자른다 — 없으면 이름 칸의 모양 그대로(글이 칸 바로 밑에 선다). */
function ClippedName({ clipped, children }: { clipped: boolean; children: ReactNode }) {
  return clipped ? <span className="min-w-0 truncate">{children}</span> : children
}

function CellSlot({ active, children }: { active: boolean; children: ReactNode }) {
  if (!active) return <>{children}</>
  return <span className={`relative flex min-h-9 min-w-0 flex-1 items-center py-1 ${WRAP_CELL}`}>{children}</span>
}

/** 표시 순서가 뒤에 오는 응답인가. 버전은 bigint 문자열이다. */
const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

/** 읽기가 준 행들의 트리 맞춤 표시(H-1 · P-1) — 표시가 없는 행은 싣지 않는다. */
const hitsOf = (list: readonly RowJson[]): Map<string, TreeMatch> =>
  new Map(list.flatMap((r) => (r.treeMatch === undefined ? [] : [[r.id, r.treeMatch] as const])))

/** 틀린 접두사의 이유 — 저장 CHECK(0050)과 같은 규칙을 사람 말로. */
const PREFIX_RULE = '접두사는 영숫자 2~7자입니다(비우면 번호만 보입니다).'

/** 행 모양(`record`)이 그리지 않는 조각 — 값으로 import 하면 그 화면의 처음 받는 JS 에 실린다(머리말은 `database-table-full.tsx`). */
export type TableChrome = {
  readonly NewRowMenu: typeof NewRowMenu
  readonly CalculationCell: typeof CalculationCell
  readonly ColumnResizeHandle: typeof ColumnResizeHandle
  /** 칸 범위 고르기 · 복사 · 붙여넣기(CB-1 · `use-cell-range.tsx`) */
  readonly useCellRange: typeof useCellRange
  /** 조건부 색(RC-1). */
  readonly useRowColors: typeof useRowColors
}

/** 행 모양(`chrome` 이 없다)의 칸 범위 — 없다. */
const useNoRange = (): CellRange | null => null
/** 행 모양의 조건부 색 — 없다. */
const useNoColors = (): RowColors => NO_COLORS
const NO_COLORS: RowColors = {}

export function DatabaseTable(props: {
  workspaceId: string
  viewId: string
  dataSourceId: string
  tableName: string
  /** 보이는 컬럼만, 뷰 순서로. */
  columns: ViewColumn[]
  rows: RowJson[]
  hasMore: boolean
  nextCursor: string | null
  access: DatabaseAccess
  /** 뷰 안의 일(차례 · 열 집계 · 기본 템플릿)에 쓰는 그릇의 권한(N-2 · `linked-access.ts`) — 없으면 `access` 와 같다(소유한 소스의 뷰). */
  viewAccess?: ViewAccess
  /** 지금 뷰의 정렬(지워진 속성의 키를 뺀 것). 머리 메뉴의 정렬이 이것을 고친다. */
  sorts: readonly SortKey[]
  /** `list` 면 같은 격자를 목록 모양으로 그린다(머리말). 기본은 `table`. */
  variant?: TableVariant
  /** 첫 화면의 relation 제목(서버 렌더가 준다). 그 뒤에 온 행의 것은 `useRelationLabels` 가 받는다. */
  relationLabels: RelationLabels
  /** 사람 칸의 이름(6g-2) — 첫 화면의 것은 서버가 준다. 없으면 빈 지도(그 뒤에 온 행의 것은 이 표가 받는다). */
  peopleNames?: PeopleNames
  /** 그 행들의 아이콘(8c-3a) — 제목 맵과 같은 답에서 왔다. */
  relationIcons: RelationIcons
  /** 첫 화면의 rollup 값(서버 렌더가 계산해 준다). 그 뒤에 온 행의 것은 `useRollupValues` 가 받는다. */
  rollupValues: RollupPage
  /** 조건부 색(RC-1) — 첫 화면의 색과 규칙의 열쇠. 표 · 목록만(없으면 칠하지 않는다). */
  rowColors?: ServerRowColors
  /**
   * 수식을 계산할 계획(2i-3a · `formula-plan.ts`) — 서버 렌더가 표의 속성 **전부**로 만든다(숨긴 속성도 수식은 읽는다 — 이 표는 보이는
   * 컬럼만 받는다). 값은 화면이 그 행의 칸으로 계산한다. 없으면 수식 칸은 빈 칸이다.
   */
  formulaPlan?: FormulaPlan | null
  /** 이 뷰의 기본 템플릿(F-08-03). `New` 를 그냥 누르면 이것으로 만든다. 없으면 빈 항목이다. */
  defaultTemplate?: DefaultTemplate | null
  /**
   * 하위 항목 짝(2b-2) — 있으면 트리로 그린다. `rows` 는 **최상위 행**이고(서버가 거른다), 토글을 펴면 그 행의 자식을 읽어 바로
   * 아래에 들여 끼운다. 표의 칸 이동 · 편집은 화면에 보이는 평평한 목록 위에서 그대로 돈다.
   */
  subItems?: { readonly parentPropertyId: string; readonly childrenPropertyId: string } | null
  /**
   * 열 집계의 값(2d-2 · 서버 렌더가 필터를 지난 행 전부로 계산했다 · `calculate.ts`). 표 모양(`table`)에서만 아래 줄에 그린다. 셀을 고쳐도
   * 다시 계산하지 않는다 — 표를 다시 열면 맞는다(§7).
   */
  calculations?: Calculations
  /**
   * 뷰 검색어(2e-2 · F-04-27) — 서버 렌더가 이것으로 첫 페이지를 읽었다. "더 보기" · 자식 읽기도 같은 검색어를 싣는다. 하위 항목 트리와
   * 함께면(H-1) 맞지 않는 조상(맥락 행)을 회색으로 그리고, 아래에 맞은 행이 있는 행을 처음 한 번 저절로 편다.
   */
  search?: string | null
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250 · `use-table-changes.ts`). */
  /** 행을 여는 주소의 바탕(8n-1 · F-02-20) — 지금 데이터베이스 화면의 주소면 피크로, null 이면 행 화면으로(전체 페이지). */
  peekBase?: string | null
  /** 표 모양의 고정 경계(FZ-1) — 마지막으로 고정되는 보이는 컬럼의 속성 id(`frozenEdge`). 없으면 고정 없음. 표 모양(`table`)만 읽는다. */
  frozenEdge?: string | null
  renderedAt?: number
  /**
   * 레코드 모양의 방향(3a-2) — `column`(기본)은 속성을 세로로 쌓고 이름이 왼쪽에 선다(속성 묶음 · 템플릿 화면). `row` 는 가로로
   * 늘어놓고 이름이 값 위에 선다 — 행 페이지의 제목 아래 고정 줄(F-16-02). 넘치면 **줄을 바꾼다** — 가로 스크롤 상자는 칸 안의
   * 팝오버를 자른다(아래 "표를 가로 스크롤 상자로 감싸지 않는다"). `module` 은 `row` 와 같되 칸이 줄을 다 쓴다 — 행 페이지의 본문
   * 모듈(3c-2 · F-16-04 *"더 큰 표시 영역"*).
   */
  recordAxis?: 'column' | 'row' | 'module'
  /** 레코드 모양에서 속성 이름 앞의 유형 아이콘을 보인다(3b-2 · F-16-10 · 기본 참). 행 페이지의 레이아웃이 끈다. */
  showPropertyIcons?: boolean
  /**
   * 그룹 덩이(G-1 · 정본 [보강 G-1]) — 있으면 이 표는 **그 그룹의 행만** 읽고(그룹 행 라우트 · 그룹별 커서 F-04-15), "새로 만들기"는 그
   * 그룹의 값을 채운다(`cells` — 보드 열의 `+` 와 같은 값). 행 끌기는 덩이 안의 차례(G-2b ⑦ — 보드 열의 자리 · `moveRowTo`)이고, 다른
   * 덩이에 놓으면 그 그룹의 값이 된다(G-2c ⑧ — `moveRowToLane` · `group-lanes.ts`). `accepts` 가 거짓이면(채울 값이 없는 범주) 이 덩이에
   * 놓지 못한다. 열 집계 줄은 그 그룹의 행 전부의 값이다(G-2d ⑨ — 첫 화면은 서버 렌더 · 다시 읽기는 그룹 행 라우트의 첫 페이지가 싣는다).
   */
  group?: { readonly key: string; readonly cells: readonly RowCell[]; readonly accepts?: boolean; readonly multi?: boolean } | null
  /**
   * 바깥이 표 변경 신호를 나눠 줄 때(G-1 ④) — 있으면 이 표는 스스로 구독하지 않고 이 값이 바뀔 때마다 다시 읽는다. 덩이마다 구독하면
   * 그룹 수만큼 연결이 열려 브라우저의 서버당 동시 연결 상한에 다른 요청이 막힌다. 본문 안의 표는 켜지면 없고 꺼지면 있다(IB-1c) — 오가도
   * 표는 새로 서지 않는다.
   */
  liveTick?: number
  /**
   * 레코드 모양에서 이 행이 바뀔 때마다(EC-1) — 낙관적으로 칠한 값 · 서버가 돌려준 행 · 되돌림 모두. 보드 · 갤러리의 카드 팝오버가 카드의 배지를
   * 바로 맞추는 길이다. 레코드 모양만 읽는다.
   */
  onRowChange?: (row: RowJson) => void
  /** 레코드 모양에서 칸 하나를 보내기 시작했다(+1) · 답을 받았다(−1) — 카드 쪽이 그동안 온 옛 화면을 받아들이지 않는다(FX-22). 레코드 모양만 읽는다. */
  onSaving?: (delta: 1 | -1, rowId: string) => void
  /** 레코드 모양에서 칸 하나를 고친 행이 뷰의 조건 밖으로 나갔다고 서버가 말했다(EC-1 · 10n-16). 있으면 칸 쓰기가 뷰를 실어 보낸다. 레코드 모양만 읽는다. */
  onOutOfView?: () => void
  /**
   * 레코드를 **이미 닫은 뒤에** 칸 저장이 실패했다(EC-1) — 닫힌 레코드에는 되돌릴 칸도 까닭을 말할 곳도 없다. 그 칸만 되돌리는 함수와 까닭을 바깥에
   * 넘긴다(없으면 카드에 저장되지 않은 값이 말없이 남는다). 레코드 모양만 읽는다.
   */
  onLateFailure?: (rowId: string, revert: (row: RowJson) => RowJson, message: string) => void
  /** 그룹 덩이의 여러 행 고르기(MR-1) — 덩이의 자리(사이 고르기의 순서) · 접힌 덩이(그 행은 고르지 않는다). */
  selectionRank?: number
  selectionHidden?: boolean
  /** 표 · 목록 모양에만 있는 조각(`database-table-full.tsx` 가 넣는다) — 행 모양(`record`)만 그리는 곳은 `null`. */
  chrome: TableChrome | null
  /** 열 머리의 "이 속성으로 필터"를 내지 않는다(HM-1 — 본문의 제안 모드: 필터를 저장할 수 없다). */
  noQuickFilter?: boolean
}) {
  const { workspaceId, viewId, dataSourceId, tableName, access, chrome } = props
  // 뷰 안의 일(차례 · 열 집계 · 기본 템플릿)은 그릇의 권한이다(N-2) — 소유한 소스의 뷰는 `access` 와 같다.
  const viewAccess: ViewAccess = props.viewAccess ?? access
  const variant: TableVariant = props.variant ?? 'table'
  const isList = variant === 'list'
  /** 한 행을 세로로 펼친 모양 — 템플릿 편집 화면(6c-3 · F-08-02). 칸마다 속성 이름이 왼쪽에 선다. */
  const isRecord = variant === 'record'
  /** 레코드를 가로로 — 제목 아래 고정 줄(3a-2) · 본문 모듈(3c-2 — 칸이 줄을 다 쓴다). 둘 다 이름이 값 위에 선다. */
  const isRecordModule = isRecord && props.recordAxis === 'module'
  const isRecordRow = isRecord && (props.recordAxis === 'row' || isRecordModule)
  /** 머리 행 · 머리 메뉴 · 속성 추가 · 꼬리 칸이 있는 모양은 표 하나뿐이다. */
  const isGrid = variant === 'table'
  const router = useRouter()

  const [columns, setColumns] = useState<ViewColumn[]>(props.columns)
  // 날짜 표시 형식(DF-1)은 다시 마운트 기준에 없다(고르는 메뉴가 열린 채여야 한다) — 서버가 새로 준 값만 열 상태에 옮긴다
  const lookSignature = dateLookSignature(props.columns)
  const [seenLooks, setSeenLooks] = useState(lookSignature)
  if (seenLooks !== lookSignature) {
    setSeenLooks(lookSignature)
    setColumns((current) => withDateLooks(current, props.columns))
  }
  // 줄바꿈(WR-1)도 같다 — 도구줄의 "모든 열 줄바꿈" 뒤의 서버 화면이 새 값을 준다
  const wraps = JSON.stringify(wrapsOf(props.columns))
  const [seenWraps, setSeenWraps] = useState(wraps)
  if (seenWraps !== wraps) {
    setSeenWraps(wraps)
    setColumns((current) => withWraps(current, wrapsOf(props.columns)))
  }
  // 속성 설명(DD-1)도 같다 — 다시 마운트 기준에 없다
  const described = descriptionSignature(props.columns)
  const [seenDescriptions, setSeenDescriptions] = useState(described)
  if (seenDescriptions !== described) {
    setSeenDescriptions(described)
    setColumns((current) => withServerDescriptions(current, props.columns))
  }
  const descriptionId = useId()
  /** 설명이 있는 열의 숨은 글(`PropertyInfo`)의 id — 이름 · 칸의 `aria-describedby`. */
  const describedBy = (column: ViewColumn) => (column.description === undefined ? undefined : `${descriptionId}${column.propertyId}`)
  const [rows, setRows] = useState<RowJson[]>(props.rows)
  // 레코드의 행이 바뀌면 바깥에 알린다(EC-1) — 첫 행은 바깥이 준 것이라 알리지 않는다
  const reportedRow = useRef<RowJson | undefined>(props.rows[0])
  useEffect(() => {
    const row = rows[0]
    if (!isRecord || props.onRowChange === undefined || row === undefined || row === reportedRow.current) return
    reportedRow.current = row
    props.onRowChange(row)
  })
  /** 이 표가 아직 서 있는가 — 저장이 가는 중에 레코드를 닫으면 그 답은 바깥(카드)이 받는다(`saveCell`). */
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [cursor, setCursor] = useState<string | null>(props.nextCursor)
  const [hasMore, setHasMore] = useState(props.hasMore)
  const [mode, setModeState] = useState<GridMode>({ kind: 'idle' })
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [addingRow, setAddingRow] = useState(false)
  /** 알릴 것 — 템플릿으로 만들었는데 빠진 것이 있을 때(`templateRowNote`). 오류가 아니므로 `error` 와 따로 둔다. */
  const [notice, setNotice] = useState<string | null>(null)
  /** 기본 템플릿은 `New ▾` 에서 바뀐다 — 서버 렌더를 다시 부르지 않고 이 화면이 들고 있는다. */
  const [defaultTemplate, setDefaultTemplate] = useState<DefaultTemplate | null>(props.defaultTemplate ?? null)
  /** 열 집계 — 첫 화면은 서버 렌더의 것, 표가 바뀌었다는 알림(2k-2)에 다시 읽으면 그것으로. */
  const [calculations, setCalculations] = useState<Calculations | undefined>(props.calculations)
  /**
   * 이 화면에서 고친 행(2k-2) — 다시 읽었더니 이 뷰의 조건 밖이면 바로 지우지 않고 남긴다(04 F-04-24 엣지 케이스 · `live-rows.ts`).
   * 고칠 때마다 `localWrites` 도 올린다 — 다시 읽는 사이에 고쳤으면 그 결과(고치기 전의 서버 것)를 버린다.
   */
  const touched = useRef(new Set<string>())
  const localWrites = useRef(0)
  /**
   * 이 화면이 컬럼 · 옵션을 바꾸는 일 — 가는 중인 수와 끝난 횟수. 다시 읽기가 그것을 남의 변경으로 보지 않게 한다(`columnsVerdict` 의 `mine`):
   * 가는 중이면 맞추기를 미루고(`blocked`), 읽는 사이 끝났으면 버리고 다시 읽는다. 끝나면 미뤄 둔 맞추기를 깨운다.
   */
  const schemaWrites = useRef({ flying: 0, done: 0 })
  // 맞추기 · 컬럼 바꾸기가 끝났는데 그사이 또 청했다 — 한 번 다시 그려 미뤄 둔 맞추기(아래 효과)가 새 상태로 돌게 한다
  const [, setSyncKick] = useState(0)
  const writeSchema = async <T,>(request: () => Promise<T>): Promise<T> => {
    schemaWrites.current.flying += 1
    try {
      return await request()
    } finally {
      schemaWrites.current.flying -= 1
      schemaWrites.current.done += 1
      setSyncKick((n) => n + 1)
    }
  }
  // 열의 줄바꿈(WR-1) — 도구줄 · 열 메뉴 · 그룹의 다른 덩이가 알린 값을 옮긴다. 적는 중이면 이 화면의 쓰기로 세어 옛 값을 다시 읽어 덮지 않는다
  useEffect(() => {
    if (!isGrid) return
    return onColumnWraps(viewId, (next, saving) => {
      setColumns((current) => withWraps(current, next))
      if (saving !== undefined) void writeSchema(() => saving)
    })
  }, [viewId, isGrid])
  /** 고친다 — 칸이면 그 칸, 없으면 행 전체를 이 탭의 쓰기로 적는다(RT-4 — 돌아온 델타에서 내 칸을 칠하지 않는다 · `remote-cells.ts`). */
  const markTouched = (rowId: string, propertyId?: string) => {
    touched.current.add(rowId)
    localWrites.current += 1
    ownWrites.note(rowId, propertyId)
  }
  /** 다시 읽은 결과에는 없지만 내가 고쳐서 남긴 행 — 제목 옆에 "조건 밖"을 단다. */
  const [outside, setOutside] = useState<ReadonlySet<string>>(new Set())

  /** 붙여넣기(CB-1)가 만든 옵션을 넣는다 — 보내는 동안은 바쁨이 막고, 답이 온 순간부터는 이 수가 가린다. */
  const putColumns: typeof setColumns = (next) => {
    schemaWrites.current.done += 1
    setColumns(next)
  }

  // ── 행 메뉴(RW-1 · 정본 [보강 RW-1]) ──
  /**
   * 열린 행 메뉴 — 행 · 화면 좌표(단추 · 칸의 왼쪽 아래 · 오른쪽 클릭의 자리) · 열렸을 때 그 행의 번호(자리가 바뀌면 닫힌다 · 아래) · 닫을 때 포커스를 돌려줄 곳.
   * 지연 로드한 몸(`RowMenuAtLazy`)이 그린다.
   */
  const [rowMenu, setRowMenu] = useState<{ readonly rowId: string; readonly x: number; readonly y: number; readonly index: number; readonly back: HTMLElement | null } | null>(null)
  /** 방금 휴지통으로 보낸 행 — "되돌리기" 의 대상(RW-1). 다음 복제 · 휴지통 · 되돌림이 이 안내를 갈아 끼운다. */
  const [trashed, setTrashed] = useState<{ readonly rowId: string; readonly title: string } | null>(null)
  const [undoing, setUndoing] = useState(false)
  /** 키보드(Shift+F10 · 메뉴 키)로 연 때 — 브라우저가 뒤이어 쏘는 `contextmenu` 사건이 같은 메뉴를 다시 열지 않게(아래 `onRowContextMenu`). */
  // 0 이면 문서를 연 지 800ms 안의 오른쪽 클릭까지 삼킨다(사건의 시각은 문서를 연 때부터 센다)
  const menuKeyedAt = useRef(-Infinity)
  /** 끌기였던 손잡이 누르기 — 끝에 오는 `click` 이 메뉴를 열지 않게. 다음 누르기에서 지운다. */
  const gripDragged = useRef(false)

  // ── 여러 행 고르기(MR-1 · 정본 [보강 MR-1]) — 표 · 목록(MR-2)에서 할 수 있는 일(복제 · 휴지통 · 값)이 하나라도 있을 때만 ──
  const { store: selectionStore, shared: sharedBar } = useSelectionStore()
  const selection = useRowSelection(selectionStore)
  const selectable = (isGrid || isList) && (access.canCreateRows || access.canEditContent)
  const headerPick = headerState(selection, rows.map((r) => r.id))

  // AI 자동 채우기가 쓴 행(AF-1) — 서버가 준 행으로 갈아 끼운다(셀 쓰기 응답과 같은 버전 거르기 · 이 탭의 쓰기로 적는다 — 돌아온 델타가 칠하지
  // 않는다). 보이지 않는 행(모든 행 채우기)은 그대로 지나간다
  const putServerRow = (row: RowJson, propertyId: string) => {
    markTouched(row.id, propertyId)
    setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
  }

  // 검증 칸이 바뀌었다(VF-2) — 고르개가 서버의 답을 준다(풀었으면 null). 칸만 갈아 끼운다 — 검증은 행의 마지막 편집을 올리지 않는다
  const putVerification = (rowId: string, propertyId: string, next: VerificationCell | null, known: PeopleNames) => {
    markTouched(rowId, propertyId)
    addPeopleNames(known)
    setRows((current) =>
      current.map((row) => {
        if (row.id !== rowId) return row
        const properties = { ...row.properties }
        if (next === null) delete properties[propertyId]
        else properties[propertyId] = next
        return { ...row, properties }
      }),
    )
  }

  // ── 날짜 칸의 리마인더(4c-3 · F-11-10) ──
  // 보이는 행들의 리마인더 — 행의 읽기에 싣지 않고 따로 읽는다(정본 §3.8 [보강] 리마인더 ⑨ ⓑ · `use-row-reminders.ts` — 보드 · 갤러리와 같은 훅).
  // 다시 읽기(표 변경 알림)마다 올린다 — 남이 걸고 푼 리마인더 · 울림은 행의 판을 바꾸지 않는다(정본 §3.8 [보강] 리마인더 ⑩ · 10n-17)
  const [reminderTick, setReminderTick] = useState(0)
  const [reminders, setReminders] = useRowReminders(workspaceId, dataSourceId, rows, columns.some((c) => c.type === 'date'), reminderTick)
  const putReminder = (rowId: string, propertyId: string, next: DateReminderJson | null) =>
    setReminders((current) => {
      const byProperty = { ...(current[rowId] ?? {}) }
      if (next === null) delete byProperty[propertyId]
      else byProperty[propertyId] = next
      return { ...current, [rowId]: byProperty }
    })

  // ── 하위 항목의 트리(2b-2) ──
  const subItems = props.subItems ?? null
  /** 펼친 행의 자식이 화면에 들어온 깊이. 최상위 행은 없다(0). */
  const [depthOf, setDepthOf] = useState<ReadonlyMap<string, number>>(new Map())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [loadingChildren, setLoadingChildren] = useState<string | null>(null)
  /**
   * 하위 항목 트리의 맞춤(H-1 검색 · P-1 표시 범위의 필터 — 정본 §3.6 [보강] 뷰 검색 ⑧ · §3.5 [보강 P-1]) — 읽기가 준 행마다의
   * `treeMatch`(맥락 행인가 · 아래에 맞은 행이 있는가). 서버는 맞춤이 걸린 질의에만 싣는다(검색어 · 범위의 층에 걸린 필터).
   * 행 안에 두지 않는다 — 쓰기 응답이 행을 갈아 끼우면(표시가 없다) 회색 · 토글이 사라진다. 읽기 길만 이 지도를 고친다.
   */
  const searchTree = subItems !== null && Boolean(props.search)
  const [treeHits, setTreeHits] = useState<ReadonlyMap<string, TreeMatch>>(() => hitsOf(props.rows))
  const noteHits = (list: readonly RowJson[]) => {
    const found = hitsOf(list)
    if (found.size > 0) setTreeHits((current) => new Map([...current, ...found]))
  }
  /** 맥락 행인가 — 맞지 않는데 아래에 맞은 행이 있어 선 조상(회색). */
  const isContextRow = (rowId: string): boolean => treeHits.get(rowId)?.matched === false
  /** 저절로 편 행 — 한 번만 편다(사람이 접으면 그대로 둔다). */
  const autoOpened = useRef<Set<string>>(new Set())

  /**
   * 지금 상태를 **동기적으로** 들고 있는 사본.
   *
   * 한 사용자 동작이 이벤트 여러 개로 온다 — 다른 칸을 누르면 그 칸의 `mousedown` 이
   * 먼저, 편집칸의 `blur` 가 그 뒤다. `mousedown` 이 이미 저장하고 선택을 옮겼는데
   * `blur` 가 옛 상태(렌더 전의 `mode`)를 보면 **같은 칸을 두 번 저장한다.**
   */
  const modeRef = useRef<GridMode>(mode)
  /** 맞추기가 고른 칸의 자리를 다시 적었는데 포커스는 다른 곳에 있었다(본문의 글 · 열 이름 칸) — 가져오지 않는다(IB-1c). */
  const focusAway = useRef(false)
  /** 포커스까지 옮긴 마지막 상태(아래의 효과) — `modeRef` 와 다르면 고른 칸으로 가는 포커스가 아직 남아 있다(FX-27). */
  const settledMode = useRef<GridMode | null>(null)
  const setMode = (next: GridMode) => {
    modeRef.current = next
    focusAway.current = false
    setModeState(next)
  }

  const cellRefs = useRef(new Map<string, HTMLTableCellElement>())
  const editorRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  /** 날짜 칸의 초안은 고르개가 든다(DE-1) — 편집을 닫을 때 여기서 읽는다. */
  const dateEditor = useRef<DatePickerHandle>(null)

  const size = { rows: rows.length, cols: columns.length }

  /** 합치기가 편집 칸의 행 번호만 옮겼다(RT-4 · 정본 ⑲) — 같은 칸이니 캐럿을 끝으로 보내지 않는다. */
  const editRenumbered = useRef(false)
  // 선택이 옮겨지면 그 칸으로 포커스를 옮긴다(roving tabindex).
  useEffect(() => {
    settledMode.current = mode
    if (mode.kind === 'selected' && !focusAway.current) cellRefs.current.get(keyOf(mode.at))?.focus()
    focusAway.current = false
    if (mode.kind === 'editing') {
      const input = editorRef.current
      // 남의 변경으로 행 번호만 바뀌었다 — 치던 자리를 그대로 둔다(포커스가 빠졌으면 돌려만 놓는다)
      if (editRenumbered.current) {
        editRenumbered.current = false
        // 날짜 고르개의 달력 · 스위치에 가 있는 포커스도 편집 안이다(DE-1)
        if (input && document.activeElement !== input && !input.closest('[data-anchored-layer]')?.contains(document.activeElement)) input.focus()
        return
      }
      if (input) {
        input.focus()
        // 캐럿을 끝에. 날짜의 글은 모두 골라 둔다(DE-1 — 바로 치면 갈아 끼운다)
        const end = input.value.length
        input.setSelectionRange(input.dataset.selectAll === '' ? 0 : end, end)
        input.scrollTop = input.scrollHeight
      }
    }
  }, [mode])

  // ★ 셀 값은 **셀 컬럼**에만 있다. relation 컬럼의 값은 셀이 아니라 캐시의 `RelationValue` 다(불변식 C2) — 셀의 규칙
  //   (`readCell` · `parseDraft` · `emptyValue`)에 넘기면 조용히 틀린 값이 된다. 타입이 그것을 막는다(`isCellColumn`).
  const valueAt = (row: RowJson, column: CellColumn): CellValue =>
    readCell(column.type, row.properties[column.propertyId])

  // relation 칸의 제목 — 첫 화면은 서버가 줬고, "더 보기" · 새 행의 것은 여기서 받는다.
  const { labels, icons: relationIcons, addLabels } = useRelationLabels(workspaceId, props.relationLabels, props.relationIcons, rows, columns)
  // 사람 칸의 이름(6g-2) — 관계형 제목과 같은 모양
  const { names: peopleNames, metaLabels, addNames: addPeopleNames } = usePeopleNames(workspaceId, props.peopleNames ?? {}, rows, columns)

  // rollup 칸의 값 — 행에 없다. 읽을 때 계산하고, 첫 화면의 것은 서버가 함께 준다(`use-rollup-values.ts`).
  const { page: rollups, refresh: refreshRollups } = useRollupValues(
    workspaceId,
    dataSourceId,
    props.rollupValues,
    rows,
    columns,
  )

  // 수식 칸의 값 — 행에 없다. **그 행의 칸으로 여기서 계산한다**(`formula-plan.ts` 머리말 — 1단계의 수식은 같은 행만 읽는다). 칸을
  // 고치면(낙관적으로 칠한 값 그대로) 수식이 따라 바뀐다. 계획 뒤에 이 화면에서 만든 옵션은 지금 컬럼에서 이름을 찾는다.
  const formulas = useMemo(() => (props.formulaPlan ? formulaEvaluator(props.formulaPlan) : null), [props.formulaPlan])
  const formulaValues = useMemo(() => formulaValuesByRow(formulas, rows, columns), [formulas, rows, columns])

  // ── 칸 범위(CB-1 · 정본 [보강 CB-1]) — 표 모양만. `chrome` 은 표가 서 있는 동안 바뀌지 않는다 ──
  const tableRef = useRef<HTMLTableElement>(null)
  const useRange = chrome?.useCellRange ?? useNoRange
  const cells = useRange({
    enabled: isGrid,
    workspaceId,
    dataSourceId,
    viewId,
    rows,
    columns,
    mode,
    hasMore,
    access,
    group: props.group,
    names: peopleNames,
    labels,
    raised: selection.ids.size > 0,
  })

  // 조건부 색(RC-1) — 첫 색은 서버가 · 그 뒤는 바뀐 행만 묻는다(`use-row-colors.ts`). `chrome` 은 표가 서 있는 동안 바뀌지 않는다
  const useColors = chrome?.useRowColors ?? useNoColors
  const rowColors = useColors(workspaceId, viewId, props.rowColors, rows)

  // ── 저장 ───────────────────────────────────────────────────────────

  /** `send` — 서버에 보내는 길. 없으면 통째 값이다. 사람 칸은 더하기 · 빼기를 준다(`setPeople`). */
  const saveCell = async (
    rowId: string,
    column: CellColumn,
    next: CellValue,
    previous: CellValue,
    send: () => Promise<api.ApiResult<RowJson>> = async () => {
      // 카드에서 고치는 레코드(EC-1)는 뷰를 실어 보낸다 — 고친 카드가 조건 밖으로 나가면 그 까닭을 카드 쪽이 말한다(10n-16)
      if (isRecord && props.onOutOfView !== undefined) {
        const result = await api.updateCellInView(workspaceId, rowId, column.propertyId, next, { id: viewId, search: props.search ?? null })
        if (!result.ok) return result
        if (result.value.inView === false) props.onOutOfView()
        return { ok: true, value: result.value.row }
      }
      return api.updateCell(workspaceId, rowId, column.propertyId, next)
    },
  ) => {
    // 같은 값이면 보내지 않는다 — 셀 쓰기마다 block.version 이 오른다(X-6).
    if (sameValue(previous, next)) return

    const withValue = (row: RowJson, value: CellValue): RowJson => ({
      ...row,
      properties: { ...row.properties, [column.propertyId]: value },
      ...(column.type === 'title' ? { title: cellText(value) } : {}),
    })

    setError(null)
    markTouched(rowId, column.propertyId)
    setRows((current) => current.map((row) => (row.id === rowId ? withValue(row, next) : row)))

    if (isRecord) props.onSaving?.(1, rowId)
    const result = await send()
    // 아래의 행 바꾸기와 한 번에 그려진다 — 카드 쪽은 새 행의 버전을 적은 뒤에 서버 화면을 본다
    if (isRecord) props.onSaving?.(-1, rowId)
    // 느린 요청이어도 돌아온 델타가 내 칸을 칠하지 않게 — 답을 받은 때부터 다시 센다
    ownWrites.note(rowId, column.propertyId)
    // 답이 오기 전에 닫힌 레코드(EC-1) — 여기의 행은 이제 아무도 보지 않는다. 카드가 받는다
    const closed = isRecord && !mounted.current
    if (!result.ok) {
      // 그 칸만 되돌린다. 그사이 같은 칸을 또 고쳤다면(값이 `next` 가 아니면) 두지 않는다.
      const revert = (row: RowJson): RowJson => (sameValue(valueAt(row, column), next) ? withValue(row, previous) : row)
      if (closed) {
        props.onLateFailure?.(rowId, revert, result.message)
        return
      }
      setRows((current) => current.map((row) => (row.id === rowId ? revert(row) : row)))
      setError(result.message)
      return
    }
    if (closed) {
      props.onRowChange?.(result.value)
      return
    }
    // 늦게 온 응답은 버린다(머리말).
    setRows((current) =>
      current.map((row) => (row.id === rowId && notOlder(result.value.version, row.version) ? result.value : row)),
    )
  }

  // ── 편집 ───────────────────────────────────────────────────────────

  const startEdit = (at: CellPos) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined) return

    // F-03-16 엣지 케이스: *"읽기 전용 프로퍼티 편집 시도 → 편집 모드 진입 차단."*
    if (!access.canEditContent) {
      setMode({ kind: 'selected', at })
      return
    }

    // rollup 칸은 **읽기 전용이다** — 값이 행에 없고 읽을 때 계산된다(정본 [보강] rollup v1). 고칠 것은 설정뿐이고
    // 그것은 속성의 일이다(칸의 일이 아니다). 선택만 한다.
    // 고유 ID 칸도 읽기 전용이다 — 번호는 시스템이 매긴다(정본 [보강] 고유 ID ⑥ · 2a-1). 수식 칸도(2i-2) — 고칠 것은 식이다.
    // 만든 · 고친 시각과 사람도 읽기 전용이다 — 행 페이지 블록의 값이다(PT-3)
    if (column.type === 'rollup' || column.type === 'unique_id' || column.type === 'formula' || isAutoMetaType(column.type)) {
      setMode({ kind: 'selected', at })
      return
    }
    // 잠긴 행(LO-1) — 편집기를 열지 않고 미리 알린다. 서버의 `locked` 거부가 진실이고 이것은 기다리지 않게 하는 것이다
    if (row.locked === true) {
      setMode({ kind: 'selected', at })
      setError(null)
      setNotice(ROW_LOCKED_MESSAGE)
      return
    }
    // relation 칸의 편집기는 초안이 없다 — 고르는 순간마다 저장된다(`relation-editor.tsx`). 여는 것이 전부다.
    if (!isCellColumn(column)) {
      setMode({ kind: 'editing', at })
      return
    }

    // 사람 칸(6g-2)은 초안이 없다 — 고르는 순간마다 저장된다(`people-editor.tsx`). 여는 것이 전부다. 다중 선택(PT-1)도 같다.
    // 파일 칸(PT-4)도 같다 — 올리기 · 빼기마다 저장된다(`files-editor.tsx`)
    // 장소 칸(MP-1)도 같다 — 고르는 순간 저장된다(`place-editor.tsx`)
    if (column.type === 'people' || column.type === 'multi_select' || column.type === 'files' || column.type === 'place') {
      setMode({ kind: 'editing', at })
      return
    }
    const value = valueAt(row, column)
    if (column.type === 'checkbox') {
      // 체크박스에는 편집칸이 없다. "편집 시작"이 곧 토글이다.
      setMode({ kind: 'selected', at })
      void saveCell(row.id, column, { type: 'checkbox', checkbox: !(value.type === 'checkbox' && value.checkbox) }, value)
      return
    }
    setDraft(draftOf(value, column.numberFormat))
    // 글 칸의 입력칸과 날짜 고르개는 나눠 받는다(ML-1 · DE-1) — 아직이면 다 받은 뒤에 연다
    if ((column.type === 'rich_text' || column.type === 'date') && LoadedCellTextarea === null) {
      loadCellText().then(() => setMode({ kind: 'editing', at }), () => setError('입력 칸을 불러오지 못했습니다'))
      return
    }
    setMode({ kind: 'editing', at })
  }

  /** 편집 중인 칸을 저장한다. 값이 틀리면 `false` — 호출자는 편집에 머문다. */
  const commitEdit = (at: CellPos): boolean => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column)) return true
    // select · status · 사람은 고르는 순간 저장됐다. 편집을 닫는 것 말고 할 일이 없다.
    if (isOptionType(column.type) || column.type === 'checkbox' || column.type === 'people' || column.type === 'multi_select' || column.type === 'files' || column.type === 'place') return true

    const previous = valueAt(row, column)
    // 날짜의 초안은 고르개가 든다(DE-1) — 바꾼 것이 없으면 이전 값이라 쓰지 않는다
    const parsed = column.type === 'date' ? dateEditor.current!.commit(previous) : parseDraft(column.type, draft, previous, column.numberFormat)
    if (!parsed.ok) {
      setError(parsed.message)
      return false
    }
    void saveCell(row.id, column, parsed.value, previous)
    return true
  }

  // ── 키보드 ─────────────────────────────────────────────────────────

  const apply = (result: KeyResult) => {
    const target = result.target
    switch (result.effect) {
      case 'edit':
        if (target) startEdit(target)
        return
      case 'commit':
        // 틀린 값이면 편집에 머문다 — 틀린 입력을 버리고 옮기면 사용자는 친 것을 잃는다.
        if (target && !commitEdit(target)) return
        setMode(result.mode)
        return
      case 'cancel':
        setError(null)
        setMode(result.mode)
        return
      case 'clear': {
        const row = target ? rows[target.row] : undefined
        const column = target ? columns[target.col] : undefined
        if (row?.locked === true && column !== undefined && access.canEditContent) {
          setNotice(ROW_LOCKED_MESSAGE) // 잠긴 행(LO-1) — 지우지 않고 미리 알린다
        } else if (row && column && isCellColumn(column) && access.canEditContent) {
          void saveCell(row.id, column, emptyValue(column.type), valueAt(row, column))
        }
        // relation(10n-38) — 값이 셀이 아니라 엣지라 셀 쓰기로 비울 수 없다. 보이는 연결을 모두 빼는 명령을 보낸다(볼 수 없는 연결은 남는다)
        if (row && row.locked !== true && column?.type === 'relation' && access.canEditContent && readRelationValue(row.properties[column.propertyId]).count > 0) {
          void clearRelation(row, column.propertyId)
        }
        setMode(result.mode)
        return
      }
      case 'none':
        setMode(result.mode)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    // 편집기가 이미 쓴 키(옵션 목록의 ↑↓ · Enter)는 표의 규칙을 타지 않는다
    // (`select-editor.tsx` 머리말).
    if (event.defaultPrevented) return
    // 칸 범위(CB-1) — Shift+화살표 · 범위의 Esc · Delete · 붙인 뒤의 Mod+Z
    if (cells?.onKeyDown(event)) return
    const before = modeRef.current
    // 여러 행 고르기(MR-1) — 칸을 고른 채 Shift+Space 로 그 행을 고르거나 풀고, Esc 는 고른 행이 있으면 먼저 그것을 푼다. 표의 키 규칙은
    // 둘 다 선택 상태에서 Space 를 쓰지 않고 Esc 는 칸 선택을 푼다(`grid-nav.ts`)
    if (selectable && before.kind === 'selected' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
      if (event.key === ' ' && event.shiftKey) {
        event.preventDefault()
        const picked = rowsRef.current[before.at.row]
        if (picked !== undefined) selectionStore.toggle(picked.id)
        return
      }
      if (event.key === 'Escape' && selectionStore.getSnapshot().ids.size > 0) {
        event.preventDefault()
        selectionStore.clear()
        return
      }
    }
    // 행 옮기기(10n-60) — 칸을 고른 채 Alt+↑ · Alt+↓. 표의 키 규칙은 Alt 조합을 쓰지 않는다(`grid-nav.ts`)
    if (
      canReorder &&
      before.kind === 'selected' &&
      event.altKey &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      event.preventDefault()
      // 하위 항목 트리(DT-1)는 형제 사이로만 — 첫 · 끝 형제에서 멈춘다(부모를 넘지 않는다). 규칙을 아직 받지 못했으면 이 키는 흘려보낸다
      if (subItems !== null) {
        const rowId = rowsRef.current[before.at.row]?.id
        const tree = treeDrop.current
        const drop = rowId === undefined || tree === null ? undefined : tree.subItemStep(treeRows(), rowId, event.key === 'ArrowUp' ? 'up' : 'down', hasMore)
        if (rowId !== undefined && drop !== undefined) moveTreeRowTo(rowId, drop)
        return
      }
      // 덩이에 남은 "조건 밖" 행(G-2b)은 한 칸에 세지 않는다 — 옮길 수도, 그 앞에 놓을 수도 없다
      const ids = rowsRef.current.filter((r) => !heldOutside(r.id)).map((r) => r.id)
      const at = ids.indexOf(rowsRef.current[before.at.row]?.id ?? '')
      const target = at < 0 ? undefined : stepTarget(ids, at, event.key === 'ArrowUp' ? 'up' : 'down', hasMore)
      if (target !== undefined) moveRowTo(ids[at]!, target)
      return
    }
    // 행 복제(DR-1) — 칸을 고른 채(편집 중이 아닐 때) Mod+D. 표의 키 규칙은 Mod 조합을 쓰지 않고(`grid-nav.ts`) 브라우저의 "북마크" 를 막는다.
    if (
      before.kind === 'selected' &&
      !isRecord &&
      access.canCreateRows &&
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'd' &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      const source = rowsRef.current[before.at.row]
      if (source !== undefined) void putRowAt(source.id)
      return
    }
    // 행 메뉴(RW-1) — 칸을 고른 채(편집 중이 아닐 때) Shift+F10 또는 메뉴 키. 표의 키 규칙 · 위의 Alt+↑↓ · Mod+D 와 겹치지 않는다.
    if (
      before.kind === 'selected' &&
      !isRecord &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      ((event.key === 'F10' && event.shiftKey) || (event.key === 'ContextMenu' && !event.shiftKey)) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      const source = rowsRef.current[before.at.row]
      const cell = cellRefs.current.get(keyOf(before.at))
      if (source !== undefined && cell !== undefined) {
        const box = cell.getBoundingClientRect()
        menuKeyedAt.current = event.nativeEvent.timeStamp
        openRowMenu(source.id, { x: box.left, y: box.bottom }, cell)
      }
      return
    }
    const result = handleGridKey(
      before,
      {
        key: event.key,
        shift: event.shiftKey,
        mod: event.ctrlKey || event.metaKey,
        alt: event.altKey,
        composing: event.nativeEvent.isComposing,
      },
      size,
    )
    if (result.handled) {
      event.preventDefault()
      apply(result)
    } else if (result.mode.kind !== before.kind) {
      // 표 끝의 Tab: 기본 동작(다음 포커스)은 그대로 두고 선택만 푼다.
      setMode(result.mode)
    }
  }

  // ── 마우스 · 포커스 ────────────────────────────────────────────────

  const onCellMouseDown = (at: CellPos, event: MouseEvent<HTMLTableCellElement>) => {
    const current = modeRef.current
    // 편집칸 안을 누른 것이다(캐럿 옮기기 · 옵션 목록). 표가 할 일이 없다.
    if (current.kind === 'editing' && samePos(current.at, at)) {
      // 입력칸이 아닌 곳(칸의 칩 · 여백)을 눌렀다면 포커스를 편집기에 둔다. 안 막으면 칸(`td`)이 포커스를 가져가고,
      // 팝오버는 열려 있는데 ↑↓ · Enter 가 표의 규칙을 탄다 — 고르려던 Enter 가 아래 칸으로 내려간다.
      if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault()
      return
    }

    // 다른 칸을 누르면 편집하던 칸을 저장하고 옮긴다. 값이 틀리면 옮기지 않는다.
    if (current.kind === 'editing' && !commitEdit(current.at)) {
      event.preventDefault()
      return
    }

    // 오른쪽 클릭(RW-1)은 칸을 고르기만 한다 — 이미 고른 칸이어도 편집을 열지 않고 · 체크박스를 토글하지 않는다(뒤따르는 `contextmenu` 가 행 메뉴를 연다)
    if (event.button === 2) {
      setMode({ kind: 'selected', at })
      return
    }
    // 칸 범위(CB-1) — Shift+누르기 · 끌기. 있으면 고르기와 "한 번 더 누르면 편집"(놓을 때)을 거기서 한다
    if (cells?.press(at, event)) return

    const column = columns[at.col]
    // F-03-16: *"한 번 더 클릭 → 편집 모드."* 체크박스는 첫 클릭에 토글한다 — 칸이 곧 버튼이다.
    if ((current.kind === 'selected' && samePos(current.at, at)) || column?.type === 'checkbox') {
      event.preventDefault()
      cellRefs.current.get(keyOf(at))?.focus()
      startEdit(at)
      return
    }
    setMode({ kind: 'selected', at })
  }

  /** Tab 으로 표에 들어왔다. 첫 칸을 선택한다. */
  const onCellFocus = (at: CellPos) => {
    if (modeRef.current.kind === 'idle') setMode({ kind: 'selected', at })
  }

  /**
   * 편집하던 칸에서 포커스가 **표 밖으로** 나갔다(바깥을 눌렀다). 저장하고 선택을 푼다.
   *
   * 다른 칸을 누른 경우는 `mousedown` 이 이미 처리했다 — `modeRef` 가 그 칸을 가리키므로
   * 여기서는 아무것도 하지 않는다(`modeRef` 머리말).
   */
  const onCellBlur = (at: CellPos, event: FocusEvent<HTMLTableCellElement>) => {
    const current = modeRef.current
    if (current.kind !== 'editing' || !samePos(current.at, at)) return
    // 칸의 편집기가 몸으로 내보낸 층(10j-3a)에 있어도 칸 안이다 — DOM 의 contains 는 포털을 모른다
    if (containsAcrossLayers(event.currentTarget, event.relatedTarget as Node | null)) return
    // 파일 고르기 창이 열리면 창이 포커스를 잃는다 — 그것은 바깥을 누른 것이 아니다(편집기가 닫히면 고른 파일을 받을 입력이 사라진다)
    if (columns[at.col]?.type === 'files' && !document.hasFocus()) return
    if (!commitEdit(at)) {
      // 날짜 고르개는 까닭을 말하고 머문다(DE-1) — 고른 범위를 잃지 않게. Esc 가 버리는 길이다
      if (columns[at.col]?.type === 'date') {
        requestAnimationFrame(() => editorRef.current?.focus())
        return
      }
      // 틀린 값을 들고 떠났다. 붙잡아 둘 수 없으므로 버리고, 버렸다고 말한다.
      setError((message) => `${message ?? '값을 확인하세요.'} — 저장하지 않았습니다.`)
    }
    setMode({ kind: 'idle' })
  }

  // ── select ─────────────────────────────────────────────────────────

  const pickOption = (at: CellPos, optionId: string | null) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || !isOptionType(column.type)) return
    void saveCell(row.id, column, optionValue(column.type, optionId), valueAt(row, column))
    setMode({ kind: 'selected', at })
  }

  /**
   * 다중 선택 칸을 고친다(PT-1) — 고를 때마다 저장하고 편집은 열린 채다(여럿을 고른다 · 사람 칸과 같다). `toggle` 은 있으면 빼고 없으면 더한다
   * (Backspace 로 마지막 칩 빼기도 이 길) · `add` 는 더하기만(새 옵션 만들기 — 같은 이름이 이미 골라져 있으면 그대로).
   */
  const pickMulti = (at: CellPos, optionId: string, mode: 'toggle' | 'add' = 'toggle') => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'multi_select') return
    const previous = valueAt(row, column)
    const had = previous.type === 'multi_select' ? previous.multi_select.map((o) => o.id) : []
    const next = had.includes(optionId) ? (mode === 'add' ? had : had.filter((id) => id !== optionId)) : [...had, optionId]
    if (next === had) return
    void saveCell(row.id, column, { type: 'multi_select', multi_select: next.map((id) => ({ id })) }, previous)
  }

  /**
   * 사람 칸을 고친다(6g-2) — 고를 때마다. 편집은 열린 채다(여럿을 고른다). 이름은 먼저 넣는다(칩이 깜빡이지 않게).
   * 서버에는 **더하기 · 빼기**로 보낸다(정본 [보강] 사람 속성 ⑫) — 통째 값이면 그사이 다른 사람이 더한 사람을 지운다. 답(합친 행)이
   * 화면의 칸을 바꾼다.
   */
  const setPeople = (at: CellPos, ids: readonly string[], known: PeopleNames) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'people') return
    addPeopleNames(known)
    const previous = valueAt(row, column)
    const had = previous.type === 'people' ? previous.people.map((person) => person.id) : []
    const change = { add: ids.filter((id) => !had.includes(id)), remove: had.filter((id) => !ids.includes(id)) }
    void saveCell(row.id, column, { type: 'people', people: ids.map((id) => ({ id })) }, previous, () =>
      api.changePeople(workspaceId, row.id, column.propertyId, change),
    )
  }

  /** 파일 칸을 고친다(PT-4) — 올리기 · 빼기마다 통째 값으로 저장한다. 편집은 열린 채다. */
  const setFiles = (at: CellPos, next: readonly FileRef[]) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'files') return
    void saveCell(row.id, column, { type: 'files', files: next }, valueAt(row, column))
  }

  /** 장소 칸을 고친다(MP-1) — 고르면 그 장소로, 지우기면 비운다(통째 값). 저장한 뒤 편집을 닫는다. */
  const setPlace = (at: CellPos, next: PlaceRef | null) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'place') return
    void saveCell(row.id, column, next === null ? emptyValue('place') : { type: 'place', place: next }, valueAt(row, column))
    setMode({ kind: 'selected', at })
  }

  const createOption = async (at: CellPos, name: string, group?: StatusGroupKind) => {
    const column = columns[at.col]
    if (column === undefined) return
    // status 는 고른 그룹에(10n-22) — 서버가 그 그룹의 끝에 둔다
    const result = await writeSchema(() => api.addOption(workspaceId, dataSourceId, column.propertyId, name, group))
    if (!result.ok) {
      setError(result.message)
      return
    }
    const option = result.value
    // 같은 이름이면 서버가 기존 옵션을 준다(수렴). 이미 목록에 있으면 넣지 않는다.
    // status 옵션은 자기 그룹의 끝에 선다 — 서버가 읽어 주는 순서와 같게(`insertOption`).
    setColumns((current) =>
      current.map((c) => (c.propertyId === column.propertyId ? { ...c, options: insertOption(c.options, option) } : c)),
    )
    if (column.type === 'multi_select') pickMulti(at, option.id, 'add')
    else pickOption(at, option.id)
  }

  /**
   * 옵션 고치기(10n-6 · 정본 [보강] 옵션 고치기 · 지우기) — 고르개의 `···` 가 부른다. 스키마를 고칠 수 있을 때만.
   * 이름 · 색은 그 열의 옵션 목록을 갈아 끼운다(칸은 id 라 따라온다). 지우기는 목록에서 빼고 그 옵션을 든 칸을 비운다 — 서버가 같은
   * 트랜잭션에서 셀을 비웠고, 다른 화면은 표 변경 신호로 다시 읽는다.
   */
  const optionEditFor = (column: CellColumn): OptionEditActions => {
    // 그룹이 바뀌었으면 빼고 새 그룹의 끝에 다시 끼운다(서버가 그 자리로 옮겼다 — 10n-20 · `insertOption`)
    const replace = (option: SelectOption) =>
      setColumns((current) =>
        current.map((c) => {
          if (c.propertyId !== column.propertyId) return c
          const before = c.options.find((o) => o.id === option.id)
          if (before !== undefined && before.group !== option.group) {
            return { ...c, options: insertOption(c.options.filter((o) => o.id !== option.id), option) }
          }
          return { ...c, options: c.options.map((o) => (o.id === option.id ? option : o)) }
        }),
      )
    const change = async (optionId: string, patch: { name?: string; color?: OptionColor; group?: StatusGroupKind }) => {
      const result = await writeSchema(() => api.updateOption(workspaceId, dataSourceId, column.propertyId, optionId, patch))
      if (!result.ok) {
        setError(result.message)
        return false
      }
      setError(null)
      replace(result.value)
      return true
    }
    return {
      rename: (optionId, name) => change(optionId, { name }),
      recolor: (optionId, color) => change(optionId, { color }),
      // status 칸에만 — 고르개가 status 일 때만 그룹 단추 · 기본값 단추를 그린다
      ...(column.type === 'status'
        ? {
            regroup: (optionId: string, group: StatusGroupKind) => change(optionId, { group }),
            makeDefault: async (optionId: string) => {
              const result = await writeSchema(() => api.setStatusDefault(workspaceId, dataSourceId, column.propertyId, optionId))
              if (!result.ok) {
                setError(result.message)
                return false
              }
              setError(null)
              setColumns((current) => current.map((c) => (c.propertyId === column.propertyId ? { ...c, defaultOptionId: optionId } : c)))
              return true
            },
          }
        : {}),
      // 순서 바꾸기(OP-1) — 화면을 먼저 새 차례로 그리고 보낸다. 거절되면 원래 차례로 되돌리고 까닭을 말한다
      move: async (optionId, place) => {
        const previous = column.options
        // 고르개(지연 로드)가 이미 받은 모듈이다 — 표의 첫 JS 에는 싣지 않는다
        const { moveOption } = await import('./option-order')
        const next = moveOption(previous, optionId, place)
        if (next === previous) return true
        const show = (options: typeof previous) =>
          setColumns((current) => current.map((c) => (c.propertyId === column.propertyId ? { ...c, options } : c)))
        show(next)
        const result = await writeSchema(() => api.moveOptionTo(workspaceId, dataSourceId, column.propertyId, optionId, place))
        if (!result.ok) {
          show(previous)
          setError(result.message)
          return false
        }
        setError(null)
        return true
      },
      usage: async (optionId) => {
        const result = await api.optionUsage(workspaceId, dataSourceId, column.propertyId, optionId)
        if (!result.ok) {
          setError(result.message)
          return null
        }
        return result.value
      },
      remove: async (optionId) => {
        const result = await writeSchema(() => api.deleteOption(workspaceId, dataSourceId, column.propertyId, optionId))
        if (!result.ok) {
          setError(result.message)
          return false
        }
        setError(null)
        // 기본 옵션을 지웠으면 서버가 남은 첫 옵션으로 옮겼다(정본 ④) — 그 답으로 "기본" 표를 옮긴다(10n-21)
        const movedDefault = result.value.defaultOptionId
        setColumns((current) =>
          current.map((c) =>
            c.propertyId === column.propertyId
              ? {
                  ...c,
                  options: c.options.filter((o) => o.id !== optionId),
                  ...(movedDefault !== undefined ? { defaultOptionId: movedDefault } : {}),
                }
              : c,
          ),
        )
        setRows((current) =>
          current.map((row) => {
            // 다중 선택은 칸을 비우지 않고 그 id 만 뺀다(서버와 같다)
            const value = valueAt(row, column)
            if (value.type === 'multi_select') {
              return value.multi_select.some((o) => o.id === optionId)
                ? { ...row, properties: { ...row.properties, [column.propertyId]: { type: 'multi_select', multi_select: value.multi_select.filter((o) => o.id !== optionId) } } }
                : row
            }
            return optionIdOf(value) === optionId
              ? { ...row, properties: { ...row.properties, [column.propertyId]: optionValue(column.type as OptionType, null) } }
              : row
          }),
        )
        return true
      },
    }
  }

  // ── relation ───────────────────────────────────────────────────────

  /**
   * 연결이 바뀌었다 — 서버가 준 행으로 갈아 끼우고, 방금 고른 행의 제목을 맵에 넣는다.
   *
   * 셀 쓰기와 같은 버전 거르기를 탄다(머리말). 제목을 **먼저** 넣지 않으면 칩이 한 번 "제목 없음"으로 깜빡인다 —
   * 같은 배치라 순서는 상관없지만, 맵에 넣지 않으면 훅이 그 id 를 서버에 다시 묻는다.
   */
  const onRelationChange = (row: RowJson, known: Readonly<Record<string, string>>, knownIcons: RelationIcons, propertyId?: string) => {
    markTouched(row.id, propertyId)
    addLabels(known, knownIcons)
    setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
    // ★ 이 행이 **무엇을 모으는지**가 바뀌었다 — rollup 은 연결을 타고 계산한다. 그 행만 다시 묻는다.
    refreshRollups([row.id])
  }

  /** relation 칸을 비운다(10n-38 · `Delete`) — 답은 바뀐 행이다. 연결이 바뀐 것과 같은 길로 받는다(`onRelationChange` — rollup 을 다시 묻는다). */
  const clearRelation = async (row: RowJson, propertyId: string) => {
    setError(null)
    const result = await api.linkRows(workspaceId, row.id, propertyId, { clear: true })
    if (!result.ok) {
      setError(result.message)
      return
    }
    onRelationChange(result.value, {}, {}, propertyId)
  }

  // ── 행 · 컬럼 ──────────────────────────────────────────────────────

  /**
   * 새 행의 제목 칸을 바로 편집한다 — 빈 행이 이름 없이 쌓이지 않게.
   * ★ 초안은 **그 행의 지금 제목**이다. 빈 글자로 열면 템플릿이 준 제목("주간 회의")이 화면에서 사라지고, 그대로 빠져나가면 빈 제목이
   *   **저장된다**(초안과 값이 다르므로). 빈 행이면 어차피 빈 글자다.
   */
  const editTitleAt = (row: RowJson, index: number) => {
    const titleCol = columns.findIndex((c) => c.type === 'title')
    const column = columns[titleCol]
    if (index >= 0 && column !== undefined && isCellColumn(column) && access.canEditContent) {
      setDraft(draftOf(valueAt(row, column)))
      setMode({ kind: 'editing', at: { row: index, col: titleCol } })
    }
  }

  /** `at` 행의 자리 뒤 — 펴진 하위 항목이면 그 자손들 뒤다(같은 부모의 다음 형제 자리). */
  const subtreeEnd = (list: readonly RowJson[], at: number) => {
    const depth = depthOf.get(list[at]!.id) ?? 0
    let end = at + 1
    while (end < list.length && (depthOf.get(list[end]!.id) ?? 0) > depth) end += 1
    return end
  }

  /**
   * 기준 행의 곁에 행을 만든다 — `side` 가 있으면 위 · 아래에 새 행(IR-1 · 행 메뉴), 없으면 사본을 **원본 바로 뒤**에(행 복제 DR-1 · `Mod+D`).
   * 서버가 같은 자리에 만들었으므로 답의 행을 그대로 끼운다(다시 읽지 않는다). 아래 · 뒤는 펴진 자손들 뒤다. 새 행은 "+ 새로 만들기" 처럼 기본
   * 템플릿 · 그룹의 값을 받고 제목을 바로 편집한다(사본은 제목이 이미 있다). 그사이 다른 칸을 고치기 시작했으면 그 편집을 지킨다.
   */
  const putRowAt = async (anchorId: string, side?: 'above' | 'below') => {
    if (addingRow) return
    setAddingRow(true)
    setError(null)
    setNotice(null)
    setTrashed(null)
    // 앞서 옮긴 차례가 저장된 뒤에 — 서버의 기준 행이 화면의 자리에 있게
    await moveChain.current
    const result = await (side === undefined
      ? api.duplicateRow(workspaceId, anchorId)
      : api.createRowFrom(workspaceId, viewId, {
          templateId: defaultTemplate?.id ?? null,
          place: { rowId: anchorId, side },
          ...(props.group ? { cells: props.group.cells } : {}),
        }))
    setAddingRow(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    markTouched(row.id)
    // 그사이 돌던 다시 읽기(이 행이 없는 옛 목록)를 버린다
    localWrites.current += 1
    setNotice((side === undefined ? duplicatedRowNote : templateRowNote)(result.value.skippedPages, result.value.skippedLinks))
    const here = rowsRef.current.filter((r) => r.id !== row.id)
    const at = here.findIndex((r) => r.id === anchorId)
    const index = at < 0 ? here.length : side === 'above' ? at : subtreeEnd(here, at)
    const next = [...here.slice(0, index), row, ...here.slice(index)]
    const depth = depthOf.get(anchorId) ?? 0
    setRows(next)
    if (depth > 0) setDepthOf((current) => new Map([...current, [row.id, depth]]))
    const now = modeRef.current
    if (now.kind === 'editing') {
      const editedId = rowsRef.current[now.at.row]?.id
      setMode({ kind: 'editing', at: { row: next.findIndex((r) => r.id === editedId), col: now.at.col } })
    } else if (side !== undefined) {
      editTitleAt(row, index)
    }
  }

  /** `templateId` 가 `null` 이면 빈 항목이다. 무엇으로 만들지는 `New ▾` 가 정한다(`new-row-menu.tsx`). */
  const addRow = async (templateId: string | null) => {
    setAddingRow(true)
    setError(null)
    setNotice(null)
    // 그룹 덩이(G-1 ③)면 그 그룹의 값을 채운다 — 템플릿의 값을 덮는다(F-08-03)
    const result = await api.createRowFrom(workspaceId, viewId, { templateId, ...(props.group ? { cells: props.group.cells } : {}) })
    setAddingRow(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row } = result.value
    const index = rows.length
    markTouched(row.id)
    setRows((current) => [...current, row])
    // 템플릿에서 빠진 것이 있으면 말한다(§3.3-174). 없으면 아무 말도 하지 않는다.
    setNotice(templateRowNote(result.value.skippedPages, result.value.skippedLinks))
    editTitleAt(row, index)
  }

  // ── 행 메뉴(RW-1) ──────────────────────────────────────────────────

  /** 메뉴를 연다 — `at` 은 화면 좌표(층이 그 점의 아래에 선다) · `back` 은 닫을 때 포커스를 돌려줄 곳(단추 · 칸). */
  const openRowMenu = (rowId: string, at: { readonly x: number; readonly y: number }, back: HTMLElement | null) => {
    const index = rowsRef.current.findIndex((r) => r.id === rowId)
    if (index < 0) return
    setRowMenu({ rowId, x: at.x, y: at.y, index, back })
  }

  /** 닫는다 — `refocus` 면 연 곳으로 포커스를 돌린다(Esc · Tab · 항목을 골랐을 때). 바깥을 눌러 닫으면 누른 곳이 포커스를 가져간다. */
  const closeRowMenu = (refocus: boolean) => {
    const back = rowMenu?.back ?? null
    setRowMenu(null)
    if (refocus && back !== null && back.isConnected) back.focus()
  }

  /** 행 앞의 `⋮⋮` 단추 — 같은 행이 열려 있으면 닫고, 아니면 단추의 왼쪽 아래에 연다. */
  const toggleRowMenuFrom = (rowId: string, button: HTMLElement) => {
    if (rowMenu !== null && rowMenu.rowId === rowId) {
      closeRowMenu(true)
      return
    }
    const box = button.getBoundingClientRect()
    openRowMenu(rowId, { x: box.left, y: box.bottom }, button)
  }

  /**
   * 오른쪽 클릭(또는 브라우저가 쏘는 메뉴 키 사건) — 같은 행 메뉴. 칸을 고치는 중이거나 글을 쓰는 칸 안이면 브라우저의 메뉴(잘라내기 · 붙여넣기)를 그대로
   * 둔다. 키보드로 방금 연 메뉴(`menuKeyedAt`)의 뒤따르는 사건은 삼킨다.
   */
  const onRowContextMenu = (rowId: string, event: MouseEvent<HTMLTableRowElement>) => {
    if (isRecord || modeRef.current.kind === 'editing') return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]') !== null) return
    event.preventDefault()
    if (event.nativeEvent.timeStamp - menuKeyedAt.current < 800) return
    openRowMenu(rowId, { x: event.clientX, y: event.clientY }, target.closest<HTMLElement>('td'))
  }

  /**
   * 행을 휴지통으로(TR-2 — 행의 하위 페이지도 서버가 함께) — 성공하면 그 행을 뺀다(삭제 델타와 같은 결과 · 다시 읽지 않는다). 안내에 "되돌리기". 선택한 행이었으면
   * 선택은 그 자리의 다음 행으로 · 하위 항목 트리는 자식의 자리가 바뀌므로 다시 읽는다. `touched` 에 올리지 않는다 — 올리면 다시 읽기가 "내가 고친 행" 으로 되살린다.
   */
  const trashRowAt = async (rowId: string) => {
    const previous = rowsRef.current
    const row = previous.find((r) => r.id === rowId)
    if (row === undefined) return
    setError(null)
    setNotice(null)
    const result = await api.trashRow(workspaceId, rowId)
    if (!result.ok) {
      setError(result.message)
      return
    }
    removeRows([rowId])
    setTrashed({ rowId, title: row.title })
  }

  /** 휴지통으로 간 행을 뺀다 — 행 메뉴(RW-1)와 여러 행(MR-1)이 같이 쓴다. 선택한 행이었으면 그 자리의 다음 행으로. */
  const removeRows = (rowIds: readonly string[]) => {
    const current = rowsRef.current
    const gone = new Set(rowIds)
    const next = current.filter((r) => !gone.has(r.id))
    if (next.length === current.length) return
    for (const rowId of gone) {
      ownWrites.note(rowId)
      touched.current.delete(rowId)
    }
    localWrites.current += 1
    rowsRef.current = next
    setRows(next)
    const grid = modeRef.current
    if (grid.kind === 'selected') {
      const selectedId = current[grid.at.row]?.id
      const at = selectedId === undefined ? -1 : next.findIndex((r) => r.id === selectedId)
      const anchor = at >= 0 ? null : cells?.fallback(next)
      if (at >= 0) setMode({ kind: 'selected', at: { row: at, col: grid.at.col } })
      else if (anchor) setMode({ kind: 'selected', at: anchor })
      else if (next.length > 0) setMode({ kind: 'selected', at: { row: Math.min(grid.at.row, next.length - 1), col: grid.at.col } })
      else setMode({ kind: 'idle' })
    }
    if (subItems !== null) reload()
  }

  /**
   * 여러 행 명령의 답을 이 표의 행에 반영한다(MR-1) — 저장소가 표마다 부른다(그룹 덩이는 제 행만 갖고 있다). 단건의 답과 같은 길이다:
   * 뺀 행 · 고친 행(버전 거르기) · 원본 뒤의 사본.
   */
  const applyBulk = (change: BulkChange, patch: BulkPatch) => {
    if (change.kind === 'reload') {
      reload()
      return
    }
    // 함께 끌어 옮겼다(MR-3) — 이 덩이에서 빠지고 · 이 덩이에 선다. 그대로면 건드리지 않는다
    if (change.kind === 'moved') {
      const next = patch.rows(rowsRef.current, props.group?.key) as RowJson[]
      if (next === rowsRef.current) return
      localWrites.current += 1
      for (const id of change.ids) {
        ownWrites.note(id)
        if (!next.some((r) => r.id === id)) touched.current.delete(id)
      }
      keepSelection(next)
      rowsRef.current = next
      setRows(next)
      refreshRollups(change.ids.filter((id) => next.some((r) => r.id === id)))
      return
    }
    if (change.kind === 'trashed') {
      removeRows(change.ids)
      return
    }
    if (change.kind === 'set') {
      const mine = new Set(rowsRef.current.map((r) => r.id))
      const byId = new Map(change.rows.filter((r) => mine.has(r.id)).map((r) => [r.id, r]))
      if (byId.size === 0) return
      for (const id of byId.keys()) markTouched(id, change.propertyId)
      addPeopleNames(change.names)
      setRows((current) =>
        current.map((r) => {
          const next = byId.get(r.id)
          return next !== undefined && notOlder(next.version, r.version) ? next : r
        }),
      )
      refreshRollups([...byId.keys()])
      return
    }
    // 복제 — 사본은 원본(과 펼친 자손) 뒤에. 다시 읽지 않는다("더 보기"로 모은 것을 버리지 않는다)
    let next = rowsRef.current
    const depths = new Map(depthOf)
    for (const { sourceId, row } of change.copies) {
      const at = next.findIndex((r) => r.id === sourceId)
      if (at < 0 || next.some((r) => r.id === row.id)) continue
      const depth = depths.get(sourceId) ?? 0
      let end = at + 1
      while (end < next.length && (depths.get(next[end].id) ?? 0) > depth) end += 1
      next = [...next.slice(0, end), row, ...next.slice(end)]
      if (depth > 0) depths.set(row.id, depth)
      markTouched(row.id)
    }
    if (next === rowsRef.current) return
    keepSelection(next)
    rowsRef.current = next
    setRows(next)
    setDepthOf(depths)
  }

  /** 되돌리기 — 휴지통 복원과 같은 서버 길(`restorePage`). 되살린 행은 처음부터 다시 읽어 제자리에 받는다(표 변경 신호도 같은 결과를 준다). */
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
    reload()
  }

  // ── 열 머리의 끼워 넣기 · 필터 · 새로 선 열(HM-1) ─────────────────
  /** "왼쪽 · 오른쪽에 속성 추가" 폼이 선 열. */
  const [inserting, setInserting] = useState<{ readonly propertyId: string; readonly side: 'left' | 'right' } | null>(null)
  /** 낭독할 것(속성 복제). */
  const [announcement, setAnnouncement] = useState('')
  const openTools = useContext(OpenToolsContext)
  const headerButton = (propertyId: string) => theadRef.current?.querySelector<HTMLElement>(`th[data-property-id="${propertyId}"] [data-testid="db-column-menu"]`)
  // 만든 열이 그려지면 보이게 굴리고 포커스를 그 머리에 — 다시 읽어 표가 새로 선 뒤에도(`column-signals.ts`)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const arrival = takeArrival(viewId, columns)
      if (arrival === null) return
      if (arrival.say !== null) setAnnouncement(arrival.say)
      if (arrival.propertyId === null) return
      const button = headerButton(arrival.propertyId)
      button?.closest('th')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      button?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [viewId, columns])

  /** 새 열을 화면의 그 자리에 — 끼워 넣기가 아니거나 기준이 없으면 맨 뒤(서버와 같다). */
  const putNewColumns = (added: readonly ViewColumn[], place?: PropertyPlace) =>
    setColumns((current) => {
      const base = place === undefined ? -1 : current.findIndex((c) => c.propertyId === place.propertyId)
      if (base < 0) return [...current, ...added]
      const at = place?.side === 'left' ? base : base + 1
      // 같은 표의 양방향 relation 은 둘째(반대쪽)가 맨 뒤다
      return [...current.slice(0, at), ...added.slice(0, 1), ...current.slice(at), ...added.slice(1)]
    })
  /** 끼워 넣은 열은 보이게 굴리고 포커스를 둔다. */
  const expectPlaced = (propertyId: string | undefined, place?: PropertyPlace) => {
    if (place !== undefined && propertyId !== undefined) expectColumn(viewId, { propertyId, say: null })
  }

  const addColumn = async (name: string, type: MvpPropertyType | AutoMetaType, place?: PropertyPlace): Promise<string | null> => {
    const result = await writeSchema(() => api.addColumn(workspaceId, dataSourceId, name, type, undefined, place))
    if (!result.ok) return result.message
    const property = result.value
    // 이 명령은 셀 타입과 만든 · 고친 시각과 사람(PT-3)만 만든다. relation 은 `addRelationColumn` 이 다른 명령으로 만든다.
    const cellType = property.type
    if (!isMvpPropertyType(cellType) && !isAutoMetaType(cellType)) return null
    // 다시 읽지 않고 붙인다. 이미 불러온 행들을 버리면 "더 보기"로 모은 것이 사라진다.
    // 기존 행에는 이 컬럼의 값이 없으므로 빈 값으로 그려진다.
    expectPlaced(property.id, place)
    putNewColumns(
      [
        {
          propertyId: property.id,
          name: property.name,
          type: cellType,
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          // status 는 만드는 순간 옵션 셋이 함께 생긴다 — 스키마 응답이 싣고 온다.
          options: property.options ?? [],
        },
      ],
      place,
    )
    return null
  }

  /** relation 컬럼을 만든다. 같은 표에 양방향이면 컬럼이 **둘** 생긴다 — 서버가 짚어 준 것을 전부 붙인다. */
  const addRelationColumn = async (input: api.AddRelationInput): Promise<string | null> => {
    const result = await writeSchema(() => api.addRelation(workspaceId, dataSourceId, input))
    if (!result.ok) return result.message
    const added = result.value.flatMap((property): ViewColumn[] => {
      // 서버(`readColumns`)와 같은 함수로 읽는다 — 방금 만든 컬럼과 새로고침한 컬럼이 같게 동작하도록.
      const relation = relationOf(property.config)
      if (relation === null) return []
      return [
        {
          propertyId: property.id,
          name: property.name,
          type: 'relation',
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          options: [],
          relation,
        },
      ]
    })
    // 기존 행에는 이 컬럼의 값이 없다 — `readRelationValue` 가 빈 연결로 읽는다.
    expectPlaced(added[0]?.propertyId, input.place)
    putNewColumns(added, input.place)
    return null
  }

  /**
   * 고유 ID 컬럼을 만든다(2a-2). **붙이지 않고 다시 읽는다** — 있던 행이 만든 순서대로 번호를 받는데(서버가 채운다) 이 표가 들고
   * 있는 행에는 번호가 없다. 컬럼이 늘면 `page.tsx` 의 key 가 바뀌어 표가 새로 마운트되고 번호가 실린 행을 받는다. "더 보기"로
   * 모은 행은 버려진다 — 표마다 한 번 하는 구조 변경이다.
   */
  const addUniqueIdColumn = async (name: string, prefix: string, place?: PropertyPlace): Promise<string | null> => {
    // 서버와 같은 함수로 먼저 본다 — 서버의 답(`invalid_config`)은 무엇이 틀렸는지 말하지 않는다.
    if (!normalizeUniqueIdPrefix(prefix).ok) return PREFIX_RULE
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'unique_id', prefix, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** 버튼 컬럼을 만든다(5a-3) — 다시 읽는다(버튼 열은 서버가 세운다 · 고유 ID 와 같은 길). 액션은 "버튼 설정"에서. */
  const addButtonColumn = async (name: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'button', undefined, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** 검증 컬럼을 만든다(VF-2) — 소유자 사람 속성이 함께 생기므로 다시 읽는다. 낮은 요금제면 서버가 `plan_required` 로 거절한다. */
  const addVerificationColumn = async (name: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'verification', undefined, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /**
   * rollup 컬럼을 만든다. 늘 하나다(반대쪽에 생기는 것이 없다).
   *
   * 값은 붙이지 않는다 — 어디에도 저장되지 않으므로 응답에 실을 것이 없다. 컬럼이 늘면 `useRollupValues` 가 그것을
   * 알아채고 **이미 불러온 행 전부**의 칸을 다시 묻는다(그 훅 머리말 ①).
   */
  const addRollupColumn = async (input: api.AddRollupInput): Promise<string | null> => {
    const result = await writeSchema(() => api.addRollup(workspaceId, dataSourceId, input))
    if (!result.ok) return result.message
    const property = result.value
    // 서버(`readColumns`)와 같은 함수로 읽는다 — 방금 만든 컬럼과 새로고침한 컬럼이 같게 동작하도록.
    const rollup = rollupOf(property.config)
    if (rollup === null) return null
    expectPlaced(property.id, input.place)
    putNewColumns(
      [
        {
          propertyId: property.id,
          name: property.name,
          type: 'rollup',
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          options: [],
          rollup,
        },
      ],
      input.place,
    )
    return null
  }

  /**
   * 수식 컬럼을 만든다(2i-3a). **붙이지 않고 다시 읽는다** — 계산 계획(`formulaPlan`)은 서버 렌더가 표의 속성 전부로 만든다. 컬럼이 늘면
   * `page.tsx` 의 key 가 바뀌어 표가 새로 서고 새 계획으로 계산한다(고유 ID 와 같은 길).
   */
  const addFormulaColumn = async (name: string, expression: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addFormula(workspaceId, dataSourceId, name, expression, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** "속성 추가" 폼의 명령 — 맨 뒤의 `+` 와 끼워 넣기 폼이 같이 쓴다(끼워 넣기는 `place` 를 싣는다). */
  const addCallbacks = (place?: PropertyPlace) => {
    const placed = place === undefined ? {} : { place }
    return {
      onAdd: (name: string, type: MvpPropertyType | AutoMetaType) => addColumn(name, type, place),
      onAddRelation: (input: api.AddRelationInput) => addRelationColumn({ ...input, ...placed }),
      onAddRollup: (input: api.AddRollupInput) => addRollupColumn({ ...input, ...placed }),
      onAddUniqueId: (name: string, prefix: string) => addUniqueIdColumn(name, prefix, place),
      onAddButton: (name: string) => addButtonColumn(name, place),
      onAddVerification: (name: string) => addVerificationColumn(name, place),
      onAddFormula: (name: string, expression: string) => addFormulaColumn(name, expression, place),
    }
  }

  // ── 하위 항목 펼치기 · 접기 (2b-2) ─────────────────────────────────
  //
  // 화면의 행 목록은 **평평하다** — 펼친 행 바로 뒤에 자식이 깊이를 달고 들어온다. 칸의 자리(행 번호)가 바뀌므로 선택은 놓는다.
  // 자식은 펼 때마다 읽는다(접었다 펴면 그사이 바뀐 것이 보인다). 한 행의 자식이 많아도 끝까지 읽되 상한(`MAX_QUERY_PAGINATION`)에서 멈춘다.

  const childCount = (row: RowJson): number =>
    subItems === null ? 0 : readRelationValue(row.properties[subItems.childrenPropertyId]).count

  /** 이 행의 자식을 끝까지 읽는다(상한에서 멈춘다 · 검색 중이면 맞은 자식과 맥락 행만 — H-1). 실패하면 이유를 걸고 null. */
  const loadChildren = async (rowId: string): Promise<RowJson[] | null> => {
    setLoadingChildren(rowId)
    const children: RowJson[] = []
    let next: string | null = null
    do {
      const result = await api.loadRows(workspaceId, viewId, next, rowId, props.search)
      if (!result.ok) {
        setLoadingChildren(null)
        setError(result.message)
        return null
      }
      children.push(...result.value.rows)
      next = result.value.hasMore ? result.value.nextCursor : null
    } while (next !== null && children.length < MAX_QUERY_PAGINATION)
    setLoadingChildren(null)
    noteHits(children)
    return children
  }

  const toggleSubItems = async (rowId: string) => {
    const at = rows.findIndex((r) => r.id === rowId)
    if (at < 0 || loadingChildren !== null) return
    const depth = depthOf.get(rowId) ?? 0
    setMode({ kind: 'idle' })
    if (expanded.has(rowId)) {
      // 접기 — 바로 뒤의 더 깊은 행들(자식 · 손자 …)을 뺀다.
      let end = at + 1
      while (end < rows.length && (depthOf.get(rows[end].id) ?? 0) > depth) end += 1
      const gone = new Set(rows.slice(at + 1, end).map((r) => r.id))
      setRows((current) => current.filter((r) => !gone.has(r.id)))
      setExpanded((current) => new Set([...current].filter((id) => id !== rowId && !gone.has(id))))
      return
    }
    const children = await loadChildren(rowId)
    if (children === null) return
    setRows((current) => {
      const i = current.findIndex((r) => r.id === rowId)
      if (i < 0) return current
      const seen = new Set(current.map((r) => r.id))
      return [...current.slice(0, i + 1), ...children.filter((c) => !seen.has(c.id)), ...current.slice(i + 1)]
    })
    setDepthOf((current) => new Map([...current, ...children.map((c) => [c.id, depth + 1] as const)]))
    setExpanded((current) => new Set([...current, rowId]))
  }

  // 맥락 행은 처음 한 번 저절로 편다 — 아래를 보여 주려고 선 행이라 펴지 않으면 회색 행만 보이고 맞은 행이 숨는다(P-1 ④). 검색 중에는
  // 아래에 맞은 행이 있는 맞은 행도 편다(H-1 — 검색은 잠깐 찾는 것이고 필터는 늘 보는 모양이다). 한 번에 하나씩(펼치기가 끝나면 다음) ·
  // 사람이 접은 행은 다시 펴지 않는다 · 편집 중에는 기다린다(행 자리가 바뀌면 편집 칸이 어긋난다).
  useEffect(() => {
    if (subItems === null || loadingChildren !== null || mode.kind === 'editing') return
    const next = rows.find((r) => {
      const hit = treeHits.get(r.id)
      return hit?.below === true && (searchTree || !hit.matched) && !expanded.has(r.id) && !autoOpened.current.has(r.id)
    })
    if (next === undefined) return
    autoOpened.current.add(next.id)
    void toggleSubItems(next.id)
  })

  /**
   * 하위 항목 `+`(2b-2b) — 그 행 밑에 새 행을 만든다(만들기와 연결이 한 트랜잭션 · `sub-item-rows.ts`). 접혀 있었으면 펴서 다시 읽고
   * (방금 만든 행이 그 안에 있다), 펴 있었으면 그 부모의 마지막 자손 뒤에 끼운다. 그리고 새 행의 제목을 바로 편집한다(`addRow` 와 같다).
   */
  const addSubItem = async (parentId: string) => {
    if (subItems === null || addingRow || loadingChildren !== null) return
    setAddingRow(true)
    setError(null)
    const result = await api.createRow(workspaceId, viewId, [], { parent: parentId })
    setAddingRow(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const row = result.value
    const at = rows.findIndex((r) => r.id === parentId)
    if (at < 0) return
    const depth = depthOf.get(parentId) ?? 0
    let next: RowJson[]
    if (!expanded.has(parentId)) {
      // 접혀 있었다 — 펴서 자식을 읽는다(방금 만든 행이 그 안에 있다).
      const children = await loadChildren(parentId)
      if (children === null) return
      const seen = new Set(rows.map((r) => r.id))
      next = [...rows.slice(0, at + 1), ...children.filter((c) => !seen.has(c.id)), ...rows.slice(at + 1)]
      setDepthOf((current) => new Map([...current, ...children.map((c) => [c.id, depth + 1] as const)]))
      setExpanded((current) => new Set([...current, parentId]))
    } else {
      // 펴 있었다 — 그 부모의 마지막 자손 뒤에 끼운다.
      const end = subtreeEnd(rows, at)
      next = [...rows.slice(0, end), row, ...rows.slice(end)]
      setDepthOf((current) => new Map([...current, [row.id, depth + 1]]))
    }
    setRows(next)
    // 새 행의 제목 칸을 바로 편집한다(`addRow` 와 같다 — 빈 행이 이름 없이 쌓이지 않게).
    editTitleAt(row, next.findIndex((r) => r.id === row.id))
  }

  // ── 머리 메뉴 ──────────────────────────────────────────────────────
  //
  // 전부 공유 설정(뷰 · 스키마)이다. 저장한 뒤 서버 렌더를 다시 받고, 표는 `page.tsx`
  // 의 key(필터 · 정렬 · 컬럼)가 바뀌어 새로 마운트된다 — 정렬이 바뀐 목록에 옛 커서로
  // 이어 붙이지 않는다.

  const afterStructure = (result: api.ApiResult<null>): string | null => {
    if (!result.ok) return result.message
    router.refresh()
    return null
  }

  const formulaPlan = props.formulaPlan ?? null
  /** 이 표의 보이는 관계형 열 — 롤업을 만들 때(추가 폼)와 관계 · 대상을 바꿀 때(10n-39) 고르는 목록. */
  const relationChoices = columns.flatMap((c) =>
    c.type === 'relation' ? [{ propertyId: c.propertyId, name: c.name, targetDataSourceId: c.relation.targetDataSourceId }] : [],
  )

  /** "이 속성으로 필터"(HM-1) — 거를 수 있는 종류에만. 접힌 도구줄(본문)은 펴고, 형제 도구줄에 청한다. */
  const quickFilter = (column: ViewColumn) =>
    props.noQuickFilter === true || filterColumnsOf([column]).length === 0
      ? {}
      : {
          onFilter: (from: Element | null) => {
            openTools?.('filter')
            requestFilter(viewId, column.propertyId, from)
          },
        }

  const columnActions = (column: ViewColumn) => ({
    onSort: async (direction: SortKey['direction']) =>
      afterStructure(
        await api.updateView(workspaceId, viewId, { sorts: sortFirst(props.sorts, column.propertyId, direction) }),
      ),
    onRename: async (name: string) =>
      afterStructure(await api.renameColumn(workspaceId, dataSourceId, column.propertyId, name)),
    // 설명(DD-1) — 다시 마운트 기준이 아니라 이 자리에서 옮기고 서버 화면(행 피크)도 다시 받는다
    description: column.description,
    descriptionEdit: (saved: () => void, back: () => void) => (
      <PropertyDescriptionFormLazy
        workspaceId={workspaceId}
        dataSourceId={dataSourceId}
        propertyId={column.propertyId}
        initial={column.description ?? ''}
        onCancel={back}
        onSaved={(description) => {
          patchColumn(column.propertyId, { description: description ?? undefined })
          saved()
          router.refresh()
        }}
      />
    ),
    // 유형 바꾸기(2c-2) — 바꿀 수 있는 타입의 컬럼에만. 바뀌면 서버 렌더를 다시 받는다(컬럼의 타입이 다시 마운트 기준에 있다).
    ...(isConvertibleType(column.type)
      ? {
          convertTo: convertTargets(column.type).map((t) => ({ type: t, label: TYPE_LABEL[t] })),
          onConvert: async (type: string, confirmLoss: boolean) => {
            const result = await api.convertColumn(workspaceId, dataSourceId, column.propertyId, type, confirmLoss)
            if (result.ok) {
              router.refresh()
              return { done: true } as const
            }
            return result.lost !== undefined ? { lost: result.lost } : { error: result.message }
          },
        }
      : {}),
    // 숫자 표시 형식(NF-1 · DF-2) — 결과가 수인 열(숫자 · 수식 · 롤업)에. 속성의 것이라 모든 뷰에 걸린다. 바꾸면 서버 렌더를 다시 받는다(형식이
    // 다시 마운트 기준에 있다)
    ...((): Record<string, unknown> => {
      const choice = numberFormatChoice(column, rollups.columns[column.propertyId])
      if (choice === null) return {}
      return {
        numberFormat: choice,
        onNumberFormat: async (format: NumberFormat | null) => afterStructure(await api.setNumberFormat(workspaceId, dataSourceId, column.propertyId, format)),
      }
    })(),
    // 막대 · 고리(NG-1) — 속성의 것. 다시 마운트 기준에 없어 로컬을 먼저 바꾼다(고르는 메뉴가 열린 채다)
    ...(gaugeChoice(column, rollups.columns[column.propertyId]) !== null
      ? {
          gauge: gaugeChoice(column, rollups.columns[column.propertyId])!,
          onShowAs: (showAs: ShowAs | null) =>
            writeSchema(async () =>
              (await import('./show-as-pick')).pickShowAs({
                workspaceId,
                dataSourceId,
                propertyId: column.propertyId,
                before: column.showAs,
                showAs,
                patch: (next) => patchColumn(column.propertyId, { showAs: next }),
                refresh: () => router.refresh(),
              }),
            ),
        }
      : {}),
    // 날짜 표시 형식(DF-1) — 결과가 날짜인 열(DF-2 — 날짜 수식 · 롤업도). 뷰의 것이라 줄바꿈처럼 로컬을 먼저 바꾼다. 서버 렌더도 다시 받는다(그룹
    // 덩이의 다른 표 · 다시 마운트 기준에는 없어 메뉴는 열린 채다)
    ...(takesDateLook(column, rollups.columns[column.propertyId])
      ? {
          dateLook: { dateFormat: column.dateFormat, timeFormat: column.timeFormat },
          onDateLook: (look: DateLook) =>
            writeSchema(async () =>
              (await import('./date-look-pick')).pickDateLook({
                workspaceId,
                viewId,
                propertyId: column.propertyId,
                before: { dateFormat: column.dateFormat, timeFormat: column.timeFormat },
                look,
                patch: (next) => patchColumn(column.propertyId, next),
                refresh: () => router.refresh(),
              }),
            ),
        }
      : {}),
    // 접두사는 고유 ID 에만 있다 — 다른 컬럼에는 항목이 서지 않는다(`ColumnMenu` 가 `prefix` 로 가른다).
    ...(column.type === 'unique_id'
      ? {
          prefix: column.uniqueId.prefix ?? '',
          onPrefix: async (prefix: string) =>
            normalizeUniqueIdPrefix(prefix).ok
              ? afterStructure(await api.setUniqueIdPrefix(workspaceId, dataSourceId, column.propertyId, prefix))
              : PREFIX_RULE,
        }
      : {}),
    // 계산 바꾸기(10n-31) — 롤업에만 · 설정이 살아 있을 때(대상 타입을 안다). 바꾸면 컬럼 설정은 서버 렌더로, 값은 보이는 행 전부를 다시 묻는다
    ...((): Record<string, unknown> => {
      if (column.type !== 'rollup') return {}
      const info = rollups.columns[column.propertyId]
      if (info === undefined || info.state !== 'ok') return {}
      return {
        rollupFunctions: rollupFunctionsFor(info.targetType).map((fn) => ({ value: fn, label: ROLLUP_FUNCTION_LABEL[fn] })),
        rollupFunction: info.function,
        onRollupFunction: async (fn: string) => {
          const result = await api.updateRollup(workspaceId, dataSourceId, column.propertyId, { function: fn })
          if (!result.ok) return result.message
          router.refresh()
          refreshRollups(rows.map((r) => r.id))
          return null
        },
      }
    })(),
    // "하나만 연결"(10n-42) — 관계형 열에만 · 하위 항목 · 종속 관계의 짝은 아니다(그 규칙이 제한을 정한다). 바꾸면 서버 렌더를 다시 받는다
    // (열의 제한이 행 고르기의 닫기를 정한다)
    ...(column.type === 'relation' && column.relation.subItems === null && column.relation.dependencies === null
      ? {
          relationLimitOne: column.relation.limit === 'one',
          onRelationLimit: async (one: boolean) =>
            afterStructure(await api.setRelationLimit(workspaceId, dataSourceId, column.propertyId, one ? 'one' : 'none')),
        }
      : {}),
    // 관계 · 대상 바꾸기(10n-39) — 롤업에만 · 설정이 끊긴 것에도(다시 잇는 자리다). 편집기는 지금 설정으로 열리고, 바꾸면 계산 바꾸기와 같은 길로 받는다
    ...(column.type === 'rollup'
      ? {
          rollupSourceEdit: (close: () => void) => (
            <RollupSourceEditorLazy
              workspaceId={workspaceId}
              relations={relationChoices}
              current={column.rollup}
              onSave={async (next) => {
                const result = await api.updateRollup(workspaceId, dataSourceId, column.propertyId, next)
                if (!result.ok) return result.message
                router.refresh()
                refreshRollups(rows.map((r) => r.id))
                return null
              }}
              onClose={close}
            />
          ),
        }
      : {}),
    // 식 고치기(2i-3b) — 수식에만. 편집기는 이 표가 그린다(계산 계획 · 첫 행을 들고 있다). 저장하면 다시 읽는다(계획이 새로 선다).
    ...(column.type === 'formula' && formulaPlan !== null
      ? {
          formulaEdit: (close: () => void) => (
            <FormulaEditFormLazy
              plan={formulaPlan}
              selfId={column.propertyId}
              initial={column.formula.expression}
              look={column}
              previewCells={rows[0]?.properties ?? null}
              onSave={async (expression) => afterStructure(await api.updateFormula(workspaceId, dataSourceId, column.propertyId, expression))}
              onDone={close}
            />
          ),
        }
      : {}),
    // 버튼 설정(5a-3) — 버튼에만. 편집기가 열 때 액션을 읽는다. 저장하면 닫는다(액션은 칸에 그려지지 않는다 — 다시 읽을 것이 없다).
    ...(column.type === 'button'
      ? {
          buttonEdit: (close: () => void) => (
            <ButtonEditFormLazy
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              propertyId={column.propertyId}
              onSaved={close}
              onCancel={close}
            />
          ),
        }
      : {}),
    // AI 자동 채우기(AF-1 · 선택 · 다중 선택 · 숫자 · 날짜는 AF-3) — 그 타입의 속성에만. 패널은 열 때 받는다. 저장 · 끄기는 서버 렌더를 다시
    // 받는다(컬럼에 설정이 실린다 — 머리의 ✦ · 칸의 단추) · 모든 행 채우기가 채운 행은 곧바로 갈아 끼운다. 번역의 원본은 제목 · 다른 텍스트 칸
    ...(canAutofillType(column.type)
      ? {
          autofillOn: column.autofill !== undefined,
          autofillEdit: (close: () => void) => (
            <AutofillPanelLazy
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              propertyId={column.propertyId}
              propertyName={column.name}
              propertyType={canAutofillType(column.type) ? column.type : 'rich_text'}
              current={column.autofill ?? null}
              sources={columns.flatMap((c) => (c.type === 'rich_text' && c.propertyId !== column.propertyId ? [{ id: c.propertyId, name: c.name }] : []))}
              peers={columns}
              onSaved={() => {
                router.refresh()
                close()
              }}
              onRow={(row) => putServerRow(row, column.propertyId)}
              onClose={close}
            />
          ),
        }
      : {}),
    // 지우기 · 유형 바꾸기 전에 이 속성을 읽는 수식 · 롤업을 알린다(2j-1 · F-03-13). 제목은 지우지도 바꾸지도 못한다.
    ...(column.type === 'title'
      ? {}
      : {
          loadDependents: async () => {
            const result = await api.propertyDependents(workspaceId, dataSourceId, column.propertyId)
            return result.ok ? result.value : null
          },
        }),
    // 줄바꿈 · 옮기기(CW-1) — 폭 손잡이 · 머리 끌기의 키보드 대안. 로컬을 먼저 바꾸고 실패면 되돌린다
    wrap: column.wrap,
    onWrap: async (next: boolean) => {
      const saving = api.setColumnWrap(workspaceId, viewId, column.propertyId, next)
      announceColumnWraps(viewId, { [column.propertyId]: next }, saving)
      const result = await saving
      if (result.ok) return null
      announceColumnWraps(viewId, { [column.propertyId]: !next })
      return result.message
    },
    // 여기까지 고정 · 고정 풀기(FZ-1) — 이 컬럼의 속성 id 가 경계가 된다 · 이미 고정 범위 안의 컬럼이면 풀기만 선다
    frozen: columns.findIndex((c) => c.propertyId === column.propertyId) < frozenCount,
    onFreeze: (freeze: boolean) => changeFrozen(freeze ? column.propertyId : null),
    canMove: {
      left: stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, 'left') !== undefined,
      right: stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, 'right') !== undefined,
    },
    onMove: async (direction: 'left' | 'right') => {
      const before = stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, direction)
      return before === undefined ? null : moveColumnTo(column.propertyId, before)
    },
    // 왼쪽 · 오른쪽에 속성 추가(HM-1) — 폼은 그 열 머리 곁에
    onInsert: (side: 'left' | 'right') => setInserting({ propertyId: column.propertyId, side }),
    ...(isDuplicableType(column.type) && access.canEditContent
      ? {
          onDuplicate: async () => {
            const result = await writeSchema(async () => (await import('./table-api-admin')).duplicateColumn(workspaceId, dataSourceId, column.propertyId))
            if (!result.ok) return result.message
            expectColumn(viewId, { propertyId: result.value.id, say: `'${result.value.name}' 을 만들었습니다` })
            router.refresh()
            return null
          },
        }
      : {}),
    onHide: async () =>
      afterStructure(await api.setColumnVisible(workspaceId, viewId, column.propertyId, false)),
    onDelete: async () =>
      afterStructure(await api.deleteColumn(workspaceId, dataSourceId, column.propertyId)),
  })

  // F-03-17: 누적 10,000건 상한. 여기서 멈추고 필터로 좁히라고 말한다 — "전부 훑는"
  // 로직은 반드시 깨진다. 무한 스크롤을 만들지 않는 이유이기도 하다.
  const reachedCap = rows.length >= MAX_QUERY_PAGINATION

  // ── 표가 바뀌었다는 알림(2k-2 · F-04-24) · 바뀐 행만 합치기(RT-2 · F-05-16 · F-05-06) ───────────
  //
  // 받으면 맞춘다. 평평한 표 · 목록은 **바뀐 행만** 묻는다 — 화면이 아는 커서(`ledger.applied` — 처음은 서버 화면의 렌더 커서)부터의 델타를
  // 이 뷰의 눈(필터 · 정렬 · 검색어 · 개인 설정)으로 받아 행을 갈아 끼우고 · 빼고 · 서버가 준 이웃 사이에 끼운다(`delta-merge.ts`). 확신이
  // 없으면 처음부터 다시 읽는다 — reset · 스키마 · 이 뷰가 바뀜 · 자리 없음 · 이웃이 어긋남 · 요청 실패 · 커서를 모름. 그룹 덩이(바깥이 신호를
  // 나눠 준다)와 하위 항목 트리(층마다라 한 줄의 이웃으로 말할 수 없다)는 늘 다시 읽는다.
  //
  // 다시 읽기는 지금 보이는 만큼이다(최상위 행 수만큼 페이지를 읽고 · 펼쳐 둔 행의 자식도). 추가 · 더 보기 중이면 미뤘다가 끝나면
  // 맞춘다. 편집 중이면 평평한 표 · 목록은 그 행만 붙들고(자리 · 뷰 밖이어도 남긴다) 나머지를 맞추며, 편집이 끝나면 그 행을 서버의 자리로
  // 놓는다(RT-4 · 정본 ⑲) — 그룹 덩이 · 트리는 지금처럼 다 미룬다. 다른 사람이 컬럼(속성 · 보임 · 순서 · 집계)을 바꿨으면 행만 맞추지 않고
  // 화면을 새로 세운다(`router.refresh()` — 다시 마운트 기준에 컬럼이 있다 · 편집 · 추가 · 더 보기 중이면 끝난 뒤에). 견주는 것은 읽는 그때의
  // 컬럼이다(`columnsVerdict` — 맞추기를 청한 렌더의 것이면 그사이 내가 더한 속성을 남의 변경으로 본다 · W8-b). 내가 고친 행이 조건 밖이 되면
  // 남긴다(`live-rows.ts` · `delta-merge.ts` — 같은 규칙). 남이 바꾼 칸은 잠깐 칠한다(⑳ · `remote-cells.ts`).

  const rowsRef = useRef(rows)
  const columnsRef = useRef(columns)
  const depthRef = useRef(depthOf)
  const expandedRef = useRef(expanded)
  const outsideRef = useRef(outside)
  const pageRef = useRef({ cursor, hasMore })
  useEffect(() => {
    rowsRef.current = rows
    columnsRef.current = columns
    depthRef.current = depthOf
    expandedRef.current = expanded
    outsideRef.current = outside
    pageRef.current = { cursor, hasMore }
  })
  const syncWanted = useRef<SyncMode>('none')
  /** 미뤄 둔 다시 읽기가 칠하지 않는 것이다(reset · 스키마 · 이 뷰 · 개인 설정 — RT-4 ⑳ ⓑ). 다시 청한 다시 읽기도 그 뜻을 잇는다. */
  const quietWanted = useRef(false)
  const syncing = useRef(false)
  const busyRef = useRef(false)
  /** 바뀐 행만 합칠 수 있는 화면 — 평평한 표 · 목록 하나(머리말). */
  const deltaCapable = variant !== 'record' && props.group == null && props.liveTick === undefined && subItems === null
  useEffect(() => {
    // 편집 중이면 — 평평한 표 · 목록은 그 행만 붙들고 맞춘다(RT-4 ⑲) · 다른 화면(그룹 덩이 · 트리)은 지금처럼 다 미룬다
    busyRef.current = (mode.kind === 'editing' && !deltaCapable) || addingRow || loadingMore || loadingChildren !== null || cells?.busy === true
  })
  /** 칸 편집기가 열린 행(RT-4 ⑲) — 평평한 표 · 목록에서만 붙든다. */
  const heldRow = (): string | null => {
    const current = modeRef.current
    return deltaCapable && current.kind === 'editing' ? (rowsRef.current[current.at.row]?.id ?? null) : null
  }
  /** 붙든 행의 서버 쪽 기록(델타의 줄 · 다시 읽은 자리) — 그 행이 떠 있다. 편집이 끝나면 이 자리로 놓는다. */
  const heldPending = useRef<{ readonly id: string; readonly entry: DeltaRowJson } | null>(null)
  /** 지금 붙든 행 — 바뀌면(편집이 끝났다 · 다른 행으로) 앞의 것을 놓는다. */
  const holding = useRef<string | null>(null)
  /** 붙든 행을 위로 건너간 행의 새 키(RT-4 ⑲ ⓔ) — 키가 바뀌면 React 가 그 줄을 새로 넣고 붙든 행의 줄을 옮기지 않는다. */
  const [rowGen, setRowGen] = useState<ReadonlyMap<string, number>>(new Map())

  // ── 남이 바꾼 칸(RT-4 · 정본 X-5 의 단계 ⑳) ──
  /** 칠한 칸(`행 id/속성 id` → 칠한 차례) — 칸의 `data-remote-changed` 가 그 차례다. */
  const [remoteCells, setRemoteCells] = useState<ReadonlyMap<string, number>>(new Map())
  const [remoteSummary, setRemoteSummary] = useState('')
  const [flashStamp, setFlashStamp] = useState(0)
  const flashSeq = useRef(0)
  const flashTimers = useRef(new Set<number>())
  useEffect(() => {
    const timers = flashTimers.current
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [])
  /**
   * 합치기 앞뒤를 견줘 남이 바꾼 칸을 칠한다 — 값이 저장되고 보이는 칸만(수식 · rollup · 고유 ID · 만든 · 고친 것 · 버튼은 따라 바뀐다) ·
   * 이 탭이 쓴 칸은 빼고 · 너무 많으면(대량) 칠하지 않는다(`remote-cells.ts`). 2초 뒤 뗀다.
   */
  const flashRemote = (previous: readonly RowJson[], next: readonly RowJson[]) => {
    const propertyIds = columns.filter((c) => isCellColumn(c) || c.type === 'relation' || c.type === 'verification').map((c) => c.propertyId)
    const found = remoteChanges({ previous, next, propertyIds, isOwn: ownWrites.isOwn })
    if (found.size === 0) return
    flashSeq.current += 1
    const stamp = flashSeq.current
    const keys = [...found].flatMap(([rowId, cells]) => cells.map((propertyId) => `${rowId}/${propertyId}`))
    setRemoteCells((current) => {
      const marked = new Map(current)
      for (const key of keys) marked.set(key, stamp)
      return marked
    })
    setFlashStamp(stamp)
    // 화면 낭독기에는 칸마다 알리지 않고 한 줄로(polite)
    setRemoteSummary(`다른 곳에서 바뀐 칸 ${keys.length}개`)
    const timer = window.setTimeout(() => {
      flashTimers.current.delete(timer)
      setRemoteCells((current) => {
        const left = new Map(current)
        for (const key of keys) if (left.get(key) === stamp) left.delete(key)
        return left
      })
      setRemoteSummary((text) => (flashSeq.current === stamp ? '' : text))
    }, REMOTE_FLASH_MS)
    flashTimers.current.add(timer)
  }
  /** 흐리는 중인 칸 → 그 애니메이션. */
  const fading = useRef(new Map<HTMLElement, Animation>())
  // 새로 칠한 칸을 흐린다 — 움직임 줄이기면 가만히 둔다(바탕색은 칸의 클래스 · 떼는 것은 위의 시계)
  useEffect(() => {
    if (flashStamp === 0) return
    if (reducesMotion(document.documentElement.dataset.motion, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)) return
    for (const cell of scrollRef.current?.querySelectorAll<HTMLElement>(`td[data-remote-changed="${flashStamp}"]`) ?? []) {
      if (typeof cell.animate !== 'function') continue
      for (const running of cell.getAnimations()) running.cancel()
      // 제 바탕으로 돌아간다 — 조건부 색(RC-1 · 반짝이는 동안 바뀌어도 따라간다) · 고정 열의 불투명한 바탕 · 없으면 투명
      const rest = cell.dataset.frozen === undefined ? 'var(--paint, transparent)' : 'var(--paint, var(--background))'
      const fade = cell.animate([{ backgroundColor: getComputedStyle(cell).backgroundColor }, { backgroundColor: rest }], {
        duration: REMOTE_FLASH_MS,
        easing: 'ease-in',
        fill: 'forwards',
      })
      fading.current.set(cell, fade)
    }
  }, [flashStamp])
  // 표시가 떨어진 칸은 붙든 바탕도 놓는다 — 붙들어 두면 뒤에 바뀐 바탕(칸 색 · 고정 열)이 가려진다
  useEffect(() => {
    for (const [cell, fade] of fading.current) {
      if (cell.hasAttribute('data-remote-changed')) continue
      fade.cancel()
      fading.current.delete(cell)
    }
  }, [remoteCells])
  // 화면이 아는 커서(`delta-merge.ts` 의 장부) — 마운트 때의 렌더 커서로 시작한다(다시 그린 서버 화면이 새 커서를 주어도 이 상태의 것이 아니다)
  const renderedCursor = useRenderedChangeCursor()
  const [ledger] = useState(() => createSyncLedger(renderedCursor))
  /** 검사용 신호(`data-sync`) — 마지막 맞추기가 델타였나 다시 읽기였나 · 센 수. */
  const [syncStats, setSyncStats] = useState(() => syncStatsOf(viewId))
  const behindTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (behindTimer.current !== null) window.clearTimeout(behindTimer.current)
    },
    [],
  )

  /** 옵션의 모양 — 필터 고르개의 후보가 달라졌는가(기본값만 다른 것은 아니다 — 방금 더한 상태 속성은 화면이 그것을 모른다). */
  const optionLooks = (cs: readonly ViewColumn[]) => JSON.stringify(cs.map((c) => c.options.map((o) => [o.id, o.name, o.color])))
  /** 컬럼의 모양 — 서버의 컬럼과 지금 컬럼이 같은지 본다(폭은 빼고 · 다시 마운트 기준과 같은 것들). 옵션 · 날짜 형식은 제자리에서 옮긴다. */
  const shapeOf = (cs: readonly ViewColumn[]) =>
    JSON.stringify(
      cs.map((c) => [
        c.propertyId,
        c.name,
        c.type,
        c.type === 'unique_id' ? c.uniqueId.prefix : null,
        c.type === 'formula' ? c.formula.source : null,
        c.calculation ?? null,
        // AI 자동 채우기의 설정(AF-1) — 다른 사람이 켜고 바꾼 것도 화면을 새로 세운다
        c.autofill ?? null,
        // 숫자 표시 형식(NF-1)
        c.numberFormat ?? null,
      ]),
    )

  /** 최상위 행 한 페이지 — 그룹 덩이(G-1)면 그 그룹의 행. 다시 읽기 · 더 보기가 같이 쓴다. */
  const loadTop = (from: string | null) =>
    props.group
      ? api.loadGroupRows(workspaceId, viewId, props.group.key, from, props.search)
      : api.loadRows(workspaceId, viewId, from, undefined, props.search)

  /** 그 행의 자식을 조용히 읽는다(화면의 "읽는 중"을 세우지 않는다). 실패하면 null. */
  const fetchChildren = async (rowId: string): Promise<RowJson[] | null> => {
    const children: RowJson[] = []
    let next: string | null = null
    do {
      const result = await api.loadRows(workspaceId, viewId, next, rowId, props.search)
      if (!result.ok) return null
      children.push(...result.value.rows)
      next = result.value.hasMore ? result.value.nextCursor : null
    } while (next !== null && children.length < MAX_QUERY_PAGINATION)
    return children
  }

  /** 선택은 행으로 지킨다 — 자리가 바뀌어도 같은 행에 선다. */
  const keepSelection = (next: readonly RowJson[]) => {
    const current = modeRef.current
    if (current.kind !== 'selected') return
    const id = rowsRef.current[current.at.row]?.id
    const at = id === undefined ? -1 : next.findIndex((r) => r.id === id)
    // 고른 칸은 포커스가 표를 떠나도 남는다 — 그때 온 변경이 다른 곳에서 치던 캐럿을 뺏지 않게(IB-1c). 방금 골라 포커스가 아직 옮겨 가지
    // 않았으면(닫히는 편집기의 검색칸 — 칸이 아니라 몸 끝에 있다) "떠났다"가 아니다: 지우면 편집기와 함께 포커스가 사라진다(FX-27)
    const away = settledMode.current === current ? cellRefs.current.get(keyOf(current.at))?.contains(document.activeElement) !== true : focusAway.current
    // 범위의 끝 행이 사라졌으면 닻 한 칸으로(CB-1)
    const kept = at < 0 ? cells?.fallback(next) : { row: at, col: current.at.col }
    setMode(kept ? { kind: 'selected', at: kept } : { kind: 'idle' })
    focusAway.current = away
  }

  /**
   * 맞춘 목록을 화면에 — 델타 · 다시 읽기 · 놓기가 같이 쓴다(RT-4). 남이 바꾼 칸을 칠하고(`quiet` 면 아니다 · ⑳), 선택 · 편집 칸은 행으로
   * 지키고, 붙든 행을 위로 건너간 행은 새로 그린다(⑲ ⓔ). `more` 는 같이 그릴 다른 상태. 맞추기(비동기)에서는 한 번에 그린다 — 행 번호가
   * 바뀐 목록과 편집 칸이 따로 그려지는 틈에 친 키가 옛 번호로 다른 행을 고치지 않게(놓기는 효과 안이라 그대로 둔다).
   */
  const applyRows = (next: RowJson[], nextOutside: Set<string>, options: { readonly quiet: boolean; readonly now: boolean; readonly more?: () => void }) => {
    const write = () => {
      const previous = rowsRef.current
      if (!options.quiet) flashRemote(previous, next)
      const current = modeRef.current
      if (current.kind === 'editing') {
        const id = previous[current.at.row]?.id
        const at = id === undefined ? -1 : next.findIndex((r) => r.id === id)
        const crossed = id === undefined ? [] : crossedAbove(previous, next, id)
        if (crossed.length > 0) {
          setRowGen((gen) => {
            const bumped = new Map(gen)
            for (const rowId of crossed) bumped.set(rowId, (gen.get(rowId) ?? 0) + 1)
            return bumped
          })
        }
        // 편집하던 행이 빠졌다 — 붙드는 화면에서는 생기지 않는다(다른 화면은 편집 중에 맞추지 않는다)
        if (at < 0) setMode({ kind: 'idle' })
        else if (at !== current.at.row) {
          editRenumbered.current = true
          setMode({ kind: 'editing', at: { row: at, col: current.at.col } })
        }
      } else keepSelection(next)
      rowsRef.current = next
      outsideRef.current = nextOutside
      setRows(next)
      setOutside(nextOutside)
      options.more?.()
    }
    if (options.now) flushSync(write)
    else write()
  }

  /**
   * 처음부터 다시 읽는다. `before` 는 읽기를 **시작하기 전에** 받아 둔 커서 — 다 읽으면 화면이 그 커서까지 안다(정본 X-5 1단계 ④).
   * `quiet` 면 바뀐 칸을 칠하지 않는다(목록이 통째로 바뀐 까닭 — reset · 스키마 · 이 뷰 · 개인 설정 · RT-4 ⑳ ⓑ).
   */
  const fullReload = async (before: string | null, quiet = false): Promise<void> => {
    const writesAtStart = localWrites.current
    // 읽기를 시작할 때의 컬럼 — 첫 페이지가 오는 사이 이 화면이 속성을 더했는지 본다(`columnsVerdict` · W8-b)
    const columnsAtStart = shapeOf(columnsRef.current)
    const schemaAtStart = schemaWrites.current.done
    const want = Math.max(1, rowsRef.current.filter((r) => (depthRef.current.get(r.id) ?? 0) === 0).length)
    const top: RowJson[] = []
    let next: string | null = null
    let first = true
    let calc: Calculations | undefined
    do {
      const page = await loadTop(next)
      if (!page.ok) return
      if (first) {
        first = false
        calc = page.value.calculations
        // 다른 사람이 컬럼을 바꿨다 — 행만 맞추지 않고 화면을 새로 세운다. 견주는 것은 **지금** 화면의 컬럼이다(이 함수를 부른 렌더의 `columns`
        // 가 아니다 — 델타를 묻는 사이 내가 더한 속성을 남의 변경으로 보고 표를 새로 세워 새 행의 편집 칸을 지웠다 · W8-b)
        const serverColumns = page.value.columns
        const verdict = columnsVerdict({
          server: serverColumns === undefined ? null : shapeOf(listColumns(variant, serverColumns.filter((c) => c.visible))),
          atStart: columnsAtStart,
          now: shapeOf(columnsRef.current),
          // 추가 · 더 보기 · 붙여넣기 중이면 그것이 끝난 뒤 다시 읽어 가른다(붙여넣기는 옵션을 만든다)
          mine: schemaWrites.current.flying > 0 || schemaWrites.current.done !== schemaAtStart || busyRef.current,
          // 편집 중이면 끝난 뒤에 — 새로 서면 편집 칸과 초안이 사라진다(RT-4 — 편집 중에도 행은 맞추지만 이것은
          // 미룬다 · 이 읽기가 추가보다 먼저 출발했어도 · ⑲ ⓓ)
          holding: modeRef.current.kind === 'editing',
        })
        if (verdict === 'reread' || verdict === 'defer') {
          if (verdict === 'defer') columnsPending.current = true
          syncWanted.current = strongerSync(syncWanted.current, 'full')
          if (quiet) quietWanted.current = true
          return
        }
        if (verdict === 'rebuild') {
          setSyncStats(noteSync(viewId, 'full'))
          router.refresh()
          return
        }
        // 다른 곳에서 고른 날짜 표시 형식(DF-1) · 만들고 고친 옵션 — 표를 새로 세우지 않고 옮긴다. 옵션이 바뀌었으면 도구줄(필터의 후보)도
        // 서버 화면이 다시 그린다(편집 중이면 끝난 뒤에)
        if (serverColumns !== undefined) {
          const shown = columnsRef.current
          if (optionLooks(withServerOptions(shown, serverColumns)) !== optionLooks(shown)) refreshPersonal()
          // 남이 바꾼 줄바꿈(WR-1) — 도구줄의 단추도 따라오게 알린다
          if (isGrid && withWraps(shown, wrapsOf(serverColumns)) !== shown) announceColumnWraps(viewId, wrapsOf(serverColumns))
          setColumns((current) => withServerDescriptions(withServerOptions(withDateLooks(current, serverColumns), serverColumns), serverColumns))
        }
      }
      top.push(...page.value.rows)
      next = page.value.hasMore ? page.value.nextCursor : null
    } while (next !== null && top.length < want && top.length < MAX_QUERY_PAGINATION)

    const childrenOf = new Map<string, RowJson[]>()
    for (const id of expandedRef.current) {
      const kids = await fetchChildren(id)
      if (kids !== null) childrenOf.set(id, kids)
    }
    // 읽는 사이 이 화면에서 고쳤다 — 이 결과는 고치기 전의 서버 것일 수 있다. 버리고 다시 읽는다(곧 그 쓰기의 알림이 온다).
    if (localWrites.current !== writesAtStart) {
      syncWanted.current = strongerSync(syncWanted.current, 'full')
      if (quiet) quietWanted.current = true
      return
    }
    const merged = mergeReloaded({
      previous: rowsRef.current,
      depthOf: depthRef.current,
      top,
      childrenOf,
      expanded: expandedRef.current,
      touched: touched.current,
      // 트리면 행의 지금 부모 — 부모를 바꿔 접힌 다른 부모 밑으로 옮긴 행에 "조건 밖" 을 달지 않는다(M-1)
      ...(subItems === null
        ? {}
        : { parentOf: (row: RowJson) => readRelationValue(row.properties[subItems.parentPropertyId]).relation[0]?.id ?? null }),
    })
    // 편집 중인 행은 옛 자리에 두고(뷰 밖이어도) 읽은 목록의 자리를 받아 둔다 — 편집이 끝나면 그리로(RT-4 ⑲ ⓑ)
    const held = heldRow()
    const shownRows = held === null ? merged.rows : pinHeld(rowsRef.current, merged.rows, held)
    if (held !== null) heldPending.current = { id: held, entry: heldPlaceIn(top, held) }
    noteHits([...top, ...[...childrenOf.values()].flat()])
    pageRef.current = { cursor: next, hasMore: next !== null }
    applyRows(shownRows, merged.outside, {
      quiet,
      now: true,
      more: () => {
        setDepthOf(merged.depthOf)
        setExpanded(merged.expanded)
        setCursor(next)
        setHasMore(next !== null)
        if (calc !== undefined) setCalculations(calc)
      },
    })
    // rollup 은 행에 없다 — 보이는 행 전부의 것을 다시 묻는다(그사이 연결된 행이 바뀌었을 수 있다)
    refreshRollups(shownRows.map((r) => r.id))
    // 리마인더도 행에 없다 — 걸기 · 풀기 · 울림의 신호(0109)로 온 다시 읽기면 행은 그대로다(10n-17)
    setReminderTick((tick) => tick + 1)
    afterFullRead(ledger, before)
    setSyncStats(noteSync(viewId, 'full'))
  }

  /**
   * 바뀐 행만 — 커서(`after`) 뒤의 델타를 합친다. 합칠 수 없으면 다시 읽을 커서와 함께 `full`(그 커서는 델타 응답의 것 — 다시 읽기보다 먼저
   * 받았다). 읽는 사이 이 화면에서 고쳤거나 더 읽었으면 버리고 다시 묻는다(커서는 그대로 — 그 결과는 옛 목록의 것이다).
   */
  const syncDelta = async (
    after: string,
  ): Promise<{ readonly full: false } | { readonly full: true; readonly before: string | null; readonly quiet: boolean }> => {
    const writesAtStart = localWrites.current
    const page = pageRef.current
    const result = await api.loadDelta(workspaceId, dataSourceId, viewId, after, {
      search: props.search ?? null,
      page: page.hasMore ? page.cursor : null,
      // 열 집계는 표 모양만 그린다 — 집계가 걸린 열이 있을 때만 묻는다
      calculations: isGrid && columns.some((c) => c.calculation != null),
    })
    // 묻는 사이 추가 · 더 보기가 시작됐으면 미룬다. 편집은 미루지 않는다 — 그 행만 붙들고 편집 칸의 번호를 옮긴다(RT-4 ⑲)
    if (localWrites.current !== writesAtStart || pageRef.current.cursor !== page.cursor || pageRef.current.hasMore !== page.hasMore || blocked()) {
      syncWanted.current = strongerSync(syncWanted.current, 'delta')
      return { full: false }
    }
    // 요청 실패 · 모르는 모양 — 처음부터(그 전에 받은 신호의 커서로)
    if (!result.ok || result.value === null) return { full: true, before: fullReadCursor(ledger), quiet: false }
    const delta = result.value
    const fallback = deltaFallback(delta)
    // 내 개인 설정이 다른 탭 · 기기에서 바뀌었다(RT-3 — 놓친 신호) — 도구줄(내 필터 칩)은 서버 화면이 그린다
    if (fallback === 'personal') refreshPersonal()
    // 목록이 통째로 바뀐 까닭이면 칸을 칠하지 않는다(RT-4 ⑳ ⓑ) — 자리를 모를 뿐이면(unplaced) 델타 대신이라 칠한다
    if (fallback !== null) return { full: true, before: fullReadCursor(ledger, delta.cursor), quiet: fallback !== 'unplaced' }
    const held = heldRow()
    const merged = mergeDelta({
      previous: rowsRef.current,
      outside: outsideRef.current,
      touched: touched.current,
      rows: delta.rows,
      hasMore: page.hasMore,
      held: held === null ? null : { id: held, floating: heldPending.current?.id === held },
    })
    if (!merged.ok) return { full: true, before: fullReadCursor(ledger, delta.cursor), quiet: false }
    // 붙든 행의 기록이 왔다 — 떠 있다. 편집이 끝나면 이 자리로 놓는다
    if (held !== null && merged.heldEntry !== undefined) heldPending.current = { id: held, entry: merged.heldEntry }
    if (merged.changed) {
      applyRows(merged.rows, merged.outside, { quiet: false, now: true })
      // rollup 은 행에 없다 — 다시 읽기와 같이 보이는 행 전부의 것을 다시 묻는다
      refreshRollups(merged.rows.map((r) => r.id))
    }
    if (delta.calculations !== undefined) setCalculations(delta.calculations)
    // 리마인더는 행에 없다 — 걸기 · 풀기 · 울림도 그 행의 기록으로 온다(10n-17)
    if (delta.rows.length > 0) setReminderTick((tick) => tick + 1)
    afterDelta(ledger, delta.cursor)
    setSyncStats(noteSync(viewId, 'delta'))
    // 더 오래된 쓰기 트랜잭션이 지평을 붙잡았다 — 그 뒤의 커밋을 곧 다시 묻는다(정본 X-5 1단계 ③)
    if (delta.behind && behindTimer.current === null) {
      behindTimer.current = window.setTimeout(() => {
        behindTimer.current = null
        requestSync('delta')
      }, 1000)
    }
    return { full: false }
  }

  /** 맞춘다 — 미뤄 둔 종류대로. 델타를 물을 수 없거나(커서를 모른다 · 평평한 목록이 아니다) 합칠 수 없으면 다시 읽는다. */
  const runSync = async (): Promise<void> => {
    const wanted = syncWanted.current
    if (wanted === 'none') return
    syncWanted.current = 'none'
    syncing.current = true
    try {
      if (wanted === 'delta' && deltaCapable && ledger.applied !== null) {
        const outcome = await syncDelta(ledger.applied)
        if (outcome.full) await fullReload(outcome.before, outcome.quiet)
      } else {
        const quiet = quietWanted.current
        quietWanted.current = false
        await fullReload(fullReadCursor(ledger), quiet)
      }
    } finally {
      syncing.current = false
      if (syncWanted.current !== 'none') setSyncKick((n) => n + 1)
    }
  }

  /**
   * 컬럼이 바뀐 것을 편집이 끝날 때까지 미뤘다(위 `fullReload` — 새로 서면 편집 칸이 사라진다). 그동안은 맞추지 않는다 — 다시 읽어도 또 미룰
   * 뿐이다. 추가 · 더 보기 중에 미룬 것은 바쁨(`busyRef`)이 막고, 끝나면 다시 읽어 다시 견준다(새 행의 제목 칸이 열렸으면 그 편집이 끝날 때까지).
   */
  const columnsPending = useRef(false)
  /** 맞추기를 미루는가 — 추가 · 더 보기 · 하위 항목 읽기(편집은 붙드는 화면이 아닐 때만) · 편집 중에 컬럼이 바뀌었다. */
  const blocked = () =>
    busyRef.current || schemaWrites.current.flying > 0 || (columnsPending.current && modeRef.current.kind === 'editing')

  /** 맞추기를 청한다 — 추가 · 더 보기 중이거나(편집은 그 행만 붙든다 — RT-4) 이미 도는 중이면 미뤘다가 끝나면(아래 효과). */
  const requestSync = (kind: 'delta' | 'full') => {
    syncWanted.current = strongerSync(syncWanted.current, kind)
    if (!blocked() && !syncing.current) void runSync()
  }

  /**
   * 놓기(RT-4 ⑲ ⓒ) — 편집이 끝난 행을 받아 둔 서버의 자리로. 값은 화면의 것 · 자리만 받은 것. 끼울 수 없으면(이웃이 어긋났다) 다시 읽는다.
   * 받은 것이 없으면 그 행은 이미 서버의 자리다. 효과 안에서 부르므로 한 번에 그리지 않는다(편집은 이미 끝났다).
   */
  const releaseHeld = (id: string) => {
    const pending = heldPending.current
    heldPending.current = null
    if (pending === null || pending.id !== id) return
    const row = rowsRef.current.find((r) => r.id === id)
    if (row === undefined) return
    const next = heldRow()
    const merged = mergeDelta({
      previous: rowsRef.current,
      outside: outsideRef.current,
      touched: touched.current,
      rows: [releaseEntry(row, pending.entry)],
      hasMore: pageRef.current.hasMore,
      held: next === null ? null : { id: next, floating: false },
    })
    if (!merged.ok) {
      requestSync('full')
      return
    }
    if (merged.changed) applyRows(merged.rows, merged.outside, { quiet: true, now: false })
  }
  /** 처음부터 다시 읽기 — 실패한 옮기기 · 바깥이 나눠 주는 신호(G-1 ④) 등. */
  const reload = () => requestSync('full')

  /**
   * 내 개인 필터 · 정렬이 다른 탭 · 기기에서 바뀌었다(RT-3) — 서버 화면을 다시 부른다(새 필터면 표가 새로 선다 · 도구줄의 칩도). 편집 ·
   * 추가 · 더 보기 중이면 끝난 뒤에(새로 서면 편집 칸이 사라진다).
   */
  const personalPending = useRef(false)
  const refreshPersonal = () => {
    // 편집 중이면 늘 미룬다 — 붙드는 화면이어도(RT-4) 새로 서면 편집 칸이 사라진다
    if (busyRef.current || modeRef.current.kind === 'editing') personalPending.current = true
    else router.refresh()
  }

  // 미뤄 둔 맞추기 — 추가 · 더 보기가 끝나면 · 편집이 끝나면(붙든 행을 놓는다 — RT-4)
  useEffect(() => {
    const held = heldRow()
    if (holding.current !== null && holding.current !== held) releaseHeld(holding.current)
    holding.current = held
    if (columnsPending.current && modeRef.current.kind !== 'editing') columnsPending.current = false
    if (syncWanted.current !== 'none' && !blocked() && !syncing.current) void runSync()
    if (personalPending.current && !busyRef.current && modeRef.current.kind !== 'editing') {
      personalPending.current = false
      router.refresh()
    }
  })

  useTableChanges(
    workspaceId,
    dataSourceId,
    {
      onChanged: (signal) => {
        noteSignal(ledger, signal.cursor)
        requestSync('delta')
      },
      onPersonal: refreshPersonal,
      // 더 볼 수 없다 — 화면을 다시 읽으면 서버 렌더가 "없음"을 보인다
      onRevoked: () => router.refresh(),
    },
    // 행 페이지 · 템플릿 편집(레코드 모양)은 그 한 행이다 — 구독하지 않는다. 바깥이 신호를 나눠 주면(그룹 덩이 G-1 ④) 그것을 듣는다
    variant !== 'record' && props.liveTick === undefined,
    props.renderedAt,
  )
  // 바깥이 나눠 주는 신호(G-1 ④) — 처음 받은 값은 건너뛴다(첫 화면은 서버가 읽었다 · 켜진 채 선 본문의 표는 꺼질 때 처음 받는다 — IB-1c)
  const tickSeen = useRef(props.liveTick)
  useEffect(() => {
    if (props.liveTick === undefined || props.liveTick === tickSeen.current) return
    const first = tickSeen.current === undefined
    tickSeen.current = props.liveTick
    if (!first) reload()
  })

  const loadMore = async () => {
    if (cursor === null || loadingMore || reachedCap) return
    setLoadingMore(true)
    const result = await loadTop(cursor)
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    noteHits(result.value.rows)
    setRows((current) => {
      // 그사이 "+ 새로 만들기"로 붙인 행이 다음 페이지에 또 올 수 있다.
      const seen = new Set(current.map((row) => row.id))
      return [...current, ...result.value.rows.filter((row) => !seen.has(row.id))]
    })
    setCursor(result.value.nextCursor)
    setHasMore(result.value.hasMore)
  }

  // ── 행 끌기(10n-60 · F-04-01 · HANDOFF §3.2-296) ──────────────────
  /**
   * 손으로 둔 차례를 바꿀 수 있는가 — 고칠 수 있고 · 정렬이 없고(정렬이 차례를 정한다 · 서버도 `sorted` 로 거부) · 표 · 목록이다. 서버는 이
   * 뷰의 `row_position('*')` 에 둔다(10n-59). 하위 항목 트리(DT-1)는 끌어서 상위 항목도 바꾸므로 행의 칸을 고칠 수 있어야 한다(`access`).
   */
  // 그룹 덩이(G-2b · 정본 [보강 G-1] ⑦)에서는 덩이 안의 차례 — 보드 열의 자리(`group_key`)라 표의 `'*'` 자리와 따로다(`moveRowTo`)
  // 차례는 이 뷰 안의 자리(`row_position`)라 그릇의 권한이다(N-2).
  const canReorder =
    viewAccess.canEditContent && props.sorts.length === 0 && (variant === 'table' || variant === 'list') && (subItems === null || access.canEditContent)
  /**
   * 덩이에 남은 "조건 밖" 행(G-1 ④) — 고쳐서 다른 그룹 값이 됐다. 덩이 안에서 옮기면 값이 이 덩이 것으로 되돌아가므로 손잡이를 그리지 않고
   * 놓을 자리 · 키의 한 칸에서 건너뛴다(그사이를 서버의 `within` 이 막는다). 평평한 표의 조건 밖 행은 옮겨도 된다 — 셀이 없다.
   */
  const heldOutside = (rowId: string) => props.group != null && outside.has(rowId)
  const scrollRef = useRef<HTMLDivElement>(null)

  // ── 컬럼 폭 · 순서 · 줄바꿈(CW-1 · F-04-02) ─────────────────────────────────────────────────────
  //
  // 이 뷰의 공유 설정(뷰의 그릇)이라 구조를 고칠 수 있는 사람에게만 손잡이 · 끌기 · 메뉴가 선다. 낙관적이다 — 로컬 상태를 먼저 바꾸고 요청이
  // 실패하면 되돌려 오류 자리에 말한다. 서버 렌더를 다시 받지 않는다(`afterStructure` 의 새로고침은 표를 새로 세워 스크롤 · 선택을 잃는다 —
  // 폭 · 줄바꿈 · 순서는 칸의 값에 영향이 없다). 컬럼 하나의 한 행 UPDATE 라 두 사람이 다른 컬럼을 고쳐도 서로를 지우지 않는다(V1).
  // 공유 뷰는 원본 · 그릇 둘 다의 구조 권한(전과 같다), 내 나만 보는 뷰는 이 뷰의 것만(OV-2 · `canLayoutOf`). 열 메뉴 안의 속성 항목(이름 · 유형 · 삭제 …)은 표의 구조라 `access` 가 따로 본다
  const canLayout = canLayoutOf(access, viewAccess) && isGrid
  const theadRef = useRef<HTMLTableSectionElement>(null)
  // 목록 행의 넘친 배지(LV-1) — 행 id → 숨긴 속성 id. 재기는 `use-list-badge-fit.ts`
  const listHidden = useListBadgeFit(tableRef, isList)
  const colGrab = useRef<{ id: string; startX: number; active: boolean } | null>(null)
  const [colDrag, setColDrag] = useState<{ id: string; drop: ColumnDrop | null } | null>(null)

  // ── 컬럼 고정(FZ-1 · F-04-02) — 보이는 컬럼 앞의 N 개. 같은 뷰 설정(`updateView`)이라 권한 · 변경 신호는 그대로다. 낙관적이고 실패면 되돌린다.
  // 경계는 속성 id 다(정본 V2 — `view.frozen_upto_property_id`) — 컬럼을 옮기면 고정이 그 컬럼을 따른다. 고정 개수는 경계 컬럼의 자리 + 1 이다.
  const [edge, setEdge] = useState<string | null>(props.frozenEdge ?? null)
  const frozenCount = edge === null ? 0 : columns.findIndex((c) => c.propertyId === edge) + 1
  const frozenAt = useFrozenOffsets(
    scrollRef,
    columns.map((c) => c.width ?? defaultColumnWidth(c.type)),
    isGrid ? frozenCount : 0,
  )
  /** 이 컬럼까지 고정(`propertyId`) 또는 풀기(`null`). */
  const changeFrozen = async (next: string | null): Promise<string | null> => {
    const before = edge
    if (next === before) return null
    setEdge(next)
    const result = await api.updateView(workspaceId, viewId, { frozenUptoPropertyId: next })
    if (result.ok) return null
    setEdge(before)
    return result.message
  }

  const patchColumn = (propertyId: string, patch: Partial<Pick<ViewColumn, 'width' | 'dateFormat' | 'timeFormat' | 'showAs' | 'description'>>) =>
    setColumns((current) => current.map((c) => (c.propertyId === propertyId ? ({ ...c, ...patch } as ViewColumn) : c)))
  const commitColumnWidth = async (propertyId: string, width: number, base: number | null) => {
    setError(null)
    const result = await api.setColumnWidth(workspaceId, viewId, propertyId, width)
    if (!result.ok) {
      patchColumn(propertyId, { width: base })
      setError(result.message)
    }
  }
  /** 컬럼을 `beforeId` 앞으로(`null` 이면 맨 뒤) — 로컬 순서를 먼저 바꾸고 실패면 되돌린다. 실패 이유를 돌려준다(없으면 `null`). */
  const moveColumnTo = async (propertyId: string, beforeId: string | null): Promise<string | null> => {
    const before = columns.map((c) => c.propertyId)
    const after = reorderIds(before, propertyId, beforeId)
    if (after.every((id, i) => id === before[i])) return null
    const byId = (ids: readonly string[]) => (current: ViewColumn[]) =>
      ids.flatMap((id) => current.find((c) => c.propertyId === id) ?? [])
    setColumns(byId(after))
    const result = await writeSchema(() => api.moveColumn(workspaceId, viewId, propertyId, beforeId))
    if (result.ok) return null
    setColumns(byId(before))
    return result.message
  }
  const onColumnGrab = (id: string, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    colGrab.current = { id, startX: e.clientX, active: false }
  }
  const dropForColumn = (id: string, x: number): ColumnDrop | null => {
    const spans = [...(theadRef.current?.querySelectorAll<HTMLElement>('th[data-property-id]') ?? [])].map((th) => {
      const rect = th.getBoundingClientRect()
      return { id: th.dataset.propertyId ?? '', left: rect.left, right: rect.right }
    })
    return columnDropAt(spans, id, x)
  }
  const onColumnGrabMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = colGrab.current
    if (g === null) return
    if (!g.active && Math.abs(e.clientX - g.startX) < COLUMN_DRAG_THRESHOLD_PX) return
    colPoint.current = { x: e.clientX, y: e.clientY }
    if (!g.active) {
      g.active = true
      // 가장자리 자동 스크롤(AS-1) — 가로는 표의 가로 상자. 굴리면 머리 칸이 움직이니 마지막 포인터 자리로 놓을 자리를 다시 센다
      const box = scrollRef.current
      colScrollStop.current?.()
      colScrollStop.current =
        box === null
          ? null
          : startEdgeScroll({
              targets: () => [{ element: box, axis: 'x' }],
              point: () => colPoint.current,
              scrolled: () => {
                const grab = colGrab.current
                if (grab !== null && grab.active) setColDrag({ id: grab.id, drop: dropForColumn(grab.id, colPoint.current.x) })
              },
            })
    }
    setColDrag({ id: g.id, drop: dropForColumn(g.id, e.clientX) })
  }
  const endColumnGrab = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = colGrab.current
    colGrab.current = null
    colScrollStop.current?.()
    colScrollStop.current = null
    if (g === null) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setColDrag(null)
    if (!g.active || cancelled) return
    const drop = dropForColumn(g.id, e.clientX)
    if (drop === null) return // 제자리 — 요청하지 않는다
    void moveColumnTo(g.id, drop.beforeId).then((failure) => {
      if (failure !== null) setError(failure)
    })
  }
  /**
   * 잡은 행 · 잡은 y · 끌기가 시작됐는가(4px 를 넘었다) · 지금 줄을 그리게 한 다른 덩이(G-2c — 떠나면 그 줄을 지운다) · 함께 끌리는 행(MR-3 ·
   * 화면의 차례 · 고르지 않은 행을 잡으면 그것 하나) · 흐림 · 배지를 거두는 함수.
   */
  const rowGrab = useRef<{ id: string; startY: number; active: boolean; lane: GroupLane | null; moving: readonly string[]; end?: () => void } | null>(null)
  const [draggingRow, setDraggingRow] = useState<string | null>(null)
  /** 행 끌기의 가장자리 자동 스크롤(AS-1) — 멈추는 함수 · 마지막 포인터 위치 · 지금 렌더의 판정(루프가 낡은 값을 쓰지 않게). 열 머리 끌기도 같다. */
  const rowScrollStop = useRef<(() => void) | null>(null)
  const rowPoint = useRef({ x: 0, y: 0 })
  const rowTrack = useRef<((grab: NonNullable<typeof rowGrab.current>, x: number, y: number) => void) | null>(null)
  const colScrollStop = useRef<(() => void) | null>(null)
  const colPoint = useRef({ x: 0, y: 0 })
  useEffect(
    () => () => {
      rowScrollStop.current?.()
      colScrollStop.current?.()
    },
    [],
  )
  /** 놓일 자리의 가로 줄 — 표 틀의 위에서 잰 y. */
  const [rowLineY, setRowLineY] = useState<number | null>(null)
  /** 그룹 덩이들이 서로를 찾는 자리(G-2c) — 그룹 화면 밖이면 null. */
  const lanes = useContext(GroupLanesContext)
  /** 다른 덩이에서 끌어 오는 행이 놓일 가로 줄(G-2c) — 표 틀의 위에서 잰 y. */
  const [laneLineY, setLaneLineY] = useState<number | null>(null)
  /**
   * 보낼 옮기기의 줄 — 누를 때마다 화면은 바로 그 차례로 그리고, 요청은 차례로 보낸다(Alt+↓ 를 연달아 눌러도 버리지 않는다 · 서버가 받는
   * 차례가 화면의 차례와 같다). 보내는 동안 표에 `aria-busy` 를 단다.
   */
  const moveChain = useRef<Promise<void>>(Promise.resolve())
  const [pendingMoves, setPendingMoves] = useState(0)
  const rowBoxes = (without?: readonly string[]): RowBox[] =>
    [...(scrollRef.current?.querySelectorAll<HTMLElement>('tbody tr[data-row-id]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.rowId ?? '', top: r.top, height: r.height }
    }).filter((box) => !heldOutside(box.id) && without?.includes(box.id) !== true)
  /** 함께 끄는 것 가운데 이 덩이 안에서 옮길 것 — "조건 밖" 으로 남은 행은 덩이 안에서 옮기면 값이 되돌아가므로 뺀다(G-1 ④). */
  const movingHere = (moving: readonly string[]) => moving.filter((id) => !heldOutside(id))
  /**
   * 고른 행을 함께(MR-3 · 정본 [보강 MR-3]) — `key` 덩이(묶지 않았으면 `''`)의 `before` 앞에. 그리기 · 배지 · 요청은 `multi-drag.ts`(끌 때 받는다).
   */
  const dropMany = (ids: readonly string[], key: string, before: string | null) => {
    const drop = {
      store: selectionStore, workspaceId, viewId, ids, target: { key, beforeRowId: before },
      group: props.group, here: rowsRef.current, search: props.search ?? null,
      chain: moveChain, setPendingMoves, setError, setNotice,
    }
    import('./multi-drag').then(({ dropOnList }) => dropOnList(drop), () => setError('끌어 옮기기를 불러오지 못했습니다'))
  }
  /**
   * 이 행을 `before` 앞에 — 화면을 먼저 그 차례로 그리고 보낸다. 거절되면 까닭을 말하고 서버의 차례를 다시 읽는다(뒤에 줄 선 옮기기가 있을 수
   * 있어 "직전 화면으로 되돌리기" 는 틀린다). 새 차례는 표 변경 신호의 다시 읽기도 확인한다.
   */
  const moveRowTo = (rowId: string, before: string | null) => {
    const previous = rowsRef.current
    const next = reorderRows(previous, rowId, before)
    if (next === previous) return
    // 그사이 돌던 다시 읽기(옛 차례)를 버린다 · 선택은 행으로 지킨다(다시 읽기와 같다)
    localWrites.current += 1
    const current = modeRef.current
    const selectedId = current.kind === 'selected' ? previous[current.at.row]?.id : undefined
    const shown = [...next]
    // 다음 키는 새 차례에서 센다 — 키(이산 입력)가 만든 효과는 커밋 끝에 바로 돌아 `rowsRef` 가 그 전에 맞춰진다(React 18)
    setRows(shown)
    if (current.kind === 'selected' && selectedId !== undefined) {
      setMode({ kind: 'selected', at: { row: shown.findIndex((r) => r.id === selectedId), col: current.at.col } })
    }
    setPendingMoves((n) => n + 1)
    const group = props.group
    moveChain.current = moveChain.current.then(async () => {
      // 덩이 안이면 보드 열의 자리 — 보드의 이동 명령에 "덩이 안 차례만"(셀을 쓰지 않는다 · G-2b)
      const result = group
        ? await api.moveCard(workspaceId, viewId, { rowId, groupKey: group.key, beforeRowId: before, search: props.search ?? null, within: true })
        : await api.moveTableRow(workspaceId, viewId, rowId, before)
      setPendingMoves((n) => n - 1)
      if (!result.ok) {
        setError(result.message)
        void reload()
      }
    })
  }
  /**
   * 다른 덩이로(G-2c · 정본 [보강 G-1] ⑧) — 그 그룹의 값이 된다(보드 카드를 다른 열에 놓는 것과 같다 · `within` 없이). 이 덩이에서 먼저 빼고,
   * 서버의 답(새 값의 행)을 그 덩이가 받는다. 거절되면 까닭을 말하고 두 덩이가 다시 읽는다. 옮기기 줄(`moveChain`)에 선다 — 덩이 안 옮기기와
   * 보내는 차례가 섞이지 않는다.
   */
  const moveRowToLane = (rowId: string, key: string, lane: GroupLane, before: string | null) => {
    const previous = rowsRef.current
    if (!previous.some((r) => r.id === rowId)) return
    localWrites.current += 1
    // 이제 이 덩이의 행이 아니다 — 다시 읽기가 "내가 고친 행"으로 되살리지 않게
    touched.current.delete(rowId)
    const next = previous.filter((r) => r.id !== rowId)
    const current = modeRef.current
    setRows(next)
    if (current.kind === 'selected') {
      const id = previous[current.at.row]?.id
      const at = id === undefined ? -1 : next.findIndex((r) => r.id === id)
      setMode(at < 0 ? { kind: 'idle' } : { kind: 'selected', at: { row: at, col: current.at.col } })
    }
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
        void reload()
        lane.reload()
        return
      }
      lane.receive(result.value.row, before, result.value.inView)
    })
  }

  // ── 하위 항목 트리의 행 끌기(DT-1 · 정본 [보강 DT-1]) ──────────────────
  /** 트리의 끌기 규칙(`sub-item-drop.ts`) — 트리를 고칠 수 있는 화면에서만 받는다(처음 받는 JS 밖). 받기 전의 끌기 · 키는 표시 없이 흘려보낸다. */
  const treeDrop = useRef<typeof import('@/lib/database/sub-item-drop') | null>(null)
  const treeDragOn = canReorder && subItems !== null
  useEffect(() => {
    if (!treeDragOn || treeDrop.current !== null) return
    void import('@/lib/database/sub-item-drop').then((module) => {
      treeDrop.current = module
    })
  }, [treeDragOn])
  /** 화면의 트리 — 차례와 깊이. */
  const treeRows = () => rowsRef.current.map((r) => ({ id: r.id, depth: depthRef.current.get(r.id) ?? 0 }))
  const treeBoxes = (): TreeRowBox[] =>
    [...(scrollRef.current?.querySelectorAll<HTMLElement>('tbody tr[data-row-id]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.rowId ?? '', depth: Number(el.dataset.depth ?? 0), top: r.top, height: r.height }
    })
  /** 트리에서 안에 넣을 줄을 두른 상자 — 표 틀의 위에서 잰 자리. */
  const [rowInside, setRowInside] = useState<{ readonly top: number; readonly height: number } | null>(null)
  /** 트리의 가로 줄은 놓일 깊이만큼 들인다 — 표 틀의 왼쪽에서 잰 x(평평한 표는 0). */
  const [rowLineLeft, setRowLineLeft] = useState(0)
  const showTreeMark = (mark: TreeDropMark | null) => {
    const frame = scrollRef.current
    const box = frame?.getBoundingClientRect()
    if (mark === null || mark.kind === 'inside') {
      setRowLineY(null)
      setRowInside(mark === null ? null : { top: mark.top - (box?.top ?? 0), height: mark.height })
      return
    }
    setRowInside(null)
    setRowLineY(mark.y - (box?.top ?? 0))
    const titleId = columns.find((c) => c.type === 'title')?.propertyId
    const cell = titleId === undefined ? null : frame?.querySelector(`tbody tr[data-row-id] td[data-property-id="${titleId}"]`)
    const base = cell == null || box === undefined ? 0 : cell.getBoundingClientRect().left - box.left + (frame?.scrollLeft ?? 0)
    setRowLineLeft(base + mark.depth * 20)
  }
  /** 끄는 트리 행의 보이는 자손 — 함께 흐리게 그린다(묶음으로 끌린다는 표시). */
  const draggingWith = new Set<string>()
  if (draggingRow !== null && subItems !== null) {
    const at = rows.findIndex((r) => r.id === draggingRow)
    const depth = depthOf.get(draggingRow) ?? 0
    for (let i = at + 1; at >= 0 && i < rows.length && (depthOf.get(rows[i]!.id) ?? 0) > depth; i += 1) draggingWith.add(rows[i]!.id)
  }
  /**
   * 트리의 행을 그 자리로(DT-1) — 화면을 먼저 그 모양으로 그리고(펼친 자손이 함께 · 자식은 부모 관계로 따라가므로 따로 보내지 않는다) 옮기기
   * 줄에 선다. 부모가 바뀌면 **상위 항목을 먼저** 바꾸고(셀 쓰기와 같은 길 — 권한 · 순환은 서버가 판정한다) 그다음 자리를 둔다
   * (`moveViewRow` — 형제의 차례는 전체 순서의 부분이다). 상위 항목이 거절되면 자리를 보내지 않는다. 어느 쪽이든 거절되면 까닭을 말하고 서버의
   * 트리를 다시 읽는다(되돌리기). 부모가 바뀌었으면 끝나고도 다시 읽는다 — 옛 부모 · 새 부모의 하위 항목 수(토글)가 바뀌었다.
   */
  const moveTreeRowTo = (rowId: string, drop: SubItemDrop) => {
    const tree = treeDrop.current
    if (subItems === null || tree === null) return
    const previous = rowsRef.current
    const flat = treeRows()
    const from = flat.findIndex((r) => r.id === rowId)
    if (from < 0) return
    const reparent = tree.treeParentAt(flat, from) !== drop.parentId
    const placed = tree.moveTreeRows(previous, depthRef.current, expandedRef.current, rowId, drop)
    if (placed === null) return
    // 그사이 돌던 다시 읽기(옛 자리)를 버린다 · 선택은 행으로 지킨다(`moveRowTo` 와 같다)
    localWrites.current += 1
    const current = modeRef.current
    const selectedId = current.kind === 'selected' ? previous[current.at.row]?.id : undefined
    setRows(placed.rows)
    setDepthOf(placed.depthOf)
    if (placed.hidden.length > 0) {
      const gone = new Set(placed.hidden)
      setExpanded((now) => new Set([...now].filter((id) => !gone.has(id))))
    }
    if (current.kind === 'selected') {
      const at = selectedId === undefined ? -1 : placed.rows.findIndex((r) => r.id === selectedId)
      setMode(at < 0 ? { kind: 'idle' } : { kind: 'selected', at: { row: at, col: current.at.col } })
    }
    setPendingMoves((n) => n + 1)
    const parentProperty = subItems.parentPropertyId
    moveChain.current = moveChain.current.then(async () => {
      try {
        if (reparent) {
          // 상위 항목은 하나다(`limit: 'one'`) — 더하면 바뀐다 · 최상위로 꺼내면 비운다
          const linked = await api.linkRows(workspaceId, rowId, parentProperty, drop.parentId === null ? { clear: true } : { add: [drop.parentId] })
          if (!linked.ok) {
            setError(linked.message)
            void reload()
            return
          }
          onRelationChange(linked.value, {}, {}, parentProperty)
        }
        const moved = await api.moveTableRow(workspaceId, viewId, rowId, drop.before)
        // 두 요청 사이에 출발한 다시 읽기(새 부모 · 옛 자리)를 버린다
        localWrites.current += 1
        if (!moved.ok) {
          setError(reparent ? `상위 항목은 바꿨지만 자리를 두지 못했습니다 — ${moved.message}` : moved.message)
          void reload()
          return
        }
        if (reparent) void reload()
      } finally {
        setPendingMoves((n) => n - 1)
      }
    })
  }
  const onGripPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, rowId: string) => {
    if (!canReorder || event.button !== 0) return
    // 칸 고르기(mousedown) · 글자 고르기로 번지지 않게
    event.preventDefault()
    gripDragged.current = false
    rowGrab.current = { id: rowId, startY: event.clientY, active: false, lane: null, moving: [rowId] }
  }
  useEffect(() => {
    if (!canReorder) return
    /** 이 포인터 자리에서 놓으면 어디인가 — 움직였을 때 · 굴린 뒤(자동 스크롤 · 휠 · AS-1)에 같이 쓴다. 행 자리는 늘 지금 화면에서 잰다. */
    const track = (g: NonNullable<typeof rowGrab.current>, clientX: number, clientY: number) => {
      // 하위 항목 트리(DT-1) — 앞 · 뒤는 그 깊이의 가로 줄 · 안은 그 줄을 두른다 · 자기 자손 위는 표시가 없다
      if (subItems !== null) {
        showTreeMark(treeDrop.current?.subItemDropAt(treeBoxes(), g.id, clientY, hasMore)?.mark ?? null)
        return
      }
      // 다른 덩이 위면(G-2c) 그 덩이가 제 자리 표시를 그린다 — 이 덩이의 줄은 지운다
      const foreign = lanes !== null && props.group ? lanes.laneAt(clientY, props.group.key) : null
      if (g.lane !== null && g.lane !== foreign?.lane) g.lane.preview(null)
      g.lane = foreign?.lane ?? null
      if (foreign !== null) {
        setRowLineY(null)
        foreign.lane.preview({ x: clientX, y: clientY }, g.moving)
        return
      }
      const y = rowDropLineY(rowBoxes(), movingHere(g.moving), clientY, hasMore)
      const top = scrollRef.current?.getBoundingClientRect().top ?? 0
      setRowLineY(y === null ? null : y - top)
    }
    rowTrack.current = track
    const onPointerMove = (event: PointerEvent) => {
      const g = rowGrab.current
      if (g === null) return
      if (!g.active && Math.abs(event.clientY - g.startY) <= TAB_DRAG_THRESHOLD) return
      rowPoint.current = { x: event.clientX, y: event.clientY }
      if (!g.active) {
        g.active = true
        gripDragged.current = true
        setDraggingRow(g.id)
        // 고른 행을 잡았으면 고른 것이 함께 간다(MR-3) — 하위 항목 트리는 한 행만. 값을 못 쓰는 사람(내 나만 보는 뷰의 손 순서만 · OV-2)은
        // 다른 덩이의 행을 끌어오지 못한다
        if (subItems === null) {
          const picked = selectionStore.dragging(g.id)
          g.moving = props.group && !access.canEditContent ? picked.filter((id) => rowsRef.current.some((r) => r.id === id)) : picked
        }
        if (g.moving.length > 1) {
          void import('./multi-drag').then(({ showDragging }) => {
            if (rowGrab.current === g) g.end = showDragging(scrollRef.current, g.moving, rowPoint.current.x, rowPoint.current.y)
          })
        }
        // 가장자리 자동 스크롤(AS-1) — 세로는 표를 담은 스크롤 틀. 굴리면 포인터 아래 행이 바뀌니 마지막 포인터 자리로 다시 판정한다
        const frame = scrollRef.current
        const yBox = frame === null ? document.scrollingElement : scrollerOf(frame)
        rowScrollStop.current?.()
        rowScrollStop.current =
          yBox === null
            ? null
            : startEdgeScroll({
                targets: () => [{ element: yBox, axis: 'y' }],
                point: () => rowPoint.current,
                scrolled: () => {
                  const grab = rowGrab.current
                  if (grab !== null && grab.active) rowTrack.current?.(grab, rowPoint.current.x, rowPoint.current.y)
                },
              })
      }
      track(g, event.clientX, event.clientY)
    }
    const onPointerUp = (event: PointerEvent) => {
      const g = rowGrab.current
      rowGrab.current = null
      rowScrollStop.current?.()
      rowScrollStop.current = null
      if (g === null || !g.active) return
      g.end?.()
      setDraggingRow(null)
      setRowLineY(null)
      setRowInside(null)
      g.lane?.preview(null)
      if (subItems !== null) {
        const at = treeDrop.current?.subItemDropAt(treeBoxes(), g.id, event.clientY, hasMore) ?? null
        if (at !== null) moveTreeRowTo(g.id, at.drop)
        return
      }
      const foreign = lanes !== null && props.group ? lanes.laneAt(event.clientY, props.group.key) : null
      if (foreign !== null) {
        const { key, lane } = foreign
        const into = lane.dropAt({ x: event.clientX, y: event.clientY }, g.moving)
        if (into === undefined) return
        if (g.moving.length > 1) dropMany(g.moving, key, into)
        else moveRowToLane(g.id, key, lane, into)
        return
      }
      const own = movingHere(g.moving)
      const before = rowDropBefore(rowBoxes(), own, event.clientY, hasMore)
      if (before === undefined) return
      if (own.length > 1) dropMany(own, props.group?.key ?? '', before)
      else moveRowTo(g.id, before)
    }
    const onPointerCancel = () => {
      rowGrab.current?.lane?.preview(null)
      rowGrab.current?.end?.()
      rowGrab.current = null
      rowScrollStop.current?.()
      rowScrollStop.current = null
      setDraggingRow(null)
      setRowLineY(null)
      setRowInside(null)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    const stopEscape = onDragEscape(() => rowGrab.current?.active === true, onPointerCancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      stopEscape()
    }
  })

  // 이 덩이를 차선으로 올린다(G-2c) — 끄는 표가 이 덩이에 줄을 그리게 하고 옮긴 행을 넘긴다. 렌더마다 다시 올린다(지금의 행 · 더 보기 ·
  // 조건 밖을 그대로 읽게 — 위의 포인터 듣기와 같다)
  useEffect(() => {
    if (lanes === null || !props.group || !canReorder) return
    // 채울 값이 없는 범주(10n-27)에는 놓지 못한다 — 줄도 서지 않는다. 다른 덩이에 놓으면 그 그룹의 값이 되므로(값 쓰기) 내용을 고칠 수 없으면 — 내 나만 보는
    // 뷰의 손 순서만 열린 사람(OV-2) — 놓는 자리가 서지 않는다(놓은 뒤 거부되는 화면을 만들지 않는다)
    const accepts = props.group.accepts !== false && access.canEditContent
    const frameTop = () => scrollRef.current?.getBoundingClientRect().top ?? 0
    // 행이 없으면 몸의 위(머리 행 아래)에
    const emptyLineY = () => scrollRef.current?.querySelector('tbody')?.getBoundingClientRect().top ?? null
    return lanes.register(props.group.key, {
      bounds: () => scrollRef.current?.closest<HTMLElement>('[data-testid="db-group"]')?.getBoundingClientRect() ?? null,
      dropAt: (point, moving) => (accepts ? foreignDropBefore(rowBoxes(moving), point.y, hasMore) : undefined),
      preview: (point, moving) => {
        const y = point === null || !accepts ? null : foreignDropLineY(rowBoxes(moving), point.y, hasMore, emptyLineY())
        setLaneLineY(y === null ? null : y - frameTop())
      },
      receive: (row, before, inView) => {
        // 내가 옮겨 온 행 — 다시 읽었더니 조건 밖이어도 남긴다(④ · 10n-15). 그사이 돌던 다시 읽기(옛 목록)는 버린다
        markTouched(row.id)
        setRows((current) => [...insertRow(current, row, before)])
        if (!inView) setOutside((current) => new Set(current).add(row.id))
        refreshRollups([row.id])
      },
      reload: () => void reload(),
    })
  })

  // 그룹 표의 덩이 맞추기(RT-5 · 정본 ㉔ ㉕) — 바깥이 그룹 델타를 묻고 제 몫(그 그룹 안의 자리)을 넘긴다. 바쁘거나 묻는 사이 쓰거나 더 읽었거나
  // 이웃이 어긋나면 제 그룹만 다시 읽는다(다른 덩이는 합친다)
  const groupSyncs = useContext(GroupSyncContext)
  useEffect(() => {
    if (groupSyncs === null || !props.group) return
    return groupSyncs.register(props.group.key, {
      page: () => (blocked() || syncing.current ? null : { ...pageRef.current, writes: localWrites.current }),
      apply: (deltaRows, sent, calc) => {
        const page = pageRef.current
        if (sent === null || blocked() || syncing.current || sent.writes !== localWrites.current || sent.cursor !== page.cursor || sent.hasMore !== page.hasMore) {
          reload()
          return false
        }
        const merged = mergeDelta({ previous: rowsRef.current, outside: outsideRef.current, touched: touched.current, rows: deltaRows, hasMore: page.hasMore })
        if (!merged.ok) {
          reload()
          return false
        }
        if (merged.changed) {
          applyRows(merged.rows, merged.outside, { quiet: false, now: true })
          refreshRollups(merged.rows.map((r) => r.id))
        }
        if (calc !== undefined) setCalculations(calc)
        if (deltaRows.length > 0) setReminderTick((tick) => tick + 1)
        return true
      },
    })
  })

  // 고르기의 저장소에 이 표를 올린다(MR-1) — 서 있는 행 · 답을 반영하는 길(`use-row-selection.ts`)
  useRowParticipant(selectionStore, selectable, {
    rank: () => props.selectionRank ?? 0,
    ids: () => (props.selectionHidden ? [] : rowsRef.current.map((r) => r.id)),
    hasMore: () => !props.selectionHidden && hasMore,
    apply: applyBulk,
  })

  // 칸 범위(CB-1)에 DOM 과 되돌려 주는 일을 — 그리기 뒤에 지금의 것을(함수를 건넬 뿐 부르지 않는다)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    cells?.bind({ table: tableRef.current, cellRefs: cellRefs.current, setMode, startEdit, setError, setNotice, markTouched, setRows, setColumns: putColumns, removeRows, refreshRollups, reload })
  })

  // ── 그리기 ─────────────────────────────────────────────────────────

  const focusTarget: CellPos | null =
    mode.kind === 'idle' ? (rows.length > 0 && columns.length > 0 ? { row: 0, col: 0 } : null) : mode.at
  const totalWidth =
    columns.reduce((sum, c) => sum + (c.width ?? defaultColumnWidth(c.type)), 0) +
    (access.canEditStructure ? 44 : 0)

  // 고정 컬럼(FZ-1) — 앞의 N 개는 `sticky` + 왼쪽 오프셋(앞 컬럼 폭의 합). 마지막 고정 칸 오른쪽 가장자리에 경계 그림자
  const frozenStyle = (c: number) => (frozenAt !== null && c < frozenAt.length ? { left: frozenAt[c] } : undefined)
  const frozenClass = (c: number, z: string): string =>
    frozenAt === null || c >= frozenAt.length
      ? 'relative'
      : `sticky ${z} bg-background${
          c === frozenAt.length - 1
            ? " after:pointer-events-none after:absolute after:inset-y-0 after:-right-2 after:w-2 after:content-[''] after:bg-gradient-to-r after:from-black/10 after:to-transparent dark:after:from-black/40"
            : ''
        }`

  return (
    <section className="flex min-w-0 flex-col gap-3">
      {isGrid && (
        // 늘 서 있어야 뒤에 넣은 글이 읽힌다(HM-1 — 속성 복제)
        <span role="status" className="sr-only" data-testid="db-table-status">
          {announcement}
        </span>
      )}
      {/*
        표는 자기 틀 안에서 가로로 흐른다(10j-3c · 정본 §3.10 끝 [보강] 좁은 화면 ⑧) — 넓은 표도 페이지는
        가로로 스크롤하지 않는다. 한 축이 `auto` 인 상자는 다른 축의 `visible` 도 `auto` 로 계산되어(CSS
        규칙) 세로로도 자른다. 그래서 **표 안에는 칸 밖으로 그리는 것이 없어야 한다** — 칸의 팝오버(고르개 ·
        열 메뉴 · 열 추가 · 계산 · 새 행 · 사람 · 관계 · 알림 종)는 모두 몸으로 내보낸 층(`AnchoredLayer`)이다.
        새 팝오버도 처음부터 층으로 — e2e 의 잘림 검사가 그 조건을 본다.
        틀은 위치를 가진다(`relative`) — 넘침을 담는 틀도 **기준(containing block)이 틀 밖에 있는 absolute
        자손**은 자르지도 스크롤하지도 않는다. 칸의 스크린 리더 글자(`sr-only` — absolute)가 그렇게 틀을 빠져나가
        표 폭만큼 문서를 넓혔다.
      */}
      <div ref={scrollRef} className="relative overflow-x-auto" data-testid="db-table-scroll">
        {/* 놓을 자리 — 이 표의 행을 끌 때(`rowLineY`) · 다른 덩이의 행을 이리로 끌 때(`laneLineY` · G-2c) */}
        {(rowLineY ?? laneLineY) !== null && (
          <div
            aria-hidden
            data-testid="db-row-drop-line"
            // 하위 항목 트리(DT-1)는 놓일 깊이만큼 들인다
            style={{ top: (rowLineY ?? laneLineY ?? 0) - 1, left: subItems === null ? 0 : rowLineLeft }}
            className="pointer-events-none absolute right-0 z-10 h-0.5 bg-blue-500"
          />
        )}
        {/* 하위 항목 트리(DT-1)에서 그 행의 안(마지막 자식)에 놓을 때 — 그 행을 두른다 */}
        {rowInside !== null && (
          <div
            aria-hidden
            data-testid="db-row-drop-inside"
            style={{ top: rowInside.top, height: rowInside.height }}
            className="pointer-events-none absolute left-0 right-0 z-10 rounded border-2 border-blue-500 bg-blue-500/10"
          />
        )}
        <table
          ref={tableRef}
          role="grid"
          aria-label={tableName || '제목 없음'}
          aria-rowcount={rows.length + 1}
          aria-multiselectable={isGrid || undefined}
          data-testid="db-table"
          // 행 옮기기를 보내는 중(10n-60)
          aria-busy={pendingMoves > 0 || undefined}
          data-variant={variant}
          // 마지막 맞추기가 델타였나 다시 읽기였나 · 센 수(RT-2 — 검사용 · 그리지 않는다)
          data-sync={syncStats.last ?? undefined}
          data-sync-delta={syncStats.delta}
          data-sync-full={syncStats.full}
          onKeyDown={onKeyDown}
          // 레코드는 놓인 자리의 폭을 다 쓴다(PH-1) — 컬럼 폭의 합이던 때는 속성이 많으면 본문을 넘어 가로로 굴렀고 적으면 값 자리가 좁았다
          style={isGrid ? { width: totalWidth } : undefined}
          className={isGrid ? 'table-fixed border-collapse text-sm' : 'block w-full text-sm'}
        >
          {/* List 는 머리 행을 화면에서 감춘다. 컬럼 이름은 스크린 리더에 남는다. */}
          <thead ref={theadRef} role="rowgroup" className={isGrid ? undefined : 'sr-only'}>
            <tr role="row" className="group/head">
              {columns.map((column, c) => {
                const dropSide = colDrag?.drop?.markId === column.propertyId ? colDrag.drop.side : undefined
                return (
                <th
                  key={column.propertyId}
                  scope="col"
                  data-property-id={column.propertyId}
                  data-frozen={frozenAt !== null && c < frozenAt.length ? 'true' : undefined}
                  aria-describedby={describedBy(column)}
                  // 끌고 있는 칸 · 놓을 자리의 표시선(칸 안쪽 가장자리 — 표 상자 밖으로 그리지 않는다)
                  data-col-dragging={colDrag?.id === column.propertyId ? 'true' : undefined}
                  data-col-drop={dropSide}
                  style={{ width: column.width ?? defaultColumnWidth(column.type), ...frozenStyle(c) }}
                  // 머리 칸 — 디자인-6a(노션 실측: 높이 36px · 14px · 굵기 400 · 흐린 글자 · 아래 선만 — 머리에는 세로선이 없다)
                  className={`${frozenClass(c, 'z-[3]')} h-9 border-b border-[rgba(42,28,0,0.07)] px-2 text-left text-sm font-normal text-[rgb(125,122,117)] dark:border-[rgba(255,255,243,0.082)] dark:text-[#ada9a3] ${
                    colDrag?.id === column.propertyId ? 'opacity-50' : ''
                  } ${
                    dropSide === 'before'
                      ? 'shadow-[inset_2px_0_0_theme(colors.blue.500)]'
                      : dropSide === 'after'
                        ? 'shadow-[inset_-2px_0_0_theme(colors.blue.500)]'
                        : ''
                  }`}
                >
                  {/*
                    `th` 에 truncate(overflow: hidden)를 걸지 않는다 — 머리 메뉴 팝오버가
                    잘린다. 자르는 것은 이름 칸뿐이다.
                  */}
                  <div className="flex items-center gap-1">
                    {selectable && column.type === 'title' && (
                      // 불러온 행 모두(MR-1) — 일부면 가운데 상태. 마우스를 올리거나 고른 것이 있으면 선다
                      <input
                        type="checkbox"
                        data-testid="db-row-check-all"
                        aria-label="불러온 행 모두 고르기"
                        ref={(el) => {
                          if (el) el.indeterminate = headerPick === 'some'
                        }}
                        checked={headerPick === 'all'}
                        onChange={() => selectionStore.toggleAll(rows.map((r) => r.id))}
                        className={`size-3.5 shrink-0 cursor-pointer focus-visible:opacity-100 group-hover/head:opacity-100 touch:opacity-100 ${selection.ids.size > 0 ? '' : 'opacity-0'}`}
                      />
                    )}
                    <span
                      // 설명(DD-1)의 ⓘ 는 이름 곁 — 이름이 먼저 줄고 아주 좁으면 감춘다(`@container`)
                      className={`min-w-0 flex-1 ${column.description === undefined ? 'truncate' : '@container flex items-center gap-1'} ${canLayout && columns.length > 1 ? 'cursor-grab touch-none select-none' : ''}`}
                      data-testid="db-column-grab"
                      {...(canLayout && columns.length > 1
                        ? {
                            // 이름 자리를 끌어 순서를 바꾼다(CW-1) — 4px 이상 움직여야 끌기, 그 전에 떼면 그냥 클릭이다
                            onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onColumnGrab(column.propertyId, e),
                            onPointerMove: onColumnGrabMove,
                            onPointerUp: (e: ReactPointerEvent<HTMLElement>) => endColumnGrab(e, false),
                            onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => endColumnGrab(e, true),
                          }
                        : {})}
                    >
                      <ClippedName clipped={column.description !== undefined}>
                      <span aria-hidden className="mr-1.5 text-[rgb(142,139,134)] dark:text-neutral-500">
                        {TYPE_ICON[column.type]}
                      </span>
                      {column.name}
                      {column.autofill !== undefined && (
                        // AI 자동 채우기가 켜진 속성(AF-1) — 누구에게나 보인다 · 글리프는 CSS(머리의 글자에 섞이지 않게)
                        <span
                          role="img"
                          data-testid="db-column-ai"
                          aria-label={autofillTitle(column.autofill)}
                          title={autofillTitle(column.autofill)}
                          className="ml-1 text-xs text-violet-600 after:content-['✦'] dark:text-violet-300"
                        />
                      )}
                      <span className="sr-only"> ({TYPE_LABEL[column.type]})</span>
                      </ClippedName>
                      {column.description !== undefined && (
                        <PropertyInfo name={column.name} description={column.description} describedId={describedBy(column)!} className="@max-[4.5rem]:hidden" />
                      )}
                    </span>
                    {/* 감춘 머리 안의 버튼은 Tab 으로는 닿는데 보이지 않는다 — List 에는 두지 않는다. 속성(원본)과 뷰 설정(그릇)을 함께
                        여는 메뉴라 둘 다 있어야 선다(N-2). */}
                    {canLayout && (
                      <ColumnMenu
                        name={column.name}
                        isTitle={column.type === 'title'}
                        sortable={isSortable(column)}
                        canEditProperty={access.canEditStructure}
                        {...columnActions(column)}
                        {...quickFilter(column)}
                      />
                    )}
                    {/* 뷰를 못 고치는 사람에게는 필터 하나만(나만의 필터가 된다 · HM-1) */}
                    {!canLayout && isGrid && 'onFilter' in quickFilter(column) && (
                      <ColumnMenu name={column.name} isTitle={column.type === 'title'} sortable={false} canEditProperty={false} description={column.description} {...quickFilter(column)} />
                    )}
                  </div>
                  {inserting?.propertyId === column.propertyId && canLayout && access.canEditStructure && (
                    <InsertColumn
                      key={inserting.side}
                      workspaceId={workspaceId}
                      dataSourceId={dataSourceId}
                      tableName={tableName}
                      relations={relationChoices}
                      hasUniqueId={columns.some((col) => col.type === 'unique_id')}
                      hasVerification={columns.some((col) => col.type === 'verification')}
                      {...addCallbacks({ viewId, propertyId: column.propertyId, side: inserting.side })}
                      formulaPlan={formulaPlan}
                      previewCells={rows[0]?.properties ?? null}
                      insert={{
                        side: inserting.side,
                        onClose: (made) => {
                          setInserting(null)
                          if (!made) requestAnimationFrame(() => headerButton(column.propertyId)?.focus())
                        },
                      }}
                    />
                  )}
                  {/* 폭 손잡이(CW-1) — `th` 안 오른쪽 끝(absolute). 구조를 고칠 수 있는 사람에게만 */}
                  {canLayout && chrome !== null && (
                    <chrome.ColumnResizeHandle
                      propertyId={column.propertyId}
                      name={column.name}
                      width={column.width ?? defaultColumnWidth(column.type)}
                      savedWidth={column.width}
                      onLive={(width) => patchColumn(column.propertyId, { width })}
                      onCommit={(width, base) => void commitColumnWidth(column.propertyId, width, base)}
                    />
                  )}
                </th>
                )
              })}
              {access.canEditStructure && isGrid && (
                <th className="w-11 border-b border-[rgba(42,28,0,0.07)] p-0 dark:border-[rgba(255,255,243,0.082)]">
                  <AddColumn
                    workspaceId={workspaceId}
                    dataSourceId={dataSourceId}
                    tableName={tableName}
                    relations={relationChoices}
                    hasUniqueId={columns.some((c) => c.type === 'unique_id')}
                    hasVerification={columns.some((c) => c.type === 'verification')}
                    {...addCallbacks()}
                    formulaPlan={formulaPlan}
                    previewCells={rows[0]?.properties ?? null}
                  />
                </th>
              )}
            </tr>
          </thead>

          <tbody role="rowgroup" className={isGrid ? undefined : 'block'}>
            {rows.map((row, r) => (
              <tr
                // 편집 중인 행을 위로 건너간 행은 새 키(RT-4 ⑲ ⓔ) — React 가 편집 중인 행의 줄을 옮기지 않는다
                key={rowGen.has(row.id) ? `${row.id}~${rowGen.get(row.id)}` : row.id}
                role="row"
                data-row-id={row.id}
                data-depth={subItems === null ? undefined : (depthOf.get(row.id) ?? 0)}
                // 하위 항목 트리(DT-1)는 끄는 행의 펼친 자손도 함께 끌린다(`with`)
                data-dragging={draggingRow === row.id ? 'true' : draggingWith.has(row.id) ? 'with' : undefined}
                // 오른쪽 클릭 — 행 메뉴(RW-1). 칸을 고치는 중 · 글을 쓰는 칸 안이면 브라우저의 메뉴를 둔다
                onContextMenu={(e) => onRowContextMenu(row.id, e)}
                // 맥락 행(H-1 · P-1 — 맞은 자손 때문에 선 조상)은 회색 — 결과가 아니라 자리라는 표시. 열기 · 고치기는 그대로다
                data-search-context={isContextRow(row.id) ? 'true' : undefined}
                style={draggingRow === row.id || draggingWith.has(row.id) ? { opacity: 0.5 } : isContextRow(row.id) ? { opacity: 0.55 } : undefined}
                // 고른 행(MR-1) — 옅은 바탕. 체크 상자가 상태를 말한다
                data-picked={selection.ids.has(row.id) || undefined}
                data-row-color={rowColors[row.id]?.row}
                className={
                  isList
                    ? `group/row relative flex items-center gap-1 border-b border-neutral-100 dark:border-neutral-900 ${
                        selection.ids.has(row.id) ? 'bg-blue-50 dark:bg-blue-950/30' : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60'
                      }`
                    : isRecordRow
                      ? 'flex flex-wrap gap-x-2 gap-y-1'
                      : isRecord
                        ? 'flex flex-col'
                        : selection.ids.has(row.id)
                          ? 'group/row bg-blue-50 dark:bg-blue-950/30'
                          : 'group/row'
                }
              >
                {columns.map((column, c) => {
                  const at = { row: r, col: c }
                  const isSelected = mode.kind !== 'idle' && samePos(mode.at, at)
                  const isEditing = mode.kind === 'editing' && samePos(mode.at, at)
                  // 칸은 다섯 중 하나다 — 셀(값이 EAV 에 있다) · relation(값이 엣지이고 여기에는 캐시의 id 가 있다) ·
                  // 고유 ID(값이 행에 있다 — 번호 · 접두사는 컬럼의 것) · rollup(값이 **어디에도 없다** — 읽을 때 계산해 따로 받는다) ·
                  // 수식(값이 어디에도 없다 — 그 행의 칸으로 여기서 계산한다 · 식이 읽히지 않으면 컬럼 전체가 이유를 든다).
                  const cell = isCellColumn(column)
                    ? ({ kind: 'cell', column, value: valueAt(row, column) } as const)
                    : column.type === 'relation'
                      ? ({ kind: 'relation', column, value: readRelationValue(row.properties[column.propertyId]) } as const)
                      : column.type === 'unique_id'
                        ? ({ kind: 'unique_id', column, value: formatUniqueId(column.uniqueId.prefix, row.uniqueSeq) } as const)
                        : isAutoMetaType(column.type)
                          ? ({ kind: 'auto_meta', column: column as AutoMetaColumn } as const)
                        : column.type === 'button'
                          ? ({ kind: 'button', column } as const)
                          : column.type === 'verification'
                          ? ({ kind: 'verification', column, value: toVerificationCell(row.properties[column.propertyId], new Date()) } as const)
                          : column.type === 'formula'
                          ? ({
                              kind: 'formula',
                              column,
                              value: formulaValues?.get(row.id)?.[column.propertyId] ?? null,
                              error: formulas?.errors[column.propertyId] ?? null,
                            } as const)
                          : ({ kind: 'rollup', column, value: rollups.values[row.id]?.[column.propertyId] } as const)
                  // List: 빈 칸은 접는다. 선택 · 편집 중이면 비어 있어도 선다(`list-layout.ts`).
                  const collapsed =
                    cell.kind === 'cell'
                      ? isCollapsed(variant, cell.column.type, cell.value, isSelected)
                      : cell.kind === 'relation'
                        ? isRelationCollapsed(variant, cell.value, isSelected)
                        : cell.kind === 'unique_id'
                          ? isList && !isSelected && cell.value === ''
                          : cell.kind === 'auto_meta'
                            ? false
                          : cell.kind === 'button'
                            ? false
                            : cell.kind === 'verification'
                            ? isList && !isSelected && cell.value === null
                            : cell.kind === 'formula'
                            ? isList && !isSelected && cell.value === null && cell.error === null
                            : isRollupCollapsed(variant, cell.value, isSelected)
                  const empty =
                    cell.kind === 'cell'
                      ? isEmptyValue(cell.value) && cell.column.type !== 'checkbox'
                      : cell.kind === 'relation'
                        ? cell.value.count === 0
                        : cell.kind === 'unique_id'
                          ? cell.value === ''
                          : cell.kind === 'auto_meta'
                            ? false
                          : cell.kind === 'button'
                            ? false
                            : cell.kind === 'verification'
                            ? cell.value === null
                            : cell.kind === 'formula'
                            ? cell.value === null && cell.error === null
                            : rollupIsEmpty(cell.value)
                  const readOnlyCell = cell.kind === 'rollup' || cell.kind === 'unique_id' || cell.kind === 'formula' || cell.kind === 'button' || cell.kind === 'auto_meta'
                  const content =
                    // rollup · 고유 ID 는 **채우는 자리가 아니다** — 빈 칸에 속성 이름을 세우면 "여기를 채우라"로 읽힌다.
                    isList && empty && !readOnlyCell ? (
                      // 제목은 "제목 없음", 선택된 빈 속성 칸은 그 속성의 이름 — 무엇을 채우는 자리인지 말한다.
                      <span className="truncate text-neutral-400" data-testid="db-list-placeholder">
                        {column.type === 'title' ? '제목 없음' : column.name}
                      </span>
                    ) : cell.kind === 'cell' ? (
                      <CellDisplay value={cell.value} options={column.options} names={peopleNames} workspaceId={workspaceId} numberFormat={column.numberFormat} dateLook={column} showAs={column.showAs} />
                    ) : cell.kind === 'relation' ? (
                      <RelationChips value={cell.value} labels={labels} icons={relationIcons} />
                    ) : cell.kind === 'unique_id' ? (
                      <span className="truncate tabular-nums text-neutral-600 dark:text-neutral-300" data-testid="db-unique-id">
                        {cell.value}
                      </span>
                    ) : cell.kind === 'auto_meta' ? (
                      <AutoMetaDisplay type={cell.column.type} row={row} labels={metaLabels} look={column} />
                    ) : cell.kind === 'button' ? (
                      <ButtonCell
                        workspaceId={workspaceId}
                        rowId={row.id}
                        propertyId={column.propertyId}
                        name={column.name}
                        canPress={access.canEditContent}
                      />
                    ) : cell.kind === 'verification' ? (
                      <VerificationDisplay cell={cell.value} names={peopleNames} />
                    ) : cell.kind === 'formula' ? (
                      <FormulaDisplay value={cell.value} error={cell.error} look={column} />
                    ) : (
                      <RollupDisplay cell={cell.value} info={rollups.columns[column.propertyId]} look={column} />
                    )
                  // AI 자동 채우기(AF-1 · 선택 · 다중 선택 · 숫자 · 날짜는 AF-3) — "AI 로 채움" 표(✦) · 설정이 있으면 고칠 수 있는 사람에게 "AI 로
                  // 채우기" 단추(마우스를 올리면). 그 타입의 셀 칸만 — 다른 칸은 그대로
                  const autofilled =
                    cell.kind === 'cell' && canAutofillType(column.type) && (column.autofill !== undefined || row.aiFilled?.includes(column.propertyId) === true) ? (
                      <AutofillCell
                        workspaceId={workspaceId}
                        rowId={row.id}
                        propertyId={column.propertyId}
                        propertyName={column.name}
                        aiFilled={row.aiFilled?.includes(column.propertyId) === true}
                        canRun={column.autofill !== undefined && access.canEditContent}
                        hasValue={!isEmptyValue(cell.value)}
                        onFilled={(next) => putServerRow(next, column.propertyId)}
                        onError={setError}
                      >
                        {content}
                      </AutofillCell>
                    ) : (
                      content
                    )
                  // 제목 칸은 그 행 페이지의 아이콘을 앞에 단다(8c-3a — 아이콘은 셀이 아니라 행의 것이다 · 없으면 기본 글리프). 편집칸은
                  // 이 자리를 덮으므로(`absolute inset-0`) 고치는 동안에는 보이지 않는다.
                  // 제목 칸에는 그 행 페이지를 여는 "열기"가 선다(8f-1 · 노션의 OPEN) — 마우스를 올리면 보인다. 칸을 고르는 누르기
                  // (`onCellMouseDown`)로 번지지 않게 막는다. 키보드 이동의 정지점이 아니다(칸이 roving tabindex 를 갖는다). 제목
                  // (`db-row-title`) **옆에** 둔다 — 그 안에 두면 제목의 글자에 "열기"가 섞인다.
                  const display =
                    column.type === 'title' ? (
                      <span
                        className="group/title flex min-w-0 items-center gap-1.5"
                        // 하위 항목의 깊이만큼 들인다(2b-2). 토글이 없는 행도 같은 폭을 비워 제목이 줄을 맞춘다.
                        style={subItems === null ? undefined : { paddingLeft: (depthOf.get(row.id) ?? 0) * 20 }}
                      >
                        {selectable && (
                          // 행 고르기(MR-1) — 마우스를 올린 행 · 고른 행이 하나라도 있으면 모든 행 · 터치는 늘. 키보드는 칸을 고르고 Shift+Space.
                          // 칸 고르기 · 글자 고르기로 번지지 않게 누르기를 막는다(편집 중인 칸의 포커스도 그대로)
                          <RowCheck
                            testId="db-row-check"
                            title={row.title}
                            tabIndex={-1}
                            checked={selection.ids.has(row.id)}
                            onPick={(range) => (range ? selectionStore.range(row.id) : selectionStore.toggle(row.id))}
                            className={`group-hover/row:opacity-100 ${selection.ids.size > 0 ? '' : 'opacity-0'}`}
                          />
                        )}
                        {canReorder && !heldOutside(row.id) && (
                          // 끌기 손잡이(10n-60) — 마우스를 올리면 선다. 키보드는 칸을 고르고 Alt+↑ · Alt+↓(표의 onKeyDown). 칸 고르기로 번지지 않게 막는다.
                          // 글리프는 CSS 로 그린다("열기" 와 같다) — 칸의 글자(textContent)에 섞이지 않게.
                          <button
                            type="button"
                            data-testid="db-row-grip"
                            aria-label={`${row.title || '제목 없음'} 끌어서 옮기기`}
                            title="끌어서 옮기기 · 칸을 고르고 Alt+↑ · Alt+↓"
                            tabIndex={-1}
                            data-row-menu-trigger=""
                            aria-haspopup="menu"
                            aria-expanded={rowMenu?.rowId === row.id}
                            onMouseDown={(e) => e.stopPropagation()}
                            // 메뉴를 닫고 포커스를 이 단추로 돌려줄 때(Esc) 칸이 따라 골라지며 포커스를 가져가지 않게(`onCellFocus`)
                            onFocus={(e) => e.stopPropagation()}
                            onPointerDown={(e) => onGripPointerDown(e, row.id)}
                            // 끌지 않고 눌렀다 놓으면 행 메뉴(RW-1) — 끌기였으면(4px 를 넘었다) 열지 않는다
                            onClick={(e) => {
                              if (gripDragged.current) {
                                gripDragged.current = false
                                return
                              }
                              toggleRowMenuFrom(row.id, e.currentTarget)
                            }}
                            className="-ml-1 w-3 shrink-0 cursor-grab touch-none text-xs leading-none text-neutral-400 opacity-0 after:content-['⋮⋮'] hover:text-neutral-700 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:hover:text-neutral-200"
                          />
                        )}
                        {!isRecord && !(canReorder && !heldOutside(row.id)) && (
                          // 손잡이가 없는 뷰(정렬 · 볼 수만 있는 사람 · 행을 고칠 수 없는 사람의 하위 항목 트리)의 행 메뉴 단추(RW-1) — 손잡이와 같은 자리 · 같은 모양이고 끌지 못한다
                          <button
                            type="button"
                            data-testid="db-row-menu-trigger"
                            data-row-menu-trigger=""
                            aria-label={`${row.title || '제목 없음'} 행 메뉴`}
                            aria-haspopup="menu"
                            aria-expanded={rowMenu?.rowId === row.id}
                            tabIndex={-1}
                            onMouseDown={(e) => e.stopPropagation()}
                            onFocus={(e) => e.stopPropagation()}
                            onClick={(e) => toggleRowMenuFrom(row.id, e.currentTarget)}
                            className="-ml-1 w-3 shrink-0 text-xs leading-none text-neutral-400 opacity-0 after:content-['⋮⋮'] hover:text-neutral-700 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:hover:text-neutral-200"
                          />
                        )}
                        {subItems !== null &&
                          // 맞춤 표시가 있는 행(H-1 · P-1)은 아래에 맞은 행이 있을 때만 — 자식이 있어도 맞은 것이 없으면 펼 것이 없다
                          ((treeHits.has(row.id) ? treeHits.get(row.id)?.below === true : childCount(row) > 0) || expanded.has(row.id) ? (
                            <button
                              type="button"
                              data-testid="db-subitem-toggle"
                              aria-label={`${row.title || '제목 없음'} 하위 항목 ${expanded.has(row.id) ? '접기' : '펼치기'}`}
                              aria-expanded={expanded.has(row.id)}
                              disabled={loadingChildren !== null}
                              tabIndex={-1}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={() => void toggleSubItems(row.id)}
                              className="w-4 shrink-0 text-xs text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                            >
                              {expanded.has(row.id) ? '▾' : '▸'}
                            </button>
                          ) : (
                            <span aria-hidden className="w-4 shrink-0" />
                          ))}
                        {outside.has(row.id) && (
                          <span
                            data-testid="db-row-outside"
                            title="고친 뒤 이 뷰의 조건에 맞지 않습니다 — 새로 열면 빠집니다"
                            className="shrink-0 rounded bg-amber-50 px-1 text-[10px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                          >
                            조건 밖
                          </span>
                        )}
                        <span className="flex min-w-0 flex-1 items-center gap-1.5" data-testid="db-row-title">
                          <PageIconView icon={row.icon} fallback />
                          <span className="min-w-0 flex-1">{content}</span>
                          {row.locked === true && <RowLockMark />}
                        </span>
                        {isContextRow(row.id) && (
                          // 맥락 행(H-1 · P-1) — 회색은 눈으로만 보인다. 읽는 사람에게는 말로(제목 칸의 글자에는 섞지 않는다)
                          <span className="sr-only" data-testid="db-row-context">
                            조건에 맞지 않는 상위 항목
                          </span>
                        )}
                        {subItems !== null && !searchTree && access.canCreateRows && (
                          // 하위 항목 `+`(2b-2b) — 마우스를 올리면 "열기" 옆에 선다. 칸을 고르는 누르기로 번지지 않게 막는다.
                          <button
                            type="button"
                            data-testid="db-subitem-add"
                            aria-label={`${row.title || '제목 없음'} 밑에 하위 항목 추가`}
                            tabIndex={-1}
                            disabled={addingRow}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={() => void addSubItem(row.id)}
                            className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
                          >
                            ＋
                          </button>
                        )}
                        <Link
                          href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                          scroll={false}
                          data-testid="db-row-open"
                          aria-label={`${row.title || '제목 없음'} 열기`}
                          tabIndex={-1}
                          onMouseDown={(e) => e.stopPropagation()}
                          className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 after:content-['열기'] hover:bg-neutral-50 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
                        />
                      </span>
                    ) : column.type === 'date' && cell.kind === 'cell' ? (
                      // 날짜 칸의 종(4c-3) — 리마인더가 있으면 늘 · 없으면 고칠 수 있는 사람에게 마우스를 올리면 선다(`reminder-bell.tsx`).
                      // AI 자동 채우기(AF-3)면 값 옆에 ✦ · "AI 로 채우기"(종 앞)
                      <span className="group/date flex min-w-0 items-center gap-1">
                        <span className="min-w-0 flex-1 truncate">{autofilled}</span>
                        <ReminderBell
                          workspaceId={workspaceId}
                          rowId={row.id}
                          propertyId={column.propertyId}
                          propertyName={column.name}
                          start={dateStartOf(cell.value)}
                          reminder={reminders[row.id]?.[column.propertyId] ?? null}
                          canEdit={access.canEditContent}
                          align={isList ? 'right' : 'left'}
                          onChange={(next) => putReminder(row.id, column.propertyId, next)}
                        />
                      </span>
                    ) : (
                      autofilled
                    )
                  return (
                    <td
                      key={column.propertyId}
                      ref={(el) => {
                        if (el) cellRefs.current.set(keyOf(at), el)
                        else cellRefs.current.delete(keyOf(at))
                      }}
                      role="gridcell"
                      tabIndex={focusTarget !== null && samePos(focusTarget, at) ? 0 : -1}
                      aria-selected={cells?.has(r, c) || isSelected}
                      data-range={cells?.has(r, c) || undefined}
                      // rollup · 고유 ID 는 누구에게나 읽기 전용이다 — 값을 사람이 쓰지 않는다.
                      aria-readonly={!access.canEditContent || readOnlyCell || row.locked === true || undefined}
                      data-cell={keyOf(at)}
                      data-property-id={column.propertyId}
                      data-editing={isEditing || undefined}
                      // 남이 바꾼 칸(RT-4 ⑳) — 칠한 차례. 바탕은 아래 클래스 · 흐리기는 효과가 한다
                      data-remote-changed={remoteCells.get(`${row.id}/${column.propertyId}`)}
                      data-cell-color={isGrid ? rowColors[row.id]?.cells?.[column.propertyId] : undefined}
                      data-collapsed={collapsed || undefined}
                      // 목록의 배지(제목이 아닌 칸) — 넘침 맞추기가 잰다(LV-1)
                      data-list-badge={isList && column.type !== 'title' ? '' : undefined}
                      data-frozen={isGrid && frozenAt !== null && c < frozenAt.length ? 'true' : undefined}
                      style={isGrid ? frozenStyle(c) : undefined}
                      // 줄바꿈(CW-1) — 표 그리드의 켠 컬럼만. 칸이 자르던 글(`truncate`)을 펼쳐 행 높이가 는다
                      data-wrap={isGrid && column.wrap ? 'true' : undefined}
                      title={isList && column.type !== 'title' ? column.name : undefined}
                      // 레코드(행 페이지 · 피크)는 머리가 없다 — 칸이 설명을 함께 읽는다(DD-1)
                      aria-describedby={isRecord ? describedBy(column) : undefined}
                      onMouseDown={(e) => onCellMouseDown(at, e)}
                      onFocus={() => onCellFocus(at)}
                      onBlur={(e) => onCellBlur(at, e)}
                      className={
                        isList
                          ? `h-9 items-center rounded px-1.5 outline-none ${
                              // 넘쳐 숨긴 배지(LV-1) — `display:none` 이 아니라 흐름 밖 · 안 보임: 폭을 계속 잴 수 있다. 인쇄에는 그대로 선다.
                              column.type !== 'title' && !isSelected && listHidden.get(row.id)?.includes(column.propertyId)
                                ? 'invisible absolute left-0 top-0 pointer-events-none print:visible print:static print:pointer-events-auto'
                                : 'relative'
                            } ${collapsed ? 'hidden' : 'flex'} ${
                              column.type === 'title' ? 'min-w-0 flex-1' : 'max-w-[16rem] flex-none'
                            } ${isEditing && column.type !== 'title' ? 'min-w-[11rem]' : ''} ${
                              isSelected ? 'shadow-[inset_0_0_0_2px_theme(colors.blue.500)]' : ''
                            } ${REMOTE_CELL}`
                          : isRecordRow
                            ? `flex ${isRecordModule ? 'w-full' : 'w-44 flex-none'} flex-col rounded outline-none ${
                                isSelected ? 'shadow-[inset_0_0_0_2px_theme(colors.blue.500)]' : ''
                              }`
                          : isRecord
                            ? `flex min-h-9 items-start gap-2 rounded outline-none ${
                                isSelected ? 'shadow-[inset_0_0_0_2px_theme(colors.blue.500)]' : ''
                              }`
                            // 칸 — 디자인-6a(노션 실측: 오른쪽 · 아래 선만 · 옅은 따뜻한 회색 · 줄 37px — 겹친 선(border-collapse)은 칸 높이에 든다)
                            : `${frozenClass(c, isEditing ? 'z-30' : 'z-[2] has-[>[data-fill]]:z-[3]')} h-[37px] border-b border-r border-[rgba(42,28,0,0.07)] px-2 align-middle outline-none dark:border-[rgba(255,255,243,0.082)] ${
                                isSelected ? 'shadow-[inset_0_0_0_2px_theme(colors.blue.500)]' : ''
                              } ${REMOTE_CELL} ${column.wrap ? `py-1 ${WRAP_CELL}` : CLIP_CELL}`
                      }
                    >
                      {/*
                        `record` 는 속성 이름을 **칸 안 왼쪽**에 세운다(머리 행이 없는 모양이다). 값은 `relative` 한
                        칸 안에 따로 감싼다 — 편집칸은 `absolute inset-0` 이라 그 자리를 정확히 덮어야 한다.
                      */}
                      {isRecord && (
                        <span
                          className={`flex items-center gap-1.5 truncate px-1 text-xs text-neutral-500 ${isRecordRow ? 'pt-1' : 'h-9 w-40 flex-none'}`}
                        >
                          {props.showPropertyIcons !== false && (
                            <span aria-hidden className="text-neutral-400" data-testid="db-record-icon">
                              {TYPE_ICON[column.type]}
                            </span>
                          )}
                          {column.description === undefined ? column.name : <span className="min-w-0 truncate">{column.name}</span>}
                          {column.description !== undefined && (
                            <PropertyInfo name={column.name} description={column.description} describedId={describedBy(column)!} />
                          )}
                          <span className="sr-only"> ({TYPE_LABEL[column.type]})</span>
                        </span>
                      )}
                      <CellSlot active={isRecord}>
                      {isEditing && cell.kind === 'cell' && hasOptionRegistry(cell.column.type) ? (
                        <>
                          {display}
                          <SelectEditorLazy
                            options={column.options}
                            currentId={optionIdOf(cell.value)}
                            // 다중 선택(PT-1) — 고른 옵션 전부 · 고르개는 여러 개를 고르며 열린 채다
                            {...(cell.value.type === 'multi_select' ? { currentIds: cell.value.multi_select.map((o) => o.id) } : {})}
                            isStatus={column.type === 'status'}
                            defaultOptionId={column.defaultOptionId ?? null}
                            // List 의 속성은 오른쪽에 붙어 있다 — 왼쪽 기준으로 열면 화면 밖으로 나간다.
                            align={isList ? 'right' : 'left'}
                            canCreate={access.canEditStructure}
                            {...(access.canEditStructure ? { edit: optionEditFor(cell.column) } : {})}
                            onPick={(optionId) =>
                              cell.value.type === 'multi_select' && optionId !== null ? pickMulti(at, optionId) : pickOption(at, optionId)
                            }
                            onCreate={(name, group) => void createOption(at, name, group)}
                          />
                        </>
                      ) : isEditing && cell.kind === 'cell' && cell.value.type === 'files' ? (
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <FilesEditorLazy
                            workspaceId={workspaceId}
                            current={cell.value.files}
                            align={isList ? 'right' : 'left'}
                            onChange={(next) => setFiles(at, next)}
                          />
                        </>
                      ) : isEditing && cell.kind === 'cell' && cell.value.type === 'place' ? (
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <PlaceEditorLazy
                            // 칸이 바뀌면 새로 마운트한다 — 찾은 결과는 한 칸의 것이다
                            key={`${row.id}:${column.propertyId}`}
                            workspaceId={workspaceId}
                            current={cell.value.place.name === '' ? null : cell.value.place}
                            align={isList ? 'right' : 'left'}
                            onChange={(next) => setPlace(at, next)}
                          />
                        </>
                      ) : isEditing && cell.kind === 'cell' && cell.value.type === 'people' ? (
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <PeopleEditor
                            workspaceId={workspaceId}
                            current={cell.value.people.map((p) => p.id)}
                            names={peopleNames}
                            align={isList ? 'right' : 'left'}
                            onChange={(ids, known) => setPeople(at, ids, known)}
                          />
                        </>
                      ) : isEditing && cell.kind === 'verification' ? (
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <VerificationPickerLazy
                            workspaceId={workspaceId}
                            rowId={row.id}
                            propertyId={column.propertyId}
                            cell={cell.value}
                            names={peopleNames}
                            align={isList ? 'right' : 'left'}
                            onChanged={(next, known) => putVerification(row.id, column.propertyId, next, known)}
                            onClose={() => setMode({ kind: 'selected', at })}
                          />
                        </>
                      ) : isEditing && cell.kind === 'relation' ? (
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <RelationEditorLazy
                            // 칸이 바뀌면 새로 마운트한다 — 편집기는 열 때 한 번 읽는다.
                            key={`${row.id}:${column.propertyId}`}
                            workspaceId={workspaceId}
                            rowId={row.id}
                            propertyId={column.propertyId}
                            propertyName={column.name}
                            limit={cell.column.relation.limit}
                            align={isList ? 'right' : 'left'}
                            onChange={(next, known, knownIcons) => onRelationChange(next, known, knownIcons, column.propertyId)}
                            onDone={() => setMode({ kind: 'selected', at })}
                          />
                        </>
                      ) : isEditing && column.type === 'rich_text' && LoadedCellTextarea !== null ? (
                        // 글 칸은 여러 줄이다(ML-1) — 값은 안 보이게 남겨 줄 높이를 지키고 그 위를 덮는다
                        <>
                          <div aria-hidden className={`invisible ${isList ? 'min-w-0 flex-1' : 'min-w-0'}`}>{display}</div>
                          <LoadedCellTextarea ref={editorRef as Ref<HTMLTextAreaElement>} value={draft} onChange={setDraft} label={`${column.name} 편집`} />
                        </>
                      ) : isEditing && cell.kind === 'cell' && cell.value.type === 'date' && LoadedDatePicker !== null ? (
                        // 날짜 고르개(DE-1) — 칸의 글은 남고 팝오버가 곁에 선다
                        <>
                          {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
                          <LoadedDatePicker
                            key={`${row.id}:${column.propertyId}`}
                            value={cell.value.date}
                            label={column.name}
                            align={isList ? 'right' : 'left'}
                            inputRef={editorRef as Ref<HTMLInputElement>}
                            handle={dateEditor}
                            onClose={(save) => {
                              if (!save) setError(null)
                              else if (!commitEdit(at)) return
                              setMode({ kind: 'selected', at })
                            }}
                          />
                        </>
                      ) : isEditing ? (
                        <>
                          <input
                            ref={editorRef as Ref<HTMLInputElement>}
                            type="text"
                            inputMode={column.type === 'number' ? 'decimal' : undefined}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            aria-label={`${column.name} 편집`}
                            data-testid="db-cell-input"
                            autoComplete="off"
                            {...percentInputProps(column.numberFormat)}
                            className={`absolute inset-0 h-full w-full bg-white px-2 outline-none dark:bg-neutral-950 ${
                              column.type === 'number' ? 'text-right tabular-nums' : ''
                            }`}
                          />
                          {column.numberFormat === 'percent' && <PercentHint />}
                        </>
                      ) : isList ? (
                        // 칸이 flex 라 안쪽 글자가 줄어들 수 있어야 말줄임이 된다.
                        <div className="min-w-0 flex-1">{display}</div>
                      ) : (
                        display
                      )}
                      </CellSlot>
                      {cells?.grip(r, c)}
                    </td>
                  )
                })}
                {isList && (listHidden.get(row.id)?.length ?? 0) > 0 && (
                  // `+N`(LV-1) — 넘쳐 숨은 배지의 수. 격자 칸이 아니다(키보드 이동 밖) · 누르면 모든 속성이 보이는 side peek 을 연다.
                  <td role="presentation" className="flex-none print:hidden">
                    <Link
                      href={rowOpenHref(workspaceId, row.id, props.peekBase ?? null)}
                      scroll={false}
                      data-testid="db-list-more"
                      tabIndex={-1}
                      title={(listHidden.get(row.id) ?? []).map((id) => columns.find((col) => col.propertyId === id)?.name ?? '').join(' · ')}
                      aria-label={`${row.title || '제목 없음'}: 숨은 속성 ${(listHidden.get(row.id) ?? []).length}개 — 열어서 보기`}
                      className="inline-flex h-6 w-11 items-center justify-center rounded border border-neutral-200 text-xs text-neutral-500 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    >
                      +{listHidden.get(row.id)?.length}
                    </Link>
                  </td>
                )}
                {access.canEditStructure && isGrid && (
                  <td aria-hidden className="border-b border-[rgba(42,28,0,0.07)] dark:border-[rgba(255,255,243,0.082)]" />
                )}
              </tr>
            ))}
          </tbody>
          {/* 열 집계(2d-2 · F-04-16) — 표 모양에서만. 마우스를 올리면 계산이 없는 칸에 "계산"이 보인다. */}
          {/* 그룹 덩이(G-2d ⑨)에서는 그 그룹의 행 전부의 값이다 — 뷰 전체의 값을 두면 그 그룹의 값으로 읽힌다 */}
          {isGrid && (
            <tfoot className="group/calc" data-testid="db-calc-row">
              <tr>
                {columns.map((column, c) => (
                  <td
                    key={column.propertyId}
                    data-testid="db-calc-cell"
                    data-property-id={column.propertyId}
                    data-frozen={frozenAt !== null && c < frozenAt.length ? 'true' : undefined}
                    style={frozenStyle(c)}
                    className={`${frozenAt !== null && c < frozenAt.length ? frozenClass(c, 'z-[2]') : ''} px-1 py-0.5 align-top`}
                  >
                    {chrome !== null && <chrome.CalculationCell
                      type={column.type}
                      calculation={column.calculation ?? null}
                      result={calculations?.[column.propertyId]}
                      numberFormat={column.numberFormat}
                      // 열 집계는 뷰의 것이다(`view_property.calculation`) — 그릇의 권한(N-2)
                      canEdit={viewAccess.canEditStructure}
                      onPick={async (calculation) =>
                        afterStructure(await api.setColumnCalculation(workspaceId, viewId, column.propertyId, calculation))
                      }
                    />}
                  </td>
                ))}
                {access.canEditStructure && <td aria-hidden />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {cells?.node}
      {/* F-04-01 · F-04-02: 행이 0개여도 헤더 · 빈 상태 · "+ 새로 만들기"는 남는다. 검색 중이면 "맞는 행이 없다"와 지우기(2e-2). */}
      {rows.length === 0 &&
        (props.search ? (
          <SearchEmpty search={props.search} />
        ) : (
          <p className="px-2 text-sm text-neutral-400" data-testid="db-empty">
            아직 행이 없습니다.
          </p>
        ))}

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
      {trashed !== null && !isRecord && <RowTrashedNotice title={trashed.title} busy={undoing} onUndo={() => void undoTrash()} onDismiss={() => setTrashed(null)} />}
      {/* 고른 행의 막대(MR-1) — 그룹 덩이면 바깥(`grouped-rows.tsx`)에 하나 */}
      {selectable && !sharedBar && (
        <RowBulkHost
          // 목록에는 머리의 상자가 없다 — "불러온 것 모두"는 막대가 맡는다(MR-2)
          selectAll={isList}
          store={selectionStore}
          workspaceId={workspaceId}
          dataSourceId={dataSourceId}
          columns={columns}
          canCreateRows={access.canCreateRows}
          canEditContent={access.canEditContent}
          names={peopleNames}
        />
      )}
      {/*
        행 메뉴(RW-1 · 정본 [보강 RW-1]) — 몸은 처음 열 때 받는다. 그 행이 사라졌거나(휴지통 · 남이 지웠다 · 뷰 밖) 열릴 때의 자리에 더는 없으면(차례가
        바뀌었다 — 남의 행 추가 · 옮기기) 그리지 않는다: 층이 가리키던 줄을 잃었다. 표 밖(`<table>` 의 바깥)에 둬서 메뉴 안의 키가 표의 키 규칙을 타지 않는다.
      */}
      {rowMenu !== null && !isRecord && rows[rowMenu.index]?.id === rowMenu.rowId && (
        <RowMenuAtLazy
          x={rowMenu.x}
          y={rowMenu.y}
          title={rows[rowMenu.index]!.title}
          items={rowMenuItems({
            canCreateRows: access.canCreateRows,
            canEditContent: access.canEditContent,
            peekAvailable: props.peekBase != null,
            canInsert: canReorder && access.canCreateRows && !heldOutside(rowMenu.rowId),
          })}
          onInsert={(side) => void putRowAt(rowMenu.rowId, side)}
          fullHref={rowOpenHref(workspaceId, rowMenu.rowId, null)}
          peekHref={props.peekBase == null ? null : rowOpenHref(workspaceId, rowMenu.rowId, props.peekBase)}
          onCloseWith={closeRowMenu}
          onDuplicate={() => void putRowAt(rowMenu.rowId)}
          onTrash={() => void trashRowAt(rowMenu.rowId)}
          onNotice={setNotice}
          onError={setError}
        />
      )}
      {/* 남이 바꾼 칸의 한 줄 요약(RT-4 ⑳ ⓒ) — 칸마다 알리지 않는다. 늘 두어야 바뀐 글을 읽는다(붙는 순간의 글은 읽지 않는 낭독기가 있다) */}
      {variant !== 'record' && (
        <p role="status" className="sr-only" data-testid="db-remote-summary">
          {remoteSummary}
        </p>
      )}

      {/*
        `record` 에는 꼬리줄이 **없다** — 행이 하나뿐이고 그것이 화면의 주제다(템플릿). "+ 새로 만들기"는 그 표에
        새 **행**을 만드는 버튼이라 여기 있으면 안 되고, "더 보기" · 개수도 말할 것이 없다. 감추지 않고 그리지
        않는다 — F-04-01 의 *"비활성 표시보다 미노출이 안전"* 과 같은 규칙이다.
      */}
      {!isRecord && (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {access.canCreateRows && chrome !== null && (
          <chrome.NewRowMenu
            workspaceId={workspaceId}
            viewId={viewId}
            dataSourceId={dataSourceId}
            defaultTemplate={defaultTemplate}
            // 기본 템플릿은 뷰의 것이다(`view.default_template_page_id`) — 그릇의 권한(N-2) · 고르는 것은 원본의 목록을 읽는 일
            canSetDefault={canSetDefaultOf(viewAccess)}
            canPickTemplate={access.canViewAllRows}
            // 반복(RP-2)은 원본 표의 일이다 — 템플릿을 고치고(구조) 회차가 행을 만든다. 서버가 다시 묻는다
            canSetRepeat={access.canEditStructure && access.canCreateRows}
            busy={addingRow}
            onCreate={(templateId) => void addRow(templateId)}
            onDefaultChange={setDefaultTemplate}
            label={addingRow ? '만드는 중…' : newRowLabel(defaultTemplate)}
            testId="db-add-row"
          />
        )}

        {hasMore && !reachedCap && (
          <button
            type="button"
            data-testid="db-load-more"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className="rounded-md border border-neutral-300 px-3 py-1 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {loadingMore ? '불러오는 중…' : '더 보기'}
          </button>
        )}

        {hasMore && reachedCap && (
          <p className="text-neutral-500">
            한 번에 볼 수 있는 행은 {MAX_QUERY_PAGINATION.toLocaleString('ko-KR')}개까지입니다. 필터로 좁혀 보세요.
          </p>
        )}

        <span className="ml-auto text-xs text-neutral-400" data-testid="db-row-count">
          {hasMore ? `${rows.length}개 불러옴 · 더 있음` : `${rows.length}개`}
        </span>
      </div>
      )}
    </section>
  )
}

/** 날짜 칸 값의 시작 — 비었거나 날짜가 아니면 null(리마인더를 걸 수 없다). */
function dateStartOf(value: unknown): string | null {
  const date = (value as { type?: unknown; date?: { start?: unknown } | null } | null)?.date
  return value !== null && typeof value === 'object' && (value as { type?: unknown }).type === 'date' && typeof date?.start === 'string'
    ? date.start
    : null
}
