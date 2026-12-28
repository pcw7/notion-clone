'use client'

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

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import type * as Y from 'yjs'

import { textRun } from '@/lib/contracts/rich-text'
import { asString } from '@/lib/editor/attr-read'
import { blockIdFromHash, revealBlockCommand } from '@/lib/editor/block-menu'
import { plainTextForBlocks } from '@/lib/editor/block-clipboard'
import { BlockSelection, selectedBlockCount } from '@/lib/editor/block-selection'
import { codeBlockInfo, separateUndoStep, setCodeCaptionCommand, setCodeLanguageCommand, type CodeBlockInfo } from '@/lib/editor/code-block'
import { equationBlockInfo, setEquationExpressionCommand } from '@/lib/editor/equation-block'
import {
  findInlineEquation,
  insertInlineEquationCommand,
  removeEmptyInlineEquationCommand,
  setInlineEquationCommand,
  type InlineEquationRef,
} from '@/lib/editor/inline-equation'
import { formatToolbarState, type FormatToolbarState } from '@/lib/editor/format-toolbar'
import { EQUATION_TYPE } from '@/lib/block/equation'
import { syncReadOnlyTabStops } from '@/lib/editor/node-views'
import { setBreadcrumbTrail } from '@/lib/editor/breadcrumb-plugin'
import { sameTrail, type BreadcrumbTrail } from '@/lib/block/breadcrumb'
import type { CommandDeps } from '@/lib/editor/commands'
import { createEditor, type EditorDeps } from '@/lib/editor/create-editor'
import { createNodeViews } from '@/lib/editor/node-views'
import { createInlineDatabaseHost } from '@/lib/editor/inline-database-host'
import { InlineDatabases } from './inline-databases'
import { containerAt, findContainerById } from '@/lib/editor/pm-blocks'
import { isRefNodeName } from '@/lib/editor/schema'
import { INLINE_PREVIEW_ROWS, inlinePreviewSource } from '@/lib/database/inline-preview'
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
import { copyKeyHandler, createCopyEditorState, watchSyncedGroup } from '@/lib/editor/synced-copy-binding'
import { createCollabEditorState } from '@/lib/collab/collab-editor'
import { discardedNotice, memoryPendingEditStore, openCollabConnection, type CollabConnection, type CollabSnapshot, type DiscardedDoc } from '@/lib/collab/collab-connection'
import { decodeBodyState } from '@/lib/collab/collab-protocol'
import { openPendingEditStore, pendingEditKey } from '@/lib/collab/pending-store'
import { BODY_FRAGMENT, readBodyYDocWithSuggestions } from '@/lib/collab/ydoc'
import { acceptAnchor, textRangeAnchor } from '@/lib/comment/anchor'
import { commentHighlightPlugin, setCommentThreads, type AnchoredThread } from '@/lib/comment/highlight'
import { uploadFileOf, uploadImageFile } from '@/lib/file/upload-client'
import { fileMetaOfResponse, fileMetaSource } from '@/lib/editor/file-meta'
import { bookmarkMetaOfResponse, bookmarkMetaSource } from '@/lib/editor/bookmark-meta'
import { presencePeers, sameLocalPresence, type LocalPresence, type PresencePeer } from '@/lib/collab/presence'
import { setPresenceMarkers } from '@/lib/editor/presence-plugin'
import { PresenceStack } from './presence-stack'
import { customEmojiImagePath, DATABASE_GLYPH, type PageIcon } from '@/lib/block/page-icon'
import { searchCustomEmoji } from '@/lib/emoji/custom-emoji-rules'
import { closeEmojiMenu, emojiMenuState, insertCustomEmoji, replaceColonEmoji } from '@/lib/editor/emoji-menu'
import type { FormatToolbarAt } from './format-toolbar'
import type { DatabaseListItem } from '@/lib/database/database'
import type { AiEntry } from '@/lib/ai/usage'
import {
  AiAskBarLazy,
  AiEditBarLazy,
  BlockGutterLazy as BlockGutter,
  ButtonBlockSettingsLazy,
  CodeCaptionEditorLazy,
  CodeLanguageMenuLazy,
  FloatingOutlineLazy,
  EmojiPickerLazy,
  EquationEditorLazy,
  FindBarLazy as FindBar,
  FormatToolbarLazy as FormatToolbar,
  ImageAltDialogLazy,
  EditorImageViewerLazy,
  LinkedDatabasePickerLazy,
  MoveBlocksFlowLazy,
  TurnIntoPageFlowLazy,
  prefetchEditorPopups,
  SuggestionCardLazy,
  SuggestionPanelLazy,
  TableControlsLazy as TableControls,
} from './body-popups-lazy'
import { countSuggestions, suggestionsAtCaret, suggestionSpansAt, type CardSuggestion, type SuggestionCardAt } from './suggestion-trigger'
import { loadEmojiCatalog } from './emoji-catalog-loader'
import { randomEmoji } from '@/lib/emoji/catalog'
import { calloutIconAt, setCalloutIconCommand } from '@/lib/editor/callout-block'
import { imageBlockInfo, imageCaptionInfo, setImageAltCommand, setImageCaptionCommand } from '@/lib/editor/image-block'
import {
  audioCaptionInfo,
  bookmarkCaptionInfo,
  embedCaptionInfo,
  fileCaptionInfo,
  pdfCaptionInfo,
  setAudioCaptionCommand,
  setBookmarkCaptionCommand,
  setEmbedCaptionCommand,
  setFileCaptionCommand,
  setPdfCaptionCommand,
  setVideoCaptionCommand,
  videoCaptionInfo,
} from '@/lib/editor/file-block-commands'
import type { ImageAlt } from '@/lib/block/image'
import { perfEditorReady, perfEditorStarted } from '@/lib/perf/perf-signals'
import { BUTTON_TYPE } from '@/lib/block/button'
import { buttonBlockInfo, setButtonLabelCommand } from '@/lib/editor/button-block'
import { runColumnsSlashCommand } from '@/lib/editor/columns'
import { runTableSlashCommand } from '@/lib/editor/table'
import { runColorSlashCommand } from '@/lib/editor/block-color'
import { rememberColor } from '@/lib/editor/last-color'
import { COMMENT_REVEAL_EVENT, openCommentThread, openCommentThreadsAt, type CommentRevealDetail } from './comment-events'
import { BODY_VIEW_EVENT, type BodyViewRequest } from './word-count-events'
import { ownsPageKeys } from './page-keys'
import { listenMarquee } from './marquee-listen'
import { PageIconView } from '../page-icon-view'
import { mergeRefLabels } from '@/lib/editor/ref-labels'
import { PAGE_TRAIL_EVENT, TREE_CHANGED_EVENT } from '../tree-live-events'
import { PersonAvatar } from '@/app/person-avatar'
import { customEmojiIdOf, groupMemberCountLabel, type EmojiLabel } from '@/lib/editor/mention-label'
import { dateMentionCandidates, reminderMentionCandidates } from '@/lib/editor/date-mention-candidates'
import { browserTimeZone, localDateString } from '@/lib/editor/date-mention'
import { closeMentionMenu, insertMention, mentionMenuState, type MentionPick } from '@/lib/editor/mention-menu'
import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'
import { collapsedAncestorsAt, findCounter, findStateOf, setFindQuery, stepFind } from '@/lib/editor/find-in-page'
import { presentIds, readCollapsed, writeCollapsed } from '@/lib/editor/toggle-memory'
import { MENU_IDS, comboboxKey, comboboxStateOf, comboboxTarget, sameTarget, setComboboxTarget } from '@/lib/editor/combobox-a11y'
import { pasteUrlKey, pasteUrlState, type PasteUrlRange } from '@/lib/editor/paste-url'
import { MENTION_NODE } from '@/lib/editor/schema'
import { setSuggestionMode, suggestingAuthor } from '@/lib/editor/suggestion-mode'
import { replaceHash } from '@/lib/nav/replace-hash'
import {
  isSuggesting,
  isSuggestionPanelOpen,
  setSuggestOnly,
  notSuggesting,
  setSuggestionCount,
  setSuggestionPanelOpen,
  subscribeSuggestionMode,
} from './suggestion-mode-store'

/** 동기화 블록 사본의 묶기(SB-2 · SB-3) — 이 편집기가 이미 가진 y-prosemirror · 편집 규칙으로 사본의 지연 구현에 넘긴다(`synced-block-view.ts` `CopyBinding`). */
const SYNCED_COPY_BINDING = { createCopyEditorState, watchSyncedGroup, copyKeyHandler, EditorView }

/** 이 시간 넘게 서버가 확인하지 않으면 "동기화 중…"을 보여 준다 — 그 전에는 무표시다(F-05-04). */
const SYNCING_AFTER_MS = 3000
/** 하위 페이지를 만들기 전에 `/쿼리` 지우기가 서버에 쌓이기를 기다리는 한도. */
const CONFIRM_TIMEOUT_MS = 10_000
/** 서버가 넣은 참조가 동기화로 도착하기를 기다리는 한도 — 도착하면 그 블록을 고른다. */
const REF_ARRIVAL_TIMEOUT_MS = 5000
/** 화면 위에서 이만큼은 위쪽 막대가 가린다 — 고른 줄이 그 안이면 가운데로 굴린다. */
const TOPBAR_CLEARANCE = 80
/** 제안 마크에서 마우스가 떠난 뒤 카드를 접기까지(SG-3) — 카드로 옮겨 가는 길. */
const SUGGESTION_CARD_CLOSE_MS = 250
/** 문서가 바뀐 뒤 제안을 세기까지 — 치는 동안 글자마다 문서를 훑지 않는다. */
const SUGGESTION_COUNT_MS = 200

/** 같은 카드인가 — 같은 제안들 · 같은 자리 · 같은 길. 같으면 다시 그리지 않는다. */
function sameCard(a: SuggestionCardAt | null, b: SuggestionCardAt): boolean {
  const sids = (items: readonly CardSuggestion[]) => items.map((i) => `${i.kind}:${i.sid}`).join(',')
  return a !== null && a.via === b.via && a.top === b.top && a.left === b.left && sids(a.items) === sids(b.items)
}

type Status =
  | { kind: 'idle' }
  /** 오류가 아닌 안내 — 블록 링크를 복사했다 같은 것. */
  | { kind: 'notice'; message: string }
  /** `unsaved` 는 서버가 받지 못해 버린 편집의 평문이다(F-12-16 "내용 보기"). */
  | { kind: 'error'; message: string; unsaved?: string }

type MenuUi = { open: boolean; query: string; index: number; left: number; top: number }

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

type MentionCandidate = { kind: 'user' | 'page' | 'group'; id: string; label: string; icon: PageIcon | null; avatarUrl?: string | null; memberCount?: number; database?: true }
/** `@` 메뉴의 한 줄 — 사람 · 페이지(서버가 준 후보) 또는 날짜(RM-1 · 친 글에서 그 자리에서 읽은 것 · `id` 는 `start`). */
type MentionRow = MentionCandidate | { kind: 'date'; id: string; label: string; start: string; remind?: boolean }

/**
 * 맵에 서버가 준 아이콘을 넣는다(8c-2) — `asked` 의 id 는 먼저 지운다. 서버는 **볼 수 있고 아이콘이 있는 것만** 주므로, 그사이 아이콘을
 * 지웠거나 볼 수 없게 된 페이지의 옛 아이콘이 남지 않게 한다.
 */
function mergePageIcons(map: Map<string, PageIcon>, asked: Iterable<string>, icons: Readonly<Record<string, PageIcon>> | undefined): void {
  for (const id of asked) map.delete(id)
  for (const [id, icon] of Object.entries(icons ?? {})) map.set(id, icon)
}

type MentionUi = { open: boolean; query: string; index: number; left: number; top: number }

const CLOSED_MENTION: MentionUi = { open: false, query: '', index: 0, left: 0, top: 0 }

// 주소를 붙여넣은 뒤의 메뉴(EM-2) — 판은 붙여넣은 때만 받는다(번들 예산). 열린 범위는 플러그인이 쥔다.
type PasteUrlMenuProps = { view: EditorView; range: PasteUrlRange; workspaceId: string; env: { key: typeof pasteUrlKey; comboboxKey: typeof comboboxKey; separate: (state: EditorState) => void } }
const PASTE_URL_ENV = { key: pasteUrlKey, comboboxKey, separate: separateUndoStep }
const loadPasteUrlMenu = () => import('./paste-url-menu')

/** `:` 커스텀 이모지 메뉴(7c-3b) — 자리 · 쿼리 · 고른 줄. 후보는 이모지 목록에서 곧바로 찾는다(`searchCustomEmoji`). */
type EmojiUi = { open: boolean; query: string; index: number; left: number; top: number }

const CLOSED_EMOJI: EmojiUi = { open: false, query: '', index: 0, left: 0, top: 0 }

/** `:` 메뉴가 보일 후보의 수 — 정본 §3.4 [보강] 커스텀 이모지 ⑧. */
const EMOJI_MENU_LIMIT = 8

type ListedEmoji = { readonly id: string; readonly name: string }

/** 07 F-07-08: "debounce(~150ms)". 한글은 한 글자가 곧 한 음절이라 짧은 쪽을 고른다. */
const MENTION_DEBOUNCE_MS = 150

/** 본문에 있는 멘션 노드의 대상 id — 이름 맵에 없는 것을 찾을 때. 커스텀 이모지(7c-3a)도 같은 노드다. */
function mentionIdsIn(view: EditorView): { users: string[]; pages: string[]; groups: string[]; emoji: string[] } {
  const users: string[] = []
  const pages: string[] = []
  const groups: string[] = []
  const emoji: string[] = []
  view.state.doc.descendants((node) => {
    if (node.type.name !== MENTION_NODE) return true
    const m = node.attrs.mention as { type?: unknown; user?: { id?: unknown }; page?: { id?: unknown }; group?: { id?: unknown } } | null
    const emojiId = customEmojiIdOf(node.attrs.mention)
    if (emojiId !== null) emoji.push(emojiId)
    else if (m?.type === 'user' && typeof m.user?.id === 'string') users.push(m.user.id)
    else if (m?.type === 'page' && typeof m.page?.id === 'string') pages.push(m.page.id)
    else if (m?.type === 'group' && typeof m.group?.id === 'string') groups.push(m.group.id)
    return false
  })
  return { users, pages, groups, emoji }
}

/**
 * 미디어 블록의 캡션 — 이미지(10n-62) · 파일(F-1b) · 비디오(F-2) · 오디오(AU-1) · 북마크(F-3) · 임베드(EM-1). 모두 코드 캡션의 입력칸을 쓰고 다른
 * 것은 이 셋뿐이다: 이름 · 읽기와 쓰기 · 입력칸이 설 자리(`anchor` 바로 아래, 같은 폭). 보이는 캡션은 `.blk-<이름>-caption` 이고, 있으면
 * 입력칸이 그 글자를 다 가린다.
 */
const BLOCK_CAPTIONS = {
  image_caption: { label: '이미지 캡션', info: imageCaptionInfo, save: setImageCaptionCommand, anchor: 'img', shown: '.blk-image-caption' },
  file_caption: { label: '파일 캡션', info: fileCaptionInfo, save: setFileCaptionCommand, anchor: '.blk-file-card', shown: '.blk-file-caption' },
  video_caption: { label: '비디오 캡션', info: videoCaptionInfo, save: setVideoCaptionCommand, anchor: '.blk-video-frame', shown: '.blk-video-caption' },
  audio_caption: { label: '오디오 캡션', info: audioCaptionInfo, save: setAudioCaptionCommand, anchor: '.blk-audio-player', shown: '.blk-audio-caption' },
  pdf_caption: { label: 'PDF 캡션', info: pdfCaptionInfo, save: setPdfCaptionCommand, anchor: '.blk-pdf-stage', shown: '.blk-pdf-caption' },
  bookmark_caption: { label: '북마크 캡션', info: bookmarkCaptionInfo, save: setBookmarkCaptionCommand, anchor: '.blk-bookmark-card', shown: '.blk-bookmark-caption' },
  embed_caption: { label: '임베드 캡션', info: embedCaptionInfo, save: setEmbedCaptionCommand, anchor: '.blk-embed-stage', shown: '.blk-embed-caption' },
} as const
type BlockCaptionKind = keyof typeof BLOCK_CAPTIONS

/** 그 종류가 미디어 블록의 캡션이면 그 줄 · 코드 블록의 것이면 null. */
const blockCaptionOf = (kind: CodeUi['kind']) => (kind === 'language' || kind === 'caption' ? null : BLOCK_CAPTIONS[kind])

/**
 * 코드 블록의 오버레이(8a-2) — 언어 목록 · 캡션 입력. **편집기 밖**(프레임 안)에 그린다(`code-language-menu.tsx` 머리말). 블록은
 * id 로 들고, 쓸 때마다 지금 문서에서 다시 찾는다 — 편집기가 다시 만들어져도(`bind()`) 붙잡은 위치가 낡지 않게. 여는 순간의 값
 * (언어 · 캡션)을 함께 담는다 — 그리면서 ref 를 읽지 않게. 자리(프레임 좌표)는 트랜잭션 · 크기 변화마다 다시 잰다 — 다른 참여자가
 * 코드를 늘리거나 위에 블록을 넣으면 블록이 움직인다.
 */
type CodeUi = CodeUiGeometry & {
  /** 코드 블록의 언어 · 캡션, 그리고 미디어 블록의 캡션(`BLOCK_CAPTIONS` · 같은 입력칸 · 같은 열고 닫기 · 자리 다시 재기). */
  kind: 'language' | 'caption' | BlockCaptionKind
  blockId: string
  language: string | null
  caption: string
  captionFormatted: boolean
  /** 열 때 편집기에 포커스가 있었는가 — 있었으면 닫을 때 그 선택(친 자리)을 그대로 돌려준다. */
  hadFocus: boolean
}

/** 오버레이의 자리 — 프레임 기준. `minHeight` 는 캡션 입력이 가려야 할 지금 캡션의 높이. */
type CodeUiGeometry = { top: number; left: number; width: number; minHeight: number }

/** 언어 목록의 폭(`code-language-menu.tsx` 의 w-64). */
const CODE_MENU_WIDTH = 256
/** 연결된 데이터베이스의 원본 고르개 폭(L-2 · `w-72`). */
const LINK_PICKER_WIDTH = 288

/**
 * 이 오버레이를 연 트리거인가 — 같은 블록의 같은 종류(`data-code-ui` · `code-view.ts`). 오버레이의 바깥 누르기는 트리거를 건너뛴다 —
 * 먼저 닫으면 이어지는 click 이 다시 열어, 트리거로는 닫을 수 없었다(8a-2 리뷰). 트리거의 click 이 `openCodeUi` 에서 닫는다.
 */
function isCodeUiTrigger(target: EventTarget | null, ui: Pick<CodeUi, 'kind' | 'blockId'>): boolean {
  if (!(target instanceof Element)) return false
  const trigger = target.closest<HTMLElement>('[data-code-ui]')
  return trigger?.dataset.codeUi === ui.kind && trigger.closest<HTMLElement>('[data-block-id]')?.dataset.blockId === ui.blockId
}

/**
 * 오버레이가 붙는 블록의 지금 값 — 코드 블록(언어 · 캡션) 또는 미디어 블록(캡션). 없거나 그 종류의 블록이 아니면(타입이 바뀌었다)
 * null. 미디어 블록에는 언어가 없다.
 */
function codeUiTarget(
  state: EditorView['state'],
  kind: CodeUi['kind'],
  blockId: string,
): Pick<CodeBlockInfo, 'pos' | 'node' | 'language' | 'caption' | 'captionFormatted'> | null {
  const media = blockCaptionOf(kind)
  if (media === null) return codeBlockInfo(state, blockId)
  const info = media.info(state, blockId)
  return info === null ? null : { pos: info.pos, node: info.node, language: null, caption: info.caption, captionFormatted: info.captionFormatted }
}

/** 코드 블록 오버레이의 자리를 잰다 — 그 블록의 노드 뷰가 없으면 null. */
function measureCodeUi(view: EditorView, frame: HTMLElement, kind: CodeUi['kind'], contentPos: number): CodeUiGeometry | null {
  const box = view.nodeDOM(contentPos)
  if (!(box instanceof HTMLElement)) return null
  const media = blockCaptionOf(kind)
  if (media !== null) {
    const anchor = box.querySelector<HTMLElement>(media.anchor)
    if (!anchor) return null
    const fr = frame.getBoundingClientRect()
    const a = anchor.getBoundingClientRect()
    const c = box.querySelector<HTMLElement>(media.shown)?.getBoundingClientRect()
    return { top: (c?.top ?? a.bottom + 4) - fr.top, left: a.left - fr.left, width: a.width, minHeight: c?.height ?? 0 }
  }
  const pre = box.querySelector<HTMLElement>('pre.blk-code')
  if (!pre) return null
  const f = frame.getBoundingClientRect()
  if (kind === 'language') {
    // 오른쪽 위의 언어 버튼 밑 — 목록 폭만큼 왼쪽으로. 프레임 밖으로 나가지 않게.
    const b = box.getBoundingClientRect()
    const left = Math.max(0, Math.min(b.right - f.left - CODE_MENU_WIDTH, f.width - CODE_MENU_WIDTH))
    return { top: b.top - f.top + 32, left, width: CODE_MENU_WIDTH, minHeight: 0 }
  }
  // 캡션 자리 — 코드 상자 바로 아래, 같은 폭. 캡션이 있으면 그 글자를 다 가린다.
  const p = pre.getBoundingClientRect()
  const caption = box.querySelector<HTMLElement>('.blk-code-caption')
  const shown = caption !== null && !caption.hidden
  const c = shown ? caption.getBoundingClientRect() : null
  return { top: (c?.top ?? p.bottom + 4) - f.top, left: p.left - f.left, width: p.width, minHeight: c?.height ?? 0 }
}

const sameGeometry = (a: CodeUiGeometry, b: CodeUiGeometry): boolean =>
  Math.abs(a.top - b.top) < 0.5 &&
  Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.minHeight - b.minHeight) < 0.5

/**
 * 수식의 입력창 — 블록 수식(Phase 2 1a)과 인라인 수식(1b)이 한 입력창을 쓴다. 코드 블록의 오버레이와 같은 규칙: 블록은 id 로 들고
 * 쓸 때마다 지금 문서에서 찾는다 · 자리는 트랜잭션 · 크기 변화마다 다시 잰다. 인라인 수식은 id 가 없어 **그 블록 안의 순번**으로
 * 든다(`inline-equation.ts` 머리말). 연 순간의 식을 담는다.
 */
type EquationUi = {
  blockId: string
  /** 인라인 수식이면 그 블록 안의 순번 — 블록 수식이면 null. */
  index: number | null
  initial: string
  top: number
  left: number
  width: number
  hadFocus: boolean
}

/** 지금 문서에서 그 수식의 위치 · 식 — 없으면(지워짐 · 타입이 바뀜) null. */
function locateEquation(state: EditorView['state'], ui: Pick<EquationUi, 'blockId' | 'index'>): { pos: number; expression: string } | null {
  if (ui.index === null) {
    const info = equationBlockInfo(state, ui.blockId)
    return info === null ? null : { pos: info.pos, expression: info.expression }
  }
  const found = findInlineEquation(state, { blockId: ui.blockId, index: ui.index })
  return found === null ? null : { pos: found.pos, expression: found.expression }
}

/** 인라인 수식의 입력창 폭 — 글자 사이의 수식은 좁아 그 폭을 따르면 쓸 수 없다. */
const INLINE_EQUATION_EDITOR_WIDTH = 360

/** 입력창 자리 — 수식 바로 아래, 같은 왼쪽. 노드 뷰가 없으면 null. */
function measureEquationUi(view: EditorView, frame: HTMLElement, pos: number, inline: boolean): Pick<EquationUi, 'top' | 'left' | 'width'> | null {
  const box = view.nodeDOM(pos)
  if (!(box instanceof HTMLElement)) return null
  const f = frame.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  const left = Math.max(0, Math.min(b.left - f.left, f.width - (inline ? INLINE_EQUATION_EDITOR_WIDTH : 0)))
  return { top: b.bottom - f.top + 4, left, width: inline ? INLINE_EQUATION_EDITOR_WIDTH : b.width }
}

/** 이 입력창을 연 수식을 눌렀는가 — 바깥 누르기가 건너뛴다(수식의 click 이 닫는다). */
function isEquationTrigger(target: EventTarget | null, view: EditorView | null, ui: Pick<EquationUi, 'blockId' | 'index'>): boolean {
  if (!(target instanceof Element) || view === null) return false
  if (ui.index === null) {
    if (target.closest('div.blk-equation') === null) return false
    return target.closest<HTMLElement>('[data-block-id]')?.dataset.blockId === ui.blockId
  }
  const span = target.closest('span[data-inline-equation]')
  const at = locateEquation(view.state, ui)
  return span !== null && at !== null && view.nodeDOM(at.pos) === span
}

/** 고른 글자에 코멘트를 달 수 있는 자리 — 편집기 기준 좌표까지 들고 있다. */
type CommentTarget = { blockId: string; start: number; end: number; left: number; top: number }

const CLOSED_MENU: MenuUi = { open: false, query: '', index: 0, left: 0, top: 0 }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 그 글자의 자리 — 메뉴와 코멘트 단추가 놓이는 상자(이 파일의 `<section>`) 기준. 편집기 기준으로 재면 본문 위에 안내 줄(읽기 전용 · 알림)이
 * 서 있는 동안 그 높이만큼 위로 어긋난다(FX-30).
 */
function placeOf(view: EditorView, pos: number): { left: number; top: number; bottom: number } {
  const at = view.coordsAtPos(pos)
  const box = (view.dom.closest('section') ?? view.dom).getBoundingClientRect()
  return { left: at.left - box.left, top: at.top - box.top, bottom: at.bottom - box.top }
}

/** 문서에 있는 참조(하위 페이지 · 인라인 데이터베이스 — I-2)의 blockId. 모르는 것이 오면 이름 맵을 다시 읽는다. */
function pageRefIds(view: EditorView): string[] {
  const ids: string[] = []
  view.state.doc.descendants((node, _pos, parent) => {
    if (!isRefNodeName(node.type.name)) return true
    const id = asString(parent?.attrs.blockId)
    if (id !== '') ids.push(id)
    return false
  })
  return ids
}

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
  /** 한글 IME 조합 중인가 — 조합 중에는 후보를 묻지 않는다(07 F-07-08: "조합 중 문자열로 질의하면 후보가 요동침"). */
  const composingIme = useRef(false)
  const candidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [menu, setMenu] = useState<MenuUi>(CLOSED_MENU)
  /** 블록 선택 개수 — 화면 표시가 아니라 스크린리더 안내용이다(F-12-12). */
  const [selectedBlocks, setSelectedBlocks] = useState(0)
  /** 여백을 끌어 고르는 중(MQ-1) — 지나가는 수는 읽지 않고 끝나면 한 번. */
  const marqueeRef = useRef(false)
  /** `@` 멘션 메뉴 — 트리거 · 쿼리는 플러그인이(`editor/mention-menu.ts`), 후보 · 팝업 · 키는 여기가. */
  const [mentionUi, setMentionUi] = useState<MentionUi>(CLOSED_MENTION)
  const [pasteRange, setPasteRange] = useState<PasteUrlRange | null>(null)
  const [PasteUrlMenu, setPasteUrlMenu] = useState<ComponentType<PasteUrlMenuProps> | null>(null)
  // 후보와 그것이 어느 검색어의 답인가를 함께 둔다(FX-26) — `for` 가 null 이면 아직 답이 온 적이 없다
  const [mentionList, setMentionList] = useState<{ items: MentionCandidate[]; for: string | null; failed?: boolean }>({ items: [], for: null })
  const mentionCandidates = mentionList.items
  /** Enter 를 누른 때의 캐럿 — 그 사이에 옮겨 갔으면 넣지 않는다. */
  const mentionEnterAt = useRef(0)
  const [emojiUi, setEmojiUi] = useState<EmojiUi>(CLOSED_EMOJI)
  /** 이 워크스페이스의 살아 있는 이모지 — `:` 메뉴가 열릴 때마다 다시 읽는다(다른 사람이 방금 올린 것도). 아직 모르면 null. */
  const [emojiList, setEmojiList] = useState<readonly ListedEmoji[] | null>(null)
  /** 같은 목록 — 트랜잭션마다 불리는 동기화(편집기를 만들 때 한 번 붙는다)가 읽는다. */
  const emojiListRef = useRef<readonly ListedEmoji[] | null>(null)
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

  // ── 코멘트 (F-05-07 · 코멘트 4b조각) ────────────────────────────────

  /** 지금 고른 글자에 코멘트를 달 수 있는가 — 있으면 그 자리에 버튼을 띄운다. */
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(null)
  // 코드 블록의 오버레이(8a-2). ref 는 트랜잭션 콜백(편집기를 만들 때 한 번 묶인다)이 읽는다.
  const [codeUi, setCodeUi] = useState<CodeUi | null>(null)
  // 연결된 데이터베이스의 원본 고르개(27번 트랙 L-2) — 캐럿이 있던 블록(`at`)과 프레임 좌표
  const [linkUi, setLinkUi] = useState<{ at: string | null; top: number; left: number } | null>(null)
  // 블록을 다른 페이지로 옮기기(MV-1) — 고른 블록. `key` 는 다시 열 때 창을 새로 세운다
  const [moveUi, setMoveUi] = useState<{ key: number; blockIds: readonly string[]; turnIntoPage?: true } | null>(null)
  const codeUiRef = useRef<CodeUi | null>(null)
  /** 열린 오버레이가 스스로 닫는 길 — 캡션은 쓰던 글자를 저장하고 닫는다. 트리거를 다시 누르면 부른다. */
  const codeUiCloseRef = useRef<((restoreFocus: boolean) => void) | null>(null)
  // 블록 수식의 입력창(Phase 2 1a) — 코드 블록의 오버레이와 같은 짜임.
  const [equationUi, setEquationUi] = useState<EquationUi | null>(null)
  /** 버튼 블록의 설정 창(자동화 5e-1) — 연 블록과 그때의 라벨. */
  const [buttonUi, setButtonUi] = useState<{ readonly blockId: string; readonly label: string } | null>(null)
  /** 콜아웃 아이콘의 고르개(디자인-4c) — 연 블록 · 아이콘 칸의 자리(프레임 좌표) · 연 순간의 저장된 이모지(없으면 null — 화면은 💡). */
  const [calloutIconUi, setCalloutIconUi] = useState<{
    readonly blockId: string
    readonly top: number
    readonly left: number
    readonly current: string | null
  } | null>(null)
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
  const [imageAltUi, setImageAltUi] = useState<{ readonly blockId: string; readonly alt: ImageAlt } | null>(null)
  /** 이미지 크게 보기(IZ-1) — 연 그림이 속한 뷰와 블록. 읽기 전용에서도 연다. */
  const [imageViewerUi, setImageViewerUi] = useState<{ readonly view: EditorView; readonly blockId: string } | null>(null)
  const equationUiRef = useRef<EquationUi | null>(null)
  const equationCloseRef = useRef<((restoreFocus: boolean) => void) | null>(null)
  /** 코멘트를 쓰는 중 — 앵커는 **여는 순간** 만든다(아래). */
  const [composing, setComposing] = useState<{
    blockId: string
    anchor: unknown
    quoted: string
    left: number
    top: number
  } | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  /** 이 사람이 코멘트를 쓸 수 있는가 — 목록을 읽을 때 서버가 함께 준다. 편집 권한과 다르다. */
  const [canComment, setCanComment] = useState(false)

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
  const [aiUi, setAiUi] = useState<{ readonly blockId: string; readonly key: number; readonly view: EditorView; readonly frame: HTMLElement } | null>(null)
  const aiUiRef = useRef(aiUi)
  aiUiRef.current = aiUi
  // AI 로 고치기(AI-3 · F-10-02) — 서식 툴바의 AI 단추 · 글을 고른 Ctrl/Cmd+J. 창은 지연 로드(`AiEditBarLazy`)고 여는 순간의 선택을 읽는다.
  // 묻기와 같은 조건(고칠 수 있고 제안 모드가 아님) · AI 를 쓸 수 없어도 열어 까닭을 말한다. 묻기 창과 한 번에 하나만
  const [aiEditUi, setAiEditUi] = useState<{ readonly key: number; readonly view: EditorView; readonly frame: HTMLElement } | null>(null)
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
  const openAiEdit = useCallback((): boolean => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !editableRef.current || suggestingRef.current) return false
    setAiUi(null)
    setAiEditUi((prev) => ({ key: (prev?.key ?? 0) + 1, view, frame }))
    return true
  }, [])
  const closeAiEdit = useCallback(() => {
    setAiEditUi(null)
    viewRef.current?.focus()
  }, [])

  // 제안의 카드 · 목록(SG-3) — 마크에 마우스를 올리거나 캐럿이 제안 안에 들어오면 카드 · 메뉴의 "제안 n개" 가 목록을 연다. 둘 다 지연
  // 로드다(`suggestion-card.tsx` · `suggestion-panel.tsx`). 여기는 무엇을 어디에 띄울지와 본문의 제안 수만 쥔다.
  const [suggestionCard, setSuggestionCard] = useState<SuggestionCardAt | null>(null)
  const suggestionCardRef = useRef(suggestionCard)
  suggestionCardRef.current = suggestionCard
  /** 마우스가 카드 위에 있다 — 마크를 떠나도 접지 않는다. */
  const cardHeldRef = useRef(false)
  const cardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suggestionPanel = useSyncExternalStore(subscribeSuggestionMode, () => isSuggestionPanelOpen(pageId), notSuggesting)
  const suggestionPanelRef = useRef(suggestionPanel)
  suggestionPanelRef.current = suggestionPanel
  /** 목록이 열려 있는 동안 문서가 바뀔 때마다 오른다 — 목록이 다시 센다. */
  const [suggestionDocVersion, setSuggestionDocVersion] = useState(0)
  const countTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 마지막으로 본 문서 — 트랜잭션이 문서를 바꿨는지(아니면 선택만) 가른다. */
  const lastDocRef = useRef<EditorState['doc'] | null>(null)
  useEffect(
    () => () => {
      // 떠나면 수 · 목록을 거둔다 — 메뉴의 "제안 n개" 가 다음 페이지에 남지 않게
      if (countTimerRef.current !== null) clearTimeout(countTimerRef.current)
      if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
      setSuggestionCount(pageId, 0)
      setSuggestionPanelOpen(pageId, false)
    },
    [pageId],
  )

  /** 마우스 카드를 잠깐 뒤 접는다 — 그사이 카드에 올라가면(붙잡음) · 다른 마크에 올라가면 두지 않는다. */
  const scheduleCardClose = useCallback(() => {
    if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
    cardTimerRef.current = setTimeout(() => {
      cardTimerRef.current = null
      if (!cardHeldRef.current) setSuggestionCard((prev) => (prev?.via === 'hover' ? null : prev))
    }, SUGGESTION_CARD_CLOSE_MS)
  }, [])
  const holdSuggestionCard = useCallback(
    (held: boolean) => {
      cardHeldRef.current = held
      if (!held) scheduleCardClose()
    },
    [scheduleCardClose],
  )
  const closeSuggestionCard = useCallback(() => setSuggestionCard(null), [])
  const showSuggestionError = useCallback((message: string) => setStatus({ kind: 'error', message }), [])
  const closeSuggestionPanel = useCallback(() => {
    setSuggestionPanelOpen(pageId, false)
    viewRef.current?.focus()
  }, [pageId])

  /** 마우스가 올라간 제안 span 의 카드 — 그 줄의 아래(프레임 좌표). */
  const hoverSuggestion = useCallback((view: EditorView, event: MouseEvent) => {
    const frame = frameRef.current
    const found = frame === null ? null : suggestionSpansAt(view.dom, event.target)
    if (found === null || frame === null) return
    if (cardTimerRef.current !== null) clearTimeout(cardTimerRef.current)
    cardTimerRef.current = null
    const fr = frame.getBoundingClientRect()
    // 여러 줄에 걸친 span 이면 마우스가 있는 줄
    const box = [...found.outer.getClientRects()].find((r) => event.clientY >= r.top && event.clientY <= r.bottom) ?? found.outer.getBoundingClientRect()
    const next: SuggestionCardAt = { items: found.items, top: box.bottom - fr.top + 4, left: box.left - fr.left, via: 'hover' }
    setSuggestionCard((prev) => (sameCard(prev, next) ? prev : next))
  }, [])

  /**
   * 트랜잭션마다 — 문서가 바뀌었으면 제안 수를 (잠깐 모아) 세고 캐럿 카드를 접는다(치는 중) · 마우스 카드는 그 제안이 사라졌으면 접는다
   * (수락 · 거절 · 남의 편집). 선택만 바뀌었으면 캐럿이 제안 안인지 본다(키보드로 카드를 연다).
   */
  const syncSuggestionUi = useCallback(
    (view: EditorView) => {
      const doc = view.state.doc
      const card = suggestionCardRef.current
      if (doc !== lastDocRef.current) {
        lastDocRef.current = doc
        if (countTimerRef.current !== null) clearTimeout(countTimerRef.current)
        countTimerRef.current = setTimeout(() => {
          countTimerRef.current = null
          const current = viewRef.current
          if (current === null) return
          setSuggestionCount(pageId, countSuggestions(current.state.doc))
          if (suggestionPanelRef.current) setSuggestionDocVersion((v) => v + 1)
        }, SUGGESTION_COUNT_MS)
        const alive = card?.via === 'hover' && card.items.some((i) => view.dom.querySelector(`[data-sid="${CSS.escape(i.sid)}"]`) !== null)
        if (card !== null && !alive) setSuggestionCard(null)
        return
      }
      if (card?.via === 'hover') return
      const items = view.hasFocus() ? suggestionsAtCaret(view.state) : []
      const frame = frameRef.current
      if (items.length === 0 || frame === null) {
        if (card !== null) setSuggestionCard(null)
        return
      }
      const coords = view.coordsAtPos(view.state.selection.from)
      const fr = frame.getBoundingClientRect()
      const next: SuggestionCardAt = { items, top: coords.bottom - fr.top + 4, left: coords.left - fr.left, via: 'caret' }
      if (!sameCard(card, next)) setSuggestionCard(next)
    },
    [pageId],
  )

  // ── 제목 맵 ─────────────────────────────────────────────────────────

  /** 모르는 참조를 받았으면 맵을 다시 읽는다 — 노드 뷰는 맵이 바뀌어도 스스로 다시 그리지 않는다. */
  const refreshPageRefTitles = useCallback(async () => {
    if (refreshingTitlesRef.current) return
    refreshingTitlesRef.current = true
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/page-ref-titles`)
      if (!res.ok) return
      const data = (await res.json()) as {
        pageRefTitles?: Record<string, string | null>
        pageIcons?: Record<string, PageIcon>
        databaseInline?: Record<string, boolean>
      }
      pageRefTitlesRef.current = new Map(Object.entries(data.pageRefTitles ?? {}))
      // 모양(TI-1)도 같이 — 서버가 말한 것만이 아는 것이다(말하지 않은 데이터베이스는 모른다 = 이름 줄만)
      databaseInlineRef.current = new Map(Object.entries(data.databaseInline ?? {}))
      mergePageIcons(pageIconsRef.current, Object.keys(data.pageRefTitles ?? {}), data.pageIcons)
      redrawNodeViews()
    } catch {
      // 다음 참조가 도착하면 다시 청한다.
    } finally {
      refreshingTitlesRef.current = false
    }
  }, [workspaceId, pageId, redrawNodeViews])

  const checkUnknownRefs = useCallback(
    (view: EditorView) => {
      const unknown = pageRefIds(view).some((id) => !pageRefTitlesRef.current.has(id))
      if (unknown) void refreshPageRefTitles()
    },
    [refreshPageRefTitles],
  )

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

  // ── 페이지 안 찾기 (10b · F-07-05) ──────────────────────────────────
  //
  // 찾는 것은 편집기의 플러그인이다(`find-in-page.ts` — 문서 모델 · 데코레이션). 여기는 여닫기 · 옮기기 · 지금 매칭을 보이기만 한다.
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQueryText] = useState('')
  /** 카운터 · 0건 — 트랜잭션마다 플러그인 상태에서 읽는다(남의 편집으로도 바뀐다). */
  const [findInfo, setFindInfo] = useState<{ readonly counter: string; readonly empty: boolean }>({ counter: '', empty: false })
  const findInputRef = useRef<HTMLInputElement>(null)

  /** 지금 매칭을 보인다 — 접힌 토글 안이면 그 토글을 펼친다(보는 사람의 화면 상태 · F-01-13 — 남에게 번지지 않는다) · 화면 가운데로 굴린다. */
  const revealFindMatch = useCallback(() => {
    const view = viewRef.current
    if (!view) return
    const found = findStateOf(view.state)
    const match = found.matches[found.current]
    if (match === undefined) return
    for (const id of collapsedAncestorsAt(view.state.doc, match.from, (id) => collapsedRef.current.has(id))) expandBlock(id)
    // 펼친 뒤에 잰다 — 접힌 토글 안의 글자는 펼치기 전에는 그려지지 않았다. 그 사이의 편집을 따라 다시 읽는다
    requestAnimationFrame(() => {
      const current = viewRef.current
      if (!current || current.isDestroyed) return
      const again = findStateOf(current.state)
      const at = again.matches[again.current]
      if (at === undefined) return
      const { node } = current.domAtPos(at.from)
      const element = node instanceof Element ? node : node.parentElement
      element?.scrollIntoView({ block: 'center' })
    })
  }, [expandBlock])

  /** 검색어를 바꾼다 — 캐럿 뒤의 첫 매칭이 지금 것. */
  const onFindQuery = useCallback(
    (query: string) => {
      setFindQueryText(query)
      const view = viewRef.current
      if (!view) return
      view.dispatch(setFindQuery(view.state.tr, query, view.state.selection.from, findStateOf(view.state).caseSensitive))
      revealFindMatch()
    },
    [revealFindMatch],
  )

  const onFindStep = useCallback(
    (step: 1 | -1) => {
      const view = viewRef.current
      if (!view) return
      view.dispatch(stepFind(view.state.tr, step))
      revealFindMatch()
    },
    [revealFindMatch],
  )

  /** 닫는다 — 지금 매칭이 있으면 그 글자를 골라 둔 채 편집기로 포커스를 돌려준다(찾은 자리에서 이어 쓴다). 없으면 선택을 옮기지 않는다. */
  const closeFind = useCallback(() => {
    setFindOpen(false)
    setFindQueryText('')
    const view = viewRef.current
    if (!view) return
    const found = findStateOf(view.state)
    const match = found.matches[found.current]
    let tr = setFindQuery(view.state.tr, '')
    if (match !== undefined) tr = tr.setSelection(TextSelection.create(tr.doc, match.from, match.to))
    view.dispatch(tr)
    view.focus()
  }, [])

  // `Ctrl/Cmd+F` — 브라우저 찾기를 가로챈다(07 — 접힌 토글 안 · 그려지지 않은 블록을 브라우저는 못 찾는다). 모달(검색 덮개 · 대화상자)이
  // 열려 있으면 비켜선다. 이미 열려 있으면 입력으로 돌아가 검색어를 고른다(다시 치기 쉽게). 한글 입력 상태에서도 잡히게 자판 자리도 본다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF') return
      if (!viewRef.current) return
      // 이 편집기를 품은 모달(행 피크의 가운데 보기)은 비켜서지 않는다 — 다른 모달만
      const editorDom = viewRef.current.dom
      if (Array.from(document.querySelectorAll('[aria-modal="true"]')).some((modal) => !modal.contains(editorDom))) return
      // 본문 위에 행 피크가 떠 있으면 편집기가 둘이다 — 찾기 줄은 하나만 연다(IB-4)
      if (!ownsPageKeys(pageId)) return
      event.preventDefault()
      setFindOpen(true)
      const input = findInputRef.current
      if (input) {
        input.focus()
        input.select()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [pageId])

  // 열리면 입력으로 — 처음 여는 순간에는 입력이 아직 그려지지 않았다
  useEffect(() => {
    if (findOpen) findInputRef.current?.focus()
  }, [findOpen])

  // ── 슬래시 메뉴 ─────────────────────────────────────────────────────

  /**
   * 본문의 하이라이트를 다시 그린다 — 열린 스레드 중 **글자 범위에 달린 것**만.
   *
   * 앵커는 여기서 풀지 않는다. 플러그인이 붙어 있는 Y.Doc 으로 풀고, 문서가 바뀌면 스스로 다시 푼다
   * (`lib/comment/highlight.ts` 머리말).
   */
  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/discussions?resolved=false`)
      if (!res.ok) return
      const data = (await res.json()) as {
        canComment?: boolean
        discussions?: { id: string; blockId: string; anchor: unknown }[]
      }
      setCanComment(data.canComment === true)
      const threads: AnchoredThread[] = []
      for (const thread of data.discussions ?? []) {
        // **서버가 준 범위를 믿지 않는다**(§3.3-139) — 서버가 읽은 순간의 것이라 그 뒤에 친 글자만큼 어긋난다.
        // 상대 위치만 받아 여기서, 이 편집기가 붙어 있는 Y.Doc 으로 푼다.
        const anchor = acceptAnchor(thread.anchor)
        if (anchor === null) continue
        threads.push({ discussionId: thread.id, blockId: thread.blockId, anchor })
      }
      const view = viewRef.current
      if (view) setCommentThreads(view, threads)
    } catch {
      // 다음에 다시 청한다 — 하이라이트가 없다고 편집을 막지 않는다.
    }
  }, [workspaceId, pageId])

  /** 고른 글자가 한 블록 안이면 그 자리에 "코멘트" 버튼을 띄운다. 쓸 수 있는 사람인지는 그릴 때 본다 — 목록을 읽기 전에 고른 글자에도 뒤에 선다(FX-30). */
  const syncCommentTarget = useCallback((view: EditorView) => {
    const { from, to, empty } = view.state.selection
    if (empty) {
      setCommentTarget((prev) => (prev === null ? prev : null))
      return
    }
    const container = containerAt(view.state.doc.resolve(from))
    if (container === null) {
      setCommentTarget(null)
      return
    }
    const first = container.contentPos + 1
    const last = container.contentPos + container.contentNode.nodeSize - 1
    // 블록을 넘는 선택 · 블록 선택에는 달 수 없다 — 앵커가 블록 하나를 가리킨다(정본 §3.9).
    if (from < first || to > last) {
      setCommentTarget(null)
      return
    }
    const { left, top } = placeOf(view, from)
    setCommentTarget({ blockId: container.id, start: from - first, end: to - first, left, top })
  }, [])

  /**
   * 고른 글자에 코멘트를 쓰기 시작한다.
   *
   * **앵커를 여는 순간 만든다**(§3.3-128) — 편집기가 자기 Y.Doc 에서 만들어야 한다. 서버에 오프셋을 보내면, 내가 방금 친
   * 글자를 서버가 아직 모르는 동안 엉뚱한 글자에 코멘트가 붙는다. 상대 위치는 그 뒤의 편집에도 같은 글자를 가리킨다.
   */
  const openComposer = useCallback(() => {
    const target = commentTarget
    const ydoc = boundDocRef.current
    if (target === null || ydoc === null) return
    const anchor = textRangeAnchor(ydoc, target.blockId, target.start, target.end)
    if (anchor === null) {
      setStatus({ kind: 'error', message: '고른 글자에는 코멘트를 달 수 없습니다.' })
      return
    }
    setComposing({ blockId: target.blockId, anchor, quoted: anchor.quotedText, left: target.left, top: target.top })
    setCommentDraft('')
  }, [commentTarget])

  const submitComment = useCallback(async () => {
    if (composing === null) return
    const text = commentDraft.trim()
    if (text === '') return
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/discussions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'open',
          blockId: composing.blockId,
          anchor: composing.anchor,
          richText: [textRun(text)],
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setStatus({ kind: 'error', message: data.message ?? '코멘트를 남기지 못했습니다.' })
        return
      }
      const data = (await res.json()) as { discussionId?: string }
      setComposing(null)
      setCommentDraft('')
      await loadThreads()
      // 만든 스레드를 패널에서 보여 준다. 서버가 그려 준 개수도 다시 받는다.
      if (data.discussionId !== undefined) openCommentThread(pageId, data.discussionId)
      router.refresh()
    } catch {
      setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
    }
  }, [composing, commentDraft, workspaceId, pageId, loadThreads, router])

  /** 모르는 멘션 id 를 받았으면 이름 맵을 다시 읽는다 — 노드 뷰는 맵이 바뀌어도 스스로 다시 그리지 않는다. */
  const refreshMentionLabels = useCallback(
    async (users: readonly string[], pages: readonly string[], emoji: readonly string[], groups: readonly string[] = []) => {
      if (refreshingLabelsRef.current) return
      refreshingLabelsRef.current = true
      try {
        const params = new URLSearchParams({ users: users.join(','), pages: pages.join(','), emoji: emoji.join(','), groups: groups.join(',') })
        const res = await fetch(`/api/workspaces/${workspaceId}/mention-labels?${params.toString()}`)
        if (!res.ok) return
        const data = (await res.json()) as {
          users?: Record<string, string | null>
          pages?: Record<string, string | null>
          groups?: Record<string, string | null>
          pageIcons?: Record<string, PageIcon>
          pageVerified?: Record<string, true>
          databases?: Record<string, true>
          emoji?: Record<string, EmojiLabel | null>
        }
        for (const [id, label] of Object.entries(data.users ?? {})) mentionLabelsRef.current.users.set(id, label)
        for (const [id, label] of Object.entries(data.groups ?? {})) mentionLabelsRef.current.groups.set(id, label)
        for (const [id, label] of Object.entries(data.pages ?? {})) mentionLabelsRef.current.pages.set(id, label)
        for (const [id, label] of Object.entries(data.emoji ?? {})) mentionLabelsRef.current.emoji.set(id, label)
        mergePageIcons(pageIconsRef.current, pages, data.pageIcons)
        for (const id of pages) {
          if (data.pageVerified?.[id]) pageVerifiedRef.current.add(id)
          else pageVerifiedRef.current.delete(id)
          if (data.databases?.[id]) mentionDatabasesRef.current.add(id)
          else mentionDatabasesRef.current.delete(id)
        }
        redrawNodeViews()
      } catch {
        // 다음 멘션이 도착하면 다시 청한다.
      } finally {
        refreshingLabelsRef.current = false
      }
    },
    [workspaceId, redrawNodeViews],
  )

  const checkUnknownMentions = useCallback(
    (view: EditorView) => {
      const ids = mentionIdsIn(view)
      const users = ids.users.filter((id) => !mentionLabelsRef.current.users.has(id))
      const pages = ids.pages.filter((id) => !mentionLabelsRef.current.pages.has(id))
      const emoji = ids.emoji.filter((id) => !mentionLabelsRef.current.emoji.has(id))
      const groups = ids.groups.filter((id) => !mentionLabelsRef.current.groups.has(id))
      if (users.length > 0 || pages.length > 0 || emoji.length > 0 || groups.length > 0) void refreshMentionLabels(users, pages, emoji, groups)
    },
    [refreshMentionLabels],
  )

  /** 후보를 묻는다 — 디바운스 뒤에, IME 조합 중이 아닐 때만. */
  const fetchMentionCandidates = useCallback(
    (query: string) => {
      if (candidateTimerRef.current !== null) clearTimeout(candidateTimerRef.current)
      candidateTimerRef.current = setTimeout(() => {
        candidateTimerRef.current = null
        if (composingIme.current) return
        void (async () => {
          let found: MentionCandidate[] | null = null
          try {
            const res = await fetch(`/api/workspaces/${workspaceId}/mention-candidates?q=${encodeURIComponent(query)}`)
            if (res.ok) found = ((await res.json()) as { candidates?: MentionCandidate[] }).candidates ?? []
          } catch {
            // 후보가 없다고 입력을 막지 않는다 — 팝업은 열린 채 비어 있다.
          }
          // 늦게 온 답은 버린다 — 그 사이 쿼리가 바뀌었을 수 있다. 실패는 앞 목록을 둔다.
          setMentionUi((m) => {
            if (!m.open || m.query !== query) return m
            setMentionList((list) => ({ items: found ?? list.items, for: query, failed: found === null }))
            return m
          })
        })()
      }, MENTION_DEBOUNCE_MS)
    },
    [workspaceId],
  )

  /** 이모지 목록을 읽는다 — `:` 메뉴가 새로 열릴 때. 못 읽으면 후보가 없다(입력은 막지 않는다). */
  const loadEmojiList = useCallback(async () => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/emoji`)
      if (!res.ok) return
      const data = (await res.json()) as { emoji?: ListedEmoji[] }
      const list = (data.emoji ?? []).map((e) => ({ id: e.id, name: e.name }))
      emojiListRef.current = list
      setEmojiList(list)
    } catch {
      // 다음에 열 때 다시 읽는다.
    }
  }, [workspaceId])

  const syncEmojiMenu = useCallback(
    (view: EditorView) => {
      const state = emojiMenuState(view.state)
      if (!state.active) {
        setEmojiUi((prev) => (prev.open ? CLOSED_EMOJI : prev))
        // 닫는 `:` 로 닫혔고 이름이 꼭 맞는 이모지가 있으면 그 자리를 바꾼다(정본 ⑧) — 이 트랜잭션이 끝난 뒤에(디스패치 안에서
        // 다시 디스패치하지 않는다). 그 사이 자리가 바뀌었으면 `replaceColonEmoji` 가 손대지 않는다.
        const colon = state.colon
        const exact = colon === undefined ? undefined : emojiListRef.current?.find((e) => e.name === colon.name.toLowerCase())
        if (colon !== undefined && exact !== undefined) {
          queueMicrotask(() => {
            const current = viewRef.current
            if (current === null) return
            mentionLabelsRef.current.emoji.set(exact.id, { name: exact.name, deleted: false })
            replaceColonEmoji(current.state, current.dispatch.bind(current), colon, exact.id)
          })
        }
        return
      }
      const at = placeOf(view, view.state.selection.head)
      setEmojiUi((prev) => {
        if (!prev.open) void loadEmojiList()
        return {
          open: true,
          query: state.query,
          index: prev.open && prev.query === state.query ? prev.index : 0,
          left: at.left,
          top: at.bottom,
        }
      })
    },
    [loadEmojiList],
  )

  // 처음 주소를 붙여넣을 때 한 번 받는다(`embed-view.ts` 와 같은 길 — 첫 번들에 싣지 않는다).
  const pasteOpen = pasteRange !== null
  useEffect(() => {
    if (!pasteOpen || PasteUrlMenu !== null) return
    let gone = false
    void loadPasteUrlMenu().then((m) => {
      if (!gone) setPasteUrlMenu(() => m.default)
    })
    return () => {
      gone = true
    }
  }, [pasteOpen, PasteUrlMenu])

  const syncMentionMenu = useCallback(
    (view: EditorView) => {
      const state = mentionMenuState(view.state)
      if (!state.active) {
        setMentionUi((prev) => (prev.open ? CLOSED_MENTION : prev))
        return
      }
      const at = placeOf(view, view.state.selection.head)
      setMentionUi((prev) => {
        if (!prev.open || prev.query !== state.query) fetchMentionCandidates(state.query)
        return {
          open: true,
          query: state.query,
          index: prev.query === state.query ? prev.index : 0,
          left: at.left,
          top: at.bottom,
        }
      })
    },
    [fetchMentionCandidates],
  )

  /**
   * 후보를 고른다 — `@쿼리` 를 멘션 노드로 바꾼다(`insertMention`, 한 트랜잭션).
   *
   * 이름을 맵에 **먼저** 넣는다. 노드에는 id 뿐이라 맵에 없으면 노드 뷰가 "…" 을 그린다 — 방금 고른 이름을 서버에 다시
   * 물을 이유가 없다. 역인덱스는 여기서 쓰지 않는다 — 프로젝터가 쓴다(정본 L1).
   */
  const pickMention = useCallback((candidate: MentionRow) => {
    const view = viewRef.current
    if (!view) return
    if (candidate.kind === 'date') {
      // 날짜는 값 자체가 내용이다 — 맵에 넣을 이름이 없다(라벨은 그리는 쪽이 만든다 · RM-1)
      // 리마인더 후보(RM-2)는 리드 0 · 지금 브라우저의 타임존 — 받는 사람은 이 update 를 쓰는 사람이다(서버가 투영에서 정한다)
      insertMention(view.state, view.dispatch.bind(view), {
        kind: 'date',
        start: candidate.start,
        ...(candidate.remind === true ? { reminder: { lead_minutes: 0, time_zone: browserTimeZone() } } : {}),
      })
      view.focus()
      return
    }
    const map =
      candidate.kind === 'user' ? mentionLabelsRef.current.users : candidate.kind === 'group' ? mentionLabelsRef.current.groups : mentionLabelsRef.current.pages
    map.set(candidate.id, candidate.label)
    // 아이콘도 — 후보는 서버가 권한으로 거른 것이다(8c-2).
    if (candidate.kind === 'page') {
      mergePageIcons(pageIconsRef.current, [candidate.id], candidate.icon === null ? {} : { [candidate.id]: candidate.icon })
      // 데이터베이스 후보면 칩이 곧바로 표로 그려지게(DM-1) — 후보가 실어 온 사실을 맵에 넣는다
      if (candidate.database === true) mentionDatabasesRef.current.add(candidate.id)
    }
    const pick: MentionPick = { kind: candidate.kind, id: candidate.id }
    insertMention(view.state, view.dispatch.bind(view), pick)
    view.focus()
  }, [])

  /**
   * 커스텀 이모지를 고른다(7c-3b) — `:쿼리` 를 이모지 멘션 노드로 바꾼다(`insertCustomEmoji`, 한 트랜잭션). 이름을 맵에 **먼저**
   * 넣는다 — 노드 뷰가 곧바로 `:이름:` 을 alt 로 그린다(`@` 메뉴와 같다 · 서버에 다시 묻지 않는다).
   */
  const pickEmoji = useCallback((entry: ListedEmoji) => {
    const view = viewRef.current
    if (!view) return
    mentionLabelsRef.current.emoji.set(entry.id, { name: entry.name, deleted: false })
    insertCustomEmoji(view.state, view.dispatch.bind(view), entry.id)
    view.focus()
  }, [])

  const syncMenu = useCallback((view: EditorView) => {
    const state = slashMenuState(view.state)
    if (!state.active) {
      setMenu((prev) => (prev.open ? CLOSED_MENU : prev))
      return
    }
    // 캐럿 위치에 띄운다. 뷰포트 아래쪽이면 위로 뒤집는 것은 CSS 가 한다.
    const at = placeOf(view, view.state.selection.head)
    setMenu((prev) => ({
      open: true,
      query: state.query,
      // 쿼리가 바뀌면 선택을 첫 항목으로 되돌린다.
      index: prev.query === state.query ? prev.index : 0,
      left: at.left,
      top: at.bottom,
    }))
  }, [])

  /**
   * 하위 페이지 만들기 (F-02-13 · CRDT 6b · 6d).
   *
   * 참조 노드를 **로컬에 넣지 않는다** — 서버도 부모 본문에 넣으므로 둘이 되고, 그러면 문서 순서의 첫째만 남아 사용자가 고른
   * 자리가 아닐 수 있다(§3.2-24). 대신 캐럿이 있던 블록 id 를 넘겨 서버가 그 자리에 넣는다(`createPage` 의 `at`).
   *
   * `/쿼리` 를 지운 편집이 **서버에 쌓인 뒤에** 넘긴다 — 먼저 넘기면 서버가 보는 그 블록에는 아직 `/페이지` 글자가 있어
   * 대체가 아니라 뒤에 들어간다.
   *
   * 인라인 데이터베이스(26번 트랙 I-2)도 같은 흐름이다 — 참조 노드(`database_ref`)를 서버가 그 자리에 넣는다(`createInlineDatabase`).
   */
  /** 서버가 넣은 참조 노드가 동기화로 도착하면 그 블록을 고르고 거기로 간다 — 상한 안에 안 오면 그만둔다(하위 페이지 만들기 · 페이지로 바꾸기). */
  const selectArrivedRef = useCallback(async (id: string): Promise<void> => {
    const deadline = Date.now() + REF_ARRIVAL_TIMEOUT_MS
    for (;;) {
      const current = viewRef.current
      if (!current) return
      const placed = findContainerById(current.state.doc, id)
      if (placed) {
        current.dispatch(current.state.tr.setSelection(NodeSelection.create(current.state.doc, placed.contentPos)).scrollIntoView())
        current.focus()
        // 위에서 굴러 들어오면 위쪽 막대 밑에 걸린다 — 그때는 가운데로
        const element = current.nodeDOM(placed.contentPos)
        if (element instanceof HTMLElement && element.getBoundingClientRect().top < TOPBAR_CLEARANCE) element.scrollIntoView({ block: 'center' })
        return
      }
      if (Date.now() > deadline) return
      await sleep(50)
    }
  }, [])

  const createRef = useCallback(async (
    kind: 'page' | 'database',
    // 연결된 데이터베이스(L-2) — 고르개를 열 때 잡은 자리(`at`)와 붙일 원본. 없으면 지금 캐럿 · 새 데이터베이스
    // 전체 페이지 데이터베이스(TI-1) — `page: true` 면 처음부터 링크 한 줄로 만들고 만든 뒤 그 데이터베이스 화면으로 간다(하위 페이지를 만들 때와 같이 그 안으로 든다)
    options: { readonly at?: string | null; readonly linkedDataSourceId?: string; readonly template?: 'wiki'; readonly page?: boolean } = {},
  ) => {
    const label = kind === 'page' ? '하위 페이지' : options.template === 'wiki' ? '위키' : options.linkedDataSourceId === undefined ? '데이터베이스' : '연결된 데이터베이스'
    const view = viewRef.current
    const connection = connectionRef.current
    if (!view || !connection) return
    const at = options.at !== undefined ? options.at : (containerAt(view.state.selection.$from)?.id ?? null)

    // 메뉴가 열려 있으면 `/쿼리` 를 지운다. 서버 왕복 사이에 더 입력했어도 플러그인 상태가 매핑을 따라온다.
    const tr = view.state.tr
    const state = slashMenuState(view.state)
    if (state.active && view.state.selection.head > state.from) tr.delete(state.from, view.state.selection.head)
    closeSlashMenu(tr)
    view.dispatch(tr)

    try {
      await Promise.race([
        connection.confirm(),
        sleep(CONFIRM_TIMEOUT_MS).then(() => {
          throw new Error('timeout')
        }),
      ])
    } catch {
      setStatus({ kind: 'error', message: `연결이 끊겨 ${label}를 만들지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.` })
      return
    }

    let id: string
    try {
      const res =
        kind === 'page'
          ? await fetch(`/api/workspaces/${workspaceId}/pages`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ parentPageId: pageId, at }),
            })
          : await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/databases`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                ...(at === null ? {} : { at }),
                ...(options.linkedDataSourceId === undefined ? {} : { linkedDataSourceId: options.linkedDataSourceId }),
                ...(options.template === undefined ? {} : { template: options.template }),
                ...(options.page === true ? { inline: false } : {}),
              }),
            })
      const data = await res.json()
      if (!res.ok) {
        setStatus({ kind: 'error', message: `${label}를 만들지 못했습니다.` })
        return
      }
      id = kind === 'page' ? String(data.page.id) : String(data.database.id)
      // 만든 사람은 그 페이지 · 데이터베이스를 볼 수 있다. 참조가 도착하기 전에 맵에 넣어 둔다.
      pageRefTitlesRef.current.set(id, kind === 'page' ? String(data.page.title ?? '') : String(data.database.name ?? ''))
      // 로컬에서 방금 만든 데이터베이스 참조의 모양도 — 참조가 도착하기 전에 알아야 모르는 것으로 그려지지 않는다(TI-1)
      if (kind === 'database') databaseInlineRef.current.set(id, data.database.isInline !== false)
    } catch {
      setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
      return
    }

    // 전체 페이지 데이터베이스(TI-1) — 만들었으면 그 화면으로 간다. 참조 노드는 서버가 본문에 넣었다(뒤로 오면 링크 한 줄이 서 있다)
    if (options.page === true) {
      router.push(`/w/${workspaceId}/db/${id}`)
      return
    }

    // 사이드바 · 하위 페이지 목록은 서버 렌더다.
    router.refresh()

    await selectArrivedRef(id)
  }, [workspaceId, pageId, router, selectArrivedRef])

  /**
   * 본문 안의 데이터베이스를 펼친 표 ↔ 링크 한 줄로 바꾼다(TI-1 · F-04-14) — 서버 설정(`database.is_inline`)이다. 문서(Y.Doc)는 건드리지 않는다 — 같은 `database_ref` 이고
   * 모양은 이름 맵이 정한다. 성공하면 맵만 고치고 노드 뷰를 다시 그린다(고른 블록 · 포커스는 문서 상태라 그대로다 · 스크롤을 옮기지 않는다). 실패하면 까닭을 말한다 —
   * 링크 한 줄은 호스트에 붙지 않아 권한을 미리 모르므로 서버의 거부가 까닭을 알리는 길이다.
   */
  const changeDatabaseShape = useCallback(
    async (databaseId: string, inline: boolean) => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ inline }),
        })
        if (!res.ok) {
          const reason = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
          const message =
            res.status === 403
              ? '이 데이터베이스의 모양을 바꿀 권한이 없습니다.'
              : res.status === 409
                ? '잠긴 데이터베이스는 모양을 바꿀 수 없습니다. 잠금을 풀고 다시 시도해 주세요.'
                : reason === 'linked_only'
                  ? '연결된 데이터베이스는 페이지로 바꿀 수 없습니다.'
                  : res.status === 404
                    ? '데이터베이스를 찾지 못했습니다.'
                    : '모양을 바꾸지 못했습니다.'
          setStatus({ kind: 'error', message })
          return
        }
        databaseInlineRef.current.set(databaseId, inline)
        redrawNodeViews()
      } catch {
        setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
      }
    },
    [workspaceId, redrawNodeViews],
  )
  /** 블록 메뉴가 쥐는 모양의 길(TI-1) — 링크 한 줄은 본문을 고칠 수 있을 때만 선다(제안 모드 · 읽기 전용 · 댓글 권한에는 없다). */
  const databaseShape = useMemo(
    () => ({
      shapeOf: (databaseId: string) => databaseInlineRef.current.get(databaseId),
      canChangeLine: () => editableRef.current && !suggestingRef.current,
      set: (databaseId: string, inline: boolean) => void changeDatabaseShape(databaseId, inline),
    }),
    [changeDatabaseShape],
  )

  /**
   * 표를 데이터베이스로 바꾸기(TD-1 · F-01-18) — 서버 명령이다. 표를 고친 편집이 서버에 쌓인 뒤에 부른다(서버가 읽는 표가 낡지 않게).
   * 바뀐 본문(표 자리에 데이터베이스)은 동기화로 온다 — 로컬에는 아무것도 하지 않는다. 되돌리기로는 돌아가지 않는다(버전 기록에 남는다).
   */
  const convertTableToDatabase = useCallback(async (tableBlockId: string) => {
    const connection = connectionRef.current
    if (!connection) return
    try {
      await Promise.race([
        connection.confirm(),
        sleep(CONFIRM_TIMEOUT_MS).then(() => {
          throw new Error('timeout')
        }),
      ])
    } catch {
      setStatus({ kind: 'error', message: '연결이 끊겨 표를 바꾸지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.' })
      return
    }
    const { requestTableToDatabase } = await import('@/lib/editor/table-to-database-client')
    const outcome = await requestTableToDatabase(workspaceId, pageId, tableBlockId)
    if (!outcome.ok) {
      setStatus({ kind: 'error', message: outcome.message })
      return
    }
    // 사이드바 · 하위 페이지 목록은 서버 렌더다.
    router.refresh()
  }, [workspaceId, pageId, router])

  // 옮기기 전에 밀린 편집이 서버에 쌓여야 한다(MV-1 · 표 바꾸기와 같다) — 못 쌓으면 던진다
  const confirmEdits = useCallback(async (): Promise<void> => {
    const connection = connectionRef.current
    if (!connection) throw new Error('offline')
    await Promise.race([
      connection.confirm(),
      sleep(CONFIRM_TIMEOUT_MS).then(() => {
        throw new Error('timeout')
      }),
    ])
  }, [])

  // ── 블록 수식의 입력창 (Phase 2 1a) ─────────────────────────────────

  /**
   * 입력창을 연다 — 노드 뷰의 click · 골라진 블록의 Enter · `/수식` 이 부른다. 편집할 수 없거나 블록 수식이 아니면 열지 않는다. 같은
   * 블록이 이미 열려 있으면 닫는다(쓰던 식은 저장한다). 슬래시 · 멘션 메뉴는 닫는다(그 키 리스너가 입력창의 키를 가로채지 않게).
   */
  const openEquationAt = useCallback((target: Pick<EquationUi, 'blockId' | 'index'>) => {
    const open = equationUiRef.current
    if (open !== null && open.blockId === target.blockId && open.index === target.index) {
      equationCloseRef.current?.(true)
      return
    }
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !view.editable) return
    const at = locateEquation(view.state, target)
    if (at === null) return
    const geometry = measureEquationUi(view, frame, at.pos, target.index !== null)
    if (geometry === null) return
    const hadFocus = view.hasFocus()
    view.dispatch(closeMentionMenu(closeSlashMenu(view.state.tr)))
    const next: EquationUi = { ...geometry, ...target, initial: at.expression, hadFocus }
    equationUiRef.current = next
    setEquationUi(next)
  }, [])
  const openEquationUi = useCallback((blockId: string) => openEquationAt({ blockId, index: null }), [openEquationAt])
  const openInlineEquationUi = useCallback((ref: InlineEquationRef) => openEquationAt(ref), [openEquationAt])

  // ── 서식 툴바(Phase 2 1e-2 · F-01-03) ───────────────────────────────
  // 고른 글자 위에 선다(`lib/editor/format-toolbar.ts` 가 "언제"를 정한다). 끄는 동안(마우스를 누른 채)은 서지 않는다 — 놓을 때 잰다.
  // 편집기 밖으로 포커스가 나가면 접는다 — 툴바 자신(링크 입력칸)으로 가는 것은 빼고.
  // 뷰를 함께 담는다 — 렌더 중에 `viewRef.current` 를 읽지 않는다(`block-gutter.tsx` 의 메뉴와 같다).
  const [formatBar, setFormatBar] = useState<{
    readonly key: string
    readonly at: FormatToolbarAt
    readonly state: FormatToolbarState
    readonly view: EditorView
  } | null>(null)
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

  /**
   * 닫는다. 블록 수식은 코드 오버레이와 같다 — 돌려줄 때 캐럿을 옮기지 않고, 포커스 없이 열었으면 그 블록을 고른다. **인라인 수식은 캐럿을
   * 수식 바로 뒤에 둔다** — 누른 수식은 노드 선택이라 그대로 두면 다음 글자가 수식을 덮어쓴다. 새로 넣은 빈 수식을 저장하지 않고 닫았으면
   * 지운다(F-01-20 — 빈 인라인 수식은 남기지 않는다).
   */
  const closeEquationUi = useCallback((restoreFocus: boolean, outside?: EventTarget | null) => {
    const current = equationUiRef.current
    equationUiRef.current = null
    setEquationUi(null)
    const view = viewRef.current
    if (!view || current === null || !view.editable) return
    const inline = current.index === null ? null : { blockId: current.blockId, index: current.index }
    const removedAt = inline === null ? null : findInlineEquation(view.state, inline)?.pos ?? null
    const removed = inline !== null && removeEmptyInlineEquationCommand(inline)(view.state, view.dispatch.bind(view))
    if (!restoreFocus && !(outside instanceof Node && view.dom.contains(outside))) return
    view.focus()
    if (inline !== null) {
      const at = removed ? removedAt : (() => {
        const found = findInlineEquation(view.state, inline)
        return found === null ? null : found.pos + found.node.nodeSize
      })()
      if (at !== null) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(at, view.state.doc.content.size))))
      return
    }
    if (current.hadFocus) return
    const info = equationBlockInfo(view.state, current.blockId)
    if (info === null) return
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, info.pos)))
  }, [])

  /** 자리를 다시 잰다 — 수식이 사라졌으면(지워짐 · 타입이 바뀜) 닫는다. */
  const remeasureEquationUi = useCallback((view: EditorView) => {
    const current = equationUiRef.current
    const frame = frameRef.current
    if (current === null || !frame) return
    const at = locateEquation(view.state, current)
    const geometry = at === null ? null : measureEquationUi(view, frame, at.pos, current.index !== null)
    if (geometry === null) {
      equationUiRef.current = null
      setEquationUi(null)
      return
    }
    if (Math.abs(geometry.top - current.top) < 0.5 && Math.abs(geometry.left - current.left) < 0.5 && Math.abs(geometry.width - current.width) < 0.5) return
    const next: EquationUi = { ...current, ...geometry }
    equationUiRef.current = next
    setEquationUi(next)
  }, [])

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
      // AI 에게 묻기(AI-2) — `/쿼리` 를 지우고 그 줄에 입력창(꺼져 있어도 연다 — 까닭을 말한다)
      if (command.kind === 'ai') {
        const menuState = slashMenuState(view.state)
        const at = containerAt(view.state.selection.$from)
        if (menuState.active) view.dispatch(closeSlashMenu(view.state.tr.delete(menuState.from, view.state.selection.head)))
        if (at !== null) openAi(at.id, 'slash')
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
    [createRef, openEquationUi, openLinkPicker, openAi],
  )

  // ── 코드 블록의 오버레이 (8a-2) ─────────────────────────────────────

  /**
   * 언어 목록 · 캡션 입력을 연다 — 노드 뷰의 버튼(deps)과 블록 메뉴의 코드 항목이 부른다. 편집할 수 없거나 코드 블록이 아니면 열지
   * 않는다. 슬래시 · 멘션 메뉴가 열려 있으면 닫는다 — 그 메뉴의 window 키 리스너가 오버레이의 키를 가로채지 않게(리스너 가드와 두 겹).
   */
  const openCodeUi = useCallback((kind: CodeUi['kind'], blockId: string) => {
    // 같은 트리거를 다시 눌렀다 — 닫는다(쓰던 캡션은 저장한다 · 오버레이가 스스로 닫는다).
    const open = codeUiRef.current
    if (open !== null && open.kind === kind && open.blockId === blockId) {
      codeUiCloseRef.current?.(true)
      return
    }
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame || !view.editable) return
    const info = codeUiTarget(view.state, kind, blockId)
    if (info === null) return
    const geometry = measureCodeUi(view, frame, kind, info.pos)
    if (geometry === null) return
    // 크롬 버튼은 mousedown 을 막으므로, 친 자리에 캐럿을 두고 누르면 편집기가 포커스를 그대로 갖고 있다.
    const hadFocus = view.hasFocus()
    view.dispatch(closeMentionMenu(closeSlashMenu(view.state.tr)))
    const next: CodeUi = {
      ...geometry,
      kind,
      blockId,
      language: info.language,
      caption: info.caption,
      captionFormatted: info.captionFormatted,
      hadFocus,
    }
    codeUiRef.current = next
    setCodeUi(next)
  }, [])

  /**
   * 오버레이를 닫는다. `restoreFocus` 거나 편집기 안을 눌러 닫았으면(`outside`) 편집기로 포커스를 돌려준다 — **캐럿을 옮기지
   * 않는다.** PM 이 들고 있던 선택(친 자리 · 블록 메뉴의 블록 선택)이 그대로 돌아온다(8a-2 설계 비평 — 전에는 코드 블록 끝으로
   * 옮겨, 친 자리와 블록 메뉴의 블록 선택을 잃고 화면 밖 캐럿에 다음 글자가 들어갔다). 편집기에 포커스가 없던 채로 열었고 선택이 그
   * 블록에 있지 않으면 그 선택은 낡았을 수 있으니 코드 블록 처음에 캐럿을 둔다 — 누른 버튼 옆이라 화면 안이다. 스크롤하지 않는다.
   */
  const closeCodeUi = useCallback((restoreFocus: boolean, outside?: EventTarget | null) => {
    const current = codeUiRef.current
    codeUiRef.current = null
    setCodeUi(null)
    const view = viewRef.current
    if (!view || current === null || !view.editable) return
    if (!restoreFocus && !(outside instanceof Node && view.dom.contains(outside))) return
    view.focus()
    const info = codeUiTarget(view.state, current.kind, current.blockId)
    if (info === null || current.hadFocus) return
    const { selection } = view.state
    const inside = selection.from > info.pos && selection.to <= info.pos + info.node.nodeSize
    if (selection instanceof BlockSelection || inside) return
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, info.pos + 1)))
  }, [])

  /** 오버레이의 자리를 다시 잰다 — 달라졌을 때만 다시 그린다. 블록이 사라졌으면 닫는다. */
  const remeasureCodeUi = useCallback((view: EditorView) => {
    const current = codeUiRef.current
    const frame = frameRef.current
    if (current === null || !frame) return
    const info = codeUiTarget(view.state, current.kind, current.blockId)
    const geometry = info === null ? null : measureCodeUi(view, frame, current.kind, info.pos)
    if (info === null || geometry === null) {
      codeUiRef.current = null
      setCodeUi(null)
      return
    }
    if (sameGeometry(current, geometry) && current.captionFormatted === info.captionFormatted) return
    const next: CodeUi = { ...current, ...geometry, captionFormatted: info.captionFormatted }
    codeUiRef.current = next
    setCodeUi(next)
  }, [])

  // 열려 있는 동안 크기 변화에도 다시 잰다 — 창 · 옆 패널 폭, 위쪽 이미지가 다 불러와져 블록이 밀린 것.
  const codeUiOpen = codeUi !== null
  useEffect(() => {
    if (!codeUiOpen) return
    const view = viewRef.current
    if (!view) return
    const remeasure = (): void => {
      const current = viewRef.current
      if (current) remeasureCodeUi(current)
    }
    const observer = new ResizeObserver(remeasure)
    observer.observe(view.dom)
    window.addEventListener('resize', remeasure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', remeasure)
    }
  }, [codeUiOpen, remeasureCodeUi])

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

    const deps: EditorDeps = {
      workspaceId,
      // 업로드는 XHR 로 한다(진행률). 자세한 이유는 `upload-client.ts`.
      uploadImage: (file, onProgress, signal) => uploadImageFile(workspaceId, file, { onProgress, signal }),
      // 파일 블록(F-1b) — kind=file(MIME 을 가리지 않는다) · 이름 · 크기는 `GET /files/{id}` 로(블록에는 id 만 있다 · 정본 [보강 F-1] ⑧)
      uploadFile: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'file'),
      // 비디오(F-2) — kind=video(서버가 mp4 · webm 의 머리 바이트로 가린다)
      uploadVideo: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'video'),
      // 오디오(AU-1) — kind=audio(서버가 mp3 · m4a · wav · ogg · flac 의 머리 바이트로 가린다)
      uploadAudio: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'audio'),
      // PDF(PD-1) — kind=pdf(서버가 `%PDF-` 머리 바이트로 가린다)
      uploadPdf: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'pdf'),
      fileMeta: fileMetaSource(async (fileId) => {
        const res = await fetch(`/api/workspaces/${workspaceId}/files/${fileId}`)
        return res.ok ? fileMetaOfResponse(await res.json()) : null
      }),
      isCollapsed: (id) => collapsedRef.current.has(id),
      expand: expandBlock,
      toggleCollapsed: (id) => {
        if (collapsedRef.current.has(id)) collapsedRef.current.delete(id)
        else collapsedRef.current.add(id)
        viewRef.current?.dispatch(viewRef.current.state.tr)
        rememberCollapsed()
      },
      // 이 페이지의 토글을 모두 열기 · 닫기(KS-2 · Mod+Alt+T) — 접힘 집합을 한 번에 고치고 한 번 다시 그린다
      setCollapsedAll: (ids, collapsed) => {
        for (const id of ids) {
          if (collapsed) collapsedRef.current.add(id)
          else collapsedRef.current.delete(id)
        }
        viewRef.current?.dispatch(viewRef.current.state.tr)
        rememberCollapsed()
      },
      openPage: (id) => router.push(`/w/${workspaceId}/${id}`),
      // 인라인 데이터베이스(I-2) — 데이터베이스 화면으로
      openDatabase: (id) => router.push(`/w/${workspaceId}/db/${id}`),
      // 노드 뷰의 링크가 진짜 `<a href>` 가 되는 주소(NV-3) — 위의 두 길과 같은 주소 · Ctrl/Cmd · 가운데 클릭은 브라우저의 새 탭
      linkHref: (kind, id) => (kind === 'database' ? `/w/${workspaceId}/db/${id}` : `/w/${workspaceId}/${id}`),
      // 본문 안의 표(I-3) — 그 데이터베이스의 첫 뷰(탭 순서 · 탭에서 골랐으면 그 뷰 — IB-2a)의 처음 몇 행. 권한은 그 읽기가 묻는다(볼 수 없으면 null)
      inlineDatabasePreview: inlinePreviewSource(async (id, picked) => {
        try {
          let view = picked
          if (view === null) {
            const views = await fetch(`/api/workspaces/${workspaceId}/databases/${id}/views`)
            if (!views.ok) return null
            view = ((await views.json()).views as { id: string }[] | undefined)?.[0]?.id ?? null
            if (view === null) return null
          }
          const [res, lockRes] = await Promise.all([
            fetch(`/api/workspaces/${workspaceId}/views/${view}/rows?limit=${INLINE_PREVIEW_ROWS}`),
            // 데이터베이스의 구조 잠금(LO-1) — 못 읽으면 단추를 세우지 않는다. 고른 뷰의 것이면 탭 줄 위에 이미 서 있다(`inline-database.tsx`)
            picked === null ? fetch(`/api/workspaces/${workspaceId}/databases/${id}/lock`) : null,
          ])
          if (!res.ok) return null
          const page = await res.json()
          // 칸 서식 · 속성 종류를 끌어오는 모듈은 처음 읽을 때 받는다(BD-4 — 인라인 데이터베이스가 없는 페이지의 첫 JS 에 싣지 않는다)
          const { inlinePreviewOf } = await import('@/lib/database/inline-preview-rows')
          const preview = inlinePreviewOf(page.columns ?? [], page.rows ?? [], page.hasMore === true, viewerTimeZoneRef.current)
          const state = lockRes?.ok ? ((await lockRes.json()) as { locked?: boolean; canToggle?: boolean; note?: string | null }) : null
          return state === null
            ? preview
            : { ...preview, lock: { locked: state.locked === true, canToggle: state.canToggle === true, note: state.note ?? null } }
        } catch {
          return null
        }
      }),
      // 그 자리에 바로 쓰는 표를 세운다(IB-1b) — 골라서 Enter 를 치면 첫 칸으로
      inlineDatabase: inlineHost,
      enterInlineDatabase: inlineHost.enter,
      // 인라인 데이터베이스의 구조 잠금(LO-1) — 잠그기 · 풀기. 판정은 서버(구조를 고칠 수 있는 사람) · 끝나면 true
      setDatabaseLock: async (id, locked) => {
        try {
          const res = await fetch(`/api/workspaces/${workspaceId}/databases/${id}/lock`, { method: locked ? 'PUT' : 'DELETE' })
          return res.ok
        } catch {
          return false
        }
      },
      pageRefTitle: (id) => pageRefTitlesRef.current.get(id),
      databaseInline: (id) => databaseInlineRef.current.get(id),
      pageIcon: (id) => pageIconsRef.current.get(id) ?? null,
      pageVerified: (id) => pageVerifiedRef.current.has(id),
      mentionIsDatabase: (id) => mentionDatabasesRef.current.has(id),
      mentionLabel: (kind, id) =>
        (kind === 'user' ? mentionLabelsRef.current.users : kind === 'group' ? mentionLabelsRef.current.groups : mentionLabelsRef.current.pages).get(id),
      // 날짜 칩의 고르개(RM-1) — 편집할 수 있고 제안 모드가 아닐 때만(직접 고치기는 제안이 아니다)
      dateEditable: () => editableRef.current && !suggestingRef.current,
      emojiLabel: (id) => mentionLabelsRef.current.emoji.get(id),
      onBlocked: (plan) => setStatus({ kind: 'error', message: plan.detail }),
      onRefused: (detail) => setStatus({ kind: 'error', message: detail }),
      // 제안 모드(SG-1)가 막은 편집(블록 나누기 · 서식 …)의 까닭 — 오류가 아니라 안내다
      onNotice: (message) => setStatus({ kind: 'notice', message }),
      openBlockMenu: () => openMenuRef.current?.(),
      // 코드 블록의 크롬 버튼(8a-2) — 목록 · 입력칸은 편집기 밖의 오버레이다.
      openCodeLanguageMenu: (id) => openCodeUi('language', id),
      openCodeCaption: (id) => openCodeUi('caption', id),
      // 이미지의 캡션(10n-62) — 코드 캡션과 같은 입력칸 · 같은 열고 닫기
      openImageCaption: (id) => openCodeUi('image_caption', id),
      // 파일의 캡션(F-1b) — 같은 입력칸
      openFileCaption: (id) => openCodeUi('file_caption', id),
      openVideoCaption: (id) => openCodeUi('video_caption', id),
      openAudioCaption: (id) => openCodeUi('audio_caption', id),
      openPdfCaption: (id) => openCodeUi('pdf_caption', id),
      openBookmarkCaption: (id) => openCodeUi('bookmark_caption', id),
      openEmbedCaption: (id) => openCodeUi('embed_caption', id),
      // 접속자 표시(AW-1) — 내 자리가 바뀌면 싣는다(같은 자리면 보내지 않는다 · 연결 전이면 붙을 때 싣는다)
      onLocalPresence: (local) => {
        if (sameLocalPresence(lastPresenceRef.current, local)) return
        lastPresenceRef.current = local
        connectionRef.current?.setPresence(local)
      },
      // 북마크 카드의 메타(F-4b) — 서버가 전역 캐시에서 주거나 가져와 적는다(SSRF 방어 · 속도 제한은 서버의 일)
      bookmarkMeta: bookmarkMetaSource(async (url) => {
        const res = await fetch(`/api/workspaces/${workspaceId}/link-preview?url=${encodeURIComponent(url)}`)
        return res.ok ? bookmarkMetaOfResponse(await res.json()) : null
      }),
      // 블록 수식(Phase 2 1a) — 누르거나 골라서 Enter 를 치면 입력창.
      openEquation: (id) => openEquationUi(id),
      // 콜아웃 아이콘(디자인-4c) — 누르면 이모지 고르개(편집기 밖 · 아이콘 칸 아래). 같은 콜아웃을 다시 누르면 닫는다.
      openCalloutIcon: (blockId) => {
        const current = viewRef.current
        const frame = frameRef.current
        const at = current ? calloutIconAt(current.state, blockId) : undefined
        const button = frame?.querySelector<HTMLElement>(`[data-block-id="${blockId}"] > .blk-callout > .blk-callout-icon`)
        if (!current?.editable || !frame || at === undefined || !button) return
        const r = button.getBoundingClientRect()
        const box = frame.getBoundingClientRect()
        setCalloutIconUi((prev) => (prev?.blockId === blockId ? null : { blockId, top: r.top - box.top, left: r.left - box.left, current: at.emoji }))
      },
      // 버튼 블록(자동화 5e-1) — 누르면 서버가 실행하고 결과를 한 줄로(버튼 속성과 같은 말). ⚙ 는 설정 창.
      pressButtonBlock: async (id) => {
        try {
          const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/buttons/${id}/press`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
          })
          const body = (await res.json().catch(() => null)) as { run?: { status: string; steps: { status: string; reason?: string }[] }; error?: string } | null
          // 문구 모듈은 단추를 누른 뒤에야 받는다(BD-4)
          const { buttonRunMessage } = await import('../db/[databaseId]/button-messages')
          return buttonRunMessage(res.ok && body?.run ? body.run : null, body?.error)
        } catch {
          return { text: '연결에 실패했습니다.', tone: 'error' }
        }
      },
      openButtonBlock: (id) => {
        const current = viewRef.current
        const info = current ? buttonBlockInfo(current.state, id) : null
        setButtonUi({ blockId: id, label: info?.label ?? '' })
      },
      // 이미지의 대체 텍스트(10d-1b) — 편집기 밖의 대화상자. 저장할 때 편집기 명령으로 형식에 쓴다.
      openImageAlt: (id) => {
        const current = viewRef.current
        const info = current ? imageBlockInfo(current.state, id) : null
        if (info !== null) setImageAltUi({ blockId: id, alt: info.alt })
      },
      openImageViewer: (view, blockId) => setImageViewerUi({ view, blockId }),
      // 인라인 수식(Phase 2 1b) — 누르거나 골라서 Enter · Ctrl/Cmd+Shift+E 로 넣은 빈 수식.
      openInlineEquation: (ref) => openInlineEquationUi(ref),
      // 링크(Ctrl/Cmd+K · 1e-2) — 서식 툴바의 링크 입력칸을 연다. 고른 글자가 없으면 툴바가 없어 아무 일도 없다.
      promptLink: () => setLinkRequest((n) => n + 1),
      // AI 에게 묻기(AI-2) — 빈 문단의 스페이스 · 빈 줄의 안내
      openAi: (id) => openAi(id, 'space'),
      aiHint: () => aiHintRef.current,
      // AI 로 고치기(AI-3) — 글을 고른 Ctrl/Cmd+J
      openAiEdit: () => openAiEdit(),
      // AI 블록(AI-5) — 머리 줄이 묻는 지금의 맥락 · 바뀌면 부를 것
      aiBlockHost: () => ({
        workspaceId,
        pageId,
        ai: aiRef.current,
        editable: editableRef.current,
        suggesting: suggestingRef.current,
        template: templateRef.current,
      }),
      subscribeAiBlock: (listener) => {
        aiBlockListenersRef.current.add(listener)
        return () => aiBlockListenersRef.current.delete(listener)
      },
      takeAiBlockFocus: (id) => aiBlockFocusRef.current.delete(id),
      // 클립보드 v2(SB-2) — 복사할 때 싣고 붙일 때 견준다(동기화 블록의 붙여넣기 ⑪ⓑ~ⓔ)
      clipboardPlace: () => ({ workspaceId, pageId }),
      // 동기화 블록의 사본(SB-2 · SB-3) — 같은 페이지면 이 문서에, 다른 페이지면 embed 연결로 원본에 붙는다(노드 뷰가 화면에 들 때 묻는다).
      // 고칠 수 있는지는 A 쪽(서버가 정한 연결의 모드)과 이 편집기(편집 가능 · 제안 모드 아님)가 함께 정한다(SY7)
      syncedCopyHost: () => ({
        workspaceId,
        pageId,
        collabUrl,
        doc: boundDocRef.current,
        editable: () => editableRef.current,
        suggesting: () => suggestingRef.current,
        subscribe: (listener) => {
          syncedCopyListenersRef.current.add(listener)
          return () => syncedCopyListenersRef.current.delete(listener)
        },
        editorDeps: () => editorDepsRef.current,
        // embed 갈래 — presence · 보존본이 없고 읽기 전용이면 보내지 않는다(`collab-connection.ts`)
        openEmbed: (target, onChange) =>
          openCollabConnection({ url: collabUrl, workspaceId, pageId: target, store: memoryPendingEditStore(), storeKey: '', embed: true, onChange }),
        // 묶기는 이 편집기가 준다 — 지연 청크 · 노드 뷰가 y-prosemirror 를 가져오지 않게(`synced-block-view.ts` `CopyBinding`)
        binding: SYNCED_COPY_BINDING,
      }),
      // breadcrumb 블록의 링크(8b-2) — 앱 안에서 옮겨 간다.
      navigate: (href) => router.push(href),
      breadcrumbTrail: () => breadcrumbRef.current,
      // 목차의 항목(8b-1) — 그 블록을 보여 주고(접힌 조상을 펼친다) 화면 위쪽으로 굴린다. 주소의 해시도 그 블록으로.
      revealBlock: (id) => {
        const current = viewRef.current
        if (!current) return
        replaceHash(id)
        revealBlockCommand(id, gutterDeps, { align: 'start' })(current.state, current.dispatch.bind(current), current)
      },
    }

    /**
     * `#{blockId}` 로 들어왔으면 그 블록을 보여준다(F-01-08 의 받는 쪽 · AI Q&A 의 출처 — QA-2). 굴리기는 목차와 같은 길(`align: 'start'` — 블록의
     * DOM 을 화면 위쪽으로)이다 — PM 의 `scrollIntoView` 는 DOM 선택이 편집기 밖이면(링크로 막 들어와 포커스가 없다) 굴리지 않아 긴 페이지의 아래
     * 블록은 골라지기만 하고 화면 밖에 남았다. 없는 블록(그사이 지워졌다)이면 아무 일 없이 페이지 머리다.
     */
    const reveal = (): void => {
      const id = blockIdFromHash(window.location.hash)
      const current = viewRef.current
      if (!id || !current) return
      if (revealBlockCommand(id, gutterDeps, { align: 'start' })(current.state, current.dispatch.bind(current), current)) return
      // 여기에 없다 — 다른 페이지로 옮겨 갔으면(MV-1) 옛 링크가 따라간다
      void fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/move-blocks?block=${id}`)
        .then((res) => (res.ok ? (res.json() as Promise<{ pageId: string | null }>) : null))
        .then((body) => {
          if (body?.pageId && body.pageId !== pageId && window.location.hash === `#${id}`) router.replace(`/w/${workspaceId}/${body.pageId}#${id}`)
        })
        .catch(() => {})
    }

    /** 이 Y.Doc 에 편집기를 붙인다 — 연결이 문서를 버리고 다시 열면 다시 부른다. */
    const bind = (ydoc: Y.Doc): void => {
      inlineHost.parkAll()
      viewRef.current?.destroy()
      // 코드 블록의 오버레이는 옛 편집기의 화면 좌표로 떠 있다 — 닫는다(쓰는 중이던 캡션은 사라진다 · 드문 경우).
      codeUiRef.current = null
      setCodeUi(null)
      equationUiRef.current = null
      setEquationUi(null)
      // 제안 카드도 옛 편집기의 것이다 — 접는다(목록은 새 편집기로 다시 그린다)
      setSuggestionCard(null)
      // AI 입력창도 옛 편집기에 매였다 — 접는다(흐르던 응답은 내려가며 멈춘다 · AI-2 · 고치기 창도 · AI-3)
      setAiUi(null)
      setAiEditUi(null)
      lastDocRef.current = null
      // 하이라이트 플러그인은 **이 Y.Doc** 으로 앵커를 푼다 — 연결이 문서를 버리고 다시 열면 여기서 새 문서로 다시 붙는다.
      const collab = createCollabEditorState(ydoc.getXmlFragment(BODY_FRAGMENT), deps, [
        commentHighlightPlugin({ ydoc, onOpen: (id) => openCommentThread(pageId, id), onOpenMany: (ids) => openCommentThreadsAt(pageId, ids) }),
      ])
      editorDepsRef.current = collab.deps
      boundDocRef.current = ydoc
      const view = createEditor({
        mount,
        state: collab.state,
        editable: () => editableRef.current,
        // ★ 협업 편집기가 돌려준 deps 를 넘긴다 — 받은 것을 그대로 넘기면 Mod-z 가 아무것도 되돌리지 않는다(§3.3-117).
        deps: collab.deps,
        onTransaction: (v, tr) => {
          // AI 블록(AI-5)의 바뀜 표시 — 노드 뷰가 조금 기다렸다 다시 센다
          if (tr.docChanged) for (const listener of aiBlockListenersRef.current) listener()
          if (tr.docChanged) outlineChangedRef.current?.()
          syncMenu(v)
          syncMentionMenu(v)
          setPasteRange(pasteUrlState(v.state))
          syncEmojiMenu(v)
          syncCommentTarget(v)
          syncSuggestionUi(v)
          remeasureCodeUi(v)
          remeasureEquationUi(v)
          syncFormatToolbar(v)
          checkUnknownMentions(v)
          // 같은 값이면 리렌더하지 않는다 — 트랜잭션마다 불리는 자리다.
          const count = selectedBlockCount(v.state)
          if (!marqueeRef.current) setSelectedBlocks((prev) => (prev === count ? prev : count))
          checkUnknownRefs(v)
          // 페이지 안 찾기(10b) — 카운터 · 0건. 같은 값이면 리렌더하지 않는다
          const found = findStateOf(v.state)
          const counter = findCounter(found)
          const empty = found.query !== '' && found.matches.length === 0
          setFindInfo((prev) => (prev.counter === counter && prev.empty === empty ? prev : { counter, empty }))
        },
      })
      viewRef.current = view
      outlineChangedRef.current?.()
      // 제안 모드(SG-1)는 편집기 상태에 산다 — 새 편집기에 다시 싣는다
      if (suggestingRef.current) view.dispatch(setSuggestionMode(view.state.tr, userId))
      // 성능 계측(10e-1b) — 쓸 수 있게 됐다(첫 편집기만 뜻이 있다 — 수집기가 거른다)
      perfEditorReady()
      // 서식 툴바 · 찾기 · 블록 메뉴의 청크(BD-2) — 단축키로 열고 곧바로 치는 것이라 지금 받아 둔다
      prefetchEditorPopups()
      // 한글 IME — 조합 중에는 후보를 묻지 않고, 조합이 끝나면 그때의 쿼리로 묻는다.
      // 서식 툴바(1e-2) — 끄는 동안은 접고 놓을 때 잰다 · 편집기 밖으로 포커스가 나가면 접는다(툴바 자신은 빼고).
      view.dom.addEventListener('mousedown', () => {
        selectingRef.current = true
        setFormatBar(null)
      })
      const redrawPending = (): void => {
        if (redrawPendingRef.current) setTimeout(redrawNodeViews, 0)
      }
      view.dom.addEventListener('focusout', (event) => {
        redrawPending()
        const next = event.relatedTarget
        if (next instanceof Element && next.closest('.blk-format-toolbar')) return
        setFormatBar(null)
      })
      view.dom.addEventListener('focusin', () => {
        redrawPending()
        syncFormatToolbar(view)
      })
      // 되돌리기가 본문으로 번지지 않게(IB-1b) — 본문 안의 표에 포커스를 두고 Ctrl/Cmd+Z 를 누르면 브라우저는 **편집 호스트를** 되돌린다(칸은
      // 입력칸이 아니다 · 입력칸은 되돌릴 것이 떨어진 뒤). 편집기에 포커스가 있을 때의 되돌리기는 키맵이 받는다.
      view.dom.addEventListener(
        'beforeinput',
        (event) => {
          if (event.target === view.dom && event.inputType.startsWith('history') && !view.hasFocus()) event.preventDefault()
        },
        true,
      )
      // 제안 카드(SG-3) — 마크에 올리면 서고 · 마크를 떠나면 잠깐 뒤 접는다(카드로 옮겨 가는 길 · 다른 마크면 그 카드)
      view.dom.addEventListener('mouseover', (event) => hoverSuggestion(view, event))
      view.dom.addEventListener('mouseout', (event) => {
        if (suggestionSpansAt(view.dom, event.relatedTarget) === null) scheduleCardClose()
      })
      // 주소를 붙여넣었다 — 넣는 쪽(링크 걸기 · 메뉴 열기)은 지연 로드한다.
      view.dom.addEventListener('compositionstart', () => {
        composingIme.current = true
      })
      view.dom.addEventListener('compositionend', () => {
        composingIme.current = false
        const state = mentionMenuState(view.state)
        if (state.active) fetchMentionCandidates(state.query)
      })
      reveal()
      // 이 문서에 달린 스레드를 그린다. 다시 붙을 때마다 읽는다 — 그 사이에 남이 단 코멘트가 있을 수 있다.
      void loadThreads()
    }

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
  const items = useMemo(
    () => {
      const view = viewRef.current
      return menu.open ? filterSlashCommands(menu.query, view ? excludedAt(view.state.selection.$from) : undefined) : []
    },
    [menu.open, menu.query],
  )

  useEffect(() => {
    if (!menu.open) return
    const onKeyDown = (event: KeyboardEvent) => {
      // 편집기 자체가 포커스를 가진 키만 — 다른 입력칸(편집기 밖의 코드 언어 목록 · 캡션 · 검색, 편집기 안의 이미지 주소칸 · 8a-2)의
      // ↑↓ · Enter 를 가로채면 그 Enter 가 다른 블록에 슬래시 명령을 실행한다(8a-2 조사 · 설계 비평). 편집기에 포커스가 있으면 키의
      // 대상은 편집 호스트(`view.dom`) 자신이다.
      if (event.target !== viewRef.current?.dom) return
      // IME 조합 중에는 메뉴가 키를 가로채지 않는다 — 한글 입력이 깨진다.
      if (event.isComposing) return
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
        const command = items[menu.index]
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
  }, [menu.open, menu.index, items, execute])

  // `@` 메뉴의 줄들 — 날짜(친 글에서 곧바로 읽는다 · 서버에 묻지 않는다)가 사람 · 페이지 **위에**. 위/아래 · Enter 가 이 한 줄 목록으로 돈다.
  const mentionRows = useMemo<MentionRow[]>(() => {
    if (!mentionUi.open) return mentionCandidates
    const today = localDateString()
    const dates = dateMentionCandidates(mentionUi.query, today).map((d) => ({ kind: 'date' as const, id: d.start, label: d.label, start: d.start }))
    // `remind내일` · `리마인더내일` · `알림내일`(RM-2) — 날짜 후보 위에 "리마인더: 내일 오전 9시"
    const reminds = reminderMentionCandidates(mentionUi.query, today).map((d) => ({ kind: 'date' as const, id: `remind:${d.start}`, label: d.label, start: d.start, remind: true }))
    return [...reminds, ...dates, ...mentionCandidates]
  }, [mentionUi.open, mentionUi.query, mentionCandidates])
  const dateRowCount = mentionRows.length - mentionCandidates.length

  // 기억해 둔 Enter(FX-26) — 답이 오면 첫 줄. 캐럿이 옮겨 갔거나 줄이 없으면 아무것도 넣지 않는다
  const mentionPending = useHeldEnter(mentionUi.open ? mentionUi.query : null, mentionList, () => {
    if (viewRef.current?.state.selection.head === mentionEnterAt.current && mentionRows[0]) pickMention(mentionRows[0])
  })

  // `@` 메뉴의 키 조작 — 슬래시 메뉴와 같은 규칙(IME 조합 중엔 손대지 않고, 먹은 키는 에디터까지 보내지 않는다).
  useEffect(() => {
    if (!mentionUi.open) return
    const onKeyDown = (event: KeyboardEvent) => {
      // 편집기 자체가 포커스를 가진 키만(슬래시 메뉴와 같은 까닭 · 8a-2).
      if (event.target !== viewRef.current?.dom) return
      if (event.isComposing) return
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) event.stopPropagation()
      const count = Math.max(mentionRows.length, 1)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') mentionPending.arrow(mentionRows.length > 0)
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionUi((m) => ({ ...m, index: (m.index + 1) % count }))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionUi((m) => ({ ...m, index: (m.index - 1 + count) % count }))
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const candidate = mentionRows[mentionUi.index]
        mentionEnterAt.current = viewRef.current?.state.selection.head ?? 0
        // 날짜 줄은 지금 친 글로 만든 것이라 기다리지 않는다
        if (candidate?.kind !== 'date' && mentionPending.enter(event.repeat) !== 'pick') return
        if (candidate) pickMention(candidate)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        const view = viewRef.current
        // Esc 는 친 글자(`@온보`)를 남긴 채 닫는다(07 F-07-08 엣지 표).
        if (view) view.dispatch(closeMentionMenu(view.state.tr))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [mentionUi.open, mentionUi.index, mentionRows, pickMention, mentionPending])

  // `:` 메뉴의 후보 — 쿼리가 한 글자 이상일 때만(정본 ⑧). 목록이 로컬이라 곧바로 찾는다.
  const emojiCandidates = useMemo(
    () => (!emojiUi.open || emojiUi.query === '' || emojiList === null ? [] : searchCustomEmoji(emojiList, emojiUi.query).slice(0, EMOJI_MENU_LIMIT)),
    [emojiUi.open, emojiUi.query, emojiList],
  )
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
        const entry = emojiCandidates[Math.min(emojiUi.index, count - 1)]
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
  }, [emojiUi.open, emojiUi.index, emojiCandidates, emojiPopup, pickEmoji])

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
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 text-sm text-red-600">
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
          onTableToDatabase={(blockId) => void convertTableToDatabase(blockId)}
          moveBlocks={{
            suggesting,
            online: link.online,
            open: (blockIds) => setMoveUi({ key: Date.now(), blockIds }),
            turnIntoPage: (blockIds) => setMoveUi({ key: Date.now(), blockIds, turnIntoPage: true }),
          }}
          inlineHost={inlineHost}
          databaseShape={databaseShape}
        />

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

        {/* 서식 툴바(Phase 2 1e-2) — 고른 글자 위. 새 선택이면 처음 모양으로(key). */}
        {formatBar !== null && editable && (
          <FormatToolbar
            key={formatBar.key}
            view={formatBar.view}
            at={formatBar.at}
            state={formatBar.state}
            linkRequest={linkRequest}
            onEquation={() => {
              const view = viewRef.current
              if (!view) return
              insertInlineEquationCommand(openInlineEquationUi)(view.state, view.dispatch.bind(view))
              view.focus()
            }}
            // AI 로 고치기(AI-3) — 맨 앞의 단추. 제안 모드면 없다(답은 그 사람의 편집으로 든다 — 정본 ⑥)
            onAi={suggesting ? undefined : () => void openAiEdit()}
            onComment={canComment && commentTarget !== null && composing === null ? openComposer : undefined}
          />
        )}

        {/* AI 로 고치기(AI-3) — 고른 글 아래 · 프레임 좌표 · 지연 로드. 결과는 여기에만 흐른다(문서 밖) */}
        {aiEditOpen && aiEditUi !== null && !aiEditUi.view.isDestroyed && (
          <AiEditBarLazy
            key={aiEditUi.key}
            view={aiEditUi.view}
            frame={aiEditUi.frame}
            workspaceId={workspaceId}
            pageId={pageId}
            entry={ai}
            onClose={closeAiEdit}
          />
        )}

        {/* AI 에게 묻기(AI-2) — 그 줄 아래 · 프레임 좌표 · 지연 로드. 답은 여기에만 흐른다(문서 밖) */}
        {aiOpen && aiUi !== null && !aiUi.view.isDestroyed && (
          <AiAskBarLazy
            key={aiUi.key}
            view={aiUi.view}
            frame={aiUi.frame}
            workspaceId={workspaceId}
            pageId={pageId}
            blockId={aiUi.blockId}
            entry={ai}
            onClose={closeAi}
          />
        )}

        {/* 연결된 데이터베이스의 원본 고르개(27번 트랙 L-2) — 편집기 밖 · 프레임 좌표. 고르면 서버가 원본을 다시 묻고 그 자리에 넣는다 */}
        {editable && linkUi !== null && (
          <LinkedDatabasePickerLazy
            top={linkUi.top}
            left={linkUi.left}
            load={loadLinkCandidates}
            onPick={(item) => {
              const at = linkUi.at
              closeLinkPicker(true)
              void createRef('database', { at, linkedDataSourceId: item.dataSourceId })
            }}
            onClose={closeLinkPicker}
          />
        )}

        {/* 코드 블록의 오버레이(8a-2) — 편집기 밖 · 프레임 좌표. 읽기 전용이 되면 그리지 않는다(다시 열면 새로 연다). */}
        {editable && codeUi?.kind === 'language' && (
          <CodeLanguageMenuLazy
            current={codeUi.language}
            top={codeUi.top}
            left={codeUi.left}
            onPick={(language) => {
              const view = viewRef.current
              if (view?.editable) setCodeLanguageCommand(codeUi.blockId, language)(view.state, view.dispatch.bind(view))
              closeCodeUi(true)
            }}
            onClose={closeCodeUi}
            closeRef={codeUiCloseRef}
            isTrigger={(target) => isCodeUiTrigger(target, codeUi)}
          />
        )}
        {editable && codeUi && codeUi.kind !== 'language' && (
          <CodeCaptionEditorLazy
            key={`${codeUi.kind}:${codeUi.blockId}`}
            label={blockCaptionOf(codeUi.kind)?.label ?? '코드 캡션'}
            initial={codeUi.caption}
            formatted={codeUi.captionFormatted}
            top={codeUi.top}
            left={codeUi.left}
            width={codeUi.width}
            minHeight={codeUi.minHeight}
            onSave={(text) => {
              const view = viewRef.current
              if (!view?.editable) return
              const save = blockCaptionOf(codeUi.kind)?.save ?? setCodeCaptionCommand
              save(codeUi.blockId, text)(view.state, view.dispatch.bind(view))
            }}
            onClose={closeCodeUi}
            closeRef={codeUiCloseRef}
            isTrigger={(target) => isCodeUiTrigger(target, codeUi)}
          />
        )}
        {/* 이미지의 대체 텍스트(10d-1b · F-12-13) — 편집기 밖. 저장할 때 편집기 명령으로 본문(형식)에 쓴다 · 닫으면 편집기로. */}
        {editable && imageAltUi !== null && (
          <ImageAltDialogLazy
            key={imageAltUi.blockId}
            initial={imageAltUi.alt}
            onSave={(alt) => {
              const view = viewRef.current
              if (view?.editable) setImageAltCommand(imageAltUi.blockId, alt)(view.state, view.dispatch.bind(view))
              setImageAltUi(null)
              view?.focus()
            }}
            onClose={() => {
              setImageAltUi(null)
              viewRef.current?.focus()
            }}
          />
        )}
        {imageViewerUi !== null && <EditorImageViewerLazy {...imageViewerUi} workspaceId={workspaceId} onClose={() => setImageViewerUi(null)} />}
        {/* 콜아웃 아이콘의 고르개(디자인-4c) — 편집기 밖 · 아이콘 칸(24px) 자리의 상자 아래에 선다(고르개는 `top-full`). */}
        {editable && calloutIconUi !== null && (
          <div className="absolute z-30 h-6 w-6" style={{ top: calloutIconUi.top, left: calloutIconUi.left }}>
            <EmojiPickerLazy
              key={calloutIconUi.blockId}
              current={calloutIconUi.current}
              removable={calloutIconUi.current !== null}
              onPick={(emoji) => applyCalloutIcon(calloutIconUi.blockId, emoji)}
              onRandom={() => {
                const { blockId, current } = calloutIconUi
                void loadEmojiCatalog()
                  .then((catalog) => {
                    const entry = randomEmoji(catalog, current)
                    if (entry !== null) applyCalloutIcon(blockId, entry.emoji)
                  })
                  .catch(() => closeCalloutIcon(blockId, true))
              }}
              onRemove={() => applyCalloutIcon(calloutIconUi.blockId, null)}
              onClose={(restoreFocus) => closeCalloutIcon(calloutIconUi.blockId, restoreFocus)}
              isTrigger={(target) => target instanceof Element && target.closest('.blk-callout-icon') !== null}
            />
          </div>
        )}
        {/* 버튼 블록의 설정 창(자동화 5e-1) — 편집기 밖. 라벨은 저장할 때 편집기 명령으로 본문에 쓴다. */}
        {editable && buttonUi !== null && (
          <ButtonBlockSettingsLazy
            key={buttonUi.blockId}
            workspaceId={workspaceId}
            pageId={pageId}
            blockId={buttonUi.blockId}
            initialLabel={buttonUi.label}
            onSaveLabel={(label) => {
              const view = viewRef.current
              if (view?.editable) setButtonLabelCommand(buttonUi.blockId, label)(view.state, view.dispatch.bind(view))
            }}
            onClose={() => setButtonUi(null)}
          />
        )}
        {/* 블록 수식의 입력창(Phase 2 1a) — 편집기 밖 · 프레임 좌표. 같은 블록을 다시 열면 새로 연다(key). */}
        {editable && equationUi !== null && (
          <EquationEditorLazy
            key={`${equationUi.blockId}:${equationUi.index ?? 'block'}`}
            inline={equationUi.index !== null}
            initial={equationUi.initial}
            top={equationUi.top}
            left={equationUi.left}
            width={equationUi.width}
            onSave={(text) => {
              const view = viewRef.current
              if (!view?.editable) return
              const command =
                equationUi.index === null
                  ? setEquationExpressionCommand(equationUi.blockId, text)
                  : setInlineEquationCommand({ blockId: equationUi.blockId, index: equationUi.index }, text)
              command(view.state, view.dispatch.bind(view))
            }}
            onClose={closeEquationUi}
            closeRef={equationCloseRef}
            isTrigger={(target) => isEquationTrigger(target, viewRef.current, equationUi)}
          />
        )}
        {/* 제안 마크의 카드(SG-3) — 편집기 밖 · 프레임 좌표. 보는 사람에게도 선다 · 수락 · 거절은 고칠 수 있을 때만 */}
        {suggestionCard !== null && viewRef.current !== null && (
          <SuggestionCardLazy
            key={suggestionCard.items.map((i) => i.sid).join(',')}
            view={viewRef.current}
            workspaceId={workspaceId}
            pageId={pageId}
            at={suggestionCard}
            canResolve={editable && !suggestOnly}
            onHold={holdSuggestionCard}
            onClose={closeSuggestionCard}
            onError={showSuggestionError}
          />
        )}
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
        <div
          role="dialog"
          aria-label="고른 글자에 코멘트"
          style={{ left: composing.left, top: composing.top + 24 }}
          className="absolute z-20 flex w-72 flex-col gap-2 popover-surface p-3"
        >
          {/* 무엇에 다는지 보여 준다 — 앵커가 나중에 풀리지 않아도 이 글이 패널에 남는다(quoted_text). */}
          <p className="truncate text-xs text-neutral-500">“{composing.quoted}”</p>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void submitComment()
            }}
          >
            <textarea
              aria-label="고른 글자에 남길 코멘트"
              autoFocus
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              rows={2}
              className="rounded border border-neutral-300 bg-transparent p-2 text-sm dark:border-neutral-700"
            />
            <div className="flex gap-1">
              <button
                type="submit"
                className="rounded border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-50 dark:border-neutral-700"
              >
                남기기
              </button>
              <button
                type="button"
                onClick={() => setComposing(null)}
                className="rounded border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700"
              >
                취소
              </button>
            </div>
          </form>
        </div>
      )}

      {mentionUi.open && (
        <ul
          id={MENU_IDS.mention.listbox}
          role="listbox"
          aria-label="멘션"
          aria-busy={isStaleList(mentionUi.query, mentionList)}
          style={{ left: mentionUi.left, top: mentionUi.top }}
          className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
        >
          {mentionRows.length === 0 && (
            // 07 F-07-08: 후보 0건이어도 팝업을 닫지 않는다 — 비어 있다고 말해 준다.
            <li className="px-3 py-1.5 text-sm text-neutral-500">
              {mentionUi.query === '' ? '사람이나 페이지 이름을 입력하세요' : '일치하는 사람 · 그룹 · 페이지가 없습니다'}
            </li>
          )}
          {mentionRows.map((candidate, i) => (
            <li key={`${candidate.kind}:${candidate.id}`}>
              {i === 0 && dateRowCount > 0 && (
                // 날짜 묶음 머리(RM-1) — 날짜 후보가 있을 때만, 사람 · 페이지 위에
                <div className="px-3 pt-1 text-xs text-neutral-400" aria-hidden="true">날짜</div>
              )}
              {i === dateRowCount && dateRowCount > 0 && mentionCandidates.length > 0 && (
                <div className="mt-1 border-t border-neutral-200 px-3 pt-1 text-xs text-neutral-400 dark:border-neutral-700" aria-hidden="true">사람 · 페이지</div>
              )}
              <button
                type="button"
                id={MENU_IDS.mention.option(i)}
                role="option"
                aria-selected={i === mentionUi.index}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickMention(candidate)}
                onMouseEnter={() => setMentionUi((m) => ({ ...m, index: i }))}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                  i === mentionUi.index ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                }`}
              >
                {/* 꼬리표 · 아이콘은 줄어들지 않는다 — 긴 제목이 꼬리표를 "페이 / 지"로 꺾었다(8c-2 화면 확인). */}
                <span className="flex-none whitespace-nowrap text-xs text-neutral-400">{candidate.kind === 'date' ? (candidate.remind === true ? '리마인더' : '날짜') : candidate.kind === 'user' ? '사람' : candidate.kind === 'group' ? '그룹' : candidate.database === true ? '데이터베이스' : '페이지'}</span>
                {candidate.kind === 'page' && <PageIconView icon={candidate.icon} fallback glyph={candidate.database === true ? DATABASE_GLYPH : undefined} />}
                {candidate.kind === 'user' && <PersonAvatar userId={candidate.id} name={candidate.label} avatarUrl={candidate.avatarUrl} size={18} />}
                {candidate.kind === 'date' ? (
                  <span data-testid={candidate.remind === true ? 'mention-remind-option' : 'mention-date-option'} data-date={candidate.start}>
                    {candidate.label}
                    <span className="ml-2 text-xs text-neutral-400">{candidate.start}</span>
                  </span>
                ) : candidate.kind === 'group' ? (
                  <span data-testid="mention-group-option" data-group-id={candidate.id}>
                    @{candidate.label}
                    <span className="ml-2 text-xs text-neutral-400" data-testid="mention-group-count">{groupMemberCountLabel(candidate.memberCount)}</span>
                  </span>
                ) : (
                  <span>{candidate.kind === 'user' ? `@${candidate.label}` : candidate.label || '제목 없음'}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {pasteRange !== null && PasteUrlMenu !== null && viewRef.current !== null && (
        <PasteUrlMenu view={viewRef.current} range={pasteRange} workspaceId={workspaceId} env={PASTE_URL_ENV} />
      )}

      {emojiUi.open && emojiPopup && (
        <ul
          id={MENU_IDS.emoji.listbox}
          role="listbox"
          aria-label="커스텀 이모지"
          data-testid="emoji-menu"
          style={{ left: emojiUi.left, top: emojiUi.top }}
          className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
        >
          {emojiCandidates.map((entry, i) => (
            <li key={entry.id}>
              <button
                type="button"
                id={MENU_IDS.emoji.option(i)}
                role="option"
                data-testid="emoji-menu-option"
                data-emoji-id={entry.id}
                aria-selected={i === Math.min(emojiUi.index, emojiCandidates.length - 1)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickEmoji(entry)}
                onMouseEnter={() => setEmojiUi((m) => ({ ...m, index: i }))}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                  i === Math.min(emojiUi.index, emojiCandidates.length - 1) ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 세션으로 인증되는 우리 경로(아이콘 · 본문의 이모지와 같다) */}
                <img src={customEmojiImagePath(workspaceId, entry.id)} alt="" className="h-5 w-5 flex-none object-contain" />
                <span className="truncate font-mono">:{entry.name}:</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {menu.open && items.length > 0 && (
        <ul
          id={MENU_IDS.slash.listbox}
          role="listbox"
          aria-label="블록 삽입"
          style={{ left: menu.left, top: menu.top }}
          className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
        >
          {items.map((command, i) => (
            <li key={command.id}>
              <button
                type="button"
                id={MENU_IDS.slash.option(i)}
                role="option"
                aria-selected={i === menu.index}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execute(command)}
                onMouseEnter={() => setMenu((m) => ({ ...m, index: i }))}
                className={`block w-full px-3 py-1.5 text-left text-sm ${
                  i === menu.index ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                }`}
              >
                {command.label}
                <span className="ml-2 text-xs text-neutral-400">{command.group}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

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
