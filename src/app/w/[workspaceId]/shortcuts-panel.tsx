'use client'

/**
 * "키보드 단축키" 도움말 패널 (KS-1 · F-12-01 · 정본 §3.1 [보강 KS-1])
 *
 * 레지스트리(`lib/shortcuts/registry.ts`)를 절(묶음)별 표로 보인다 — 키 정의를 여기 두지 않는다. 검색 칸 하나(설명 · 키 글로 거른다).
 * `role="dialog"` · `aria-modal` · 제목 · 포커스 가둠(Tab 이 패널 안을 돈다) · Esc 로 닫기 · 배경을 눌러 닫기. 열릴 때 검색 칸에 포커스.
 * 지연 로드한다(`shortcuts-host.tsx` 가 `dynamic` 으로) — 첫 JS 에 들지 않는다.
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react'

import { isMacPlatform } from '@/lib/shortcuts/platform'
import { filterShortcuts, formatEntry, shortcutSections } from '@/lib/shortcuts/registry'

const FOCUSABLE = 'input, button, [href], select, textarea, [tabindex]:not([tabindex="-1"])'

export function ShortcutsPanel({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [mac] = useState(() => isMacPlatform())

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 한글 조합 중의 Esc 는 조합의 것이다
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const dialog = dialogRef.current
      if (dialog === null) return
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (items.length === 0) return
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      if (!dialog.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const sections = useMemo(
    () =>
      shortcutSections()
        .map(({ group, items }) => ({ group, items: filterShortcuts(items, query, mac) }))
        .filter((s) => s.items.length > 0),
    [query, mac],
  )

  return (
    <div
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[8vh]"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="shortcuts-panel"
        className="flex max-h-[80vh] w-[92vw] max-w-xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl dark:bg-neutral-900"
      >
        <div className="flex flex-none items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3 dark:border-neutral-700">
          <h2 id={titleId} className="text-base font-semibold">
            키보드 단축키
          </h2>
          <button type="button" onClick={onClose} aria-label="닫기" data-testid="shortcuts-close" className="rounded px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800">
            닫기
          </button>
        </div>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="설명이나 키로 찾기"
          aria-label="단축키 찾기"
          data-testid="shortcuts-search"
          autoComplete="off"
          className="w-full flex-none border-b border-neutral-200 bg-transparent px-4 py-2 text-sm outline-none dark:border-neutral-700"
        />
        <div className="min-h-0 flex-1 overflow-auto pb-3" data-testid="shortcuts-body">
          {sections.length === 0 && (
            <p data-testid="shortcuts-empty" className="px-4 py-6 text-sm text-neutral-500">
              맞는 단축키가 없습니다.
            </p>
          )}
          {sections.map(({ group, items }) => (
            <section key={group.id} aria-label={group.label} data-testid="shortcuts-section" data-group={group.id}>
              <h3 className="px-4 pt-3 pb-1 text-xs font-medium text-neutral-400">{group.label}</h3>
              <ul>
                {items.map((s) => (
                  <li key={s.id} data-testid="shortcuts-row" data-shortcut={s.id} className="flex items-center justify-between gap-4 px-4 py-1.5 text-sm">
                    <span>{s.label}</span>
                    <kbd className="flex-none rounded border border-neutral-200 px-1.5 py-0.5 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
                      {formatEntry(s, mac)}
                    </kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
