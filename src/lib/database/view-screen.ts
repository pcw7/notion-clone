/**
 * 뷰 하나를 그릴 준비 — 데이터베이스 화면이 서버에서 읽는 것 전부 (IB-1a · F-04-14 · F-04-13 · 정본 §3.5 [보강 IB-1])
 *
 * 전에는 `db/[databaseId]/page.tsx` 의 `renderView` 앞쪽(JSX 없는 준비)이었다. 본문 안의 데이터베이스가 같은 표를 그 자리에서 쓰려면(IB-1b)
 * 브라우저가 같은 준비를 JSON 으로 받아야 하는데, 준비를 두 벌 만들면 반드시 어긋난다 — 그래서 **함수 하나**로 뽑고 화면도 라우트
 * (`GET …/databases/{id}/screen`)도 그것을 부른다. 질의의 수와 차례는 옮기기 전과 같다(글자 그대로 옮겼다).
 *
 * 입력의 `rowLimit` · `toolbar` 는 전에 `widget` 하나가 가르던 두 갈래의 뜻이다 — 처음 몇 행을 읽나(null 이면 뷰의 `loadLimit`) · 도구줄만 쓰는 것
 * (필터의 사람 · 행 이름 · 알림 · 연산자 목록 · automation 배지 · AI 자리)을 읽나. 대시보드의 위젯은 도구줄이 없고, 본문 안의 표(IB-3)는 뒤의 셋을 뺀다
 * (`extras`).
 * `readToday` 는 보는 사람의 오늘(쿠키는 요청 컨텍스트에서만 읽힌다 — 시험이 부르려고 밖에서 받는다 · 읽는 자리는 전과 같다).
 *
 * 권한은 안에서 부르는 함수들이 저마다 본다 — 돌려주는 `access` · `contentAccess` · `viewAccess` 는 표시용이다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { BoardSettings } from '@/app/w/[workspaceId]/db/[databaseId]/group-panel'
import type { ChartSettings, MapSettings } from '@/app/w/[workspaceId]/db/[databaseId]/view-toolbar'
import type { BoardGroupJson, GroupProperty } from '@/app/w/[workspaceId]/db/[databaseId]/database-board'
import type { LaneJson } from '@/app/w/[workspaceId]/db/[databaseId]/sub-grouped-board'
import { getDatabase, type DatabaseAccess, type DatabaseDetail } from './database.ts'
import { databaseLockState, type LockState } from '../permissions/lock.ts'
import { readForm } from './form.ts'
import { listViewNotices } from './view-notices.ts'
import type { ViewDetail, ViewSummary } from './view-read.ts'
import { readDashboard } from './dashboard.ts'
import { readDashboardFilterState } from './dashboard-filter-read.ts'
import { cardParentsOnlyPair, filterColumnsOf, nestsSubItems, showsParentsOnly, subItemPairOf } from './view-columns.ts'
import { queryRows } from './query.ts'
import { computeCalculations } from './calculate.ts'
import { queryGroups, type GroupRowLimit } from './group.ts'
import { queryGroupColumnCalculations, queryGroupSummary } from './group-calculations.ts'
import { usesRelativeDate } from './relative-date.ts'
import { loadRelationLabels, relationIdsIn } from './relation.ts'
import { loadPeopleNames, peopleIdsOf } from './people.ts'
import { computeRollups, EMPTY_ROLLUP_PAGE } from './rollup.ts'
import { MAX_ROLLUP_ROWS } from './rollup-functions.ts'
import { paintedRowColorRules, rowColorKey } from './row-color-rules.ts'
import { computeRowColors } from './row-colors.ts'
import { formulaPlanOf } from './formula-plan.ts'
import { groupLabel } from './board-drag.ts'
import { chartValueFormat } from './chart-geometry.ts'
import type { NumberFormat } from './number-format.ts'
import { variantOf } from './list-layout.ts'
import { isGroupableType } from './property-types.ts'
import { rowJson } from './http.ts'
import { readOperatorCatalog } from './operator-catalog.ts'
import { filterLeaves, filterPeopleIds, filterRowIds, liveSorts } from './filter-draft.ts'
import { readLiveTemplate } from './template.ts'
import { withReadTransaction } from '../db/tx.ts'
import { resolveMapBy } from './map.ts'
import { queryMapPins } from './map-query.ts'
import { isYm, isYmd, monthGrid, weekGrid, weekStartOf } from './calendar.ts'
import { queryCalendar, queryTimeline } from './calendar-query.ts'
import { windowForToday } from './timeline-geometry.ts'
import { readGalleryCovers } from './gallery-covers.ts'
import { dbAutomationBadge } from '../automation/db-automation.ts'
import { splitLinkedAccess } from './linked-access.ts'
import { readAiConfig } from '../ai/config.ts'
import { aiEntryFor } from '../ai/usage.ts'

/**
 * 주소의 `?v=` 로 고르는 뷰 — 데이터베이스 화면과 본문 안의 표의 라우트가 같은 규칙이다.
 * 붙인 소스의 원본을 못 보면 그 소스의 뷰는 열리지 않는다(2l-2 · `openView`). 기본 뷰는 그런 뷰를 건너뛴 첫 뷰다. 그런 뷰를 고른 주소 ·
 * 열 뷰가 하나도 없는 그릇은 `blocked`("접근 권한 없음" — 2l-3 · 탭은 그대로 선다). `chosen` 은 `blocked` 가 없을 때 열 뷰(없는 `?v=` 면 기본 뷰).
 */
export function chooseView<V extends { readonly id: string; readonly dataSourceId: string }>(
  views: readonly V[],
  dataSources: readonly { readonly id: string; readonly readable: boolean }[],
  v: unknown,
): { readonly openable: readonly V[]; readonly blocked: V | undefined; readonly chosen: V } {
  const hiddenSources = new Set(dataSources.filter((s) => !s.readable).map((s) => s.id))
  const openable = views.filter((view) => !hiddenSources.has(view.dataSourceId))
  const blocked =
    views.find((view) => view.id === v && hiddenSources.has(view.dataSourceId)) ??
    (openable.length === 0 ? views[0] : undefined)
  return { openable, blocked, chosen: openable.find((view) => view.id === v) ?? openable[0] }
}

/** 탭 하나 — 원본을 볼 수 없는 소스의 뷰는 `dataSourceId` 가 null 이다(그 id 는 원본의 것이다). */
export type ViewTab = Pick<ViewSummary, 'id' | 'name' | 'type' | 'personal'> & { readonly dataSourceId: string | null }

/** 탭 줄(`view-tabs.tsx`)이 받는 값. */
export type ViewTabsHead = {
  readonly views: readonly ViewTab[]
  /** 모두의 뷰를 만들고 · 이름 · 종류 · 차례를 바꾸고 · 지울 수 있나(구조 — 잠그면 닫힌다). 내 나만 보는 뷰는 이것과 상관없이 볼 수 있으면 고친다(OV-2). */
  readonly canEdit: boolean
  /**
   * 나만 보는 뷰를 더할 수 있나(OV-2) — 열 수 있는 뷰가 있으면 볼 수만 있는 사람 · 잠긴 데이터베이스에도 선다(서버: 볼 수 있으면 · 잠겨도). 구조를 고칠 수
   * 있는 사람(`canEdit`)에게는 "모두에게 보이기 · 나만 보기" 고르기가 함께 선다.
   */
  readonly canAddPersonal: boolean
  /** CSV 로 내보낼 수 있나(VE-1) — 모든 행을 볼 수 있고 내보내기 정책이 막지 않았다. */
  readonly canExport: boolean
  /** CSV 의 행을 합칠 수 있나(CV-2) — 모든 행을 보고 행을 만들 수 있다. */
  readonly canMerge: boolean
  /** 뷰를 더할 때 고를 소스 — 볼 수 있는 것만. */
  readonly sources: readonly { readonly id: string; readonly name: string; readonly owned: boolean }[]
}

/**
 * 탭 줄의 값 — 데이터베이스 화면과 본문 안의 표의 묶음이 같은 식이다(IB-2a · 정본 §3.5 [보강 IB-1] ⑮). 모두 표시용이다 — 명령은 서버가 다시 묻는다.
 * `closed` 는 열 수 있는 뷰가 없는 때(고른 뷰의 원본을 볼 수 없다 · 뷰가 없다) — 탭만 서고 고칠 것이 없다(치우는 길은 "데이터 소스"의 떼기다).
 */
export function viewTabsOf(input: {
  readonly views: readonly ViewSummary[]
  readonly database: Pick<DatabaseDetail, 'dataSources'> & { readonly access: DatabaseAccess }
  readonly locked: boolean
  readonly mayExport: boolean
  readonly closed: boolean
}): ViewTabsHead {
  const { views, database, locked, mayExport, closed } = input
  const readable = database.dataSources.filter((source) => source.readable)
  const ids = new Set(readable.map((source) => source.id))
  return {
    views: views.map(({ id, name, type, dataSourceId, personal }) => ({ id, name, type, personal, dataSourceId: ids.has(dataSourceId) ? dataSourceId : null })),
    canEdit: !closed && database.access.canEditStructure && !locked,
    canAddPersonal: !closed,
    canExport: !closed && database.access.canViewAllRows && mayExport,
    canMerge: !closed && database.access.canViewAllRows && database.access.canCreateRows,
    sources: closed ? [] : readable.map(({ id, name, owned }) => ({ id, name, owned })),
  }
}

export type ViewScreenInput = {
  readonly database: { readonly value: DatabaseDetail & { readonly access: DatabaseAccess } }
  readonly view: { readonly value: ViewDetail }
  readonly search: string | null
  readonly m: string | string[] | undefined
  readonly w: string | string[] | undefined
  readonly lock: LockState | null
  /** 처음 읽을 행 수 — null 이면 뷰의 `loadLimit`(대시보드의 위젯 · 본문 안의 표는 작게). */
  readonly rowLimit: number | null
  /**
   * 그룹마다 처음 읽을 행 수(본문 안 — 그룹이 걸린 표 · 목록 · 갤러리 · 보드의 열 · IB-2b · IB-5a). 주면 그리지 않는 평평한 첫 페이지는 읽지 않는다.
   * 없으면 그룹마다 뷰의 `loadLimit` 이고, 평평한 첫 페이지도 함께 읽어 그 행의 관계 · 사람 이름을 싣는다(데이터베이스 화면 · 위젯).
   */
  readonly groupRowLimit?: GroupRowLimit
  /** 도구줄만 쓰는 것(필터의 사람 · 행 이름 · 알림, 그리고 아래 `extras` 의 것)을 읽나 — 위젯은 읽지 않는다. */
  readonly toolbar: boolean
  /**
   * 데이터베이스 화면의 도구줄에만 서는 것(연산자 목록 · automation 배지 · AI 자리)도 읽나 — 주지 않으면 `toolbar` 와 같다. 본문 안의 표(IB-3)는 읽지
   * 않는다: 배지와 AI 자리는 서지 않고, 연산자 목록은 뷰와 상관없이 같아 따로 한 번만 받는다(`GET …/filter-operators`).
   */
  readonly extras?: boolean
  /** 보는 사람의 오늘 — 화면은 `readViewerToday(ctx)`(쿠키는 요청 컨텍스트에서만 읽힌다). */
  readonly readToday: () => Promise<string>
}

const NOT_FOUND = { ok: false, reason: 'not_found' } as const

/**
 * 뷰 하나의 화면에 필요한 서버 읽기 전부. 못 보는 것 · 없는 것은 `not_found` 하나(가르지 않는다 — 화면은 `notFound()`).
 */
export async function readViewScreen(ctx: SessionContext, input: ViewScreenInput) {
  const { database, view, search, m, w, lock, rowLimit, groupRowLimit, toolbar, extras = toolbar } = input
  const isBoard = view.value.type === 'board'
  // 표 · 목록의 그룹(G-1 · 정본 [보강 G-1]) — 그룹 기준이 있으면 보드와 같은 읽기로 그룹마다 첫 페이지를 받는다
  const isTableLike = view.value.type === 'table' || view.value.type === 'list'
  const isGroupedRows = isTableLike && view.value.groupBy !== null
  const isGallery = view.value.type === 'gallery'
  // 갤러리의 그룹(G-3a · 정본 [보강 G-3]) — 그룹마다 한 덩이의 카드 격자
  const isGroupedGallery = isGallery && view.value.groupBy !== null
  const isCalendar = view.value.type === 'calendar'
  // 차트(CH-2) — 행을 그리지 않는다. X축 = 묶는 속성 · Y값 = 그 그룹의 계산(없으면 개수)을 그룹 요약 하나로 받아 SVG 로 그린다
  const isChart = view.value.type === 'chart'
  // 타임라인(TL-2) — 날짜 속성의 기간을 가로 막대로. 처음 창은 보는 사람의 오늘 근처(이후의 창은 화면이 따로 묻는다)
  const isTimeline = view.value.type === 'timeline'
  // 지도(MP-2) — 행을 표처럼 그리지 않는다. 장소 칸에 값이 있는 처음 100개를 핀으로(Leaflet 은 이 뷰를 그릴 때만 받는다)
  const isMap = view.value.type === 'map'
  // 폼(7a-3) — 행을 그리지 않는다. 도구막대 · 표 자리에 편집 화면이 선다(정본 §3.6 끝 [보강] 폼 ⑧)
  const isForm = view.value.type === 'form'
  // 대시보드(DB-1 ① · DB-2) — 행을 읽지 않는다. 배치와 위젯 목록만 읽고, 위젯은 저마다 따로 읽힌다(`WidgetContent`)
  const isDashboard = view.value.type === 'dashboard'
  const form = isForm ? await readForm(ctx, view.value.id) : null
  if (form !== null && !form.ok) return NOT_FOUND
  const dashboard = isDashboard && toolbar ? await readDashboard(ctx, view.value.id) : null
  if (dashboard !== null && !dashboard.ok) return NOT_FOUND
  // 대시보드의 전체 필터(DG-1) — 합친 컬럼 · 이 사람이 보는 필터 · 위젯의 힌트
  const dashboardFilter = dashboard === null ? null : await readDashboardFilterState(ctx, view.value.databaseId, view.value.id)
  // 캘린더의 보이는 달(2g-2) — 주소의 `m`(`YYYY-MM`). 없으면 이번 달(UTC — 화면의 "오늘" 단추가 보는 사람의 달로 옮긴다).
  const calendarMonth = isYm(m) ? m : new Date().toISOString().slice(0, 7)
  // 하위 항목이 켜진 표 · 목록은 최상위 행만 먼저 읽는다 — 자식은 토글을 펼 때 읽는다(2b-2 · 행 라우트와 같은 규칙).
  // 검색 중에도 트리다 — 맞은 자손을 가진 행이 맥락 행으로 선다(H-1). 필터는 표시 범위의 층에(P-1) — 행 라우트와 같은 규칙.
  // 평평한 목록(P-3)이면 트리가 없다 — 표에 짝을 넘기지 않고(토글 · 들여쓰기 없음), 표시 범위가 어떤 행이 들어오는지를 정한다.
  const subItemPair = nestsSubItems(view.value.type) ? subItemPairOf(view.value.columns) : null
  const subItems = subItemPair !== null && view.value.subItemDisplay === 'nested' ? subItemPair : null
  const flatSubItems = subItemPair !== null && subItems === null ? subItemPair : null
  // 갤러리는 부모만(2f-1 · 행 라우트와 같은 규칙) — 펴지 않는다.
  const parentsOnly = showsParentsOnly(view.value.type) ? cardParentsOnlyPair(view.value.columns, view.value.subItemDisplay) : null
  // 보는 사람의 오늘(시간대 쿠키 · `time-zone-cookie.tsx` 가 쓴다) — 상대 날짜 그룹(B-3)과 상대 날짜 필터(R-1)가 같은 날을 쓴다
  const viewerToday = await input.readToday()
  const readFlatPage = () =>
    queryRows(ctx, view.value.dataSourceId, {
      // 이 사람이 실제로 보는 필터 · 정렬(2h-1 — 개인 것이 공유 것을 대체한다)
      filter: view.value.effectiveFilter,
      sorts: view.value.effectiveSorts,
      // 정렬이 없으면 이 뷰의 수동 순서(10n-59)
      manualOrderViewId: view.value.id,
      // 위젯은 처음 25줄(DB-2 ④) — 더는 "더 보기" · "전체로 열기"
      limit: rowLimit ?? view.value.loadLimit,
      ...(subItems === null ? {} : { tree: { parentPropertyId: subItems.parentPropertyId, under: null } }),
      ...(subItems === null ? {} : { treeScope: { parentPropertyId: subItems.parentPropertyId, scope: view.value.subItemFilterScope } }),
      ...(flatSubItems === null ? {} : { flatScope: { parentPropertyId: flatSubItems.parentPropertyId, scope: view.value.subItemFilterScope } }),
      ...(parentsOnly === null ? {} : { tree: { parentPropertyId: parentsOnly.parentPropertyId, under: null } }),
      search,
      today: viewerToday,
    })
  // 그룹마다의 행만 그린다 — 평평한 첫 페이지를 읽지 않는다(입력의 `groupRowLimit` 주석)
  const groupsOnly = (isGroupedRows || isGroupedGallery) && groupRowLimit !== undefined
  const [flatPage, catalog, board, chartPage, mapPage] = await Promise.all([
    isBoard || isCalendar || isForm || isChart || isTimeline || isMap || isDashboard || groupsOnly ? null : readFlatPage(),
    // 필터 패널의 연산자 드롭다운이 이것을 그린다 — 코드에 박지 않는다(F-03-17). 위젯에는 도구줄이 없다.
    extras ? readOperatorCatalog() : [],
    isBoard || isGroupedRows || isGroupedGallery
      ? queryGroups(ctx, view.value.id, { search, today: viewerToday, ...(groupRowLimit === undefined ? {} : { rowLimit: groupRowLimit }) })
      : null,
    isChart ? queryGroupSummary(ctx, view.value.id, { search, today: viewerToday }) : null,
    isMap ? queryMapPins(ctx, view.value.id, { search, today: viewerToday }) : null,
  ])
  if (mapPage !== null && !mapPage.ok) return NOT_FOUND
  // 그룹 프로퍼티가 지워진 보드(`not_grouped`)는 아래에서 "그룹 기준을 고르라"로 그린다. 다른 실패는 못 보는 것과 같다.
  if (board !== null && !board.ok && board.reason !== 'not_grouped') return NOT_FOUND
  // 뷰를 읽은 뒤 그룹 속성이 지워졌다 — 표 · 목록 · 갤러리는 평평하게 그리므로 이제 그 페이지가 있어야 한다
  const tablePage = groupsOnly && board !== null && !board.ok ? await readFlatPage() : flatPage
  if (tablePage !== null && !tablePage.ok) return NOT_FOUND
  if (chartPage !== null && !chartPage.ok && chartPage.reason !== 'not_grouped') return NOT_FOUND

  const { name, access: granted } = database.value

  // ── 데이터 소스(8e-2 · F-04-23) ──
  // 이 뷰가 보는 소스. 소스가 둘 이상이면 그 이름이 탭 줄 위에 서고(노션: *"you'll see the data source's name above the horizontal bar of
  // views"*), 표의 이름(관계형의 반대쪽 이름 기본값 · 표의 접근성 이름)도 소스의 것이다. 하나면 데이터베이스 이름이 그 자리다(정본 ③).
  const sources = database.value.dataSources
  const multiSource = sources.length > 1
  const currentSource = sources.find((source) => source.id === view.value.dataSourceId) ?? null
  const tableName = multiSource && currentSource !== null ? currentSource.name : name
  // 데이터베이스 잠금(7f-2) — 페이지가 읽은 것(`lock`)으로 구조 화면을 닫는다(머리와 같은 규칙)
  const access = lock?.locked ? { ...granted, canEditStructure: false } : granted
  // 붙인 소스의 뷰(2l-3 · N-2) — 칸 · 행 · 속성은 원본의 권한, 뷰 안의 차례 · 열 집계 · 기본 템플릿은 그릇의 권한(머리말 ·
  // `linked-access.ts`). 원본의 잠금은 원본의 구조를 닫는다.
  const ownerId = currentSource !== null && !currentSource.owned ? currentSource.ownerDatabaseId : null
  const original = ownerId === null ? null : await getDatabase(ctx, ownerId)
  const originalLock = ownerId === null ? null : await databaseLockState(ctx, ownerId)
  // 나만 보는 뷰(OV-2)면 이 뷰의 설정 · 같은 그룹 안의 손 순서는 볼 수 있으면 열린다 — 구조(`contentAccess` · `access`)는 그대로. 가르는 곳은 이 함수 하나다
  const { access: contentAccess, viewAccess } = splitLinkedAccess(
    access,
    original === null
      ? null
      : original.ok
        ? originalLock?.locked
          ? { ...original.value.access, canEditStructure: false }
          : original.value.access
        : 'hidden',
    view.value.personalView,
  )
  // DB automation(5b-3a) — 그 표(소스)의 전체 권한이 있을 때만 배지가 온다(정의의 문과 같다 · 없으면 null). 실행 쪽이 보는 잠금은 소스의
  // 원본 데이터베이스의 것이다 — 붙인 소스면 원본의 잠금.
  const automationBadge = extras ? await dbAutomationBadge(ctx, view.value.dataSourceId) : null
  const automationLocked = (ownerId === null ? lock : originalLock)?.locked ?? false
  // AI 로 속성 · 뷰 추가(BA-4) — 구조를 고칠 수 있고(잠김 포함 · 위 `access`) AI 를 쓸 수 있을 때만(표시 전용 — 서버가 다시 묻는다). 더하는 표는 데이터베이스가
  // 소유한 **첫 소스**라서, 지금 보는 뷰가 그 소스의 것일 때만 선다(붙인 남의 표 · 둘째 소스를 보면서 다른 표에 더하는 어긋남을 막는다).
  const showsFirstOwnedSource = sources.find((source) => source.owned)?.id === view.value.dataSourceId
  const aiExtend =
    extras && access.canEditStructure && showsFirstOwnedSource && (await aiEntryFor(ctx, readAiConfig())).state === 'ready'
  const columns = view.value.columns
  // 지워진 속성의 정렬 키를 뺀다. 그대로 두면 다른 키를 고친 저장까지 서버가 거부한다
  // (`filter-draft.ts` 머리말).
  // 거를 수 있는 컬럼으로 묻는다 — 셀 컬럼으로만 물으면 고유 ID · 수식(2j-3)의 정렬 키가 도구줄에서 사라진다(서버는 그 키로 정렬하는데).
  const sorts = liveSorts(view.value.effectiveSorts, new Map(filterColumnsOf(columns).map((c) => [c.propertyId, c.type])))

  // ── 보드 ──
  const groupBy = view.value.groupBy
  const groupColumn = groupBy === null ? undefined : columns.find((c) => c.propertyId === groupBy.property_id)
  const groupProperty: GroupProperty | null =
    groupColumn !== undefined && isGroupableType(groupColumn.type)
      ? {
          id: groupColumn.propertyId,
          name: groupColumn.name,
          type: groupColumn.type,
          // 날짜로 묶는 단위(B-1) — 서버가 읽은 것(저장값 · 없으면 월)
          dateUnit: board !== null && board.ok ? board.value.dateUnit : null,
          // 숫자로 묶는 구간의 크기(B-2)
          numberSize: board !== null && board.ok ? board.value.numberSize : null,
          // 숫자 표시 형식(NF-1) — 구간 머리의 두 끝
          ...(groupColumn.numberFormat === undefined ? {} : { numberFormat: groupColumn.numberFormat }),
          // 뷰가 고른 날짜 형식(DF-2) — 단위가 "일" 인 머리
          ...(groupColumn.dateFormat === undefined ? {} : { dateFormat: groupColumn.dateFormat }),
          // 글로 묶는 방식(B-2b)
          textMode: board !== null && board.ok ? board.value.textMode : null,
          // 상대 날짜 그룹(B-3) — 서버가 쓴 오늘("새로 만들기"의 날짜)
          today: board !== null && board.ok ? board.value.today : null,
        }
      : null
  // 하위 그룹(B-4b · 보드의 가로줄) — 가로줄 속성 · 가로줄들(칸의 행은 JSON 으로)
  const subPage = board !== null && board.ok ? board.value.sub : null
  const subColumn = subPage === null ? undefined : columns.find((c) => c.propertyId === subPage.propertyId)
  const subProperty: GroupProperty | null =
    subPage !== null && subColumn !== undefined && isGroupableType(subColumn.type)
      ? { id: subColumn.propertyId, name: subColumn.name, type: subColumn.type, dateUnit: subPage.dateUnit, numberSize: subPage.numberSize, textMode: subPage.textMode, today: subPage.today, ...(subColumn.numberFormat === undefined ? {} : { numberFormat: subColumn.numberFormat }), ...(subColumn.dateFormat === undefined ? {} : { dateFormat: subColumn.dateFormat }) }
      : null
  const lanes: LaneJson[] =
    subPage === null
      ? []
      : subPage.groups.map((l) => ({
          ...l,
          cells: Object.fromEntries(Object.entries(l.cells).map(([k, c]) => [k, { ...c, rows: c.rows.map(rowJson) }])),
        }))
  const groups: BoardGroupJson[] =
    board !== null && board.ok ? board.value.groups.map((g) => ({ ...g, rows: g.rows.map(rowJson) })) : []
  // 그룹마다의 첫 페이지를 그리는 차례로 — 하위 그룹이 있으면 열의 행은 비어 있고 칸이 싣는다
  const groupRows = subPage === null ? groups.flatMap((g) => g.rows) : lanes.flatMap((l) => groups.flatMap((g) => l.cells[g.key]?.rows ?? []))
  // 그룹 머리의 계산(2d-3) — 서버가 살아 있다고 본 것만(`liveGroupCalculation`). 이름은 숨긴 컬럼에서도 찾는다.
  const liveCalculation = board !== null && board.ok ? board.value.calculation : null
  const calculationColumn = liveCalculation === null ? undefined : columns.find((c) => c.propertyId === liveCalculation.property_id)
  const groupCalculation =
    liveCalculation === null
      ? null
      : {
          propertyId: liveCalculation.property_id,
          propertyName: calculationColumn?.name ?? '',
          fn: liveCalculation.function,
          // 숫자 표시 형식(NF-1) — 머리의 합계 · 평균
          ...(calculationColumn?.numberFormat === undefined ? {} : { numberFormat: calculationColumn.numberFormat }),
        }
  // 표 · 목록 · 갤러리도 그룹 패널을 연다(G-1 · G-3a) — 그룹이 없어도 된다(`allowNone` — "그룹 없애기")
  const boardSettings: BoardSettings | undefined = isBoard || isTableLike || isGallery
    ? {
        allowNone: !isBoard,
        groupBy,
        groups:
          groupProperty === null
            ? []
            : groups.map((g) => ({
                key: g.key,
                label: groupLabel(groupProperty.type, groupProperty.name, g, { ...groupProperty, labelToday: viewerToday }),
                count: g.count,
                hidden: g.hidden,
              })),
        // 하위 그룹(B-4c) — 보드에서만 그룹 패널에 "하위 그룹" 칸이 선다
        ...(isBoard
          ? {
              sub: {
                subGroupBy: view.value.subGroupBy,
                lanes: lanes.map((l) => ({
                  key: l.key,
                  label: subProperty === null ? l.key : groupLabel(subProperty.type, subProperty.name, l, { ...subProperty, labelToday: viewerToday }),
                  count: l.count,
                  hidden: l.hidden,
                })),
              },
            }
          : {}),
      }
    : undefined

  // ── 차트 ── 도구줄의 "차트" 패널(종류 · X축 · Y값 · 그룹 보이기)은 이 뷰의 설정을 고칠 수 있는 사람에게만(CH-2 ⑤ · 내 나만 보는 뷰는 볼 수 있으면 — OV-2)
  const chartSummary =
    chartPage !== null && chartPage.ok && groupColumn !== undefined && isGroupableType(groupColumn.type)
      ? {
          ...chartPage.value,
          propertyName: groupColumn.name,
          ...(groupColumn.numberFormat === undefined ? {} : { numberFormat: groupColumn.numberFormat }),
          calculationName: view.value.columns.find((c) => c.propertyId === chartPage.value.calculation?.property_id)?.name ?? null,
          // Y 값의 표시 형식(DF-2) — 값의 단위가 그 속성의 것인 계산에만
          ...((): { valueFormat?: NumberFormat } => {
            const y = view.value.columns.find((c) => c.propertyId === chartPage.value.calculation?.property_id)
            const valueFormat = chartValueFormat(chartPage.value.calculation?.function ?? null, y?.numberFormat)
            return valueFormat === undefined ? {} : { valueFormat }
          })(),
          // 쌓기(CH-5) — 하위 그룹 속성의 이름(라벨에 쓴다)
          sub:
            chartPage.value.sub === null
              ? null
              : {
                  ...chartPage.value.sub,
                  propertyName: view.value.columns.find((c) => c.propertyId === chartPage.value.sub?.propertyId)?.name ?? '',
                  numberFormat: view.value.columns.find((c) => c.propertyId === chartPage.value.sub?.propertyId)?.numberFormat,
                },
        }
      : null
  const chartSub = chartSummary === null ? null : chartSummary.sub
  const chartSettings: ChartSettings | undefined =
    isChart && viewAccess.canEditStructure
      ? {
          layout: view.value.chart,
          groupBy,
          subGroupBy: view.value.subGroupBy,
          // 쌓기의 하위 그룹들(CH-6) — 패널의 "쌓기 표시"
          stackGroups:
            chartSub === null
              ? []
              : chartSub.groups.map((g) => ({
                  key: g.key,
                  label: groupLabel(chartSub.propertyType, chartSub.propertyName, g, chartSub),
                  count: g.count,
                  hidden: g.hidden,
                })),
          groups:
            chartSummary === null
              ? []
              : chartSummary.groups.map((g) => ({
                  key: g.key,
                  label: groupLabel(chartSummary.propertyType, chartSummary.propertyName, g, chartSummary),
                  count: g.count,
                  hidden: g.hidden,
                })),
        }
      : undefined

  // 표 · 보드를 새로 마운트하는 기준. 뷰 · 종류 · 필터 · 정렬 · 그룹 · 컬럼(이름 · 보임)이 바뀌면
  // 불러온 행과 커서가 무효다(F-04-15) — 옛 커서로 이어 붙이면 순서가 섞인다.
  // 고유 ID 의 접두사도 넣는다(2a-2) — 표는 컬럼을 자기 상태로 들고 있어서, 기준에 없으면 접두사를 바꿔도 옛 접두사를 그린다.
  //   빠뜨린 채 처음 만들었고 e2e 가 잡았다.
  const contentKey = JSON.stringify([
    view.value.id,
    view.value.type,
    view.value.effectiveFilter,
    view.value.effectiveSorts,
    groupBy,
    // 하위 그룹(B-4b)도 — 바꾸면 보드가 가로줄째 다시 선다
    view.value.subGroupBy,
    // 타입도 넣는다(2c-2) — 표는 컬럼을 자기 상태로 들고 있어서, 타입을 바꾼 뒤에도 옛 타입으로 칸을 그린다.
    // 집계 함수도(2d-2) — 바꾸면 표가 새 값으로 다시 선다(값은 서버 렌더가 준다).
    // 수식의 식도(2i-3a) — 고치면 표가 새 계획으로 다시 선다(표는 컬럼을 자기 상태로 든다).
    columns.map((c) => [
      c.propertyId,
      c.name,
      c.visible,
      c.type,
      c.type === 'unique_id' ? c.uniqueId.prefix : null,
      c.calculation ?? null,
      c.type === 'formula' ? c.formula.source : null,
      // AI 자동 채우기의 설정(AF-1) — 켜고 바꾸면 머리의 ✦ · 칸의 단추가 새 설정으로 선다(표는 컬럼을 자기 상태로 든다)
      c.autofill ?? null,
      // 숫자 표시 형식(NF-1) — 바꾸면(남이 바꿔도) 칸 · 집계 · 그룹 머리가 새 형식으로 다시 선다
      c.numberFormat ?? null,
    ]),
    // 하위 항목을 켜고 끄면 같은 뷰가 트리 ↔ 평평한 표로 바뀐다(2b-2) — 읽은 행(최상위만 ↔ 전부)이 무효다. 이름 · 보임은 그대로라
    // 이것이 없으면 끈 뒤에도 최상위 행만 남는다(e2e 가 잡았다).
    subItems?.parentPropertyId ?? null,
    // 하위 항목의 표시 범위(P-1) · 표시 방식(P-3 · 카드 뷰는 K-1) — 바꾸면 필터가 걸리는 층 · 들어오는 행 · 트리 여부가 달라져 읽은 행이 무효다
    subItemPairOf(view.value.columns) === null ? null : [view.value.subItemFilterScope, view.value.subItemDisplay],
    // 검색어(2e-2) — 바뀌면 읽은 행 · 커서가 무효다(필터와 같은 이유).
    search,
    // 상대 날짜 필터(R-1)의 오늘 — 시간대가 바뀌거나 날이 넘어 서버가 새 오늘로 거르면 읽은 행이 무효다. 표는 읽은 행을 자기 상태로
    // 들어(`useState(props.rows)`) 새로 받은 서버 렌더의 행을 그대로는 받지 않는다 — 오늘이 바뀌면 다시 선다(R-1b · 판이 잡은 흔들림)
    usesRelativeDate(view.value.effectiveFilter) ? viewerToday : null,
    // 갤러리 레이아웃(2f-2) — 미리보기를 켜고 끄면 서버 렌더가 미리보기를 다시 읽는다. 갤러리 컴포넌트는 미리보기를 상태로 든다.
    isGallery || isBoard ? view.value.gallery : null,
    // 캘린더(2g-2) — 보이는 달 · 날짜 속성이 바뀌면 읽은 행이 무효다.
    isCalendar ? [calendarMonth, view.value.calendar, isYmd(w) ? w : null] : null,
  ])
  const visibleColumns = columns.filter((column) => column.visible)
  // 캘린더의 행 — 그 달의 격자(6주) 기간에 걸친 것만(2g-1 `queryCalendar`). 날짜 속성이 지워졌으면 읽지 않고 "고르라"를 그린다.
  // 격자는 주의 시작 요일부터(C-3) — 서버가 읽는 기간과 화면의 격자가 같다
  // 주 보기(C-5)면 그 주 — 주소의 `w`, 없으면 보는 사람의 오늘이 든 주
  const calendarWeek = weekStartOf(isYmd(w) ? w : viewerToday, view.value.calendar.week_start)
  const calendarGrid =
    view.value.calendar.view_range === 'week'
      ? weekGrid(calendarWeek, view.value.calendar.week_start)
      : monthGrid(calendarMonth, view.value.calendar.week_start)
  // 지도의 설정(MP-2) — 이 뷰의 설정을 고칠 수 있는 사람에게만(내 나만 보는 뷰는 볼 수 있으면 — OV-2). 지도가 실제로 쓰는 장소 속성(저장된 것이 없거나 지워졌으면 첫 장소 속성)
  const mapSettings: MapSettings | undefined =
    isMap && viewAccess.canEditStructure
      ? {
          layout: view.value.map,
          effectiveMapBy: resolveMapBy(
            view.value.map.map_by,
            view.value.columns.filter((c) => c.type === 'place').map((c) => c.propertyId),
          ),
        }
      : undefined
  const timelineWindow = isTimeline ? windowForToday(viewerToday, view.value.timeline.zoom) : null
  const timelinePage =
    timelineWindow !== null && view.value.timeline.date_property_id !== null
      ? await queryTimeline(ctx, view.value.id, { from: timelineWindow.from, to: timelineWindow.to, search, today: viewerToday })
      : null
  const calendarPage =
    isCalendar && view.value.calendar.date_property_id !== null
      ? await queryCalendar(ctx, view.value.id, { from: calendarGrid.from, to: calendarGrid.to, search, today: viewerToday })
      : null
  // 갤러리의 카드 미리보기(2f-2) — 첫 페이지의 행마다 본문의 첫 이미지. 그 뒤("더 보기")의 것은 행 라우트가 함께 준다.
  // 그룹 덩이(G-3a ②) · 보드(BC-1 — 미리보기를 켠 보드만)면 모든 그룹의 첫 페이지 카드의 것을 한 번에
  const galleryCardIds =
    (isGroupedGallery || isBoard) && board !== null && board.ok
      ? groupRows.map((r) => r.id)
      : (tablePage?.value.rows.map((r) => r.id) ?? [])
  const galleryCovers =
    (isGallery || isBoard) && view.value.gallery.cover !== 'none' ? await readGalleryCovers(ctx, view.value.gallery, galleryCardIds) : {}
  const variant = variantOf(view.value.type)

  // ── relation 칸의 제목 ──
  // 캐시의 id 는 걸러지지 않았다(마이그레이션 0024). 제목은 권한 · 휴지통을 거르는 한 곳(`loadRelationLabels`)에서 받아
  // 첫 화면과 함께 내려준다 — 마운트 뒤에 받으면 칩이 빈 채로 한 번 그려졌다가 채워진다. 그 뒤에 온 행("더 보기")의 것은
  // 화면이 `POST /relation-labels` 로 받는다.
  const relationPropertyIds = visibleColumns.filter((c) => c.type === 'relation').map((c) => c.propertyId)
  // 캘린더(CC-1)는 그 달의 행 — 카드에 보이는 속성의 이름 · 값을 같은 길로 준비한다(보이는 속성에 그 종류가 없으면 아래에서 읽지 않는다)
  // 타임라인(DP-1)도 같다 — 막대에 보이는 속성이 서므로 첫 창의 행으로 준비한다(그 뒤의 창은 화면의 훅이 같은 길로 묻는다)
  const calendarRows =
    calendarPage !== null && calendarPage.ok
      ? calendarPage.value.rows
      : timelinePage !== null && timelinePage.ok
        ? timelinePage.value.rows
        : null
  const firstRows = tablePage !== null ? tablePage.value.rows : (calendarRows ?? groupRows)
  // 피크의 이전 · 다음 행(8n-3a · 정본 §3.6 [보강] 페이지 열기 모드 ⑦) — 이 화면이 그린 행의 순서(첫 페이지 · 보드는 그룹 차례대로 · 캘린더는
  // 그 달의 행). 그 순서에 없는 행(검색 · 필터에 빠졌다 · "더 보기" 뒤 · 펼친 하위 항목)이면 둘 다 없다.
  const drawnOrder = (calendarPage !== null && calendarPage.ok
    ? calendarPage.value.rows
    : timelinePage !== null && timelinePage.ok
      ? timelinePage.value.rows
      : mapPage !== null && mapPage.ok
        ? mapPage.value.pins.map((p) => ({ id: p.rowId }))
        : firstRows).map((r) => r.id as string)
  const relation =
    relationPropertyIds.length === 0
      ? { labels: {}, icons: {} }
      : await loadRelationLabels(ctx, relationIdsIn(firstRows, relationPropertyIds))

  // ── 사람 칸의 이름(6g-2) ── 첫 화면의 행에 든 사람만 — 그 뒤에 온 행의 것은 화면이 `GET /people?ids=` 로 받는다(`use-people-names.ts`).
  // 활동 중인 사람만 준다 — 떠난 사람은 칩이 "떠난 사용자"(정본 §3.5 [보강] 사람 속성 ⑥).
  const peoplePropertyIds = visibleColumns.filter((c) => c.type === 'people').map((c) => c.propertyId)
  const peopleNames =
    peoplePropertyIds.length === 0
      ? {}
      : await loadPeopleNames(ctx, peopleIdsOf(firstRows.flatMap((row) => peoplePropertyIds.map((id) => row.properties[id]))))
  // 필터에 든 사람의 이름(6g-2b) — 칩 · 패널이 이름으로 그린다(숨긴 컬럼으로도 거른다 — 컬럼 전부에서 타입을 본다)
  // OR · 묶음이 든 필터도 같다(FG-1 — 패널이 트리를 그대로 편집하므로 규칙이 어느 깊이에 있든 이름을 묻는다)
  // 대시보드의 칩 · 패널은 전체 필터(열쇠)와 합친 컬럼으로(DG-1)
  const filterRules = filterLeaves(dashboardFilter === null ? view.value.effectiveFilter : dashboardFilter.filter)
  const filterTypes = new Map(filterColumnsOf(dashboardFilter === null ? columns : dashboardFilter.columns).map((c) => [c.propertyId, c.type]))
  const filterPeople = toolbar ? filterPeopleIds(filterRules, filterTypes) : []
  const filterPeopleNames = filterPeople.length === 0 ? {} : await loadPeopleNames(ctx, filterPeople)
  // 필터에 든 행의 제목(10n-45) — relation "포함" 의 값은 행 id 라 칩이 제목 맵으로 그린다(볼 수 없는 행 · 지워진 행을 가른다)
  const filterRows = toolbar ? filterRowIds(filterRules, filterTypes) : []
  const filterRowTitles = filterRows.length === 0 ? {} : (await loadRelationLabels(ctx, filterRows)).labels

  // ── rollup 칸의 값 ──
  // 값은 행에 없다 — 어디에도 저장하지 않고 **읽을 때 계산한다**(정본 §3.5 [보강] rollup v1 · 보는 사람마다 다르다).
  // 제목 맵과 같은 자리에서 첫 화면 것을 함께 계산한다. 그 뒤에 온 행("더 보기" · 새 행)의 것은 화면이
  // `POST /rollup-values` 로 받는다(`use-rollup-values.ts`). 보드 · 갤러리의 카드 배지도 이 값으로 선다(10n-33) — 보드는 열마다 첫 페이지라
  // 한 번에 물을 수 있는 수(`MAX_ROLLUP_ROWS`)를 넘을 수 있다 — 넘는 것은 화면이 묻는다(답에 없는 행은 아직 묻지 않은 행이다).
  // 열의 상태(결과가 수 · 날짜인가 · 물려받는 형식)는 "속성" 패널이 숨긴 롤업에도 묻는다(DF-2) — 그릴 칸이 없으면 행 없이 묻는다(값 질의가 없다)
  const drawsRollups =
    (tablePage !== null || isBoard || isGroupedRows || isGroupedGallery || calendarRows !== null) && visibleColumns.some((c) => c.type === 'rollup')
  const computed = !columns.some((c) => c.type === 'rollup')
    ? null
    : await computeRollups(ctx, view.value.dataSourceId, drawsRollups ? firstRows.slice(0, MAX_ROLLUP_ROWS).map((row) => row.id) : [])
  const rollupValues = computed !== null && computed.ok ? computed.value : EMPTY_ROLLUP_PAGE

  // ── 조건부 색(RC-1 · RC-2) ── 첫 화면의 행은 여기서 판정해 함께 준다(색 없는 첫 그림이 없다 — `use-row-colors.ts`). 칠하는 뷰 · 규칙은
  // `paintedRowColorRules` — 표 · 목록 · 보드 · 캘린더 · 타임라인
  const paintedRules = paintedRowColorRules(view.value.type, view.value.rowColors)
  const columnTypes = new Map(
    columns.map((c) => [c.propertyId, c.type === 'formula' ? `formula:${c.formula.resultType}` : c.type]),
  )
  const rowColors = paintedRules.length > 0
    ? {
        key: rowColorKey(paintedRules, (id) => columnTypes.get(id)),
        today: viewerToday,
        colors: await computeRowColors(ctx, view.value, firstRows.map((row) => row.id as string), { today: viewerToday }),
      }
    : undefined

  // ── 수식 칸의 값(2i-3a) ── 서버가 계산해 주지 않는다 — 계획(표의 속성 **전부** · 저장된 식 · 옵션 이름 · 지금)만 내려주고 화면이 그 행의
  // 칸으로 계산한다(`formula-plan.ts` 머리말 — 같은 행만 읽으므로 새로 알려 주는 것이 없다). 보드 · 갤러리의 카드 배지도 이 계획으로 선다(10n-34).
  const formulaPlan = formulaPlanOf(columns, new Date())

  // ── 열 집계(2d-2 · F-04-16) ── 필터를 지난 행 전부로 계산한다(첫 페이지와 무관 · `calculate.ts`). 표 모양만 그린다.
  const calculations =
    tablePage === null || variant !== 'table' || isGallery
      ? {}
      : await computeCalculations(ctx, view.value.dataSourceId, view.value.effectiveFilter, view.value.columns, search, viewerToday,
          // 하위 항목 트리면 표시 범위의 층에서만(P-1 ⑤ — 행 라우트와 같은 규칙)
          subItemPair === null ? null : { parentPropertyId: subItemPair.parentPropertyId, scope: view.value.subItemFilterScope })
  // 그룹 덩이마다(G-2d · 정본 [보강 G-1] ⑨) — 그 그룹의 행 전부로. 한 질의로 모든 그룹의 값을 · 표 모양만
  const groupColumnCalculations =
    isGroupedRows && variant === 'table'
      ? await queryGroupColumnCalculations(ctx, view.value.id, view.value.columns, { search, today: viewerToday }).then((r) =>
          r.ok ? r.value : {},
        )
      : {}

  // ── 기본 템플릿(F-08-03) ──
  // 뷰는 **살아 있는 템플릿일 때만** id 를 준다(`readView` · §3.3-176). 버튼이 그 이름을 말하므로 이름까지 읽는다 —
  // "이 표의 살아 있는 템플릿인가"를 묻는 곳은 한 함수다(`readLiveTemplate`).
  const defaultTemplateId = view.value.defaultTemplateId
  const defaultRow =
    defaultTemplateId === null
      ? null
      : await withReadTransaction((tx) => readLiveTemplate(tx, ctx, view.value.dataSourceId, defaultTemplateId))
  const defaultTemplate = defaultRow === null ? null : { id: defaultRow.id, title: defaultRow.title }
  // 지운 속성의 조건을 뺀 알림 중 내가 아직 보지 않은 것(RT-3) — 대시보드 · 위젯은 필터가 없다
  const filterNotices = isDashboard || !toolbar ? [] : await listViewNotices(ctx, view.value.id)

  return {
    ok: true,
    value: {
      form, dashboard, dashboardFilter, calendarMonth, subItems, viewerToday, tablePage, catalog, board, mapPage,
      name, sources, multiSource, tableName, access, contentAccess, viewAccess, automationBadge, automationLocked, aiExtend,
      columns, sorts, groupBy, groupProperty, subProperty, lanes, groups, groupCalculation, boardSettings, chartSummary, chartSettings,
      contentKey, visibleColumns, calendarWeek, mapSettings, timelineWindow, timelinePage, calendarPage, galleryCovers, variant,
      drawnOrder, relation, peopleNames, filterPeopleNames, filterRowTitles, rollupValues, rowColors, formulaPlan, calculations,
      groupColumnCalculations, defaultTemplate, filterNotices,
      isBoard, isTableLike, isGroupedRows, isGallery, isGroupedGallery, isCalendar, isChart, isTimeline, isMap, isDashboard,
    },
  } as const
}

/** 준비의 결과 — 화면 · 라우트가 쓰는 이름. */
export type ViewScreen = Extract<Awaited<ReturnType<typeof readViewScreen>>, { readonly ok: true }>['value']
