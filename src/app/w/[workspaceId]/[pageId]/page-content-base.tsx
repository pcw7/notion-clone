/**
 * 페이지의 몸 — 행 화면과 데이터베이스 화면의 피크가 함께 쓴다 (8n-1 · F-02-20)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 페이지 열기 모드 ②
 *
 * 경로 · 머리 단추 · 아이콘 · 제목 · 속성 묶음 · 백링크 · 본문(협업 편집기) · 하위 페이지. 다른 것은 틀(`frame`)뿐이다 — 페이지는 화면
 * 전체, 피크는 패널. 볼 수 없거나 없는 페이지는 페이지면 404 · 접근 요청 화면 그대로, **피크면 패널 안에서** 그렇다고 말한다(데이터베이스
 * 화면 전체를 404 로 만들지 않는다). 세션 · 워크스페이스 밖의 사람 · id 해석은 부르는 쪽(`page.tsx` · 데이터베이스 화면)이 한다.
 */

import { editorLabel, editorNames, formatEditStamp, formatEditStampRelative } from '@/lib/block/edit-info'
import { withViaApi } from '@/lib/api/via-api'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import { canListMembers } from '@/lib/workspace/list'
import { readTrashedPage } from '@/lib/block/trash-view'
import { TrashedPage } from './trashed-page-lazy'
import Link from '@/app/link'
import { notFound, redirect } from 'next/navigation'
import { getDatabase } from '@/lib/database/database'

import * as Y from 'yjs'

import type { BlockId } from '@/lib/ids'
import type { SessionContext } from '@/lib/auth/session-context'
import { getPage, listAncestors, listChildPages } from '@/lib/block/page'
import { composePageTrail, readTrailTeamspace, trailTeamspaceId } from '@/lib/block/page-trail'
import { loadPageRefLabels } from '@/lib/block/save-page-body'
import { loadDocState, pageAccess } from '@/lib/collab/doc-store'
import { mayDownloadOffline } from '@/lib/offline/offline-page'
import { collabServerUrl } from '@/lib/collab/collab-url'
import { listTeamspaceDestinations } from '@/lib/block/move-page'
import { listDiscussions } from '@/lib/comment/discussion'
import { listBacklinks } from '@/lib/block/link-edges'
import { loadMentionLabels, mentionIdsOf } from '@/lib/block/mention-candidates'
import { readBodyYDocWithSuggestions } from '@/lib/collab/ydoc'
import { withReadTransaction } from '@/lib/db/tx'
import { readPageMarks, recordVisit } from '@/lib/nav/recent'
import { LeavePageButton } from './leave-page-lazy'
import { noAccessState } from '@/lib/permissions/access-request'
import { lockNote, pageLockState } from '@/lib/permissions/lock'
import { ExportButton } from '../export-button'
import { PageTitle } from './page-title'
import { PageIconControl } from './page-icon-control'
import { PageCoverAddButton, PageCoverBanner, PageCoverProvider } from './page-cover'
import { PageIconView } from '../page-icon-view'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import type { BodyEditor } from './body-editor'
import { MovePageControl } from './move-page-control'
import { SharePanel } from './share-panel-control'
import { CommentPanel } from './comment-panel-control'
import { FavoriteButton } from './favorite-button'
import { DuplicatePageButton } from './duplicate-page-button'
import { CopyMarkdownButton } from './copy-markdown-button'
import { TranslatePageButton } from './translate-page-button'
import { AiChatMenuLink } from './ai-chat-menu-link'
import { AiInstructionsMenuRow } from './ai-instructions-menu-row'
import { DeletePageButton } from './delete-page-button'
import { NoAccess } from './no-access-lazy'
import { LockButton } from './lock-button'
import { SkillBadge, SkillMenuRows } from './skill-control'
import { readSkillView } from '@/lib/block/page-skill'
import { PageMenu, PageMenuDivider, PageMenuWordCount } from './page-menu'
import { OfflineToggle } from './offline-toggle'
import { PageAppearanceControl } from './page-appearance-control'
import { SuggestionListButton, SuggestionModePill, SuggestionModeToggle } from './suggestion-mode-control'
import { NotifyMeControl } from './notify-me-control'
import { DEFAULT_LEVEL, readSubscription } from '@/lib/notification/subscription'
import { PageHistoryButton } from './page-history-button'
import { PageUpdatesButton } from './page-updates'
import { canViewPageHistory } from '@/lib/history/version'
import { readRowPage } from '@/lib/database/row-page'
import { listColumns } from '@/lib/database/list-layout'
import { canEditRowLayout } from '@/lib/database/linked-access'
import { loadRelationLabels, relationIdsIn } from '@/lib/database/relation'
import { loadPeopleNames, peopleIdsOf } from '@/lib/database/people'
import { EMPTY_ROLLUP_PAGE } from '@/lib/database/rollup'
import { formulaPlanOf } from '@/lib/database/formula-plan'
import { rowJson } from '@/lib/database/http'
import type { feedClock } from '@/lib/database/row-feed'
// 행 페이지에만 서는 머리 부품은 지연 로드를 거친다(BD-1) — 서버 렌더는 그대로 · 보통 페이지의 첫 JS 에 들지 않는다
import { RowProperties, RowTabs, RowTitle, VerificationBadge } from './row-page-lazy'
import { listLayoutTabs } from '@/lib/database/layout-tab'
import { toVerificationCell } from '@/lib/database/verification-cell'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'
import { DocumentTitle } from '../document-title'
import { LiveScreenHead } from '../live-screen-head'
import { PageTrailNav } from './page-trail-nav'
import { StandaloneNav } from '../standalone-nav'
import { ScrollRestore, VisitMark } from './return-trip'
import { randomUUID } from 'node:crypto'
import { readAiConfig } from '@/lib/ai/config'
import { aiEntryFor } from '@/lib/ai/usage'

/** 제목 없는 페이지의 표시 문구. 저장된 값은 빈 배열이다. */
const UNTITLED = '제목 없음'

/** 페이지 화면 전체 · 데이터베이스 화면의 피크 패널. */
export type PageFrame = 'page' | 'peek'

/** 행 페이지의 몸을 관련 데이터베이스 탭(LT-2)으로 감싼다 — 보통 페이지 · 목록을 못 읽은 때는(null) 그대로 둔다. */
function TabsWrap({ rowTabs, children }: { rowTabs: Omit<ComponentProps<typeof RowTabs>, 'children'> | null; children: ReactNode }) {
  return rowTabs === null ? <>{children}</> : <RowTabs {...rowTabs}>{children}</RowTabs>
}

/** 볼 수 없거나 없는 페이지 — 페이지면 404, 피크면 패널 안의 한 줄(정본 [보강] 페이지 열기 모드 ②). */
function missing(frame: PageFrame) {
  if (frame === 'page') notFound()
  return (
    <p data-testid="peek-missing" className="px-8 py-6 text-sm text-neutral-500">
      이 페이지를 열 수 없습니다 — 지워졌거나 볼 권한이 없습니다.
    </p>
  )
}

/**
 * "전체 폭"인 본문 칸의 양옆 여백(FW-1) — 본문 칸(720px)까지는 24px, 화면이 더 넓어지면 그만큼 늘어 60px 에서 멈춘다(`cqw` 는 `data-wide-scope` 의 폭). 블록의
 * 손잡이(`+` · `⋮⋮` · 블록 왼쪽 58px)가 사이드바 위로 나가지 않을 자리다 — 24px 이던 때는 나갔다. 편 데이터베이스(`editor.css` 의 `[data-wide]`)와 같은 폭이 된다.
 */
const WIDE_PAD = 'px-[clamp(1.5rem,calc((100cqw-45rem)/2),3.75rem)]'

export async function PageContentBase({
  Editor,
  ctx,
  workspaceId,
  pageId,
  shareOpen,
  renderedAt,
  frame,
  trashHref,
}: {
  /** 본문 편집기 — 페이지 화면은 즉시(`PageContent`) · 피크는 지연(`PeekPageContent`)으로 넘긴다. */
  Editor: ComponentType<ComponentProps<typeof BodyEditor>>
  ctx: SessionContext
  workspaceId: string
  pageId: BlockId
  /** 공유 패널을 연 채로(`?share=1` — 인박스의 접근 요청 줄 · 7e-1). 피크는 늘 닫힌 채. */
  shareOpen: boolean
  /** 읽기 전의 시각 — 행 페이지의 속성 묶음이 구독할 때 들고 가 그 사이의 레이아웃 변경을 메운다(#250). */
  renderedAt: ReturnType<typeof feedClock>
  frame: PageFrame
  /** 휴지통으로 보낸 뒤 갈 곳 — 페이지 위의 피크(IB-4)면 그 페이지(창만 닫힌다). 없으면 행의 데이터베이스 · 부모 페이지. */
  trashHref?: string
}) {
  const page = await getPage(ctx, pageId)
  if (!page) {
    // 데이터베이스 id 로 온 옛 주소(DM-1 — 데이터베이스 멘션이 페이지 주소를 쥐고 있던 때의 것 · 가져오기 · 붙여넣기)는 표 화면으로
    // 보낸다. `getDatabase` 가 볼 수 있을 때만 ok 라 — 볼 수 없는 데이터베이스는 아래 그대로(404)이고 존재를 알리지 않는다.
    if (frame === 'page' && (await getDatabase(ctx, pageId)).ok) redirect(`/w/${workspaceId}/db/${pageId}`)
    // 볼 수 없는 **살아 있는** 페이지면 접근 요청 화면이다(7e-1 · F-06-15) — 그 주소의 페이지가 있다는 것만 알리고 제목은
    // 싣지 않는다(정본 §3.3 [보강] 접근 요청 ②). 없는 페이지 · 휴지통 · 다른 워크스페이스는 여전히 404 다 — getPage 가
    // workspace_id 를 술어에 넣으므로 다른 워크스페이스의 페이지도 여기로 온다.
    const noAccess = await noAccessState(ctx, pageId)
    if (noAccess === null) {
      // 휴지통의 페이지는 볼 수 있던 사람에게 읽기 전용으로 연다(TV-1 · F-11-05) — 피크는 "열 수 없습니다" 그대로
      const trashed = frame === 'page' ? await readTrashedPage(ctx, pageId) : null
      if (trashed === null) return missing(frame)
      const { trashedAt, id, ...view } = trashed
      return (
        <TrashedPage
          key={id}
          {...view}
          workspaceId={workspaceId}
          pageId={id}
          when={formatEditStampRelative(trashedAt, new Date(), await readViewerTimeZone(ctx))}
        />
      )
    }
    return (
      <>
        {/* 탭 제목(10d-7b) — 이름을 싣지 않는다. 피크는 탭을 바꾸지 않는다 */}
        {frame === 'page' && <DocumentTitle title={SCREEN_TITLES.noAccess} />}
        <NoAccess workspaceId={workspaceId} pageId={pageId} requested={noAccess.requested} />
      </>
    )
  }

  // 본문은 Y.Doc 이 정본이다(판결 X-1 · CRDT 6d) — 협업 편집기가 그 상태로 시작하고 협업 서버에 붙는다. 행으로 만든 문서는
  // 더 이상 화면이 읽지 않고, 참조 제목만 따로 받는다(참조 노드는 제목을 싣지 않는다 — §3.2-22).
  const [ancestors, children, state, pageRefs, access, moveTeamspaces, marks, openThreads, lock, history, rowPage, subscription, offlineAllowed, aiEntry, skillView] = await Promise.all([
    listAncestors(ctx, page),
    listChildPages(ctx, page.id),
    loadDocState(ctx, page.id),
    loadPageRefLabels(ctx, page.id),
    pageAccess(ctx, page.id),
    listTeamspaceDestinations(ctx),
    // 즐겨찾기 · 나가기 단추(GL-1) — 질의 하나
    readPageMarks(ctx, page.id),
    // 버튼에 띄울 수만 먼저 읽는다 — 패널을 열기 전에 목록을 한 번 더 부르지 않으려고.
    listDiscussions(ctx, page.id, { resolved: false }),
    // 잠금(7f-1) — 본문 · 제목의 편집 여부는 `access` 가 이미 담는다(잠긴 페이지는 view). 이것은 "잠김" 표시와 버튼용이다.
    pageLockState(ctx, page.id),
    // 기록(8d-2) — 고칠 수 있는 사람에게만 단추를 세운다(잠긴 페이지도 기록은 본다 · 라우트가 다시 묻는다).
    canViewPageHistory(ctx, page.id),
    // 데이터베이스 행이면 속성 묶음 · 제목 셀 · 그 데이터베이스(8f-1). 보통 페이지면 null.
    readRowPage(ctx, page.id),
    // 알림 받기(NM-1) — 지금 수준을 서버가 읽어 내려 준다(화면이 따로 부르지 않는다)
    readSubscription(ctx, page.id),
    // 오프라인 내려받기(OF-2) — 내보내기 정책을 따른다(끄면 소유자만). 스위치를 세울지만 정한다 — 라우트가 다시 묻는다
    mayDownloadOffline(ctx),
    // AI 에게 묻기의 입구(AI-2) — 빈 줄의 안내 · 스페이스 · `/ai` 의 까닭
    aiEntryFor(ctx, readAiConfig()),
    // 스킬(SK-2 · F-10-19) — 표시 · 설명 · 이 사람이 켜거나 끌 수 있는가(워크스페이스 설정 포함). 명령이 다시 판정한다
    readSkillView(ctx, page.id),
  ])

  // 방문 기록(F-07-04). **`getPage` 를 통과한 뒤**에 남긴다 — 볼 수 없는 페이지를
  // 열어본 흔적이 남으면 그 자체가 존재를 알려주는 신호가 된다.
  // 실패해도 던지지 않는다(`recordVisit` 머리말): 기록이 빠지는 것이 화면이
  // 안 열리는 것보다 낫다.
  await recordVisit(ctx, page.id)
  // getPage 가 통과했으므로 여기서 실패하면 그 사이에 지워진 것이다.
  if (!state.ok || pageRefs === null) return missing(frame)

  // 멘션 노드에는 id 뿐이다 — 이름 · 제목은 권한으로 거른 맵으로 준다(참조 제목과 같은 규칙 · §3.2-22). 백링크는
  // 역인덱스(`link_edge`)에서, 볼 수 있는 페이지만(F-07-09).
  // breadcrumb 의 teamspace(7c-2) — 루트 페이지의 부모다. 루트가 보이지 않으면(따로 공유받은 하위 페이지) 모른다. 이름은
  // **멤버에게만** 세운다 — 그 링크(teamspace 화면)는 멤버가 아니면 404 다(`getTeamspace`).
  const [mentionLabels, backlinks, teamspace] = await Promise.all([
    loadMentionLabels(ctx, mentionIdsOf(readBodyYDocWithSuggestions(state.value.ydoc, page.id))),
    withReadTransaction((tx) => listBacklinks(tx, ctx, page.id)),
    readTrailTeamspace(ctx, trailTeamspaceId(page, ancestors)),
  ])

  // 경로 — 머리와 본문의 breadcrumb 블록(8b-2)이 같은 줄을 그린다(`block/page-trail.ts` — 볼 수 있는 조상만 · teamspace 는 멤버에게만).
  // `/trail` API(ST-5)가 같은 함수로 읽는다 — 이미 읽은 값을 넘겨 직렬이 되지 않는다.
  const trail = composePageTrail({ workspaceId, page, ancestors, rowPage, teamspace })

  // ── 행의 속성 묶음(8f-1 · 8f-2) ──
  // 셀을 고칠 수 있는가 — **이 행의** 편집이고(6f-2b-1 — 셀 쓰기는 그 행의 권한으로 묻는다 · 만든 사람 규칙으로 자기 행만 고치는 사람도)
  // **이 행 페이지가 잠기지 않았다**(7f-2 — `access` 가 잠김을 이미 담는다). 구조(옵션 만들기 · 레이아웃)는 데이터베이스의 것이다 —
  // 데이터베이스가 잠기거나 못 열면 `readRowPage` 가 닫아서 준다. 행 페이지의 잠금은 레이아웃을 막지 않는다. 서버가 다시 묻는다.
  const rowColumns = rowPage === null ? [] : listColumns('record', rowPage.columns)
  const rowAccess = rowPage === null ? null : { ...rowPage.access, canEditContent: access === 'edit' }
  const rowRelationIds = rowColumns.filter((c) => c.type === 'relation').map((c) => c.propertyId)
  // 행 페이지의 페이지 설정(3b-2 · F-16-09 · F-16-10) — 레이아웃의 것이다(데이터베이스의 모든 행에 같다 · 정본 [보강] 페이지 설정 ③).
  // 일반 페이지는 null — 지금의 모양(좁게 · 접은 백링크 · 코멘트 단추 · 칠한 코멘트)이 그대로다.
  const settings = rowPage?.settings ?? null
  // 편집 이력(ED-1 · F-11-15) — 만든 사람 · 마지막으로 고친 사람 · 시각(열람자의 시간대). 이름은 게스트에게 보이지 않는다(`canListMembers`)
  const editNames = await editorNames(ctx, [page.createdBy, page.lastEditedBy])
  const seesNames = canListMembers(ctx.role)
  const viewerTimeZone = await readViewerTimeZone(ctx)
  const editNow = new Date() // 편집 시각 상대 표기의 "지금"(ED-3 — 그릴 때 한 번)
  // 누가 · 언제 잠갔나(LO-1) — 잠금을 풀 수 있는 사람에게만 서버가 채운다(`pageLockState`). 볼 수만 있는 사람은 null
  const lockNoteText = lockNote(lock, editNow, viewerTimeZone)
  const rowRelation =
    rowPage === null || rowRelationIds.length === 0
      ? { labels: {}, icons: {} }
      : await loadRelationLabels(ctx, relationIdsIn([rowPage.row], rowRelationIds))
  // 사람 칸의 이름(6g-2) — 이 행에 든 사람만
  const rowPeopleIds = rowColumns.filter((c) => c.type === 'people').map((c) => c.propertyId)
  const rowPeopleNames =
    rowPage === null || rowPeopleIds.length === 0
      ? {}
      : await loadPeopleNames(ctx, peopleIdsOf(rowPeopleIds.map((id) => rowPage.row.properties[id])))
  // 검증 배지(VF-2 · F-03-23) — 이 행의 표에 검증 속성이 있으면 머리에 선다(칸이 비면 편집하는 사람에게만 "검증하기")
  const verificationColumn = rowPage?.columns.find((c) => c.type === 'verification') ?? null
  const verificationCell =
    rowPage === null || verificationColumn === null ? null : toVerificationCell(rowPage.row.properties[verificationColumn.propertyId], new Date())
  const verificationNames = verificationCell === null ? {} : await loadPeopleNames(ctx, [verificationCell.verified_by])

  // 관련 데이터베이스 탭(LT-2) — 보는 사람 기준의 목록(대상 표를 볼 수 없는 탭은 빠져 있다). 보통 페이지 · 못 읽으면 감싸지 않는다
  const tabList = rowPage === null ? null : await listLayoutTabs(ctx, rowPage.dataSourceId)
  const tabsOf = rowPage !== null && tabList?.ok === true ? tabList.value : null
  const hasRelationProperty = rowPage?.columns.some((c) => c.type === 'relation') ?? false
  const rowTabs =
    rowPage !== null && tabsOf !== null
      ? { workspaceId, dataSourceId: rowPage.dataSourceId, pageId: page.id, initial: tabsOf, hasRelation: hasRelationProperty }
      : null

  // 틀만 다르다 — 페이지는 화면 전체(`main`) · 피크는 데이터베이스 화면의 패널 안(`div`)
  const Frame = frame === 'page' ? 'main' : 'div'
  return (
    <Frame
      // 페이지는 상단 바(본문 칸 밖 · 디자인-2a) + 본문 칸 · 피크는 패널 안에 그대로(본문 칸이 `contents` 라 머리와 같은 줄에 선다)
      className={frame === 'page' ? 'flex min-h-screen flex-col' : 'flex flex-col gap-6 px-8 py-6'}
      data-testid={frame === 'peek' ? 'peek-page' : undefined}
      // 한 화면에 본문이 둘일 때(IB-4) 페이지 단축키를 받을 쪽을 가른다(`page-keys.ts`)
      data-frame={frame}
      data-frame-page={page.id}
      data-full-width={settings?.fullWidth ? 'true' : undefined}
      data-inline-comments={settings?.inlineComments}
    >
      {/* 탭 제목(10d-7b) — 그 페이지의 평문 제목(행 페이지도). 피크는 탭을 바꾸지 않는다(화면은 데이터베이스다) */}
      {/* 탭 아이콘(IC-1) — 그 페이지의 아이콘(행 페이지도). 피크는 탭을 바꾸지 않는다. 둘 다 트리 신호를 따라간다(ST-7 — 경로의 지금 칸에서 읽는다) */}
      {frame === 'page' && <LiveScreenHead kind="page" eventId={page.id} trail={trail} />}
      {/*
        되돌아간 자리(NV-2 · F-07-12) — 이 렌더의 표지: 뒤로 · 앞으로가 받아 둔 렌더를 다시 그리면 방문을 서버에 알린다(위의 `recordVisit` 은 그때
        돌지 않는다 · 같은 `getPage` 규칙). 피크도(행을 연 것도 방문이다). 스크롤 복원은 창을 스크롤하는 페이지 화면만 — 본문이 늦게 붙는다
      */}
      <VisitMark workspaceId={workspaceId} pageId={page.id} render={randomUUID()} />
      {frame === 'page' && <ScrollRestore />}
      {/*
        상단 바(디자인-2a · 노션 실측: 높이 44px · 배경과 같은 바탕 · 아래 선 없음) — 왼쪽 경로 · 오른쪽 머리 단추. 페이지는 본문 칸 밖에서
        위에 고정한다(스크롤해도 남는다). 좁은 화면(md 미만 · 10j-1)에서는 감는다 — 한 줄이면 폰에서 문서 폭이 715px 로 늘었다. 그 폭에서는 왼쪽 위에 떠 있는
        사이드바 단추(☰)의 자리를 비운다(FX-31).
      */}
      <div
        data-testid="page-topbar"
        className={
          frame === 'page'
            ? 'sticky top-0 z-30 flex min-h-11 flex-wrap items-center justify-between gap-x-2 gap-y-1 bg-[var(--background)] px-3 py-1 max-md:pl-12'
            : 'flex flex-wrap items-center justify-between gap-2'
        }
      >
        {/* 독립 창(PWA)의 뒤로 · 앞으로(NV-3) — 그 창에서만 보인다 · 경로 앞. 피크는 데이터베이스 화면의 것 */}
        {/* 좁은 화면에서는 경로가 먼저 줄어든다(FX-41) — 4rem 까지 줄고도 단추가 못 들어갈 때만 감는다. 경로는 이 칸의 폭을 보고 더 접는다 */}
        <div className={`flex min-w-0 items-center gap-1 ${frame === 'page' ? 'max-md:@container max-md:min-w-16 max-md:flex-1 max-md:basis-0' : ''}`}>
          {frame === 'page' && <StandaloneNav />}
          {/* 경로 + 위 칸 단축키(NV-1 · F-07-12 — Ctrl/Cmd + Shift + U 가 바로 위 칸으로 · 피크는 데이터베이스 화면의 것) — 트리 신호를 따라간다(ST-5) */}
          <PageTrailNav workspaceId={workspaceId} pageId={page.id} trail={trail} upShortcut={frame === 'page'} />
        </div>

        <div className="flex flex-wrap items-center gap-0.5 md:flex-none md:flex-nowrap">
          {/* 잠김 표시는 상단 바에 · 잠그기 단추는 페이지 메뉴에(디자인-2b) */}
          <LockButton
            lockUrl={`/api/workspaces/${workspaceId}/pages/${page.id}/lock`}
            locked={lock?.locked ?? false}
            canToggle={lock?.canToggle ?? false}
            hint="잠긴 페이지 — 본문과 제목을 고칠 수 없습니다"
            note={lockNoteText}
            part="badge"
          />
          {/* 제안 모드(SG-1)가 켜진 동안의 표시 — 끄기 단추. 켜는 것은 페이지 메뉴 · 단축키(고칠 수 있는 사람만) */}
          {(access === 'edit' || access === 'suggest') && <SuggestionModePill pageId={page.id} />}
          {/* 접속자 줄(AW-1)의 자리 — 이 페이지의 본문 편집기가 이 자리에 그린다(포털 · 피크가 뜨면 머리마다 하나라 페이지 id 로 찾는다) */}
          <div data-presence-slot={page.id} data-testid="presence-slot" className="flex items-center" />
          <CommentPanel
            workspaceId={workspaceId}
            pageId={page.id}
            initialOpenCount={openThreads.ok ? openThreads.discussions.length : 0}
            showToggle={settings?.showDiscussions ?? true}
          />
          {/* 행의 권한 · 자리는 데이터베이스가 정한다 — 공유 · 옮기기는 행에 세우지 않는다(8f-1 · §7). 복제(DR-1) · 내보내기(RX-1)는 읽는 일이라 세운다(페이지 메뉴 안) */}
          {rowPage === null && <SharePanel workspaceId={workspaceId} pageId={page.id} initialOpen={shareOpen} />}
          <FavoriteButton workspaceId={workspaceId} pageId={page.id} initial={marks.favorite} />
          {/*
            페이지 메뉴(디자인-2b · 노션: 복제 · 옮기기 · 버전 기록 · 잠금 · 휴지통은 "···" 안) — 안의 부품은 메뉴 줄 모양이 되고 패널은
            카드 자리에 연다(`page-menu.tsx`).
          */}
          <PageMenu>
            {/* 페이지의 모습(PL-1 · F-02-07) — 노션의 "···" 맨 위 · 고칠 수 있는 사람만 · 데이터베이스 행은 레이아웃이 정한다 */}
            {rowPage === null && access === 'edit' && (
              <>
                <PageAppearanceControl workspaceId={workspaceId} pageId={page.id} initial={page.appearance} />
                <PageMenuDivider />
              </>
            )}
            {/* 제안 모드(SG-1 · F-05-12) — 고칠 수 있는 사람만(정본 [보강 SG-1] ① · 행도 본문이 있다) · 보는 사람의 화면 상태 */}
            {access === 'edit' && (
              <>
                <SuggestionModeToggle pageId={page.id} />
                <SuggestionListButton pageId={page.id} />
                <PageMenuDivider />
              </>
            )}
            {/* "제안 n개"(SG-3) — 본문에 제안이 있을 때만 · 볼 수 있는 사람도 목록을 본다(수락 · 거절 단추 없이) */}
            {access !== 'edit' && <SuggestionListButton pageId={page.id} divider />}
            {/* 알림 받기(NM-1 · F-05-17) — 볼 수 있는 사람 모두(게스트도) · 행도 */}
            <NotifyMeControl workspaceId={workspaceId} pageId={page.id} initial={subscription.ok ? subscription.level : DEFAULT_LEVEL} />
            <PageMenuDivider />
            <LockButton
              lockUrl={`/api/workspaces/${workspaceId}/pages/${page.id}/lock`}
              locked={lock?.locked ?? false}
              canToggle={lock?.canToggle ?? false}
              hint="잠긴 페이지 — 본문과 제목을 고칠 수 없습니다"
              note={lockNoteText}
              part="toggle"
              commandPageId={page.id}
            />
            {/* 스킬로 만들기(SK-2 · F-10-19) — 편집 권한이 있는 멤버 · "관리자만" 설정이면 꺼진 채 사유 · 끄기는 늘 된다 */}
            {skillView !== null && (
              <SkillMenuRows
                workspaceId={workspaceId}
                pageId={page.id}
                isSkill={skillView.isSkill}
                description={skillView.description}
                canSet={skillView.canSet}
                canUnset={skillView.canUnset}
                adminsOnly={skillView.adminsOnly}
              />
            )}
            {rowPage === null && (
              <MovePageControl
                workspaceId={workspaceId}
                pageId={page.id}
                currentParentId={page.parentPageId}
                currentTeamspaceId={page.teamspaceId}
                currentPrivate={page.ownerUserId !== null && page.ownerUserId === ctx.userId}
                teamspaces={moveTeamspaces}
              />
            )}
            {/* 복제는 원본을 고치지 않는다 — 볼 수만 있는 사람도 누를 수 있다(자리가 없으면 서버가 거부한다). */}
            {rowPage === null && <DuplicatePageButton workspaceId={workspaceId} pageId={page.id} />}
            {/* 행 복제(DR-1) — 같은 표의 원본 바로 뒤에 새 행(셀 · 본문 · 연결을 옮긴다). 행을 만들 수 있는 사람만(서버가 다시 묻는다) · 누르면 사본 행 페이지로 간다 */}
            {rowPage !== null && access === 'edit' && <DuplicatePageButton workspaceId={workspaceId} pageId={page.id} row />}
            {/* 번역(AI-4 · F-10-03) — 번역본은 새 하위 페이지 · 고칠 수 있는 사람만(게스트는 AI 를 쓰지 않는다) · 패널은 누를 때 받는다 */}
            {access === 'edit' && aiEntry.state !== 'forbidden' && <TranslatePageButton workspaceId={workspaceId} pageId={page.id} ai={aiEntry} />}
            {/* AI 와 이 페이지 대화(AI-6 · F-10-17) — 볼 수 있는 사람 모두(게스트는 AI 를 쓰지 않는다) · 채팅 화면으로 가는 링크뿐 */}
            {aiEntry.state !== 'forbidden' && <AiChatMenuLink workspaceId={workspaceId} pageId={page.id} />}
            {/* 내 AI 지시로 쓰기 · 해제(IN-1 · F-10-22) — AI 를 지금 쓸 수 있을 때만(꺼짐 · 게스트 · 공급자 없음에는 없다) · 상태는 메뉴를 열 때 받는다 */}
            {aiEntry.state === 'ready' && <AiInstructionsMenuRow key={page.id} workspaceId={workspaceId} pageId={page.id} />}
            {history && <PageHistoryButton workspaceId={workspaceId} pageId={page.id} />}
            {/* 업데이트 및 분석(4d-3 · F-11-04 · VA-2) — 볼 수 있는 사람 모두 · 행도. 분석 탭은 고칠 수 있는 사람만 — 기록과 같은 문(`edit_content` ·
                정본 §3.8 [보강 VA-0] ⑦)이라 그 판정을 그대로 쓴다(한 번 덜 묻는다 · 같음은 `page-view.db.test.ts` ⑥ 이 지킨다) */}
            <PageUpdatesButton workspaceId={workspaceId} pageId={page.id} analytics={history} />
            {/* Markdown 으로 복사(MD-5 · F-09-22) — 볼 수 있는 사람 모두 · 행도(서버가 내보내기 정책을 다시 묻는다) */}
            <CopyMarkdownButton workspaceId={workspaceId} pageId={page.id} />
            {/* 내보내기(F-09-14) — 행도(RX-1). 행을 읽을 수 있으면 그 내용을 파일로 받는다 · 속성 줄은 데이터베이스 내보내기 속 그 행과 같다 · 정책 · 권한은 서버가 다시 묻는다(페이지와 같은 문) */}
            <ExportButton workspaceId={workspaceId} rootId={page.id} />
            {/* 오프라인으로 쓰기(OF-2 · F-12-04) — 이 기기에만 · 페이지만(데이터베이스는 OF-4) · 내려받을 수 있는 사람만(내보내기 정책) */}
            {rowPage === null && offlineAllowed && <OfflineToggle workspaceId={workspaceId} pageId={page.id} userId={ctx.userId} />}
            <PageMenuDivider />
            <DeletePageButton
              workspaceId={workspaceId}
              pageId={page.id}
              childCount={children.length}
              parentPageId={page.parentPageId}
              // 행을 지우면 그 표로 돌아간다(행에는 부모 페이지가 없다) — 본문의 표에서 연 피크면 그 본문으로(IB-4).
              returnHref={trashHref ?? (rowPage === null || !rowPage.databaseOpenable ? undefined : `/w/${workspaceId}/db/${rowPage.databaseId}`)}
              // 커맨드 팔레트의 "휴지통으로 보내기"(CP-2) — 고칠 수 있는 사람에게만
              inPalette={access === 'edit'}
            />
            {/* 받은 페이지에서 나가기(GL-1) — 직접 부여가 있고 전체 권한이 아닐 때만 · 역할과 무관 */}
            {marks.leavable && <LeavePageButton workspaceId={workspaceId} pageId={page.id} />}
            {/* 편집 이력(ED-1 · F-11-15) — 노션의 "···" 맨 아래 · 이력이 아니라 최신 1건 */}
            <PageMenuDivider />
            <div data-testid="page-edit-info" className="flex flex-col gap-0.5 px-2 py-1.5 text-xs leading-snug text-neutral-400">
              {/* "API 로"(AC-4 · F-14-14) — 개인 토큰으로 한 일은 그 사람의 이름 뒤에 길을 붙인다 */}
              <span data-testid="page-edit-last" data-via-api={page.lastEditedViaApi ? 'true' : undefined} title={formatEditStamp(page.lastEditedAt, viewerTimeZone)}>
                마지막 편집 {withViaApi(editorLabel(page.lastEditedBy, editNames, seesNames), page.lastEditedViaApi)} ·{' '}
                {formatEditStampRelative(page.lastEditedAt, editNow, viewerTimeZone)}
              </span>
              <span data-testid="page-edit-created" data-via-api={page.createdViaApi ? 'true' : undefined} title={formatEditStamp(page.createdAt, viewerTimeZone)}>
                만든 사람 {withViaApi(editorLabel(page.createdBy, editNames, seesNames), page.createdViaApi)} ·{' '}
                {formatEditStampRelative(page.createdAt, editNow, viewerTimeZone)}
              </span>
            </div>
            {/* 단어 수 · 글자 수(CN-1) — 메뉴를 열 때 본문 편집기의 문서에서 센다 */}
            <PageMenuDivider />
            <PageMenuWordCount pageId={page.id} />
          </PageMenu>
        </div>
      </div>

      {/* 커버(PC-1 · F-02-06) — 상단 바 아래 전체 폭. 배너와 머리의 "커버 추가" 가 상태를 함께 쥔다(공급자는 DOM 을 만들지 않는다). */}
      <PageCoverProvider
        workspaceId={workspaceId}
        pageId={page.id}
        initialCover={page.cover}
        initialPosition={page.coverPosition}
        readOnly={access !== 'edit'}
      >
      <PageCoverBanner frame={frame === 'page' ? 'page' : 'peek'} />

      {/*
        폭의 기준(FW-1 · F-04-14) — 본문 칸이 쓸 수 있는 폭 전체(사이드바를 뺀 화면)를 `cqw` 로 재는 틀이다. 본문 안의 데이터베이스를 "전체 폭"으로 펴면 이 폭에서 양옆
        60px(블록 손잡이의 자리)만 남긴다(`editor.css` 의 `[data-wide]`). 사이드바를 접고 펴도 · 창 크기가 바뀌어도 CSS 가 따라간다(JS 로 재지 않는다). 피크는 이 틀을 세우지
        않는다 — 피크의 본문은 이미 창 폭에서 여백만 남은 폭이라 펴 줄 것이 없다(`contents`).
      */}
      <div
        className={frame === 'page' ? 'flex flex-1 flex-col [container-type:inline-size]' : 'contents'}
        data-wide-scope={frame === 'page' ? '' : undefined}
      >
      {/* 떠 있는 목차의 자리(TOC-1) — 본문 편집기의 늦은 조각이 여기에 그린다(포털). 끄기는 `data-hidden`(고르개가 누르는 즉시 단다) · 행은 늘 보인다 */}
      {frame === 'page' && <div className="toc-rail" data-outline-slot={page.id} data-hidden={rowPage === null && page.appearance.hideToc ? '' : undefined} />}
      {/* 본문 칸 — 페이지는 가운데 720px(전체 폭이면 넓게) · 피크는 패널의 줄 그대로(`contents`) */}
      <div
        className={
          frame === 'page'
            ? `mx-auto flex w-full ${(rowPage === null ? page.appearance.fullWidth : settings?.fullWidth) ? `max-w-none ${WIDE_PAD}` : 'max-w-3xl px-6'} flex-1 flex-col gap-6 pb-12 pt-12`
            : 'contents'
        }
        // 페이지의 모습(PL-1) — 서체 · 작은 글씨는 CSS 가 그린다(`editor.css` 의 `[data-page-font]` · `[data-page-small-text]`). 행은 쓰지 않는다(R5)
        data-page-font={rowPage === null && page.appearance.font !== 'default' ? page.appearance.font : undefined}
        data-page-small-text={rowPage === null && page.appearance.smallText ? '' : undefined}
        // 제목에서 Enter · ↓ 가 떠올라 **이 안의** 본문에 닿는 상자(HT-1) — 곁들여 보기는 그 창 안의 것이다
        data-title-body=""
      >
      {/*
        아이콘(8c-1)은 제목 위에 선다 — "아이콘 추가"는 이 머리에 마우스를 올리면 보인다(`group/header`). 간격은 아이콘 칸이 쥔다(디자인-4e —
        노션 실측: 아이콘이 있으면 상단 바 아래 96px · 78px · 제목까지 12px, 없으면 제목 위 84px). 피크는 패널의 줄 그대로(간격 없이).
      */}
      <div className={`group/header flex flex-col ${frame === 'page' ? '' : 'gap-2'}`}>
        <PageIconControl
          workspaceId={workspaceId}
          pageId={page.id}
          initialIcon={page.icon}
          readOnly={access !== 'edit'}
          header={frame === 'page'}
          actions={<PageCoverAddButton />}
        />
        {rowPage !== null && rowAccess !== null ? (
          <RowTitle
            workspaceId={workspaceId}
            rowId={page.id}
            titlePropertyId={rowPage.titlePropertyId}
            initialTitle={rowPage.row.title}
            canEdit={rowAccess.canEditContent}
            label="제목"
            testId="row-title"
          />
        ) : (
          <PageTitle workspaceId={workspaceId} pageId={page.id} initialTitle={page.plainTitle} readOnly={access !== 'edit'} />
        )}
      </div>

      {/* 스킬 칩(SK-2) — 제목 아래. 올려 보면 · 누르면 설명 */}
      {skillView?.isSkill === true && <SkillBadge description={skillView.description} />}

      {rowPage !== null && rowAccess !== null && verificationColumn !== null && (
        <div className="flex items-center gap-2">
          <VerificationBadge
            workspaceId={workspaceId}
            rowId={page.id}
            propertyId={verificationColumn.propertyId}
            initial={verificationCell}
            names={verificationNames}
            lastEditedAt={page.lastEditedAt.toISOString()}
            canEdit={rowAccess.canEditContent}
          />
        </div>
      )}

      {/* 관련 데이터베이스 탭(LT-2 · F-16-08) — 속성 묶음 · 백링크 · 본문을 "내용" 탭으로 감싼다. 보이는 탭이 없으면 탭 바 없이 지금 화면 그대로 */}
      <TabsWrap rowTabs={rowTabs}>
      {/*
        행의 속성 묶음(8f-1 · F-16-03) — 본문 위에 선다(F-16-07 *"제목 아래 … 모듈들 → 자유 본문 블록 순"*). 제목은 위의 제목 칸이라
        여기서 뺀다. 남는 속성이 없으면 그리지 않는다(F-16-03 *"잔여 0개 … 읽기 모드에서는 렌더 생략"*). 숨긴 속성 · 레이아웃 편집은
        묶음 안에서 갈린다(8f-2 · `row-property-group.tsx`).
      */}
      {rowPage !== null && rowAccess !== null && rowColumns.length > 0 && (
        <section aria-label="속성" data-testid="row-properties" className="flex flex-col gap-2">
          <RowProperties
            workspaceId={workspaceId}
            viewId={rowPage.viewId}
            dataSourceId={rowPage.dataSourceId}
            tableName={rowPage.tableName}
            variant="record"
            columns={rowColumns}
            layoutVersion={rowPage.layoutVersion}
            layoutUndo={rowPage.layoutUndo}
            pinned={rowPage.pinned}
            hideEmpty={rowPage.hideEmpty}
            emptyHidden={rowPage.emptyHidden}
            main={rowPage.main}
            panel={rowPage.panel}
            settings={rowPage.settings}
            showPropertyIcons={rowPage.settings.showPropertyIcons}
            canEditLayout={canEditRowLayout(rowAccess, rowColumns)}
            rows={[rowJson(rowPage.row)]}
            hasMore={false}
            nextCursor={null}
            relationLabels={rowRelation.labels}
            peopleNames={rowPeopleNames}
            relationIcons={rowRelation.icons}
            // rollup 은 레코드 모양에서 빠진다(`listColumns('record', …)` — 템플릿 화면과 같다 · §7).
            rollupValues={EMPTY_ROLLUP_PAGE}
            // 수식은 그 행의 칸으로 화면이 계산한다(2i-3a) — 계획은 표의 속성 전부로(제목 · 숨긴 속성도 수식은 읽는다).
            formulaPlan={formulaPlanOf(rowPage.columns, new Date())}
            access={rowAccess}
            sorts={[]}
            renderedAt={renderedAt}
          />
        </section>
      )}

      {/*
        백링크 — F-07-09 "제목 아래 `{#} backlinks`, 접힌 채로". 볼 수 없는 페이지는 개수에도 없다. 행 페이지는 레이아웃이 정한다(3b-2 ·
        F-16-09) — 늘 펼침 · 접어 둠(기본 — 16 의 "호버할 때만"을 누르면 펼치는 것으로 · 터치 화면에도 같은 길) · 보이지 않음.
      */}
      {backlinks.length > 0 && settings?.backlinks !== 'off' && (
        <details
          aria-label="백링크"
          data-testid="page-backlinks"
          open={settings?.backlinks === 'always'}
          className="text-sm text-neutral-500"
        >
          <summary className="cursor-pointer select-none">이 페이지를 멘션한 페이지 {backlinks.length}</summary>
          <ul className="mt-1 flex flex-col gap-1 pl-4">
            {backlinks.map((b) => (
              <li key={b.pageId}>
                <Link href={`/w/${workspaceId}/${b.pageId}`} className="hover:underline underline-offset-4">
                  <PageIconView icon={b.icon} fallback className="mr-1.5 align-[-0.125em]" />
                  {b.title || UNTITLED}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Editor
        workspaceId={workspaceId}
        pageId={page.id}
        userId={ctx.userId}
        collabUrl={collabServerUrl()}
        initialState={Buffer.from(Y.encodeStateAsUpdate(state.value.ydoc)).toString('base64')}
        canEdit={access === 'edit'}
        locked={lock?.locked ?? false}
        initialPageRefTitles={pageRefs.titles}
        initialMentionLabels={mentionLabels}
        // 하위 페이지 참조 · 멘션의 아이콘(8c-2) — 둘 다 권한으로 거른 맵에서 왔다(볼 수 있고 아이콘이 있는 것만).
        initialPageIcons={{ ...pageRefs.icons, ...mentionLabels.pageIcons }}
        // 본문 안의 데이터베이스가 펼친 표인가 · 링크 한 줄인가(TI-1) — 같은 권한 필터. 없는 것은 "모른다" = 표를 펴지 않는다
        initialDatabaseInline={pageRefs.inline}
        breadcrumb={trail}
        // AI 에게 묻기의 입구(AI-2) — 스위치 · 공급자 · 게스트. 판정은 부를 때 게이트가 다시 한다
        ai={aiEntry}
        // 본문의 표에서 연 행은 이 페이지 위의 피크로(IB-4) — 피크 안의 본문에서는 행 화면으로 간다(피크 위에 피크를 쌓지 않는다)
        peekRows={frame === 'page'}
        outline={frame === 'page'}
      />
      </TabsWrap>
      {/* 하위 페이지는 본문의 페이지 블록으로만 보인다 — 노션과 같다(만들기는 `/페이지` · 사이드바의 +). 본문 아래의 따로 쓰는 목록은
          본문에 페이지 블록을 넣을 수 없던 MVP 때의 것이었다 · 하위 페이지를 만들면 서버가 부모 본문에 참조를 넣는다 */}
      </div>
      </div>
      </PageCoverProvider>
    </Frame>
  )
}
