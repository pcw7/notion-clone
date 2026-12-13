'use client'

/**
 * 공유 패널의 "관리자에게 요청" 줄 (RQ-4 · F-06-15) — 이메일 초대가 정책으로 막혔고 요청 정책이 켜져 있을 때만 선다(서버가 `requestable` 을 준다).
 *
 * 같은 이메일 · 레벨(패널의 초대 입력)을 보내고 메시지를 붙일 수 있다(`request-message-field.tsx` — 편집 권한 요청과 같은 입력). 패널이 정책 거부를
 * 받은 뒤에야 서는 줄이라 지연 로드한다(페이지 화면의 첫 JS 예산 · `share-panel.tsx`). 보낸 뒤의 정리(입력 비우기 · 목록 다시 읽기)는 패널이 한다(`onDone`).
 */

import { useState } from 'react'

import { GUEST_REQUEST_BUTTON, GUEST_REQUEST_HINT, guestRequestFailureMessage } from './guest-request-messages'
import { RequestMessageField, requestMessageOf } from './request-message-field'

export function GuestRequestForm({
  workspaceId,
  pageId,
  email,
  level,
  busy,
  onDone,
}: {
  workspaceId: string
  pageId: string
  email: string
  level: string
  busy: boolean
  /** 보낸 뒤 — 실패 문구(없으면 null = 보냈다). */
  onDone: (result: { readonly error: string | null }) => Promise<void>
}) {
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')
  const { trimmed, tooLong } = requestMessageOf(message)

  async function send(): Promise<void> {
    if (tooLong) return
    setSending(true)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/guest-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(trimmed === null ? { email, level } : { email, level, message: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      await onDone({ error: res.ok ? null : guestRequestFailureMessage(data.error) })
    } catch {
      await onDone({ error: '연결에 실패했습니다.' })
    } finally {
      setSending(false)
    }
  }

  return (
    <div data-testid="guest-request" className="mt-2 flex flex-col gap-2 text-xs text-neutral-500">
      <p data-testid="guest-request-hint">
        {GUEST_REQUEST_HINT}{' '}
        <button
          type="button"
          data-testid="guest-request-send"
          disabled={busy || sending || tooLong}
          onClick={() => void send()}
          className="underline underline-offset-2"
        >
          {GUEST_REQUEST_BUTTON}
        </button>
      </p>
      <RequestMessageField value={message} onChange={setMessage} disabled={busy || sending} />
    </div>
  )
}
