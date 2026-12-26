'use client'

/**
 * 코멘트 입력칸 — CM-1 (`textarea` + `@` 멘션)
 *
 * 입력은 글 하나이고 멘션은 그 안의 `@이름` 이다. 누가 누구인지는 `mentions` 목록이 들고 있다(`comment-draft.ts` 가 글 ↔ 런을 바꾼다).
 * 이 파일은 **작게** 둔다 — 후보 목록(`comment-mention-menu.tsx`)은 `@` 를 처음 쳤을 때 받는다(페이지 화면의 첫 JS 예산).
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { mentionLabel, pruneMentions, type DraftMention } from '@/lib/comment/comment-draft'
import { lazyPart } from '../lazy-part'
import type { MentionKeyHandler, PickedCandidate } from './comment-mention-menu'

// 글을 치다가 뜬다 — 받는 동안 입력칸이 멈추면 앞에 친 글이 사라진다(FX-24)
const CommentMentionMenu = lazyPart(() => import('./comment-mention-menu').then((m) => m.default))

export type FieldValue = { text: string; mentions: DraftMention[] }

/** 캐럿 앞의 `@조각` — 단어 시작의 `@` 뒤, 공백 · `@` 가 나오기 전까지. */
const TRIGGER = /(?:^|\s)@([^\s@]*)$/

export function CommentField({
  workspaceId,
  ariaLabel,
  value,
  onChange,
  rows = 2,
  placeholder,
}: {
  workspaceId: string
  ariaLabel: string
  value: FieldValue
  onChange: (next: FieldValue) => void
  rows?: number
  placeholder?: string
}) {
  const [trigger, setTrigger] = useState<{ start: number; query: string } | null>(null)
  const [dismissed, setDismissed] = useState(-1)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const keysRef = useRef<MentionKeyHandler | null>(null)
  const caretRef = useRef<number | null>(null)
  const bindKeys = useCallback((handler: MentionKeyHandler | null) => {
    keysRef.current = handler
  }, [])

  // 고른 뒤 캐럿을 이름표 다음으로
  useEffect(() => {
    if (caretRef.current !== null && areaRef.current) {
      areaRef.current.setSelectionRange(caretRef.current, caretRef.current)
      caretRef.current = null
    }
  }, [value.text])

  const look = (text: string, caret: number): void => {
    const m = TRIGGER.exec(text.slice(0, caret))
    const start = m === null ? -1 : caret - m[1].length - 1
    if (m === null) {
      setDismissed(-1)
      setTrigger(null)
    } else if (start === dismissed) setTrigger(null)
    else setTrigger((prev) => (prev?.start === start && prev.query === m[1] ? prev : { start, query: m[1] }))
  }

  const pick = (c: PickedCandidate): void => {
    const area = areaRef.current
    if (trigger === null || area === null) return
    const caret = area.selectionStart
    const label = mentionLabel(c.label, c.kind)
    const text = `${value.text.slice(0, trigger.start)}${label} ${value.text.slice(caret)}`
    caretRef.current = trigger.start + label.length + 1
    onChange({ text, mentions: [...value.mentions, { label, target: { kind: c.kind, id: c.id } }] })
    setTrigger(null)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    // 한글 조합 중의 키는 조합의 것이다 — Enter 로 후보가 골라지면 글자가 반쯤 남는다.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (trigger !== null) keysRef.current?.(e)
  }

  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={areaRef}
        aria-label={ariaLabel}
        value={value.text}
        onChange={(e) => {
          const text = e.target.value
          onChange({ text, mentions: pruneMentions(text, value.mentions) })
          look(text, e.target.selectionStart)
        }}
        onSelect={(e) => look(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onBlur={() => setTrigger(null)}
        rows={rows}
        placeholder={placeholder}
        className="rounded border border-neutral-300 bg-transparent p-2 text-sm dark:border-neutral-700"
      />
      {trigger !== null && (
        <CommentMentionMenu workspaceId={workspaceId} query={trigger.query} onPick={pick} onClose={() => {
            setDismissed(trigger.start)
            setTrigger(null)
          }}
          bindKeys={bindKeys} />
      )}
    </div>
  )
}
