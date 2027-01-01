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
import { cookies } from 'next/headers'
import type { CSSProperties } from 'react'
import { readSidebarWidth, SIDEBAR_WIDTH_COOKIE, SIDEBAR_WIDTH_DEFAULT } from '@/lib/nav/sidebar-width'
import { SIDEBAR_SECTIONS_COOKIE } from '@/lib/nav/sidebar-sections'
import { readAiConfig } from '@/lib/ai/config'
import { aiEntryFor } from '@/lib/ai/usage'
import { signedInAccounts } from '@/lib/auth/accounts'
import { readAccounts } from '@/lib/auth/accounts-cookie'
import { accountChoiceProps, visitPage } from '@/lib/auth/page-session'
import { entitlement } from '@/lib/billing/entitlement'
import { loadSidebarLive } from '@/lib/nav/sidebar-data'
import { unreadCount } from '@/lib/notification/inbox'
import { switcherOf, withWorkspaces, workspaceHeadOf } from '@/lib/workspace/list'
import { canBrowseTeamspaces, canCreateTeamspace } from '@/lib/workspace/teamspace'
import { AccountChooser } from './account-chooser'
import { Sidebar } from './sidebar'
import { SearchOverlay } from './search-overlay'
import { TreeLive } from './tree-live'
import { PerfReporterLazy } from './perf-reporter-lazy'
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
          <AccountChooser workspaceId={props.workspaceId} workspaceName={props.workspaceName} workspaceIcon={props.workspaceIcon} accounts={props.accounts} destination={props.destination}>
            {children}
          </AccountChooser>
        </div>
      )
    }
    return <div className="min-h-screen">{children}</div>
  }
  const ctx = visit.member
  const cookieStore = await cookies()
  // 사이드바 구역의 접힘 · 숨김 · 차례(SS-1) · 마지막 수정순(SS-2) — 값 그대로 건넨다(읽기는 `lib/nav/sidebar-sections.ts` 한 곳)
  const sectionsCookie = cookieStore.get(SIDEBAR_SECTIONS_COOKIE)?.value ?? ''
  const [side, inboxUnread, workspaceHead, switcher, otherAccounts, privateTeamspaceAllowed, teamspaceFilterAllowed, aiEntry, locale] = await Promise.all([
    // 트리 신호로 바뀔 수 있는 것(트리 · teamspace 머리 · 휴지통 · 최근 · 즐겨찾기) — 트리 묻기의 답(`tree/changes`)과 같은 함수(ST-4 · FX-15)
    loadSidebarLive(ctx, sectionsCookie),
    unreadCount(ctx),
    workspaceHeadOf(ctx),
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

  // 사이드바 너비(SW-1 · F-02-03) — 쿠키를 읽어 처음부터 그 폭으로 그린다. 기본이면 변수를 세우지 않는다(`sidebar.tsx` 의 16rem)
  const sidebarWidth = readSidebarWidth(cookieStore.get(SIDEBAR_WIDTH_COOKIE)?.value)

  return (
    <ViewerLocaleProvider timeZone={locale.timeZone} weekStart={locale.weekStart}>
    <div
      data-sidebar-root
      className="flex min-h-screen"
      style={sidebarWidth === SIDEBAR_WIDTH_DEFAULT ? undefined : ({ '--nc-sbw': `${sidebarWidth}px` } as CSSProperties)}
    >
      <Sidebar
        workspaceId={workspaceId}
        workspaceName={workspaceHead.name}
        workspaceIcon={workspaceHead.icon}
        email={switcher.email}
        accountName={switcher.name}
        accountAvatarUrl={switcher.avatarUrl}
        userId={ctx.userId}
        collabUrl={collabServerUrl()}
        workspaces={switcher.workspaces}
        otherAccounts={otherAccounts}
        renderedAt={side.at}
        sectionsCookie={sectionsCookie}
        lazy={side.lazy}
        tree={side.tree}
        privatePages={side.privatePages}
        shared={side.shared}
        teamspaces={side.teamspaces}
        aiBuild={aiEntry.state === 'ready'}
        canCreateTeamspace={canCreateTeamspace(ctx.role)}
        privateTeamspaceAllowed={privateTeamspaceAllowed}
        canBrowseTeamspaces={canBrowseTeamspaces(ctx.role)}
        canCreatePrivatePage={ctx.role !== 'guest'}
        trashCount={side.trashCount}
        recent={side.recent}
        favorites={side.favorites}
        inboxUnread={inboxUnread}
      />
      <div className="min-w-0 flex-1">{children}</div>
      {/* 사이드바 트리의 실시간 갱신(ST-1 · F-07-16) — 다른 사람이 제목 · 아이콘 · 위치 · 휴지통을 바꾸면 새로고침 없이 사이드바 데이터만 다시 받는다(ST-4 — 화면 전체를 다시 읽지 않는다) */}
      <TreeLive workspaceId={workspaceId} since={side.at} />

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
      <PerfReporterLazy sampleRate={normalizeSampleRate(process.env.PERF_SAMPLE_RATE)} />
      {/* 새 버전 알림(10h-1 · F-12-17) — 이 렌더의 배포 표지를 넘긴다. 화면이 다시 보일 때 · 10분마다 묻고 다르면 띠 */}
      <ReleaseWatcher release={currentRelease()} />
      <SearchOverlay
        workspaceId={workspaceId}
        recent={side.recent}
        teamspaces={side.teamspaces.map((t) => ({ id: t.id, name: t.name }))}
        teamspaceFilterAllowed={teamspaceFilterAllowed}
        aiAsk={aiEntry.state === 'ready'}
      />
    </div>
    </ViewerLocaleProvider>
  )
}
