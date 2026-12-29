'use client'

/**
 * AI 채팅의 이전 대화 칸(HC-9 — `chat-view.tsx` 에서 나눴다) — 새 대화 · 대화 찾기(QA-3) · 고정 칸 · 최근 칸 · 이름 바꾸기 · 지우기.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [QA-3]
 *
 * 고치는 중 · 지우려는 중인 대화는 이 칸의 상태다. 찾은 결과(`useChatSearch`)는 대화 화면이 든다 — 머리의 "고정" 단추도 그것을 고친다.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

import { searchChats } from '@/lib/ai/chat-client'
import {
  CHAT_SEARCH_LIMIT,
  chatScopeBadge,
  highlightParts,
  normalizeChatSearch,
  splitPinned,
  type ChatScope,
  type ChatSearchHit,
  type ChatSessionSummary,
} from '@/lib/ai/chat-shared'
import { BUTTON, SMALL, composing } from './chat-message'

/** 행의 범위 표지(QA-4) — 고른 출처의 수만. 워크스페이스 전체는 없다. */
function ScopeBadge({ scope }: { scope: ChatScope }) {
  const badge = chatScopeBadge(scope)
  if (badge === null) return null
  return (
    <span data-testid="ai-chat-session-scope" className="shrink-0 rounded bg-neutral-100 px-1 text-[10px] leading-4 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
      {badge}
    </span>
  )
}

/** 찾은 말을 칠한 글(QA-3). */
function Highlighted({ text, query }: { text: string; query: string }) {
  return highlightParts(text, query).map((p, i) =>
    p.hit ? (
      <mark key={i} data-testid="ai-chat-search-mark" className="rounded bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-700/60">
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  )
}

type ChatSearchResults = { readonly q: string; readonly hits: ChatSearchHit[] | null } | null

/** 대화 찾기(QA-3) — 친 글 · 받은 결과(그 결과의 검색어와 함께 — 다르면 찾는 중). */
export function useChatSearch(workspaceId: string) {
  const [searchText, setSearchText] = useState('')
  const [results, setResults] = useState<ChatSearchResults>(null)
  // 치기를 멈추면(0.2초) 찾는다 · 앞의 요청은 버린다. 빈 검색어면 찾지 않는다(목록이 보인다)
  const searchQuery = normalizeChatSearch(searchText)
  useEffect(() => {
    if (searchQuery === null) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      void searchChats(workspaceId, searchQuery, stop.signal).then((hits) => {
        if (!stop.signal.aborted) setResults({ q: searchQuery, hits })
      })
    }, 200)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [workspaceId, searchQuery])
  return { searchText, setSearchText, searchQuery, results, setResults }
}

export function ChatSessionList({
  workspaceId,
  sessions,
  setSessions,
  sessionId,
  streaming,
  search,
  setTitle,
  setNotice,
  onOpen,
  onNew,
  onTogglePin,
}: {
  workspaceId: string
  sessions: ChatSessionSummary[]
  setSessions: Dispatch<SetStateAction<ChatSessionSummary[]>>
  sessionId: string | null
  /** 답이 흐르는 동안에는 대화를 바꾸지 않는다. */
  streaming: boolean
  search: ReturnType<typeof useChatSearch>
  setTitle: (title: string | null) => void
  setNotice: (notice: string | null) => void
  onOpen: (id: string) => Promise<void>
  onNew: () => void
  onTogglePin: (id: string, pinnedNow: boolean) => Promise<void>
}) {
  const { searchText, setSearchText, searchQuery, results, setResults } = search
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)

  const rename = async (id: string) => {
    const next = renameText.trim()
    setRenaming(null)
    if (next === '') return
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: next }),
    }).catch(() => null)
    const body = (await res?.json().catch(() => null)) as { session?: ChatSessionSummary } | null
    if (!res?.ok || body?.session === undefined) {
      setNotice(res?.status === 400 ? '이름은 1~60자로 쓰세요.' : '이름을 바꾸지 못했습니다.')
      return
    }
    const renamed = body.session
    setSessions((list) => list.map((s) => (s.id === id ? { ...s, title: renamed.title } : s)))
    setResults((r) => (r === null || r.hits === null ? r : { ...r, hits: r.hits.map((h) => (h.id === id ? { ...h, title: renamed.title } : h)) }))
    if (id === sessionId) setTitle(renamed.title)
  }

  const remove = async (id: string) => {
    setDeleting(null)
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/sessions/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok && res?.status !== 404) {
      setNotice('대화를 지우지 못했습니다.')
      return
    }
    setSessions((list) => list.filter((s) => s.id !== id))
    setResults((r) => (r === null || r.hits === null ? r : { ...r, hits: r.hits.filter((h) => h.id !== id) }))
    if (id === sessionId) onNew()
  }

  // 고정 칸 · 최근 칸(QA-3) — 고정한 대화는 최근 칸에 다시 서지 않는다
  const { pinned, recent } = splitPinned(sessions)

  /** 이전 대화의 한 줄 — 열기 · 이름 · 고정(QA-3) · 지우기. 고정 칸과 최근 칸이 같이 쓴다. */
  const sessionRow = (s: ChatSessionSummary) => (
    <li key={s.id} data-testid="ai-chat-session" data-session-id={s.id} data-pinned={s.pinnedAt !== null ? 'true' : undefined} className="group flex flex-col">
      {renaming === s.id ? (
        <input
          data-testid="ai-chat-rename-input"
          aria-label="대화 이름"
          autoFocus
          maxLength={60}
          value={renameText}
          onChange={(e) => setRenameText(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'Enter') void rename(s.id)
            else if (e.key === 'Escape') setRenaming(null)
          }}
          onBlur={() => setRenaming(null)}
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950"
        />
      ) : (
        <div className={`flex items-center rounded ${s.id === sessionId ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}>
          <button
            type="button"
            data-testid="ai-chat-session-open"
            aria-current={s.id === sessionId ? 'page' : undefined}
            disabled={streaming}
            className="flex min-w-0 flex-1 items-center gap-1 rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 disabled:opacity-60 dark:hover:bg-neutral-800"
            onClick={() => void onOpen(s.id)}
          >
            <span className="min-w-0 flex-1 truncate">{s.title}</span>
            <ScopeBadge scope={s.scope} />
          </button>
          <span className="flex shrink-0 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
            <button
              type="button"
              data-testid="ai-chat-rename"
              aria-label={`"${s.title}" 이름 바꾸기`}
              title="이름 바꾸기"
              disabled={streaming}
              className={SMALL}
              onClick={() => {
                setRenameText(s.title)
                setRenaming(s.id)
              }}
            >
              이름
            </button>
            <button
              type="button"
              data-testid="ai-chat-pin"
              aria-pressed={s.pinnedAt !== null}
              aria-label={s.pinnedAt !== null ? `"${s.title}" 고정 풀기` : `"${s.title}" 고정`}
              title={s.pinnedAt !== null ? '고정 풀기' : '맨 위에 고정'}
              disabled={streaming}
              className={SMALL}
              onClick={() => void onTogglePin(s.id, s.pinnedAt !== null)}
            >
              {s.pinnedAt !== null ? '풀기' : '고정'}
            </button>
            <button type="button" data-testid="ai-chat-delete" aria-label={`"${s.title}" 지우기`} title="지우기" disabled={streaming} className={SMALL} onClick={() => setDeleting(s.id)}>
              지우기
            </button>
          </span>
        </div>
      )}
      {deleting === s.id && (
        <div role="alertdialog" aria-label="대화 지우기" className="mt-1 flex items-center gap-1 rounded bg-neutral-50 px-2 py-1 text-xs dark:bg-neutral-900">
          <span className="flex-1">이 대화를 지울까요? 되돌릴 수 없습니다.</span>
          <button type="button" data-testid="ai-chat-delete-confirm" className="rounded px-1.5 py-0.5 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950" onClick={() => void remove(s.id)}>
            지우기
          </button>
          <button type="button" className={SMALL} onClick={() => setDeleting(null)}>
            취소
          </button>
        </div>
      )}
    </li>
  )

  return (
    // 이전 대화 — 그 사람의 것만 · 최근 것부터
    <aside aria-label="이전 대화" className="flex max-h-48 shrink-0 flex-col gap-1 overflow-y-auto border-b border-neutral-200 p-3 md:max-h-none md:w-64 md:border-r md:border-b-0 dark:border-neutral-800">
      <button type="button" data-testid="ai-chat-new" className={`${BUTTON} text-left font-medium max-md:ml-9`} disabled={streaming} onClick={onNew}>
        + 새 대화
      </button>
      {/* 대화 찾기(QA-3) — 내 대화의 제목 · 글에서 · 최근 것부터 */}
      <input
        type="search"
        data-testid="ai-chat-search"
        aria-label="이전 대화 찾기"
        placeholder="대화 찾기…"
        value={searchText}
        maxLength={200}
        onChange={(e) => setSearchText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !composing(e)) setSearchText('')
        }}
        className="mt-1 rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-800 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
      />
      {searchQuery !== null ? (
        <section data-testid="ai-chat-search-results" aria-label="찾은 대화" aria-busy={results?.q !== searchQuery} className="flex flex-col gap-0.5">
          {results?.q !== searchQuery ? (
            <p className="px-2 py-1 text-xs text-neutral-400">찾는 중…</p>
          ) : results.hits === null ? (
            <p role="alert" className="px-2 py-1 text-xs text-red-600 dark:text-red-400">
              대화를 찾지 못했습니다.
            </p>
          ) : results.hits.length === 0 ? (
            <p data-testid="ai-chat-search-empty" className="px-2 py-1 text-xs text-neutral-400">
              찾은 대화가 없습니다
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {results.hits.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    data-testid="ai-chat-search-result"
                    data-session-id={h.id}
                    aria-current={h.id === sessionId ? 'page' : undefined}
                    disabled={streaming}
                    className={`flex w-full min-w-0 flex-col rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-60 dark:hover:bg-neutral-800 ${h.id === sessionId ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
                    onClick={() => void onOpen(h.id)}
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {h.pinnedAt !== null && (
                          <span aria-label="고정됨" className="mr-1 text-xs">
                            📌
                          </span>
                        )}
                        <Highlighted text={h.title} query={searchQuery} />
                      </span>
                      <ScopeBadge scope={h.scope} />
                    </span>
                    {h.snippet !== null && (
                      <span data-testid="ai-chat-search-snippet" className="line-clamp-2 break-words text-xs text-neutral-500 dark:text-neutral-400">
                        <Highlighted text={h.snippet} query={searchQuery} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {results?.q === searchQuery && (results.hits?.length ?? 0) >= CHAT_SEARCH_LIMIT && (
            <p className="px-2 text-xs text-neutral-400">최근 {CHAT_SEARCH_LIMIT}개까지 보입니다 — 낱말을 더 넣어 좁히세요.</p>
          )}
        </section>
      ) : (
        <>
          {pinned.length > 0 && (
            <>
              <h2 className="mt-2 px-2 text-xs font-medium text-neutral-500">고정됨</h2>
              <ul data-testid="ai-chat-pinned" className="flex flex-col gap-0.5">
                {pinned.map(sessionRow)}
              </ul>
            </>
          )}
          <h2 className="mt-2 px-2 text-xs font-medium text-neutral-500">이전 대화</h2>
          {recent.length === 0 && <p className="px-2 text-xs text-neutral-400">{pinned.length === 0 ? '아직 대화가 없습니다' : '고정하지 않은 대화가 없습니다'}</p>}
          <ul data-testid="ai-chat-sessions" className="flex flex-col gap-0.5">
            {recent.map(sessionRow)}
          </ul>
        </>
      )}
    </aside>
  )
}
