/**
 * 편집기 밖의 글 입력(코드 캡션 · 수식)이 함께 쓰는 "한 번만 저장하고 닫기" — 바깥 누르기 · 부르는 쪽의 닫기 · blur 가 겹쳐 와도 한 번이다.
 * **고친 것만 쓴다** — `markDirty` 를 부른 뒤이고 연 순간의 글자와 다를 때만 저장한다.
 *
 * ⚠ `'use client'` 를 달지 않는다 — `block-menu.tsx` 와 같은 이유.
 */

import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'

export type CommitOnceProps = {
  /** 연 순간의 글. */
  initial: string
  onSave: (text: string) => void
  /**
   * 닫는다. `restoreFocus`: 편집기로 포커스를 돌려줄 것인가. `outside`: 바깥을 눌러 닫았으면 누른 곳 — 편집기 안이면 부르는 쪽이
   * 포커스를 돌려준다(누른 크롬 버튼은 포커스를 가져가지 않는다).
   */
  onClose: (restoreFocus: boolean, outside?: EventTarget | null) => void
  /** 부르는 쪽이 이 입력을 닫게 하는 길(트리거를 다시 눌렀을 때) — 쓰던 글자는 저장한다. */
  closeRef?: MutableRefObject<((restoreFocus: boolean) => void) | null>
  /** 이 입력을 연 트리거인가 — 바깥 누르기가 건너뛴다(트리거의 click 이 닫는다). */
  isTrigger?: (target: EventTarget | null) => boolean
}

/** 글자만큼 늘린다 — 스크롤 막대 없이 전부 보이게. */
export function grow(input: HTMLTextAreaElement): void {
  input.style.height = 'auto'
  input.style.height = `${input.scrollHeight}px`
}

export function useCommitOnce({ initial, onSave, onClose, closeRef, isTrigger }: CommitOnceProps) {
  const doneRef = useRef(false)
  const dirtyRef = useRef(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  /** `null` 이면 저장하지 않고 닫는다. */
  const finish = useCallback(
    (text: string | null, restoreFocus: boolean, outside?: EventTarget | null): void => {
      if (doneRef.current) return
      doneRef.current = true
      if (text !== null && dirtyRef.current && text !== initial) onSave(text)
      onClose(restoreFocus, outside)
    },
    [initial, onSave, onClose],
  )
  const markDirty = useCallback(() => {
    dirtyRef.current = true
  }, [])

  // 바깥을 누르면 저장하고 닫는다 — 크롬 버튼은 mousedown 을 막아 blur 가 오지 않으므로 blur 만으로는 닫히지 않는다.
  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      if (!rootRef.current || rootRef.current.contains(event.target as Node) || isTrigger?.(event.target)) return
      finish(inputRef.current?.value ?? null, false, event.target)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [finish, isTrigger])

  useEffect(() => {
    if (!closeRef) return
    closeRef.current = (restoreFocus) => finish(inputRef.current?.value ?? null, restoreFocus)
    return () => {
      closeRef.current = null
    }
  }, [closeRef, finish])

  return { rootRef, inputRef, finish, markDirty }
}
