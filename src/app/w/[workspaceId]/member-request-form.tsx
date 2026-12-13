'use client'

/**
 * 멤버 추가 요청 폼 — 초대할 수 없는 멤버가 관리자에게 "이 사람을 들여 주세요" (RQ-3 · F-06-15)
 *
 * 설정의 "멤버 추가 요청" 패널이 세운다(멤버에게만 · 정책이 켜져 있을 때만 — 판정은 서버가 다시 한다). 이메일 · 메시지(선택 · 500자)를
 * 보내면 "요청을 보냈습니다" 를 보이고 폼을 비운다. 결과(허락 · 무시)는 요청한 사람에게 알리지 않는다.
 */

import { useState } from 'react'

import { REQUEST_MESSAGE_MAX } from '@/lib/permissions/access-request-message'
import { MEMBER_REQUEST_SENT, requestFailureMessage } from './member-request-messages'

export function MemberRequestForm({ workspaceId }: { workspaceId: string }) {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/member-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, ...(message.trim() === '' ? {} : { message }) }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (!res.ok) {
        setError(requestFailureMessage(data.error))
        return
      }
      setNotice(MEMBER_REQUEST_SENT)
      setEmail('')
      setMessage('')
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} data-testid="member-request-form" className="mt-3 flex flex-col gap-2">
      <input
        type="email"
        required
        data-testid="member-request-email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="들이고 싶은 사람의 이메일"
        className="rounded-md border border-neutral-300 px-3 py-2 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
      />
      <textarea
        data-testid="member-request-message"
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
          data-testid="member-request-submit"
          disabled={busy || email.trim().length === 0}
          className="rounded-md bg-neutral-900 px-4 py-2 text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
        >
          {busy ? '보내는 중…' : '요청 보내기'}
        </button>
      </div>
      {notice !== null && (
        <p role="status" data-testid="member-request-notice" className="text-sm text-neutral-500">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" data-testid="member-request-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </form>
  )
}
