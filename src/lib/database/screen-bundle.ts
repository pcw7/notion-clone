/**
 * 본문 안의 표가 한 번에 받는 묶음 — `GET /api/workspaces/{ws}/databases/{db}/screen?v=&q=&m=&w=` (IB-1a · F-04-14 · F-04-13 · 정본 §3.5 [보강 IB-1])
 *
 * 데이터베이스 화면이 서버에서 준비하는 것(`readViewScreen`)을 JSON 으로 — 같은 함수를 부르므로 두 길이 어긋나지 않는다. 라우트는 얇은 껍데기이고
 * 판정은 모두 여기서(시험이 이 함수를 바로 부른다).
 *
 * ── 차례 ──
 * 변경 기록의 커서 · 읽는 시각을 **먼저** 받는다(`page.tsx` 머리의 주석과 같다) — 나중에 받으면 읽는 사이의 변경을 구독이 놓친다.
 * 그다음 데이터베이스 → 뷰 목록 → 뷰 → 잠금 → 준비.
 *
 * ── 답 ──
 * `ok`          그릴 수 있는 뷰 — `contentKey` 와 모양(`shape`)마다의 재료 하나(화면 부품의 props 중 데이터): `table` 평평한 표 · `grouped` 그룹마다 한
 *               덩이(IB-2b) · `board` · `gallery` · `grouped_gallery`(IB-5a) · `calendar` · `timeline` · `chart` · `map`(IB-5b). 모양과 상관없이 도구줄의
 *               값(`toolbar`)과 조건을 뺐다는 알림(`notices`)도(IB-3).
 * `unsupported` 폼 · 대시보드(`view_type`) — 본문 안에서 그리지 않는다(행을 보이는 뷰가 아니다 · 데이터베이스에서 연다). **행을 읽지 않는다.**
 * `no_views`    뷰가 하나도 남지 않았다(연결한 원본이 휴지통 등 — 되살리면 다시 선다).
 * `no_access`   고른 뷰(또는 열 수 있는 뷰가 하나도 없는 그릇)의 원본을 이 사람이 볼 수 없다 — 데이터베이스 화면의 "접근 권한 없음"과 같다. 머리의
 *               이름 · 뷰 목록은 그릇의 것이고 원본의 이름 · 컬럼 · 행은 싣지 않는다.
 * `not_found`   (실패) 없거나 볼 수 없거나 휴지통(가르지 않는다).
 *
 * 권한은 안에서 부르는 함수들이 저마다 본다 — 표의 `access` · `viewAccess` · 머리의 `tabs` 는 표시용이다(쓰기는 지금의 라우트가 다시 묻는다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { PageIcon } from '../block/page-icon.ts'
import { databaseLockState, lockNote } from '../permissions/lock.ts'
import { mayDownloadOffline } from '../offline/offline-page.ts'
import { isUuid } from '../ids.ts'
import { currentChangeCursor } from './change-log.ts'
import { getDatabase, readDatabaseFullWidth } from './database.ts'
import { todayIn } from './date-group.ts'
import {
  boardJson,
  calendarJson,
  chartJson,
  galleryJson,
  groupedGalleryJson,
  inlineGroupedJson,
  inlineScreenJson,
  mapJson,
  timelineJson,
  toolbarJson,
  type InlineBoardProps,
  type InlineCalendarProps,
  type InlineChartProps,
  type InlineGalleryProps,
  type InlineGroupedGalleryProps,
  type InlineGroupedProps,
  type InlineMapProps,
  type InlineTableProps,
  type InlineTimelineProps,
  type ToolbarData,
} from './inline-screen.ts'
import { INLINE_GALLERY_CARDS, INLINE_PREVIEW_ROWS, inlineGroupRows } from './inline-preview.ts'
import { mapTileUrl } from './map.ts'
import { feedClock } from './row-feed.ts'
import { normalizeSearch } from './search.ts'
import { getView, listViews, type ViewDetail } from './view-read.ts'
import type { ViewFilterNotice } from './view-notices.ts'
import { chooseView, readViewScreen, viewTabsOf, type ViewScreen, type ViewTab, type ViewTabsHead } from './view-screen.ts'

/** 어느 답이든 실리는 머리. */
export type ScreenHead = {
  /** 읽기 **전에** 받은 변경 기록의 커서 — 못 받으면 null(구독은 옛 길 `renderedAt` 만). */
  readonly cursor: string | null
  readonly renderedAt: number
  readonly databaseId: string
  readonly name: string
  readonly icon: PageIcon | null
  /** 제목 아래의 설명(DD-1) — 본문 안의 표는 **읽기만** 한다(고치기는 데이터베이스 화면). 없으면 null. */
  readonly description: string | null
  /**
   * 본문 안에서 페이지 폭 전체로 펴는가(FW-1 · `database.is_full_width`) — 그릇 하나의 설정이다(연결된 뷰는 그릇이 따로라 저마다다). 어느 답에나 실린다 —
   * 안내만 선 묶음(볼 수 없는 원본 · 뷰가 없다)도 그 블록의 폭은 이 값이다.
   */
  readonly fullWidth: boolean
  /** 이 사람이 그 값을 바꿀 수 있나 — 표시용(이름 · 아이콘과 같은 `edit_structure` · 잠기면 닫힌다). 쓰기는 라우트가 다시 묻는다. */
  readonly canSetFullWidth: boolean
  /**
   * 이 사람이 "페이지로 바꾸기"(TI-1 · `database.is_inline`)를 할 수 있나 — 표시용. 같은 사람 · 같은 잠금(`canSetFullWidth`)에 **연결된 데이터베이스가 아닐 때**(소유한 소스가 하나도 없는 그릇은
   * 풀페이지가 될 원본이 없다 · `linked_only`) · 본문 안에 있을 때(최상위는 `not_in_page`). 쓰기는 명령이 다시 묻는다.
   */
  readonly canSetInline: boolean
  /** 잠금(LO-1) — `note` 는 잠금을 풀 수 있는 사람에게만 채워진다(`databaseLockState` 가 그 밖에는 누가를 읽지도 않는다). */
  readonly lock: { readonly locked: boolean; readonly canToggle: boolean; readonly note: string | null }
  /** 탭 줄 — 그릇의 뷰 전부(원본을 못 보는 뷰도 이름은 그릇의 것이다). 볼 수 없는 원본의 소스 id 는 null 이다(새지 않게). */
  readonly views: readonly ViewTab[]
  /** 탭 줄의 나머지(IB-2a) — 고칠 수 있나 · 내보낼 수 있나 · 뷰를 더할 소스. 데이터베이스 화면과 같은 함수(`viewTabsOf`)가 정한다. */
  readonly tabs: Omit<ViewTabsHead, 'views'>
  /** 고른 뷰 — 뷰가 하나도 없으면 null. */
  readonly viewId: string | null
}

/** 그릴 수 있는 뷰의 재료 — 모양마다 하나다. */
export type ScreenContent =
  | { readonly shape: 'table'; readonly table: InlineTableProps }
  | { readonly shape: 'grouped'; readonly grouped: InlineGroupedProps }
  /** null 이면 그룹 속성이 지워진 보드다 — 화면은 "그룹 기준을 고르라"를 그린다. 하위 그룹의 가로줄은 `board.sub` 에 있다. */
  | { readonly shape: 'board'; readonly board: InlineBoardProps | null }
  | { readonly shape: 'gallery'; readonly gallery: InlineGalleryProps }
  | { readonly shape: 'grouped_gallery'; readonly groupedGallery: InlineGroupedGalleryProps }
  /** 아래 넷도 null 이면 그릴 속성(날짜 · X축 · 장소)이 지워졌다 — 화면은 다시 고르라는 안내를 그린다. 캘린더의 달 · 주는 청한 것(`m` · `w`)이다. */
  | { readonly shape: 'calendar'; readonly calendar: InlineCalendarProps | null }
  | { readonly shape: 'timeline'; readonly timeline: InlineTimelineProps | null }
  | { readonly shape: 'chart'; readonly chart: InlineChartProps | null }
  | { readonly shape: 'map'; readonly map: InlineMapProps | null }

/** 본문 안에서 그리지 않는 뷰 종류 — `unsupported` 다. */
const NOT_DRAWN: ReadonlySet<ViewDetail['type']> = new Set(['form', 'dashboard'])

/** 그릴 수 있는 뷰라면 모양과 상관없이 실리는 것(IB-3). */
export type ScreenTools = {
  /** 도구줄의 값 — 데이터베이스 화면과 같은 함수(`toolbarJson`)가 정한다. 연산자 목록은 없다. `search` 가 이 묶음이 쓴(다듬은) 검색어다. */
  readonly toolbar: ToolbarData
  /** 지운 속성의 조건을 뺐다는 알림 중 아직 보지 않은 것(RT-3). */
  readonly notices: readonly ViewFilterNotice[]
}

export type ScreenBundle =
  | (ScreenHead & ScreenTools & { readonly state: 'ok'; readonly contentKey: string } & ScreenContent)
  | (ScreenHead & { readonly state: 'unsupported'; readonly reason: 'view_type' })
  | (ScreenHead & { readonly state: 'no_views' })
  | (ScreenHead & { readonly state: 'no_access' })

export type ScreenBundleResult =
  | { readonly ok: true; readonly value: ScreenBundle }
  | { readonly ok: false; readonly reason: 'not_found' }

const NOT_FOUND = { ok: false, reason: 'not_found' } as const

/** 쿠키는 요청 컨텍스트에서만 읽힌다 — 보는 사람의 시간대(`readViewerTimeZone`)를 부르는 쪽이 넘긴다. */
export type ScreenViewer = { readonly readTimeZone: () => Promise<string> }

/**
 * 주소가 청한 것 그대로 — `v` 고를 뷰 · `q` 검색어(IB-3 · 여기서 다듬는다 — 뷰에 저장하지 않는다) · `m` 캘린더의 달 · `w` 그 주(IB-5b). 달 · 주가 날짜의
 * 모양이 아니면 없는 것과 같다(이번 달 · 이번 주 — 데이터베이스 화면의 주소와 같은 규칙). 캘린더가 아니면 쓰지 않는다.
 */
export type ScreenAsk = { readonly v: string | null; readonly q: string | null; readonly m: string | null; readonly w: string | null }

export async function readScreenBundle(
  ctx: SessionContext,
  databaseId: string,
  ask: ScreenAsk,
  viewer: ScreenViewer,
): Promise<ScreenBundleResult> {
  // 읽기 전의 시각 · 변경 기록의 커서 — 먼저(머리말). 얻지 못하면 옛 길(`renderedAt`)만
  const renderedAt = feedClock()
  const cursor = await currentChangeCursor().catch(() => null)

  // uuid 가 아니면 질의가 pg 형식 오류로 죽는다. "없다"와 구분할 이유가 없다.
  if (!isUuid(databaseId)) return NOT_FOUND
  const database = await getDatabase(ctx, databaseId)
  if (!database.ok) return NOT_FOUND
  const views = await listViews(ctx, databaseId)
  if (!views.ok) return NOT_FOUND

  // 잠금은 화면이 읽는 그대로(`databaseLockState`) — 구조만 닫히고 칸 · 행은 열린다(7f-2)
  const lock = await databaseLockState(ctx, databaseId)
  const fullWidth = await readDatabaseFullWidth(databaseId)
  const head = async (viewId: string | null, closed: boolean): Promise<ScreenHead> => {
    const { views: tabViews, ...tabs } = viewTabsOf({
      views: views.value,
      database: database.value,
      locked: lock?.locked ?? false,
      mayExport: !closed && (await mayDownloadOffline(ctx)),
      closed,
    })
    return {
      cursor,
      renderedAt,
      databaseId,
      name: database.value.name,
      icon: database.value.icon,
      description: database.value.description,
      fullWidth,
      canSetFullWidth: database.value.access.canEditStructure && !(lock?.locked ?? false),
      canSetInline: database.value.access.canEditStructure && !(lock?.locked ?? false) && database.value.dataSources.some((source) => source.owned),
      lock: {
        locked: lock?.locked ?? false,
        canToggle: lock?.canToggle ?? false,
        note: lock !== null && lock.locked && lock.lockedBy !== null ? lockNote(lock, new Date(), await viewer.readTimeZone()) : null,
      },
      views: tabViews,
      tabs,
      viewId,
    }
  }

  if (views.value.length === 0) return { ok: true, value: { ...(await head(null, true)), state: 'no_views' } }
  const { blocked, chosen } = chooseView(views.value, database.value.dataSources, ask.v)
  if (blocked !== undefined) return { ok: true, value: { ...(await head(blocked.id, true)), state: 'no_access' } }

  const view = await getView(ctx, chosen.id)
  if (!view.ok) return NOT_FOUND
  const header = await head(chosen.id, false)

  // 그릴 수 있는 종류만 — **행을 읽기 전에** 가른다
  if (NOT_DRAWN.has(view.value.type)) return { ok: true, value: { ...header, state: 'unsupported', reason: 'view_type' } }

  const search = normalizeSearch(ask.q)
  const screen = await readViewScreen(ctx, {
    database,
    view,
    search,
    m: ask.m ?? undefined,
    w: ask.w ?? undefined,
    lock,
    rowLimit: view.value.type === 'gallery' ? INLINE_GALLERY_CARDS : INLINE_PREVIEW_ROWS,
    groupRowLimit: inlineGroupRows,
    toolbar: true,
    extras: false,
    readToday: async () => todayIn(await viewer.readTimeZone()),
  })
  if (!screen.ok) return NOT_FOUND
  const { contentKey, filterNotices: notices } = screen.value
  const content = contentOf(ctx.workspaceId, view.value, screen.value)
  if (content === null) return { ok: true, value: { ...header, state: 'unsupported', reason: 'view_type' } }
  return { ok: true, value: { ...header, state: 'ok', contentKey, toolbar: toolbarJson(ctx.workspaceId, view.value, screen.value, search), notices, ...content } }
}

/** 준비한 값을 모양 하나로 — 데이터베이스 화면(`page.tsx`)과 같은 차례로 가른다. 그룹 속성이 그사이 지워졌으면 표 · 갤러리는 평평하게 선다. */
function contentOf(workspaceId: string, view: ViewDetail, screen: ViewScreen): ScreenContent | null {
  if (screen.isBoard) return { shape: 'board', board: boardJson(workspaceId, view, screen) }
  if (screen.isCalendar) return { shape: 'calendar', calendar: calendarJson(workspaceId, view, screen) }
  if (screen.isTimeline) return { shape: 'timeline', timeline: timelineJson(workspaceId, view, screen) }
  if (screen.isChart) return { shape: 'chart', chart: chartJson(workspaceId, view, screen) }
  if (screen.isMap) return { shape: 'map', map: mapJson(workspaceId, view, screen, mapTileUrl(process.env.MAP_TILE_URL)) }
  const { tablePage } = screen
  if (screen.isGallery) {
    const groupedGallery = groupedGalleryJson(workspaceId, view, screen)
    if (groupedGallery !== null) return { shape: 'grouped_gallery', groupedGallery }
    return tablePage === null ? null : { shape: 'gallery', gallery: galleryJson(workspaceId, view, tablePage, screen) }
  }
  const grouped = inlineGroupedJson(workspaceId, view, screen)
  if (grouped !== null) return { shape: 'grouped', grouped }
  return tablePage === null ? null : { shape: 'table', table: inlineScreenJson(workspaceId, view, tablePage, screen) }
}
