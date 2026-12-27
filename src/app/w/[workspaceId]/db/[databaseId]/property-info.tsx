'use client'

/**
 * 속성 이름 곁의 ⓘ (DD-1 · 정본 [보강 DD-1]) — 마우스를 올리거나 포커스하면 설명이 뜨고, 터치에서는 누르면 뜬다(다시 누르면 닫힌다). 표의 열 머리 ·
 * 행 페이지 · 피크가 같은 조각이다. 말풍선은 늦게 받는다.
 *
 * 이 안의 사건은 밖으로 보내지 않는다 — 누른 것이 열 끌기(머리의 이름 자리가 포인터를 붙든다)나 칸 고르기 · 편집을 시작하지 않는다. 말풍선은
 * 포털이라도 React 의 사건은 여기로 흐르므로 감싼 자리에서 막는다.
 *
 * `describedId` 의 숨은 글은 이름 · 칸이 `aria-describedby` 로 가리킨다(부르는 쪽).
 */

import { useEffect, useRef, useState, type SyntheticEvent } from 'react'

import { PropertyTooltipLazy } from './editors-lazy'

const stop = (e: SyntheticEvent) => e.stopPropagation()

export function PropertyInfo({
  name,
  description,
  describedId,
  className = '',
}: {
  readonly name: string
  readonly description: string
  readonly describedId: string
  readonly className?: string
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const press = useRef({ touch: false, wasOpen: false })
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(leaving.current), [])
  // 터치에서 바깥을 누르면 닫는다 — 단추가 포커스를 받지 않는 브라우저에서는 blur 가 없다
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element
      if (!wrap.current?.contains(target) && target.closest('[data-testid="db-property-tooltip"]') === null) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  return (
    <span
      ref={wrap}
      className={`relative inline-flex flex-none ${className}`}
      onPointerDown={(e) => {
        e.stopPropagation()
        // 마우스가 막 떠나 걸린 닫기는 버린다 — 이어서 터치로 열면 열리자마자 닫혔다
        clearTimeout(leaving.current)
        press.current = { touch: e.pointerType !== 'mouse', wasOpen: open }
      }}
      onMouseDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onFocus={stop}
      onBlur={stop}
      onKeyDown={(e) => {
        // 닫힌 채의 Esc 는 바깥(피크)의 것이다
        if (e.key === 'Escape' && !open) return
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          setOpen(false)
        }
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        clearTimeout(leaving.current)
        setOpen(true)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        // 말풍선으로 건너가는 틈(4px)에는 닫지 않는다
        leaving.current = setTimeout(() => setOpen(false), 150)
      }}
    >
      <button
        type="button"
        data-testid="db-property-info"
        aria-label={`${name} 설명 보기`}
        aria-describedby={describedId}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          setOpen(!(press.current.touch && press.current.wasOpen))
          press.current = { touch: false, wasOpen: false }
        }}
        // 글리프는 CSS — 머리 칸의 글(이름)에 섞이지 않게
        className="cursor-help rounded px-0.5 text-xs leading-none text-neutral-400 after:content-['ⓘ'] hover:text-neutral-700 dark:hover:text-neutral-200"
      />
      <span id={describedId} hidden>
        {description}
      </span>
      {open && <PropertyTooltipLazy text={description} />}
    </span>
  )
}
