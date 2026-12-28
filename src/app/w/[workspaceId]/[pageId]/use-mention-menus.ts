/**
 * `@` 멘션 · `:` 커스텀 이모지 · 붙여넣은 주소 메뉴의 상태와, 트랜잭션마다 메뉴(슬래시 포함)를 맞추는 일 — `body-editor.tsx` 에서
 * 나눴다(HC-7). 키 조작과 화면은 그쪽에 있다.
 */

import { useCallback, useEffect, useRef, useState, type ComponentType, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import type { PageIcon } from '@/lib/block/page-icon'
import type { comboboxKey } from '@/lib/editor/combobox-a11y'
import { browserTimeZone } from '@/lib/editor/date-mention'
import { emojiMenuState, insertCustomEmoji, replaceColonEmoji } from '@/lib/editor/emoji-menu'
import type { EmojiLabel } from '@/lib/editor/mention-label'
import { insertMention, mentionMenuState, type MentionPick } from '@/lib/editor/mention-menu'
import type { pasteUrlKey, PasteUrlRange } from '@/lib/editor/paste-url'
import { slashMenuState } from '@/lib/editor/slash-menu'
import { mentionIdsIn, mergePageIcons, placeOf } from './body-editor-measure'

export type MenuUi = { open: boolean; query: string; index: number; left: number; top: number }

export const CLOSED_MENU: MenuUi = { open: false, query: '', index: 0, left: 0, top: 0 }

type MentionCandidate = { kind: 'user' | 'page' | 'group'; id: string; label: string; icon: PageIcon | null; avatarUrl?: string | null; memberCount?: number; database?: true }
/** `@` 메뉴의 한 줄 — 사람 · 페이지(서버가 준 후보) 또는 날짜(RM-1 · 친 글에서 그 자리에서 읽은 것 · `id` 는 `start`). */
export type MentionRow = MentionCandidate | { kind: 'date'; id: string; label: string; start: string; remind?: boolean }

type MentionUi = { open: boolean; query: string; index: number; left: number; top: number }

const CLOSED_MENTION: MentionUi = { open: false, query: '', index: 0, left: 0, top: 0 }

// 주소를 붙여넣은 뒤의 메뉴(EM-2) — 판은 붙여넣은 때만 받는다(번들 예산). 열린 범위는 플러그인이 쥔다.
type PasteUrlMenuProps = { view: EditorView; range: PasteUrlRange; workspaceId: string; env: { key: typeof pasteUrlKey; comboboxKey: typeof comboboxKey; separate: (state: EditorState) => void } }
const loadPasteUrlMenu = () => import('./paste-url-menu')

/** `:` 커스텀 이모지 메뉴(7c-3b) — 자리 · 쿼리 · 고른 줄. 후보는 이모지 목록에서 곧바로 찾는다(`searchCustomEmoji`). */
type EmojiUi = { open: boolean; query: string; index: number; left: number; top: number }

const CLOSED_EMOJI: EmojiUi = { open: false, query: '', index: 0, left: 0, top: 0 }

type ListedEmoji = { readonly id: string; readonly name: string }

/** 07 F-07-08: "debounce(~150ms)". 한글은 한 글자가 곧 한 음절이라 짧은 쪽을 고른다. */
const MENTION_DEBOUNCE_MS = 150

export function useMentionMenus({
  workspaceId,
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
  // 후보와 그것이 어느 검색어의 답인가를 함께 둔다(FX-26) — `for` 가 null 이면 아직 답이 온 적이 없다
  const [mentionList, setMentionList] = useState<{ items: MentionCandidate[]; for: string | null; failed?: boolean }>({ items: [], for: null })
  /** Enter 를 누른 때의 캐럿 — 그 사이에 옮겨 갔으면 넣지 않는다. */
  const mentionEnterAt = useRef(0)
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
  }, [viewRef, mentionLabelsRef, pageIconsRef, mentionDatabasesRef])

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
  }, [setMenu])

  return {
    composingIme,
    mentionUi,
    setMentionUi,
    pasteRange,
    setPasteRange,
    PasteUrlMenu,
    mentionList,
    mentionEnterAt,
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
