'use client'

/**
 * 멤버 요청 폼 — 게스트가 관리자에게 "멤버가 되고 싶습니다" (RQ-5 · F-06-15)
 *
 * 설정의 "멤버 요청" 패널이 세운다(게스트에게만 · 정책이 켜져 있을 때만 — 판정은 서버가 다시 한다). 메시지(선택 · 500자)를 보내면 "요청을 보냈습니다" 를
 * 보이고 폼은 사라진다. 이미 보낸 대기 요청이 있으면 처음부터 "요청을 보냈습니다(대기 중)" 만 선다. 결과(허락 · 무시)는 요청한 사람에게 알리지 않는다.
 */

import { useState } from 'react'

import { REQUEST_MESSAGE_MAX } from '@/lib/permissions/access-request-message'
import { MEMBERSHIP_REQUEST_PENDING, MEMBERSHIP_REQUEST_SENT, membershipRequestFailureMessage } from './membership-request-messages'

export function MembershipRequestForm({ workspaceId, initialPending }: { workspaceId: string; initialPending: boolean }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/membership-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(message.trim() === '' ? {} : { message }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (res.ok || data.error === 'already_requested') {
        setSent(true)
        setMessage('')
        return
      }
      setError(membershipRequestFailureMessage(data.error))
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  if (initialPending || sent) {
    return (
      <p role="status" data-testid="membership-request-notice" className="mt-3 text-sm text-neutral-500">
        {initialPending && !sent ? MEMBERSHIP_REQUEST_PENDING : MEMBERSHIP_REQUEST_SENT}
      </p>
    )
  }

  return (
    <form onSubmit={submit} data-testid="membership-request-form" className="mt-3 flex flex-col gap-2">
      <textarea
        data-testid="membership-request-message"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={REQUEST_MESSAGE_MAX}
        rows={2}
        aria-label="관리자에게 남길 메시지(선택)"
        placeholder="관리자에게 남길 메시지(선택)"
        className="rounded-md border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
      />
      <div>
        <button
          type="submit"
          data-testid="membership-request-submit"
          disabled={busy}
          className="rounded-md bg-neutral-900 px-4 py-2 text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
        >
          {busy ? '보내는 중…' : '멤버 요청 보내기'}
        </button>
      </div>
      {error !== null && (
        <p role="alert" data-testid="membership-request-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </form>
  )
}
