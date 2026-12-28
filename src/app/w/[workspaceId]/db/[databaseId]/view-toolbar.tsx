'use client'

/**
 * 뷰 도구줄 — 필터 · 정렬 · 속성 (F-04-09 · F-04-10 · F-04-12)
 *
 * 규칙은 `filter-draft.ts` 에 있다. 이 파일은 패널을 그리고 저장을 부른다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 뷰 설정은 공유 상태다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 저장하면 같은 뷰를 연 모두의 행 집합이 바뀐다(F-03-17). 그래서 고치는 컨트롤은
 * `edit_structure` 가 있을 때만 그리고, 없는 사람에게도 **걸려 있는 조건은 칩으로
 * 보여준다** — 행이 왜 적게 보이는지 알 수 없는 표가 가장 나쁘다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 저장한 뒤 표를 새로 그린다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 필터 · 정렬이 바뀌면 이미 불러온 행과 커서가 전부 무효다(F-04-15: "필터 변경 →
 * 기존 커서 폐기, 재쿼리"). 서버 렌더를 다시 받고, 표는 필터·정렬을 담은 key 로
 * 새로 마운트된다(`page.tsx`). 이어 붙이면 옛 순서의 행과 새 순서의 행이 섞인다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 패널이 열려 있는 동안은 초안이 진실이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 열 때 서버 값을 복사하고, 그 뒤로는 초안을 고쳐 저장한다. 저장 뒤에 오는 서버
 * 렌더로 초안을 덮어쓰면 아직 값을 넣지 않은(그래서 저장되지 않은) 규칙이 사라진다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 본문 안의 표에도 그대로 선다 (IB-3 · 정본 §3.5 [보강 IB-1])
 * ──────────────────────────────────────────────────────────────────────
 *
 * 넘기는 값은 데이터베이스 화면과 같은 함수(`inline-screen.ts` 의 `toolbarJson`)가 정하고, "새로 그린다"는 그 표의 묶음만 다시 읽는 일이다
 * (`screen-router.ts`). 그 자리가 더 주는 것은 둘이다 — 제안 모드의 `readOnly` 와, 펴면서 열 패널(`initialPanel`).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useScreenRouter as useRouter } from './screen-router'

import { draftOf, parseDraft } from '@/lib/database/cell-format'
import { MAX_SORT_KEYS, isStatusGroupOperator, type FilterNode, type SortKey } from '@/lib/database/filter'
import {
  addSort,
  describeFilterChips,
  describeRule,
  moveSort,
  readDraft,
  type RowTitleMap,
} from '@/lib/database/filter-draft'
import type { GroupBy } from '@/lib/database/group'
import type { ToolsPanel } from '@/lib/database/inline-tools'
import { useFilterRequest, type FilterRequest } from './column-signals'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import type { FilterableType } from '@/lib/database/filter'
import { STATUS_GROUP_KINDS, STATUS_GROUP_LABEL, isGroupableType, isMvpPropertyType } from '@/lib/database/property-types'
import {
  CALCULATION_LABEL,
  calculationsFor,
  canCalculate,
  defaultCalculationFor,
  type Calculation,
} from '@/lib/database/calculations'
import { parseUniqueIdQuery } from '@/lib/database/unique-id-format'
import { filterColumnsOf, isSortable, subItemPairOf, type FilterableColumn, type ViewColumn } from '@/lib/database/view-columns'
import { announceColumnWraps, onColumnWraps, withWraps, wrapAllState, wrapsOf, type ColumnWraps } from '@/lib/database/column-wraps'
import { setColumnVisible, setNumberFormat, updateView, type ApiResult } from './table-api'
import { disableSubItems, enableSubItems, publishPersonalView, resetPersonalView, setDependencies, setShowAs, setColumnDateLook, setPersonalView } from './table-api-panels'
import { DateFormatPickerLazy, NumberFormatPickerLazy, ShowAsPickerLazy } from './editors-lazy'
import type { NumberFormat } from '@/lib/database/number-format'
import type { DateLook } from '@/lib/database/date-look'
import { gaugeChoice, numberFormatChoice, takesDateLook } from '@/lib/database/derived-format'
import type { ShowAs } from '@/lib/database/gauge'
import type { RollupPage } from '@/lib/database/rollup-functions'
import { TYPE_ICON, type PeopleNames } from './cell-view'
import { BucketControls, FIELD, Popover, SubGroupDetail } from './group-controls'
import { PeopleValue } from './people-value'
import { RelationValue } from './relation-value'
import { ViewSearch } from './view-search-box'
import { GALLERY_ASPECTS, GALLERY_COVERS, GALLERY_SIZES, type GalleryLayout } from '@/lib/database/gallery'
import { OPEN_PAGES_IN, openPagesInLabel, type OpenPagesIn } from '@/lib/database/open-pages'
import {
  SUB_ITEM_DISPLAYS,
  cardDisplayHint,
  SUB_ITEM_FILTER_SCOPES,
  subItemDisplayLabel,
  subItemFilterScopeLabel,
  subItemScopeCaption,
  subItemScopeHintFor,
  type SubItemDisplay,
  type SubItemFilterScope,
} from '@/lib/database/sub-item-scope'
import type { CalendarLayoutPatch, ViewCalendarLayout } from '@/lib/database/calendar'
import { useViewerWeekStartSetting } from '@/lib/settings/viewer-locale-client'
import { FOLLOW_WEEK_START, followWeekStartLabel } from '@/lib/settings/week-start'
import type { ChartLayout } from '@/lib/database/chart'
import type { MapLayout } from '@/lib/database/map'
import type { RowColorRule } from '@/lib/database/row-color-rules'

// 차트 패널의 내용은 "차트" 단추를 누를 때에야 읽는다(CH-6 · 번들 예산)
const ChartPanel = dynamic(() => import('./chart-panel'))
// 필터 패널(트리 편집 · FG-1)도 같다 — 규칙 · 그룹 편집의 JS 를 처음 받는 몫에서 뺀다
const FilterPanel = dynamic(() => import('./filter-panel'))
// 지도 패널도 같다(MP-2)
const MapPanel = dynamic(() => import('./map-panel'))
// 지운 속성 목록도 속성 패널이 설 때에야 읽는다(PR-1)
const DeletedProperties = dynamic(() => import('./deleted-properties'))
// 조건부 색 패널(RC-1)은 눌러서 연다 — 받는 동안에도 다른 것을 만질 수 있게 경계를 세운다(`ssr: false`)
const RowColorPanel = dynamic(() => import('./row-color-panel'), { ssr: false })

type Panel = 'filter' | 'sort' | 'properties' | 'group' | 'gallery' | 'calendar' | 'chart' | 'map' | 'open' | 'colors'

/** 지도의 설정(MP-2) — 지도 뷰이고 구조를 고칠 수 있는 사람에게만 온다. `effectiveMapBy` 는 지도가 실제로 쓰는 장소 속성이다. */
export type MapSettings = {
  readonly layout: MapLayout
  readonly effectiveMapBy: string | null
}

/**
 * 보드의 그룹 설정(보드 4b조각). 보드 뷰일 때만 온다 — "그룹" 버튼과 패널이 그때만 그려진다.
 *
 * `groups` 는 서버가 읽은 그룹 전부(숨긴 것 포함 · 카운트)다. 패널은 초안을 두지 않는다 — 고르는 즉시 저장하고 서버
 * 렌더를 다시 받는다(보드가 `groupBy` 를 담은 key 로 새로 마운트된다).
 */
export type BoardSettings = {
  /** 그룹을 없앨 수 있다 — 표 · 목록(G-1). 보드는 늘 묶는다(`group_required`). */
  readonly allowNone?: boolean
  readonly groupBy: GroupBy | null
  readonly groups: readonly {
    readonly key: string
    readonly label: string
    readonly count: number
    readonly hidden: boolean
  }[]
  /** 하위 그룹(B-4c · 보드에서만) — 지금 설정 · 가로줄들(이름 · 행 수 · 숨김). 없으면 패널에 "하위 그룹" 칸이 서지 않는다. */
  readonly sub?: {
    readonly subGroupBy: GroupBy | null
    readonly lanes: readonly { readonly key: string; readonly label: string; readonly count: number; readonly hidden: boolean }[]
  }
}

/**
 * 차트의 설정(CH-2 · 정본 [보강 CH-2] ⑤). 차트 뷰이고 구조를 고칠 수 있는 사람에게만 온다 — "차트" 단추와 패널이 그때만 그려진다.
 * `groups` 는 서버가 읽은 그룹 전부(숨긴 것 포함)다. 고르는 즉시 저장하고 서버 렌더를 다시 받는다.
 */
export type ChartSettings = {
  readonly layout: ChartLayout
  readonly groupBy: GroupBy | null
  /** 쌓기(CH-5) — 저장된 하위 그룹. */
  readonly subGroupBy: GroupBy | null
  /** 쌓기의 하위 그룹들(CH-6) — 이름 · 칸 수 · 숨김. 쌓지 않으면 비어 있다. */
  readonly stackGroups: readonly { readonly key: string; readonly label: string; readonly count: number; readonly hidden: boolean }[]
  readonly groups: readonly { readonly key: string; readonly label: string; readonly count: number; readonly hidden: boolean }[]
}

export function ViewToolbar({
  workspaceId,
  viewId,
  dataSourceId,
  columns,
  filter,
  sorts,
  catalog,
  canEdit,
  canEditStructure = canEdit,
  board,
  search,
  gallery,
  calendar,
  chart,
  map,
  personal,
  peopleNames = {},
  rowTitles = {},
  openPagesIn,
  rowColors,
  subItemFilterScope,
  subItemDisplay = 'nested',
  subItemCardView = false,
  tableView = false,
  rollupColumns = {},
  readOnly = false,
  initialPanel = null,
}: {
  workspaceId: string
  viewId: string
  /** 이 뷰가 보는 데이터 소스 — 하위 항목 켜기 · 끄기(2b-2)가 그것의 설정이다. */
  dataSourceId: string
  /** 숨긴 컬럼도 포함한 뷰의 컬럼 전부. 숨긴 컬럼으로도 거르고 정렬할 수 있다. */
  columns: ViewColumn[]
  filter: FilterNode | null
  /** 지워진 속성의 키를 뺀 정렬(`liveSorts`). */
  sorts: SortKey[]
  catalog: OperatorCatalogEntry[]
  /** 이 뷰의 설정(필터 · 정렬 · 그룹 · 속성 보이기 · 카드 · 달력 · 차트 · 지도 · 열기)을 고칠 수 있나 — 내 나만 보는 뷰는 볼 수 있으면 열린다(OV-2). */
  canEdit: boolean
  /** 모두에게 닿는 표의 구조(하위 항목 켜기 · 종속 관계 · 지운 속성 되살리기)를 고칠 수 있나(OV-2) — 없으면 `canEdit` 과 같다(공유 뷰는 둘이 같다). */
  canEditStructure?: boolean
  /** 롤업의 상태(DF-2) — "속성" 패널이 숫자 · 날짜 형식을 세울지 정한다. 롤업이 있는 표에만 온다. */
  rollupColumns?: RollupPage['columns']
  /** 보드 뷰의 그룹 설정. 표에는 없다. */
  board?: BoardSettings
  /** 뷰 검색어(2e-2) — 주소의 `q`. 있으면 검색 칸이 열린 채로 선다. */
  search?: string | null
  /** 갤러리 뷰의 레이아웃(2f-2). 갤러리일 때만 온다 — "카드" 버튼과 패널이 그때만 그려진다. */
  gallery?: GalleryLayout
  /** 캘린더 뷰의 레이아웃(2g-2). 캘린더일 때만 온다 — "달력" 버튼과 패널이 그때만 그려진다. */
  calendar?: ViewCalendarLayout
  /** 차트 뷰의 설정(CH-2). 차트이고 구조를 고칠 수 있을 때만 온다 — "차트" 단추와 패널이 그때만 그려진다. */
  chart?: ChartSettings
  /** 지도 뷰의 설정(MP-2). 지도이고 구조를 고칠 수 있을 때만 온다 — "지도" 단추와 패널이 그때만 그려진다. */
  map?: MapSettings
  /**
   * 이 사람의 개인 필터 · 정렬(2h-2 · F-04-17) — 어느 쪽을 덮어썼는지. 있으면 "나만 보는" 표시와 초기화 · (편집자) 모두에게 저장이 선다.
   * `filter` · `sorts` 로 받는 것은 이미 "실제로 쓰는" 것이다(서버 렌더가 개인 것을 얹었다).
   */
  personal?: { readonly filter: boolean; readonly sorts: boolean } | null
  /**
   * 필터에 든 사람의 이름(6g-2b) — 서버 렌더가 준다(칩이 "떠난 사용자" 로 깜빡이지 않게 · 필터가 바뀌면 refresh 가 다시 준다). 없는 id 는
   * 떠난 사람이다.
   */
  peopleNames?: PeopleNames
  /**
   * 필터에 든 행의 제목(10n-45) — relation "포함" 의 값은 행 id 다. 서버 렌더가 제목 맵(`loadRelationLabels`)으로 준다: `null` 은 볼 수 없는
   * 행 · 키가 없으면 지워진 행.
   */
  rowTitles?: RowTitleMap
  /** 행을 여는 방식(8n-2 · F-02-20) — 행을 그리는 뷰에만 온다(폼은 없다). 구조를 고치는 사람에게 "열기" 단추와 패널이 선다. */
  openPagesIn?: OpenPagesIn
  /** 조건부 색 규칙(RC-1) — 표 · 목록에만 온다. `table` 이면 칸 하나를 칠할 곳으로 고를 수 있다. */
  rowColors?: { readonly rules: readonly RowColorRule[]; readonly table: boolean }
  /**
   * 하위 항목의 표시 범위(P-2 · 정본 §3.5 [보강 P-1]) — 하위 항목을 펴는 표 · 목록에만 온다(보드 · 갤러리 · 캘린더 · 그룹이 걸린 표는 늘
   * 부모만이라 없다). 하위 항목이 켜져 있으면 "속성" 패널의 스위치 밑에 "필터 적용" 고르개가 선다.
   */
  subItemFilterScope?: SubItemFilterScope
  /** 하위 항목의 표시 방식(P-3) — 토글로 중첩 · 평평한 목록. 표시 범위와 함께 온다(평평한 목록이면 범위 고르개가 "포함" 이 된다). */
  subItemDisplay?: SubItemDisplay
  /** 카드 뷰(보드 · 갤러리 · 캘린더 — K-1)인가 — 그러면 "표시" 는 카드 속성 · 평평한 목록이고 범위 고르개가 없다(늘 부모만의 필터). */
  subItemCardView?: boolean
  /** 표 모양의 뷰 — "속성" 패널에 "모든 열 줄바꿈"(WR-1)이 선다. */
  tableView?: boolean
  /**
   * 아무것도 저장하지 않는다(IB-3 · 본문의 제안 모드 — 뷰를 고치는 것은 제안이 될 수 없다). `canEdit` 를 내리는 것으로는 모자라다 — 그러면 필터 ·
   * 정렬이 **나만의 것**으로 저장된다. 걸린 조건의 칩 · 검색 · 잠긴 그룹 패널은 그대로다.
   */
  readOnly?: boolean
  /** 설 때 열어 둘 패널(IB-3) — 본문에서 접혀 있던 도구줄을 안내("숨긴 그룹" …)가 폈을 때. 설 때 한 번만 본다. */
  initialPanel?: ToolsPanel | null
}) {
  const router = useRouter()
  const [panel, setPanel] = useState<Panel | null>(initialPanel)
  // 패널을 연 채 제안 모드를 켰다 — 고치는 패널은 닫는다(끈 뒤에 저절로 다시 열려 포커스를 가져가지 않게 상태째). 그룹은 잠긴 채로 보인다
  if (readOnly && panel !== null && panel !== 'group') setPanel(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 필터 · 정렬은 **거를 수 있는 컬럼만** 받는다(셀 컬럼 + 고유 ID + 수식 — 수식은 결과 타입의 칸 컬럼 모양으로 · 2j-3 + relation —
  // 엣지로 거른다 · 10n-44 · 정렬은 아니다). rollup 은 거를 축이 없다 — 패널에 아예 나오지 않는다.
  const filterColumns = useMemo(() => filterColumnsOf(columns), [columns])
  const types = useMemo(
    () => new Map<string, FilterableType>(filterColumns.map((c) => [c.propertyId, c.type])),
    [filterColumns],
  )
  const read = readDraft(filter)
  const hidden = columns.filter((c) => !c.visible).length
  // 열의 줄바꿈(WR-1) — 열 메뉴 · 동료의 변경은 서버 화면 없이 표에만 먼저 온다. 표가 알려 준 값을 겹쳐 읽고, 서버 화면이 새 값을 주면 버린다
  const [wrapped, setWrapped] = useState<ColumnWraps>({})
  const wrapSignature = JSON.stringify([viewId, wrapsOf(columns)])
  const [seenWraps, setSeenWraps] = useState(wrapSignature)
  if (seenWraps !== wrapSignature) {
    setSeenWraps(wrapSignature)
    setWrapped({})
  }
  useEffect(() => onColumnWraps(viewId, (wraps) => setWrapped((current) => ({ ...current, ...wraps }))), [viewId])
  const shownWraps = withWraps(columns, wrapped)
  const wrapState = wrapAllState(shownWraps)
  /** 모두 켜져 있으면 끄고, 아니면(섞임 포함) 모두 켠다. 표에 먼저 알리고 실패면 되돌린다. */
  const toggleWrapAll = () => {
    const next = wrapState !== true
    const before = wrapsOf(shownWraps)
    const saving = run(() => updateView(workspaceId, viewId, { wrapCells: next }))
    announceColumnWraps(viewId, Object.fromEntries(columns.map((c) => [c.propertyId, next])), saving)
    void saving.then((ok) => {
      if (!ok) announceColumnWraps(viewId, before)
    })
  }
  // 패널에서 방금 고른 사람의 이름 — 저장 뒤 refresh 가 서버의 이름을 주기 전까지 칩이 이것으로 그린다
  const [pickedNames, setPickedNames] = useState<PeopleNames>({})
  const names: PeopleNames = { ...pickedNames, ...peopleNames }
  // 패널에서 방금 고른 행의 제목(10n-45) — 같은 까닭. 서버의 답(볼 수 없음 · 지워짐 포함)이 이긴다
  const [pickedTitles, setPickedTitles] = useState<RowTitleMap>({})
  const titles: RowTitleMap = { ...pickedTitles, ...rowTitles }

  /*
   * 저장은 차례대로(10n-75) — 패널은 고칠 때마다 저장하고 저장하는 동안에도 잠기지 않는다. 앞 저장이 끝나기 전에 다음을 보내면 서버가 받는 차례가
   * 바뀌어 **먼저 보낸 옛 값이 나중에 저장될 수 있다**(관계형 거르기 10n-44 가 전체 판에서 속성을 고른 순간의 "비어 있음" 결과를 8초 동안 보였다 —
   * 그 뒤에 고른 "비어 있지 않음" 보다 늦게 닿았다). 그래서 앞 저장 뒤에 보내고, 화면 새로 읽기는 그때 줄의 마지막 저장 뒤에만 한다.
   */
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  const saveSeq = useRef(0)
  const run = (request: () => Promise<ApiResult<null>>): Promise<boolean> => {
    const ticket = ++saveSeq.current
    setBusy(true)
    setError(null)
    const next = saving.current.then(async () => {
      const result = await request()
      const last = ticket === saveSeq.current
      if (last) setBusy(false)
      if (!result.ok) {
        setError(result.message)
        return false
      }
      if (last) router.refresh()
      return true
    })
    saving.current = next.catch(() => undefined)
    return next
  }

  const toggle = (next: Panel) => {
    setError(null)
    setAdd(null)
    setPanel((current) => (current === next ? null : next))
  }
  // 패널을 닫으면 연 단추로 포커스를 돌려준다(10n-28 · ARIA 대화상자 · WCAG 2.4.3) — 안 돌려주면 Esc 뒤 포커스가 문서 처음으로 간다.
  // 단추는 이 도구줄 안에서 `data-panel` 로 찾는다(닫기는 이벤트 처리 안에서만 불린다)
  const rootRef = useRef<HTMLDivElement>(null)
  // 열 머리의 "이 속성으로 필터"(HM-1) — 필터 패널을 열고(열려 있으면 그대로) 그 속성의 초안 줄을 더하게 한다
  const [add, setAdd] = useState<FilterRequest | null>(null)
  useFilterRequest(viewId, rootRef, (request) => {
    if (readOnly) return
    setError(null)
    setAdd(request)
    setPanel('filter')
  })
  const close = () => {
    const was = panel
    setAdd(null)
    setPanel(null)
    if (was !== null) rootRef.current?.querySelector<HTMLButtonElement>(`[data-panel="${was}"]`)?.focus()
  }

  const filterChips =
    filter === null
      ? []
      : read.editable
        ? describeFilterChips(filter, (rule) =>
            describeRule(rule, filterColumns.find((c) => c.propertyId === rule.property_id), catalog, names, titles),
          )
        : ['고급 필터 (여기서 고칠 수 없음)']

  return (
    <div
      ref={rootRef}
      // 패널이 열려 있는데 포커스가 단추에 있다(패널의 코드를 받는 동안 · Shift+Tab 으로 나왔다) — 그때의 Esc 도 패널만 닫는다. 패널 안의 것은 패널이 받는다
      onKeyDown={(e) => {
        if (panel === null || e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
        e.preventDefault()
        close()
      }}
      className="flex flex-col gap-2"
      data-testid="db-toolbar"
    >
      <div className="relative flex flex-wrap items-center gap-1 text-sm">
        {!readOnly && (
          <>
            <ToolbarButton label="필터" count={filterChips.length} active={panel === 'filter'} testId="db-filter-button" panel="filter" onClick={() => toggle('filter')} />
            <ToolbarButton label="정렬" count={sorts.length} active={panel === 'sort'} testId="db-sort-button" panel="sort" onClick={() => toggle('sort')} />
          </>
        )}
        {!readOnly && canEdit && rowColors !== undefined && (
          <ToolbarButton label="색" name="조건부 색" count={rowColors.rules.length} active={panel === 'colors'} testId="db-row-color-button" panel="colors" onClick={() => toggle('colors')} />
        )}
        {canEdit && (
          <ToolbarButton label="속성" count={hidden} active={panel === 'properties'} testId="db-properties-button" panel="properties" onClick={() => toggle('properties')} />
        )}
        {board !== undefined && (
          <ToolbarButton
            label="그룹"
            count={board.groups.filter((g) => g.hidden).length}
            active={panel === 'group'}
            testId="db-group-button"
            panel="group"
            onClick={() => toggle('group')}
          />
        )}
        {gallery !== undefined && (
          <ToolbarButton label="카드" count={0} active={panel === 'gallery'} testId="db-gallery-layout-button" panel="gallery" onClick={() => toggle('gallery')} />
        )}
        {calendar !== undefined && (
          <ToolbarButton label="달력" count={0} active={panel === 'calendar'} testId="db-cal-layout-button" panel="calendar" onClick={() => toggle('calendar')} />
        )}
        {canEdit && chart !== undefined && (
          <ToolbarButton label="차트" count={0} active={panel === 'chart'} testId="chart-settings" panel="chart" onClick={() => toggle('chart')} />
        )}
        {canEdit && map !== undefined && (
          <ToolbarButton label="지도" count={0} active={panel === 'map'} testId="db-map-settings" panel="map" onClick={() => toggle('map')} />
        )}
        {canEdit && openPagesIn !== undefined && (
          <ToolbarButton label="열기" count={0} active={panel === 'open'} testId="db-open-mode-button" panel="open" onClick={() => toggle('open')} />
        )}
        {busy && <span className="text-xs text-neutral-400">저장하는 중…</span>}
        {personal && (
          <span data-testid="db-personal" className="flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-800 dark:bg-violet-950 dark:text-violet-200">
            나만 보는 {[personal.filter && '필터', personal.sorts && '정렬'].filter(Boolean).join(' · ')}
            {!readOnly && (
              <button
                type="button"
                data-testid="db-personal-reset"
                disabled={busy}
                onClick={() => void run(() => resetPersonalView(workspaceId, viewId))}
                className="rounded px-1 underline-offset-2 hover:underline"
              >
                초기화
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                data-testid="db-personal-publish"
                disabled={busy}
                onClick={() => void run(() => publishPersonalView(workspaceId, viewId))}
                className="rounded px-1 underline-offset-2 hover:underline"
              >
                모두에게 저장
              </button>
            )}
          </span>
        )}
        <span className="ml-auto">
          {/* 뷰를 바꾸면 새로 선다 — 다른 뷰의 검색 칸에 옛 글자가 남지 않게. */}
          <ViewSearch key={viewId} search={search ?? null} />
        </span>

        {/* 필터 · 정렬은 누구나 고친다(2h-2) — 편집자는 지금처럼 모두의 것을, 볼 수만 있는 사람은 **자기 것**을(공유 것을 대체한다). */}
        {panel === 'filter' && (
          <FilterPanel
            workspaceId={workspaceId}
            columns={filterColumns}
            catalog={catalog}
            filter={filter}
            types={types}
            names={names}
            onKnown={(known) => setPickedNames((current) => ({ ...current, ...known }))}
            relation={{
              dataSourceId,
              titles,
              onKnown: (known) => setPickedTitles((current) => ({ ...current, ...known })),
            }}
            canEdit
            onSave={(next) =>
              run(() => (canEdit ? updateView(workspaceId, viewId, { filter: next }) : setPersonalView(workspaceId, viewId, { filter: next })))
            }
            onClose={close}
            add={add}
            onAdded={() => setAdd(null)}
          />
        )}
        {panel === 'colors' && canEdit && rowColors !== undefined && (
          <RowColorPanel
            workspaceId={workspaceId}
            columns={filterColumns}
            catalog={catalog}
            rules={rowColors.rules}
            table={rowColors.table}
            names={names}
            onKnown={(known) => setPickedNames((current) => ({ ...current, ...known }))}
            relation={{
              dataSourceId,
              titles,
              onKnown: (known) => setPickedTitles((current) => ({ ...current, ...known })),
            }}
            onSave={(next) => run(() => updateView(workspaceId, viewId, { rowColors: next }))}
            onClose={close}
          />
        )}
        {panel === 'sort' && (
          <SortPanel
            columns={filterColumns.filter(isSortable)}
            sorts={sorts}
            canEdit
            onSave={(next) =>
              run(() => (canEdit ? updateView(workspaceId, viewId, { sorts: next }) : setPersonalView(workspaceId, viewId, { sorts: next })))
            }
            onClose={close}
          />
        )}
        {panel === 'properties' && canEdit && (
          <PropertiesPanel
            workspaceId={workspaceId}
            dataSourceId={dataSourceId}
            onRestored={() => router.refresh()}
            columns={columns}
            busy={busy}
            canEditStructure={canEditStructure}
            onToggle={(propertyId, visible) => run(() => setColumnVisible(workspaceId, viewId, propertyId, visible))}
            rollupColumns={rollupColumns}
            onNumberFormat={(propertyId, format) => run(() => setNumberFormat(workspaceId, dataSourceId, propertyId, format))}
            onShowAs={(propertyId, showAs) => run(() => setShowAs(workspaceId, dataSourceId, propertyId, showAs))}
            onDateLook={(propertyId, look) => run(() => setColumnDateLook(workspaceId, viewId, propertyId, look))}
            onSubItems={(on) => run(() => (on ? enableSubItems : disableSubItems)(workspaceId, dataSourceId))}
            filterScope={subItemFilterScope}
            onFilterScope={(scope) => run(() => updateView(workspaceId, viewId, { subItemFilterScope: scope }))}
            display={subItemDisplay}
            displayKind={subItemFilterScope !== undefined ? 'tree' : subItemCardView ? 'card' : null}
            onDisplay={(display) => run(() => updateView(workspaceId, viewId, { subItemDisplay: display }))}
            onDependencies={(on) => run(() => setDependencies(workspaceId, dataSourceId, on))}
            {...(tableView ? { wrapAll: { state: wrapState, onToggle: toggleWrapAll } } : {})}
            onClose={close}
          />
        )}
        {panel === 'open' && openPagesIn !== undefined && (
          <OpenModePanel
            value={openPagesIn}
            locked={busy}
            onSave={(mode) => run(() => updateView(workspaceId, viewId, { openPagesIn: mode }))}
            onClose={close}
          />
        )}
        {panel === 'gallery' && gallery !== undefined && (
          <GalleryPanel
            layout={gallery}
            columns={columns}
            locked={!canEdit || busy}
            onSave={(patch) => run(() => updateView(workspaceId, viewId, { gallery: patch }))}
            onClose={close}
          />
        )}
        {panel === 'calendar' && calendar !== undefined && (
          <CalendarPanel
            columns={columns}
            layout={calendar}
            locked={!canEdit || busy}
            onSave={(patch) => run(() => updateView(workspaceId, viewId, { calendar: patch }))}
            onClose={close}
          />
        )}
        {panel === 'chart' && canEdit && chart !== undefined && (
          <ChartPanel
            columns={columns}
            chart={chart}
            locked={busy}
            onSaveLayout={(patch) => run(() => updateView(workspaceId, viewId, { chart: patch }))}
            onSaveGroupBy={(next) => run(() => updateView(workspaceId, viewId, { groupBy: next }))}
            onSaveSub={(next) => run(() => updateView(workspaceId, viewId, { subGroupBy: next }))}
            onClose={close}
          />
        )}
        {panel === 'map' && canEdit && map !== undefined && (
          <MapPanel
            columns={columns}
            layout={map.layout}
            effectiveMapBy={map.effectiveMapBy}
            locked={busy}
            onSave={(patch) => run(() => updateView(workspaceId, viewId, { map: patch }))}
            onClose={close}
          />
        )}
        {panel === 'group' && board !== undefined && (
          <GroupPanel
            columns={columns}
            board={board}
            canEdit={canEdit}
            busy={busy}
            onSave={(next) => run(() => updateView(workspaceId, viewId, { groupBy: next }))}
            onSaveSub={(next) => run(() => updateView(workspaceId, viewId, { subGroupBy: next }))}
            onClose={close}
          />
        )}
      </div>

      {(filterChips.length > 0 || sorts.length > 0) && (
        <ul aria-label="걸린 조건" data-testid="db-conditions" className="flex flex-wrap gap-1 text-xs">
          {filterChips.map((text, i) => (
            <li key={`f${i}`} data-testid="db-filter-chip" className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-800 dark:bg-blue-950 dark:text-blue-200">
              {text}
            </li>
          ))}
          {sorts.map((sort) => (
            <li key={`s${sort.property_id}`} data-testid="db-sort-chip" className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
              {columns.find((c) => c.propertyId === sort.property_id)?.name} {sort.direction === 'asc' ? '↑' : '↓'}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" data-testid="db-toolbar-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}

function ToolbarButton({
  label,
  name,
  count,
  active,
  testId,
  panel,
  onClick,
}: {
  label: string
  /** 보이는 글보다 긴 이름이 있으면(규칙 수까지 읽는다). */
  name?: string
  count: number
  active: boolean
  testId: string
  /** 이 단추가 여는 패널 — 패널이 닫히면 포커스를 돌려받는다(10n-28 · `data-panel`). */
  panel: Panel
  onClick: () => void
}) {
  return (
    <button
      data-panel={panel}
      type="button"
      data-testid={testId}
      aria-expanded={active}
      aria-label={name === undefined ? undefined : count > 0 ? `${name} ${count}개` : name}
      title={name}
      onClick={onClick}
      className={`rounded-md px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
        count > 0 ? 'text-blue-700 dark:text-blue-300' : 'text-neutral-500'
      }`}
    >
      {label}
      {count > 0 && <span className="ml-1 text-xs">{count}</span>}
    </button>
  )
}

// ── 필터 ──────────────────────────────────────────────────────────────

// 필터 패널(트리 편집 · FG-1)은 `filter-panel.tsx` — "필터" 단추를 누를 때에야 읽는다(번들 예산).

/** 필터 규칙의 값 칸 — 타입마다. DB automation 의 트리거 조건(5b-3b)도 이 부품을 쓴다(보기의 필터와 같은 말 · 같은 모양). */
export function RuleValue({
  column,
  operator,
  value,
  people,
  relation,
  disabled,
  onChange,
}: {
  /** 타입과 선택지만 본다 — 트리거 조건은 보기의 컬럼이 아니라 스키마의 속성을 준다. */
  column: Pick<FilterableColumn, 'type' | 'options' | 'numberFormat'>
  /** 규칙의 연산자 — status 의 그룹 단위(10n-23)면 값 칸이 옵션이 아니라 그룹 셋이다. */
  operator: string
  value: unknown
  /** 사람 값의 고르개가 쓰는 것(6g-2b) — 보기의 필터만 준다(자동화의 조건은 사람 속성을 받지 않는다 · 정본 [보강] 사람 속성 ⑤). */
  people?: { readonly workspaceId: string; readonly names: PeopleNames; readonly onKnown: (known: PeopleNames) => void }
  /** relation 값의 행 고르개가 쓰는 것(10n-45) — 보기의 필터만 준다(자동화의 조건은 relation 속성을 받지 않는다 — 셀 타입만). */
  relation?: {
    readonly workspaceId: string
    readonly dataSourceId: string
    readonly propertyId: string
    readonly titles: RowTitleMap
    readonly onKnown: (known: RowTitleMap) => void
  }
  disabled: boolean
  /** `undefined` 는 "값 없음"이다 — 그 규칙은 저장 트리에서 빠진다. */
  onChange: (value: unknown) => void
}) {
  if ((column.type === 'people' || column.type === 'created_by' || column.type === 'last_edited_by') && people !== undefined) {
    return (
      <PeopleValue
        workspaceId={people.workspaceId}
        value={value}
        names={people.names}
        disabled={disabled}
        className={FIELD}
        onKnown={people.onKnown}
        onChange={onChange}
      />
    )
  }
  if (column.type === 'relation' && relation !== undefined) {
    return (
      <RelationValue
        workspaceId={relation.workspaceId}
        dataSourceId={relation.dataSourceId}
        propertyId={relation.propertyId}
        value={value}
        titles={relation.titles}
        disabled={disabled}
        className={FIELD}
        onKnown={relation.onKnown}
        onChange={onChange}
      />
    )
  }
  // status 의 그룹 단위(10n-23) — 값은 그룹 셋 중 하나
  if (column.type === 'status' && isStatusGroupOperator(operator)) {
    return (
      <select
        aria-label="필터 값"
        data-testid="db-filter-value"
        value={typeof value === 'string' ? value : ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className={FIELD}
      >
        <option value="">그룹 선택…</option>
        {STATUS_GROUP_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {STATUS_GROUP_LABEL[kind]}
          </option>
        ))}
      </select>
    )
  }
  switch (column.type) {
    case 'select':
    case 'multi_select':
    case 'status':
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          className={FIELD}
        >
          <option value="">옵션 선택…</option>
          {typeof value === 'string' && value !== '' && !column.options.some((o) => o.id === value) && (
            <option value={value}>지워진 옵션</option>
          )}
          {column.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      )
    case 'verification':
      // 검증(VF-2b) — 세 상태. 만료는 보는 때의 시각으로 정해진다
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : 'verified'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={FIELD}
        >
          <option value="verified">검증됨</option>
          <option value="expired">만료</option>
          <option value="unverified">검증 안 됨</option>
        </select>
      )
    case 'checkbox':
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={value === false || value === 'false' ? 'false' : 'true'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === 'true')}
          className={FIELD}
        >
          <option value="true">체크됨</option>
          <option value="false">체크 안 됨</option>
        </select>
      )
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return (
        <input
          type="date"
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          className={FIELD}
        />
      )
    case 'number':
      return (
        <DraftInput
          // 원래 값 — 퍼센트 속성만 `7%` 로(NF-1)
          initial={typeof value === 'number' ? draftOf({ type: 'number', number: value }, column.numberFormat) : ''}
          disabled={disabled}
          inputMode="decimal"
          // 셀 편집과 같은 규칙으로 읽는다(`parseDraft`) — 칸에 넣을 수 없는 숫자로 거르지 않는다.
          parse={(text) => {
            const parsed = parseDraft('number', text, { type: 'number', number: null })
            if (!parsed.ok) return parsed
            return {
              ok: true,
              value: parsed.value.type === 'number' && parsed.value.number !== null ? parsed.value.number : undefined,
            }
          }}
          onChange={onChange}
        />
      )
    case 'unique_id':
      // 번호를 받는다 — 화면에 보이는 그대로(`TASK-12`) 쳐도 된다(`parseUniqueIdQuery`). 접두사는 표 전체에 하나다.
      return (
        <DraftInput
          initial={typeof value === 'number' ? String(value) : ''}
          disabled={disabled}
          inputMode="numeric"
          parse={(text) => {
            if (text.trim() === '') return { ok: true, value: undefined }
            const seq = parseUniqueIdQuery(text)
            return seq === null ? { ok: false, message: '번호를 넣으세요(예: 12 또는 TASK-12)' } : { ok: true, value: seq }
          }}
          onChange={onChange}
        />
      )
    default:
      return (
        <DraftInput
          initial={typeof value === 'string' ? value : ''}
          disabled={disabled}
          parse={(text) => ({ ok: true, value: text === '' ? undefined : text })}
          onChange={onChange}
        />
      )
  }
}

/**
 * 글자를 치는 값 칸. **Enter 와 blur 에서만** 반영한다.
 *
 * 타이핑마다 반영하면 글자마다 뷰 설정이 저장되고, 저장마다 같은 뷰를 연 모두의 표가
 * 다시 읽힌다(공유 상태다).
 */
function DraftInput({
  initial,
  disabled,
  inputMode,
  parse,
  onChange,
}: {
  initial: string
  disabled: boolean
  inputMode?: 'decimal' | 'numeric'
  parse: (text: string) => { ok: true; value: unknown } | { ok: false; message: string }
  onChange: (value: unknown) => void
}) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState<string | null>(null)

  const commit = () => {
    const parsed = parse(text)
    if (!parsed.ok) {
      setMessage(parsed.message)
      return
    }
    setMessage(null)
    onChange(parsed.value)
  }

  return (
    <span className="inline-flex items-center gap-1">
      <input
        aria-label="필터 값"
        data-testid="db-filter-value"
        value={text}
        disabled={disabled}
        inputMode={inputMode}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
        className={FIELD}
      />
      {message && (
        <span role="alert" className="text-xs text-red-600">
          {message}
        </span>
      )}
    </span>
  )
}

// ── 정렬 ──────────────────────────────────────────────────────────────

function SortPanel({
  columns,
  sorts,
  canEdit,
  onSave,
  onClose,
}: {
  /** 정렬할 수 있는 컬럼만(`isSortable`). */
  columns: FilterableColumn[]
  sorts: SortKey[]
  canEdit: boolean
  onSave: (next: SortKey[]) => Promise<boolean>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<SortKey[]>(sorts)
  const commit = (next: SortKey[]) => {
    setDraft(next)
    void onSave(next)
  }
  const used = new Set(draft.map((s) => s.property_id))
  const unused = columns.filter((c) => !used.has(c.propertyId))

  return (
    <Popover label="정렬" testId="db-sort-panel" onClose={onClose}>
      {draft.length === 0 && <p className="text-sm text-neutral-400">정렬이 없습니다. 행은 만든 순서로 보입니다.</p>}

      <ol className="flex flex-col gap-2">
        {draft.map((sort, i) => (
          <li key={sort.property_id} data-testid="db-sort-rule" className="flex flex-wrap items-center gap-1">
            <span className="w-4 text-xs text-neutral-400">{i + 1}</span>
            <select
              aria-label="정렬 속성"
              value={sort.property_id}
              disabled={!canEdit}
              onChange={(e) => commit(draft.map((s, j) => (j === i ? { ...s, property_id: e.target.value } : s)))}
              className={FIELD}
            >
              {/* 이미 다른 키가 쓴 속성은 고를 수 없다 — 서버가 거부하고, 두 번째 키는 아무 일도 안 한다. */}
              {columns
                .filter((c) => c.propertyId === sort.property_id || !used.has(c.propertyId))
                .map((c) => (
                  <option key={c.propertyId} value={c.propertyId}>
                    {c.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="정렬 방향"
              value={sort.direction}
              disabled={!canEdit}
              onChange={(e) =>
                commit(draft.map((s, j) => (j === i ? { ...s, direction: e.target.value as SortKey['direction'] } : s)))
              }
              className={FIELD}
            >
              <option value="asc">오름차순</option>
              <option value="desc">내림차순</option>
            </select>
            {canEdit && (
              <>
                <button type="button" aria-label="우선순위 올리기" disabled={i === 0} onClick={() => commit(moveSort(draft, i, -1))} className="px-1 text-neutral-400 disabled:opacity-30">
                  ↑
                </button>
                <button type="button" aria-label="우선순위 내리기" disabled={i === draft.length - 1} onClick={() => commit(moveSort(draft, i, 1))} className="px-1 text-neutral-400 disabled:opacity-30">
                  ↓
                </button>
                <button type="button" aria-label="정렬 삭제" data-testid="db-sort-remove" onClick={() => commit(draft.filter((_, j) => j !== i))} className="px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
                  ×
                </button>
              </>
            )}
          </li>
        ))}
      </ol>

      {canEdit && draft.length < MAX_SORT_KEYS && unused.length > 0 && (
        <button
          type="button"
          data-testid="db-sort-add"
          onClick={() => commit(addSort(draft, unused[0].propertyId))}
          className="self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          + 정렬 추가
        </button>
      )}
      {draft.length >= MAX_SORT_KEYS && (
        <p className="text-xs text-neutral-400">정렬은 {MAX_SORT_KEYS}개까지입니다.</p>
      )}
    </Popover>
  )
}

// ── 그룹 (보드) ───────────────────────────────────────────────────────

/**
 * 그룹 기준 · 빈 그룹 숨김 · 그룹별 보이기 (F-04-11 · F-04-03).
 *
 * 고르는 즉시 저장한다(초안 없음) — 필터 패널과 달리 "값을 아직 안 넣은 규칙"이 없다. 그룹 기준을 바꾸면 숨긴 그룹
 * 목록은 버린다(키 공간이 다르다) — `hide_empty` 는 속성과 무관하므로 남긴다. 그룹 설정은 `edit_structure` 다(F-04-03
 * 의 분리) — 없는 사람에게는 잠긴 채로 보여 준다.
 *
 * 머리의 계산(2d-3 · F-04-16)도 여기서 고른다 — 보드 안에는 팝오버를 두지 않는다(`database-board.tsx` 머리말). "카드 수"가 기본이고,
 * 속성을 고르면 그 타입의 기본 함수(`defaultCalculationFor`)가 붙고 함수 칸이 열린다. 그룹 기준을 바꿔도 계산은 남는다(다른 속성의
 * 일이다). 저장값이 맞지 않게 됐으면(타입을 바꾼 뒤) 머리가 카드 수를 그리므로 여기도 "카드 수"로 보인다.
 */
function GroupPanel({
  columns,
  board,
  canEdit,
  busy,
  onSave,
  onSaveSub,
  onClose,
}: {
  columns: ViewColumn[]
  board: BoardSettings
  canEdit: boolean
  busy: boolean
  onSave: (next: GroupBy | null) => Promise<boolean>
  /** 하위 그룹을 저장한다(B-4c · 보드에서만). */
  onSaveSub?: (next: GroupBy | null) => Promise<boolean>
  onClose: () => void
}) {
  const groupable = columns.filter((c) => isGroupableType(c.type))
  const current = board.groupBy
  const dead = current !== null && !groupable.some((c) => c.propertyId === current.property_id)
  const locked = !canEdit || busy
  const calculable = columns.filter((c) => isMvpPropertyType(c.type))
  const calc = current?.calculation ?? null
  const calcColumn = calc === null ? undefined : calculable.find((c) => c.propertyId === calc.property_id)
  const liveCalc = calc !== null && calcColumn !== undefined && canCalculate(calcColumn.type, calc.function) ? calc : null

  const toggleHidden = (key: string, hidden: boolean) => {
    if (current === null) return
    const next = new Set(current.hidden ?? [])
    if (hidden) next.add(key)
    else next.delete(key)
    void onSave({ ...current, hidden: [...next] })
  }

  return (
    <Popover label="그룹" testId="db-group-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        그룹 기준
        <select
          aria-label="그룹 기준"
          data-testid="db-group-property"
          value={current?.property_id ?? ''}
          disabled={locked}
          onChange={(e) => {
            if (e.target.value === '') return
            void onSave({
              property_id: e.target.value,
              ...(current?.hide_empty ? { hide_empty: true } : {}),
              ...(current?.calculation ? { calculation: current.calculation } : {}),
            })
          }}
          className={FIELD}
        >
          {current === null && <option value="">속성을 고르세요…</option>}
          {dead && <option value={current.property_id}>지워진 속성</option>}
          {groupable.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      {/* 표 · 목록은 그룹을 없앨 수 있다(G-1) — 평평한 표로 돌아간다 */}
      {board.allowNone === true && current !== null && (
        <button
          type="button"
          data-testid="db-group-clear"
          disabled={locked}
          onClick={() => void onSave(null)}
          className="self-start rounded-md px-2 py-1 text-sm text-neutral-600 hover:bg-[rgba(33,27,23,0.05)] disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-white/5"
        >
          그룹 없애기
        </button>
      )}

      {groupable.length === 0 && (
        <p className="text-sm text-neutral-400" data-testid="db-group-none">
          선택 · 상태 · 체크박스 · 날짜 · 숫자 · 글 속성이 없습니다. 속성을 먼저 만드세요.
        </p>
      )}

      {current !== null && !dead && (
        // 열의 버킷 고르개(10n-27 · B-1 · B-2 · B-2b · B-3b) — 바꾸면 키 공간이 달라 숨김 목록은 버린다(`hidden` 을 싣지 않는다)
        <BucketControls
          type={groupable.find((c) => c.propertyId === current.property_id)?.type}
          value={current}
          locked={locked}
          testPrefix="db-group"
          axisLabel=""
          onChange={(patch) =>
            void onSave({
              property_id: current.property_id,
              ...(current.hide_empty ? { hide_empty: true } : {}),
              ...(current.calculation ? { calculation: current.calculation } : {}),
              ...patch,
            })
          }
        />
      )}

      {current !== null && !dead && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="db-group-hide-empty"
              checked={current.hide_empty === true}
              disabled={locked}
              onChange={(e) => void onSave({ ...current, hide_empty: e.target.checked })}
            />
            빈 그룹 숨기기
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            머리에
            <select
              aria-label="머리에 계산할 속성"
              data-testid="db-group-calc-property"
              value={liveCalc?.property_id ?? ''}
              disabled={locked}
              onChange={(e) => {
                const column = calculable.find((c) => c.propertyId === e.target.value)
                if (column === undefined || !isMvpPropertyType(column.type)) {
                  void onSave({ ...current, calculation: null })
                  return
                }
                void onSave({ ...current, calculation: { property_id: column.propertyId, function: defaultCalculationFor(column.type) } })
              }}
              className={FIELD}
            >
              <option value="">카드 수</option>
              {calculable.map((c) => (
                <option key={c.propertyId} value={c.propertyId}>
                  {c.name}
                </option>
              ))}
            </select>
            {liveCalc !== null && calcColumn !== undefined && isMvpPropertyType(calcColumn.type) && (
              <select
                aria-label="머리의 계산"
                data-testid="db-group-calc-function"
                value={liveCalc.function}
                disabled={locked}
                onChange={(e) =>
                  void onSave({ ...current, calculation: { property_id: liveCalc.property_id, function: e.target.value as Calculation } })
                }
                className={FIELD}
              >
                {calculationsFor(calcColumn.type).map((fn) => (
                  <option key={fn} value={fn}>
                    {CALCULATION_LABEL[fn]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <ul aria-label="그룹 표시" className="flex flex-col gap-1">
            {board.groups.map((g) => (
              <li key={g.key}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-testid="db-group-visible"
                    data-group-key={g.key}
                    checked={!g.hidden}
                    disabled={locked}
                    onChange={(e) => toggleHidden(g.key, !e.target.checked)}
                  />
                  {g.label}
                  <span className="text-xs tabular-nums text-neutral-400">{g.count}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {board.sub !== undefined && onSaveSub !== undefined && current !== null && !dead && (
        // 하위 그룹(B-4c · 정본 [보강 B-4] ⑥) — 보드의 가로줄. 고르개는 열의 것과 같다
        <SubGroupSection
          columns={groupable.filter((c) => c.propertyId !== current.property_id)}
          sub={board.sub}
          locked={locked}
          onSave={onSaveSub}
        />
      )}
    </Popover>
  )
}

/**
 * 그룹 패널의 "하위 그룹" 칸(B-4c · 정본 [보강 B-4] ⑥ · 보드에서만) — 속성(없음 · 그룹 기준이 아닌 것) · 버킷 고르개(열과 같다) · 빈 가로줄 숨기기 ·
 * 가로줄마다 보이기.
 */
function SubGroupSection({
  columns,
  sub,
  locked,
  onSave,
}: {
  /** 고를 수 있는 속성 — 묶을 수 있고 그룹 기준이 아닌 것. */
  columns: readonly ViewColumn[]
  sub: NonNullable<BoardSettings['sub']>
  locked: boolean
  onSave: (next: GroupBy | null) => Promise<boolean>
}) {
  const now = sub.subGroupBy
  return (
    <div data-testid="db-sub-group" className="flex flex-col gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-700">
      <label className="flex items-center gap-2 text-sm">
        하위 그룹
        <select
          aria-label="하위 그룹"
          data-testid="db-sub-group-property"
          value={now?.property_id ?? ''}
          disabled={locked}
          onChange={(e) => void onSave(e.target.value === '' ? null : { property_id: e.target.value })}
          className={FIELD}
        >
          <option value="">없음</option>
          {columns.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {now !== null && (
        <SubGroupDetail
          type={columns.find((c) => c.propertyId === now.property_id)?.type}
          now={now}
          lanes={sub.lanes}
          locked={locked}
          testPrefix="db-sub-group"
          axisLabel="가로줄의 "
          hideEmptyLabel="빈 가로줄 숨기기"
          listLabel="가로줄 표시"
          onSave={onSave}
        />
      )}
    </div>
  )
}

// ── 카드 (갤러리) ─────────────────────────────────────────────────────

const COVER_LABEL: Readonly<Record<GalleryLayout['cover'], string>> = { page_content: '본문의 첫 이미지', page_cover: '페이지 커버', property: '속성', none: '없음' }
/** 고르개의 값 — 파일 속성은 `property:<id>`(GF-1). */
const PROPERTY_COVER_PREFIX = 'property:'
const SIZE_LABEL: Readonly<Record<GalleryLayout['cover_size'], string>> = { small: '작게', medium: '보통', large: '크게' }
const ASPECT_LABEL: Readonly<Record<GalleryLayout['cover_aspect'], string>> = { cover: '채우기', contain: '전체 보이기' }

/**
 * 갤러리의 카드 미리보기 · 크기 · 맞춤(2f-2 · F-04-05). 고르는 즉시 그 키 하나만 저장한다(서버가 지금 값 위에 합친다 — 다른 사람이 바꾼
 * 키를 덮지 않는다). 레이아웃은 뷰의 설정이라 `edit_structure` 다 — 없는 사람에게는 잠긴 채로 보여 준다. 미리보기가 "없음"이면 맞춤은
 * 뜻이 없어 잠근다.
 */
function GalleryPanel({
  layout,
  columns,
  locked,
  onSave,
  onClose,
}: {
  layout: GalleryLayout
  /** 이 표의 컬럼 — 그중 files 속성이 미리보기 후보다(GF-1 · "속성: 이름"). */
  columns: readonly ViewColumn[]
  locked: boolean
  onSave: (patch: Partial<GalleryLayout>) => Promise<boolean>
  onClose: () => void
}) {
  const fileColumns = columns.filter((c) => c.type === 'files')
  // 고른 속성이 지워졌거나 files 가 아니게 됐으면 읽기가 '없음' 처럼 다룬다 — 고르개도 그렇게 보인다
  const coverValue =
    layout.cover === 'property'
      ? fileColumns.some((c) => c.propertyId === layout.cover_property_id)
        ? `${PROPERTY_COVER_PREFIX}${layout.cover_property_id}`
        : 'none'
      : layout.cover
  return (
    <Popover label="카드" testId="db-gallery-layout-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        미리보기
        <select
          aria-label="카드 미리보기"
          data-testid="db-gallery-cover-select"
          value={coverValue}
          disabled={locked}
          onChange={(e) => {
            const v = e.target.value
            void onSave(
              v.startsWith(PROPERTY_COVER_PREFIX)
                ? { cover: 'property', cover_property_id: v.slice(PROPERTY_COVER_PREFIX.length) }
                : { cover: v as GalleryLayout['cover'] },
            )
          }}
          className={FIELD}
        >
          {GALLERY_COVERS.filter((c) => c !== 'property').map((c) => (
            <option key={c} value={c}>
              {COVER_LABEL[c]}
            </option>
          ))}
          {fileColumns.map((c) => (
            <option key={c.propertyId} value={`${PROPERTY_COVER_PREFIX}${c.propertyId}`} data-testid="db-gallery-cover-property-option">
              {COVER_LABEL.property}: {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        카드 크기
        <select
          aria-label="카드 크기"
          data-testid="db-gallery-size-select"
          value={layout.cover_size}
          disabled={locked}
          onChange={(e) => void onSave({ cover_size: e.target.value as GalleryLayout['cover_size'] })}
          className={FIELD}
        >
          {GALLERY_SIZES.map((c) => (
            <option key={c} value={c}>
              {SIZE_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        이미지 맞춤
        <select
          aria-label="이미지 맞춤"
          data-testid="db-gallery-aspect-select"
          value={layout.cover_aspect}
          disabled={locked || layout.cover === 'none'}
          onChange={(e) => void onSave({ cover_aspect: e.target.value as GalleryLayout['cover_aspect'] })}
          className={FIELD}
        >
          {GALLERY_ASPECTS.map((c) => (
            <option key={c} value={c}>
              {ASPECT_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
    </Popover>
  )
}

// ── 열기 방식 (8n-2) ──────────────────────────────────────────────────

/**
 * 행을 여는 방식(8n-2 · F-02-20 · 정본 §3.6 [보강] 페이지 열기 모드 ⑥) — 사이드 피크 · 가운데 피크 · 전체 페이지. 고르는 즉시 저장하고 화면이
 * 다시 읽어 행 링크가 바뀐다. 뷰의 설정이라 `edit_structure` 다.
 */
function OpenModePanel({
  value,
  locked,
  onSave,
  onClose,
}: {
  value: OpenPagesIn
  locked: boolean
  onSave: (mode: OpenPagesIn) => Promise<boolean>
  onClose: () => void
}) {
  return (
    <Popover label="열기" testId="db-open-mode-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        행을 여는 방식
        <select
          aria-label="행을 여는 방식"
          data-testid="db-open-mode-select"
          value={value}
          disabled={locked}
          onChange={(e) => void onSave(e.target.value as OpenPagesIn)}
          className={FIELD}
        >
          {OPEN_PAGES_IN.map((mode) => (
            <option key={mode} value={mode}>
              {openPagesInLabel(mode)}
            </option>
          ))}
        </select>
      </label>
    </Popover>
  )
}

// ── 달력 (캘린더) ─────────────────────────────────────────────────────

/**
 * 캘린더의 날짜 속성(2g-2 · F-04-06). 고르는 즉시 저장한다(그 키만 · 서버가 합친다). 날짜 속성이 지워졌으면 "지워진 속성"을 보이고 다른
 * 것을 고르게 한다. 뷰의 설정이라 `edit_structure` 다.
 */
function CalendarPanel({
  columns,
  layout,
  locked,
  onSave,
  onClose,
}: {
  columns: ViewColumn[]
  layout: ViewCalendarLayout
  locked: boolean
  onSave: (patch: CalendarLayoutPatch) => Promise<boolean>
  onClose: () => void
}) {
  const dates = columns.filter((c) => c.type === 'date')
  const weekStartSetting = useViewerWeekStartSetting()
  return (
    <Popover label="달력" testId="db-cal-layout-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        날짜 속성
        <select
          aria-label="달력에 놓을 날짜 속성"
          data-testid="db-cal-date-select"
          value={layout.date_property_id ?? ''}
          disabled={locked}
          onChange={(e) => {
            if (e.target.value !== '') void onSave({ date_property_id: e.target.value })
          }}
          className={FIELD}
        >
          {layout.date_property_id === null && <option value="">지워진 속성 — 고르세요…</option>}
          {dates.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {/* 보기 단위(C-5) — 달 · 주 */}
      <label className="flex items-center gap-2 text-sm">
        보기 단위
        <select
          aria-label="달력의 보기 단위"
          data-testid="db-cal-range"
          value={layout.view_range}
          disabled={locked}
          onChange={(e) => void onSave({ view_range: e.target.value === 'week' ? 'week' : 'month' })}
          className={FIELD}
        >
          <option value="month">달</option>
          <option value="week">주</option>
        </select>
      </label>
      {/* 주의 시작 요일 · 주말 숨기기(C-3) — 그 키만 저장한다. 일 · 월을 고르면 고른 값을 그대로 저장하고(LR-2 · 기본값이어도), "설정을 따름" 이면 키를 지운다 */}
      <label className="flex items-center gap-2 text-sm">
        주의 시작
        <select
          aria-label="달력의 주의 시작 요일"
          data-testid="db-cal-week-start"
          value={layout.week_start_chosen ? layout.week_start : FOLLOW_WEEK_START}
          disabled={locked}
          onChange={(e) => void onSave({ week_start: e.target.value === 'monday' ? 'monday' : e.target.value === 'sunday' ? 'sunday' : null })}
          className={FIELD}
        >
          <option value={FOLLOW_WEEK_START}>{followWeekStartLabel(weekStartSetting, 'sunday')}</option>
          <option value="sunday">일요일</option>
          <option value="monday">월요일</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="db-cal-show-weekends"
          checked={layout.show_weekends}
          disabled={locked}
          onChange={(e) => void onSave({ show_weekends: e.target.checked })}
        />
        주말 보이기
      </label>
    </Popover>
  )
}

// ── 속성(표시) ────────────────────────────────────────────────────────

function PropertiesPanel({
  workspaceId,
  dataSourceId,
  onRestored,
  columns,
  busy,
  canEditStructure,
  onToggle,
  rollupColumns,
  onNumberFormat,
  onShowAs,
  onDateLook,
  onSubItems,
  filterScope,
  onFilterScope,
  display,
  displayKind,
  onDisplay,
  onDependencies,
  wrapAll,
  onClose,
}: {
  workspaceId: string
  dataSourceId: string
  /** 지운 속성을 되살린 뒤 — 서버 렌더를 다시 받는다(컬럼 · 셀 값). */
  onRestored: () => void
  columns: ViewColumn[]
  busy: boolean
  /** 표의 구조를 고칠 수 있나 — 아니면 하위 항목 · 종속 관계의 스위치와 "지운 속성"이 서지 않는다(나만 보는 뷰의 속성 패널은 보이기 · 표시 방식만 연다 — OV-2). */
  canEditStructure: boolean
  onToggle: (propertyId: string, visible: boolean) => Promise<boolean>
  /** 롤업의 상태(DF-2) — 결과가 수 · 날짜인지, 물려받는 형식이 무엇인지. */
  rollupColumns: RollupPage['columns']
  /** 숫자 · 수식 · 롤업의 표시 형식(NF-1 · DF-2) — 표 머리가 없는 보드 · 갤러리에서도 고른다. 표의 구조를 고칠 수 있을 때만 선다. */
  onNumberFormat: (propertyId: string, format: NumberFormat | null) => Promise<boolean>
  onShowAs: (propertyId: string, showAs: ShowAs | null) => Promise<boolean>
  /** 날짜 · 만든 · 고친 시각의 표시 형식(DF-1) — 이 뷰의 설정이라 보이기와 같은 권한이다. */
  onDateLook: (propertyId: string, look: DateLook) => Promise<boolean>
  /** 하위 항목 켜기 · 끄기(2b-2). 끄면 짝은 일반 relation 으로 남는다(연결은 그대로). */
  onSubItems: (on: boolean) => Promise<boolean>
  /** 하위 항목의 표시 범위(P-2) — 하위 항목을 펴는 표 · 목록에만 온다. 없으면 고르개를 세우지 않는다. */
  filterScope?: SubItemFilterScope
  onFilterScope: (scope: SubItemFilterScope) => Promise<boolean>
  /** 하위 항목의 표시 방식(P-3) — 표시 범위가 올 때만 고르개가 선다. */
  display: SubItemDisplay
  /** 표시 고르개의 종류 — 표 · 목록(토글로 중첩 · 평평한 목록 + 범위) · 카드 뷰(카드 속성 · 평평한 목록 — K-1) · 없음. */
  displayKind: 'tree' | 'card' | null
  onDisplay: (display: SubItemDisplay) => Promise<boolean>
  /** 종속 관계 켜기 · 끄기(2b-3). 날짜는 옮기지 않는다. */
  onDependencies: (on: boolean) => Promise<boolean>
  /** 모든 열 줄바꿈(WR-1) — 표 모양에만 온다. */
  wrapAll?: { state: boolean | 'mixed'; onToggle: () => void }
  onClose: () => void
}) {
  const subItemsOn = subItemPairOf(columns) !== null
  const dependenciesOn = columns.some((c) => c.type === 'relation' && c.relation.dependencies === 'blocked_by')
  // 고르개를 펼친 숫자 · 날짜 속성(NF-1 · DF-1)
  const [formatting, setFormatting] = useState<string | null>(null)
  // "숫자 형식" 이 서는 열과 지금 값(DF-2) — 표 머리와 같은 함수
  const numberChoices = new Map(columns.map((c) => [c.propertyId, numberFormatChoice(c, rollupColumns[c.propertyId])]))
  // 막대 · 고리(NG-1)를 고를 수 있는 열과 지금 설정
  const gaugeChoices = new Map(columns.map((c) => [c.propertyId, gaugeChoice(c, rollupColumns[c.propertyId])]))
  return (
    <Popover label="속성" testId="db-properties-panel" onClose={onClose}>
      {wrapAll !== undefined && (
        // `disabled` 는 쓰지 않는다 — 누른 단추가 포커스를 잃으면 Esc 가 패널을 닫지 못한다
        <button
          type="button"
          role="checkbox"
          aria-checked={wrapAll.state}
          aria-disabled={busy}
          data-testid="db-wrap-all"
          onClick={() => {
            if (!busy) wrapAll.onToggle()
          }}
          className="mb-1 flex w-full items-center gap-2 border-b border-neutral-200 pb-2 text-left text-sm dark:border-neutral-800"
        >
          <span aria-hidden className="flex h-4 w-4 items-center justify-center rounded border border-neutral-400 text-xs dark:border-neutral-500">
            {wrapAll.state === true ? '✓' : wrapAll.state === 'mixed' ? '−' : ''}
          </span>
          모든 열 줄바꿈
        </button>
      )}
      <ul className="flex flex-col gap-1">
        {columns.map((column) => (
          <li key={column.propertyId}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={column.visible}
                // 제목은 숨길 수 없다(F-04-12). 서버도 막는다(`title_required`).
                disabled={busy || column.type === 'title'}
                onChange={(e) => void onToggle(column.propertyId, e.target.checked)}
                data-testid="db-property-toggle"
                data-property-id={column.propertyId}
              />
              <span aria-hidden className="w-5 text-neutral-400">
                {TYPE_ICON[column.type]}
              </span>
              {column.name}
              {column.type === 'title' && <span className="text-xs text-neutral-400">항상 보임</span>}
            </label>
            {canEditStructure && numberChoices.get(column.propertyId) != null && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === column.propertyId}
                  aria-label={`${column.name} 숫자 형식`}
                  data-testid="db-property-number-format"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === column.propertyId ? null : column.propertyId))}
                  className="ml-12 rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  숫자 형식 ▾
                </button>
                {formatting === column.propertyId && (
                  <NumberFormatPickerLazy
                    choice={numberChoices.get(column.propertyId)!}
                    busy={busy}
                    onPick={(format) => {
                      if (format === numberChoices.get(column.propertyId)!.value) setFormatting(null)
                      else void onNumberFormat(column.propertyId, format).then((ok) => ok && setFormatting(null))
                    }}
                  />
                )}
              </>
            )}
            {canEditStructure && gaugeChoices.get(column.propertyId) != null && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === `show:${column.propertyId}`}
                  aria-label={`${column.name} 보이기`}
                  data-testid="db-property-show-as"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === `show:${column.propertyId}` ? null : `show:${column.propertyId}`))}
                  className={`${numberChoices.get(column.propertyId) != null ? 'ml-2' : 'ml-12'} rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800`}
                >
                  보이기 ▾
                </button>
                {/* 골라도 접지 않는다 — 색 · 나눌 값을 이어 고른다 */}
                {formatting === `show:${column.propertyId}` && (
                  <ShowAsPickerLazy gauge={gaugeChoices.get(column.propertyId)!} busy={busy} onShowAs={(showAs) => onShowAs(column.propertyId, showAs)} />
                )}
              </>
            )}
            {takesDateLook(column, rollupColumns[column.propertyId]) && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === column.propertyId}
                  aria-label={`${column.name} 날짜 형식`}
                  data-testid="db-property-date-format"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === column.propertyId ? null : column.propertyId))}
                  className="ml-12 rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  날짜 형식 ▾
                </button>
                {/* 골라도 접지 않는다 — 날짜 · 시간 형식을 이어 고른다 */}
                {formatting === column.propertyId && <DateFormatPickerLazy value={column} busy={busy} onPick={(look) => void onDateLook(column.propertyId, look)} />}
              </>
            )}
          </li>
        ))}
      </ul>
      {/* 하위 항목(2b-2 · F-03-18) — 데이터베이스 설정이다. 켜면 "상위 항목" · "하위 항목" 속성이 생기고 표 · 목록이 트리가 된다. 표의 구조라
          나만 보는 뷰에서도 구조를 고칠 수 있는 사람에게만 선다(OV-2). */}
      {canEditStructure && (
        <label className="mt-1 flex items-center gap-2 border-t border-neutral-200 pt-2 text-sm dark:border-neutral-800">
          <input
            type="checkbox"
            checked={subItemsOn}
            disabled={busy}
            onChange={(e) => void onSubItems(e.target.checked)}
            data-testid="db-subitems-switch"
          />
          하위 항목
          <span className="text-xs text-neutral-400">{subItemsOn ? '끄면 일반 관계형 속성으로 남습니다' : '행 안에 행을 둡니다'}</span>
        </label>
      )}
      {/* 하위 항목의 표시 방식(P-3 · 정본 §3.5 [보강 P-1] ⑦) — 토글로 중첩 · 평평한 목록. 뷰의 공유 설정이다. */}
      {subItemsOn && displayKind !== null && (
        <label className="flex items-center gap-2 pl-6 text-sm">
          표시
          <select
            value={display}
            disabled={busy}
            onChange={(e) => void onDisplay(e.target.value as SubItemDisplay)}
            data-testid="db-subitems-display"
            className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            {SUB_ITEM_DISPLAYS.map((d) => (
              <option key={d} value={d}>
                {subItemDisplayLabel(d, displayKind === 'card')}
              </option>
            ))}
          </select>
        </label>
      )}
      {subItemsOn && displayKind === 'card' && (
        <span className="pl-6 text-xs text-neutral-400" data-testid="db-subitems-display-hint">
          {cardDisplayHint(display)}
        </span>
      )}
      {/* 하위 항목의 표시 범위(P-2 · 정본 §3.5 [보강 P-1]) — 필터를 거는 층(평평한 목록이면 들어오는 행 — "포함"). 뷰의 공유 설정이다. */}
      {subItemsOn && filterScope !== undefined && (
        <label className="flex flex-col gap-1 pl-6 text-sm">
          <span className="flex items-center gap-2">
            <span data-testid="db-subitems-filter-scope-caption">{subItemScopeCaption(display)}</span>
            <select
              value={filterScope}
              disabled={busy}
              onChange={(e) => void onFilterScope(e.target.value as SubItemFilterScope)}
              data-testid="db-subitems-filter-scope"
              className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            >
              {SUB_ITEM_FILTER_SCOPES.map((scope) => (
                <option key={scope} value={scope}>
                  {subItemFilterScopeLabel(scope)}
                </option>
              ))}
            </select>
          </span>
          <span className="text-xs text-neutral-400" data-testid="db-subitems-filter-scope-hint">
            {subItemScopeHintFor(display, filterScope)}
          </span>
        </label>
      )}
      {/* 종속 관계(2b-3 · F-03-18) — "선행 작업" · "후행 작업" 속성이 생긴다. 서로를 막는 순환은 거부한다. */}
      {canEditStructure && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={dependenciesOn}
            disabled={busy}
            onChange={(e) => void onDependencies(e.target.checked)}
            data-testid="db-dependencies-switch"
          />
          종속 관계
          <span className="text-xs text-neutral-400">{dependenciesOn ? '끄면 일반 관계형 속성으로 남습니다' : '작업 사이의 선후를 둡니다'}</span>
        </label>
      )}
      {/* 지운 속성(PR-1 · F-03-02) — 이 패널이 서야 읽는 조각이다(번들 예산). 속성을 고칠 수 있는 사람에게만 선다(나만 보는 뷰의 패널에도 구조 권한이 없으면 없다 — OV-2). */}
      {canEditStructure && <DeletedProperties workspaceId={workspaceId} dataSourceId={dataSourceId} onRestored={onRestored} />}
    </Popover>
  )
}
