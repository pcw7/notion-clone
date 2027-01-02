'use client'

// 이 컴포넌트는 "지금 값"을 편집기 · 연결에 넘기려고 렌더 중에 ref 를 쓰고 `viewRef.current` 를 읽는다 — 원래 그랬고, 옮기면 값이 닿는 시점이
// 달라진다. 컴포넌트를 나누기(HC-17) 전에는 린트의 분석기가 이 함수를 건너뛰어 말하지 않았다.
/* eslint-disable react-hooks/refs */

/**
 * 본문 에디터 — 협업 편집기를 협업 서버에 붙인 화면 (F-05-01 · F-05-04 · F-05-15 · F-05-19 · CRDT 6d조각)
 *
 * 여기서 하는 일은 **조립과 표시**뿐이다. 편집 규칙은 `src/lib/editor/`, 연결과 보존은 `src/lib/collab/` 에 있고 둘 다 DOM 없이
 * 검사된다. 이 파일에 규칙을 쓰기 시작하면 그 순간부터 검사할 수 없는 코드가 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 저장이라는 단계가 없다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 편집은 Y.Doc 에 쓰이고(`collab/collab-editor.ts`), 연결이 그것을 협업 서버로 보내 로그에 쌓는다(`collab/collab-connection.ts`).
 * 본문 행은 그 결과의 투영이다(판결 X-1). 그래서 PUT 저장 · 낙관적 잠금 · 충돌 배너가 없다 — 두 사람이 같은 문단을 쳐도 서로를
 * 덮어쓰지 않기 때문이다.
 *
 *   - **서버가 준 Y 상태로 시작한다**(`initialState`) — 첫 동기화 전에도 본문이 보인다(빈 화면 없이)
 *   - **끊겨도 친 글을 잃지 않는다**(F-05-04) — 서버가 확인하지 않은 편집은 IndexedDB 에 남고(`collab/pending-store.ts`),
 *     다시 열면 되살려 보낸다. 확인된 것은 남기지 않는다
 *   - **서버가 문서를 닫으면 연결이 로컬 문서를 버리고 다시 연다** — 그때 `doc` 이 바뀌므로 편집기를 새 문서로 다시 만든다.
 *     다시 여는 동안에는 편집을 막는다(버린 문서에 친 편집은 쌓이지 않는다). 버린 편집은 사용자에게 보여 준다(F-12-16)
 *   - **하위 페이지는 서버가 자리를 정한다**(§3.2-25 · 6b) — `/쿼리` 를 지운 편집이 서버에 쌓인 뒤에 캐럿이 있던 블록 id 를 넘긴다.
 *     참조 노드는 동기화로 도착한다 — 로컬에 넣으면 참조가 둘이 된다
 *   - **참조의 제목은 문서에 없다**(§3.2-22) — 서버가 권한으로 거른 맵을 주고, 모르는 참조를 받으면 다시 읽는다
 *
 * 접힘 상태는 여전히 이 컴포넌트의 `useRef` 에 있다(F-01-13: *"문서 데이터로 저장하면 상대 화면이 멋대로 접힘"*).
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import type { EditorView } from '@tiptap/pm/view'
import type * as Y from 'yjs'

import { revealBlockCommand } from '@/lib/editor/block-menu'
import { plainTextForBlocks } from '@/lib/editor/block-clipboard'
import { selectedBlockCount } from '@/lib/editor/block-selection'
import { separateUndoStep } from '@/lib/editor/code-block'
import { formatToolbarState } from '@/lib/editor/format-toolbar'
import { EQUATION_TYPE } from '@/lib/block/equation'
import { syncReadOnlyTabStops } from '@/lib/editor/node-views'
import { setBreadcrumbTrail } from '@/lib/editor/breadcrumb-plugin'
import { sameTrail, type BreadcrumbTrail } from '@/lib/block/breadcrumb'
import type { CommandDeps } from '@/lib/editor/commands'
import type { EditorDeps } from '@/lib/editor/create-editor'
import { createNodeViews } from '@/lib/editor/node-views'
import { createInlineDatabaseHost } from '@/lib/editor/inline-database-host'
import { InlineDatabases } from './inline-databases'
import { containerAt } from '@/lib/editor/pm-blocks'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import {
  closeSlashMenu,
  filterSlashCommands,
  runAiBlockSlashCommand,
  runSlashCommand,
  runSyncedBlockSlashCommand,
  slashMenuState,
  type SlashCommand,
} from '@/lib/editor/slash-menu'
import { excludedAt } from '@/lib/editor/synced-block'
import { discardedNotice, openCollabConnection, type CollabConnection, type CollabSnapshot, type DiscardedDoc } from '@/lib/collab/collab-connection'
import { decodeBodyState } from '@/lib/collab/collab-protocol'
import { openPendingEditStore, pendingEditKey } from '@/lib/collab/pending-store'
import { readBodyYDocWithSuggestions } from '@/lib/collab/ydoc'
import { bookmarkMetaSourceOf } from '@/lib/editor/bookmark-meta'
import { presencePeers, type LocalPresence, type PresencePeer } from '@/lib/collab/presence'
import { setPresenceMarkers } from '@/lib/editor/presence-plugin'
import { PresenceStack } from './presence-stack'
import type { PageIcon } from '@/lib/block/page-icon'
import { searchCustomEmoji } from '@/lib/emoji/custom-emoji-rules'
import { closeEmojiMenu, emojiMenuState } from '@/lib/editor/emoji-menu'
import type { FormatToolbarAt } from './format-toolbar'
import type { DatabaseListItem } from '@/lib/database/database'
import type { AiEntry } from '@/lib/ai/usage'
import {
  BlockCommentMarksLazy as BlockCommentMarks,
  BlockGutterLazy as BlockGutter,
  CommentComposerLazy as CommentComposer,
  FloatingOutlineLazy,
  FindBarLazy as FindBar,
  MoveBlocksFlowLazy,
  TurnIntoPageFlowLazy,
  MentionMenuListLazy,
  SuggestionPanelLazy,
  TableControlsLazy as TableControls,
} from './body-popups-lazy'
import {
  AiBarLayers,
  BlockSettingLayers,
  FormatBarLayer,
  LinkLayers,
  SuggestionCardLayer,
  type AiAskUi,
  type AiEditUi,
  type ButtonUi,
  type CalloutIconUi,
  type FormatBarUi,
  type ImageAltUi,
  type ImageViewerUi,
  type LinkedDatabaseUi,
} from './body-editor-layers'
import { createBodyEditorDeps } from './body-editor-deps'
import { createBodyBinding } from './body-editor-bind'
import type { Status } from './body-editor-measure'
import { useCodePanel } from './use-code-panel'
import { useEquationPanel } from './use-equation-panel'
import { useLinkHover } from './use-link-hover'
import { useLinkPage } from './use-link-page'
import { useFindInPage } from './use-find-in-page'
import { useInlineComments } from './use-inline-comments'
import { useSlashActions } from './use-slash-actions'
import { CLOSED_MENU, useMentionMenus, type MenuUi } from './use-mention-menus'
import { useSuggestionCards } from './use-suggestion-cards'
import { usePageRefs } from './use-page-refs'
import { EmojiMenuPopup, SlashMenuPopup } from './body-editor-popups'
import { setCalloutIconCommand } from '@/lib/editor/callout-block'
import { perfEditorStarted } from '@/lib/perf/perf-signals'
import { BUTTON_TYPE } from '@/lib/block/button'
import { runColumnsSlashCommand } from '@/lib/editor/columns'
import { runTableSlashCommand } from '@/lib/editor/table'
import { runColorSlashCommand } from '@/lib/editor/block-color'
import { rememberColor } from '@/lib/editor/last-color'
import { COMMENT_REVEAL_EVENT, openCommentThread, type CommentRevealDetail } from './comment-events'
import { BODY_VIEW_EVENT, type BodyViewRequest } from './word-count-events'
import { listenMarquee } from './marquee-listen'
import { mergeRefLabels } from '@/lib/editor/ref-labels'
import { PAGE_TRAIL_EVENT, TREE_CHANGED_EVENT } from '../tree-live-events'
import type { EmojiLabel } from '@/lib/editor/mention-label'
import { closeMentionMenu } from '@/lib/editor/mention-menu'
import { presentIds, readCollapsed, writeCollapsed } from '@/lib/editor/toggle-memory'
import { comboboxKey, comboboxStateOf, comboboxTarget, sameTarget, setComboboxTarget } from '@/lib/editor/combobox-a11y'
import { pasteUrlKey } from '@/lib/editor/paste-url'
import { setSuggestionMode, suggestingAuthor } from '@/lib/editor/suggestion-mode'
import { isSuggesting, setSuggestOnly, notSuggesting, subscribeSuggestionMode } from './suggestion-mode-store'

/** 이 시간 넘게 서버가 확인하지 않으면 "동기화 중…"을 보여 준다 — 그 전에는 무표시다(F-05-04). */
const SYNCING_AFTER_MS = 3000

type MentionLabelMap = {
  readonly users: Readonly<Record<string, string | null>>
  readonly pages: Readonly<Record<string, string | null>>
  /** 그룹 이름(GM-1) — 지웠거나 모르면 null. */
  readonly groups?: Readonly<Record<string, string | null>>
  /** 검증된 페이지(VF-4) — 칩 뒤에 "✓". */
  readonly pageVerified?: Readonly<Record<string, true>>
  /** 페이지 멘션 중 데이터베이스인 id(DM-1) — 칩이 표 글리프 · `/db/` 주소로 간다. */
  readonly databases?: Readonly<Record<string, true>>
  /** 커스텀 이모지의 이름(7c-3a) — 지운 것도 이름이 있다. 이 워크스페이스에 없으면 null. */
  readonly emoji?: Readonly<Record<string, EmojiLabel | null>>
}

const PASTE_URL_ENV = { key: pasteUrlKey, comboboxKey, separate: separateUndoStep }

/** `:` 메뉴가 보일 후보의 수 — 정본 §3.4 [보강] 커스텀 이모지 ⑧. */
const EMOJI_MENU_LIMIT = 8

/** 연결된 데이터베이스의 원본 고르개 폭(L-2 · `w-72`). */
const LINK_PICKER_WIDTH = 288

/** AI 입구를 받지 않은 화면(검사 · 미리보기) — 안내 · 스페이스 없음 · `/ai` 는 "운영자가 설정하지 않았다". */
const AI_OFF: AiEntry = { state: 'unavailable', canManage: false }
const noSubscription = (): (() => void) => () => {}
/** 상단 바의 접속자 줄 자리(AW-1 · `page-content-base.tsx`) — **이 페이지의 것**: 본문 위에 행 피크가 뜨면 머리가 둘이다(IB-4). 서버에서는 없다. */
const findPresenceSlot = (pageId: string): HTMLElement | null => document.querySelector(`[data-presence-slot="${CSS.escape(pageId)}"]`)
const noPresenceSlot = (): HTMLElement | null => null

export function BodyEditor({
  workspaceId,
  pageId,
  userId,
  collabUrl,
  initialState,
  canEdit,
  locked = false,
  initialPageRefTitles,
  initialMentionLabels,
  initialPageIcons,
  initialDatabaseInline,
  breadcrumb,
  ai = AI_OFF,
  template = false,
  peekRows = false,
  outline = false,
}: {
  workspaceId: string
  pageId: string
  /** 보존본 열쇠에 들어간다 — 같은 브라우저의 다른 사람에게 내 편집을 보내지 않는다. */
  userId: string
  /** 협업 서버 주소. 서버 렌더가 준다(`collab/collab-url.ts`). */
  collabUrl: string
  /** 서버가 준 본문 Y 상태(base64) — 첫 동기화 전에도 본문이 보인다. */
  initialState: string
  /** 이 사람이 이 페이지를 고칠 수 있는가 — 연결이 읽기 전용으로 받으면 그쪽이 이긴다. 잠긴 페이지면 false 다. */
  canEdit: boolean
  /** 페이지가 잠겼다(7f-1) — 읽기 전용의 까닭을 말할 때만 쓴다(편집 여부는 `canEdit` 이 이미 담는다). */
  locked?: boolean
  /** 하위 페이지 참조의 제목 — 볼 수 있는 것만, 볼 수 없으면 null. 참조 노드는 제목을 싣지 않는다. */
  initialPageRefTitles: Readonly<Record<string, string | null>>
  /** 멘션 노드가 그릴 이름 — 서버가 권한으로 거른 맵(`loadMentionLabels`). 노드에는 id 뿐이다. */
  initialMentionLabels: MentionLabelMap
  /** 하위 페이지 참조 · 멘션이 그릴 아이콘(8c-2) — 두 맵과 같은 권한 필터를 지났다(볼 수 있고 아이콘이 있는 것만). 노드에는 없다. */
  initialPageIcons: Readonly<Record<string, PageIcon>>
  /**
   * 본문 안의 데이터베이스 참조의 모양(TI-1) — true 펼친 표 · false 링크 한 줄. 같은 권한 필터를 지났다(볼 수 있는 데이터베이스만). **열쇠가 없으면 모른다** —
   * 모르면 표를 펴지 않고 이름 줄만 그린다(표가 잠깐 펼쳐졌다 접히지 않게).
   */
  initialDatabaseInline: Readonly<Record<string, boolean>>
  /** 이 페이지의 경로 — 머리의 breadcrumb 과 같은 줄(`block/breadcrumb.ts`). breadcrumb 블록이 그린다(8b-2). */
  breadcrumb: BreadcrumbTrail
  /** AI 에게 묻기의 입구(AI-2) — 서버가 그릴 때의 상태(`aiEntryFor`). `ready` 면 빈 줄의 안내 · 스페이스, 아니면 `/ai` 가 까닭을 말한다. */
  ai?: AiEntry
  /** 데이터베이스 템플릿의 본문이다 — AI 블록을 만들지 않는다(그 템플릿으로 만든 페이지에서 만든다 · AI-5). */
  template?: boolean
  /** 본문의 표에서 연 행을 이 페이지 위의 피크로 띄운다(IB-4) — 페이지 화면만. 피크 안의 본문 · 템플릿 편집은 행 화면으로 간다. */
  peekRows?: boolean
  /** 떠 있는 목차(TOC-1)를 세운다 — 페이지 화면만(피크 · 템플릿 편집에는 없다). */
  outline?: boolean
}) {
  const router = useRouter()
  /** 연결이 올라갔을 때(PU-1) 서버가 그리는 것을 다시 받는다 — 협업 연결을 만드는 효과가 router 에 매이지 않게 ref 로. */
  const refreshRef = useRef(() => router.refresh())
  refreshRef.current = () => router.refresh()
  /** 버튼 블록이 여는 페이지(BO-1) — 같은 까닭으로 ref 로. */
  const pushRef = useRef((href: string) => router.push(href))
  pushRef.current = (href: string) => router.push(href)
  /** 이 내림은 닫힘(`onDowngraded`)이 알려 이미 다시 받는 중이다 — 고칠 수 있는 연결로 붙으면 풀린다. */
  const downgradeToldRef = useRef(false)
  const mountRef = useRef<HTMLDivElement | null>(null)
  /** 블록 핸들의 좌표 기준. 에디터 DOM 이 아니라 그 바깥 틀이다(`block-gutter.tsx`). */
  const frameRef = useRef<HTMLDivElement | null>(null)
  /** `Mod+/` 가 부를 "블록 메뉴 열기". 블록 핸들이 채운다. */
  const openMenuRef = useRef<(() => void) | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const connectionRef = useRef<CollabConnection | null>(null)
  // 접속자 표시(AW-1) — 다른 사람들 · 마지막으로 보낸 내 자리 · 상단 바의 자리(포털)
  const [peers, setPeers] = useState<PresencePeer[]>([])
  const lastPresenceRef = useRef<LocalPresence | null>(null)
  // 상단 바의 자리는 서버가 그린 요소다 — 서버에서는 없고 하이드레이션 뒤 그 요소(바뀌지 않는다 · 구독할 것이 없다)
  const presenceSlot = useSyncExternalStore(noSubscription, () => findPresenceSlot(pageId), noPresenceSlot)
  /** 지금 편집기가 붙어 있는 Y.Doc — 연결이 문서를 버리고 다시 열면 바뀐다. */
  const boundDocRef = useRef<Y.Doc | null>(null)
  /** 협업 편집기가 돌려준 deps — 노드 뷰를 다시 만들 때 그대로 쓴다(되돌리기 짝이 들어 있다). */
  const editorDepsRef = useRef<EditorDeps | null>(null)
  /** 문서 · 멘션의 이름이 바뀌었다(떠 있는 목차 · TOC-1) — 그 조각이 채운다. */
  const outlineChangedRef = useRef<(() => void) | null>(null)
  /** 본문 안의 표의 자리(IB-1b) — 노드 뷰가 끼우고 `InlineDatabases` 가 세운다. */
  const [inlineHost] = useState(createInlineDatabaseHost)
  // 북마크 카드의 메타 — 노드 뷰가 읽고 블록 메뉴가 다시 가져온다(BK-1). 한 기억이라 같은 주소의 카드가 함께 바뀐다
  const bookmarkMeta = useMemo(() => bookmarkMetaSourceOf(workspaceId), [workspaceId])
  const redrawPendingRef = useRef(false)
  // 본문 안의 표의 미리보기가 날짜의 상대 표기(DF-1)에 쓰는 시간대 — 편집기를 다시 세우지 않고 읽는다
  const viewerTimeZone = useViewerTimeZone()
  const viewerTimeZoneRef = useRef(viewerTimeZone)
  useEffect(() => {
    viewerTimeZoneRef.current = viewerTimeZone
  }, [viewerTimeZone])
  /**
   * 노드 뷰를 모두 다시 만든다(이름 맵이 바뀌었다). 본문 안의 표에 포커스가 있는 동안은 미룬다 — 다시 만들면 표가 옮겨진다(포커스는 지키지만
   * 조합 중인 글자까지는 장담하지 못한다). 포커스가 표를 떠나면 그때 한다(편집기의 `focusout` · `focusin`).
   */
  const redrawNodeViews = useCallback(() => {
    const view = viewRef.current
    const deps = editorDepsRef.current
    if (!view || !deps) return
    outlineChangedRef.current?.()
    redrawPendingRef.current = inlineHost.focused()
    if (!redrawPendingRef.current) view.setProps({ nodeViews: createNodeViews(deps) })
  }, [inlineHost])

  /** 접힘 상태 — 문서에 없다(F-01-13). */
  const collapsedRef = useRef<Set<string>>(new Set())
  /**
   * 이 페이지의 경로(8b-2) — 편집기를 만들 때 넣고, 서버가 다시 그려 새 경로가 오면(제목 · 이동 뒤의 refresh) 메타 트랜잭션으로
   * 넣는다. 같은 경로면 플러그인이 지난 객체를 둔다(`sameTrail`).
   */
  const breadcrumbRef = useRef<BreadcrumbTrail>(breadcrumb)
  useEffect(() => {
    // 서버가 다시 그릴 때마다 새 배열이 온다 — 같은 경로면 트랜잭션을 보내지 않는다(트랜잭션마다 도는 화면 처리를 깨우지 않게).
    if (sameTrail(breadcrumbRef.current, breadcrumb)) return
    breadcrumbRef.current = breadcrumb
    const view = viewRef.current
    if (view) view.dispatch(setBreadcrumbTrail(view.state.tr, breadcrumb))
  }, [breadcrumb])
  /** 하위 페이지 참조의 제목 — 문서에 없다. 서버가 권한으로 거른 것에서 시작하고, 모르는 참조를 받으면 다시 읽는다. */
  const pageRefTitlesRef = useRef<Map<string, string | null>>(new Map(Object.entries(initialPageRefTitles)))
  /** 제목을 다시 읽는 중인가 — 한 번에 하나만. */
  const refreshingTitlesRef = useRef(false)
  /** 멘션 노드의 이름 맵 — 문서에 없다. 서버가 권한으로 거른 것에서 시작하고, 모르는 id 를 받으면 다시 읽는다. */
  const mentionLabelsRef = useRef<{
    users: Map<string, string | null>
    groups: Map<string, string | null>
    pages: Map<string, string | null>
    emoji: Map<string, EmojiLabel | null>
  }>({
    users: new Map(Object.entries(initialMentionLabels.users)),
    groups: new Map(Object.entries(initialMentionLabels.groups ?? {})),
    pages: new Map(Object.entries(initialMentionLabels.pages)),
    emoji: new Map(Object.entries(initialMentionLabels.emoji ?? {})),
  })
  const refreshingLabelsRef = useRef(false)
  const pageVerifiedRef = useRef<Set<string>>(new Set(Object.keys(initialMentionLabels.pageVerified ?? {})))
  /** 페이지 멘션 중 데이터베이스인 id(DM-1) — 칩이 표로 간다. 서버가 권한으로 거른 것에서 시작한다. */
  const mentionDatabasesRef = useRef<Set<string>>(new Set(Object.keys(initialMentionLabels.databases ?? {})))
  /** 하위 페이지 참조 · 멘션의 아이콘 — 문서에 없다(8c-2). 두 맵을 다시 읽을 때 함께 고친다(`mergePageIcons`). */
  const pageIconsRef = useRef<Map<string, PageIcon>>(new Map(Object.entries(initialPageIcons)))
  /** 본문 안의 데이터베이스 참조의 모양(TI-1) — 문서에 없다(attr 을 늘리지 않는다 · `database.is_inline`). 열쇠가 없으면 모른다 = 이름 줄만. */
  const databaseInlineRef = useRef<Map<string, boolean>>(new Map(Object.entries(initialDatabaseInline)))
  /**
   * 서버가 다시 그려 새 맵이 오면(다른 사람의 이름 · 아이콘 바꾸기 뒤의 refresh · ST-2) 맵에 합치고 노드 뷰만 다시 그린다.
   * 문서를 바꾸지 않는다 — 트랜잭션 없음 · 실행 취소 기록에 들지 않는다 · Y.Doc 에 쓰지 않는다. 값이 같으면 아무것도 하지 않는다.
   */
  const refLabelMaps = useCallback(
    () => ({
      titles: pageRefTitlesRef.current,
      users: mentionLabelsRef.current.users,
      groups: mentionLabelsRef.current.groups,
      pages: mentionLabelsRef.current.pages,
      emoji: mentionLabelsRef.current.emoji,
      icons: pageIconsRef.current,
      verified: pageVerifiedRef.current,
      databases: mentionDatabasesRef.current,
      inline: databaseInlineRef.current,
    }),
    [],
  )
  useEffect(() => {
    const changed = mergeRefLabels(
      refLabelMaps(),
      {
        titles: initialPageRefTitles,
        users: initialMentionLabels.users,
        groups: initialMentionLabels.groups,
        pages: initialMentionLabels.pages,
        emoji: initialMentionLabels.emoji,
        icons: initialPageIcons,
        verified: initialMentionLabels.pageVerified,
        databases: initialMentionLabels.databases,
        inline: initialDatabaseInline,
      },
    )
    if (!changed) return
    redrawNodeViews()
  }, [initialPageRefTitles, initialMentionLabels, initialPageIcons, initialDatabaseInline, refLabelMaps, redrawNodeViews])
  /**
   * 트리가 바뀌면(`nc:tree-changed` — 다른 사람의 이름 · 아이콘 바꾸기 · ST-4) 화면 전체를 다시 읽지 않고 **이 편집기의 이름 맵만** 이미 있는 이름 맵 API 로 받아
   * 합친다(지연 로드 `tree-labels-refresh.ts`). 겹치면 끝난 뒤 한 번 더. 위의 props 합치기는 그대로다(이동 · 다른 다시 읽기).
   */
  useEffect(() => {
    let busy = false
    let again = false
    let stopped = false
    const run = async (): Promise<void> => {
      if (busy) {
        again = true
        return
      }
      busy = true
      try {
        const { refreshTreeLabels } = await import('@/lib/editor/tree-labels-refresh')
        const changed = await refreshTreeLabels({ workspaceId, pageId, maps: refLabelMaps() })
        if (changed && !stopped) redrawNodeViews()
      } finally {
        busy = false
        if (again && !stopped) {
          again = false
          void run()
        }
      }
    }
    const on = () => void run()
    window.addEventListener(TREE_CHANGED_EVENT, on)
    return () => {
      stopped = true
      window.removeEventListener(TREE_CHANGED_EVENT, on)
    }
  }, [workspaceId, pageId, refLabelMaps, redrawNodeViews])
  // 머리의 경로 부품이 새 경로를 받으면(ST-5 · `nc:page-trail`) 자기 페이지 것만 breadcrumb 블록에 넘긴다 — 블록이 없는 문서에서도 해가 없다
  useEffect(() => {
    const on = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; trail?: BreadcrumbTrail }>).detail
      if (!detail || detail.pageId !== pageId || !detail.trail || sameTrail(breadcrumbRef.current, detail.trail)) return
      breadcrumbRef.current = detail.trail
      const view = viewRef.current
      if (view) view.dispatch(setBreadcrumbTrail(view.state.tr, detail.trail))
    }
    window.addEventListener(PAGE_TRAIL_EVENT, on)
    return () => window.removeEventListener(PAGE_TRAIL_EVENT, on)
  }, [pageId])
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [menu, setMenu] = useState<MenuUi>(CLOSED_MENU)
  /** 블록 선택 개수 — 화면 표시가 아니라 스크린리더 안내용이다(F-12-12). */
  const [selectedBlocks, setSelectedBlocks] = useState(0)
  /** 여백을 끌어 고르는 중(MQ-1) — 지나가는 수는 읽지 않고 끝나면 한 번. */
  const marqueeRef = useRef(false)
  /** 연결이 알려주는 것 — 온라인 · 첫 연결을 기다림 · 읽기 전용 · 연결 모드 · 미확인 편집 · 다시 여는 중 · 닫힘. */
  const [link, setLink] = useState<Pick<CollabSnapshot, 'online' | 'connecting' | 'readOnly' | 'mode' | 'unconfirmed' | 'reopening' | 'closed'>>({
    online: false,
    connecting: true,
    readOnly: null,
    mode: null,
    unconfirmed: false,
    reopening: false,
    closed: null,
  })
  /** 미확인 편집이 3초 넘게 남아 있다 — 그때만 "동기화 중…"을 말한다(F-05-04: 기본 무표시). */
  const [syncing, setSyncing] = useState(false)
  const syncingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 버린 편집의 내용을 펼쳐 보여주는 중인가(F-12-16 "내용 보기"). */
  const [showUnsaved, setShowUnsaved] = useState(false)

  // 연결된 데이터베이스의 원본 고르개(27번 트랙 L-2) — 캐럿이 있던 블록(`at`)과 프레임 좌표
  const [linkUi, setLinkUi] = useState<LinkedDatabaseUi | null>(null)
  // 블록을 다른 페이지로 옮기기(MV-1) — 고른 블록. `key` 는 다시 열 때 창을 새로 세운다
  const [moveUi, setMoveUi] = useState<{ key: number; blockIds: readonly string[]; turnIntoPage?: true } | null>(null)
  /** 버튼 블록의 설정 창(자동화 5e-1) — 연 블록과 그때의 라벨. */
  const [buttonUi, setButtonUi] = useState<ButtonUi | null>(null)
  /** 콜아웃 아이콘의 고르개(디자인-4c). */
  const [calloutIconUi, setCalloutIconUi] = useState<CalloutIconUi | null>(null)
  /** 고르개를 닫는다 — `restoreFocus` 면 그 콜아웃의 아이콘 칸으로 포커스를 돌려준다(키보드로 연 사람이 자리를 잃지 않게). */
  const closeCalloutIcon = useCallback((blockId: string, restoreFocus: boolean) => {
    setCalloutIconUi(null)
    if (restoreFocus) frameRef.current?.querySelector<HTMLElement>(`[data-block-id="${blockId}"] > .blk-callout > .blk-callout-icon`)?.focus()
  }, [])
  /** 고른 아이콘을 쓴다 — 편집기 명령으로 본문의 `properties.icon` 에(`null` 이면 지운다 · 💡). 같은 값이면 쓰지 않는다. */
  const applyCalloutIcon = useCallback((blockId: string, emoji: string | null) => {
    const view = viewRef.current
    if (view?.editable) setCalloutIconCommand(blockId, emoji)(view.state, view.dispatch.bind(view))
    closeCalloutIcon(blockId, true)
  }, [closeCalloutIcon])
  /** 이미지의 대체 텍스트 대화상자(10d-1b · F-12-13) — 연 블록과 연 순간의 값. */
  const [imageAltUi, setImageAltUi] = useState<ImageAltUi | null>(null)
  /** 이미지 크게 보기(IZ-1) — 연 그림이 속한 뷰와 블록. 읽기 전용에서도 연다. */
  const [imageViewerUi, setImageViewerUi] = useState<ImageViewerUi | null>(null)
  // 고칠 수 있는가 — 서버 렌더의 권한(`canEdit`)이거나 **협업 연결이 고칠 수 있는 연결로 붙었다**(권한이 올라 다시 붙었다 · 10n-67 ·
  // HANDOFF §3.2-300). 둘은 같은 판정이다(`pageAccess` — 잠기면 view). 화면을 다시 그리지 않는다 — 내 잠금 풀기 · 공유 같은 동작이 이미
  // 다시 그리고, 겹친 다시 그리기는 떠나는 이동에 끊긴다(전체 판이 잡았다).
  const editable = (canEdit || link.readOnly === false) && link.readOnly !== true && !link.reopening && link.closed === null
  /**
   * 열어 둔 사이에 휴지통에 들어갔다(TV-1) — 편집기는 이미 잠겼다(`closed`). 서버에 "휴지통이고 내가 볼 수 있는가" 를 묻고 맞으면 화면을 다시
   * 받아 휴지통 화면(배너)이 되게 한다. 권한 회수 · 영구 삭제는 아니라는 답이라 지금의 배너 그대로다. **버린 편집이 있으면 다시 받지 않는다** —
   * 그 글이 이 편집기의 알림에만 있다. 잠깐 기다리는 것은 버린 사람 자신의 탭이 먼저 떠나게 하기 위해서다. 피크는 그대로.
   */
  const lostEditsRef = useRef(false)
  useEffect(() => {
    if (link.closed !== 'not_found' || lostEditsRef.current) return
    if (document.querySelector(`[data-frame="page"][data-frame-page="${pageId}"]`) === null) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      void fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/trash`, { signal: stop.signal, cache: 'no-store' })
        .then(async (res) => {
          if (res.ok && ((await res.json()) as { trashed?: boolean }).trashed === true && !stop.signal.aborted) refreshRef.current()
        })
        .catch(() => undefined)
    }, 500)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [link.closed, workspaceId, pageId])

  /**
   * 그린 화면은 고칠 수 있다는데 연결은 읽기 전용이다(PU-2 의 빈틈) — 화면을 그린 뒤 **첫 연결이 붙기 전에** 잠기거나 권한이 내려가면 첫 인증이 바로
   * 읽기 전용이라 닫힘이 없고, 닫힘에 매인 `onDowngraded` 가 오지 않는다. 어긋난 동안 한 번만 다시 받는다(받은 화면이 `canEdit` 를 고친다).
   * 닫힘이 와서 이미 다시 받는 중이면 부르지 않는다 — 겹친 다시 그리기는 떠나는 이동에 끊긴다.
   */
  const drawnTooOpen = canEdit && link.readOnly === true
  useEffect(() => {
    if (link.readOnly === false) downgradeToldRef.current = false
    if (drawnTooOpen && !downgradeToldRef.current) refreshRef.current()
  }, [drawnTooOpen, link.readOnly])
  /** 물을 때마다 판단한다 — `createEditor` 가 이 함수를 그대로 쓴다. */
  const editableRef = useRef(editable)
  editableRef.current = editable

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.setProps({ editable: () => editableRef.current })
    // 코드 블록의 복사 버튼 · 목차의 링크는 읽기 전용에서만 탭 순서에 선다 — 노드 뷰는 편집 가능 여부가 바뀌어도 다시 만들어지지
    // 않는다(8a-2 · 8b-1).
    syncReadOnlyTabStops(view)
  }, [editable])

  // 제안만 쓸 수 있다(SG-5b · 정본 [보강 SG-1] ⑨) — 서버가 알린 연결 모드가 `suggest` 이거나, 모르는 동안 고칠 권한이 없다(안전한 쪽).
  // 코멘트 권한자의 연결은 읽기 전용이 아니라 `editable` 이 서고, 편집기는 제안 모드로만 고친다(서버가 update 마다 제안인지 본다).
  const suggestOnly = editable && (link.mode === 'suggest' || (link.mode === null && !canEdit))
  useEffect(() => {
    setSuggestOnly(pageId, suggestOnly)
    return () => setSuggestOnly(pageId, false)
  }, [pageId, suggestOnly])

  // 제안 모드(SG-1) — 보는 사람의 화면 상태(페이지 메뉴 · 단축키 · `suggestion-mode-store.ts`). 고칠 수 있을 때만 편집기에 켠다 —
  // 켠 사람이 제안의 author 다. 편집기를 다시 만들면(`bind`) 그 상태에 다시 싣는다.
  const suggesting = (useSyncExternalStore(subscribeSuggestionMode, () => isSuggesting(pageId), notSuggesting) || suggestOnly) && editable
  const suggestingRef = useRef(suggesting)
  suggestingRef.current = suggesting
  useEffect(() => {
    const view = viewRef.current
    if (!view || (suggestingAuthor(view.state) !== null) === suggesting) return
    view.dispatch(setSuggestionMode(view.state.tr, suggesting ? userId : null))
  }, [suggesting, userId])

  // ── AI 에게 묻기(AI-2 · F-10-01) ─────────────────────────────────────
  // 입력창은 지연 로드다(`AiAskBarLazy`). 고칠 수 있고 제안 모드가 아닐 때만 연다 — 답은 받아들일 때 그 사람의 편집으로 든다(정본 ⑥).
  const [aiUi, setAiUi] = useState<AiAskUi | null>(null)
  const aiUiRef = useRef(aiUi)
  aiUiRef.current = aiUi
  // AI 로 고치기(AI-3 · F-10-02) — 서식 툴바의 AI 단추 · 글을 고른 Ctrl/Cmd+J. 창은 지연 로드(`AiEditBarLazy`)고 여는 순간의 선택을 읽는다.
  // 묻기와 같은 조건(고칠 수 있고 제안 모드가 아님) · AI 를 쓸 수 없어도 열어 까닭을 말한다. 묻기 창과 한 번에 하나만
  const [aiEditUi, setAiEditUi] = useState<AiEditUi | null>(null)
  const aiEditOpen = aiEditUi !== null && editable && !suggesting
  const aiRef = useRef(ai)
  aiRef.current = ai
  // 고칠 수 없게 되면(잠금 · 권한 · 제안 모드) 입력창을 그리지 않는다 — 내려가며 흐르던 응답을 멈춘다
  const aiOpen = aiUi !== null && editable && !suggesting
  /** 빈 줄의 안내 — AI 를 쓸 수 있고 · 고칠 수 있고 · 제안 모드가 아니고 · 입력창이 닫혀 있을 때. */
  const aiHintRef = useRef(false)
  aiHintRef.current = ai.state === 'ready' && editable && !suggesting && aiUi === null
  useEffect(() => {
    // 안내는 데코레이션이다 — 조건이 바뀌면 다시 그리게 한다(빈 트랜잭션)
    const view = viewRef.current
    if (view && !view.isDestroyed) view.dispatch(view.state.tr)
  }, [ai.state, editable, suggesting, aiUi])
  // AI 블록(AI-5 · F-10-04) — 노드 뷰의 머리 줄(생성 단추 · 바뀜 표시)이 듣는다: 문서가 바뀌면(트랜잭션) · 맥락이 바뀌면(여기)
  const aiBlockListenersRef = useRef<Set<() => void>>(new Set())
  /** 방금 `/AI 블록` 으로 넣은 직접 지시 블록 — 노드 뷰가 처음 그릴 때 지시 입력칸에 포커스를 준다(한 번). */
  const aiBlockFocusRef = useRef<Set<string>>(new Set())
  const templateRef = useRef(template)
  templateRef.current = template
  useEffect(() => {
    for (const listener of aiBlockListenersRef.current) listener()
  }, [ai.state, editable, suggesting])
  // 동기화 블록 사본(SB-3 · SY7) — 이 편집기의 편집 가능 · 제안 모드가 바뀌면 사본이 고칠 수 있는지 다시 본다
  const syncedCopyListenersRef = useRef<Set<() => void>>(new Set())
  useEffect(() => {
    for (const listener of syncedCopyListenersRef.current) listener()
  }, [editable, suggesting])
  /** 입력창을 그 줄에 연다 — 스페이스는 `ready` 일 때만(아니면 글자) · `/ai` 는 늘(까닭을 말한다). */
  const openAi = useCallback((blockId: string, from: 'space' | 'slash'): boolean => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !editableRef.current || suggestingRef.current) return false
    if (from === 'space' && aiRef.current.state !== 'ready') return false
    setAiEditUi(null)
    setAiUi((prev) => ({ blockId, key: (prev?.key ?? 0) + 1, view, frame }))
    return true
  }, [])
  const closeAi = useCallback(() => {
    setAiUi(null)
    viewRef.current?.focus()
  }, [])
  const openAiEdit = useCallback((start?: 'continue'): boolean => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !editableRef.current || suggestingRef.current) return false
    setAiUi(null)
    setAiEditUi((prev) => ({ key: (prev?.key ?? 0) + 1, view, frame, start }))
    return true
  }, [])
  const closeAiEdit = useCallback(() => {
    setAiEditUi(null)
    viewRef.current?.focus()
  }, [])

  const {
    suggestionCard,
    setSuggestionCard,
    suggestionPanel,
    suggestionDocVersion,
    lastDocRef,
    scheduleCardClose,
    holdSuggestionCard,
    closeSuggestionCard,
    showSuggestionError,
    closeSuggestionPanel,
    hoverSuggestion,
    syncSuggestionUi,
  } = useSuggestionCards({ pageId, setStatus, viewRef, frameRef })

  // ── 참조 — 제목 맵 · 만들기 · 모양 바꾸기(`use-page-refs.ts`) ──────────────
  const { checkUnknownRefs, selectArrivedRef, createRef, changeDatabaseShape, convertTableToDatabase, confirmEdits } = usePageRefs({
    workspaceId,
    pageId,
    router,
    setStatus,
    redrawNodeViews,
    viewRef,
    connectionRef,
    pageRefTitlesRef,
    databaseInlineRef,
    pageIconsRef,
    refreshingTitlesRef,
  })

  // ── 접힘 · 핸들 ─────────────────────────────────────────────────────

  /** 지금의 접힘을 이 기기에 적는다(TG-1) — 문서에 없는 블록의 id 는 뺀다(메모리의 집합은 그대로 — 되돌리기로 살아나면 접힌 채다). */
  const rememberCollapsed = useCallback(() => {
    const view = viewRef.current
    if (view) writeCollapsed(pageId, presentIds(view.state.doc, collapsedRef.current))
  }, [pageId])

  /**
   * 접힌 블록을 펼친다. 에디터 커맨드(병합)와 블록 핸들(드롭) 둘 다 부른다 —
   * 한 벌만 두어야 "펼쳤는데 한쪽 화면만 안 바뀌는" 일이 없다.
   */
  const expandBlock = useCallback((id: string) => {
    const changed = collapsedRef.current.delete(id)
    // 접힘은 CSS 로 표현되므로 DOM 을 다시 그리게 한다.
    viewRef.current?.dispatch(viewRef.current.state.tr)
    if (changed) rememberCollapsed()
  }, [rememberCollapsed])
  /** 끌기가 잠깐 펼친 토글을 다시 접는다(TG-1 · `spring-open.ts`). */
  const collapseBlock = useCallback((id: string) => {
    collapsedRef.current.add(id)
    viewRef.current?.dispatch(viewRef.current.state.tr)
    rememberCollapsed()
  }, [rememberCollapsed])

  const gutterDeps = useMemo<CommandDeps>(
    () => ({
      isCollapsed: (id) => collapsedRef.current.has(id),
      expand: expandBlock,
      onRefused: (detail) => setStatus({ kind: 'error', message: detail }),
    }),
    [expandBlock],
  )

  const { findOpen, findQuery, findInfo, setFindInfo, findInputRef, revealFindMatch, onFindQuery, onFindStep, closeFind } = useFindInPage({
    pageId,
    viewRef,
    collapsedRef,
    expandBlock,
  })

  const {
    commentTarget,
    composing,
    setComposing,
    commentDraft,
    setCommentDraft,
    canComment,
    blockMarks,
    loadThreads,
    syncCommentTarget,
    openComposer,
    openBlockComposer,
    commentShortcut,
    submitComment,
  } = useInlineComments({ workspaceId, pageId, viewRef, boundDocRef, setStatus, router })

  // `/` 의 동작(SA-1) — 캐럿이 든 블록에 블록 메뉴의 동작 · 날짜 칩
  const { run: runSlashAction, unavailableIn } = useSlashActions({
    viewRef, open: menu.open, suggesting, online: link.online, canComment, deps: gutterDeps, workspaceId, pageId, setStatus, setMoveUi, onComment: openBlockComposer,
  })

  // ── 멘션 · 이모지 · 붙여넣은 주소 · 슬래시 메뉴의 상태 ──────────────

  const {
    composingIme,
    mentionUi,
    setMentionUi,
    mentionRows,
    mentionBusy,
    pasteRange,
    setPasteRange,
    PasteUrlMenu,
    emojiUi,
    setEmojiUi,
    emojiList,
    checkUnknownMentions,
    fetchMentionCandidates,
    syncEmojiMenu,
    syncMentionMenu,
    pickMention,
    pickEmoji,
    syncMenu,
  } = useMentionMenus({
    workspaceId,
    pageId,
    editable,
    suggesting,
    setStatus,
    router,
    pageRefTitlesRef,
    viewRef,
    mentionLabelsRef,
    pageIconsRef,
    pageVerifiedRef,
    mentionDatabasesRef,
    refreshingLabelsRef,
    redrawNodeViews,
    setMenu,
  })

  /** 블록 메뉴가 쥐는 모양의 길(TI-1) — 링크 한 줄은 본문을 고칠 수 있을 때만 선다(제안 모드 · 읽기 전용 · 댓글 권한에는 없다). */
  const databaseShape = useMemo(
    () => ({
      shapeOf: (databaseId: string) => databaseInlineRef.current.get(databaseId),
      canChangeLine: () => editableRef.current && !suggestingRef.current,
      set: (databaseId: string, inline: boolean) => void changeDatabaseShape(databaseId, inline),
    }),
    [changeDatabaseShape],
  )

  const {
    equationUi,
    setEquationUi,
    equationUiRef,
    equationCloseRef,
    openEquationUi,
    openInlineEquationUi,
    closeEquationUi,
    remeasureEquationUi,
  } = useEquationPanel({ viewRef, frameRef })

  // ── 서식 툴바(Phase 2 1e-2 · F-01-03) ───────────────────────────────
  // 고른 글자 위에 선다(`lib/editor/format-toolbar.ts` 가 "언제"를 정한다). 끄는 동안(마우스를 누른 채)은 서지 않는다 — 놓을 때 잰다.
  // 편집기 밖으로 포커스가 나가면 접는다 — 툴바 자신(링크 입력칸)으로 가는 것은 빼고.
  // 뷰를 함께 담는다 — 렌더 중에 `viewRef.current` 를 읽지 않는다(`block-gutter.tsx` 의 메뉴와 같다).
  const [formatBar, setFormatBar] = useState<FormatBarUi | null>(null)
  const [linkRequest, setLinkRequest] = useState(0)
  const selectingRef = useRef(false)
  const syncFormatToolbar = useCallback((view: EditorView) => {
    const frame = frameRef.current
    // 본문 안의 표에 포커스가 있으면 서지 않는다(IB-1b) — 편집기의 선택은 들어오기 전의 것이다
    const state = view.editable && !selectingRef.current && !inlineHost.focused() ? formatToolbarState(view.state) : null
    if (state === null || !frame) {
      setFormatBar((prev) => (prev === null ? prev : null))
      return
    }
    const { from, to } = view.state.selection
    const a = view.coordsAtPos(from)
    const b = view.coordsAtPos(to)
    const box = frame.getBoundingClientRect()
    const sameLine = Math.abs(a.top - b.top) < 4
    const at: FormatToolbarAt = {
      top: Math.min(a.top, b.top) - box.top,
      bottom: Math.max(a.bottom, b.bottom) - box.top,
      center: (sameLine ? (a.left + b.right) / 2 : a.left) - box.left,
    }
    const key = `${from}-${to}`
    setFormatBar((prev) =>
      prev !== null && prev.view === view && prev.key === key && prev.at.top === at.top && prev.at.center === at.center && JSON.stringify(prev.state) === JSON.stringify(state)
        ? prev
        : { key, at, state, view },
    )
  }, [inlineHost])

  // ── 연결된 데이터베이스의 원본 고르개 (27번 트랙 L-2) ────────────────

  /**
   * `/연결된 데이터베이스` — `/쿼리` 를 지우고 캐럿 아래에 원본 고르개를 연다. 캐럿이 있던 블록(`at`)을 **지금** 잡는다 — 고르는 동안
   * 포커스가 고르개에 있어도 그 자리에 넣는다(비었으면 대체 · 아니면 바로 뒤 — 하위 페이지와 같다). 닫으면 지운 `/쿼리` 는 돌아오지
   * 않는다(노션과 같다).
   */
  const openLinkPicker = useCallback(() => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame) return
    const at = containerAt(view.state.selection.$from)?.id ?? null
    const tr = view.state.tr
    const state = slashMenuState(view.state)
    if (state.active && view.state.selection.head > state.from) tr.delete(state.from, view.state.selection.head)
    view.dispatch(closeMentionMenu(closeSlashMenu(tr)))
    const caret = view.coordsAtPos(view.state.selection.head)
    const box = frame.getBoundingClientRect()
    setLinkUi({ at, top: caret.bottom - box.top + 4, left: Math.max(0, Math.min(caret.left - box.left, box.width - LINK_PICKER_WIDTH)) })
  }, [])

  /** 고르개를 닫는다 — Esc · Tab 이거나 편집기 안을 눌러 닫았으면 편집기로 포커스를 돌려준다(언어 목록과 같다). */
  const closeLinkPicker = useCallback((restoreFocus: boolean, outside?: EventTarget | null) => {
    setLinkUi(null)
    const view = viewRef.current
    if (view && (restoreFocus || (outside instanceof Node && view.dom.contains(outside)))) view.focus()
  }, [])

  // 페이지 링크 블록의 고르개(LB-1) — `/페이지 링크` 와 블록 메뉴의 "페이지 바꾸기"
  const { linkPageUi, openLinkPage, closeLinkPage, pickLinkPage } = useLinkPage({ viewRef, frameRef })

  /** 후보 — 볼 수 있는 데이터베이스의 소스(이름으로 서버가 거른다 · 목록에는 상한이 있다). 못 읽으면 null. */
  const loadLinkCandidates = useCallback(
    async (query: string): Promise<DatabaseListItem[] | null> => {
      try {
        const q = query.trim()
        const res = await fetch(`/api/workspaces/${workspaceId}/databases${q === '' ? '' : `?q=${encodeURIComponent(q)}`}`)
        if (!res.ok) return null
        return ((await res.json()).databases ?? []) as DatabaseListItem[]
      } catch {
        return null
      }
    },
    [workspaceId],
  )

  const execute = useCallback(
    (command: SlashCommand) => {
      const view = viewRef.current
      if (!view) return

      if (command.kind === 'action') {
        runSlashAction(command.action)
        return
      }
      if (command.kind === 'page' || command.kind === 'database') {
        void createRef(command.kind)
        return
      }
      if (command.kind === 'wiki') {
        void createRef('database', { template: 'wiki' })
        return
      }
      // 전체 페이지 데이터베이스(TI-1) — 링크 한 줄로 만들고 그 화면으로 간다
      if (command.kind === 'database_page') {
        void createRef('database', { page: true })
        return
      }
      // 페이지 링크(LB-1) — `/쿼리` 를 지우고 그 줄 아래에 고르개. 블록은 고른 뒤에 선다
      if (command.kind === 'block' && command.id === 'link_to_page') {
        const menuState = slashMenuState(view.state)
        const at = containerAt(view.state.selection.$from)
        if (menuState.active) view.dispatch(closeMentionMenu(closeSlashMenu(view.state.tr.delete(menuState.from, view.state.selection.head))))
        if (at !== null) openLinkPage(at.id)
        return
      }
      // 연결된 데이터베이스(L-2) — 원본을 먼저 고른다
      if (command.kind === 'linked_database') {
        openLinkPicker()
        return
      }
      // 컬럼(Phase 2 1c) — 지금 블록을 첫 컬럼으로. 컬럼 안이면 아무것도 하지 않는다(중첩 금지).
      if (command.kind === 'columns') {
        runColumnsSlashCommand(view.state, view.dispatch.bind(view), command.count)
        view.focus()
        return
      }
      // 심플 테이블(Phase 2 1d) — 빈 줄이면 그 자리를, 아니면 그 뒤에 표. 캐럿은 첫 셀.
      if (command.kind === 'table') {
        runTableSlashCommand(view.state, view.dispatch.bind(view))
        view.focus()
        return
      }
      // 블록 색(Phase 2 1e-1) — 그 블록 전체의 색. 쓴 색은 Ctrl/Cmd+Shift+H 가 다시 쓴다.
      if (command.kind === 'color') {
        runColorSlashCommand(view.state, view.dispatch.bind(view), command.color)
        rememberColor(command.color)
        view.focus()
        return
      }
      // AI 에게 묻기(AI-2) — `/쿼리` 를 지우고 그 줄에 입력창(꺼져 있어도 연다 — 까닭을 말한다). 이어 쓰기(KW-1)는 캐럿 앞의 글로 곧바로
      if (command.kind === 'ai' || command.kind === 'ai_continue') {
        const menuState = slashMenuState(view.state)
        const at = containerAt(view.state.selection.$from)
        if (menuState.active) view.dispatch(closeSlashMenu(view.state.tr.delete(menuState.from, view.state.selection.head)))
        if (command.kind === 'ai_continue') openAiEdit('continue')
        else if (at !== null) openAi(at.id, 'slash')
        return
      }
      // 동기화 블록(SB-1) — 빈 원본을 넣고 캐럿을 그 안의 문단에(동기화 블록 안이면 목록에 서지 않는다)
      if (command.kind === 'synced_block') {
        runSyncedBlockSlashCommand(view.state, view.dispatch.bind(view))
        view.focus()
        return
      }
      // AI 블록(AI-5) — 빈 AI 블록을 넣는다(만들기는 블록의 "생성"). 직접 지시는 넣은 뒤 그 지시 입력칸으로
      if (command.kind === 'ai_block') {
        const id = runAiBlockSlashCommand(view.state, view.dispatch.bind(view), command.aiKind)
        view.focus()
        if (id !== null && command.aiKind === 'custom') aiBlockFocusRef.current.add(id)
        return
      }

      // `/수식` 은 지금 블록을 수식으로 바꾼다(블록 id 그대로) — 바꾼 뒤 그 입력창을 연다(F-01-20 — 만들면 곧바로 식을 쓴다).
      // `/버튼` 도 같다 — 바꾼 뒤 설정 창을 연다(08 — 액션 없는 빈 버튼이 남지 않게 · 정본 ⑰).
      const target = command.id === EQUATION_TYPE || command.id === BUTTON_TYPE ? (containerAt(view.state.selection.$from)?.id ?? null) : null
      const ran = runSlashCommand(view.state, view.dispatch.bind(view), command, {
        isCollapsed: (id) => collapsedRef.current.has(id),
      })
      view.focus()
      if (ran && target !== null && command.id === EQUATION_TYPE) openEquationUi(target)
      if (ran && target !== null && command.id === BUTTON_TYPE) setButtonUi({ blockId: target, label: '' })
    },
    [createRef, openEquationUi, openLinkPicker, openLinkPage, openAi, openAiEdit, runSlashAction],
  )

  const { codeUi, setCodeUi, codeUiRef, codeUiCloseRef, openCodeUi, closeCodeUi, remeasureCodeUi } = useCodePanel({ viewRef, frameRef })
  const { linkCard, bindLinkHover, syncLinkHover, openLinkEdit } = useLinkHover(frameRef)

  // ── 접속자 표시(AW-1) ─────────────────────────────────────────────────
  useEffect(() => {
    const view = viewRef.current
    if (view !== null && !view.isDestroyed) setPresenceMarkers(view, peers)
  }, [peers])

  // ── 편집기 · 연결 ───────────────────────────────────────────────────

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    let disposed = false
    // 접어 둔 토글(TG-1) — 편집기를 만들기 **전에** 읽는다(첫 그림부터 접혀 있다 · `toggle-memory.ts`)
    collapsedRef.current = readCollapsed(pageId)

    const deps = createBodyEditorDeps({
      workspaceId, pageId, collabUrl, router, pushRef,
      viewRef, frameRef, connectionRef, boundDocRef, editorDepsRef, openMenuRef,
      collapsedRef, breadcrumbRef, viewerTimeZoneRef,
      pageRefTitlesRef, databaseInlineRef, pageIconsRef, pageVerifiedRef, mentionDatabasesRef, mentionLabelsRef,
      lastPresenceRef, editableRef, suggestingRef, templateRef, aiRef, aiHintRef,
      aiBlockListenersRef, aiBlockFocusRef, syncedCopyListenersRef,
      inlineHost, bookmarkMeta, gutterDeps, expandBlock, rememberCollapsed,
      setStatus, setCalloutIconUi, setButtonUi, setImageAltUi, setImageViewerUi, setLinkRequest,
      commentShortcut, openCodeUi, openEquationUi, openInlineEquationUi, openLinkEdit, openAi, openAiEdit,
    })

    // 편집기를 붙이는 일과 `#{blockId}` 보여 주기(`body-editor-bind.ts`)
    const { reveal, bind } = createBodyBinding({
      mount, deps, workspaceId, pageId, userId, router, gutterDeps, inlineHost,
      viewRef, boundDocRef, editorDepsRef, editableRef, suggestingRef, marqueeRef, selectingRef, redrawPendingRef,
      outlineChangedRef, aiBlockListenersRef,
      setSelectedBlocks, setFormatBar, syncFormatToolbar, redrawNodeViews,
      codeUiRef, setCodeUi, remeasureCodeUi, equationUiRef, setEquationUi, remeasureEquationUi,
      setSuggestionCard, lastDocRef, syncSuggestionUi, hoverSuggestion, scheduleCardClose,
      setAiUi, setAiEditUi,
      syncMenu, syncMentionMenu, setPasteRange, syncEmojiMenu, checkUnknownMentions, composingIme, fetchMentionCandidates,
      syncCommentTarget, loadThreads, bindLinkHover, syncLinkHover, checkUnknownRefs, setFindInfo,
    })

    // 성능 계측(10e-1b) — 서기 시작했다(쓸 수 있게 되기 전에 떠나면 끝나지 않은 측정으로 남는다)
    perfEditorStarted()
    void (async () => {
      const store = await openPendingEditStore()
      if (disposed) return
      const connection = await openCollabConnection({
        url: collabUrl,
        workspaceId,
        pageId,
        initialState: decodeBodyState(initialState),
        store,
        storeKey: pendingEditKey(userId, pageId),
        onChange: (snapshot) => {
          // 3초를 재는 것은 여기다 — 미확인이 풀리면 타이머를 끄고 곧바로 조용해진다.
          if (snapshot.unconfirmed && syncingTimerRef.current === null) {
            syncingTimerRef.current = setTimeout(() => setSyncing(true), SYNCING_AFTER_MS)
          } else if (!snapshot.unconfirmed && syncingTimerRef.current !== null) {
            clearTimeout(syncingTimerRef.current)
            syncingTimerRef.current = null
            setSyncing(false)
          }
          setLink({
            online: snapshot.online,
            connecting: snapshot.connecting,
            readOnly: snapshot.readOnly,
            mode: snapshot.mode,
            unconfirmed: snapshot.unconfirmed,
            reopening: snapshot.reopening,
            closed: snapshot.closed,
          })
          // 버리고 다시 연 문서 — 편집기를 그 문서로 다시 만든다.
          if (!disposed && snapshot.doc !== boundDocRef.current) bind(snapshot.doc)
        },
        // 접속자 표시(AW-1) — 다른 사람들(자기 연결 · 자기 다른 탭은 빼고 · 사람마다 하나)
        onPresence: (states, selfClientId) => setPeers(presencePeers(states, selfClientId, userId)),
        // 권한이 올랐다(PU-1) — 연결은 새로고침 없이 고칠 수 있는 연결로 다시 붙고, 서버가 그리는 것(잠금 배너 · 머리의 잠금 표시)은 다시 받는다
        onUpgraded: () => {
          if (!disposed) refreshRef.current()
        },
        // 권한이 내려갔다(PU-2) — 편집기는 바로 읽기 전용이 되고, 서버가 그리는 것(머리의 "잠김" · 잠금 배너)은 다시 받아야 선다
        onDowngraded: () => {
          if (disposed) return
          downgradeToldRef.current = true
          refreshRef.current()
        },
        onDiscarded: (discarded: DiscardedDoc) => {
          if (!discarded.unconfirmed) return
          lostEditsRef.current = true
          const text = plainTextForBlocks(readBodyYDocWithSuggestions(discarded.doc, pageId).blocks)
          setStatus({
            kind: 'error',
            message: discardedNotice(discarded.reason),
            unsaved: text,
          })
        },
      })
      if (disposed) {
        void connection.destroy()
        return
      }
      connectionRef.current = connection
      // 연결 전에 정해진 내 자리를 싣는다(AW-1)
      if (lastPresenceRef.current !== null) connection.setPresence(lastPresenceRef.current)
      bind(connection.snapshot().doc)
      checkUnknownRefs(viewRef.current!)
    })()

    // 같은 페이지 안에서 해시만 바뀌는 경우도 받는다.
    window.addEventListener('hashchange', reveal)
    // 댓글 링크로 열었다(CL-1) — 그 스레드가 붙은 블록을 고르지 않고 보이기만 한다. 굴렸으면 `preventDefault` 로 답한다
    const revealComment = (event: Event): void => {
      const { detail } = event as CustomEvent<CommentRevealDetail>
      const view = viewRef.current
      if (detail.pageId !== pageId || !view) return
      if (revealBlockCommand(detail.blockId, gutterDeps, { align: 'center', select: false })(view.state, view.dispatch.bind(view), view)) event.preventDefault()
    }
    window.addEventListener(COMMENT_REVEAL_EVENT, revealComment)
    // 페이지 메뉴의 단어 수(CN-1)가 편집기를 찾는다
    const answerView = (event: Event): void => {
      const { detail } = event as CustomEvent<BodyViewRequest>
      if (detail.pageId === pageId) detail.view = viewRef.current ?? undefined
    }
    window.addEventListener(BODY_VIEW_EVENT, answerView)

    /**
     * 에디터를 **빗나간** 파일 드롭을 삼킨다.
     *
     * 브라우저의 기본 동작은 그 파일을 여는 것이고, 그건 이 페이지를 떠나는 일이다 — 조금 빗나가게 놓았을 뿐인데 편집하던
     * 화면이 사라진다. 에디터 안쪽은 플러그인이 받아 이미지 블록으로 만든다(`image-drop.ts`).
     */
    const swallowFileDrop = (event: DragEvent): void => {
      if ([...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', swallowFileDrop)
    window.addEventListener('drop', swallowFileDrop)
    // 서식 툴바(1e-2) — 끄기를 끝낸 자리(편집기 밖에서 놓아도)에서 잰다.
    const endSelecting = (): void => {
      if (!selectingRef.current) return
      selectingRef.current = false
      if (viewRef.current) syncFormatToolbar(viewRef.current)
    }
    window.addEventListener('mouseup', endSelecting)

    return () => {
      disposed = true
      if (syncingTimerRef.current !== null) clearTimeout(syncingTimerRef.current)
      window.removeEventListener('hashchange', reveal)
      window.removeEventListener(COMMENT_REVEAL_EVENT, revealComment)
      window.removeEventListener(BODY_VIEW_EVENT, answerView)
      window.removeEventListener('dragover', swallowFileDrop)
      window.removeEventListener('drop', swallowFileDrop)
      window.removeEventListener('mouseup', endSelecting)
      void connectionRef.current?.destroy()
      connectionRef.current = null
      viewRef.current?.destroy()
      viewRef.current = null
      boundDocRef.current = null
    }
    // 마운트 시 한 번만 만든다. 서버 렌더가 다시 와도 편집기를 다시 만들지 않는다 —
    // 편집 중인 문서를 갈아끼우면 사용자가 방금 친 글이 사라진다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 여백을 끌어 블록 고르기(MQ-1 · F-01-09) — 읽기 전용에서도 고른다(복사)
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    return listenMarquee({
      frame,
      view: () => viewRef.current,
      isCollapsed: (id) => collapsedRef.current.has(id),
      onActive: (active) => {
        marqueeRef.current = active
        if (!active && viewRef.current) setSelectedBlocks(selectedBlockCount(viewRef.current.state))
      },
    })
  }, [])

  // 제목에서 Enter · ↓(HT-1 · `title-head.ts`) — 템플릿 편집 화면에는 그 상자가 없다
  useEffect(() => {
    const box = frameRef.current?.closest('[data-title-body]')
    if (!box) return
    let off: (() => void) | null = null
    let gone = false
    void import('./title-head').then(
      ({ listenTitle }) => {
        if (!gone) off = listenTitle(box, () => viewRef.current)
      },
      () => undefined,
    )
    return () => {
      gone = true
      off?.()
    }
  }, [])

  // ── 메뉴 키 조작 ────────────────────────────────────────────────────

  // useMemo 가 필요하다 — 아래 useEffect 의 의존성이라 매 렌더 새 배열이면
  // 키 핸들러가 계속 다시 붙는다.
  // 맥락(SB-1) — 캐럿 자리에 둘 수 없는 블록을 만드는 명령은 서지 않는다(동기화 블록 안). 자리가 바뀌면 메뉴가 닫히므로 쿼리만 본다.
  const commandsFor = useCallback(
    (query: string) => {
      const view = viewRef.current
      const off = view ? new Set(unavailableIn(view.state)) : new Set<string>()
      // 이어 쓰기(KW-1)는 AI 를 쓸 수 있고 제안 모드가 아닐 때만 선다
      if (aiRef.current.state !== 'ready' || suggestingRef.current) off.add('ai_continue')
      return filterSlashCommands(query, view ? excludedAt(view.state.selection.$from) : undefined, off)
    },
    [unavailableIn],
  )
  const items = useMemo(() => (menu.open ? commandsFor(menu.query) : []), [menu.open, menu.query, commandsFor])

  useEffect(() => {
    // 목록이 비면(할 수 없는 동작만 맞는 쿼리 — SA-1) 키를 가로채지 않는다
    if (!menu.open || items.length === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      // 편집기 자체가 포커스를 가진 키만 — 다른 입력칸(편집기 밖의 코드 언어 목록 · 캡션 · 검색, 편집기 안의 이미지 주소칸 · 8a-2)의
      // ↑↓ · Enter 를 가로채면 그 Enter 가 다른 블록에 슬래시 명령을 실행한다(8a-2 조사 · 설계 비평). 편집기에 포커스가 있으면 키의
      // 대상은 편집 호스트(`view.dom`) 자신이다.
      if (event.target !== viewRef.current?.dom) return
      // IME 조합 중에는 메뉴가 키를 가로채지 않는다 — 한글 입력이 깨진다.
      if (event.isComposing) return
      // 친 글자를 아직 그리지 못했으면 보이는 줄은 앞 말의 것이다 — 지금 친 말로 다시 거른다(FX-37). 맞는 명령이 없으면 키는 글이다
      const now = slashMenuState(viewRef.current.state)
      const drawn = now.query === menu.query
      const rows = drawn ? items : commandsFor(now.query)
      if (!now.active || rows.length === 0) return
      // ★ 메뉴가 먹은 키는 에디터까지 가면 안 된다. `preventDefault()` 는
      //   브라우저 기본 동작만 막을 뿐 ProseMirror 의 `handleKeyDown` 은 그대로
      //   돌아서, Enter 로 항목을 고르면 그 직후 블록이 한 번 더 쪼개졌다.
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
        event.stopPropagation()
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMenu((m) => ({ ...m, index: (m.index + 1) % Math.max(items.length, 1) }))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMenu((m) => ({ ...m, index: (m.index - 1 + items.length) % Math.max(items.length, 1) }))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        const command = rows[drawn ? menu.index : 0]
        if (command) execute(command)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        const view = viewRef.current
        if (view) view.dispatch(closeSlashMenu(view.state.tr))
      }
    }
    // capture 로 잡아야 ProseMirror 의 keymap 보다 먼저 본다.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [menu.open, menu.query, menu.index, items, commandsFor, execute])

  // `:` 메뉴의 후보 — 쿼리가 한 글자 이상일 때만(정본 ⑧). 목록이 로컬이라 곧바로 찾는다.
  const emojiFor = useCallback(
    (query: string) => (query === '' || emojiList === null ? [] : searchCustomEmoji(emojiList, query).slice(0, EMOJI_MENU_LIMIT)),
    [emojiList],
  )
  const emojiCandidates = useMemo(() => (emojiUi.open ? emojiFor(emojiUi.query) : []), [emojiUi.open, emojiUi.query, emojiFor])
  const emojiPopup = emojiCandidates.length > 0

  // 편집기 위의 목록 메뉴(10d-3 · F-12-13) — 포커스는 편집기에 남으므로 편집기 루트가 열린 목록과 지금 항목을 가리킨다(`combobox-a11y.ts`).
  // 같은 값이면 보내지 않는다 — 보낸 트랜잭션이 메뉴를 다시 맞춰도 같은 값으로 멈춘다.
  const slashListOpen = menu.open && items.length > 0
  const emojiListOpen = emojiUi.open && emojiPopup
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const target = comboboxTarget({
      slash: { open: slashListOpen, index: menu.index, count: items.length },
      mention: { open: mentionUi.open, index: mentionUi.index, count: mentionRows.length },
      emoji: { open: emojiListOpen, index: emojiUi.index, count: emojiCandidates.length },
    })
    if (sameTarget(comboboxStateOf(view.state), target)) return
    view.dispatch(setComboboxTarget(view.state.tr, target))
  }, [slashListOpen, menu.index, items.length, mentionUi.open, mentionUi.index, mentionRows.length, emojiListOpen, emojiUi.index, emojiCandidates.length])

  // `:` 메뉴의 키 조작 — 후보가 보일 때만 화살표 · Enter · Tab · Esc 를 먹는다(0건이면 Enter 는 줄바꿈 그대로 · 정본 ⑧). 닫는 `:` 는
  // 여기서 잡지 않는다 — 글자가 들어온 뒤 트랜잭션에서 본다(`syncEmojiMenu` · keydown 없이 들어오는 입력도 있다).
  useEffect(() => {
    if (!emojiUi.open || !emojiPopup) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target !== viewRef.current?.dom) return
      if (event.isComposing) return
      // 슬래시 메뉴와 같다(FX-37)
      const now = emojiMenuState(viewRef.current.state)
      const drawn = now.query === emojiUi.query
      const rows = drawn ? emojiCandidates : emojiFor(now.query)
      if (!now.active || rows.length === 0) return
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) event.stopPropagation()
      const count = emojiCandidates.length
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setEmojiUi((m) => ({ ...m, index: (m.index + 1) % count }))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setEmojiUi((m) => ({ ...m, index: (m.index - 1 + count) % count }))
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const entry = rows[drawn ? Math.min(emojiUi.index, count - 1) : 0]
        if (entry) pickEmoji(entry)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        const view = viewRef.current
        // Esc 는 친 글자(`:par`)를 남긴 채 닫는다(`@` 메뉴와 같다).
        if (view) view.dispatch(closeEmojiMenu(view.state.tr))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [emojiUi.open, emojiUi.query, emojiUi.index, emojiCandidates, emojiFor, emojiPopup, pickEmoji, setEmojiUi])

  // ── 렌더 ────────────────────────────────────────────────────────────

  const banner = (() => {
    if (link.closed === 'not_found') return '이 페이지에 접근할 수 없습니다. 권한이 바뀌었거나 페이지가 지워졌습니다.'
    if (link.closed === 'login') return '로그인이 풀렸습니다. 다시 로그인하면 이어서 편집할 수 있습니다.'
    if (link.closed === 'misconfigured') return '협업 서버에 연결할 수 없습니다. 설정을 확인해 주세요.'
    if (link.reopening) return '다른 곳의 변경과 맞추는 중입니다. 잠시 편집할 수 없습니다.'
    if (locked) return '잠긴 페이지입니다 — 잠금을 풀어야 고칠 수 있습니다.'
    // 열어 둔 사이에 권한이 줄었거나 누가 잠갔다 — 서버가 연결을 읽기 전용으로 다시 열었다. 풀리거나 권한이 돌아오면 서버가 그 연결을
    // 다시 닫고(`upgraded`) 연결이 같은 문서로 다시 붙어 고칠 수 있게 된다(PU-1 — 새로고침이 없다).
    if (suggestOnly) return '코멘트 권한이라 제안만 할 수 있습니다 — 고친 내용은 제안으로 남고, 편집할 수 있는 사람이 수락합니다.'
    if (canEdit && link.readOnly === true) return '이 페이지를 고칠 수 없게 되어 읽기 전용입니다 — 권한이 바뀌었거나 페이지가 잠겼습니다.'
    if (!canEdit) return '읽기 전용입니다 — 이 페이지를 고칠 권한이 없습니다.'
    // 첫 연결을 기다리는 동안은 끊긴 것이 아니다 — 열 때마다 배너가 섰다 사라지며 본문이 뛰지 않게(`collab-connection.ts` 머리말).
    if (!link.online && !link.connecting) return '오프라인입니다. 계속 편집할 수 있고, 변경 사항은 연결이 돌아오면 저장됩니다.'
    return null
  })()

  return (
    // `data-online` — 협업 서버와 이어졌는가. 화면 검사가 "붙은 뒤"를 기다리는 표지다(배너는 첫 연결 동안 서지 않으므로 표지가 못 된다).
    <section aria-label="본문" className="relative" data-online={link.online}>
      {/* 페이지 안 찾기(10b · F-07-05) — Ctrl/Cmd+F 로 연다 */}
      {findOpen && (
        <FindBar
          inputRef={findInputRef}
          viewRef={viewRef}
          query={findQuery}
          counter={findInfo.counter}
          empty={findInfo.empty}
          canReplace={editable}
          suggesting={suggesting}
          onQuery={onFindQuery}
          onStep={onFindStep}
          onReveal={revealFindMatch}
          onClose={closeFind}
        />
      )}
      {/*
        F-12-16 의 `Offline` 배너와 닫힘 안내. **편집을 막지 않는다** — 정본: *"저장 실패 시 편집 차단이 아니라 경고 유지"*.
        친 글은 보존본에 쌓이고 연결이 돌아오면 나간다. 다시 여는 중 · 읽기 전용 · 닫힘일 때만 편집기가 잠긴다.
      */}
      {banner && (
        <p
          role="status"
          className="mb-3 rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        >
          {banner}
        </p>
      )}

      {status.kind === 'error' && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 text-sm text-danger">
          <span>{status.message}</span>
          {status.unsaved !== undefined && (
            <>
              {/*
                정본 F-12-16: *"조용히 버리면 데이터 손실 신고가 된다"* — 못 보낸 내용을 **볼 수 있어야** 한다.
                서버가 거부한 편집은 다시 보낼 길이 없으므로, 사용자가 자기 글을 복사해 갈 길이 유일한 탈출구다.
              */}
              <button
                type="button"
                onClick={() => setShowUnsaved((v) => !v)}
                className="rounded border border-red-300 px-2 py-1 text-xs dark:border-red-800"
              >
                {showUnsaved ? '내용 숨기기' : '저장하지 못한 내용 보기'}
              </button>
              {showUnsaved && (
                <textarea
                  readOnly
                  aria-label="저장하지 못한 내용"
                  value={status.unsaved}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-40 w-full rounded border border-red-200 bg-white p-2 font-mono text-xs text-neutral-800 dark:border-red-900 dark:bg-neutral-950 dark:text-neutral-200"
                />
              )}
            </>
          )}
        </div>
      )}

      {status.kind === 'notice' && (
        <p role="status" className="mb-3 break-all text-sm text-neutral-500">
          {status.message}
        </p>
      )}

      {/*
        프레임: 왼쪽으로 4rem 넓혀 핸들(블록 왼쪽 58px — 디자인-4b)이 들어갈 여백을 hover 영역에 포함시킨다.
        -ml-16 과 pl-16 이 상쇄하므로 에디터의 위치는 그대로다 — 슬래시 메뉴는
        섹션 기준 좌표를 쓰므로 영향이 없다.
      */}
      <div ref={frameRef} className="relative -ml-16 pl-16">
        <div ref={mountRef} />
        <InlineDatabases host={inlineHost} workspaceId={workspaceId} suggesting={suggesting} peekPageId={peekRows ? pageId : null} />
        <BlockGutter
          viewRef={viewRef}
          frameRef={frameRef}
          deps={gutterDeps}
          collapseBlock={collapseBlock}
          workspaceId={workspaceId}
          pageId={pageId}
          openMenuRef={openMenuRef}
          onNotice={(message) => setStatus({ kind: 'notice', message })}
          onCodeMenu={openCodeUi}
          onLinkPage={openLinkPage}
          onTableToDatabase={(blockId) => void convertTableToDatabase(blockId)}
          moveBlocks={{
            suggesting,
            online: link.online,
            open: (blockIds) => setMoveUi({ key: Date.now(), blockIds }),
            turnIntoPage: (blockIds) => setMoveUi({ key: Date.now(), blockIds, turnIntoPage: true }),
          }}
          inlineHost={inlineHost}
          databaseShape={databaseShape}
          bookmarkMeta={bookmarkMeta}
          onComment={canComment ? openBlockComposer : undefined}
        />
        {blockMarks.length > 0 && <BlockCommentMarks frameRef={frameRef} marks={blockMarks} onOpen={(id) => openCommentThread(pageId, id)} />}

        {moveUi?.turnIntoPage && (
          <TurnIntoPageFlowLazy
            key={moveUi.key}
            workspaceId={workspaceId}
            pageId={pageId}
            blockIds={moveUi.blockIds}
            confirm={confirmEdits}
            onDone={(pages) => {
              // 참조가 동기화로 먼저 와 있을 수 있다 — 제목을 맵에 넣고 다시 그린다(하위 페이지 만들기와 같다). 사이드바는 서버 렌더다
              for (const p of pages) pageRefTitlesRef.current.set(p.pageId, p.title)
              redrawNodeViews()
              router.refresh()
              // 바뀐 블록이 사라지며 선택이 본문 끝으로 밀린다 — 첫 새 페이지의 줄을 고르고 거기로 간다
              if (pages[0] !== undefined) void selectArrivedRef(pages[0].pageId)
            }}
            focusEditor={() => viewRef.current?.focus()}
            onClose={(restoreFocus) => {
              setMoveUi(null)
              if (restoreFocus) viewRef.current?.focus()
            }}
          />
        )}

        {moveUi !== null && !moveUi.turnIntoPage && (
          <MoveBlocksFlowLazy
            key={moveUi.key}
            workspaceId={workspaceId}
            pageId={pageId}
            blockIds={moveUi.blockIds}
            confirm={confirmEdits}
            focusEditor={() => viewRef.current?.focus()}
            onClose={(restoreFocus) => {
              setMoveUi(null)
              if (restoreFocus) viewRef.current?.focus()
            }}
          />
        )}

        {/* 표의 손잡이(Phase 2 1d-2) — 행 · 열 넣기 · 지우기 · 끝에 더하기. 읽기 전용이면 그리지 않는다(컴포넌트가 본다). */}
        <TableControls viewRef={viewRef} frameRef={frameRef} deps={gutterDeps} />

        {outline && <FloatingOutlineLazy pageId={pageId} viewRef={viewRef} depsRef={editorDepsRef} changedRef={outlineChangedRef} />}

        <FormatBarLayer
          formatBar={formatBar}
          editable={editable}
          linkRequest={linkRequest}
          viewRef={viewRef}
          openInlineEquationUi={openInlineEquationUi}
          suggesting={suggesting}
          openAiEdit={openAiEdit}
          canComment={canComment}
          commentTarget={commentTarget}
          composing={composing}
          openComposer={openComposer}
        />
        <AiBarLayers
          aiEditOpen={aiEditOpen}
          aiEditUi={aiEditUi}
          aiOpen={aiOpen}
          aiUi={aiUi}
          workspaceId={workspaceId}
          pageId={pageId}
          ai={ai}
          closeAiEdit={closeAiEdit}
          closeAi={closeAi}
        />
        <LinkLayers
          editable={editable}
          workspaceId={workspaceId}
          linkUi={linkUi}
          loadLinkCandidates={loadLinkCandidates}
          closeLinkPicker={closeLinkPicker}
          createRef={createRef}
          linkPageUi={linkPageUi}
          pickLinkPage={pickLinkPage}
          closeLinkPage={closeLinkPage}
          linkCard={linkCard}
        />
        <BlockSettingLayers
          editable={editable}
          viewRef={viewRef}
          workspaceId={workspaceId}
          pageId={pageId}
          codeUi={codeUi}
          closeCodeUi={closeCodeUi}
          codeUiCloseRef={codeUiCloseRef}
          imageAltUi={imageAltUi}
          setImageAltUi={setImageAltUi}
          imageViewerUi={imageViewerUi}
          setImageViewerUi={setImageViewerUi}
          calloutIconUi={calloutIconUi}
          applyCalloutIcon={applyCalloutIcon}
          closeCalloutIcon={closeCalloutIcon}
          buttonUi={buttonUi}
          setButtonUi={setButtonUi}
          equationUi={equationUi}
          closeEquationUi={closeEquationUi}
          equationCloseRef={equationCloseRef}
        />
        <SuggestionCardLayer
          suggestionCard={suggestionCard}
          viewRef={viewRef}
          workspaceId={workspaceId}
          pageId={pageId}
          editable={editable}
          suggestOnly={suggestOnly}
          holdSuggestionCard={holdSuggestionCard}
          closeSuggestionCard={closeSuggestionCard}
          showSuggestionError={showSuggestionError}
        />
      </div>
      {/* 페이지의 "제안" 목록(SG-3) — 메뉴의 "제안 n개" · 제안 모드 표시가 연다 */}
      {suggestionPanel && viewRef.current !== null && (
        <SuggestionPanelLazy
          view={viewRef.current}
          workspaceId={workspaceId}
          pageId={pageId}
          docVersion={suggestionDocVersion}
          canResolve={editable && !suggestOnly}
          onClose={closeSuggestionPanel}
          onError={showSuggestionError}
        />
      )}

      {/*
        고른 글자에 코멘트 — F-05-07. 서식 툴바가 서 있으면 그 안에 있다(FX-30 — 여기에 또 띄우면 툴바가 덮는다). 이 단추는 코멘트만 달 수
        있는 사람의 것이다. 캐럿 위치 기준은 슬래시 메뉴와 같은 셈이다(`view.dom` 기준 좌표).
        `onMouseDown` 을 막는 이유: 버튼을 누르는 순간 선택이 풀리면 앵커를 만들 자리를 잃는다.
      */}
      {canComment && commentTarget !== null && composing === null && !(formatBar !== null && editable) && (
        <button
          type="button"
          data-testid="comment-selection"
          onMouseDown={(e) => e.preventDefault()}
          onClick={openComposer}
          style={{ left: commentTarget.left, top: Math.max(commentTarget.top - 34, 0) }}
          className="absolute z-10 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs shadow dark:border-neutral-700 dark:bg-neutral-900"
        >
          코멘트 달기
        </button>
      )}

      {composing !== null && (
        <CommentComposer workspaceId={workspaceId} composing={composing} draft={commentDraft} onDraft={setCommentDraft} onSubmit={(runs, fileIds) => void submitComment(runs, fileIds)} onCancel={() => setComposing(null)} />
      )}

      {mentionUi.open && (
        <MentionMenuListLazy ui={mentionUi} rows={mentionRows} busy={mentionBusy} onPick={pickMention} onHover={(index) => setMentionUi((m) => ({ ...m, index }))} />
      )}

      {pasteRange !== null && PasteUrlMenu !== null && viewRef.current !== null && (
        <PasteUrlMenu view={viewRef.current} range={pasteRange} workspaceId={workspaceId} env={PASTE_URL_ENV} />
      )}

      {emojiUi.open && emojiPopup && (
        <EmojiMenuPopup workspaceId={workspaceId} emojiUi={emojiUi} emojiCandidates={emojiCandidates} pickEmoji={pickEmoji} setEmojiUi={setEmojiUi} />
      )}

      {menu.open && items.length > 0 && <SlashMenuPopup menu={menu} items={items} execute={execute} setMenu={setMenu} />}

      {/*
        F-12-12: "블록 선택 모드에는 시각적 하이라이트뿐 아니라 aria-selected 와
        라이브 리전 안내가 필요하다." aria-selected 는 데코레이션이 달고,
        개수 안내가 여기다 — 하이라이트는 보이지 않는 사용자에게 아무 것도 알리지 않는다.
      */}
      <p role="status" aria-live="polite" className="sr-only">
        {selectedBlocks > 0 ? `블록 ${selectedBlocks}개 선택됨` : ''}
      </p>

      {/*
        정본 F-05-04: **기본 무표시.** 잘 되는 것은 조용해야 한다 — 1초마다
        깜빡이는 "저장됨"은 정보가 아니라 소음이고, 진짜 문제가 그 안에 묻힌다.
        서버가 3초 넘게 확인하지 않았을 때만 말한다.
      */}
      <p role="status" aria-live="polite" className="mt-2 h-4 text-xs text-neutral-400">
        {syncing ? '동기화 중…' : ''}
      </p>
      {/* 접속자 줄(AW-1) — 상단 바의 자리(`findPresenceSlot`)에 그린다. 누르면 그 사람이 있는 블록으로. */}
      {presenceSlot !== null &&
        createPortal(
          <PresenceStack
            peers={peers}
            onJump={(peer) => {
              if (peer.blockId === null) return
              frameRef.current?.querySelector(`.blk-editor [data-block-id="${peer.blockId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }}
          />,
          presenceSlot,
        )}
    </section>
  )
}
