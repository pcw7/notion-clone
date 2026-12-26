'use client'

/**
 * 칸 밖의 날짜 값 — 단추 + 날짜 고르개 (DE-2 · F-03-06 · 정본 [보강 DE-2])
 *
 * 여러 행 막대와 자동화 · 버튼의 값 편집기가 쓴다. 고르개는 DE-1 의 것 그대로고, 표가 하던 일(열 때 글 칸에 포커스 · Enter · 끝에서 나가는 Tab ·
 * 바깥 누름에 초안을 거두기)을 여기가 한다. 닫으면 포커스는 연 단추로 돌아온다. 읽지 못한 글이 있으면 Enter · Tab · 바깥 누름에 닫지 않는다.
 *
 * 키 — 고르개 안의 키는 바깥(막대 · 메뉴)으로 넘기지 않는다. `Esc` 는 안쪽만 닫는다.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { formatDateAs } from '@/lib/database/date-format'
import type { DateValue } from '@/lib/database/property-types'
import { containsAcrossLayers } from '../../anchored-layer'
import { DatePicker, type DatePickerHandle } from './date-picker'

export default function DateValueField({
  value,
  label,
  testId,
  onChange,
  autoFocus = false,
  className = '',
}: {
  readonly value: DateValue | null
  /** 속성의 이름. */
  readonly label: string
  readonly testId: string
  readonly onChange: (date: DateValue | null) => void
  readonly autoFocus?: boolean
  readonly className?: string
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const handle = useRef<DatePickerHandle>(null)

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [open])

  /** 고르개의 초안을 넘긴다 — 읽지 못하면 false(고르개가 까닭을 말한다). */
  const commit = (): boolean => {
    const previous = { type: 'date', date: value } as const
    const read = handle.current?.commit(previous)
    if (read === undefined) return true
    if (!read.ok) return false
    if (read.value !== previous && read.value.type === 'date') onChange(read.value.date)
    return true
  }
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      const box = boxRef.current
      if (box === null || containsAcrossLayers(box, event.target as Node)) return
      if (commitRef.current()) {
        setOpen(false)
        return
      }
      // 거절 — 누른 것이 옛 값으로 일하지 않게 이번 누름을 삼킨다(포커스는 고르개에 남는다)
      event.preventDefault()
      const swallow = (click: Event) => {
        click.preventDefault()
        click.stopPropagation()
      }
      document.addEventListener('click', swallow, true)
      document.addEventListener('pointerup', () => setTimeout(() => document.removeEventListener('click', swallow, true)), { capture: true, once: true })
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  const close = (save: boolean) => {
    if (save && !commit()) return
    // 고르개가 사라지기 전에 포커스를 옮긴다
    buttonRef.current?.focus()
    setOpen(false)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    // 고르개가 스스로 끝낸 키(달 · 날 · 거절)는 여기 오지 않는다
    if (event.key === 'Tab' || (event.key === 'Enter' && event.target instanceof HTMLInputElement)) {
      event.preventDefault()
      close(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close(false)
    }
  }

  const text = value === null ? '날짜 고르기' : formatDateAs(value)
  return (
    <span ref={boxRef} className={`relative flex ${className}`} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        autoFocus={autoFocus}
        aria-label={`${label} 값: ${value === null ? '비어 있음' : text}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={testId}
        data-date-start={value?.start ?? ''}
        data-date-end={value?.end ?? ''}
        onClick={() => (open ? close(true) : setOpen(true))}
        className="min-w-0 flex-1 truncate rounded border border-neutral-300 px-2 py-1 text-left dark:border-neutral-700 dark:bg-neutral-900"
      >
        <span className={value === null ? 'text-neutral-500' : 'tabular-nums'}>{text}</span>
      </button>
      {open && <DatePicker value={value} label={label} align="left" inputRef={inputRef} handle={handle} onClose={close} />}
    </span>
  )
}
