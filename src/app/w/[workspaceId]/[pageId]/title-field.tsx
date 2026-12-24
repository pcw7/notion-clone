'use client'

/**
 * 제목 칸 — 페이지 · 데이터베이스 · 행(템플릿)이 함께 쓴다 (HT-1 · 정본 [보강 HT-1])
 *
 * 긴 제목은 줄을 바꿔 다 보인다. **높이는 JS 로 재지 않는다** — 같은 글자를 담은 보이지 않는 짝을 textarea 와 같은 격자 칸에 겹쳐 서버가 그린
 * 첫 화면부터 맞다(재면 하이드레이션 뒤 본문이 아래로 튄다). 짝은 CSS 의 `::after` 다 — DOM 글(`textContent` · 화면 낭독 · 페이지 안 찾기)에 제목이
 * 두 번 생기지 않게.
 *
 * 제목은 한 줄 글이다 — 줄바꿈은 빈칸이 된다. 저장은 부르는 쪽이 한다(`onBlur`).
 */

import { flushSync } from 'react-dom'

import { oneLine } from '@/lib/block/one-line'

/** 제목에서 본문 첫머리로 — 제목과 본문을 함께 감싼 `[data-title-body]` 까지 떠오르고 본문 편집기가 받는다. `detail` 은 빈 줄을 만들어도 되는가. */
export const BODY_HEAD_EVENT = 'nc:body-head'

/** 받은 편집기가 있으면 true — 포커스는 그쪽이 가져간다. */
const toBody = (from: HTMLElement, create: boolean): boolean =>
  !from.dispatchEvent(new CustomEvent<boolean>(BODY_HEAD_EVENT, { bubbles: true, cancelable: true, detail: create }))

export function TitleField({
  value,
  onChange,
  onEscape,
  onFocus,
  onBlur,
  typography,
  label,
  testId,
  maxLength,
  readOnly,
}: {
  value: string
  onChange: (value: string) => void
  /** Escape — 저장된 값으로 되돌린다. 포커스는 여기서 내려놓는다. */
  onEscape: () => void
  onFocus?: () => void
  onBlur: () => void
  /** 글자 크기 · 굵기 · 줄 높이 — 칸과 짝이 함께 물려받는다. */
  typography: string
  label: string
  testId?: string
  maxLength: number
  readOnly?: boolean
}) {
  // 저장된 제목에 줄바꿈이 있어도(공개 API) `<input>` 처럼 빼고 보인다 — 고치기 전에는 값이 그대로라 저장하지 않는다
  const shown = value.replace(/[\r\n]/g, '')
  return (
    // 보이지 않는 짝은 이 상자의 `::after` 다(`globals.css` 의 `.title-field`) — 높이를 그것이 정하고 textarea 가 채운다
    <div className={`title-field ${typography}`} data-text={shown}>
      <textarea
        rows={1}
        value={shown}
        onChange={(e) => {
          const el = e.target
          if (!(e.nativeEvent as InputEvent).isComposing && /[\r\n]/.test(el.value)) {
            const one = oneLine(el.value, el.selectionEnd)
            el.value = one.value
            el.setSelectionRange(one.caret, one.caret)
          }
          onChange(el.value)
        }}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(e) => {
          // IME 조합 중 Enter 는 조합 확정이다 — 가로채면 한글 마지막 글자가 사라진다(F-01-19 · F-12-01).
          if (e.nativeEvent.isComposing) return
          const el = e.currentTarget
          const plain = !e.ctrlKey && !e.metaKey && !e.altKey
          if (e.key === 'Enter') {
            e.preventDefault()
            if (!plain || !toBody(el, true)) el.blur()
          }
          if (e.key === 'Escape') {
            // 되돌린 값이 먼저 서야 한다 — 아니면 blur 의 저장이 버리려던 글을 보낸다
            flushSync(onEscape)
            el.blur()
          }
          // 마지막 줄 끝(= 글 끝)에서 ↓ — 본문 첫 블록으로, 만들지는 않는다
          if (e.key === 'ArrowDown' && plain && !e.shiftKey && el.selectionStart === el.value.length && toBody(el, false)) e.preventDefault()
        }}
        placeholder="제목 없음"
        readOnly={readOnly}
        maxLength={maxLength}
        aria-label={label}
        data-testid={testId}
      />
    </div>
  )
}
