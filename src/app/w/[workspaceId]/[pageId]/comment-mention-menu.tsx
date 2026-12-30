'use client'

/**
 * 코멘트 입력의 `@` 후보 목록 — CM-1 (**지연 로드** — `@` 를 처음 쳤을 때 받는다 · 페이지 화면의 첫 JS 예산이 꽉 찼다)
 *
 * 후보는 본문의 `@` 메뉴와 같은 끝점(`GET …/mention-candidates?q=` — 사람 · 권한으로 거른 페이지)에서 받는다. 판정은 그 라우트가 한다 —
 * 이 파일은 그리고 고르기만 한다. 에디터에 묶인 본문 메뉴의 부품은 쓸 수 없어(ProseMirror 선택에 매여 있다) 작은 목록을 따로 둔다.
 *
 * 키 처리는 입력칸이 한다(포커스가 거기 있다) — 이 목록이 `bindKeys` 로 처리기를 내어 준다. 위아래 · Enter · Tab · Esc. 한글 조합 중(`isComposing`)의
 * 키는 입력칸이 이 처리기를 부르지 않는다.
 */

import { useEffect, useLayoutEffect, useState } from 'react'
import { groupMemberCountLabel } from '@/lib/editor/mention-label'
import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'

export type PickedCandidate = { readonly kind: 'user' | 'page' | 'group'; readonly id: string; readonly label: string }

type Candidate = PickedCandidate & { readonly avatarUrl?: string | null; readonly memberCount?: number; readonly database?: boolean }

export type MentionKeyHandler = (e: KeyboardEvent) => boolean

const NONE: Candidate[] = []

export default function CommentMentionMenu({
  workspaceId,
  query,
  onPick,
  onClose,
  bindKeys,
  live,
}: {
  workspaceId: string
  query: string
  onPick: (candidate: PickedCandidate) => void
  onClose: () => void
  bindKeys: (handler: MentionKeyHandler | null) => void
  /** 입력칸에 지금 친 말 — `query` 는 그린 말이라 늦을 수 있다(FX-37). null 이면 `@` 를 벗어났다. */
  live: () => string | null
}) {
  // 목록과 그것이 어느 검색어의 답인가를 함께 둔다(FX-26)
  const [found, setFound] = useState<{ for: string; items: Candidate[]; failed: boolean } | null>(null)
  const items = found?.items ?? NONE
  const loaded = found !== null
  const [active, setActive] = useState(0)
  const pending = useHeldEnter(query, found, () => {
    if (items.length > 0) onPick(items[0]!)
  }, live)

  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      fetch(`/api/workspaces/${workspaceId}/mention-candidates?q=${encodeURIComponent(query)}`, { signal: stop.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { candidates?: Candidate[] } | null) => {
          setFound({ for: query, items: (data?.candidates ?? []).slice(0, 8), failed: data === null })
          setActive(0)
        })
        .catch(() => {
          if (!stop.signal.aborted) setFound({ for: query, items: [], failed: true })
        })
    }, 120)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [workspaceId, query])

  useLayoutEffect(() => {
    bindKeys((e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation() // 코멘트 창의 Esc(닫기)까지 가지 않게
        onClose()
        return true
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        pending.arrow(items.length > 0)
        if (items.length === 0) return false
        e.preventDefault()
        setActive((active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        // 고를 것이 없다고 안 뒤거나 `@` 만 쳤으면 가로채지 않는다 · 답을 기다리는 중이면 삼키고 기억한다(FX-26)
        const typed = live()
        if (typed === null || (items.length === 0 && (typed === '' || !isStaleList(typed, found)))) return false
        e.preventDefault()
        if (pending.enter(e.repeat) === 'pick' && items.length > 0) onPick(items[Math.min(active, items.length - 1)]!)
        return true
      }
      return false
    })
    return () => bindKeys(null)
  }, [bindKeys, found, items, active, onPick, onClose, pending, live])

  if (items.length === 0) {
    return loaded ? <p className="px-2 py-1 text-xs text-neutral-500" data-testid="comment-mention-empty">일치하는 사람 · 페이지가 없습니다.</p> : null
  }
  return (
    <ul
      role="listbox"
      aria-label="멘션 후보"
      aria-busy={isStaleList(query, found)}
      data-testid="comment-mention-menu"
      className="max-h-40 overflow-y-auto rounded border border-neutral-200 bg-white p-1 text-sm shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
    >
      {items.map((c, i) => (
        <li
          key={`${c.kind}:${c.id}`}
          role="option"
          aria-selected={i === active}
          data-testid="comment-mention-option"
          data-kind={c.kind}
          data-id={c.id}
          // 입력칸의 포커스를 뺏지 않는다 — 누른 뒤에도 이어서 쓴다
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(c)
          }}
          onMouseEnter={() => setActive(i)}
          className={`flex cursor-pointer items-center gap-2 truncate rounded px-2 py-1 ${i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
        >
          <span className="text-xs text-neutral-500">{c.kind === 'user' ? '사람' : c.kind === 'group' ? '그룹' : c.database === true ? '데이터베이스' : '페이지'}</span>
          <span className="truncate">{c.label || '제목 없음'}</span>
          {c.kind === 'group' && <span className="text-xs text-neutral-400" data-testid="comment-mention-group-count">{groupMemberCountLabel(c.memberCount)}</span>}
        </li>
      ))}
    </ul>
  )
}
