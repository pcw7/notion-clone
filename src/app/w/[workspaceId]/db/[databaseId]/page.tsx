/**
 * 풀페이지 데이터베이스 — `/w/{workspaceId}/db/{databaseId}`
 *
 * 정본: 04-database-views.md F-04-14(풀페이지) · F-04-01(뷰 컨테이너) · F-04-02(Table) · F-04-03(Board)
 *       03-database-core.md F-03-16(셀 편집) · F-03-17(페이지네이션)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 첫 화면은 서버가 한 번에 읽는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 표 · 뷰 탭 · 컬럼 · 첫 페이지 행을 여기서 읽어 내려준다. 클라이언트가 마운트 뒤에
 * `GET /rows` 를 부르면 빈 표가 한 번 그려졌다가 채워진다. 그 뒤의 쓰기와 "더 보기"는
 * 클라이언트가 API 로 한다.
 *
 * `GET /api/.../views/[viewId]/rows` 와 **같은 함수를 같은 순서로** 부른다
 * (`getView` → `queryRows`). 보드는 `GET /groups` 와 같은 `queryGroups` 다. 필터·정렬·그룹은
 * 뷰에 저장된 것을 쓰고 URL 에서 받지 않는다 — 같은 링크를 연 두 사람이 같은 행을 본다
 * (F-03-17: "뷰 설정은 공유 상태다").
 *
 * ──────────────────────────────────────────────────────────────────────
 * 뷰 종류가 화면을 고른다 (보드 4b조각)
 * ──────────────────────────────────────────────────────────────────────
 *
 * `view.type === 'board'` 면 보드, 그 외(table · list)는 표 컴포넌트다 — list 는 **같은 컴포넌트의 다른 모양**
 * (`variant="list"` · F-04-04 · `lib/database/list-layout.ts`)이고 제목을 맨 앞에 세운다.
 * 보드인데 그룹 프로퍼티가 지워졌으면(`groupBy: null` · `not_grouped`) "그룹 기준을 고르라"는
 * 상태를 보여준다. 자동으로 다른 속성을 고르지 않는다(HANDOFF §3.2-26).
 *
 * ──────────────────────────────────────────────────────────────────────
 * `?v=` 가 없는 뷰를 가리키면 기본 뷰를 보여준다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-04-01: *"삭제된 뷰의 `?v=` 딥링크로 접근 → 기본 뷰로 리다이렉트 + 토스트.
 * 404 로 떨어뜨리지 않는다."* 링크를 저장해 둔 사람이 표 자체에 못 들어오면 안 된다.
 * 토스트는 아직 없다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 붙인 소스의 뷰 (2l-2 · 2l-3 · F-04-13)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 다른 데이터베이스의 소스를 붙인 뷰는 원본을 볼 수 있어야 열린다(서버의 뷰 게이트). 볼 수 없는 사람이 그 탭을 고르면 탭 줄은 그대로 두고
 * 내용 자리에 "접근 권한 없음"을 그린다 — 뷰 이름은 그릇의 것이지만 소스 이름 · 컬럼 · 행은 원본의 것이다. 고르지 않았으면 그런 뷰를
 * 건너뛴 첫 뷰가 기본이다.
 *
 * 열리는 붙인 뷰의 동작은 **서버가 묻는 쪽**을 따른다(N-2 · `linked-access.ts`): 칸 · 행 · 속성 · 옵션 · 템플릿은 원본의 권한
 * (`contentAccess`), 뷰 안의 차례 · 열 집계 · 그룹 숨기기 · 기본 템플릿은 그릇의 권한(`viewAccess`), 보드의 카드 끌기 · 칼럼 메뉴는 둘 다.
 * 전에는 교집합 하나로 열어 그릇은 볼 수만 있고 원본은 고칠 수 있는 사람에게 칸이 닫혔다(§3.2-139 ① 의 과소 표시). 도구줄 · 탭 ·
 * 소스 창은 뷰의 것이라 그릇의 권한 그대로다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 대시보드 (DB-2 · F-04-20 · 정본 [보강 DB-1] ④)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 대시보드 뷰는 행을 읽지 않고 위젯(다른 뷰)을 격자로 그린다(`dashboard-view.tsx`). 위젯마다 **이 화면과 같은 읽기 · 같은 컴포넌트**
 * (`renderView` 의 위젯 모양 — 처음 25줄 · 도구줄 · 창 · 피크 없이)를 `Suspense` 경계 안에서 따로 부른다(동시에 셋까지 · 차례대로).
 * "전체로 열기" 는 `?view=<위젯 id>` — 탭 줄은 그 대시보드를 고른 채 "← 대시보드" 가 서고, 내용은 위젯 뷰의 보통 화면이다(도구줄이 위젯
 * 뷰를 고친다). 위젯은 탭 줄에 서지 않는다(`listViews` 는 `database_view` 만).
 */

import Link from '@/app/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'

import { isUuid } from '@/lib/ids'
import { requirePageSession } from '@/lib/auth/page-session'
import { feedClock } from '@/lib/database/row-feed'
import { currentChangeCursor } from '@/lib/database/change-log'
import { getDatabase, listDatabaseAncestors, type DatabaseAccess, type DatabaseDetail } from '@/lib/database/database'
import { databaseLockState, lockNote, type LockState } from '@/lib/permissions/lock'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import type { SessionContext } from '@/lib/auth/session-context'
import { readForm } from '@/lib/database/form'
import { frozenEdge } from '@/lib/database/frozen-columns'
import { getView, listViewNotices, listViews, type ViewDetail, type ViewSummary } from '@/lib/database/view'
import { readDashboard } from '@/lib/database/dashboard'
import { createGate, dashboardGrid, widgetBodyPx, WIDGET_READ_CONCURRENCY, WIDGET_ROW_LIMIT, type Gate } from '@/lib/database/dashboard-grid'
import { DashboardView, WidgetUnavailable } from './dashboard-view'
import { cardParentsOnlyPair, filterColumnsOf, isCardView, nestsSubItems, showsParentsOnly, subItemPairOf } from '@/lib/database/view-columns'
import { queryRows } from '@/lib/database/query'
import { computeCalculations } from '@/lib/database/calculate'
import { normalizeSearch } from '@/lib/database/search'
import { queryGroupColumnCalculations, queryGroups, queryGroupSummary } from '@/lib/database/group'
import { readViewerToday } from '@/lib/settings/time-zone-cookie'
import { usesRelativeDate } from '@/lib/database/relative-date'
import { ViewerTodaySync } from './viewer-today-sync'
import { SearchTermProvider } from './search-term'
import { RenderedChangeCursor } from './use-table-changes'
import { loadRelationLabels, relationIdsIn } from '@/lib/database/relation'
import { loadPeopleNames, peopleIdsOf } from '@/lib/database/people'
import { computeRollups, EMPTY_ROLLUP_PAGE } from '@/lib/database/rollup'
import { MAX_ROLLUP_ROWS } from '@/lib/database/rollup-functions'
import { formulaPlanOf } from '@/lib/database/formula-plan'
import { groupLabel } from '@/lib/database/board-drag'
import { listColumns, variantOf } from '@/lib/database/list-layout'
import { isGroupableType } from '@/lib/database/property-types'
import { rowJson } from '@/lib/database/http'
import { readOperatorCatalog } from '@/lib/database/operator-catalog'
import { filterLeaves, filterPeopleIds, filterRowIds, liveSorts } from '@/lib/database/filter-draft'
import { readLiveTemplate } from '@/lib/database/template'
import { withReadTransaction } from '@/lib/db/tx'
import { ExportButton } from '../../export-button'
import { mayDownloadOffline } from '@/lib/offline/offline-page'
import { OfflineDatabaseButton } from './offline-database-button'
import { DatabaseTitle } from './database-title'
import { DatabaseTable } from './database-table'
import { GroupedRows } from './grouped-rows'
import { SubGroupedBoard, type LaneJson } from './sub-grouped-board'
import { DatabaseBoard, type BoardGroupJson, type GroupProperty } from './database-board'
import { listTeamspaceDestinations } from '@/lib/block/move-page'
import { databaseTrail } from '@/lib/block/breadcrumb'
import { DatabaseTrailNav } from './database-trail'
import { MovePageControl } from '../../[pageId]/move-page-control'
import { LockButton } from '../../[pageId]/lock-button'
import { SharePanel } from '../../[pageId]/share-panel-control'
import { DeletePageButton } from '../../[pageId]/delete-page-button'
import { DuplicateDatabaseButton } from './duplicate-database-button'
import { PageIconControl } from '../../[pageId]/page-icon-control'
import { ViewTabs } from './view-tabs'
import { FormEditor } from './form-editor'
import { ViewToolbar, type BoardSettings, type ChartSettings, type MapSettings } from './view-toolbar'
import { FilterNoticeBanner } from './filter-notice-banner'
import { DatabaseMap } from './database-map-lazy'
import { mapTileUrl, MAX_MAP_PINS, resolveMapBy } from '@/lib/database/map'
import { queryMapPins } from '@/lib/database/map-query'
import { SearchEmpty } from './view-search'
import { DatabaseGallery } from './database-gallery'
import { DatabaseCalendar } from './database-calendar'
import { DatabaseChart } from './database-chart-lazy'
import { DatabaseTimeline } from './database-timeline-lazy'
import { isYm, isYmd, monthGrid, weekGrid, weekStartOf } from '@/lib/database/calendar'
import { queryCalendar, queryTimeline } from '@/lib/database/calendar-query'
import { windowForToday } from '@/lib/database/timeline-geometry'
import { readGalleryCovers } from '@/lib/database/gallery-covers'
import { TemplatePanel } from './template-panel'
import { DataSourcePanel, type DataSourceEntry } from './data-source-panel'
import { AutomationPanel } from './automation-panel'
import { dbAutomationBadge } from '@/lib/automation/db-automation'
import type { DataSourceSummary } from '@/lib/database/data-source'
import { splitLinkedAccess } from '@/lib/database/linked-access'
import { asBlockId } from '@/lib/ids'
import { databaseHref } from '@/lib/database/open-pages'
import { PeekPageContent } from '../../[pageId]/peek-page-content'
import { RowPeek } from './row-peek'
import { peekNeighbors, rowOpenHref } from '@/lib/database/open-pages'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'
import { DocumentTitle } from '../../document-title'
import { LiveScreenHead } from '../../live-screen-head'
import { noAccessState } from '@/lib/permissions/access-request'
import { NoAccess } from '../../[pageId]/no-access-lazy'
import { AiBuildButton } from '../../ai-build-button'
import { readAiConfig } from '@/lib/ai/config'
import { aiEntryFor } from '@/lib/ai/usage'

/** "데이터 소스" 창의 항목 — 소스마다 그 소스를 보는 첫 뷰(열기 · 떼기 뒤의 이동)를 단다. */
function panelSourcesOf(
  sources: readonly DataSourceSummary[],
  views: readonly { readonly id: string; readonly dataSourceId: string }[],
): DataSourceEntry[] {
  return sources.map((source) => ({
    id: source.id,
    name: source.name,
    owned: source.owned,
    readable: source.readable,
    ownerDatabaseId: source.ownerDatabaseId,
    firstViewId: views.find((v) => v.dataSourceId === source.id)?.id ?? null,
  }))
}

const firstOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null

export default async function DatabasePage({
  params,
  searchParams,
}: PageProps<'/w/[workspaceId]/db/[databaseId]'>) {
  const { workspaceId, databaseId } = await params
  const { v, q, m, w, peek, view: widgetParam, share } = await searchParams
  // 읽기 전의 시각 — 화면이 구독할 때 들고 가 그 사이의 변경을 메운다(#250 · `use-table-changes.ts`)
  const renderedAt = feedClock()
  // 같은 뜻의 변경 기록 커서(RT-1) — 서버가 여럿이어도 · 다시 떠도 맞는 판정. 얻지 못하면 옛 길(`renderedAt`)만
  const renderedCursor = await currentChangeCursor().catch(() => null)
  // 뷰 검색어(2e · F-04-27) — 주소의 `q`. 뷰에 저장하지 않는다. 서버가 다듬는다(빈 글 · 상한).
  const search = normalizeSearch(Array.isArray(q) ? q[0] : q)

  const ctx = await requirePageSession(workspaceId)
  // uuid 가 아니면 질의가 pg 형식 오류로 죽는다. "없다"와 구분할 이유가 없다.
  if (!isUuid(databaseId)) notFound()

  // 볼 수 없는 표는 없는 표와 같다(HANDOFF §3.3-31) — 단, **이 워크스페이스의 멤버에게** 살아 있는 풀페이지 데이터베이스면 접근 요청 화면이다
  // (RQ-2 · 정본 [보강 RQ-2] ① — 페이지 화면과 같다 · 제목은 싣지 않는다). 없는 것 · 휴지통 · 인라인 · 다른 워크스페이스는 여전히 404 이고,
  // 밖의 사람은 이 화면에 들어오지 못한다(`requirePageSession` — 데이터베이스 주소는 밖의 사람에게 404 · 정본 [보강] 접근 요청 ⑩ (b)).
  const database = await getDatabase(ctx, databaseId)
  if (!database.ok) {
    const noAccess = await noAccessState(ctx, databaseId, 'database')
    if (noAccess === null) notFound()
    return (
      <>
        <DocumentTitle title={SCREEN_TITLES.noAccess} />
        <NoAccess workspaceId={workspaceId} pageId={databaseId} requested={noAccess.requested} target="database" />
      </>
    )
  }

  // 옮길 수 있는 teamspace 최상위(7c-8) — 페이지 화면과 같은 목록이다. 페이지 대상은 주지 않는다: 풀페이지 표는
  // 최상위 사이에서만 옮긴다(본문 참조가 없다 · move-page.ts).
  const moveTeamspaces = await listTeamspaceDestinations(ctx)
  // 경로(I-4c) — 인라인 데이터베이스면 그 데이터베이스가 놓인 페이지들(볼 수 있는 것만). 최상위면 빈 목록(전과 같은 두 칸)
  const ancestors = await listDatabaseAncestors(ctx, databaseId)

  const views = await listViews(ctx, databaseId)
  if (!views.ok || views.value.length === 0) notFound()
  // 붙인 소스의 원본을 못 보면 그 소스의 뷰는 열리지 않는다(2l-2 · `openView`). 기본 뷰는 그런 뷰를 건너뛴 첫 뷰다. 그런 뷰를 고른 주소 ·
  // 열 뷰가 하나도 없는 그릇은 "접근 권한 없음"을 그린다(2l-3 · 머리말) — 탭은 그대로 선다(뷰 이름은 그릇의 것이다).
  const hiddenSources = new Set(database.value.dataSources.filter((s) => !s.readable).map((s) => s.id))
  const openable = views.value.filter((view) => !hiddenSources.has(view.dataSourceId))
  const blocked =
    views.value.find((view) => view.id === v && hiddenSources.has(view.dataSourceId)) ??
    (openable.length === 0 ? views.value[0] : undefined)
  if (blocked !== undefined) {
    const lock = await databaseLockState(ctx, databaseId)
    const canEditStructure = database.value.access.canEditStructure && !lock?.locked
    const blockedTrail = databaseTrail({ workspaceId, ancestors, database: { id: databaseId, name: database.value.name, icon: database.value.icon } })
    return (
      <main className="flex min-h-screen min-w-0 flex-col gap-6 px-10 py-12">
        {/* 탭 제목(10d-7b) — 그 데이터베이스의 이름 · 탭 아이콘(IC-1) — 그 아이콘 */}
        <LiveScreenHead kind="database" eventId={databaseId} trail={blockedTrail} />
        <DatabaseTrailNav workspaceId={workspaceId} databaseId={databaseId} trail={blockedTrail} />
        <div className="group/header flex flex-col gap-2">
          <PageIconControl
            workspaceId={workspaceId}
            pageId={databaseId}
            kind="database"
            initialIcon={database.value.icon}
            readOnly={!canEditStructure}
          />
          <DatabaseTitle
            workspaceId={workspaceId}
            databaseId={databaseId}
            trail={blockedTrail}
            canEdit={canEditStructure}
          />
        </div>
        <div className="flex flex-col gap-1">
          <p className="px-1 text-sm font-medium text-neutral-400" data-testid="db-source-name">
            접근 권한 없음
          </p>
          <ViewTabs
            workspaceId={workspaceId}
            databaseId={databaseId}
            views={views.value}
            currentId={blocked.id}
            // 이 뷰의 메뉴(이름 · 복제 · 지우기)는 서버가 열지 않는다 — 다른 탭에서 고친다. 치우는 길은 "데이터 소스"의 떼기다.
            canEdit={false}
            sources={[]}
          />
        </div>
        {canEditStructure && (
          <div className="flex justify-end">
            <DataSourcePanel
              workspaceId={workspaceId}
              databaseId={databaseId}
              databaseName={database.value.name}
              sources={panelSourcesOf(database.value.dataSources, views.value)}
              currentSourceId={blocked.dataSourceId}
            />
          </div>
        )}
        <div
          role="status"
          data-testid="db-no-access"
          className="flex flex-col gap-1 rounded-lg border border-neutral-200 px-6 py-8 text-sm text-neutral-500 dark:border-neutral-800"
        >
          <p className="font-medium text-neutral-700 dark:text-neutral-200">접근 권한 없음</p>
          <p>이 뷰는 다른 데이터베이스의 데이터 소스를 봅니다. 그 데이터베이스를 볼 수 있는 사람만 내용을 봅니다.</p>
          {canEditStructure && <p>&quot;데이터 소스&quot;에서 이 소스를 떼면 이 탭이 사라집니다(원본은 그대로입니다).</p>}
        </div>
      </main>
    )
  }
  // 위젯을 전체로(DB-2 · 정본 [보강 DB-1] ④) — `?view=<위젯 id>`. 탭 줄은 그 위젯의 대시보드를 고른 채로 서고 "← 대시보드" 로 돌아간다 ·
  // 내용 · 도구줄은 위젯 뷰의 것이다(보통 뷰의 명령으로 고친다). 열 수 없는 위젯(원본을 볼 수 없다 · 지워졌다 · 다른 데이터베이스의 것)이면
  // 없는 `?v=` 처럼 탭의 뷰로 연다.
  const widgetId = firstOf(widgetParam)
  const widget = widgetId !== null && isUuid(widgetId) ? await getView(ctx, widgetId) : null
  const widgetTab =
    widget !== null && widget.ok && widget.value.databaseId === databaseId
      ? openable.find((tab) => tab.id === widget.value.dashboardViewId && tab.type === 'dashboard')
      : undefined
  const current = widgetTab ?? openable.find((view) => view.id === v) ?? openable[0]

  const view = widgetTab !== undefined && widget !== null && widget.ok ? widget : await getView(ctx, current.id)
  if (!view.ok) notFound()

  // 지금 주소(뷰 · 검색 · 달) — 피크를 닫는 주소이고 피크를 여는 주소의 바탕이다(8n-1). 전체로 연 위젯이면 `view`.
  const here = databaseHref(workspaceId, databaseId, {
    ...(widgetTab !== undefined ? { view: view.value.id } : { v: current.id }),
    q: firstOf(q),
    m: firstOf(m),
  })
  const viewerToday = await readViewerToday(ctx)
  const { name, icon } = database.value
  const sources = database.value.dataSources
  const multiSource = sources.length > 1
  const currentSource = sources.find((source) => source.id === view.value.dataSourceId) ?? null
  // 데이터베이스 잠금(7f-2) — 구조를 고칠 수 있어도 잠겨 있으면 구조 화면(속성 · 뷰 · 템플릿 · 이름)을 닫는다. 서버도 `locked` 로
  // 거부한다. 행 · 셀은 그대로다(`canEditContent` · `canCreateRows` 는 건드리지 않는다).
  const lock = await databaseLockState(ctx, databaseId)
  // 누가 · 언제 잠갔나(LO-1) — 풀 수 있는 사람에게만(`databaseLockState` 가 채운다)
  const lockNoteText = lockNote(lock, new Date(), await readViewerTimeZone(ctx))
  const access = lock?.locked ? { ...database.value.access, canEditStructure: false } : database.value.access
  const content = await renderView({
    ctx, workspaceId, databaseId, database, views, view, here, search, m, w, peek: firstOf(peek), renderedAt, lock, widget: null,
  })
  // 오프라인으로 쓰기(OF-4) — 내보내기 정책이 막은 사람에게는 세우지 않는다(라우트가 다시 묻는다 · 페이지의 스위치와 같다)
  const offline = await mayDownloadOffline(ctx)
  const mainTrail = databaseTrail({ workspaceId, ancestors, database: { id: databaseId, name, icon } })

  return (
    // 읽기 전에 받은 변경 기록의 커서(RT-1) — 표 · 보드 · 행 페이지의 구독이 들고 간다(`use-table-changes.ts`)
    <RenderedChangeCursor cursor={renderedCursor}>
    {/* 맞은 글자 강조(V-3) — 지금의 검색어를 칸 · 카드 제목에 내려 준다 */}
    <SearchTermProvider term={search}>
    <main className="flex min-h-screen min-w-0 flex-col gap-6 px-10 py-12">
      {/* 탭 제목(10d-7b) — 그 데이터베이스의 이름(피크로 연 행이 있어도 그대로) */}
      {/* 탭 아이콘(IC-1) — 그 데이터베이스의 아이콘(피크로 연 행의 아이콘은 쓰지 않는다 — 제목과 같다). 둘 다 경로의 지금 칸을 따라간다(ST-7) */}
      <LiveScreenHead kind="database" eventId={databaseId} trail={mainTrail} />
      {/* 상대 날짜 필터(R-1)면 서버의 오늘을 이 기기의 오늘에 맞춘다 — 처음 방문(쿠키 없음)이면 한 번 새로 받는다 */}
      <ViewerTodaySync today={usesRelativeDate(view.value.effectiveFilter) ? viewerToday : null} />
      {/* 좁은 화면(폰)에서는 감는다 — 단추가 늘면(휴지통 T-2) 한 줄이 화면 폭을 넘어 문서가 가로로 흘렀다(10j-2) */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <DatabaseTrailNav workspaceId={workspaceId} databaseId={databaseId} trail={mainTrail} />
        <div className="flex flex-wrap items-center gap-2">
          <LockButton
            lockUrl={`/api/workspaces/${workspaceId}/databases/${databaseId}/lock`}
            locked={lock?.locked ?? false}
            canToggle={lock?.canToggle ?? false}
            hint="잠긴 데이터베이스 — 속성 · 뷰 · 템플릿 · 이름을 고칠 수 없습니다(행과 값은 고칩니다)"
            note={lockNoteText}
          />
          <MovePageControl
            workspaceId={workspaceId}
            pageId={databaseId}
            currentParentId={null}
            currentTeamspaceId={database.value.teamspaceId}
            currentPrivate={database.value.ownerUserId !== null && database.value.ownerUserId === ctx.userId}
            targets={[]}
            teamspaces={moveTeamspaces}
          />
          {/* 풀페이지 표는 워크스페이스 직속이라 페이지 내보내기로는 닿지 않는다(`lib/export/download.ts`). 내보내기 · 공유는 표를 보는 일이다 —
              "만들기만"(모든 행을 볼 수 없다 · 6f-2b-2)에게는 세우지 않는다(누르면 404 다). */}
          {/* "데이터베이스 행"(VE-2) — 모든 행(백업) · 기본 뷰(= 열 수 있는 첫 탭 — 화면이 `?v=` 없이 여는 뷰) · 지금 보는 탭. 서버는 뷰 id 를 다시 판정한다 */}
          {access.canViewAllRows && (
            <ExportButton
              workspaceId={workspaceId}
              rootId={databaseId}
              views={{
                current: { id: current.id, name: current.name, type: current.type },
                default: { id: openable[0].id, name: openable[0].name, type: openable[0].type },
              }}
            />
          )}
          {/* 오프라인으로 쓰기(OF-4) — 첫 뷰의 처음 50행을 읽기 전용으로. "만들기만"이어도 자기가 열 수 있는 행이 온다(같은 행 질의) */}
          {offline && <OfflineDatabaseButton workspaceId={workspaceId} databaseId={databaseId} userId={ctx.userId} />}
          {/* 공유(6f-1) — 페이지와 같은 패널 · 레벨에 "내용 편집"이 선다 · 웹 게시 절은 없다 */}
          {access.canViewAllRows && <SharePanel workspaceId={workspaceId} pageId={databaseId} kind="database" initialOpen={firstOf(share) === '1'} />}
          {/* 휴지통으로(28번 트랙 T-2 · 정본 [보강 T-1]) — 그 데이터베이스의 "내용 편집" 이 있을 때만(서버가 다시 묻는다). 지우면 놓인 페이지로
              (인라인이면 그 페이지 — 경로의 마지막 조상) · 최상위면 워크스페이스 홈 */}
          {/* 복제(29번 트랙 D-4) — 원본을 볼 수 있는 사람(복제는 원본을 고치지 않는다 · 사본의 자리에 만들 수 있는지는 서버가 묻는다) */}
          {access.canViewAllRows && <DuplicateDatabaseButton workspaceId={workspaceId} databaseId={databaseId} />}
          {access.canEditContent && (
            <DeletePageButton workspaceId={workspaceId} pageId={databaseId} childCount={0} parentPageId={ancestors.at(-1)?.id ?? null} />
          )}
        </div>
      </div>

      {/* 아이콘(8c-3b)은 이름 위에 선다 — 페이지 머리와 같다. 고치는 사람은 이름과 같다(구조 · 잠금이면 닫힌다 — `access` 가 이미 담는다). */}
      <div className="group/header flex flex-col gap-2">
        <PageIconControl
          workspaceId={workspaceId}
          pageId={databaseId}
          kind="database"
          initialIcon={icon}
          readOnly={!access.canEditStructure}
        />
        <DatabaseTitle
          workspaceId={workspaceId}
          databaseId={databaseId}
          trail={mainTrail}
          canEdit={access.canEditStructure}
        />
      </div>

      <div className="flex flex-col gap-1">
        {multiSource && currentSource !== null && (
          <p className="flex items-center gap-2 px-1 text-sm font-medium text-neutral-600 dark:text-neutral-300" data-testid="db-source-name">
            {currentSource.name}
            {/* 붙인 소스(2l-3) — 연결 표시와 원본으로 가는 길 */}
            {!currentSource.owned && currentSource.ownerDatabaseId !== null && (
              <Link
                href={`/w/${workspaceId}/db/${currentSource.ownerDatabaseId}`}
                data-testid="db-source-original-link"
                className="rounded px-1.5 py-0.5 text-xs font-normal text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
              >
                ↗ 연결된 소스 — 원본 열기
              </Link>
            )}
          </p>
        )}
        <ViewTabs
          workspaceId={workspaceId}
          databaseId={databaseId}
          views={views.value}
          currentId={current.id}
          canEdit={access.canEditStructure}
          // 이 뷰를 CSV 로(F-04-26 · VE-1) — 모든 행을 볼 수 있고(만들기만은 아니다) 내보내기 정책이 막지 않은 사람. 라우트가 다시 묻는다
          canExport={access.canViewAllRows && offline}
          // 뷰를 더할 소스 — 원본을 못 보는 붙인 소스는 고를 수 없다(서버가 거부한다 · 이름도 없다)
          sources={sources.filter((source) => source.readable).map((source) => ({ id: source.id, name: source.name, owned: source.owned }))}
        />
        {/* 전체로 연 위젯(DB-2) — 탭 줄은 대시보드를 고른 채 · 돌아가는 길과 위젯 이름 */}
        {widgetTab !== undefined && (
          <p className="flex min-w-0 items-center gap-2 px-1 pt-1 text-sm" data-testid="db-widget-full">
            <Link
              href={databaseHref(workspaceId, databaseId, { v: widgetTab.id })}
              data-testid="db-widget-back"
              className="shrink-0 rounded px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              ← 대시보드
            </Link>
            <span data-testid="db-widget-full-name" className="truncate font-medium text-neutral-700 dark:text-neutral-200">
              {view.value.name}
            </span>
          </p>
        )}
      </div>

      {content}
    </main>
    </SearchTermProvider>
    </RenderedChangeCursor>
  )
}

type RenderViewInput = {
  readonly ctx: SessionContext
  readonly workspaceId: string
  readonly databaseId: string
  readonly database: { readonly value: DatabaseDetail & { readonly access: DatabaseAccess } }
  readonly views: { readonly value: readonly ViewSummary[] }
  readonly view: { readonly value: ViewDetail }
  /** 피크를 닫는 주소이자 여는 주소의 바탕 — 위젯이면 그 대시보드의 주소 */
  readonly here: string
  readonly search: string | null
  readonly m: string | string[] | undefined
  readonly w: string | string[] | undefined
  readonly peek: string | null
  readonly renderedAt: ReturnType<typeof feedClock>
  readonly lock: LockState | null
  /** 대시보드의 위젯으로 — 처음 25줄 · 도구줄 · 창 · 피크 없이(DB-2 ④). `rowPx` 는 그 줄의 높이(지도는 칸에 맞춘다) */
  readonly widget: { readonly rowPx: number } | null
}

/**
 * 대시보드의 위젯 하나(DB-2 ④) — 그 위젯 뷰의 보통 읽기 · 보통 화면을 위젯 모양으로. 대시보드의 `Suspense` 경계 안에서 따로 읽힌다(동시에
 * `gate` 만큼 · 배치 차례대로). 읽는 사이에 원본을 볼 수 없게 됐으면 이름 없이 "볼 수 없는 위젯".
 */
async function WidgetContent({
  gate,
  widgetId,
  rowPx,
  ...base
}: Omit<RenderViewInput, 'view' | 'peek' | 'search' | 'widget'> & { readonly gate: Gate; readonly widgetId: string; readonly rowPx: number }) {
  const release = await gate.acquire()
  try {
    const view = await getView(base.ctx, widgetId)
    if (!view.ok) return <WidgetUnavailable />
    return await renderView({ ...base, view, search: null, peek: null, widget: { rowPx } })
  } finally {
    release()
  }
}

/**
 * 뷰 하나의 내용 — 도구줄 · 창 · 그 뷰의 화면 · 행 피크. 첫 화면은 서버가 한 번에 읽는다(머리말). 대시보드의 위젯도 이것을 그대로 부른다
 * (`widget` — 처음 25줄 · 도구줄 · 창 · 피크 없이).
 */
async function renderView({
  ctx, workspaceId, databaseId, database, views, view, here, search, m, w, peek, renderedAt, lock, widget,
}: RenderViewInput): Promise<ReactNode> {
  // 페이지 열기 모드(8n-1 · F-02-20 · 정본 §3.6 [보강] 페이지 열기 모드) — `here` 가 피크를 닫는 주소이고 피크를 여는 주소의 바탕이다. 전체
  // 페이지 뷰는 행 링크가 행 화면으로 간다(`peekBase` null).
  const peekBase = view.value.openPagesIn === 'full_page' ? null : here
  const peekRow = !widget && peek !== null && isUuid(peek) ? asBlockId(peek) : null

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
  if (form !== null && !form.ok) notFound()
  const dashboard = isDashboard && !widget ? await readDashboard(ctx, view.value.id) : null
  if (dashboard !== null && !dashboard.ok) notFound()
  // 한 대시보드에서 동시에 읽는 위젯 수를 묶는다 — 연결 풀을 혼자 쓰지 않고 위 줄부터 차례로 흘러 들어온다
  const widgetGate = createGate(WIDGET_READ_CONCURRENCY)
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
  const viewerToday = await readViewerToday(ctx)
  const [tablePage, catalog, board, chartPage, mapPage] = await Promise.all([
    isBoard || isCalendar || isForm || isChart || isTimeline || isMap || isDashboard
      ? null
      : queryRows(ctx, view.value.dataSourceId, {
          // 이 사람이 실제로 보는 필터 · 정렬(2h-1 — 개인 것이 공유 것을 대체한다)
          filter: view.value.effectiveFilter,
          sorts: view.value.effectiveSorts,
          // 정렬이 없으면 이 뷰의 수동 순서(10n-59)
          manualOrderViewId: view.value.id,
          // 위젯은 처음 25줄(DB-2 ④) — 더는 "더 보기" · "전체로 열기"
          limit: widget ? WIDGET_ROW_LIMIT : view.value.loadLimit,
          ...(subItems === null ? {} : { tree: { parentPropertyId: subItems.parentPropertyId, under: null } }),
          ...(subItems === null ? {} : { treeScope: { parentPropertyId: subItems.parentPropertyId, scope: view.value.subItemFilterScope } }),
          ...(flatSubItems === null ? {} : { flatScope: { parentPropertyId: flatSubItems.parentPropertyId, scope: view.value.subItemFilterScope } }),
          ...(parentsOnly === null ? {} : { tree: { parentPropertyId: parentsOnly.parentPropertyId, under: null } }),
          search,
          today: viewerToday,
        }),
    // 필터 패널의 연산자 드롭다운이 이것을 그린다 — 코드에 박지 않는다(F-03-17). 위젯에는 도구줄이 없다.
    widget ? [] : readOperatorCatalog(),
    isBoard || isGroupedRows || isGroupedGallery ? queryGroups(ctx, view.value.id, { search, today: viewerToday }) : null,
    isChart ? queryGroupSummary(ctx, view.value.id, { search, today: viewerToday }) : null,
    isMap ? queryMapPins(ctx, view.value.id, { search, today: viewerToday }) : null,
  ])
  if (mapPage !== null && !mapPage.ok) notFound()
  if (tablePage !== null && !tablePage.ok) notFound()
  // 그룹 프로퍼티가 지워진 보드(`not_grouped`)는 아래에서 "그룹 기준을 고르라"로 그린다. 다른 실패는 못 보는 것과 같다.
  if (board !== null && !board.ok && board.reason !== 'not_grouped') notFound()
  if (chartPage !== null && !chartPage.ok && chartPage.reason !== 'not_grouped') notFound()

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
  const { access: contentAccess, viewAccess } = splitLinkedAccess(
    access,
    original === null
      ? null
      : original.ok
        ? originalLock?.locked
          ? { ...original.value.access, canEditStructure: false }
          : original.value.access
        : 'hidden',
  )
  // DB automation(5b-3a) — 그 표(소스)의 전체 권한이 있을 때만 배지가 온다(정의의 문과 같다 · 없으면 null). 실행 쪽이 보는 잠금은 소스의
  // 원본 데이터베이스의 것이다 — 붙인 소스면 원본의 잠금.
  const automationBadge = widget ? null : await dbAutomationBadge(ctx, view.value.dataSourceId)
  const automationLocked = (ownerId === null ? lock : originalLock)?.locked ?? false
  // AI 로 속성 · 뷰 추가(BA-4) — 구조를 고칠 수 있고(잠김 포함 · 위 `access`) AI 를 쓸 수 있을 때만(표시 전용 — 서버가 다시 묻는다). 더하는 표는 데이터베이스가
  // 소유한 **첫 소스**라서, 지금 보는 뷰가 그 소스의 것일 때만 선다(붙인 남의 표 · 둘째 소스를 보면서 다른 표에 더하는 어긋남을 막는다).
  const showsFirstOwnedSource = sources.find((source) => source.owned)?.id === view.value.dataSourceId
  const aiExtend =
    !widget && access.canEditStructure && showsFirstOwnedSource && (await aiEntryFor(ctx, readAiConfig())).state === 'ready'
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
      ? { id: subColumn.propertyId, name: subColumn.name, type: subColumn.type, dateUnit: subPage.dateUnit, numberSize: subPage.numberSize, textMode: subPage.textMode, today: subPage.today }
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
  // 그룹 머리의 계산(2d-3) — 서버가 살아 있다고 본 것만(`liveGroupCalculation`). 이름은 숨긴 컬럼에서도 찾는다.
  const liveCalculation = board !== null && board.ok ? board.value.calculation : null
  const groupCalculation =
    liveCalculation === null
      ? null
      : {
          propertyId: liveCalculation.property_id,
          propertyName: columns.find((c) => c.propertyId === liveCalculation.property_id)?.name ?? '',
          fn: liveCalculation.function,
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
                label: groupLabel(groupProperty.type, groupProperty.name, g, groupProperty),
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
                  label: subProperty === null ? l.key : groupLabel(subProperty.type, subProperty.name, l, subProperty),
                  count: l.count,
                  hidden: l.hidden,
                })),
              },
            }
          : {}),
      }
    : undefined

  // ── 차트 ── 도구줄의 "차트" 패널(종류 · X축 · Y값 · 그룹 보이기)은 구조를 고칠 수 있는 사람에게만(CH-2 ⑤)
  const chartSummary =
    chartPage !== null && chartPage.ok && groupColumn !== undefined && isGroupableType(groupColumn.type)
      ? {
          ...chartPage.value,
          propertyName: groupColumn.name,
          calculationName: view.value.columns.find((c) => c.propertyId === chartPage.value.calculation?.property_id)?.name ?? null,
          // 쌓기(CH-5) — 하위 그룹 속성의 이름(라벨에 쓴다)
          sub:
            chartPage.value.sub === null
              ? null
              : {
                  ...chartPage.value.sub,
                  propertyName: view.value.columns.find((c) => c.propertyId === chartPage.value.sub?.propertyId)?.name ?? '',
                },
        }
      : null
  const chartSub = chartSummary === null ? null : chartSummary.sub
  const chartSettings: ChartSettings | undefined =
    isChart && access.canEditStructure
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
  // 지도의 설정(MP-2) — 구조를 고칠 수 있는 사람에게만. 지도가 실제로 쓰는 장소 속성(저장된 것이 없거나 지워졌으면 첫 장소 속성)
  const mapSettings: MapSettings | undefined =
    isMap && access.canEditStructure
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
      ? board.value.groups.flatMap((g) => g.rows.map((r) => r.id))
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
  const calendarRows = calendarPage !== null && calendarPage.ok ? calendarPage.value.rows : null
  const firstRows = tablePage !== null ? tablePage.value.rows : (calendarRows ?? groups.flatMap((g) => g.rows))
  // 피크의 이전 · 다음 행(8n-3a · 정본 §3.6 [보강] 페이지 열기 모드 ⑦) — 이 화면이 그린 행의 순서(첫 페이지 · 보드는 그룹 차례대로 · 캘린더는
  // 그 달의 행). 그 순서에 없는 행(검색 · 필터에 빠졌다 · "더 보기" 뒤 · 펼친 하위 항목)이면 둘 다 없다.
  const drawnOrder = (calendarPage !== null && calendarPage.ok
    ? calendarPage.value.rows
    : timelinePage !== null && timelinePage.ok
      ? timelinePage.value.rows
      : mapPage !== null && mapPage.ok
        ? mapPage.value.pins.map((p) => ({ id: p.rowId }))
        : firstRows).map((r) => r.id as string)
  const neighbors = peekRow === null || peekBase === null ? { prev: null, next: null } : peekNeighbors(drawnOrder, peekRow)
  const peekNeighborHrefs = {
    prev: neighbors.prev === null || peekBase === null ? null : rowOpenHref(workspaceId, neighbors.prev, peekBase),
    next: neighbors.next === null || peekBase === null ? null : rowOpenHref(workspaceId, neighbors.next, peekBase),
  }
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
  const filterRules = filterLeaves(view.value.effectiveFilter)
  const filterTypes = new Map(filterColumnsOf(columns).map((c) => [c.propertyId, c.type]))
  const filterPeople = !widget ? filterPeopleIds(filterRules, filterTypes) : []
  const filterPeopleNames = filterPeople.length === 0 ? {} : await loadPeopleNames(ctx, filterPeople)
  // 필터에 든 행의 제목(10n-45) — relation "포함" 의 값은 행 id 라 칩이 제목 맵으로 그린다(볼 수 없는 행 · 지워진 행을 가른다)
  const filterRows = !widget ? filterRowIds(filterRules, filterTypes) : []
  const filterRowTitles = filterRows.length === 0 ? {} : (await loadRelationLabels(ctx, filterRows)).labels

  // ── rollup 칸의 값 ──
  // 값은 행에 없다 — 어디에도 저장하지 않고 **읽을 때 계산한다**(정본 §3.5 [보강] rollup v1 · 보는 사람마다 다르다).
  // 제목 맵과 같은 자리에서 첫 화면 것을 함께 계산한다. 그 뒤에 온 행("더 보기" · 새 행)의 것은 화면이
  // `POST /rollup-values` 로 받는다(`use-rollup-values.ts`). 보드 · 갤러리의 카드 배지도 이 값으로 선다(10n-33) — 보드는 열마다 첫 페이지라
  // 한 번에 물을 수 있는 수(`MAX_ROLLUP_ROWS`)를 넘을 수 있다 — 넘는 것은 화면이 묻는다(답에 없는 행은 아직 묻지 않은 행이다).
  const computed =
    (tablePage === null && !isBoard && calendarRows === null) || !visibleColumns.some((c) => c.type === 'rollup')
      ? null
      : await computeRollups(ctx, view.value.dataSourceId, firstRows.slice(0, MAX_ROLLUP_ROWS).map((row) => row.id))
  const rollupValues = computed !== null && computed.ok ? computed.value : EMPTY_ROLLUP_PAGE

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
  const filterNotices = isDashboard || widget ? [] : await listViewNotices(ctx, view.value.id)

  return (
    <>
      {form !== null && form.ok ? (
        <FormEditor key={form.value.viewId} workspaceId={workspaceId} initial={form.value} />
      ) : (
      <>
      {/* 위젯에는 도구줄 · 창이 없다 — 고치는 것은 "전체로 열기" 에서(DB-2 ④) */}
      {!widget && (
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          {/* 대시보드는 필터 · 정렬 · 묶기를 갖지 않는다(DB-1 ①) — 창(데이터 소스 · 템플릿 · 자동화)은 데이터베이스의 것이라 선다 */}
          {!isDashboard && (
          <ViewToolbar
            workspaceId={workspaceId}
            viewId={view.value.id}
            dataSourceId={view.value.dataSourceId}
            columns={[...columns]}
            filter={view.value.effectiveFilter}
            sorts={sorts}
            catalog={catalog}
            // 행을 여는 방식(8n-2) — 행을 그리는 뷰에만(폼은 도구막대가 없다)
            openPagesIn={view.value.openPagesIn}
            // 하위 항목의 표시 범위 · 방식(P-2 · P-3) — 하위 항목을 펴는 표 · 목록에만(그룹이 걸린 표는 부모만 평평하게라 없다). 카드 뷰(K-1)는
            // 표시 방식만(카드 속성 · 평평한 목록 — 범위 고르개는 없다)
            {...(nestsSubItems(view.value.type) && !isGroupedRows
              ? { subItemFilterScope: view.value.subItemFilterScope, subItemDisplay: view.value.subItemDisplay }
              : isCardView(view.value.type)
                ? { subItemDisplay: view.value.subItemDisplay, subItemCardView: true }
                : {})}
            canEdit={access.canEditStructure}
            board={boardSettings}
            search={search}
            {...(isGallery || isBoard ? { gallery: view.value.gallery } : {})}
            {...(isCalendar ? { calendar: view.value.calendar } : {})}
            {...(chartSettings !== undefined ? { chart: chartSettings } : {})}
            {...(mapSettings !== undefined ? { map: mapSettings } : {})}
            personal={view.value.personal}
            peopleNames={filterPeopleNames}
            rowTitles={filterRowTitles}
          />
          )}
          {/* 지운 속성의 조건을 뺐다는 띠 — 한 번만(RT-3 · F-05-16). 늘 세운다(알림이 비어 와도 받은 것은 닫을 때까지 남는다) · 뷰마다 새로 */}
          {!isDashboard && <FilterNoticeBanner key={view.value.id} workspaceId={workspaceId} viewId={view.value.id} notices={filterNotices} />}
        </div>
        {/* AI 로 속성 · 뷰 추가(BA-4) — 모든 뷰 종류에 공통인 자리(도구줄 줄). 창은 누른 뒤에야 받는다. */}
        {aiExtend && <AiBuildButton workspaceId={workspaceId} databaseId={databaseId} />}
        {/* 데이터 소스(8e-2)는 데이터베이스의 구조다 — 고칠 수 있는 사람에게만 선다(잠기면 `access` 가 이미 닫는다). */}
        {access.canEditStructure && (
          <DataSourcePanel
            workspaceId={workspaceId}
            databaseId={databaseId}
            databaseName={name}
            sources={panelSourcesOf(sources, views.value)}
            currentSourceId={view.value.dataSourceId}
          />
        )}
        {/* 템플릿은 뷰가 아니라 **표**의 것이다(`page.data_source_id`) — 뷰 설정 옆에 두되 같은 패널에 넣지 않는다. 목록은 표를 보는 일이라
            "만들기만" 에게는 세우지 않는다(6f-2b-2). */}
        {contentAccess.canViewAllRows && (
          <TemplatePanel
            workspaceId={workspaceId}
            databaseId={databaseId}
            dataSourceId={view.value.dataSourceId}
            // 템플릿은 표(소스)의 행이다 — 붙인 소스면 원본의 권한도 있어야 한다(교집합)
            canEdit={contentAccess.canEditStructure}
          />
        )}
        {automationBadge !== null && (
          <AutomationPanel
            workspaceId={workspaceId}
            dataSourceId={view.value.dataSourceId}
            badge={automationBadge}
            locked={automationLocked}
            catalog={catalog}
          />
        )}
      </div>
      )}

      {/* "만들기만"(6f-2b-2 · 정본 [보강] 행 단위 접근 규칙 ⑥) — 표는 열리지만 자기가 열 수 있는 행만 온다. 빈 표 · 작은 개수를 필터 탓으로
          읽지 않게 말한다. */}
      {!widget && !contentAccess.canViewAllRows && (
        <p role="note" data-testid="db-restricted" className="px-1 text-sm text-neutral-500">
          이 표에서는 내가 열 수 있는 행만 보입니다. 행을 더할 수 있지만 다른 사람의 행은 보이지 않고, 개수 · 합계도 내 행만 셉니다.
        </p>
      )}
      {/* 보드는 열을 남긴다 — 맞는 카드가 하나도 없으면 위에 안내를 둔다(2e-2 · 04 *"빈 테이블만 보이면 필터 버그로 오인"*). */}
      {isBoard && search !== null && board !== null && board.ok && board.value.groups.every((g) => g.count === 0) && (
        <SearchEmpty search={search} />
      )}
      {isDashboard ? (
        dashboard !== null && dashboard.ok && (
          <DashboardView
            rows={dashboardGrid(dashboard.value.layout, dashboard.value.widgets)}
            // 편집 모드(DB-3) — 구조를 고칠 수 있는 사람에게만. 넣기의 소스는 이 데이터베이스에 붙은 것 중 원본을 볼 수 있는 것
            edit={
              access.canEditStructure
                ? {
                    workspaceId,
                    databaseId,
                    dashboardId: view.value.id,
                    updatedAt: dashboard.value.updatedAt,
                    sources: sources
                      .filter((source) => source.readable)
                      .map((source) => ({ id: source.id, name: multiSource && source.name !== '' ? source.name : name, owned: source.owned })),
                  }
                : null
            }
            openHref={(id) => databaseHref(workspaceId, databaseId, { view: id })}
            renderWidget={(id, rowPx) => (
              <WidgetContent
                gate={widgetGate}
                widgetId={id}
                rowPx={rowPx}
                ctx={ctx}
                workspaceId={workspaceId}
                databaseId={databaseId}
                database={database}
                views={views}
                here={here}
                m={m}
                w={w}
                renderedAt={renderedAt}
                lock={lock}
              />
            )}
          />
        )
      ) : isBoard ? (
        groupBy !== null && groupProperty !== null && board !== null && board.ok && subProperty !== null ? (
          // 하위 그룹이 있는 보드(B-4b) — 가로줄마다 보드 하나
          <SubGroupedBoard
            key={contentKey}
            subProperty={subProperty}
            lanes={lanes}
            board={{
              workspaceId,
              viewId: view.value.id,
              dataSourceId: view.value.dataSourceId,
              tableName,
              columns: visibleColumns,
              property: groupProperty,
              groupBy,
              manualOrder: board.value.manualOrder,
              groups,
              relationLabels: relation.labels,
              peopleNames,
              relationIcons: relation.icons,
              access: contentAccess,
              viewAccess,
              defaultTemplate,
              rollupValues,
              formulaPlan,
              search,
              peekBase,
              renderedAt,
              layout: view.value.gallery,
              covers: galleryCovers,
            }}
          />
        ) : groupBy !== null && groupProperty !== null && board !== null && board.ok ? (
          <DatabaseBoard
            key={contentKey}
            workspaceId={workspaceId}
            viewId={view.value.id}
            dataSourceId={view.value.dataSourceId}
            tableName={tableName}
            columns={visibleColumns}
            property={groupProperty}
            groupBy={groupBy}
            manualOrder={board.value.manualOrder}
            groups={groups}
            relationLabels={relation.labels}
            peopleNames={peopleNames}
            relationIcons={relation.icons}
            access={contentAccess}
            viewAccess={viewAccess}
            defaultTemplate={defaultTemplate}
            calculation={groupCalculation}
            rollupValues={rollupValues}
            formulaPlan={formulaPlan}
            search={search}
            peekBase={peekBase}
            renderedAt={renderedAt}
            layout={view.value.gallery}
            covers={galleryCovers}
          />
        ) : (
          <p className="px-2 text-sm text-neutral-500" data-testid="db-board-needs-group">
            이 보드의 그룹 속성이 지워졌습니다.{' '}
            {access.canEditStructure
              ? '도구줄의 "그룹"에서 그룹 기준을 다시 고르세요.'
              : '고칠 수 있는 사람이 그룹 기준을 다시 골라야 합니다.'}
          </p>
        )
      ) : isChart ? (
        chartSummary !== null ? (
          <DatabaseChart
            workspaceId={workspaceId}
            dataSourceId={view.value.dataSourceId}
            renderedAt={renderedAt}
            kind={view.value.chart.kind}
            dataLabels={view.value.chart.data_labels}
            cumulative={view.value.chart.cumulative}
            groupSort={groupBy?.sort ?? null}
            look={{
              color: view.value.chart.color,
              x_axis_name: view.value.chart.x_axis_name,
              y_axis_name: view.value.chart.y_axis_name,
              legend: view.value.chart.legend,
              grid_lines: view.value.chart.grid_lines,
            }}
            summary={chartSummary}
          />
        ) : (
          <p className="px-2 text-sm text-neutral-500" data-testid="db-chart-needs-group">
            X축으로 쓸 속성이 없습니다.{' '}
            {access.canEditStructure
              ? '도구줄의 "차트"에서 X축을 다시 고르세요.'
              : '고칠 수 있는 사람이 X축을 다시 골라야 합니다.'}
          </p>
        )
      ) : isMap ? (
        mapPage !== null && mapPage.ok && mapPage.value.mapBy !== null ? (
          <>
            {mapPage.value.truncated && (
              <p className="px-2 pb-1 text-xs text-neutral-500" data-testid="db-map-truncated">
                {MAX_MAP_PINS}개까지 보입니다
              </p>
            )}
            <DatabaseMap
              // 핀 · 높이가 바뀌면 새로 그린다
              key={`${view.value.id}:${mapPage.value.mapBy}`}
              workspaceId={workspaceId}
              dataSourceId={view.value.dataSourceId}
              renderedAt={renderedAt}
              pins={mapPage.value.pins}
              // 위젯이면 칸에 맞춘다(DB-2 ④)
              height={widget !== null ? widgetBodyPx(widget.rowPx) : view.value.map.height}
              // 서버가 환경 변수에서 읽어 넘긴다 — 빌드에 박지 않는다(NEXT_PUBLIC 아님)
              tileUrl={mapTileUrl(process.env.MAP_TILE_URL)}
              peekBase={peekBase}
            />
          </>
        ) : (
          <p className="px-2 text-sm text-neutral-500" data-testid="db-map-needs-place">
            장소 속성을 먼저 만드세요
          </p>
        )
      ) : isTimeline ? (
        timelinePage !== null && timelinePage.ok && timelineWindow !== null ? (
          <DatabaseTimeline
            key={contentKey}
            workspaceId={workspaceId}
            dataSourceId={view.value.dataSourceId}
            viewId={view.value.id}
            today={viewerToday}
            from={timelineWindow.from}
            to={timelineWindow.to}
            zoom={view.value.timeline.zoom}
            showTable={view.value.timeline.show_table}
            colorBy={view.value.timeline.color_by}
            colorProperties={columns
              .filter((c) => c.type === 'select' || c.type === 'status')
              .map((c) => ({ id: c.propertyId, name: c.name, options: c.options.map((o) => ({ id: o.id, color: o.color })) }))}
            datePropertyId={timelinePage.value.datePropertyId}
            dateProperties={columns.filter((c) => c.type === 'date').map((c) => ({ id: c.propertyId, name: c.name }))}
            rows={timelinePage.value.rows.map(rowJson)}
            undated={timelinePage.value.undated}
            truncated={timelinePage.value.truncated}
            dependencies={timelinePage.value.dependencies}
            dependencyShift={timelinePage.value.dependencyShift}
            canEditStructure={access.canEditStructure}
            canEditContent={access.canEditContent}
            search={search}
            peekBase={peekBase}
            renderedAt={renderedAt}
          />
        ) : (
          <p className="px-2 text-sm text-neutral-500" data-testid="db-timeline-needs-date">
            이 타임라인의 날짜 속성이 지워졌습니다. 고칠 수 있는 사람이 날짜 속성을 다시 골라야 합니다.
          </p>
        )
      ) : isCalendar ? (
        calendarPage !== null && calendarPage.ok ? (
          <DatabaseCalendar
            key={contentKey}
            workspaceId={workspaceId}
            dataSourceId={view.value.dataSourceId}
            viewId={view.value.id}
            tableName={tableName}
            month={calendarMonth}
            weekStart={view.value.calendar.week_start}
            range={view.value.calendar.view_range}
            week={calendarWeek}
            showWeekends={view.value.calendar.show_weekends}
            datePropertyId={calendarPage.value.datePropertyId}
            datePropertyName={columns.find((c) => c.propertyId === calendarPage.value.datePropertyId)?.name}
            titlePropertyId={columns.find((c) => c.type === 'title')?.propertyId ?? null}
            rows={calendarPage.value.rows.map(rowJson)}
            columns={visibleColumns}
            relationLabels={relation.labels}
            relationIcons={relation.icons}
            peopleNames={peopleNames}
            rollupValues={rollupValues}
            formulaPlan={formulaPlan}
            undated={calendarPage.value.undated}
            truncated={calendarPage.value.truncated}
            access={contentAccess}
            search={search}
            peekBase={peekBase}
            renderedAt={renderedAt}
          />
        ) : (
          <p className="px-2 text-sm text-neutral-500" data-testid="db-cal-needs-date">
            이 캘린더의 날짜 속성이 지워졌습니다.{' '}
            {access.canEditStructure
              ? '도구줄의 "달력"에서 날짜 속성을 다시 고르세요.'
              : '고칠 수 있는 사람이 날짜 속성을 다시 골라야 합니다.'}
          </p>
        )
      ) : isGallery ? (
        isGroupedGallery && groupProperty !== null && board !== null && board.ok ? (
          // 갤러리의 그룹(G-3a) — 그룹마다 한 덩이의 카드 격자. 그룹 속성이 지워졌으면 아래의 평평한 갤러리로 그린다(설정은 남는다)
          <GroupedRows
            key={contentKey}
            property={groupProperty}
            groups={groups}
            calculation={groupCalculation}
            gallery={{
              workspaceId,
              viewId: view.value.id,
              dataSourceId: view.value.dataSourceId,
              tableName,
              columns: visibleColumns,
              relationLabels: relation.labels,
              peopleNames,
              relationIcons: relation.icons,
              access: contentAccess,
              viewAccess,
              defaultTemplate,
              search,
              layout: view.value.gallery,
              covers: galleryCovers,
              rollupValues,
              formulaPlan,
              peekBase,
              renderedAt,
              // 덩이 안의 차례(보드 열의 자리) — 살아 있는 정렬이 없을 때
              manualOrder: board.value.manualOrder,
            }}
          />
        ) : tablePage !== null && (
          <DatabaseGallery
            key={contentKey}
            workspaceId={workspaceId}
            viewId={view.value.id}
            dataSourceId={view.value.dataSourceId}
            tableName={tableName}
            columns={visibleColumns}
            rows={tablePage.value.rows.map(rowJson)}
            hasMore={tablePage.value.hasMore}
            nextCursor={tablePage.value.nextCursor}
            relationLabels={relation.labels}
            peopleNames={peopleNames}
            relationIcons={relation.icons}
            access={contentAccess}
            viewAccess={viewAccess}
            defaultTemplate={defaultTemplate}
            search={search}
            layout={view.value.gallery}
            covers={galleryCovers}
            rollupValues={rollupValues}
            formulaPlan={formulaPlan}
            peekBase={peekBase}
            renderedAt={renderedAt}
            // 살아 있는 정렬이 없으면 손으로 둔 차례 — 카드 끌기를 연다(10n-61)
            manualOrder={sorts.length === 0}
          />
        )
      ) : isGroupedRows && groupProperty !== null && board !== null && board.ok ? (
        // 표 · 목록의 그룹(G-1) — 그룹마다 한 덩이. 그룹 속성이 지워졌으면(`not_grouped`) 아래의 평평한 표로 그린다(설정은 남는다)
        <GroupedRows
          key={contentKey}
          property={groupProperty}
          groups={groups}
          calculation={groupCalculation}
          columnCalculations={groupColumnCalculations}
          table={{
            workspaceId,
            viewId: view.value.id,
            dataSourceId: view.value.dataSourceId,
            tableName,
            variant,
            columns: listColumns(variant, visibleColumns),
            relationLabels: relation.labels,
            peopleNames,
            relationIcons: relation.icons,
            rollupValues,
            formulaPlan,
            access: contentAccess,
            viewAccess,
            sorts,
            defaultTemplate,
            search,
            peekBase,
            frozenEdge: frozenEdge(view.value.columns, view.value.frozenUptoPropertyId),
            renderedAt,
          }}
        />
      ) : (
        tablePage !== null && (
          <DatabaseTable
            // 뷰 · 필터 · 정렬 · 컬럼이 바뀌면 표의 상태(선택 · 편집 · 불러온 행)를 버린다.
            // 다른 목록에 옛 커서로 이어 붙이지 않는다.
            key={contentKey}
            workspaceId={workspaceId}
            viewId={view.value.id}
            dataSourceId={view.value.dataSourceId}
            tableName={tableName}
            variant={variant}
            columns={listColumns(variant, visibleColumns)}
            rows={tablePage.value.rows.map(rowJson)}
            hasMore={tablePage.value.hasMore}
            nextCursor={tablePage.value.nextCursor}
            relationLabels={relation.labels}
            peopleNames={peopleNames}
            relationIcons={relation.icons}
            rollupValues={rollupValues}
            formulaPlan={formulaPlan}
            access={contentAccess}
            viewAccess={viewAccess}
            sorts={sorts}
            defaultTemplate={defaultTemplate}
            subItems={subItems}
            calculations={calculations}
            search={search}
            peekBase={peekBase}
            frozenEdge={frozenEdge(view.value.columns, view.value.frozenUptoPropertyId)}
            renderedAt={renderedAt}
          />
        )
      )}
      </>
      )}
      {/* 행 피크(8n-1) — 행 화면의 몸 그대로 · 바꿔 열면 새로 선다(`key`) · 볼 수 없으면 패널 안에서 그렇다고 */}
      {peekRow !== null && (
        <RowPeek
          mode={view.value.openPagesIn === 'center_peek' ? 'center' : 'side'}
          closeHref={here}
          fullHref={`/w/${workspaceId}/${peekRow}`}
          prevHref={peekNeighborHrefs.prev}
          nextHref={peekNeighborHrefs.next}
        >
          <PeekPageContent key={peekRow} ctx={ctx} workspaceId={workspaceId} pageId={peekRow} shareOpen={false} renderedAt={renderedAt} frame="peek" />
        </RowPeek>
      )}
    </>
  )
}
