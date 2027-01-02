/**
 * 멘션(`@` · `[[` · `+`) · `:` 커스텀 이모지 · 붙여넣은 주소 메뉴의 상태와, 트랜잭션마다 메뉴(슬래시 포함)를 맞추는 일 —
 * `body-editor.tsx` 에서 나눴다(HC-7). 멘션 목록의 줄과 키 조작도 여기다(WL-1) · 보이는 것은 `mention-menu-list.tsx`.
 * 슬래시 · 이모지의 키 조작은 `body-editor.tsx` 에, 화면은 `body-editor-popups.tsx` 에 있다.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { useRouter } from 'next/navigation'

import type { PageIcon } from '@/lib/block/page-icon'
import type { comboboxKey } from '@/lib/editor/combobox-a11y'
import { localDateString } from '@/lib/editor/date-mention'
import { dateMentionCandidates, reminderMentionCandidates } from '@/lib/editor/date-mention-candidates'
import { emojiMenuState, insertCustomEmoji, replaceColonEmoji } from '@/lib/editor/emoji-menu'
import type { EmojiLabel } from '@/lib/editor/mention-label'
import {
  canCreateSubPageAt,
  closeMentionMenu,
  dateMentionPick,
  insertMention,
  mentionChipTransaction,
  mentionMenuState,
  samePageTitle,
  type MentionMenuState,
  type MentionPick,
  type MentionTrigger,
} from '@/lib/editor/mention-menu'
import type { pasteUrlKey, PasteUrlRange } from '@/lib/editor/paste-url'
import { slashMenuState } from '@/lib/editor/slash-menu'
import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'
import { caretMenuPlace, mentionIdsIn, mergePageIcons, type Status } from './body-editor-measure'

export type MenuUi = { open: boolean; query: string; index: number; left: number; top: number }

export const CLOSED_MENU: MenuUi = { open: false, query: '', index: 0, left: 0, top: 0 }

type MentionCandidate = { kind: 'user' | 'page' | 'group'; id: string; label: string; icon: PageIcon | null; avatarUrl?: string | null; memberCount?: number; database?: true }
/**
 * 멘션 목록의 한 줄 — 사람 · 페이지(서버가 준 후보) · 날짜(RM-1 · 친 글에서 그 자리에서 읽은 것 · `id` 는 `start`) ·
 * 새 페이지(WL-1 · `label` 이 만들 제목 · 맨 끝).
 */
export type MentionRow =
  | MentionCandidate
  | { kind: 'date'; id: string; label: string; start: string; remind?: boolean }
  | { kind: 'new'; id: 'new'; label: string }

/** `subPage` 는 캐럿 자리에 하위 페이지를 둘 수 있는가(`canCreateSubPageAt` — 트랜잭션마다 잰다). */
type MentionUi = { open: boolean; trigger: MentionTrigger; query: string; subPage: boolean; index: number; left: number; top: number }

const CLOSED_MENTION: MentionUi = { open: false, trigger: '@', query: '', subPage: false, index: 0, left: 0, top: 0 }

/** `for` 가 null 이면 아직 답이 온 적이 없다. `pagesOnly` 는 어느 물음의 답인가(`[[` · `+` 와 `@` 는 답이 다르다). */
type MentionList = { items: MentionCandidate[]; for: string | null; pagesOnly: boolean; failed?: boolean }

// 주소를 붙여넣은 뒤의 메뉴(EM-2) — 판은 붙여넣은 때만 받는다(번들 예산). 열린 범위는 플러그인이 쥔다.
type PasteUrlMenuProps = { view: EditorView; range: PasteUrlRange; workspaceId: string; env: { key: typeof pasteUrlKey; comboboxKey: typeof comboboxKey; separate: (state: EditorState) => void } }
const loadPasteUrlMenu = () => import('./paste-url-menu')

/** `:` 커스텀 이모지 메뉴(7c-3b) — 자리 · 쿼리 · 고른 줄. 후보는 이모지 목록에서 곧바로 찾는다(`searchCustomEmoji`). */
type EmojiUi = { open: boolean; query: string; index: number; left: number; top: number }

const CLOSED_EMOJI: EmojiUi = { open: false, query: '', index: 0, left: 0, top: 0 }

type ListedEmoji = { readonly id: string; readonly name: string }

const inWikiLink = (view: EditorView): boolean => {
  const mention = mentionMenuState(view.state)
  return mention.active && mention.trigger === '[['
}

/** 07 F-07-08: "debounce(~150ms)". 한글은 한 글자가 곧 한 음절이라 짧은 쪽을 고른다. */
const MENTION_DEBOUNCE_MS = 150

export function useMentionMenus({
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
}: {
  workspaceId: string
  pageId: string
  editable: boolean
  suggesting: boolean
  setStatus: Dispatch<SetStateAction<Status>>
  router: ReturnType<typeof useRouter>
  pageRefTitlesRef: RefObject<Map<string, string | null>>
  viewRef: RefObject<EditorView | null>
  mentionLabelsRef: RefObject<{
    users: Map<string, string | null>
    groups: Map<string, string | null>
    pages: Map<string, string | null>
    emoji: Map<string, EmojiLabel | null>
  }>
  pageIconsRef: RefObject<Map<string, PageIcon>>
  pageVerifiedRef: RefObject<Set<string>>
  mentionDatabasesRef: RefObject<Set<string>>
  refreshingLabelsRef: RefObject<boolean>
  redrawNodeViews: () => void
  setMenu: Dispatch<SetStateAction<MenuUi>>
}) {
  /** 한글 IME 조합 중인가 — 조합 중에는 후보를 묻지 않는다(07 F-07-08: "조합 중 문자열로 질의하면 후보가 요동침"). */
  const composingIme = useRef(false)
  const candidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** `@` 멘션 메뉴 — 트리거 · 쿼리는 플러그인이(`editor/mention-menu.ts`), 후보 · 팝업 · 키는 여기가. */
  const [mentionUi, setMentionUi] = useState<MentionUi>(CLOSED_MENTION)
  const [pasteRange, setPasteRange] = useState<PasteUrlRange | null>(null)
  const [PasteUrlMenu, setPasteUrlMenu] = useState<ComponentType<PasteUrlMenuProps> | null>(null)
  // 후보와 그것이 어느 검색어의 답인가를 함께 둔다(FX-26)
  const [mentionList, setMentionList] = useState<MentionList>({ items: [], for: null, pagesOnly: false })
  /** 같은 목록 — `]]` 를 읽는 동기화(편집기를 만들 때 한 번 붙는다)가 읽는다. */
  const mentionListRef = useRef(mentionList)
  useLayoutEffect(() => {
    mentionListRef.current = mentionList
  }, [mentionList])
  /** Enter 를 누른 때의 캐럿 — 그 사이에 옮겨 갔으면 넣지 않는다. */
  const mentionEnterAt = useRef(0)
  /** 이번에 연 목록에서 ↑↓ 를 눌렀는가 — `+` 만 치고 누른 Enter 를 가른다. */
  const mentionArrowed = useRef(false)
  /** 새 페이지를 만드는 중 — 두 번 만들지 않는다. */
  const creatingPage = useRef(false)
  const [emojiUi, setEmojiUi] = useState<EmojiUi>(CLOSED_EMOJI)
  /** 이 워크스페이스의 살아 있는 이모지 — `:` 메뉴가 열릴 때마다 다시 읽는다(다른 사람이 방금 올린 것도). 아직 모르면 null. */
  const [emojiList, setEmojiList] = useState<readonly ListedEmoji[] | null>(null)
  /** 같은 목록 — 트랜잭션마다 불리는 동기화(편집기를 만들 때 한 번 붙는다)가 읽는다. */
  const emojiListRef = useRef<readonly ListedEmoji[] | null>(null)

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
    [workspaceId, redrawNodeViews, mentionLabelsRef, pageIconsRef, pageVerifiedRef, mentionDatabasesRef, refreshingLabelsRef],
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
    [refreshMentionLabels, mentionLabelsRef],
  )

  /** 후보를 묻는다 — 디바운스 뒤에, IME 조합 중이 아닐 때만. */
  const fetchMentionCandidates = useCallback(
    (query: string, trigger: MentionTrigger) => {
      const pagesOnly = trigger !== '@'
      if (candidateTimerRef.current !== null) clearTimeout(candidateTimerRef.current)
      candidateTimerRef.current = setTimeout(() => {
        candidateTimerRef.current = null
        if (composingIme.current) return
        void (async () => {
          let found: MentionCandidate[] | null = null
          try {
            const res = await fetch(`/api/workspaces/${workspaceId}/mention-candidates?q=${encodeURIComponent(query)}${pagesOnly ? '&kinds=page' : ''}`)
            if (res.ok) found = ((await res.json()) as { candidates?: MentionCandidate[] }).candidates ?? []
          } catch {
            // 후보가 없다고 입력을 막지 않는다 — 팝업은 열린 채 비어 있다.
          }
          // 늦게 온 답은 버린다 — 그 사이 쿼리가 바뀌었을 수 있다. 실패는 앞 목록을 둔다.
          setMentionUi((m) => {
            if (!m.open || m.query !== query || (m.trigger !== '@') !== pagesOnly) return m
            setMentionList((list) => ({ items: found ?? list.items, for: query, pagesOnly, failed: found === null }))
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
      if (inWikiLink(view)) {
        setEmojiUi((prev) => (prev.open ? CLOSED_EMOJI : prev))
        return
      }
      const at = caretMenuPlace(view)
      setEmojiUi((prev) => {
        if (!prev.open) void loadEmojiList()
        return { open: true, query: state.query, index: prev.open && prev.query === state.query ? prev.index : 0, ...at }
      })
    },
    [loadEmojiList, viewRef, mentionLabelsRef],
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

  /**
   * 고른 후보의 이름을 맵에 **먼저** 넣는다. 노드에는 id 뿐이라 맵에 없으면 노드 뷰가 "…" 을 그린다 — 방금 고른 이름을 서버에
   * 다시 물을 이유가 없다. 역인덱스는 여기서 쓰지 않는다 — 프로젝터가 쓴다(정본 L1).
   */
  const rememberPick = useCallback((candidate: MentionCandidate) => {
    const map =
      candidate.kind === 'user' ? mentionLabelsRef.current.users : candidate.kind === 'group' ? mentionLabelsRef.current.groups : mentionLabelsRef.current.pages
    map.set(candidate.id, candidate.label)
    // 아이콘도 — 후보는 서버가 권한으로 거른 것이다(8c-2).
    if (candidate.kind === 'page') {
      mergePageIcons(pageIconsRef.current, [candidate.id], candidate.icon === null ? {} : { [candidate.id]: candidate.icon })
      // 데이터베이스 후보면 칩이 곧바로 표로 그려지게(DM-1) — 후보가 실어 온 사실을 맵에 넣는다
      if (candidate.database === true) mentionDatabasesRef.current.add(candidate.id)
    }
  }, [mentionLabelsRef, pageIconsRef, mentionDatabasesRef])

  /** `[[제목]]` — 지금 목록이 그 글의 답이고 첫 후보가 꼭 그 제목이면 멘션으로 바꾼다. 아니면 친 글을 둔다(WL-1). */
  const closeWikiLink = useCallback((closed: NonNullable<MentionMenuState['closed']>) => {
    const list = mentionListRef.current
    const first = list.items.find((item) => item.kind === 'page')
    if (!list.pagesOnly || list.failed || list.for !== closed.title || first === undefined || !samePageTitle(closed.title, first.label)) return
    // 이 트랜잭션이 끝난 뒤에 — 디스패치 안에서 다시 디스패치하지 않는다(`:` 와 같다). 그 사이 글이 바뀌었으면 손대지 않는다
    queueMicrotask(() => {
      const view = viewRef.current
      if (view === null || closed.to > view.state.doc.content.size) return
      if (view.state.doc.textBetween(closed.from, closed.to) !== `[[${closed.title}]]`) return
      rememberPick(first)
      const tr = mentionChipTransaction(view.state, closed.from, closed.to, { kind: 'page', id: first.id })
      if (tr !== null) view.dispatch(tr)
    })
  }, [viewRef, rememberPick])

  const syncMentionMenu = useCallback(
    (view: EditorView) => {
      const state = mentionMenuState(view.state)
      if (!state.active) {
        setMentionUi((prev) => (prev.open ? CLOSED_MENTION : prev))
        if (state.closed !== undefined) closeWikiLink(state.closed)
        return
      }
      const at = caretMenuPlace(view)
      const subPage = canCreateSubPageAt(view.state)
      setMentionUi((prev) => {
        const same = prev.trigger === state.trigger && prev.query === state.query
        if (!prev.open) mentionArrowed.current = false
        if (!prev.open || !same) fetchMentionCandidates(state.query, state.trigger)
        return { open: true, trigger: state.trigger, query: state.query, subPage, index: prev.open && same ? prev.index : 0, ...at }
      })
    },
    [fetchMentionCandidates, closeWikiLink],
  )

  /** 후보를 고른다 — `트리거 + 친 글` 을 멘션 노드로 바꾼다(`insertMention`, 한 트랜잭션). */
  const pickMention = useCallback((candidate: MentionRow) => {
    const view = viewRef.current
    if (!view) return
    if (candidate.kind === 'new') {
      if (creatingPage.current) return
      creatingPage.current = true
      view.focus()
      // 조각은 편집기가 서자마자 받아 둔다(`prefetchEditorPopups`)
      void import('./mention-new-page')
        .then(({ createMentionPage }) =>
          createMentionPage({
            workspaceId,
            pageId,
            title: candidate.label,
            viewRef,
            setStatus,
            onCreated: (id, title) => {
              pageRefTitlesRef.current.set(id, title)
              mentionLabelsRef.current.pages.set(id, title)
              router.refresh()
            },
          }),
        )
        .catch(() => setStatus({ kind: 'error', message: '연결에 실패해 하위 페이지를 만들지 못했습니다.' }))
        .finally(() => {
          creatingPage.current = false
        })
      return
    }
    if (candidate.kind === 'date') {
      // 날짜는 값 자체가 내용이다 — 맵에 넣을 이름이 없다(라벨은 그리는 쪽이 만든다 · RM-1)
      // 리마인더 후보(RM-2)는 리드 0 · 지금 브라우저의 타임존 — 받는 사람은 이 update 를 쓰는 사람이다(서버가 투영에서 정한다)
      insertMention(view.state, view.dispatch.bind(view), dateMentionPick(candidate.start, candidate.remind === true))
      view.focus()
      return
    }
    rememberPick(candidate)
    const pick: MentionPick = { kind: candidate.kind, id: candidate.id }
    insertMention(view.state, view.dispatch.bind(view), pick)
    view.focus()
  }, [viewRef, rememberPick, workspaceId, pageId, setStatus, router, pageRefTitlesRef, mentionLabelsRef])

  // ── 멘션 목록의 줄과 키 ──────────────────────────────────────────────
  const pagesOnly = mentionUi.trigger !== '@'
  /** 지금 목록이 이 물음의 답인가 — `@` 의 답은 `[[` 의 답이 아니다. */
  const mentionAnswer = mentionList.pagesOnly === pagesOnly ? mentionList : null
  const mentionBusy = isStaleList(mentionUi.query, mentionAnswer)

  // 날짜(친 글에서 곧바로 읽는다 · 서버에 묻지 않는다)가 사람 · 페이지 **위에**, 새 페이지(WL-1)가 맨 끝. 위/아래 · Enter 가 이 한 줄 목록으로 돈다.
  const mentionRows = useMemo<MentionRow[]>(() => {
    if (!mentionUi.open) return []
    const found = pagesOnly ? mentionList.items.filter((item) => item.kind === 'page') : mentionList.items
    const title = mentionUi.query.trim()
    const create: MentionRow[] = title !== '' && editable && !suggesting && mentionUi.subPage ? [{ kind: 'new', id: 'new', label: title }] : []
    if (pagesOnly) return [...found, ...create]
    const today = localDateString()
    // `remind내일` · `리마인더내일` · `알림내일`(RM-2) — 날짜 후보 위에 "리마인더: 내일 오전 9시"
    const reminds = reminderMentionCandidates(mentionUi.query, today).map((d) => ({ kind: 'date' as const, id: `remind:${d.start}`, label: d.label, start: d.start, remind: true }))
    const dates = dateMentionCandidates(mentionUi.query, today).map((d) => ({ kind: 'date' as const, id: d.start, label: d.label, start: d.start }))
    return [...reminds, ...dates, ...found, ...create]
  }, [mentionUi.open, mentionUi.query, mentionUi.subPage, pagesOnly, mentionList.items, editable, suggesting])

  /** 편집기에 지금 친 말 — `mentionUi` 는 그린 말이라 늦을 수 있다(FX-37). null 이면 목록이 닫힐 자리다. */
  const liveMention = useCallback((): string | null => {
    const state = viewRef.current === null ? null : mentionMenuState(viewRef.current.state)
    return state?.active === true ? state.query : null
  }, [viewRef])

  // 기억해 둔 Enter(FX-26) — 답이 오면 첫 줄. 캐럿이 옮겨 갔거나 줄이 없으면 아무것도 넣지 않는다. 새 페이지 줄은 **절대 고르지 않는다**
  const mentionPending = useHeldEnter(mentionUi.open ? mentionUi.query : null, mentionAnswer, () => {
    const first = mentionRows[0]
    if (viewRef.current?.state.selection.head === mentionEnterAt.current && first && first.kind !== 'new') pickMention(first)
  }, liveMention)

  // 멘션 목록의 키 조작 — 슬래시 메뉴와 같은 규칙(IME 조합 중엔 손대지 않고, 먹은 키는 에디터까지 보내지 않는다).
  useLayoutEffect(() => {
    if (!mentionUi.open) return
    const onKeyDown = (event: KeyboardEvent) => {
      // 편집기 자체가 포커스를 가진 키만(슬래시 메뉴와 같은 까닭 · 8a-2).
      if (event.target !== viewRef.current?.dom) return
      if (event.isComposing) return
      const typed = liveMention()
      if (typed === null) return
      // `+` 만 치고 누른 Enter 는 글이다 — 닫고 편집기로 넘긴다(WL-1)
      if (event.key === 'Enter' && mentionUi.trigger === '+' && typed === '' && !mentionArrowed.current) {
        const view = viewRef.current
        view.dispatch(closeMentionMenu(view.state.tr))
        return
      }
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) event.stopPropagation()
      const count = Math.max(mentionRows.length, 1)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        mentionArrowed.current = true
        mentionPending.arrow(mentionRows.length > 0)
        const step = event.key === 'ArrowDown' ? 1 : count - 1
        setMentionUi((m) => ({ ...m, index: (m.index + step) % count }))
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const candidate = mentionRows[mentionUi.index]
        mentionEnterAt.current = viewRef.current?.state.selection.head ?? 0
        // 날짜 줄은 그린 글로 만든 것이라 친 글을 다 그렸으면 기다리지 않는다
        if ((candidate?.kind !== 'date' || typed !== mentionUi.query) && mentionPending.enter(event.repeat) !== 'pick') return
        // 새 페이지 줄은 답이 온 뒤에 누른 Enter 만 만든다 — ↑↓ 로 골랐어도
        if (candidate && !(candidate.kind === 'new' && mentionBusy)) pickMention(candidate)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        const view = viewRef.current
        // Esc 는 친 글자(`@온보`)를 남긴 채 닫는다(07 F-07-08 엣지 표).
        if (view) view.dispatch(closeMentionMenu(view.state.tr))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [mentionUi.open, mentionUi.trigger, mentionUi.query, mentionUi.index, mentionRows, mentionBusy, pickMention, mentionPending, viewRef, liveMention])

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
  }, [viewRef, mentionLabelsRef])

  const syncMenu = useCallback((view: EditorView) => {
    const state = slashMenuState(view.state)
    // `[[` 는 빈칸을 품어 그 안에서 `/` 가 열릴 수 있다 — 링크를 치는 중이면 목록은 하나다
    if (!state.active || inWikiLink(view)) {
      setMenu((prev) => (prev.open ? CLOSED_MENU : prev))
      return
    }
    // 캐럿 위치에 띄운다. 뷰포트 아래쪽이면 위로 뒤집는 것은 CSS 가 한다.
    const at = caretMenuPlace(view)
    setMenu((prev) => ({
      open: true,
      query: state.query,
      // 쿼리가 바뀌면 선택을 첫 항목으로 되돌린다.
      index: prev.query === state.query ? prev.index : 0,
      ...at,
    }))
  }, [setMenu])

  return {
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
  }
}
