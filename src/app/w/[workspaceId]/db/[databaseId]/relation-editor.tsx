'use client'

/**
 * relation 칸 편집기 — 행 고르기 (relation 5b-2조각 · F-03-10 시나리오 4)
 *
 *   *"셀 클릭 → 대상 DB 페이지 검색 팝오버 → 선택. 칩 hover 시 `x`."*
 *
 * 위쪽은 지금 연결(제목 + ×), 아래쪽은 검색과 후보다. `select-editor.tsx` 와 같은 자리(칸 안)에 열리고 같은 규칙을 따른다:
 * ↑↓ · Enter 는 여기서 쓰고 `preventDefault()` 한다(표의 키 처리기는 `defaultPrevented` 를 건너뛴다). Esc · Tab 은 표에
 * 맡긴다. 목록을 누를 때 `mousedown` 의 기본 동작을 막는다 — 안 막으면 입력칸이 포커스를 잃고 표가 편집기를 닫는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 값은 집합이다 — 고를 때마다 하나를 더하고, × 마다 하나를 뺀다
 * ──────────────────────────────────────────────────────────────────────
 *
 * "이 목록으로 저장"이 없다. 그런 요청은 내가 팝오버를 열어 둔 사이 남이 더한 연결을 지운다(`relation.ts` 머리말). 고르는
 * 순간 `{ add: [id] }`, × 를 누르는 순간 `{ remove: [id] }` 가 나간다 — 저장 버튼이 없는 이유다.
 *
 * `limit: 'one'` 인 칸은 하나를 고르면 서버가 있던 연결을 그것으로 바꾼다. 그래서 **고르는 즉시 닫는다** — 더 고를 것이 없다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 제목은 서버가 거른 것만 그린다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 열 때 `GET …/relations/{propertyId}` 로 지금 연결을 **다시** 읽는다 — 칸의 칩은 캐시의 앞 25개뿐이고(그 뒤의 연결은
 * 여기서만 보인다), 볼 수 없는 연결은 제목 없이 개수만 온다(`hidden`). 한 번에 50개씩 — 더 있으면 "더 보기" 가 다음 페이지를 붙인다
 * (10n-40 · 전에는 50개 뒤의 연결을 볼 수도 끊을 수도 없었다 · `appendRelatedPage` 가 이미 있는 행을 거른다). 방금 고른 행의 제목은 후보 목록이 갖고 있었으므로
 * 부모의 제목 맵에 바로 넣는다(`onChange` 의 둘째 인자) — 다시 묻지 않는다.
 *
 * 한글 조합 중에는 찾지 않는다 — 조합이 끝난 글자로 찾는다(멘션 메뉴와 같은 규칙 · HANDOFF §3.3-144).
 *
 * 찾은 글자가 있으면 후보 아래에 "+ ‘글자’ 새로 만들기" 가 선다(10n-41 · F-03-10 *"셀에서 + 새 페이지"*) — 그 글자를 제목으로 대상 표에 행을
 * 만들고 이 칸에 잇는다(서버의 한 트랜잭션 · `relation-create.ts`). 후보가 없을 때의 Enter 도 그것이다. 대상 표에 만들 수 없으면 서버의
 * 이유를 보인다(행도 연결도 남지 않는다).
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import type { RowJson } from '@/lib/database/http'
import type { PageIcon } from '@/lib/block/page-icon'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { appendRelatedPage } from '@/lib/database/related-page'
import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'
import { PageIconView } from '../../page-icon-view'
import { AnchoredLayer } from '../../anchored-layer'

const SEARCH_DEBOUNCE_MS = 150
const UNTITLED = '제목 없음'

export function RelationEditor({
  workspaceId,
  rowId,
  propertyId,
  propertyName,
  limit,
  align,
  onChange,
  onDone,
}: {
  workspaceId: string
  rowId: string
  propertyId: string
  propertyName: string
  limit: 'one' | 'none'
  /** 팝오버를 칸의 어느 쪽에 맞춰 여는가. List 의 속성 칸은 오른쪽에 붙어 있다. */
  align: 'left' | 'right'
  /** 연결이 바뀌었다 — 서버가 준 행과, 새로 알게 된 제목들. */
  /** 셋째 인자는 방금 고른 행의 아이콘(8c-3a) — 칩이 다시 묻지 않고 곧바로 그린다. */
  onChange: (row: RowJson, labels: Readonly<Record<string, string>>, icons: Readonly<Record<string, PageIcon>>) => void
  /** 더 고를 것이 없다(`limit: 'one'`) — 편집을 닫는다. */
  onDone: () => void
}) {
  const [linked, setLinked] = useState<readonly api.RelatedRow[] | null>(null)
  const [hidden, setHidden] = useState(0)
  /** 지금 연결의 다음 페이지 — 없으면 null("더 보기" 가 서지 않는다 · 10n-40). */
  const [cursor, setCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  // 후보와 그것이 어느 검색어의 답인가를 함께 둔다(FX-26) — 실패는 빈 목록이지만 "없다"가 아니다(`failed`)
  const [found, setFound] = useState<{ for: string; items: readonly api.RelatedRow[]; failed: boolean } | null>(null)
  const candidates = found?.items ?? null
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  /** 늦게 온 검색 응답을 버린다 — "가" 의 답이 "가나" 의 답 뒤에 오면 목록이 옛것으로 돌아간다. */
  const searchSeq = useRef(0)

  const search = async (text: string) => {
    const seq = (searchSeq.current += 1)
    const result = await panelsApi.searchCandidates(workspaceId, rowId, propertyId, text)
    if (seq !== searchSeq.current) return
    if (!result.ok) {
      setError(result.message)
      setFound({ for: text, items: [], failed: true })
      return
    }
    setFound({ for: text, items: result.value, failed: false })
    setIndex(0)
  }

  // 열 때: 지금 연결. 첫 후보는 아래 효과가 읽는다(빈 검색어).
  useEffect(() => {
    inputRef.current?.focus()
    let alive = true
    void panelsApi.readRelation(workspaceId, rowId, propertyId).then((result) => {
      if (!alive) return
      if (!result.ok) {
        setError(result.message)
        setLinked([])
        return
      }
      setLinked(result.value.items)
      setHidden(result.value.hidden)
      setCursor(result.value.nextCursor)
    })
    return () => {
      alive = false
    }
    // 칸이 바뀌면 부모가 key 로 새로 마운트한다 — 여기서는 열 때 한 번이다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 검색어가 바뀌면 조금 기다렸다 찾는다. 조합 중에는 찾지 않는다(머리말). 빈 검색어(열 때 · 다 지웠을 때)는 기다릴
  // 이유가 없다 — 더 칠 글자를 기다리는 것이 아니다.
  useEffect(() => {
    if (composing.current) return
    const timer = setTimeout(() => void search(query), query === '' ? 0 : SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  const pick = async (candidate: api.RelatedRow) => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await api.linkRows(workspaceId, rowId, propertyId, { add: [candidate.id] })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onChange(result.value, { [candidate.id]: candidate.title }, candidate.icon === null ? {} : { [candidate.id]: candidate.icon })
    if (limit === 'one') {
      onDone()
      return
    }
    setLinked((current) => appendRelatedPage(current ?? [], [candidate]))
    setFound((f) => f && { ...f, items: f.items.filter((c) => c.id !== candidate.id) })
    inputRef.current?.focus()
  }

  const unlink = async (item: api.RelatedRow) => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await api.linkRows(workspaceId, rowId, propertyId, { remove: [item.id] })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onChange(result.value, {}, {})
    setLinked((current) => (current ?? []).filter((l) => l.id !== item.id))
    // 뺀 행은 다시 고를 수 있는 후보다.
    void search(query)
    inputRef.current?.focus()
  }

  /** 지금 연결의 다음 페이지를 붙인다(10n-40). */
  const loadMore = async () => {
    if (cursor === null || loadingMore) return
    setLoadingMore(true)
    const result = await panelsApi.readRelation(workspaceId, rowId, propertyId, cursor)
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setLinked((current) => appendRelatedPage(current ?? [], result.value.items))
    setCursor(result.value.nextCursor)
    inputRef.current?.focus()
  }

  /** 찾은 글자로 새 행을 만들며 잇는다(10n-41). 제목은 후보 목록이 아니라 답이 준다 — 서버가 공백을 접는다. */
  const create = async () => {
    const title = query.trim()
    if (title === '' || busy) return
    setBusy(true)
    setError(null)
    const result = await panelsApi.createLinkedRow(workspaceId, rowId, propertyId, title)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    const { row, created } = result.value
    onChange(row, { [created.id]: created.title }, {})
    if (limit === 'one') {
      onDone()
      return
    }
    setLinked((current) => appendRelatedPage(current ?? [], [{ id: created.id, title: created.title, icon: null }]))
    setQuery('')
    inputRef.current?.focus()
  }

  const list = candidates ?? []
  const active = list.length === 0 ? -1 : Math.min(index, list.length - 1)

  /** Enter — 첫 줄(또는 강조된 줄)을 잇고, 후보가 없으면 찾은 글자로 만든다(10n-41 · 그 검색어의 답이 빈 것을 안 뒤에만 · FX-26). */
  const choose = (at: number) => {
    if (at >= 0) void pick(list[at]!)
    else if (query.trim() !== '' && candidates !== null && found?.failed !== true) void create()
  }
  const pending = useHeldEnter(query, found, () => choose(list.length > 0 ? 0 : -1))

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      pending.arrow(list.length > 0)
      if (list.length === 0) return
      setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length)
    } else if (event.key === 'Enter') {
      // ★ 표의 Enter(저장하고 아래 칸)가 아니라 이 목록의 Enter 다(`select-editor.tsx` 머리말).
      event.preventDefault()
      if (pending.enter(event.repeat) === 'pick') choose(active)
    }
  }

  return (
    // 몸으로 내보낸 층(10j-3b) — 표가 자기 틀 안에서 흘러도 잘리지 않는다
    <AnchoredLayer align={align === 'right' ? 'end' : 'start'}>
    <div
      role="dialog"
      aria-label={`${propertyName} 연결`}
      data-testid="db-relation-editor"
      className="flex w-72 flex-col gap-1 popover-surface p-1.5"
    >
      {linked !== null && (linked.length > 0 || hidden > 0) && (
        <ul aria-label="지금 연결" className="flex max-h-40 flex-col gap-0.5 overflow-auto">
          {linked.map((item) => (
            <li
              key={item.id}
              data-testid="db-relation-linked"
              className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-sm"
            >
              <span className="min-w-0 truncate">
                {/* 칩과 같은 규칙 — 그 행의 아이콘, 없으면 연결의 표시(↗) · 8c-3a. */}
                {item.icon !== null ? (
                  <PageIconView icon={item.icon} className="mr-1" />
                ) : (
                  <span aria-hidden className="mr-1 text-neutral-400">
                    ↗
                  </span>
                )}
                {item.title || UNTITLED}
              </span>
              <button
                type="button"
                aria-label={`${item.title || UNTITLED} 연결 끊기`}
                data-testid="db-relation-unlink"
                disabled={busy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void unlink(item)}
                className="flex-none rounded px-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-40 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
              >
                ×
              </button>
            </li>
          ))}
          {cursor !== null && (
            <li>
              <button
                type="button"
                data-testid="db-relation-linked-more"
                disabled={loadingMore}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void loadMore()}
                className="w-full rounded px-1.5 py-0.5 text-left text-xs text-neutral-500 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
              >
                {loadingMore ? '불러오는 중…' : '더 보기'}
              </button>
            </li>
          )}
          {hidden > 0 && (
            <li data-testid="db-relation-editor-hidden" className="px-1.5 py-0.5 text-xs text-neutral-400">
              볼 수 없는 연결 {hidden}개
            </li>
          )}
        </ul>
      )}

      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={(e) => {
          composing.current = false
          void search(e.currentTarget.value)
        }}
        onKeyDown={onKeyDown}
        placeholder={limit === 'one' ? '행 검색 — 고르면 바뀝니다' : '행 검색'}
        aria-label="연결할 행 검색"
        data-testid="db-relation-input"
        autoComplete="off"
        className="w-full rounded border border-neutral-200 bg-transparent px-2 py-1 text-sm outline-none focus:border-neutral-400 dark:border-neutral-700"
      />

      <ul role="listbox" aria-label="연결할 행" aria-busy={isStaleList(query, found)} className="max-h-56 overflow-auto">
        {list.map((candidate, i) => (
          <li
            key={candidate.id}
            role="option"
            aria-selected={i === active}
            data-testid="db-relation-candidate"
            data-row-id={candidate.id}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void pick(candidate)}
            className={`cursor-pointer truncate rounded px-2 py-1 text-sm ${
              i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''
            }`}
          >
            {/* 후보는 고를 페이지의 줄이다 — 아이콘, 없으면 기본 글리프(8c-3a). */}
            <PageIconView icon={candidate.icon} fallback className="mr-1.5 align-[-0.125em]" />
            {candidate.title || UNTITLED}
          </li>
        ))}
        {candidates !== null && list.length === 0 && (
          <li className="px-2 py-1 text-sm text-neutral-400" data-testid="db-relation-empty">
            {query.trim() === '' ? '연결할 수 있는 행이 없습니다' : '일치하는 행이 없습니다'}
          </li>
        )}
      </ul>

      {query.trim() !== '' && candidates !== null && (
        <button
          type="button"
          data-testid="db-relation-create"
          disabled={busy}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void create()}
          className="truncate rounded px-2 py-1 text-left text-sm text-neutral-600 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          + ‘{query.trim()}’ 새로 만들기
        </button>
      )}

      {error && (
        <p role="alert" data-testid="db-relation-error" className="px-1.5 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
    </AnchoredLayer>
  )
}
