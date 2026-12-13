'use client'

/**
 * 요청에 붙이는 글의 입력칸 — 접힌 "메시지 붙이기" · 펼치면 입력과 글자 수 (RQ-1 · RQ-2 · F-06-15)
 *
 * 권한 없음 화면(`no-access.tsx`)과 공유 패널의 "편집 권한 요청" 줄(`edit-request-line.tsx`)이 같이 쓴다 — 같은 꼴 · 같은 다듬기(서버와 같은
 * `normalizeRequestMessage`) · 같은 글자 수(코드 포인트). 값은 부르는 쪽이 들고, 보낼 때 `requestMessageOf` 로 다듬는다.
 */

import { useState } from 'react'

import { REQUEST_MESSAGE_MAX, isRequestMessageTooLong, normalizeRequestMessage } from '@/lib/permissions/access-request-message'

import {
  REQUEST_MESSAGE_LABEL,
  REQUEST_MESSAGE_PLACEHOLDER,
  REQUEST_MESSAGE_TOGGLE,
  requestMessageCounter,
} from '../access-request-messages'

/** 다듬은 글(없으면 null)과 500자를 넘는지 — 보내기 단추가 같은 값으로 막는다. */
export function requestMessageOf(raw: string): { readonly trimmed: string | null; readonly tooLong: boolean } {
  const trimmed = normalizeRequestMessage(raw)
  return { trimmed, tooLong: trimmed !== null && isRequestMessageTooLong(trimmed) }
}

export function RequestMessageField({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (next: string) => void
  disabled: boolean
}) {
  const [composing, setComposing] = useState(false)
  const { trimmed, tooLong } = requestMessageOf(value)

  if (!composing) {
    return (
      <button
        type="button"
        data-testid="access-request-message-toggle"
        onClick={() => setComposing(true)}
        className="text-xs text-neutral-500 underline underline-offset-2"
      >
        {REQUEST_MESSAGE_TOGGLE}
      </button>
    )
  }
  return (
    <div className="flex w-full flex-col gap-1 text-left">
      <textarea
        data-testid="access-request-message-input"
        aria-label={REQUEST_MESSAGE_LABEL}
        placeholder={REQUEST_MESSAGE_PLACEHOLDER}
        rows={3}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="w-full resize-none rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700"
      />
      <span
        data-testid="access-request-message-count"
        className={`text-right text-xs ${tooLong ? 'text-red-600 dark:text-red-400' : 'text-neutral-400'}`}
      >
        {requestMessageCounter(trimmed === null ? 0 : [...trimmed].length, REQUEST_MESSAGE_MAX)}
      </span>
    </div>
  )
}
