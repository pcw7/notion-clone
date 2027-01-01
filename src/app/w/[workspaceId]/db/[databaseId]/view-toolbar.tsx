'use client'

/**
 * 뷰 도구줄 — 필터 · 정렬 · 속성 (F-04-09 · F-04-10 · F-04-12)
 *
 * 규칙은 `filter-draft.ts` 에 있다. 이 파일은 도구줄을 그리고 저장을 부른다. 패널마다의 파일이 내용을 그린다(HC-8) — `filter-panel` ·
 * `sort-panel` · `group-panel` · `gallery-panel` · `calendar-settings-panel` · `open-mode-panel` · `properties-panel` · `chart-panel` ·
 * `map-panel` · `row-color-panel`. 모두 눌러서 열 때에야 읽는다.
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

import type { FilterNode, SortKey } from '@/lib/database/filter'
import {
  describeFilterChips,
  describeRule,
  filterLeaves,
  readDraft,
  type RowTitleMap,
} from '@/lib/database/filter-draft'
import type { GroupBy } from '@/lib/database/group'
import type { ToolsPanel } from '@/lib/database/inline-tools'
import { useFilterRequest, type FilterRequest } from './column-signals'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import type { FilterableType } from '@/lib/database/filter'
import { filterColumnsOf, isSortable, type ViewColumn } from '@/lib/database/view-columns'
import { announceColumnWraps, onColumnWraps, withWraps, wrapAllState, wrapsOf, type ColumnWraps } from '@/lib/database/column-wraps'
import { setColumnVisible, setNumberFormat, updateView, type ApiResult } from './table-api'
import { disableSubItems, enableSubItems, publishPersonalView, resetPersonalView, setDependencies, setShowAs, setColumnDateLook, setPersonalView } from './table-api-panels'
import type { RollupPage } from '@/lib/database/rollup-functions'
import type { PeopleNames } from './cell-view'
import { ViewSearch } from './view-search-box'
import type { GalleryLayout } from '@/lib/database/gallery'
import type { OpenPagesIn } from '@/lib/database/open-pages'
import type { SubItemDisplay, SubItemFilterScope } from '@/lib/database/sub-item-scope'
import type { ViewCalendarLayout } from '@/lib/database/calendar'
import type { ChartLayout } from '@/lib/database/chart'
import type { MapLayout } from '@/lib/database/map'
import type { RowColorRule } from '@/lib/database/row-color-rules'
import type { BoardSettings } from './group-panel'

// 차트 패널의 내용은 "차트" 단추를 누를 때에야 읽는다(CH-6 · 번들 예산)
const ChartPanel = dynamic(() => import('./chart-panel'))
// 필터 패널(트리 편집 · FG-1)도 같다 — 규칙 · 그룹 편집의 JS 를 처음 받는 몫에서 뺀다
const FilterPanel = dynamic(() => import('./filter-panel'))
// 지도 패널도 같다(MP-2)
const MapPanel = dynamic(() => import('./map-panel'))
// 조건부 색 패널(RC-1)은 눌러서 연다 — 받는 동안에도 다른 것을 만질 수 있게 경계를 세운다(`ssr: false`)
const RowColorPanel = dynamic(() => import('./row-color-panel'), { ssr: false })
// 나머지 패널도 눌러서 열 때에야 읽는다(HC-8) — 색 패널과 같이 경계를 세운다(받는 동안 도구줄 밖까지 멈추지 않는다)
const SortPanel = dynamic(() => import('./sort-panel'), { ssr: false })
const GroupPanel = dynamic(() => import('./group-panel'), { ssr: false })
const GalleryPanel = dynamic(() => import('./gallery-panel'), { ssr: false })
const CalendarPanel = dynamic(() => import('./calendar-settings-panel'), { ssr: false })
const OpenModePanel = dynamic(() => import('./open-mode-panel'), { ssr: false })
const PropertiesPanel = dynamic(() => import('./properties-panel'), { ssr: false })

type Panel = 'filter' | 'sort' | 'properties' | 'group' | 'gallery' | 'calendar' | 'chart' | 'map' | 'open' | 'colors'

/** 지도의 설정(MP-2) — 지도 뷰이고 구조를 고칠 수 있는 사람에게만 온다. `effectiveMapBy` 는 지도가 실제로 쓰는 장소 속성이다. */
export type MapSettings = {
  readonly layout: MapLayout
  readonly effectiveMapBy: string | null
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
  verticalLines = true,
  rollupColumns = {},
  readOnly = false,
  initialPanel = null,
  dashboard,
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
  /** 표 모양의 뷰 — "속성" 패널에 "모든 열 줄바꿈"(WR-1) · "세로 구분선"(VL-1)이 선다. */
  tableView?: boolean
  /** 표의 세로 구분선(VL-1) — 표 모양의 뷰에만 온다. */
  verticalLines?: boolean
  /**
   * 아무것도 저장하지 않는다(IB-3 · 본문의 제안 모드 — 뷰를 고치는 것은 제안이 될 수 없다). `canEdit` 를 내리는 것으로는 모자라다 — 그러면 필터 ·
   * 정렬이 **나만의 것**으로 저장된다. 걸린 조건의 칩 · 검색 · 잠긴 그룹 패널은 그대로다.
   */
  readOnly?: boolean
  /** 설 때 열어 둘 패널(IB-3) — 본문에서 접혀 있던 도구줄을 안내("숨긴 그룹" …)가 폈을 때. 설 때 한 번만 본다. */
  initialPanel?: ToolsPanel | null
  /**
   * 대시보드의 전체 필터(DG-1) — 필터만 선다(정렬 · 속성 · 검색 없음). `columns` · `filter` 는 속성 열쇠의 것이고, 고치면 **늘 나만의 것**으로
   * 저장한다("모두에게 저장" 은 `canEdit`). 패널의 속성 이름 옆에 "위젯 4개 중 3개" 를 적는다.
   */
  dashboard?: { readonly widgetTotal: number; readonly widgetCounts: Readonly<Record<string, number>> }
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
  const types = useMemo(() => {
    const map = new Map<string, FilterableType>(filterColumns.map((c) => [c.propertyId, c.type]))
    // 대시보드의 가려진 규칙(DG-1)은 "지워진 속성" 으로 보이되 다른 규칙을 고쳐 저장할 때 잃지 않는다 — 서버가 원래 규칙으로 돌린다
    if (dashboard !== undefined) for (const leaf of filterLeaves(filter)) if (!map.has(leaf.property_id)) map.set(leaf.property_id, 'rich_text')
    return map
  }, [filterColumns, filter, dashboard])
  const columnNotes =
    dashboard === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(dashboard.widgetCounts).map(([key, count]) => [key, `위젯 ${dashboard.widgetTotal}개 중 ${count}개`]),
        )
  /** 필터를 모두의 것으로 저장하는가 — 대시보드는 늘 나만의 것(DG-1). */
  const savesShared = canEdit && dashboard === undefined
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
            {dashboard === undefined && (
              <ToolbarButton label="정렬" count={sorts.length} active={panel === 'sort'} testId="db-sort-button" panel="sort" onClick={() => toggle('sort')} />
            )}
          </>
        )}
        {!readOnly && canEdit && rowColors !== undefined && (
          <ToolbarButton label="색" name="조건부 색" count={rowColors.rules.length} active={panel === 'colors'} testId="db-row-color-button" panel="colors" onClick={() => toggle('colors')} />
        )}
        {canEdit && dashboard === undefined && (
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
          {dashboard === undefined && <ViewSearch key={viewId} search={search ?? null} />}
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
              run(() => (savesShared ? updateView(workspaceId, viewId, { filter: next }) : setPersonalView(workspaceId, viewId, { filter: next })))
            }
            columnNotes={columnNotes}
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
            {...(tableView
              ? {
                  wrapAll: { state: wrapState, onToggle: toggleWrapAll },
                  lines: { state: verticalLines, onToggle: () => void run(() => updateView(workspaceId, viewId, { showVerticalLines: !verticalLines })) },
                }
              : {})}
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
