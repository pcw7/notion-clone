'use client'

/**
 * 페이지 고르개 — 제목으로 찾아 하나를 고른다 (AI-6 · AI 채팅의 범위 · 설정의 "내 AI 지시")
 *
 * 후보는 `@` 자동완성과 같은 끝점(`GET …/mention-candidates?q=` — 권한으로 거른 페이지 · 빈 입력이면 최근 연 것)에서 페이지만 쓴다. 판정은
 * 고른 뒤에 서버가 다시 한다(범위는 턴마다 · 지시는 저장할 때).
 *
 * 여러 개(QA-4 — 채팅의 출처 고르기): `selected` 를 주면 고른 줄에 ✓ 가 서고 누르면 넣고 빼기다(부르는 쪽이 정한다 · 닫지 않는다). `canAdd` 가
 * 거짓이면(상한) 고르지 않은 줄은 꺼진다.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'

export type PickedPage = { readonly id: string; readonly title: string }

const ROW = 'w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800'

export function PagePicker({
  workspaceId,
  testId,
  onPick,
  onCancel,
  selected,
  hidden,
  canAdd = true,
  cancelLabel = '취소',
  pagesOnly = false,
}: {
  /** 후보를 페이지 · 데이터베이스만 묻는다(LB-1 — `[[` 의 목록). 아니면 `@` 의 답에서 페이지만 거른다(사람이 상한의 일부를 쓴다). */
  pagesOnly?: boolean
  workspaceId: string
  testId: string
  onPick: (page: PickedPage) => void
  onCancel: () => void
  /** 여러 개 고르기(QA-4) — 고른 페이지 id. 주면 고른 줄에 ✓ · 누르면 넣고 빼기(부르는 쪽). */
  selected?: ReadonlySet<string>
  /** 목록에서 뺄 페이지(AQ-1 — 지금 페이지처럼 골라도 뜻이 없는 것). */
  hidden?: readonly string[]
  /** 더 고를 수 있는가(QA-4 — 상한이면 고르지 않은 줄이 꺼진다). */
  canAdd?: boolean
  cancelLabel?: string
}) {
  const multi = selected !== undefined
  const usable = (page: PickedPage) => canAdd || selected?.has(page.id) === true
  const [query, setQuery] = useState('')
  // 목록과 그것이 어느 검색어의 답인가를 함께 둔다(FX-26)
  const [found, setFound] = useState<{ for: string; items: PickedPage[]; failed: boolean } | null>(null)
  const pages = found?.items.filter((page) => hidden?.includes(page.id) !== true) ?? null
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      const q = query.trim()
      fetch(`/api/workspaces/${workspaceId}/mention-candidates?q=${encodeURIComponent(q)}${pagesOnly ? '&kinds=page' : ''}`, { signal: stop.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { candidates?: { kind: string; id: string; label: string }[] } | null) => {
          setFound({ for: q, items: (body?.candidates ?? []).filter((c) => c.kind === 'page').map((c) => ({ id: c.id, title: c.label })), failed: body === null })
          setActive(0)
        })
        .catch(() => {
          if (!stop.signal.aborted) setFound({ for: q, items: [], failed: true })
        })
    }, 150)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [workspaceId, query, pagesOnly])

  const choose = (at: number) => {
    const page = pages?.[at]
    if (page && usable(page)) onPick(page)
  }
  const pending = useHeldEnter(query.trim(), found, () => choose(0))

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = pages?.length ?? 0
      pending.arrow(n > 0)
      if (n > 0) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (pending.enter(e.repeat) === 'pick') choose(active)
    }
  }

  return (
    <div data-testid={testId} className="popover-surface flex w-full max-w-sm flex-col gap-1 p-2">
      <input
        ref={inputRef}
        data-testid={`${testId}-input`}
        aria-label="페이지 찾기"
        placeholder="페이지 제목으로 찾기…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
        className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-800 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
      />
      <ul role="listbox" aria-label="페이지" aria-multiselectable={multi || undefined} aria-busy={isStaleList(query.trim(), found)} className="max-h-56 overflow-auto">
        {pages === null && <li className="px-2 py-1 text-xs text-neutral-400">찾는 중…</li>}
        {pages !== null && pages.length === 0 && <li className="px-2 py-1 text-xs text-neutral-400">맞는 페이지가 없습니다</li>}
        {pages?.map((page, i) => {
          const checked = selected?.has(page.id) === true
          return (
            <li key={page.id} role="option" aria-selected={multi ? checked : i === active}>
              <button
                type="button"
                data-testid={`${testId}-option`}
                data-page-id={page.id}
                data-checked={multi ? String(checked) : undefined}
                disabled={!usable(page)}
                className={`${ROW} disabled:opacity-40 ${i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => onPick(page)}
              >
                {multi && (
                  <span aria-hidden className={`mr-1.5 inline-block w-3 ${checked ? 'text-blue-600 dark:text-blue-400' : 'text-transparent'}`}>
                    ✓
                  </span>
                )}
                {page.title.trim() === '' ? '제목 없음' : page.title}
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" data-testid={`${testId}-cancel`} className="self-end rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={onCancel}>
        {cancelLabel}
      </button>
    </div>
  )
}
