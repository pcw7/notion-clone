'use client'

/**
 * 코멘트 패널 — F-05-08 (코멘트 4조각)
 *
 * 판정과 저장은 전부 서버 명령에 있다(`src/lib/comment/`). 이 파일은 **목록과 호출만** 한다 — 공유 패널과 같은 규칙이다.
 * 화면이 권한 규칙을 한 줄이라도 갖기 시작하면 서버와 어긋나고, 어긋난 쪽이 더 관대하면 그게 사고다. 그래서 무엇을
 * 그릴지는 서버가 준 `canComment` · `canResolve` 만 보고 정한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 열림 / 해결됨을 **서버에 물어** 가른다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 05 F-05-08: *"해결된 코멘트는 공개 API로 조회할 수 없다 — Retrieve comments는 open 스레드만 반환한다. 즉 `resolved`가
 * 조회 필터의 1급 축이다."* 받아 온 목록을 화면에서 거르지 않고 `?resolved=` 로 다시 읽는다 — 거르는 규칙이 두 벌이
 * 되면 "해결했는데 아직 보인다"가 생긴다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 지운 코멘트는 **자리만** 남는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 서버가 내용을 비우고 행만 남긴다(불변식 D3 · §3.3-126). 화면은 그 자리를 "삭제된 코멘트"로 그린다 — 스레드의 순서와
 * 맥락이 그 자리에 있기 때문이다. 마지막 살아 있는 코멘트를 지우면 스레드째 사라진다(서버가 한다).
 */

import { PersonAvatar } from '@/app/person-avatar'
import { useCallback, useEffect, useState } from 'react'

import dynamic from 'next/dynamic'
import type { EmojiLabel, ReactionView } from './comment-reactions'
import { overlapMessages, previewOf } from '@/lib/comment/overlap-messages'
import { withViaApi } from '@/lib/api/via-api'
import type { PageIcon } from '@/lib/block/page-icon'
import { CommentField } from './comment-field'
import { CommentText } from './comment-text'
import { CommentFileList, useCommentFiles } from './comment-attachments'
import { commentSummary, type CommentFile } from '@/lib/comment/comment-files'
import type { MentionNames } from '@/lib/comment/comment-schema'
import { customEmojiIdOf } from '@/lib/editor/mention-label'
import { mentionTarget, type MentionTarget, type RichTextRun } from '@/lib/contracts/rich-text'
import { commentLinkPath } from '@/lib/comment/link'
import { copyText } from '@/lib/editor/copy-text'
import { announceCommentsChanged, revealCommentBlock } from './comment-events'
import { BODY_VIEW_EVENT, type BodyViewRequest } from './word-count-events'
import { blockLabelIn } from '@/lib/comment/block-comment'

/** 블록 스레드의 머리에 쓸 글(KM-1) — 그 페이지의 편집기에서 읽는다. 편집기가 없거나 블록이 없으면 null. */
function blockLabelOf(pageId: string, blockId: string): string | null {
  const detail: BodyViewRequest = { pageId }
  window.dispatchEvent(new CustomEvent<BodyViewRequest>(BODY_VIEW_EVENT, { detail }))
  return detail.view === undefined ? null : blockLabelIn(detail.view.state.doc, blockId)
}

/** 본문에서 눌러 들어온 스레드(들) — `tick` 이 바뀔 때마다 새 누르기다(`comment-panel-control.tsx` 가 만든다). */
export type CommentFocus = {
  readonly tick: number
  readonly id: string | null
  readonly ids: readonly string[] | null
  /** 댓글 링크로 들어왔다(CL-1) — 해결됨 탭 · 본문 자리 · "찾을 수 없습니다" 를 패널이 정한다. */
  readonly fromLink?: boolean
}

// 반응 줄(BD-2) — 패널을 열고 목록이 온 뒤에야 선다 · 단추에 올리거나 패널을 열면 미리 받는다
const CommentReactions = dynamic(() => import('./comment-reactions').then((m) => m.CommentReactions))
const prefetchReactions = (): void => {
  void import('./comment-reactions').catch(() => undefined)
}

type CommentView = {
  id: string
  authorId: string
  /** 개인 토큰으로 단 코멘트(AC-4) — 작성자 이름 뒤에 "API 로". */
  viaApi?: boolean
  richText: RichTextRun[]
  files: CommentFile[]
  deleted: boolean
  createdAt: string
  editedAt: string | null
  /** 이모지마다 누른 사람(누른 순) — 7c-3d-1 이 그린다. */
  reactions?: ReactionView[]
}

type DiscussionView = {
  id: string
  blockId: string
  onPage: boolean
  orphaned: boolean
  resolved: boolean
  createdBy: string
  createdAt: string
  anchor: { quotedText: string; range: { start: number; end: number; text: string } | null } | null
  comments: CommentView[]
}

type PanelState = {
  discussions: DiscussionView[]
  canComment: boolean
  canResolve: boolean
  subscription: { level: string; source: string | null }
  me: string
  members: { userId: string; name: string; avatarUrl?: string | null }[]
  /** 반응에 나온 커스텀 이모지의 이름(7c-3d-2) — 지운 것도. 이 워크스페이스에 없으면 null. */
  emoji?: Record<string, EmojiLabel | null>
}

const LEVELS: readonly { value: string; label: string }[] = [
  { value: 'all_comments', label: '모든 코멘트' },
  { value: 'replies_and_mentions', label: '답글만' },
  { value: 'none', label: '받지 않기' },
]

const EMPTY_FIELD: readonly RichTextRun[] = []

const when = (iso: string): string => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })

export function CommentPanelBody({
  workspaceId,
  pageId,
  resolved,
  setResolved,
  focus,
  onOpenCount,
}: {
  workspaceId: string
  pageId: string
  /** 열림 / 해결됨 탭 — 단추 쪽(`comment-panel-control.tsx`)이 쥔다(닫았다 열어도 남고 · 본문의 코멘트 표시가 열림으로 돌린다). */
  resolved: boolean
  setResolved: (next: boolean) => void
  /** 본문에서 눌러 들어온 스레드(들) — `tick` 이 바뀔 때마다 새 누르기다. */
  focus: CommentFocus
  /** 열린 스레드 수를 새로 읽었다 — 단추의 수가 따라간다. */
  onOpenCount: (count: number) => void
}) {
  const [state, setState] = useState<PanelState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<readonly RichTextRun[]>(EMPTY_FIELD)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyDraft, setReplyDraft] = useState<readonly RichTextRun[]>(EMPTY_FIELD)
  /** 고치는 중 — 서식 · 멘션은 입력칸이 그대로 들고 있다(CF-1). */
  const [editing, setEditing] = useState<{ id: string; value: readonly RichTextRun[] } | null>(null)
  // 입력칸 셋의 파일(CA-1) — 글과 같은 자리에 쥔다
  const draftFiles = useCommentFiles(workspaceId)
  const replyFiles = useCommentFiles(workspaceId)
  const editFiles = useCommentFiles(workspaceId)
  /** 본문의 커스텀 이모지 이름(CF-1) — 반응의 것(`state.emoji`)에 없는 것만 묻는다. */
  const [textEmoji, setTextEmoji] = useState<Record<string, EmojiLabel | null>>({})
  /** 페이지 멘션의 지금 제목(모르거나 볼 수 없으면 null) — 사람은 `members` 에서 읽는다. */
  const [pageTitles, setPageTitles] = useState<Record<string, string | null>>({})
  const [groupNames, setGroupNames] = useState<Record<string, string | null>>({})
  /** 데이터베이스인 멘션(DM-2) — id → 아이콘(없으면 null · 표 글리프). 서버가 볼 수 있는 표만 말한다. */
  const [databases, setDatabases] = useState<Record<string, PageIcon | null>>({})
  /** 본문에서 눌러 들어온 스레드 — 테두리로 표시하고 그리로 스크롤한다. */
  const [focused, setFocused] = useState<string | null>(focus.id)
  /** 겹친 하이라이트를 눌렀을 때 그 자리의 스레드들(HL-1) — 하나만 열면 null. */
  const [choices, setChoices] = useState<CommentFocus['ids']>(focus.ids)
  // 패널이 열려 있는 동안 본문의 표시를 또 누르면 새 누르기다 — 렌더 중에 맞춘다(효과 안의 동기 setState 는 렌더를 연쇄시킨다)
  const [seenTick, setSeenTick] = useState(focus.tick)
  /** 댓글 링크의 스레드가 이 페이지에 없다(CL-1) — 지워졌든 남의 것이든 볼 수 없든 같은 한 줄. */
  const [missing, setMissing] = useState(false)
  /** "링크 복사" 의 알림 — 누른 스레드 밑에만 선다. */
  const [notice, setNotice] = useState<{ id: string; text: string } | null>(null)
  if (seenTick !== focus.tick) {
    setSeenTick(focus.tick)
    setFocused(focus.id)
    setChoices(focus.ids)
    setError(null)
    setMissing(false)
    setNotice(null)
  }

  const pageUrl = `/api/workspaces/${workspaceId}/pages/${pageId}/discussions`
  const actionUrl = `/api/workspaces/${workspaceId}/discussions`

  /**
   * 목록을 다시 읽는다.
   *
   * ⚠ **여기서 오류를 지우지 않는다** — 공유 패널이 같은 실수를 했다. 실패한 조작 뒤에도 목록은 새로 읽어야 하는데,
   * 그때 오류까지 지우면 방금 뜬 문구가 즉시 사라져 아무 일도 안 일어난 것처럼 보인다.
   */
  const load = useCallback(
    async (wantResolved: boolean) => {
      try {
        const res = await fetch(`${pageUrl}?resolved=${wantResolved}`)
        if (!res.ok) {
          setError('코멘트를 불러오지 못했습니다.')
          return
        }
        const data = (await res.json()) as PanelState
        setState(data)
        if (!wantResolved) onOpenCount(data.discussions.length)
      } catch {
        setError('연결에 실패했습니다.')
      }
    },
    [pageUrl, onOpenCount],
  )

  // 몸은 패널을 연 순간에야 마운트된다(BD-5) — 마운트가 목록을 읽는다(열 때 읽는다 · 패널을 안 여는 사람에게 질의를 돌리지 않는다).
  // 탭을 바꾸거나 본문의 코멘트 표시를 누르면(`focus.tick`) 다시 읽는다. 목록이 오기 전에 반응 줄의 청크도 받아 둔다(BD-2).
  useEffect(() => {
    prefetchReactions()
  }, [])
  useEffect(() => {
    let alive = true
    void (async () => {
      let data: PanelState | null = null
      let failure: string | null = null
      try {
        const res = await fetch(`${pageUrl}?resolved=${resolved}`)
        if (res.ok) data = (await res.json()) as PanelState
        else failure = '코멘트를 불러오지 못했습니다.'
      } catch {
        failure = '연결에 실패했습니다.'
      }
      if (!alive) return
      if (data !== null) {
        setState(data)
        if (!resolved) onOpenCount(data.discussions.length)
      } else if (failure !== null) setError(failure)
    })()
    return () => {
      alive = false
    }
  }, [pageUrl, resolved, focus.tick, onOpenCount])

  // 댓글 링크로 들어왔다(CL-1) — 열림 · 해결됨을 한 번에 읽어 그 스레드를 찾는다. 해결됐으면 그 탭으로, 글에 붙었으면 그 블록을 화면에.
  // 첫 로드에서는 편집기가 아직일 수 있어 굴렸다는 답이 올 때까지 되묻는다(10초까지).
  useEffect(() => {
    if (!focus.fromLink) return
    let alive = true
    let timer: number | undefined
    void (async () => {
      let thread: DiscussionView | undefined
      try {
        const res = await fetch(pageUrl)
        if (res.ok) thread = ((await res.json()) as PanelState).discussions.find((d) => d.id === focus.id)
      } catch {
        return // 연결 실패는 위의 목록 읽기가 말한다
      }
      if (!alive) return
      if (thread === undefined) return setMissing(true)
      setResolved(thread.resolved)
      if (thread.onPage || thread.orphaned) return
      const { blockId } = thread
      const reveal = (left: number): void => {
        if (alive && !revealCommentBlock(pageId, blockId) && left > 0) timer = window.setTimeout(reveal, 200, left - 1)
      }
      reveal(50)
    })()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [focus, pageId, pageUrl, setResolved])

  const copyLink = async (discussionId: string): Promise<void> => {
    const url = `${window.location.origin}${commentLinkPath(workspaceId, pageId, discussionId)}`
    const ok = await copyText(url)
    setNotice({ id: discussionId, text: ok ? '댓글 링크를 복사했습니다.' : `복사하지 못했습니다. 이 링크를 직접 복사하세요: ${url}` })
  }

  const send = useCallback(
    async (url: string, body: unknown, method = 'POST'): Promise<boolean> => {
      setBusy(true)
      setError(null)
      try {
        const res = await fetch(url, {
          method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
          setError(data.message ?? MESSAGES[data.error ?? ''] ?? '처리하지 못했습니다.')
          await load(resolved)
          return false
        }
        announceCommentsChanged(pageId)
        await load(resolved)
        return true
      } catch {
        setError('연결에 실패했습니다.')
        return false
      } finally {
        setBusy(false)
      }
    },
    [load, resolved, pageId],
  )

  const nameOf = (userId: string): string =>
    state?.members.find((m) => m.userId === userId)?.name ?? '알 수 없는 사용자'

  // 페이지 멘션의 지금 제목 — 멘션 런에는 id 뿐이다(제목을 저장하지 않는다). 모르는 것만 한 번에 묻는다.
  useEffect(() => {
    if (state === null) return
    const missing = new Set<string>()
    const missingGroups = new Set<string>()
    const missingEmoji = new Set<string>()
    for (const t of state.discussions)
      for (const c of t.comments)
        for (const r of c.richText) {
          const emojiId = customEmojiIdOf(r.mention)
          if (emojiId !== null && !Object.hasOwn(textEmoji, emojiId) && !Object.hasOwn(state.emoji ?? {}, emojiId)) missingEmoji.add(emojiId)
          const m = mentionTarget(r)
          if (m?.kind === 'page' && !Object.hasOwn(pageTitles, m.id)) missing.add(m.id)
          if (m?.kind === 'group' && !Object.hasOwn(groupNames, m.id)) missingGroups.add(m.id)
        }
    if (missing.size === 0 && missingGroups.size === 0 && missingEmoji.size === 0) return
    const ids = [...missing]
    const groupIds = [...missingGroups]
    const emojiIds = [...missingEmoji]
    let alive = true
    fetch(`/api/workspaces/${workspaceId}/mention-labels?pages=${ids.join(',')}&groups=${groupIds.join(',')}&emoji=${emojiIds.join(',')}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { pages?: Record<string, string | null>; groups?: Record<string, string | null>; databases?: Record<string, true>; pageIcons?: Record<string, PageIcon>; emoji?: Record<string, EmojiLabel | null> } | null) => {
        if (!alive || data === null) return
        if (emojiIds.length > 0) setTextEmoji((prev) => ({ ...prev, ...Object.fromEntries(emojiIds.map((id) => [id, data.emoji?.[id] ?? null])) }))
        const dbIds = ids.filter((id) => data.databases?.[id] === true)
        if (dbIds.length > 0) setDatabases((prev) => ({ ...prev, ...Object.fromEntries(dbIds.map((id) => [id, data.pageIcons?.[id] ?? null])) }))
        if (ids.length > 0) setPageTitles((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, data.pages?.[id] ?? null])) }))
        if (groupIds.length > 0) setGroupNames((prev) => ({ ...prev, ...Object.fromEntries(groupIds.map((id) => [id, data.groups?.[id] ?? null])) }))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [state, pageTitles, groupNames, textEmoji, workspaceId])

  /** 멘션이 가리키는 지금 이름 — 사람은 멤버 목록에서, 그룹은 이름 맵에서, 페이지는 제목 맵에서. 모르면 null. */
  const targetName = (t: MentionTarget): string | null =>
    t.kind === 'user'
      ? (state?.members.find((m) => m.userId === t.id)?.name ?? null)
      : t.kind === 'group'
        ? (groupNames[t.id] ?? null)
        : (pageTitles[t.id] ?? null)

  /** 본문 · 입력칸의 멘션이 보일 이름(CF-1 — 그리기는 `comment-text.tsx`). */
  const names: MentionNames = {
    nameOf: targetName,
    emojiOf: (id) => (state?.emoji !== undefined && Object.hasOwn(state.emoji, id) ? state.emoji[id] : textEmoji[id]),
  }

  const showFilter = (wantResolved: boolean) => {
    setResolved(wantResolved)
    setReplyTo(null)
    setEditing(null)
    setMissing(false)
    setNotice(null)
    // 목록은 위의 효과가 `resolved` 가 바뀐 것을 보고 다시 읽는다
  }

  return (
    <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1" role="group" aria-label="코멘트 필터">
              {[
                { value: false, label: '열림' },
                { value: true, label: '해결됨' },
              ].map((tab) => (
                <button
                  key={tab.label}
                  type="button"
                  aria-pressed={resolved === tab.value}
                  onClick={() => showFilter(tab.value)}
                  className={`rounded px-2 py-1 text-xs ${
                    resolved === tab.value
                      ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                      : 'border border-neutral-300 dark:border-neutral-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {state !== null && (
              <label className="flex items-center gap-1 text-xs text-neutral-500">
                알림
                <select
                  aria-label="이 페이지의 알림 받기"
                  value={state.subscription.level}
                  disabled={busy}
                  onChange={(e) => void send(pageUrl, { action: 'subscribe', level: e.target.value })}
                  className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700"
                >
                  {LEVELS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {error !== null && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          {missing && (
            <p role="status" className="text-sm text-neutral-500">
              이 코멘트를 찾을 수 없습니다.
            </p>
          )}

          {state === null && error === null && <p className="text-sm text-neutral-500">불러오는 중…</p>}

          {state !== null && state.discussions.length === 0 && (
            <p className="text-sm text-neutral-500">{resolved ? '해결된 스레드가 없습니다.' : '아직 코멘트가 없습니다.'}</p>
          )}

          {state !== null && choices !== null && !resolved && (() => {
            const picks = choices
              .map((id) => state.discussions.find((d) => d.id === id))
              .filter((d): d is DiscussionView => d !== undefined)
            if (picks.length < 2) return null
            return (
              <div role="group" aria-label={overlapMessages.groupLabel} className="flex flex-col gap-1">
                <p className="text-xs font-medium text-neutral-500">{overlapMessages.title(picks.length)}</p>
                {picks.map((d) => {
                  const first = d.comments.find((c) => !c.deleted)
                  const author = first === undefined ? '' : nameOf(first.authorId)
                  const preview = previewOf(commentSummary(first?.richText.map((r) => r.plain_text ?? '').join('') ?? '', first?.files.length ?? 0))
                  return (
                    <button
                      key={d.id}
                      type="button"
                      data-testid="comment-overlap-choice"
                      data-discussion-id={d.id}
                      aria-label={overlapMessages.choiceLabel(author, preview)}
                      aria-pressed={focused === d.id}
                      onClick={() => setFocused(d.id)}
                      className={`truncate rounded border px-2 py-1 text-left text-xs ${
                        focused === d.id
                          ? 'border-neutral-900 dark:border-neutral-100'
                          : 'border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      {author} · {preview}
                    </button>
                  )
                })}
              </div>
            )
          })()}

          {state !== null &&
            state.discussions.map((thread) => (
              <article
                key={thread.id}
                aria-label="코멘트 스레드"
                data-discussion-id={thread.id}
                ref={(el) => {
                  if (el !== null && focused === thread.id) el.scrollIntoView({ block: 'nearest' })
                }}
                className={`flex flex-col gap-2 rounded-md border p-3 ${
                  focused === thread.id
                    ? 'border-neutral-900 dark:border-neutral-100'
                    : 'border-neutral-200 dark:border-neutral-800'
                }`}
              >
                {thread.anchor !== null && (
                  <p className="text-xs text-neutral-500">
                    {/* 앵커를 풀지 못하면 만들 때의 원문을 보여준다 — 05 F-05-07 이 "반드시 저장한다"고 한 값이다. */}
                    <span className={thread.orphaned ? 'line-through' : ''}>“{thread.anchor.range?.text || thread.anchor.quotedText}”</span>
                    {thread.orphaned && <span className="ml-1">(원본 없음)</span>}
                  </p>
                )}

                {/* 블록 통째에 단 스레드(KM-1) — 무엇을 가리키는지. 누르면 그 블록으로. */}
                {thread.anchor === null && !thread.onPage &&
                  (thread.orphaned ? (
                    <p className="text-xs text-neutral-500">(원본 없음)</p>
                  ) : (
                    <button
                      type="button"
                      data-testid="comment-block-head"
                      onClick={() => revealCommentBlock(pageId, thread.blockId)}
                      className="truncate text-left text-xs text-neutral-500 hover:underline"
                    >
                      {blockLabelOf(pageId, thread.blockId) ?? '블록'}
                    </button>
                  ))}

                {thread.comments.map((comment) => (
                  <div key={comment.id} className="flex flex-col gap-1">
                    <p className="flex items-center gap-1.5 text-xs text-neutral-500" data-testid="comment-author" data-via-api={comment.viaApi === true ? 'true' : undefined}>
                      <PersonAvatar
                        userId={comment.authorId}
                        name={nameOf(comment.authorId)}
                        avatarUrl={state.members.find((m) => m.userId === comment.authorId)?.avatarUrl}
                        size={18}
                      />
                      <span className="min-w-0">
                      {withViaApi(nameOf(comment.authorId), comment.viaApi)} · {when(comment.createdAt)}
                      {comment.editedAt !== null && <span className="ml-1">(수정됨)</span>}
                      </span>
                    </p>

                    {comment.deleted ? (
                      <p className="text-sm text-neutral-400">삭제된 코멘트</p>
                    ) : editing?.id === comment.id ? (
                      <form
                        className="flex flex-col gap-1"
                        onSubmit={(e) => {
                          e.preventDefault()
                          if (busy || editFiles.pending) return // `Mod+Enter` 는 꺼진 단추를 지나친다
                          void send(actionUrl, {
                            action: 'edit',
                            commentId: comment.id,
                            richText: editing.value,
                            fileIds: editFiles.ids,
                          }).then((done) => {
                            if (done) setEditing(null)
                          })
                        }}
                      >
                        <CommentField
                          workspaceId={workspaceId}
                          ariaLabel="코멘트 고치기"
                          value={editing.value}
                          onChange={(value) => setEditing({ id: comment.id, value })}
                          names={names}
                          autoFocus
                          files={editFiles}
                        />
                        <div className="flex gap-1">
                          <button type="submit" disabled={busy || editFiles.pending} className={SMALL_BUTTON}>
                            저장
                          </button>
                          <button type="button" onClick={() => setEditing(null)} className={SMALL_BUTTON}>
                            취소
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        {comment.richText.length > 0 && <CommentText workspaceId={workspaceId} runs={comment.richText} names={names} databases={databases} />}
                        <CommentFileList workspaceId={workspaceId} files={comment.files} />
                        {/* 반응(7c-3d-1 · 정본 §3.9 [보강] 반응 화면) — 누를 수 있는가는 서버가 준 canComment 하나로. */}
                        <CommentReactions
                          workspaceId={workspaceId}
                          reactions={comment.reactions ?? []}
                          me={state.me}
                          nameOf={(userId) => state.members.find((m) => m.userId === userId)?.name ?? null}
                          emojiLabel={(id) => (state.emoji !== undefined && Object.hasOwn(state.emoji, id) ? state.emoji[id] : undefined)}
                          canReact={state.canComment}
                          busy={busy}
                          onToggle={(emoji) => void send(actionUrl, { action: 'react', targetKind: 'comment', targetId: comment.id, emoji })}
                        />
                        {comment.authorId === state.me && (
                          <div className="flex gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                editFiles.reset(comment.files)
                                setEditing({ id: comment.id, value: comment.richText })
                              }}
                              className={SMALL_BUTTON}
                            >
                              고치기
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void send(actionUrl, { action: 'delete', commentId: comment.id })}
                              className={SMALL_BUTTON}
                            >
                              지우기
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}

                <div className="flex items-center gap-1">
                  {state.canComment && replyTo !== thread.id && (
                    <button type="button" onClick={() => setReplyTo(thread.id)} className={SMALL_BUTTON}>
                      답글
                    </button>
                  )}
                  {state.canResolve && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void send(actionUrl, {
                          action: thread.resolved ? 'reopen' : 'resolve',
                          discussionId: thread.id,
                        })
                      }
                      className={SMALL_BUTTON}
                    >
                      {thread.resolved ? '다시 열기' : '해결'}
                    </button>
                  )}
                  <button type="button" data-testid="comment-copy-link" onClick={() => void copyLink(thread.id)} className={`ml-auto ${SMALL_BUTTON}`}>
                    링크 복사
                  </button>
                </div>
                {notice?.id === thread.id && (
                  <p role="status" className="break-all text-xs text-neutral-500">
                    {notice.text}
                  </p>
                )}

                {replyTo === thread.id && (
                  <form
                    className="flex flex-col gap-1"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (busy || replyFiles.pending) return
                      void send(actionUrl, {
                        action: 'reply',
                        discussionId: thread.id,
                        richText: replyDraft,
                        fileIds: replyFiles.ids,
                      }).then((done) => {
                        if (done) {
                          replyFiles.reset()
                          setReplyDraft(EMPTY_FIELD)
                          setReplyTo(null)
                        }
                      })
                    }}
                  >
                    <CommentField workspaceId={workspaceId} ariaLabel="답글" value={replyDraft} onChange={setReplyDraft} files={replyFiles} />
                    <button type="submit" disabled={busy || replyFiles.pending} className={SMALL_BUTTON}>
                      답글 남기기
                    </button>
                  </form>
                )}
              </article>
            ))}

          {state !== null && state.canComment && !resolved && (
            <form
              className="flex flex-col gap-1 border-t border-neutral-200 pt-3 dark:border-neutral-800"
              onSubmit={(e) => {
                e.preventDefault()
                if (busy || draftFiles.pending) return
                void send(pageUrl, {
                  action: 'open',
                  richText: draft,
                  fileIds: draftFiles.ids,
                }).then((done) => {
                  if (done) {
                    draftFiles.reset()
                    setDraft(EMPTY_FIELD)
                  }
                })
              }}
            >
              <CommentField
                workspaceId={workspaceId}
                ariaLabel="새 코멘트"
                value={draft}
                onChange={setDraft}
                placeholder="이 페이지에 코멘트 남기기"
                files={draftFiles}
              />
              <button type="submit" disabled={busy || draftFiles.pending} className={SMALL_BUTTON}>
                코멘트 남기기
              </button>
            </form>
          )}

          {state !== null && !state.canComment && (
            <p className="border-t border-neutral-200 pt-3 text-xs text-neutral-500 dark:border-neutral-800">
              이 페이지에 코멘트를 쓸 권한이 없습니다.
            </p>
          )}
    </>
  )
}

const SMALL_BUTTON =
  'rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800'

const MESSAGES: Readonly<Record<string, string>> = {
  empty: '빈 코멘트는 남길 수 없습니다.',
  forbidden: '권한이 없습니다.',
  not_found: '대상을 찾을 수 없습니다.',
  too_long: '코멘트가 너무 깁니다.',
  invalid_emoji: '이 반응은 남길 수 없습니다.',
  invalid_attachment: '붙일 수 없는 파일이 있습니다.',
}
