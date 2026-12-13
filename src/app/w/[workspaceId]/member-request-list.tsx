'use client'

/**
 * 멤버 추가 요청 목록 — 설정의 "멤버 초대" 절, 대기 중인 초대 옆 (RQ-3 · F-06-15)
 *
 * owner · membership_admin 에게만 온다(패널이 `canInvite` 로 가른다 — 판정은 라우트가 다시 한다). 줄마다 들일 이메일 · 요청한 사람 ·
 * 메시지와 "초대 보내기"(허락 — 같은 트랜잭션에서 초대를 만들고 메일을 보낸다) · "무시"(요청한 사람에게 알리지 않는다).
 *
 * 목록은 **props 가 정본**이고 여기는 처리한 id 만 든다(`PendingInviteList` 와 같다) — 처리하면 그 줄을 곧바로 빼고 서버 렌더를 다시 받아
 * 새 초대가 옆의 "대기 중인 초대" 에 선다. 이미 처리됐거나 없는 요청(404 · 409)도 그 줄을 뺀다 — 목록이 낡았다는 뜻이다.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { MEMBER_REQUEST_IGNORED, approveNotice, decisionFailureMessage, memberRequestCountLabel } from './member-request-messages'

export type MemberRequestView = {
  readonly id: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly inviteeEmail: string
  readonly message: string | null
}

export function MemberRequestList({ workspaceId, initialRequests }: { workspaceId: string; initialRequests: MemberRequestView[] }) {
  const router = useRouter()
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const requests = initialRequests.filter((r) => !removed.has(r.id))
  const drop = (id: string) => setRemoved((prev) => new Set(prev).add(id))
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function decide(request: MemberRequestView, action: 'approve' | 'ignore'): Promise<void> {
    setBusy(request.id)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/member-requests/${request.id}/${action}`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown; invited?: unknown; email?: unknown; reason?: unknown }
      if (res.ok) {
        drop(request.id)
        setNotice(
          action === 'ignore'
            ? MEMBER_REQUEST_IGNORED
            : approveNotice({ invited: data.invited === true, email: typeof data.email === 'string' ? data.email : request.inviteeEmail, reason: data.reason }),
        )
        router.refresh()
        return
      }
      if (data.error === 'not_found' || data.error === 'decided') drop(request.id)
      setError(decisionFailureMessage(data.error))
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div data-testid="member-requests">
      {requests.length > 0 && (
        <>
          <h3 data-testid="member-request-count" className="mt-6 text-xs font-medium text-neutral-500">
            {memberRequestCountLabel(requests.length)}
          </h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {requests.map((r) => (
              <li
                key={r.id}
                data-testid="member-request-row"
                data-request-id={r.id}
                data-invitee={r.inviteeEmail}
                className="flex items-start justify-between gap-2"
              >
                <span className="min-w-0">
                  <span className="block truncate">{r.inviteeEmail}</span>
                  <span className="block truncate text-xs text-neutral-500">
                    요청한 사람: {r.requesterName === '' ? (r.requesterEmail ?? '알 수 없음') : r.requesterName}
                  </span>
                  {r.message !== null && (
                    <span data-testid="member-request-text" className="block whitespace-pre-wrap break-words text-xs text-neutral-500">
                      {r.message}
                    </span>
                  )}
                </span>
                <span className="flex flex-none gap-1">
                  <button
                    type="button"
                    data-testid="member-request-approve"
                    disabled={busy !== null}
                    onClick={() => void decide(r, 'approve')}
                    className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
                  >
                    {busy === r.id ? '처리하는 중…' : '초대 보내기'}
                  </button>
                  <button
                    type="button"
                    data-testid="member-request-ignore"
                    disabled={busy !== null}
                    onClick={() => void decide(r, 'ignore')}
                    className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
                  >
                    무시
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {notice !== null && (
        <p role="status" data-testid="member-request-list-notice" className="mt-2 text-xs text-neutral-500">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
