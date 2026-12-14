/**
 * 워크스페이스 레이아웃 — 사이드바가 여기 산다 (F-02-03).
 *
 * 페이지마다 사이드바를 렌더하면 페이지를 옮길 때마다 트리가 다시 마운트되고
 * 펼침 상태·스크롤이 날아간다. 레이아웃에 두면 자식 라우트가 바뀌어도
 * 사이드바 컴포넌트는 살아 있다.
 *
 * 진입 게이트가 레이아웃과 페이지 양쪽에서 돈다. 중복 조회로 보이지만
 * **레이아웃만 검사하고 페이지가 믿는 구조는 위험하다** — 나중에 이 레이아웃
 * 밖에 라우트가 하나 생기면 그 라우트만 통째로 무방비가 된다. 각자 확인한다.
 *
 * **워크스페이스 밖의 사람**(로그인했지만 멤버십이 없거나 떠난 사람 · 7g-2)에게는 404 로 끝내지 않고 **빈 틀**만 준다 — 사이드바도
 * 검색도 없이 자식만. 그 사람이 볼 수 있는 자식은 페이지 화면의 접근 요청 하나이고(`[pageId]/page.tsx`), 나머지 화면은 각자의
 * 게이트(`requirePageSession`)가 404 로 끝낸다 — 위의 "각자 확인한다"가 여기서 지켜야 할 규칙이 된다. 없는 워크스페이스에도 같은
 * 틀이 선다(존재를 가르지 않는다).
 */

// 블록 수식(Phase 2 1a)의 글꼴 · 배치 — KaTeX 의 출력은 이 스타일시트가 있어야 수식으로 보인다. 편집기 · 읽기 전용 미리보기 모두 이 안이다.
import 'katex/dist/katex.min.css'
import { readAiConfig } from '@/lib/ai/config'
import { aiEntryFor } from '@/lib/ai/usage'
import { signedInAccounts } from '@/lib/auth/accounts'
import { readAccounts } from '@/lib/auth/accounts-cookie'
import { accountChoiceProps, visitPage } from '@/lib/auth/page-session'
import { entitlement } from '@/lib/billing/entitlement'
import { groupSidebarRoots, listPageTree } from '@/lib/block/page-tree'
import { listTrash } from '@/lib/block/trash'
import { treeFeedClock } from '@/lib/block/tree-feed'
import { listFavorites, listRecent } from '@/lib/nav/recent'
import { RECENT_FETCH_LIMIT } from '@/lib/nav/section-count'
import { unreadCount } from '@/lib/notification/inbox'
import { switcherOf, withWorkspaces, workspaceNameOf } from '@/lib/workspace/list'
import { canBrowseTeamspaces, canCreateTeamspace, listMyTeamspaces } from '@/lib/workspace/teamspace'
import { AccountChooser } from './account-chooser'
import { Sidebar, type SidebarNode } from './sidebar'
import { SearchOverlay } from './search-overlay'
import { TreeLive } from './tree-live'
import { PerfReporter } from './perf-reporter'
import { normalizeSampleRate } from '@/lib/perf/perf-reporter'
import { currentRelease } from '@/lib/platform/release-server'
import { ReleaseWatcher } from './release-watcher'
import { ThemeShortcut } from './theme-shortcut'
import { KeyboardCaret } from './keyboard-caret'
import { TimeZoneCookie } from './time-zone-cookie'
import { ViewerLocaleProvider } from '@/lib/settings/viewer-locale-client'
import { viewerLocalePreferences } from '@/lib/settings/viewer-locale'
import { OfflineUserMark } from './offline-user-mark'
import { OfflineResync } from './offline-resync'
import { collabServerUrl } from '@/lib/collab/collab-url'
import { WorkspaceShortcut } from './workspace-shortcut'
import { AiShortcut } from './ai-shortcut'
import { ShortcutsHost } from './shortcuts-host'
import { NavShortcut } from './nav-shortcut'

/**
 * 서버 타입에서 클라이언트로 넘길 최소 모양만 남긴다. `teamspaceId` 는 넘기지 않는다 — 섹션은 여기서 이미 갈랐고, 멤버가
 * 아닌 teamspace 에서 공유받은 페이지의 그 id 를 화면에 줄 까닭이 없다(7c-2).
 */
function toSidebarNode(node: Awaited<ReturnType<typeof listPageTree>>[number]): SidebarNode {
  return {
    id: node.id,
    title: node.title,
    icon: node.icon,
    kind: node.kind,
    hasChildren: node.hasChildren,
    canAddChild: node.canAddChild,
    children: node.children.map(toSidebarNode),
  }
}

export default async function WorkspaceLayout({
  params,
  children,
}: LayoutProps<'/w/[workspaceId]'>) {
  const { workspaceId } = await params
  const visit = await visitPage(workspaceId)
  if (!('member' in visit)) {
    // 지금 계정은 멤버가 아니다 — 함께 로그인한 다른 계정이 들어올 수 있으면 요청 화면 · 404 **보다 먼저** 계정 고르기(MA-1 · F-14-07).
    // "지금 계정으로 계속"(`<details>`)을 펼치면 아래의 children(밖의 사람 요청 화면 · 404)이 보인다. 없으면 지금까지와 같다.
    if (visit.choice !== null) {
      const props = await accountChoiceProps(workspaceId, visit.choice)
      return (
        <div className="min-h-screen">
          <AccountChooser workspaceId={props.workspaceId} workspaceName={props.workspaceName} accounts={props.accounts} destination={props.destination}>
            {children}
          </AccountChooser>
        </div>
      )
    }
    return <div className="min-h-screen">{children}</div>
  }
  const ctx = visit.member
  // 트리를 읽기 **전**의 시각(ST-1) — 사이드바의 실시간 구독이 붙기 전에 바뀐 것을 알아챈다(`tree-feed.ts` "구독이 붙기 전의 틈")
  const treeRenderedAt = treeFeedClock()

  const [tree, teamspaces, trash, recent, favorites, inboxUnread, workspaceName, switcher, otherAccounts, privateTeamspaceAllowed, teamspaceFilterAllowed, aiEntry, locale] = await Promise.all([
    listPageTree(ctx, { scope: 'sidebar' }),
    listMyTeamspaces(ctx),
    listTrash(ctx),
    // 최근(10n-68) — 고를 수 있는 가장 큰 수까지 보내고 화면이 자른다(기본 표시는 7 그대로 · 사이드바의 "···")
    listRecent(ctx, RECENT_FETCH_LIMIT),
    listFavorites(ctx),
    unreadCount(ctx),
    workspaceNameOf(ctx),
    switcherOf(ctx),
    // 이 브라우저에 함께 로그인한 다른 계정들(8j-3 · F-14-09) — 쿠키에서 읽는다. 지금 계정(이 ctx 의 세션)은 빼고 · 토큰은 싣지 않는다.
    readAccounts()
      .then((accounts) => signedInAccounts(accounts.active, accounts.others))
      .then((view) => withWorkspaces(view.others)),
    // teamspace 만들기 폼의 private 고르개(8k-3 · 표시 전용 — 서버가 다시 묻는다).
    entitlement(ctx.workspaceId, 'teamspace.private'),
    // 검색의 팀스페이스 필터(10a-3b · 표시 전용 — 검색 명령이 질의를 만들 때 다시 묻는다).
    entitlement(ctx.workspaceId, 'search.teamspace_filter'),
    // 검색 창의 "AI 에게 묻기"(QA-1 · 정본 [보강 QA-0] ②) — AI 를 지금 쓸 수 있을 때만(공급자 · 스위치 · 게스트가 아님 · 표시 전용 — 게이트가 다시 본다)
    aiEntryFor(ctx, readAiConfig()),
    // 언어와 지역(LR-2) — 계정의 시간대 · 주 시작 설정을 클라이언트의 한 곳(`ViewerLocaleProvider`)으로 내려준다(요청마다 한 번 읽는다)
    viewerLocalePreferences(ctx),
  ])
  // 루트를 섹션으로 가른다(F-07-16 의 파생 섹션 · 판결문 C-9 — Teamspaces · 공유됨 · 개인 · 워크스페이스 · 7c-7).
  const sections = groupSidebarRoots(tree, teamspaces)

  return (
    <ViewerLocaleProvider timeZone={locale.timeZone} weekStart={locale.weekStart}>
    <div className="flex min-h-screen">
      <Sidebar
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        email={switcher.email}
        accountName={switcher.name}
        accountAvatarUrl={switcher.avatarUrl}
        userId={ctx.userId}
        collabUrl={collabServerUrl()}
        workspaces={switcher.workspaces}
        otherAccounts={otherAccounts}
        tree={sections.workspacePages.map(toSidebarNode)}
        privatePages={sections.privatePages.map(toSidebarNode)}
        shared={sections.shared.map(toSidebarNode)}
        teamspaces={sections.teamspaces.map(({ teamspace, pages }) => ({
          id: teamspace.id,
          name: teamspace.name,
          icon: teamspace.icon,
          canCreatePages: teamspace.canCreatePages,
          pages: pages.map(toSidebarNode),
        }))}
        aiBuild={aiEntry.state === 'ready'}
        canCreateTeamspace={canCreateTeamspace(ctx.role)}
        privateTeamspaceAllowed={privateTeamspaceAllowed}
        canBrowseTeamspaces={canBrowseTeamspaces(ctx.role)}
        canCreatePrivatePage={ctx.role !== 'guest'}
        trash={trash.map((e) => ({
          id: e.id,
          kind: e.kind,
          databaseName: e.databaseName,
          title: e.title,
          icon: e.icon,
          trashedAt: e.trashedAt.toISOString(),
          purgeAfter: e.purgeAfter?.toISOString() ?? null,
          descendantCount: e.descendantCount,
        }))}
        recent={recent.map((e) => ({ id: e.id, title: e.title, icon: e.icon }))}
        favorites={favorites.map((e) => ({ id: e.id, title: e.title, icon: e.icon }))}
        inboxUnread={inboxUnread}
      />
      <div className="min-w-0 flex-1">{children}</div>
      {/* 사이드바 트리의 실시간 갱신(ST-1 · F-07-16) — 다른 사람이 제목 · 아이콘 · 위치 · 휴지통을 바꾸면 새로고침 없이 이 레이아웃을 다시 읽는다 */}
      <TreeLive workspaceId={workspaceId} since={treeRenderedAt} />

      {/*
        검색 오버레이 — W7 / F-07-01. 레이아웃에 두는 이유가 사이드바와 같다:
        페이지마다 렌더하면 페이지를 옮길 때마다 다시 마운트되고, 단축키 리스너가
        라우트 전환 사이에 비는 구간이 생긴다.

        빈 상태의 데이터는 **이미 읽은 `recent` 를 그대로 쓴다**(F-07-01:
        "입력 0자 = 이동 모드(최근 방문)"). 같은 것을 두 번 질의하지 않는다.
      */}
      {/* 테마 단축키(8h · F-12-03) — 어디서든 Ctrl/Cmd + Shift + L. 계정의 설정이라 워크스페이스 안이면 어디서나 같다. */}
      <ThemeShortcut workspaceId={workspaceId} />
      {/* AI 단축키(AI-6 · F-10-17) — 어디서든 Ctrl/Cmd + Shift + J 가 AI 채팅 화면으로(검색 창이 열려 있고 글이 있으면 그 글을 묻는다 — QA-1) */}
      <AiShortcut workspaceId={workspaceId} />
      {/* 키보드 단축키 도움말(KS-1 · F-12-01) — 어디서든 Ctrl/Cmd + Shift + / · 팔레트의 "키보드 단축키" · 사이드바의 줄. 패널은 열 때 받는다 */}
      <ShortcutsHost />
      {/* 이동 단축키(NV-1 · F-07-12) — 어디서든 Ctrl/Cmd + [ 뒤로 · ] 앞으로(브라우저 히스토리 그대로 · 이 탭의 첫 앱 항목이면 무시) */}
      <NavShortcut />
      {/* 소프트 키보드(10j-4 · F-12-12) — 보이는 영역만 줄이는 브라우저(iOS Safari)에서 캐럿이 키보드 아래에 남지 않게. 터치 기기에서만 듣는다 */}
      <KeyboardCaret />
      <TimeZoneCookie />
      {/* 오프라인 껍데기가 누구의 목록을 보일지(OF-2) — 마지막으로 앱을 연 사람을 이 기기에 적는다 */}
      <OfflineUserMark userId={ctx.userId} />
      {/* 다시 붙으면(OF-3) — 앱을 열 때 · `online` 마다 내려받은 페이지를 서버와 맞춘다(남은 편집 보내기 · 바뀐 것 다시 받기 · 볼 수 없게 된 것 지우기) */}
      <OfflineResync userId={ctx.userId} collabUrl={collabServerUrl()} />
      {/* 워크스페이스 단축키(8j-1 · F-14-09) — Ctrl/Cmd + Shift + 1~9 가 스위처 목록의 그 자리로. 같은 이유로 사이드바 밖에 둔다. */}
      <WorkspaceShortcut workspaceId={workspaceId} workspaceIds={switcher.workspaces.map((w) => w.workspaceId)} />
      {/* 성능 계측(10e-1b · F-12-18) — 이 문서의 수집기. 표본 비율은 환경 변수(기본 0.2 · 0 이면 끈다) */}
      <PerfReporter sampleRate={normalizeSampleRate(process.env.PERF_SAMPLE_RATE)} />
      {/* 새 버전 알림(10h-1 · F-12-17) — 이 렌더의 배포 표지를 넘긴다. 화면이 다시 보일 때 · 10분마다 묻고 다르면 띠 */}
      <ReleaseWatcher release={currentRelease()} />
      <SearchOverlay
        workspaceId={workspaceId}
        recent={recent.map((e) => ({ id: e.id, title: e.title, icon: e.icon }))}
        teamspaces={teamspaces.map((t) => ({ id: t.id, name: t.name }))}
        teamspaceFilterAllowed={teamspaceFilterAllowed}
        aiAsk={aiEntry.state === 'ready'}
      />
    </div>
    </ViewerLocaleProvider>
  )
}
