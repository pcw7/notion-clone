'use client'

/**
 * 사이드바 — F-02-03 / F-07-16
 *
 * ──────────────────────────────────────────────────────────────────────
 * 펼침 상태는 로컬에 둔다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-02-03 은 `sidebar_state(user_id, block_id, expanded)` 테이블을 제안하고,
 * 동시에 *"다른 기기에서 펼침 상태 변경 — 로컬 저장이면 기기별로 갈린다.
 * **어느 쪽인지 제품 결정 필요** `[확인필요]`"* 라고 남겼다.
 *
 * **정본(`00-canonical-data-model.md`)에는 그 테이블이 없다.** CLAUDE.md 절대
 * 제약 3 대로, 정본에 없는 테이블을 만들려면 정본을 먼저 고쳐야 한다. 펼침
 * 상태 하나 때문에 스키마 판결을 열 이유가 없으므로 **`localStorage`(기기별)**
 * 로 간다. 서버 동기화가 필요해지면 그때 정본에 테이블을 추가한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 섹션 — 즐겨찾기 · Teamspaces · 공유됨 · 개인 페이지 · 워크스페이스 페이지 (7c-2 · 7c-7)
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-07-16: *"섹션 = 권한 상태의 **파생 뷰**이지 저장된 분류가 아니다."* 트리는
 * 서버가 한 벌로 엮고 레이아웃이 루트를 **내 teamspace 별로** 갈라 준다
 * (`groupSidebarRoots`). 여기서는 그 모양대로 그린다 — 가르는 규칙을 화면에
 * 두 벌 두지 않는다. teamspace 는 이름(→ 그 teamspace 의 화면) · `+`(그 최상위에
 * 새 페이지) · `▦`(새 데이터베이스 — 7c-4) · 그 아래 트리다. 나머지 루트는 셋으로 갈린다(7c-7) — "개인 페이지"(내 개인
 * 최상위) · "공유됨"(남의 개인 페이지 · 멤버가 아닌 teamspace 의 페이지 · 따로 공유받은 하위 페이지) · "워크스페이스
 * 페이지"(주인 없는 진짜 최상위). teamspace 를 만들 수도 가질 수도 없는 사람(게스트)의 사이드바는 전과
 * 같다 — 섹션 머리도 없다.
 *
 * 구역 머리(즐겨찾기 · Teamspaces · 공유됨 · 개인 · 워크스페이스 · 최근)를 눌러 접고, `···` 로 차례를 바꾸거나 숨긴다(SS-1 · 정본 [보강 SS-1]).
 * 접힘 · 숨김 · 차례는 쿠키 하나(`lib/nav/sidebar-sections.ts`)다. 접거나 숨긴 구역은 줄을 그리지 않는다 — teamspace 하나하나는 접지 않는다.
 *
 * 머리의 `⌕` 는 **둘러보기**(7c-5) 다 — 내가 멤버가 아닌 open · closed teamspace 를 보는 화면으로 간다. 멤버가 아닌 것은
 * 사이드바에 세울 수 없으니(그러면 "내 teamspace" 의 뜻이 흐려진다) 화면을 따로 둔다.
 */

import {
  createContext,
  Fragment,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import Link from '@/app/link'
import { usePathname, useRouter } from 'next/navigation'

import { DATABASE_GLYPH, type PageIcon } from '@/lib/block/page-icon'
import { matchesShortcut } from '@/lib/shortcuts/match'
import dynamic from 'next/dynamic'
import { WorkspaceSwitcher, type SwitcherOtherAccount, type SwitcherWorkspace } from './workspace-switcher'
import { AiBuildButton } from './ai-build-button'
import { ImportButton } from './import-button'
import { teamspaceIcon } from './teamspace-icon'
import { TrashPanel } from './trash-panel'
import { SIDEBAR_TOGGLE_EVENT, openShortcutsPanel } from './app-commands'
import { getSidebarStore, readSectionCookie, subscribeSectionPrefs, updateSectionPrefs } from './sidebar-state'
import { moveSection, readSectionPrefs, SECTION_LABELS, sectionNeighbor, setSectionFlag, type SectionKey } from '@/lib/nav/sidebar-sections'
import { SidebarResizeHandle } from './sidebar-resize-handle'
import { getVisitHistory } from './visit-history'
import { ChevronRight, EyeOff, Home, Inbox, Keyboard, Library, Search, Settings, Sparkles } from 'lucide-react'
import { SIDEBAR_ICON, SIDEBAR_ICON_STROKE, SIDEBAR_ROW, SIDEBAR_ROW_CURRENT, SIDEBAR_SECTION_HEAD } from './sidebar-style'
import { openSearchOverlay, prefetchSearchBody } from './search-shared'
import { PageIconView } from './page-icon-view'
import { requestDatabaseDuplicate, requestDuplicate } from './duplicate-lazy'
import { TAB_DRAG_THRESHOLD, tabDropBefore, tabDropLineX, type TabBox } from '@/lib/database/tab-drag'
import { RECENT_FETCH_LIMIT, sectionCount, sectionCountLabel, visibleRowCount, type NavSectionKey, type SectionCounts } from '@/lib/nav/section-count'
import { overlayVisits } from '@/lib/nav/recent-overlay'
import { containsAcrossLayers } from './anchored-layer'
import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import type { TreeDragEnv, TreeDragState, TreeMoveRequest } from './sidebar-tree-drag'
import { SIDEBAR_LIVE_EVENT, newerSidebar, type SidebarLive } from './tree-live-events'
import type { ItemMenuRequest, MenuBox } from './sidebar-item-menu'

// teamspace 만들기 폼(BD-2) — "+" 를 누른 뒤에야 선다 · 단추에 올리거나 포커스하면 미리 받는다
const TeamspaceCreateForm = dynamic(() => import('./teamspace-create').then((m) => m.TeamspaceCreateForm))
// 끌어 놓기가 볼 수 있는 사람을 바꿀 때의 확인(SD-2 · 7c-13) — 그때서야 받는다
const TreeMoveConfirm = dynamic(() => import('./sidebar-move-confirm').then((m) => m.TreeMoveConfirm))
// 큰 워크스페이스의 가지 받기(SL-3) — 서버가 뿌리만 실었을 때만 받는다
const TreeBranches = dynamic(() => import('./tree-branches').then((m) => m.TreeBranches), { ssr: false })
const prefetchTeamspaceCreate = (): void => {
  void import('./teamspace-create').catch(() => undefined)
}
// 구역 머리의 `···` 메뉴 · "숨긴 구역" 목록(SS-1) — 눌러서 연 뒤에야 선다
const SidebarSectionMenu = dynamic(() => import('./sidebar-section-menu').then((m) => m.SidebarSectionMenu))
const HiddenSectionList = dynamic(() => import('./sidebar-section-menu').then((m) => m.HiddenSectionList))
const warmSectionMenu = (): void => {
  void import('./sidebar-section-menu').catch(() => undefined)
}

export type SidebarNode = {
  id: string
  title: string
  /** 아이콘 — 없으면 null(기본 글리프: 페이지는 문서(8c-1), 데이터베이스는 표(8c-3b)). */
  icon: PageIcon | null
  /** 풀페이지 데이터베이스는 페이지 라우트로 열리지 않는다 — 링크를 고르는 근거다. */
  kind: 'page' | 'database'
  hasChildren: boolean
  /** 이 아래에 하위 페이지를 만들 수 있는가([보강 SB-1]) — 아니면 `+` 를 세우지 않는다(서버의 문과 같은 판정). */
  canAddChild: boolean
  children: SidebarNode[]
  /** 큰 워크스페이스에서 아직 받지 않은 가지(SL-3) — `failed` 는 받기가 실패했다(접었다 펴면 다시). */
  more?: boolean
  failed?: boolean
}

/**
 * 사이드바의 teamspace 하나 — 내가 멤버인 것만 온다. `pages` 는 그 최상위부터의 트리다. `canCreatePages` 는 그 최상위에 둘 수
 * 있는가(`listMyTeamspaces` 가 만들기 명령과 같은 판정으로 물었다 · 7c-12) — 아니면 `+` · `▦` 를 세우지 않는다(멤버 기본
 * 권한이 댓글 · 읽기인 멤버).
 */
export type SidebarTeamspace = { id: string; name: string; icon: string | null; canCreatePages: boolean; pages: SidebarNode[] }

const UNTITLED = '제목 없음'

/**
 * 페이지 트리 끌어 놓기(SD-2 · F-02-08) — 포인터 추적 · 놓을 자리 판정 · 서버 호출은 **지연 로드 모듈**(`sidebar-tree-drag.ts`)이다.
 * 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어 번들 예산이 빠듯하다 — 여기에는 줄에 붙일 핸들러 · 표시 상태만 둔다.
 */
const loadTreeDrag = () => import('./sidebar-tree-drag')
const TREE_IDLE: TreeDragState = { dragging: null, drop: null }
type TreeDragHandlers = {
  warm: () => void
  pointerDown: (event: ReactPointerEvent<HTMLElement>, id: string) => void
  keyDown: (event: ReactKeyboardEvent<HTMLElement>, id: string) => void
  click: (event: { preventDefault: () => void }) => void
}
/** null 이면 끌 수 없는 줄("공유됨") — 핸들러 · 표시가 없다. */
const TreeDragContext = createContext<{ state: TreeDragState; handlers: TreeDragHandlers } | null>(null)

/**
 * 항목 메뉴(SM-1 · F-02-03 · F-07-16) — 줄의 `···` · 오른쪽 클릭 · Shift+F10 / 메뉴 키가 사이드바에 **하나뿐인** 메뉴를 연다. 메뉴의 몸(이름 상자 ·
 * 옮기기 고르개 포함)은 지연 로드 모듈(`sidebar-item-menu.tsx`)이다 — 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있다. 여기에는 줄에 붙일
 * 핸들러 · 표시 상태만 둔다(줄마다 상태 · 듣는 이를 달지 않는다).
 */
const SidebarItemMenu = dynamic(() => import('./sidebar-item-menu').then((m) => m.SidebarItemMenu))
const warmItemMenu = (): void => {
  void import('./sidebar-item-menu').catch(() => undefined)
}
type ItemMenuItem = { id: string; kind: 'page' | 'database'; title: string; icon: PageIcon | null }
type ItemMenuApi = {
  /** 지금 메뉴가 열린 줄 — `···` 를 켜 둔다. */
  openId: string | null
  warm: () => void
  /** 단추 · 키보드는 `toggle`(같은 줄이면 닫는다) · 오른쪽 클릭은 그 자리에 다시 연다. */
  open: (item: ItemMenuItem, from: Element, at: MenuBox | null, toggle: boolean) => void
  contextMenu: (event: ReactMouseEvent<HTMLElement>, item: ItemMenuItem) => void
  /** 메뉴 키 · Shift+F10 이면 열고 참(부르는 쪽이 다른 키 처리를 건너뛴다). */
  keyDown: (event: ReactKeyboardEvent<HTMLElement>, item: ItemMenuItem) => boolean
}
const ItemMenuContext = createContext<ItemMenuApi | null>(null)

/** 줄 끝의 `···` — 마우스를 올리거나 줄에 초점이 들면 선다(터치는 늘). */
function ItemMenuTrigger({ item }: { item: ItemMenuItem }) {
  const menu = useContext(ItemMenuContext)
  if (menu === null) return null
  return (
    <button
      type="button"
      data-item-menu-trigger=""
      data-testid="sidebar-item-menu-open"
      aria-haspopup="menu"
      aria-expanded={menu.openId === item.id}
      aria-label={`${item.title || UNTITLED} 메뉴 열기`}
      title="메뉴 (오른쪽 클릭)"
      onPointerEnter={menu.warm}
      onFocus={menu.warm}
      onClick={(event) => {
        const b = event.currentTarget.getBoundingClientRect()
        menu.open(item, event.currentTarget, { x: b.left, y: b.top, width: b.width, height: b.height }, true)
      }}
      className="flex-none rounded px-1 text-sm leading-none text-neutral-400 opacity-0 hover:bg-[rgba(33,27,23,0.08)] group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100 touch:opacity-100 dark:hover:bg-white/10"
    >
      ···
    </button>
  )
}

/** 트리에서 대상까지의 조상 id 들. 현재 페이지가 보이도록 자동으로 펼친다. */
function ancestorsOf(nodes: readonly SidebarNode[], targetId: string): string[] {
  const walk = (list: readonly SidebarNode[], path: string[]): string[] | null => {
    for (const node of list) {
      if (node.id === targetId) return path
      const found = walk(node.children, [...path, node.id])
      if (found) return found
    }
    return null
  }
  return walk(nodes, []) ?? []
}

export type NavRow = { id: string; title: string; icon: PageIcon | null }

export function Sidebar({
  workspaceId,
  workspaceName = '',
  email = '',
  accountName = '',
  accountAvatarUrl = null,
  userId = null,
  collabUrl = null,
  workspaces = [],
  otherAccounts = [],
  renderedAt = 0,
  tree: treeProp,
  privatePages: privateProp = [],
  shared: sharedProp = [],
  canCreatePrivatePage = false,
  teamspaces: teamspacesProp,
  canBrowseTeamspaces = false,
  canCreateTeamspace,
  privateTeamspaceAllowed = false,
  trashCount: trashCountProp,
  recent: recentProp,
  favorites: favoritesProp,
  inboxUnread,
  aiBuild = false,
  lazy = false,
  sectionsCookie = '',
}: {
  /** 구역의 접힘 · 숨김 · 차례 쿠키의 값(SS-1) — 레이아웃이 읽어 처음부터 그대로 그린다. */
  sectionsCookie?: string
  /** 서버가 트리의 뿌리만 실었다(SL-3 — 서는 노드가 1,000개를 넘는 워크스페이스). */
  lazy?: boolean
  /** 서버 렌더가 이 값들을 읽기 전의 서버 시각(ms · ST-4) — 실시간으로 받은 데이터가 이보다 새로울 때만 그것을 그린다. */
  renderedAt?: number
  /** AI 로 데이터베이스 만들기를 보일까(BA-2 — `aiEntry.state === 'ready'` · 표시 전용 · 서버가 다시 묻는다). */
  aiBuild?: boolean
  workspaceId: string
  /** 머리에 서는 워크스페이스 이름(설정에서 바꾼다 · 8g-1). 비면 "워크스페이스". */
  workspaceName?: string
  /** 스위처(8j-1)의 머리 — 이 계정의 이메일. */
  email?: string
  /** 스위처 머리의 아바타(AC-5) — 이 계정의 이름 · 프로필 사진. */
  accountName?: string
  accountAvatarUrl?: string | null
  /** 스위처의 로그아웃(OF-3) — 이 계정의 내려받은 사본 · 남은 편집을 지운다(남은 편집은 먼저 보내 본다 — 협업 서버 주소). */
  userId?: string | null
  collabUrl?: string | null
  /** 스위처(8j-1)의 목록 — 이 계정의 워크스페이스(만든 순서). 서버가 준다 · 권한의 근거가 아니다. */
  workspaces?: readonly SwitcherWorkspace[]
  /** 스위처(8j-3)의 다른 계정들 — 이 브라우저에 함께 로그인한 계정과 그 워크스페이스. 토큰은 없다. */
  otherAccounts?: readonly SwitcherOtherAccount[]
  /** 워크스페이스 페이지 — 주인 없는 진짜 최상위(판결문 C-9 · 7c-7). */
  tree: SidebarNode[]
  /** 개인 페이지 — 내 개인 최상위(나만 본다). 빈 배열이어도 섹션은 선다 — `+` 가 첫 페이지를 만든다. */
  privatePages?: SidebarNode[]
  /** 공유됨 — 남의 개인 페이지 · 멤버가 아닌 teamspace 의 페이지 · 따로 공유받은 하위 페이지. 비면 그리지 않는다. */
  shared?: SidebarNode[]
  /** 개인 페이지를 만들 수 있는가 — 게스트만 아니다(표시 전용 · 서버가 다시 묻는다 · 7c-7). 섹션 자체가 이것으로 선다. */
  canCreatePrivatePage?: boolean
  /** 내가 멤버인 teamspace 와 그 트리(7c-2). 서버가 갈라 준다. */
  teamspaces: SidebarTeamspace[]
  /** 멤버가 아닌 teamspace 를 둘러볼 수 있는 역할인가 — 표시 전용(7c-5). 주지 않으면 둘러보기 버튼이 없다. */
  canBrowseTeamspaces?: boolean
  /** teamspace 를 만들 수 있는 역할인가 — 표시 전용(서버가 다시 묻는다). */
  canCreateTeamspace: boolean
  /** 요금제가 private teamspace 를 허락하는가(8k-3 · `teamspace.private` · 표시 전용 — 서버가 다시 묻는다). */
  privateTeamspaceAllowed?: boolean
  /** 휴지통의 줄 수(TF-1) — 목록은 창을 열 때 받는다. */
  trashCount: number
  /** 안 읽은 알림 수(F-11-07). 서버가 권한으로 걸러서 센다 — 볼 수 없게 된 페이지의 알림은 빠진다(§3.3-131). */
  inboxUnread: number
  /** 최근 방문(F-07-04). 서버가 권한으로 걸러서 준다. */
  recent: NavRow[]
  /** 즐겨찾기(F-07-16). 같은 규칙. */
  favorites: NavRow[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  // 트리 실시간(ST-4) — 연결 모듈이 `nc:sidebar-live` 로 새 데이터를 주면 그것을 그린다. 서버 렌더(props)가 더 새로우면 props 가 이긴다
  const [live, setLive] = useState<SidebarLive | null>(null)
  useEffect(() => {
    const on = (event: Event) => setLive((event as CustomEvent<SidebarLive>).detail)
    window.addEventListener(SIDEBAR_LIVE_EVENT, on)
    return () => window.removeEventListener(SIDEBAR_LIVE_EVENT, on)
  }, [])
  // 가지를 접붙인 값(SL-3)은 새 props 가 와도 계속 그린다 — props 는 뿌리뿐이라 한 번 그리면 깊은 줄이 다시 만들어져 포커스를 잃는다.
  // `TreeBranches` 가 그리기 전에 새 뿌리에 접붙여 다시 알린다
  const fresh = lazy && live?.grafted ? live : newerSidebar(live, renderedAt)
  const tree = fresh?.tree ?? treeProp
  const privatePages = fresh?.privatePages ?? privateProp
  const shared = fresh?.shared ?? sharedProp
  const teamspaces = fresh?.teamspaces ?? teamspacesProp
  // 배포 중 옛 서버의 답에는 수가 없다 — 서버 렌더의 값을 둔다
  const trashCount = fresh?.trashCount ?? trashCountProp
  const recent = fresh?.recent ?? recentProp
  const favorites = fresh?.favorites ?? favoritesProp
  /** 즐겨찾기 순서 바꾸기(10n-57 · F-07-16) — 이 즐겨찾기를 `before` 앞에(null 이면 맨 뒤). 서버가 거절하면 false(화면은 원래 차례로). */
  const moveFavoriteTo = async (id: string, before: string | null): Promise<boolean> => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${id}/favorite`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ before }),
      })
      if (!res.ok) return false
      router.refresh()
      return true
    } catch {
      return false
    }
  }
  /**
   * 좁은 화면의 서랍(10j-1 · F-12-12) — **연 주소**를 기억한다. 화면을 옮기면 주소가 달라져 저절로 닫힌다(효과 안의 setState 가 없다).
   * 넓은 화면에서는 쓰지 않는다(단추가 `md` 이상에서 숨는다).
   */
  const [drawerOpenAt, setDrawerOpenAt] = useState<string | null>(null)
  const drawerOpen = drawerOpenAt === pathname

  /**
   * `/w/{ws}/{pageId}` · `/w/{ws}/db/{databaseId}` 에서 현재 노드를 읽는다. 레이아웃은
   * 자식 params 를 모른다. `db/` 를 건너뛰지 않으면 데이터베이스 화면에서 현재 노드가
   * 문자열 `'db'` 가 되어 아무 줄도 강조되지 않는다.
   */
  const currentPageId = useMemo(() => {
    const match = pathname.match(/^\/w\/[^/]+\/(?:db\/)?([^/]+)/)
    return match ? match[1] : null
  }, [pathname])

  const onDatabase = /^\/w\/[^/]+\/db\//.test(pathname)

  /** `/w/{ws}/teamspaces/{id}` — 그 teamspace 의 줄을 강조한다. */
  const currentTeamspaceId = useMemo(() => pathname.match(/^\/w\/[^/]+\/teamspaces\/([^/]+)/)?.[1] ?? null, [pathname])

  /** 펼칠 조상을 찾을 트리 — 섹션이 갈라져 있어도 현재 페이지는 어느 섹션에든 있다. */
  const allNodes = useMemo(
    () => [...tree, ...privatePages, ...shared, ...teamspaces.flatMap((t) => t.pages)],
    [tree, privatePages, shared, teamspaces],
  )
  const [creatingTeamspace, setCreatingTeamspace] = useState(false)

  const [busy, setBusy] = useState(false)
  /** 복제가 할 말 한 줄 — 빠진 하위 페이지 · 실패. 트리 아래에 선다. */
  const [note, setNote] = useState<{ readonly text: string; readonly tone: 'status' | 'error' } | null>(null)

  // 트리 끌어 놓기(SD-2) — 표시 상태 · 지금 값을 돌려주는 환경(끄는 동안 트리가 새로 와도 낡지 않게 렌더마다 갱신) · 끌기 뒤 클릭 삼키기
  const [treeDrag, setTreeDrag] = useState<TreeDragState>(TREE_IDLE)
  const [treeConfirm, setTreeConfirm] = useState<TreeMoveRequest | null>(null)
  const dragEnv = useRef<TreeDragEnv | null>(null)
  const swallowTreeClick = useRef(false)

  // 펼침·접힘은 React 밖(localStorage)에 산다. useSyncExternalStore 가 서버·
  // 클라이언트 스냅샷을 따로 주므로 하이드레이션 불일치도, effect 안 setState 도 없다.
  const store = useMemo(() => getSidebarStore(workspaceId), [workspaceId])
  const { expanded, collapsed, counts } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  )

  // 최근에 이 탭의 방문을 덧댄다(10n-72 · HANDOFF §3.2-305) — 레이아웃은 앱 안 이동에서 다시 그려지지 않아 서버가 준 최근이 낡는다.
  // 연 페이지를 맨 앞에 세우고, 서버 목록에 없으면 사이드바가 아는 줄(트리 · 즐겨찾기)의 제목 · 아이콘을 빌린다(모르는 페이지는 건너뛴다).
  const history = useMemo(() => getVisitHistory(workspaceId), [workspaceId])
  const visits = useSyncExternalStore(history.subscribe, history.getSnapshot, history.getServerSnapshot)
  useEffect(() => {
    if (currentPageId !== null) history.visit(currentPageId)
  }, [currentPageId, history])
  const knownRows = useMemo(() => {
    const rows = new Map<string, NavRow>()
    const walk = (nodes: readonly SidebarNode[]): void => {
      for (const node of nodes) {
        // 최근은 페이지만 싣는다(`listRecent` — `type = 'page'`) — 풀페이지 데이터베이스는 넣지 않는다
        if (node.kind === 'page') rows.set(node.id, { id: node.id, title: node.title, icon: node.icon })
        walk(node.children)
      }
    }
    walk(allNodes)
    for (const row of favorites) rows.set(row.id, row)
    return rows
  }, [allNodes, favorites])
  const shownRecent = useMemo(
    () => overlayVisits(recent, visits, (id) => knownRows.get(id) ?? null, RECENT_FETCH_LIMIT),
    [recent, visits, knownRows],
  )

  // ── 구역의 접힘 · 숨김 · 차례(SS-1) — 쿠키 하나. 서버가 읽은 값으로 처음부터 그린다 ──
  const sectionRaw = useSyncExternalStore(subscribeSectionPrefs, readSectionCookie, () => sectionsCookie)
  const sectionPrefs = useMemo(() => readSectionPrefs(sectionRaw), [sectionRaw])
  /** 구역이 다시 그려진 뒤 포커스를 줄 곳(CSS 선택자) — 옮기기 · 숨기기 · 되살리기. */
  const focusAfterSections = useRef<string | null>(null)
  useLayoutEffect(() => {
    const selector = focusAfterSections.current
    if (selector === null) return
    focusAfterSections.current = null
    document.querySelector<HTMLElement>(selector)?.focus()
  }, [sectionRaw])
  const [sectionNotice, setSectionNotice] = useState('')
  // 같은 말이 잇달아도 다시 읽히게 끝에 빈칸 하나를 번갈아 붙인다
  const sayNotice = (text: string) => setSectionNotice((before) => (before === text ? `${text}\u00a0` : text))
  const [hiddenListOpen, setHiddenListOpen] = useState(false)
  const expandSection = useCallback((key: SectionKey) => updateSectionPrefs((p) => setSectionFlag(p, 'collapsed', key, false)), [])
  // 숨긴 즐겨찾기에 새 즐겨찾기가 더해지면 다시 보인다 — 처음 받은 목록은 세지 않는다
  const seenFavorites = useRef<{ workspaceId: string; ids: ReadonlySet<string> } | null>(null)
  useEffect(() => {
    const before = seenFavorites.current
    seenFavorites.current = { workspaceId, ids: new Set(favorites.map((row) => row.id)) }
    if (before?.workspaceId === workspaceId && favorites.some((row) => !before.ids.has(row.id))) {
      updateSectionPrefs((p) => setSectionFlag(p, 'hidden', 'favorites', false))
    }
  }, [favorites, workspaceId])

  // 현재 페이지가 접힌 가지 안에 있으면 보이지 않는다. 조상을 펼친다.
  // 스토어를 건드리는 것이라 effect 안의 setState 가 아니고, expandAll 은
  // 바뀐 게 없으면 알림을 보내지 않아 연쇄 렌더가 없다.
  // 가지를 늦게 받는 화면(SL-3)에서는 트리 값이 펼칠 때마다 바뀐다 — 같은 경로를 거듭 펼치면 사용자가 접은 조상이 다시 열린다
  const isLazy = fresh === null ? lazy : fresh.lazy === true
  const expandedPath = useRef('')
  useEffect(() => {
    if (currentPageId === null) return
    const path = ancestorsOf(allNodes, currentPageId)
    if (isLazy) {
      const key = [currentPageId, ...path].join()
      if (expandedPath.current === key) return
      expandedPath.current = key
    }
    if (path.length > 0) store.expandAll(path)
  }, [currentPageId, allNodes, store, isLazy])

  const toggle = useCallback((id: string) => store.toggleExpanded(id), [store])
  const toggleSidebar = useCallback(() => store.toggleCollapsed(), [store])

  useEffect(() => {
    dragEnv.current = {
      workspaceId,
      parts: () => ({ tree, privatePages, teamspaces }),
      busy: () => busy,
      isExpanded: (id) => store.getSnapshot().expanded.has(id),
      onState: setTreeDrag,
      onError: (text) => setNote(text === null ? null : { text, tone: 'error' }),
      onExpand: (id) => store.expandAll([id]),
      onSection: (key, collapsed) => updateSectionPrefs((p) => setSectionFlag(p, 'collapsed', key, collapsed)),
      onConfirm: setTreeConfirm,
      onMoved: () => router.refresh(),
      swallowClick: swallowTreeClick,
    }
  }, [workspaceId, tree, privatePages, teamspaces, busy, store, router])
  const treeHandlers = useMemo<TreeDragHandlers>(
    () => ({
      warm: () => {
        void loadTreeDrag()
      },
      // 마우스 · 펜만 — 터치는 스크롤과 싸운다(터치 손은 페이지의 옮기기 고르개를 쓴다)
      pointerDown: (event, id) => {
        const env = dragEnv.current
        if (env === null || event.button !== 0 || event.pointerType === 'touch') return
        const start = { x: event.clientX, y: event.clientY }
        void loadTreeDrag().then((m) => m.startTreeDrag(env, start, id))
      },
      keyDown: (event, id) => {
        const env = dragEnv.current
        if (env === null || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const row = event.currentTarget.closest<HTMLElement>('[data-tree-id]')
        if (row === null) return
        const direction = event.key === 'ArrowUp' ? -1 : 1
        void loadTreeDrag().then((m) => m.moveByKey(env, id, row, direction))
      },
      click: (event) => {
        if (!swallowTreeClick.current) return
        swallowTreeClick.current = false
        event.preventDefault()
      },
    }),
    [],
  )
  const treeDragValue = useMemo(() => ({ state: treeDrag, handlers: treeHandlers }), [treeDrag, treeHandlers])

  // 항목 메뉴(SM-1) — 열린 줄의 요청 하나 · 연 주소(화면을 옮기면 저절로 닫힌다 · 서랍과 같다) · 연 차례(다른 줄로 옮겨 가면 새로 묻는다).
  // 줄을 끄는 동안(SD-2)에는 서지 않는다 — 끌기가 시작되면 메뉴가 닫힌 것과 같다
  const [itemMenu, setItemMenu] = useState<{ request: ItemMenuRequest; pathname: string; key: number } | null>(null)
  const itemMenuSeq = useRef(0)
  /** 지금 열린 메뉴 — 늦게 끝난 앞 메뉴(이름 저장 등)가 새로 연 메뉴를 닫지 못하게 `key` 로 가린다. */
  const itemMenuLive = useRef<{ id: string; key: number; pathname: string; returnFocus: HTMLElement | null } | null>(null)
  const shownItemMenu = treeDrag.dragging === null && itemMenu?.pathname === pathname ? itemMenu : null
  const closeItemMenu = useCallback((refocus: boolean, key: number) => {
    const live = itemMenuLive.current
    if (live === null || live.key !== key) return
    itemMenuLive.current = null
    const back = refocus ? live.returnFocus : null
    if (back) requestAnimationFrame(() => back.focus())
    setItemMenu(null)
  }, [])
  const openItemMenu = useCallback(
    (item: ItemMenuItem, from: Element, at: MenuBox | null, toggle: boolean) => {
      const row = from.closest<HTMLElement>('[data-menu-row]')
      if (row === null) return
      const live = itemMenuLive.current
      if (toggle && live !== null && live.id === item.id && live.pathname === pathname) {
        itemMenuLive.current = null
        setItemMenu(null)
        return
      }
      const r = row.getBoundingClientRect()
      const box: MenuBox = { x: r.left, y: r.top, width: r.width, height: r.height }
      const returnFocus = row.querySelector<HTMLElement>('a[href]')
      const key = ++itemMenuSeq.current
      itemMenuLive.current = { id: item.id, key, pathname, returnFocus }
      setItemMenu({ request: { ...item, at: at ?? box, row: box, returnFocus }, pathname, key })
    },
    [pathname],
  )
  const openMenuId = shownItemMenu?.request.id ?? null
  const itemMenuApi = useMemo<ItemMenuApi>(
    () => ({
      openId: openMenuId,
      warm: warmItemMenu,
      open: openItemMenu,
      contextMenu: (event, item) => {
        // Shift+오른쪽 클릭은 브라우저 메뉴 그대로 둔다(링크 주소 복사 등)
        if (event.shiftKey) return
        event.preventDefault()
        openItemMenu(item, event.currentTarget, { x: event.clientX, y: event.clientY, width: 0, height: 0 }, false)
      },
      keyDown: (event, item) => {
        // 수식키가 하나라도 끼면 이 메뉴 키가 아니다(Mod 조합의 판정은 레지스트리의 일 — 여기서는 Mod 를 짝지어 비교하지 않는다)
        if (event.ctrlKey || event.altKey || event.metaKey) return false
        if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return false
        event.preventDefault()
        openItemMenu(item, event.currentTarget, null, true)
        return true
      },
    }),
    [openMenuId, openItemMenu],
  )
  /** 지금 열려 있는 화면이 이 항목이거나 그 밑인가 — 휴지통으로 보낸 뒤 화면이 부모로 가야 하는가. */
  const isCurrentOrAncestor = useCallback(
    async (id: string): Promise<boolean> => {
      if (currentPageId === null) return false
      if (currentPageId === id || ancestorsOf(allNodes, currentPageId).includes(id)) return true
      // 사이드바의 트리에 아직 안 실린 자손일 수 있다(접힌 줄의 하위는 늦게 온다) — 서버의 머리 경로로 한 번 더 묻는다
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/${onDatabase ? 'databases' : 'pages'}/${currentPageId}/trail`, { cache: 'no-store' })
        if (!res.ok) return false
        const data = (await res.json()) as { trail: BreadcrumbTrail }
        return data.trail.some((item) => item.id === id)
      } catch {
        return false
      }
    },
    [currentPageId, onDatabase, allNodes, workspaceId],
  )

  // F-02-03 / F-07-16: `cmd/ctrl + \` 로 사이드바 토글(판정은 레지스트리의 전역 키 · KS-3)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesShortcut(event, 'toggle-sidebar')) {
        event.preventDefault()
        toggleSidebar()
      }
      // 좁은 화면의 서랍 — Esc 로 닫는다(10j-1)
      if (event.key === 'Escape') setDrawerOpenAt(null)
    }
    window.addEventListener('keydown', onKeyDown)
    // 커맨드 팔레트의 "사이드바 접기 · 펴기"(CP-1) — 같은 일을 DOM 이벤트로 받는다(`requestSidebarToggle`)
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, toggleSidebar)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(SIDEBAR_TOGGLE_EVENT, toggleSidebar)
    }
  }, [toggleSidebar])

  /** 새 페이지를 만들고 연다 — 자리는 부모 페이지 · 워크스페이스 직속(`parentPageId: null`) · teamspace 의 최상위 · 내 개인 최상위다. */
  const openNewPage = useCallback(
    async (at: { parentPageId: string | null } | { teamspaceId: string } | { privateTop: true }) => {
      setBusy(true)
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(at),
        })
        const data = await res.json()
        if (!res.ok) return
        if ('parentPageId' in at && at.parentPageId !== null) store.expandAll([at.parentPageId])
        // 접힌 구역에 만들었으면 편다(SS-1)
        else expandSection('privateTop' in at ? 'private' : 'teamspaceId' in at ? 'teamspaces' : 'workspace')
        router.push(`/w/${workspaceId}/${data.page.id}`)
        router.refresh()
      } finally {
        setBusy(false)
      }
    },
    [workspaceId, router, store, expandSection],
  )
  const addChild = useCallback((parentPageId: string | null) => openNewPage({ parentPageId }), [openNewPage])
  const addTeamspacePage = useCallback((teamspaceId: string) => openNewPage({ teamspaceId }), [openNewPage])
  const addPrivatePage = useCallback(() => openNewPage({ privateTop: true }), [openNewPage])

  /**
   * 페이지를 복제한다 — 6b. 빠진 것이 없으면 사본으로 옮겨 가고, 있으면 **멈춰서 말한다**(`duplicate-page.ts`).
   *
   * 트리는 어느 쪽이든 새로 받는다 — 사본이 원본 바로 뒤에 서야 한다.
   */
  const duplicate = useCallback(
    async (pageId: string, kind: 'page' | 'database' = 'page') => {
      setBusy(true)
      setNote(null)
      try {
        // 데이터베이스(29번 트랙 D-4)는 내용과 함께 복제한다 — 노션의 "복제" 와 같다(내용 없이는 데이터베이스 화면의 목록에서)
        const result = kind === 'database' ? await requestDatabaseDuplicate(workspaceId, pageId, true) : await requestDuplicate(workspaceId, pageId)
        if (!result.ok) {
          router.refresh()
          setNote({ text: result.message, tone: 'error' })
          return
        }
        // 옮겨 가면 **옮긴 뒤에** 새로 읽는다 — 먼저 새로 읽으면 옮겨 간 화면이 사본이 없는 트리를 그대로 쓴다(복제 단추와 같다)
        if (result.note.navigate) {
          startTransition(() => {
            router.push(kind === 'database' ? `/w/${workspaceId}/db/${result.pageId}` : `/w/${workspaceId}/${result.pageId}`)
            router.refresh()
          })
          return
        }
        router.refresh()
        if (result.note.text !== null) setNote({ text: result.note.text, tone: 'status' })
      } finally {
        setBusy(false)
      }
    },
    [workspaceId, router],
  )

  // 풀페이지 데이터베이스를 만들고 연다(F-04-14). "새 페이지"와 같은 규칙 — 이름을
  // 먼저 묻지 않고 빈 표를 연다. 표·제목 컬럼·기본 뷰는 서버가 한 트랜잭션에서 만든다.
  // 자리를 주면 그 최상위에 만든다(7c-4 · 7c-8) — 워크스페이스 최상위 "+ 새 데이터베이스"는 자리 없이 부른다.
  const addDatabase = useCallback(async (at: { teamspaceId: string } | { privateTop: true } | null = null) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/databases`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(at ?? {}),
      })
      const data = await res.json()
      if (!res.ok) return
      expandSection(at === null ? 'workspace' : 'privateTop' in at ? 'private' : 'teamspaces')
      router.push(`/w/${workspaceId}/db/${data.database.id}`)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }, [workspaceId, router, expandSection])

  // teamspace 를 가졌거나 만들 수 있으면 섹션을 세운다. 둘 다 아니면(게스트) 사이드바는 전과 같다.
  const showTeamspaces = teamspaces.length > 0 || canCreateTeamspace || canBrowseTeamspaces
  // 워크스페이스 페이지의 머리는 다른 구역이 있을 때만 선다(게스트) — 머리가 없으면 접힌 값이 있어도 펴서 그린다
  const workspaceHeaded = showTeamspaces || shared.length > 0 || canCreatePrivatePage
  /** 이 사람에게 설 것이 있는 구역 — 옮기기의 이웃 · "숨긴 구역" 의 목록이 이것만 본다(빈 즐겨찾기 · 게스트의 개인 페이지는 뺀다). */
  const drawnSections = new Set<SectionKey>(['workspace'])
  if (favorites.length > 0) drawnSections.add('favorites')
  if (showTeamspaces) drawnSections.add('teamspaces')
  if (shared.length > 0) drawnSections.add('shared')
  if (canCreatePrivatePage) drawnSections.add('private')
  if (shownRecent.length > 0) drawnSections.add('recent')
  const hiddenSections = sectionPrefs.order.filter((key) => sectionPrefs.hidden.includes(key) && drawnSections.has(key))
  const holdsCurrent = (nodes: readonly SidebarNode[]): boolean => currentPageId !== null && holdsNode(nodes, currentPageId)

  const sectionHead = (key: SectionKey, currentInside: boolean): SectionHeadState => ({
    section: key,
    collapsed: sectionPrefs.collapsed.includes(key),
    currentInside,
    // 끌어 놓을 수 있는 구역만 — 접힌 머리에 머무르면 편다(`sidebar-tree-drag.ts`)
    springs: key === 'teamspaces' || key === 'private' || key === 'workspace',
    canUp: sectionNeighbor(sectionPrefs, key, -1, drawnSections) !== null,
    canDown: sectionNeighbor(sectionPrefs, key, 1, drawnSections) !== null,
    onToggle: () => updateSectionPrefs((p) => setSectionFlag(p, 'collapsed', key, !p.collapsed.includes(key))),
    onMove: (direction) => {
      focusAfterSections.current = `[data-section-menu="${key}"]`
      updateSectionPrefs((p) => moveSection(p, key, direction, drawnSections))
      sayNotice(`${SECTION_LABELS[key].name}${SECTION_LABELS[key].object} ${direction < 0 ? '위' : '아래'}로 옮겼습니다`)
    },
    onHide: () => {
      focusAfterSections.current = '[data-testid="sidebar-hidden-toggle"]'
      updateSectionPrefs((p) => setSectionFlag(p, 'hidden', key, true))
      sayNotice(`${SECTION_LABELS[key].name}${SECTION_LABELS[key].object} 숨겼습니다`)
    },
  })
  const showSection = (key: SectionKey): void => {
    focusAfterSections.current = `[data-section-toggle="${key}"]`
    updateSectionPrefs((p) => setSectionFlag(p, 'hidden', key, false))
    sayNotice(`${SECTION_LABELS[key].name}${SECTION_LABELS[key].object} 다시 보입니다`)
  }

  const renderSection = (key: SectionKey): ReactNode => {
    const collapsed = sectionPrefs.collapsed.includes(key)
    switch (key) {
      case 'favorites':
        return (
          <NavSection
            head={sectionHead(key, favorites.some((row) => row.id === currentPageId))}
            label="즐겨찾기"
            rows={favorites}
            workspaceId={workspaceId}
            currentPageId={currentPageId}
            onMove={moveFavoriteTo}
            countKey="favorites"
            counts={counts}
            onCount={store.setCount}
          />
        )
      case 'recent':
        return (
          <NavSection
            head={sectionHead(key, shownRecent.some((row) => row.id === currentPageId))}
            label="최근"
            rows={shownRecent}
            workspaceId={workspaceId}
            currentPageId={currentPageId}
            countKey="recent"
            counts={counts}
            onCount={store.setCount}
          />
        )
      case 'teamspaces':
        return (
          <section aria-label="Teamspaces" data-testid="sidebar-teamspaces" data-section-key={key} className="flex flex-col gap-0.5">
            <SectionHead {...sectionHead(key, teamspaces.some((t) => t.id === currentTeamspaceId || holdsCurrent(t.pages)))}>
              {canBrowseTeamspaces && (
                <Link
                  href={`/w/${workspaceId}/teamspaces`}
                  data-testid="teamspace-browse-open"
                  aria-label="teamspace 둘러보기"
                  title="teamspace 둘러보기 — 참여할 수 있는 공간"
                  className="rounded px-1 text-sm text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  ⌕
                </Link>
              )}
              {canCreateTeamspace && (
                <button
                  type="button"
                  data-testid="teamspace-create-open"
                  aria-label="teamspace 만들기"
                  aria-expanded={creatingTeamspace && !collapsed}
                  title="teamspace 만들기"
                  onClick={() => {
                    // 접혀 있으면 펴고 연다(SS-1)
                    setCreatingTeamspace((open) => collapsed || !open)
                    expandSection(key)
                  }}
                  onPointerEnter={prefetchTeamspaceCreate}
                  onFocus={prefetchTeamspaceCreate}
                  className="rounded px-1 text-sm text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  +
                </button>
              )}
            </SectionHead>
            <SectionBody section={key} collapsed={collapsed}>
              {creatingTeamspace && (
                <TeamspaceCreateForm
                  workspaceId={workspaceId}
                  onClose={() => setCreatingTeamspace(false)}
                  privateAllowed={privateTeamspaceAllowed}
                />
              )}
              <ul>
                {teamspaces.map((teamspace) => (
                  <li key={teamspace.id} data-testid="sidebar-teamspace" data-teamspace-id={teamspace.id}>
                    <div
                      className={`group flex items-center gap-0.5 rounded px-1 ${
                        teamspace.id === currentTeamspaceId
                          ? 'bg-neutral-100 dark:bg-neutral-800'
                          : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <span aria-hidden data-testid="sidebar-teamspace-icon" className="w-4 flex-none text-center text-xs text-neutral-400">
                        {teamspaceIcon(teamspace.icon)}
                      </span>
                      <Link
                        href={`/w/${workspaceId}/teamspaces/${teamspace.id}`}
                        data-testid="sidebar-teamspace-link"
                        aria-current={teamspace.id === currentTeamspaceId ? 'page' : undefined}
                        className="min-w-0 flex-1 truncate py-1 text-sm font-medium"
                      >
                        {teamspace.name}
                      </Link>
                      {teamspace.canCreatePages && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            data-testid="sidebar-teamspace-add"
                            onClick={() => void addTeamspacePage(teamspace.id)}
                            aria-label={`${teamspace.name}에 페이지 추가`}
                            title="이 teamspace 에 페이지 추가"
                            className="flex-none px-1 text-sm text-neutral-400 opacity-0 group-hover:opacity-100 touch:not-disabled:opacity-100 focus:opacity-100 disabled:opacity-30"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            data-testid="sidebar-teamspace-add-database"
                            onClick={() => void addDatabase({ teamspaceId: teamspace.id })}
                            aria-label={`${teamspace.name}에 데이터베이스 추가`}
                            title="이 teamspace 에 데이터베이스 추가"
                            className="flex-none px-1 text-xs text-neutral-400 opacity-0 group-hover:opacity-100 touch:not-disabled:opacity-100 focus:opacity-100 disabled:opacity-30"
                          >
                            ▦
                          </button>
                        </>
                      )}
                    </div>
                    {teamspace.pages.length > 0 ? (
                      <ul>
                        {teamspace.pages.map((node) => (
                          <TreeItem
                            key={node.id}
                            node={node}
                            depth={1}
                            workspaceId={workspaceId}
                            currentPageId={currentPageId}
                            expanded={expanded}
                            busy={busy}
                            onToggle={toggle}
                            onAddChild={addChild}
                          />
                        ))}
                      </ul>
                    ) : (
                      <p className="py-0.5 pl-9 text-xs text-neutral-400">페이지 없음</p>
                    )}
                  </li>
                ))}
              </ul>
              {teamspaces.length === 0 && !creatingTeamspace && (
                <p className="px-2 text-xs text-neutral-400">아직 teamspace 가 없습니다</p>
              )}
            </SectionBody>
          </section>
        )
      case 'shared':
        return (
          <section aria-label="공유됨" data-testid="sidebar-shared" data-section-key={key} className="flex flex-col gap-0.5">
            <SectionHead {...sectionHead(key, holdsCurrent(shared))} />
            <SectionBody section={key} collapsed={collapsed}>
              {/* 공유됨은 끌 수도 놓을 수도 없다(SD-2) — 끌기 맥락을 끊는다 */}
              <TreeDragContext.Provider value={null}>
                <ul>
                  {shared.map((node) => (
                    <TreeItem
                      key={node.id}
                      node={node}
                      depth={0}
                      workspaceId={workspaceId}
                      currentPageId={currentPageId}
                      expanded={expanded}
                      busy={busy}
                      onToggle={toggle}
                      onAddChild={addChild}
                    />
                  ))}
                </ul>
              </TreeDragContext.Provider>
            </SectionBody>
          </section>
        )
      case 'private':
        return (
          <section aria-label="개인 페이지" data-testid="sidebar-private" data-section-key={key} className="flex flex-col gap-0.5">
            <SectionHead {...sectionHead(key, holdsCurrent(privatePages))}>
              <button
                type="button"
                disabled={busy}
                data-testid="sidebar-private-add"
                onClick={() => void addPrivatePage()}
                aria-label="새 개인 페이지"
                title="새 개인 페이지 — 나만 봅니다"
                className="rounded px-1 text-sm text-neutral-400 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
              >
                +
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="sidebar-private-add-database"
                onClick={() => void addDatabase({ privateTop: true })}
                aria-label="새 개인 데이터베이스"
                title="새 개인 데이터베이스 — 나만 봅니다"
                className="rounded px-1 text-xs text-neutral-400 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
              >
                ▦
              </button>
            </SectionHead>
            <SectionBody section={key} collapsed={collapsed}>
              <ul>
                {privatePages.map((node) => (
                  <TreeItem
                    key={node.id}
                    node={node}
                    depth={0}
                    workspaceId={workspaceId}
                    currentPageId={currentPageId}
                    expanded={expanded}
                    busy={busy}
                    onToggle={toggle}
                    onAddChild={addChild}
                  />
                ))}
                {privatePages.length === 0 && <li className="px-2 text-xs text-neutral-400">나만 보는 페이지가 없습니다</li>}
              </ul>
            </SectionBody>
          </section>
        )
      case 'workspace':
        return (
          <section aria-label="워크스페이스 페이지" data-section-key={key} className="flex flex-col gap-0.5">
            {workspaceHeaded && <SectionHead {...sectionHead(key, holdsCurrent(tree))} />}
            <SectionBody section={key} collapsed={workspaceHeaded && collapsed}>
              <ul>
                {tree.map((node) => (
                  <TreeItem
                    key={node.id}
                    node={node}
                    depth={0}
                    workspaceId={workspaceId}
                    currentPageId={currentPageId}
                    expanded={expanded}
                    busy={busy}
                    onToggle={toggle}
                    onAddChild={addChild}
                  />
                ))}
                {tree.length === 0 && (
                  <li className="px-2 py-3 text-sm text-neutral-400">페이지가 없습니다</li>
                )}
              </ul>
            </SectionBody>
          </section>
        )
    }
  }

  // 좁은 화면(md 미만)의 서랍 단추 · 덮인 곳(10j-1 · F-12-12) — 넓은 화면에서는 숨는다
  const drawerControls = (
    <>
      {/* 접힌 사이드바에서도 서 있게 여기에 둔다(두 갈래의 return 이 함께 그린다) */}
      {isLazy && (
        <TreeBranches
          workspaceId={workspaceId}
          rendered={{ at: renderedAt, tree: treeProp, privatePages: privateProp, shared: sharedProp, teamspaces: teamspacesProp, trashCount: trashCountProp, recent: recentProp, favorites: favoritesProp, lazy: true }}
          live={live}
          currentPageId={currentPageId}
          currentIsDatabase={onDatabase}
        />
      )}
      <button
        type="button"
        onClick={() => setDrawerOpenAt(drawerOpen ? null : pathname)}
        aria-label={drawerOpen ? '사이드바 닫기' : '사이드바 열기'}
        aria-expanded={drawerOpen}
        data-testid="sidebar-drawer-toggle"
        className="fixed left-2 top-2 z-50 rounded border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-600 shadow-sm md:hidden dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
      >
        ☰
      </button>
      {drawerOpen && (
        <div aria-hidden data-testid="sidebar-backdrop" onClick={() => setDrawerOpenAt(null)} className="fixed inset-0 z-30 bg-black/30 md:hidden" />
      )}
    </>
  )
  // 서랍으로 열린 사이드바는 좁은 화면에서 덮개로 선다 · 넓은 화면에서는 늘 그 자리(접혔으면 넓은 화면에서 숨는다 — 레일이 선다)
  const navPlacement = `${drawerOpen ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] overflow-y-auto bg-[rgb(249,248,247)] pt-12 shadow-xl dark:bg-[#202020] ${
    // 데스크톱은 화면에 고정(디자인-3 — 노션: 본문이 스크롤해도 사이드바는 남는다) · 노션 바탕 · 넘치면 안에서 스크롤
    // 폭은 레이아웃 틀의 `--nc-sbw`(SW-1 — 손잡이로 바꾼다 · 없으면 16rem). 본문이 360px 보다 작아지게 되면 사이드바가 줄어든다(저장한 값은 그대로).
    collapsed ? 'md:hidden' : 'md:sticky md:top-0 md:z-auto md:flex md:h-screen md:w-[min(var(--nc-sbw,16rem),calc(100%-360px))] md:max-w-none md:overflow-y-auto md:bg-[rgb(249,248,247)] md:pt-3 md:shadow-none dark:md:bg-[#202020]'
  }`

  if (collapsed && !drawerOpen) {
    return (
      <>
      {drawerControls}
      <div className="hidden flex-none flex-col border-r border-neutral-200 p-2 md:flex dark:border-neutral-800">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="사이드바 열기"
          title="사이드바 열기 (Ctrl/Cmd + \)"
          className="rounded px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          »
        </button>
      </div>
      </>
    )
  }

  return (
    <>
    {drawerControls}
    <TreeDragContext.Provider value={treeDragValue}>
    <ItemMenuContext.Provider value={itemMenuApi}>
    <nav
      aria-label="페이지 트리"
      data-testid="sidebar-nav"
      data-rendered-at={renderedAt}
      data-drawer={drawerOpen ? 'open' : undefined}
      className={`${navPlacement} flex-none flex-col gap-0.5 border-r border-[rgb(240,239,237)] px-2 py-3 dark:border-[#2c2c2b]`}
    >
      <div className="flex items-center justify-between">
        {/* 이름을 누르면 스위처가 열린다(8j-1 · F-14-09). 홈은 아래의 "홈"이다. */}
        <WorkspaceSwitcher
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          email={email}
          accountName={accountName}
          accountAvatarUrl={accountAvatarUrl}
          userId={userId}
          collabUrl={collabUrl}
          workspaces={workspaces}
          otherAccounts={otherAccounts}
        />
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="사이드바 접기"
          title="사이드바 접기 (Ctrl/Cmd + \)"
          className="rounded px-1 text-sm text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          «
        </button>
      </div>

      {/*
        검색 진입점 — W7 / F-07-01. 단축키(`cmd/ctrl + K` · `cmd/ctrl + P`)만
        두면 아무도 모르는 기능이 된다. 오버레이 자체는 레이아웃이 그리고
        여기서는 여는 신호만 보낸다 — 사이드바 안에 모달을 두면 `<nav>` 안에
        `role="dialog"` 가 들어가고, 사이드바를 접으면 검색도 같이 사라진다.
      */}
      <button
        type="button"
        onClick={openSearchOverlay}
        // 창의 몸은 늦게 받는다(BD-7) — 올리거나 포커스하면 미리
        onPointerEnter={prefetchSearchBody}
        onFocus={prefetchSearchBody}
        title="검색 (Ctrl/Cmd + K)"
        className={SIDEBAR_ROW}
      >
        <Search aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>검색</span>
      </button>

      {/* 홈 — 이 워크스페이스의 첫 화면(8j-1 전에는 머리의 이름이 이 링크였다 — 이름은 이제 스위처를 연다). */}
      <Link
        href={`/w/${workspaceId}`}
        data-testid="sidebar-home"
        className={SIDEBAR_ROW}
      >
        <Home aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>홈</span>
      </Link>

      {/* AI 채팅(AI-6 · F-10-17) — 노션 사이드바의 "Notion AI". 따로인 화면이다(Ctrl/Cmd + Shift + J 도 여기로 · `ai-shortcut.tsx`). */}
      <Link
        href={`/w/${workspaceId}/ai`}
        data-testid="sidebar-ai"
        title="AI (Ctrl/Cmd + Shift + J)"
        className={SIDEBAR_ROW}
      >
        <Sparkles aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>AI</span>
      </Link>

      {/* 라이브러리 — 성격별 탭 · 이름으로 찾기(10c-2 · F-07-19). 홈이 섹션마다 몇 개를 보이면 여기서 다 본다. */}
      <Link
        href={`/w/${workspaceId}/library`}
        data-testid="sidebar-library"
        className={SIDEBAR_ROW}
      >
        <Library aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>라이브러리</span>
      </Link>

      {/* 인박스 — F-11-07. 배지는 "지금 안 읽은 수"이고 서버가 권한으로 걸러 센다. */}
      <Link
        href={`/w/${workspaceId}/inbox`}
        className={SIDEBAR_ROW}
      >
        <Inbox aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>인박스</span>
        {inboxUnread > 0 && (
          <span
            aria-label={`안 읽은 알림 ${inboxUnread}개`}
            className="ml-auto rounded-full bg-[rgb(235,87,87)] px-1.5 text-xs leading-[18px] text-white"
          >
            {inboxUnread}
          </span>
        )}
      </Link>

      {/* 설정 — F-17-12. 내 계정 · 이 워크스페이스의 설정이 한 화면에 있다(게스트에게는 내 계정만 선다). */}
      <Link
        href={`/w/${workspaceId}/settings`}
        data-testid="sidebar-settings"
        className={SIDEBAR_ROW}
      >
        <Settings aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>설정</span>
      </Link>

      {/* 키보드 단축키 도움말(KS-1 · F-12-01) — 패널은 열 때 받는다. 단축키는 Ctrl/Cmd + Shift + / */}
      <button type="button" onClick={openShortcutsPanel} data-testid="sidebar-shortcuts" title="키보드 단축키 (Ctrl/Cmd + Shift + /)" className={SIDEBAR_ROW}>
        <Keyboard aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>키보드 단축키</span>
      </button>

      {/* 가져오기(8m-1 · F-09-12) — 마크다운 · 텍스트 파일을 내 개인 페이지로. 개인 페이지를 만들 수 있는 사람만(게스트는 아니다). */}
      {canCreatePrivatePage && <ImportButton workspaceId={workspaceId} />}

      {/*
        F-07-16 의 사이드바는 트리 하나가 아니라 **섹션들**이다. 즐겨찾기는 위,
        최근 방문은 아래 — 둘 다 서버가 권한으로 걸러서 준다(`nav/recent.ts`).
        빈 섹션은 그리지 않는다. 아무것도 없는 제목만 남으면 공간만 먹는다.
      */}
      {/*
        스크롤 영역(디자인-3) — 위의 바로가기만 고정하고 즐겨찾기부터 휴지통까지 한 영역에서 스크롤한다(노션과 같다). 사이드바가 화면 높이로
        고정된 뒤로 즐겨찾기 · 최근이 길면 트리만 스크롤하는 영역이 눌려 0 에 가까워졌다(전체 판이 찾았다).
      */}
      <div data-testid="sidebar-scroll" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
      {/* 구역은 고른 차례대로(SS-1) · 숨긴 것은 빼고. "+ 새 페이지" 묶음은 워크스페이스 구역의 자리를 따른다(접거나 숨겨도 남는다) */}
      {sectionPrefs.order.map((key) => (
        <Fragment key={key}>
          {drawnSections.has(key) && !sectionPrefs.hidden.includes(key) ? renderSection(key) : null}
          {key === 'workspace' && (
            <>
              {note && (
                <p
                  role={note.tone === 'error' ? 'alert' : 'status'}
                  data-testid="sidebar-note"
                  className={`px-2 text-xs ${note.tone === 'error' ? 'text-red-600' : 'text-neutral-500'}`}
                >
                  {note.text}
                </p>
              )}

              {treeConfirm !== null && <TreeMoveConfirm request={treeConfirm} onClose={() => setTreeConfirm(null)} />}

              <div className="flex flex-col">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void addChild(null)}
                  className="self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  + 새 페이지
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void addDatabase()}
                  className="self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  + 새 데이터베이스
                </button>
                {aiBuild && <AiBuildButton workspaceId={workspaceId} variant="sidebar" />}
              </div>
            </>
          )}
        </Fragment>
      ))}

      {hiddenSections.length > 0 && (
        <div className="flex flex-col">
          <button
            type="button"
            data-testid="sidebar-hidden-toggle"
            aria-expanded={hiddenListOpen}
            aria-controls={hiddenListOpen ? 'nav-hidden-sections' : undefined}
            onClick={() => setHiddenListOpen((open) => !open)}
            onPointerEnter={warmSectionMenu}
            onFocus={warmSectionMenu}
            className={SIDEBAR_ROW}
          >
            <EyeOff aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
            <span>숨긴 구역 {hiddenSections.length}</span>
          </button>
          {hiddenListOpen && (
            <HiddenSectionList
              id="nav-hidden-sections"
              hidden={hiddenSections}
              onShow={showSection}
              onClose={() => {
                setHiddenListOpen(false)
                document.querySelector<HTMLElement>('[data-testid="sidebar-hidden-toggle"]')?.focus()
              }}
            />
          )}
        </div>
      )}

      <TrashPanel workspaceId={workspaceId} count={trashCount} teamspaces={teamspaces} />
      </div>
      <p role="status" data-testid="sidebar-section-status" className="sr-only">
        {sectionNotice}
      </p>

      {shownItemMenu !== null && (
        <SidebarItemMenu
          key={shownItemMenu.key}
          workspaceId={workspaceId}
          request={shownItemMenu.request}
          onClose={(refocus) => closeItemMenu(refocus, shownItemMenu.key)}
          isCurrentOrAncestor={isCurrentOrAncestor}
          onDuplicate={(id, kind) => void duplicate(id, kind)}
          onNote={(text, tone) => setNote({ text, tone })}
        />
      )}
    </nav>
    {!collapsed && <SidebarResizeHandle />}
    </ItemMenuContext.Provider>
    </TreeDragContext.Provider>
    </>
  )
}

function TreeItem({
  node,
  depth,
  workspaceId,
  currentPageId,
  expanded,
  busy,
  onToggle,
  onAddChild,
}: {
  node: SidebarNode
  depth: number
  workspaceId: string
  currentPageId: string | null
  expanded: ReadonlySet<string>
  busy: boolean
  onToggle: (id: string) => void
  onAddChild: (parentPageId: string) => void
}) {
  const isOpen = expanded.has(node.id)
  const isCurrent = node.id === currentPageId
  // 끌어 놓기(SD-2) — null 이면 끌 수 없는 줄(공유됨)
  const drag = useContext(TreeDragContext)
  const dropZone = drag?.state.drop?.id === node.id ? drag.state.drop.zone : null
  const dragged = drag?.state.dragging === node.id
  // 항목 메뉴(SM-1) — `···` · 오른쪽 클릭 · Shift+F10 / 메뉴 키. 사이드바에 하나뿐인 메뉴를 부른다(줄마다 상태를 달지 않는다)
  const itemMenu = useContext(ItemMenuContext)
  const menuItem: ItemMenuItem = { id: node.id, kind: node.kind, title: node.title, icon: node.icon }

  return (
    <li>
      <div
        data-menu-row={node.id}
        onContextMenu={(event) => itemMenu?.contextMenu(event, menuItem)}
        data-tree-id={drag === null ? undefined : node.id}
        data-tree-kind={drag === null ? undefined : node.kind}
        data-tree-has-children={drag === null ? undefined : node.hasChildren}
        data-tree-drop={dropZone ?? undefined}
        data-dragging={dragged ? 'true' : undefined}
        className={`group relative flex h-[30px] items-center gap-0.5 rounded-md px-1 text-[rgb(95,94,89)] dark:text-[rgb(188,186,182)] ${
          isCurrent ? SIDEBAR_ROW_CURRENT : 'hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5'
        }${dropZone === 'inside' ? ' ring-2 ring-inset ring-blue-500' : ''}${dragged ? ' opacity-50' : ''}`}
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        {(dropZone === 'before' || dropZone === 'after') && (
          <span
            aria-hidden
            data-testid="tree-drop-line"
            data-zone={dropZone}
            style={{ left: `${depth * 12 + 4 + 22}px` }}
            className={`pointer-events-none absolute right-1 z-10 h-0.5 rounded bg-blue-500 ${dropZone === 'before' ? '-top-px' : '-bottom-px'}`}
          />
        )}
        {node.hasChildren ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-label={isOpen ? '접기' : '펼치기'}
            aria-expanded={isOpen}
            className="flex size-5 flex-none items-center justify-center rounded text-[rgb(142,139,134)] hover:bg-[rgba(33,27,23,0.08)] dark:text-neutral-500 dark:hover:bg-white/10"
          >
            <ChevronRight aria-hidden className={`size-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
          </button>
        ) : (
          <span className="w-5 flex-none" aria-hidden />
        )}

        <Link
          href={node.kind === 'database' ? `/w/${workspaceId}/db/${node.id}` : `/w/${workspaceId}/${node.id}`}
          aria-current={isCurrent ? 'page' : undefined}
          aria-keyshortcuts={drag === null ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
          // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 줄 끌기와 겹친다
          draggable={drag === null ? undefined : false}
          onPointerEnter={() => {
            drag?.handlers.warm()
            itemMenu?.warm()
          }}
          onPointerDown={drag === null ? undefined : (event) => drag.handlers.pointerDown(event, node.id)}
          onKeyDown={(event) => {
            if (itemMenu?.keyDown(event, menuItem)) return
            drag?.handlers.keyDown(event, node.id)
          }}
          onClick={drag?.handlers.click}
          className="min-w-0 flex-1 truncate py-1 text-sm"
        >
          <PageIconView
            icon={node.icon}
            fallback
            glyph={node.kind === 'database' ? DATABASE_GLYPH : undefined}
            className="mr-1 align-[-0.125em]"
          />
          {node.title || UNTITLED}
        </Link>

        <ItemMenuTrigger item={menuItem} />

        {/* 데이터베이스 아래에는 하위 페이지를 만들지 않는다 — 그 자리는 표의 행이다. */}
        {node.kind === 'page' && node.canAddChild && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAddChild(node.id)}
            aria-label={`${node.title || UNTITLED} 아래에 페이지 추가`}
            title="하위 페이지 추가"
            className="flex-none px-1 text-sm text-neutral-400 opacity-0 group-hover:opacity-100 touch:not-disabled:opacity-100 focus:opacity-100 disabled:opacity-30"
          >
            +
          </button>
        )}

      </div>

      {isOpen && node.children.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              workspaceId={workspaceId}
              currentPageId={currentPageId}
              expanded={expanded}
              busy={busy}
              onToggle={onToggle}
              onAddChild={onAddChild}
            />
          ))}
        </ul>
      )}
      {/* 펼쳤는데 아직 받지 않은 가지(SL-3) — 자식 줄과 같은 들여쓰기 */}
      {isOpen && node.more && (
        <p role="status" data-testid="tree-branch-state" className="flex min-h-[30px] items-center gap-0.5 px-1 text-xs text-neutral-400" style={{ paddingLeft: `${(depth + 1) * 12 + 4}px` }}>
          <span className="w-5 flex-none" aria-hidden />
          {node.failed ? '불러오지 못했습니다 — 접었다 펴면 다시 시도합니다' : '불러오는 중…'}
        </p>
      )}
    </li>
  )
}

/** 그 노드가 이 트리들 안에 있는가. */
function holdsNode(nodes: readonly SidebarNode[], id: string): boolean {
  return nodes.some((node) => node.id === id || holdsNode(node.children, id))
}

type SectionHeadState = {
  section: SectionKey
  collapsed: boolean
  /** 접힌 구역 안에 지금 연 페이지가 있는가 — 머리를 진하게. */
  currentInside: boolean
  /** 끌어 놓을 수 있는 구역 — 접힌 머리에 `data-section-spring` 을 단다. */
  springs: boolean
  canUp: boolean
  canDown: boolean
  onToggle: () => void
  onMove: (direction: -1 | 1) => void
  onHide: () => void
}

/**
 * 구역의 머리(SS-1) — 글자를 누르면 접고 편다 · `···` 는 (표시 개수) · 위로 · 아래로 · 숨기기. `children` 은 구역의 다른 머리 단추(`⌕` · `+` · `▦`) —
 * 접혀 있어도 그대로 선다. 삼각형은 머리의 왼쪽 여백에 놓아 글자 자리가 밀리지 않는다.
 */
function SectionHead({
  section,
  collapsed,
  currentInside,
  springs,
  canUp,
  canDown,
  onToggle,
  onMove,
  onHide,
  count,
  onCount,
  children,
}: SectionHeadState & { count?: number | null; onCount?: (count: number | null) => void; children?: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const name = SECTION_LABELS[section].name
  const counted = onCount !== undefined
  useEffect(() => {
    if (!menuOpen) return
    // 바깥을 누르면 닫는다 — 메뉴는 몸으로 나간 층이라 층 안의 누르기도 이 자리의 것으로 본다
    const onDown = (event: MouseEvent) => {
      if (menuRef.current !== null && !containsAcrossLayers(menuRef.current, event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])
  const close = (refocus: boolean) => {
    setMenuOpen(false)
    if (refocus) triggerRef.current?.focus()
  }
  return (
    <div className="group/section flex items-center justify-between px-2" data-section-spring={collapsed && springs ? section : undefined}>
      <h2 className={SIDEBAR_SECTION_HEAD}>
        <button
          type="button"
          data-section-toggle={section}
          aria-expanded={!collapsed}
          aria-controls={`nav-section-${section}`}
          data-current-inside={collapsed && currentInside ? '' : undefined}
          onClick={onToggle}
          className={`relative rounded${collapsed && currentInside ? ' font-semibold text-[rgb(44,44,43)] dark:text-[#f0efed]' : ''}`}
        >
          <ChevronRight
            aria-hidden
            data-testid="section-chevron"
            className={`absolute right-full top-1/2 size-2.5 -translate-y-1/2 ${collapsed ? '' : 'rotate-90 opacity-0 group-focus-within/section:opacity-100 group-hover/section:opacity-100'}`}
            strokeWidth={3}
          />
          <span>{name}</span>
        </button>
      </h2>
      <span className="flex items-center">
        {children}
        <span ref={menuRef} className="relative">
          <button
            ref={triggerRef}
            type="button"
            data-section-menu={section}
            data-testid={`${counted ? 'nav-count' : 'section-menu'}-${section}`}
            aria-label={`${name} 구역 메뉴${counted ? ` — 표시 개수 ${sectionCountLabel(count ?? null)}` : ''}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerEnter={warmSectionMenu}
            onFocus={warmSectionMenu}
            onClick={() => setMenuOpen((open) => !open)}
            className={`rounded px-1 text-xs text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 focus:opacity-100 group-hover/section:opacity-100 touch:opacity-100 dark:hover:bg-neutral-800 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
          >
            ···
          </button>
          {menuOpen && (
            <SidebarSectionMenu
              label={name}
              testId={counted ? `nav-count-menu-${section}` : `section-menu-layer-${section}`}
              count={count}
              onCount={onCount}
              canUp={canUp}
              canDown={canDown}
              onMove={(direction) => {
                setMenuOpen(false)
                onMove(direction)
              }}
              onHide={() => {
                setMenuOpen(false)
                onHide()
              }}
              onClose={close}
            />
          )}
        </span>
      </span>
    </div>
  )
}

/** 구역의 몸 — 접혀 있으면 줄을 그리지 않는다(머리의 `aria-controls` 가 가리키는 칸은 남는다). */
function SectionBody({ section, collapsed, children }: { section: SectionKey; collapsed: boolean; children: ReactNode }) {
  return (
    <div id={`nav-section-${section}`} hidden={collapsed} className={collapsed ? undefined : 'flex flex-col gap-0.5'}>
      {collapsed ? null : children}
    </div>
  )
}

/**
 * 사이드바의 한 섹션(즐겨찾기 · 최근).
 *
 * 트리가 아니라 **평평한 목록**이다 — 정본 F-07-16 이 상단 진입점과 트리 섹션을
 * 성격이 다른 두 층으로 나눈 그대로다. 여기에 펼침/접힘을 넣으면 트리와 같은
 * 상태를 두 벌 관리하게 된다.
 *
 * `onMove` 가 있으면(즐겨찾기 · 10n-57) 줄을 끌어 순서를 바꾼다 — 뷰 탭 끌기(10n-19)와 같은 규칙을 세로로(`tabDropBefore` 에 위 · 높이를
 * 넘긴다). 끌 수 없는 손을 위해 Alt+↑ · Alt+↓ 도. 놓으면 서버가 새 목록을 줄 때까지 그 차례로 먼저 그린다.
 */
function NavSection({
  head,
  label,
  rows,
  workspaceId,
  currentPageId,
  onMove,
  countKey,
  counts,
  onCount,
}: {
  head: SectionHeadState
  label: string
  rows: NavRow[]
  workspaceId: string
  currentPageId: string | null
  onMove?: (id: string, before: string | null) => Promise<boolean>
  /** 표시 개수를 고를 수 있는 섹션(10n-68 · HANDOFF §3.2-301) — 머리의 "···" 고르개 · 고른 수까지만 그린다. */
  countKey?: NavSectionKey
  counts?: SectionCounts
  onCount?: (section: NavSectionKey, count: number | null) => void
}) {
  const itemMenu = useContext(ItemMenuContext)
  const listRef = useRef<HTMLUListElement>(null)
  /** 잡은 줄 · 잡은 y · 끌기가 시작됐는가(4px 를 넘었다). */
  const grab = useRef<{ id: string; startY: number; active: boolean } | null>(null)
  /** 끌기를 마친 놓기 뒤의 클릭은 페이지를 열지 않는다. */
  const swallowClick = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  /** 놓일 자리의 가로 줄 — 목록의 위에서 잰 y. */
  const [lineY, setLineY] = useState<number | null>(null)
  /** 옮긴 뒤 서버의 새 목록이 올 때까지의 차례 — 그때의 `rows` 에 매인다(새 `rows` 가 오면 저절로 버려진다 · 효과가 필요 없다). */
  const [pending, setPending] = useState<{ base: NavRow[]; order: readonly string[] } | null>(null)
  /** 서버에 보내는 중 — 그동안은 다음 옮기기를 받지 않는다(차례가 엇갈리지 않게). 목록의 `aria-busy` 로도 알린다. */
  const busy = useRef(false)
  const [moving, setMoving] = useState(false)

  const shown = useMemo(() => {
    if (pending === null || pending.base !== rows) return rows
    const byId = new Map(rows.map((row) => [row.id, row]))
    return pending.order.map((id) => byId.get(id)).filter((row): row is NavRow => row !== undefined)
  }, [pending, rows])

  // 표시 개수(10n-68) — 고른 수까지만 그린다(보이는 줄은 늘 앞쪽이라 키 · 끌기의 차례가 그대로다)
  const count = countKey === undefined ? null : sectionCount(counts ?? {}, countKey)
  const visible = shown.slice(0, visibleRowCount(shown.length, count))

  const move = async (id: string, before: string | null) => {
    if (onMove === undefined || busy.current) return
    const order = shown.map((row) => row.id).filter((other) => other !== id)
    order.splice(before === null ? order.length : order.indexOf(before), 0, id)
    busy.current = true
    setMoving(true)
    setPending({ base: rows, order })
    const ok = await onMove(id, before)
    busy.current = false
    setMoving(false)
    if (!ok) setPending(null)
  }

  const boxes = (): TabBox[] =>
    [...(listRef.current?.querySelectorAll<HTMLElement>('[data-nav-id]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.navId ?? '', left: r.top, width: r.height }
    })
  const onRowPointerDown = (event: ReactPointerEvent<HTMLAnchorElement>, id: string) => {
    if (onMove === undefined || event.button !== 0 || busy.current) return
    grab.current = { id, startY: event.clientY, active: false }
  }
  useEffect(() => {
    if (onMove === undefined) return
    const onPointerMove = (event: PointerEvent) => {
      const g = grab.current
      if (g === null) return
      if (!g.active && Math.abs(event.clientY - g.startY) <= TAB_DRAG_THRESHOLD) return
      if (!g.active) {
        g.active = true
        setDragging(g.id)
      }
      const y = tabDropLineX(boxes(), g.id, event.clientY)
      const top = listRef.current?.getBoundingClientRect().top ?? 0
      setLineY(y === null ? null : y - top)
    }
    const onPointerUp = (event: PointerEvent) => {
      const g = grab.current
      grab.current = null
      if (g === null || !g.active) return
      // 놓기 직후의 클릭만 막는다 — 뷰 탭과 같은 까닭(다른 줄 위에서 놓으면 클릭이 공통 조상에 떨어진다)
      swallowClick.current = true
      setTimeout(() => {
        swallowClick.current = false
      }, 0)
      setDragging(null)
      setLineY(null)
      let before = tabDropBefore(boxes(), g.id, event.clientY)
      // 숨은 줄이 있으면(표시 개수 · 10n-68) 보이는 끝은 첫 숨은 줄의 앞이다 — 맨 뒤로 보내면 숨은 줄들 뒤로 사라진다
      if (before === null && shown.length > visible.length) before = shown[visible.length]!.id
      if (before !== undefined) void move(g.id, before)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  })

  const onRowKeyDown = (event: ReactKeyboardEvent<HTMLAnchorElement>, index: number) => {
    if (onMove === undefined || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const id = shown[index]!.id
    // ↑ 는 바로 위 줄의 앞 · ↓ 는 바로 아래 줄의 다음 줄 앞(없으면 맨 뒤). 끝에서는 그대로다.
    if (event.key === 'ArrowUp' ? index === 0 : index === shown.length - 1) return
    const before = event.key === 'ArrowUp' ? shown[index - 1]!.id : (shown[index + 2]?.id ?? null)
    // 초점은 따로 돌려주지 않는다 — 줄이 DOM 에서 옮겨지며 잠깐 빠져도 React 가 커밋 뒤에 원래 초점으로 돌려준다(e2e 가 본다)
    void move(id, before)
  }

  if (rows.length === 0) return null

  return (
    <section aria-label={label} data-section-key={head.section} className="flex flex-col gap-0.5">
      <SectionHead
        {...head}
        count={countKey === undefined ? undefined : count}
        onCount={countKey === undefined || onCount === undefined ? undefined : (next) => onCount(countKey, next)}
      />
      <SectionBody section={head.section} collapsed={head.collapsed}>
      <ul ref={listRef} aria-busy={moving || undefined} className="relative">
        {lineY !== null && (
          <li aria-hidden data-testid="nav-drop-line" style={{ top: lineY - 1 }} className="pointer-events-none absolute left-0 right-0 h-0.5 bg-blue-500" />
        )}
        {visible.map((row, index) => {
          // 즐겨찾기 · 최근은 페이지만 싣는다(`listFavorites` · `listRecent` — `type = 'page'`)
          const menuItem: ItemMenuItem = { id: row.id, kind: 'page', title: row.title, icon: row.icon }
          return (
            <li
              key={row.id}
              data-menu-row={row.id}
              onContextMenu={(event) => itemMenu?.contextMenu(event, menuItem)}
              className={`group flex h-[30px] items-center rounded-md pr-1 ${
                row.id === currentPageId ? SIDEBAR_ROW_CURRENT : 'text-[rgb(95,94,89)] hover:bg-[rgba(33,27,23,0.05)] dark:text-[rgb(188,186,182)] dark:hover:bg-white/5'
              }${dragging === row.id ? ' opacity-50' : ''}`}
            >
              <Link
                href={`/w/${workspaceId}/${row.id}`}
                aria-current={row.id === currentPageId ? 'page' : undefined}
                data-nav-id={onMove === undefined ? undefined : row.id}
                data-dragging={dragging === row.id ? 'true' : undefined}
                aria-keyshortcuts={onMove === undefined ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
                // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 줄 끌기와 겹친다
                draggable={onMove === undefined ? undefined : false}
                onPointerEnter={itemMenu?.warm}
                onPointerDown={(event) => onRowPointerDown(event, row.id)}
                onKeyDown={(event) => {
                  if (itemMenu?.keyDown(event, menuItem)) return
                  onRowKeyDown(event, index)
                }}
                onClick={(event) => {
                  if (!swallowClick.current) return
                  swallowClick.current = false
                  event.preventDefault()
                }}
                className="block h-[30px] min-w-0 flex-1 truncate px-2 text-sm leading-[30px]"
              >
                <PageIconView icon={row.icon} fallback className="mr-1 align-[-0.125em]" />
                {row.title || UNTITLED}
              </Link>
              <ItemMenuTrigger item={menuItem} />
            </li>
          )
        })}
      </ul>
      </SectionBody>
    </section>
  )
}
