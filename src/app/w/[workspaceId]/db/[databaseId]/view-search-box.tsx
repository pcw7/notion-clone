'use client'

/**
 * 도구줄의 검색 칸 — `view-search.tsx` 에서 떼었다(BD-5). 규칙(검색어는 주소의 `q` — 본문 안의 표에서는 그 자리의 상태 · 쉬면 검색 · Esc 로 지운다)은
 * `view-search.tsx` 머리말이 말한다.
 *
 * 표 · 템플릿 화면은 "맞는 행 없음"(`SearchEmpty`)과 주소 바꾸기(`useSetSearch`)만 쓴다 — 입력 칸은 도구줄(`view-toolbar.tsx`)이 그린다.
 * 한 파일에 있으면 템플릿(도구줄이 없다)의 첫 JS 에 입력 칸까지 실렸다.
 */

import { useEffect, useRef, useState } from 'react'

import { SEARCH_DEBOUNCE_MS, useSetSearch } from './view-search'

/**
 * 도구줄의 검색 칸. 검색어가 없으면 "검색" 버튼만, 누르면 입력 칸이 열린다. `Esc` 나 `×` 는 지우고 닫는다. 뷰를 바꾸면(탭) 새로 선다
 * (`key` — 부르는 쪽이 뷰 id 를 준다).
 */
export function ViewSearch({ search }: { search: string | null }) {
  const setSearch = useSetSearch()
  const [open, setOpen] = useState(search !== null)
  const [draft, setDraft] = useState(search ?? '')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // 바깥에서 지워졌으면(결과 없음의 "검색어 지우기") 칸도 비우고 닫는다. 치는 중에 비운 것(칸이 이미 비었다)은 그대로 열어 둔다 —
  // 서버의 답이 치는 것보다 늦게 와도 칸의 글자를 되돌리지 않으려고 "null 이 되었고 칸에 글자가 있다"만 본다.
  const [seen, setSeen] = useState(search)
  if (search !== seen) {
    setSeen(search)
    if (search === null && draft.trim() !== '') {
      setDraft('')
      setOpen(false)
    }
  }

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  const schedule = (value: string) => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => setSearch(value), SEARCH_DEBOUNCE_MS)
  }

  const buttonRef = useRef<HTMLButtonElement>(null)
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    setDraft('')
    setOpen(false)
    // 칸이 사라지면 포커스가 문서 처음으로 간다 — 연 단추로 돌려준다(패널과 같다 · WCAG 2.4.3). 본문 안의 표에서는 그 자리를 떠나지 않는 길이기도 하다
    requestAnimationFrame(() => buttonRef.current?.focus())
    if (search !== null) setSearch(null)
  }

  if (!open) {
    return (
      <button
        ref={buttonRef}
        type="button"
        data-testid="db-search-button"
        aria-label="이 뷰에서 검색"
        onClick={() => {
          setOpen(true)
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
        className="rounded px-2 py-1 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        검색
      </button>
    )
  }

  return (
    <span className="flex items-center gap-1 rounded border border-neutral-300 px-1 dark:border-neutral-700">
      <input
        ref={inputRef}
        type="search"
        data-testid="db-search-input"
        aria-label="이 뷰에서 검색"
        placeholder="제목 · 글 · 선택에서 찾기"
        value={draft}
        autoFocus
        onChange={(e) => {
          setDraft(e.target.value)
          schedule(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            clear()
          }
        }}
        className="w-48 bg-transparent px-1 py-1 text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      <button
        type="button"
        data-testid="db-search-clear"
        aria-label="검색 지우기"
        onClick={clear}
        className="px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
      >
        ×
      </button>
    </span>
  )
}
