'use client'

/**
 * 스킬 고르개 — 볼 수 있는 스킬 하나를 골라 이번 질문의 지시로 삼는다 (SK-3 · F-10-19 · AI 대화)
 *
 * 후보는 `GET …/ai/chat/skills?q=`(= 설정의 "스킬" 절 · MCP `search-skills` 와 같은 읽기 — 권한으로 거른 것 · 빈 입력이면 최근 고친 순)다.
 * 자동 매칭은 없다 — 사람이 고르는 것이 곧 확인이다. 판정은 보낼 때 서버가 다시 한다(그사이 못 보게 되면 404).
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'

export type PickedSkill = { readonly id: string; readonly title: string }
type SkillOption = PickedSkill & { readonly description: string | null }

const ROW = 'w-full rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800'

export function SkillPicker({ workspaceId, onPick, onCancel }: { workspaceId: string; onPick: (skill: PickedSkill) => void; onCancel: () => void }) {
  const [query, setQuery] = useState('')
  // 목록과 그것이 어느 검색어의 답인가를 함께 둔다(FX-26)
  const [found, setFound] = useState<{ for: string; items: SkillOption[]; failed: boolean } | null>(null)
  const skills = found?.items ?? null
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      const q = query.trim()
      fetch(`/api/workspaces/${workspaceId}/ai/chat/skills?q=${encodeURIComponent(q)}`, { signal: stop.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { skills?: { id: string; title: string; description: string | null }[] } | null) => {
          setFound({ for: q, items: (body?.skills ?? []).map((s) => ({ id: s.id, title: s.title, description: s.description })), failed: body === null })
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
  }, [workspaceId, query])

  const choose = (at: number) => {
    const skill = skills?.[at]
    if (skill) onPick(skill)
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
      const n = skills?.length ?? 0
      pending.arrow(n > 0)
      if (n > 0) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (pending.enter(e.repeat) === 'pick') choose(active)
    }
  }

  return (
    <div data-testid="ai-chat-skill-picker" className="popover-surface flex w-full max-w-sm flex-col gap-1 p-2">
      <input
        ref={inputRef}
        data-testid="ai-chat-skill-picker-input"
        aria-label="스킬 찾기"
        placeholder="스킬 이름 · 설명으로 찾기…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
        className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-800 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
      />
      <ul role="listbox" aria-label="스킬" aria-busy={isStaleList(query.trim(), found)} className="max-h-56 overflow-auto">
        {skills === null && <li className="px-2 py-1 text-xs text-neutral-400">찾는 중…</li>}
        {skills !== null && skills.length === 0 && (
          <li data-testid="ai-chat-skill-picker-empty" className="px-2 py-1 text-xs text-neutral-400">
            {query.trim() === '' ? '볼 수 있는 스킬이 아직 없습니다' : '맞는 스킬이 없습니다'}
          </li>
        )}
        {skills?.map((skill, i) => (
          <li key={skill.id} role="option" aria-selected={i === active}>
            <button
              type="button"
              data-testid="ai-chat-skill-option"
              data-page-id={skill.id}
              className={`${ROW} ${i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(skill)}
            >
              <span className="block truncate">{skill.title.trim() === '' ? '제목 없음' : skill.title}</span>
              {skill.description !== null && <span className="block truncate text-xs text-neutral-500">{skill.description}</span>}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" data-testid="ai-chat-skill-picker-cancel" className="self-end rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={onCancel}>
        취소
      </button>
    </div>
  )
}
