'use client'

/**
 * 멤버 요청 목록 — 설정의 "멤버 초대" 절, 멤버 추가 요청 옆 (RQ-5 · F-06-15)
 *
 * owner · membership_admin 에게만 온다(패널이 `canInvite` 로 가른다 — 판정은 라우트가 다시 한다). 줄마다 게스트 이름 · 이메일 · 받은 페이지 수 · 메시지와
 * "멤버로 올리기"(허락 — 같은 트랜잭션에서 역할을 멤버로 바꾼다) · "무시"(요청한 사람에게 알리지 않는다).
 *
 * 목록은 **props 가 정본**이고 여기는 처리한 id 만 든다(`MemberRequestList` 와 같다). 이미 처리됐거나 없는 요청(404 · 409)도 그 줄을 뺀다.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import {
  MEMBERSHIP_REQUEST_IGNORED,
  approveNotice,
  decisionFailureMessage,
  membershipRequestCountLabel,
  membershipRequestPagesLabel,
} from './membership-request-messages'

export type MembershipRequestView = {
  readonly id: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly message: string | null
  readonly pages: number
}

export function MembershipRequestList({ workspaceId, initialRequests }: { workspaceId: string; initialRequests: MembershipRequestView[] }) {
  const router = useRouter()
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const requests = initialRequests.filter((r) => !removed.has(r.id))
  const drop = (id: string) => setRemoved((prev) => new Set(prev).add(id))
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const nameOf = (r: MembershipRequestView) => (r.requesterName === '' ? (r.requesterEmail ?? '알 수 없음') : r.requesterName)

  async function decide(request: MembershipRequestView, action: 'approve' | 'ignore'): Promise<void> {
    setBusy(request.id)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/membership-requests/${request.id}/${action}`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown; promoted?: unknown }
      if (res.ok) {
        drop(request.id)
        setNotice(action === 'ignore' ? MEMBERSHIP_REQUEST_IGNORED : approveNotice({ promoted: data.promoted === true, name: nameOf(request) }))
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
    <div data-testid="membership-requests">
      {requests.length > 0 && (
        <>
          <h3 data-testid="membership-request-count" className="mt-6 text-xs font-medium text-neutral-500">
            {membershipRequestCountLabel(requests.length)}
          </h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {requests.map((r) => (
              <li
                key={r.id}
                data-testid="membership-request-row"
                data-request-id={r.id}
                data-requester={r.requesterEmail ?? r.requesterName}
                className="flex items-start justify-between gap-2"
              >
                <span className="min-w-0">
                  <span className="block truncate">{nameOf(r)}</span>
                  <span className="block truncate text-xs text-neutral-500">
                    {r.requesterEmail ?? ''}
                    {r.requesterEmail !== null && ' · '}
                    {membershipRequestPagesLabel(r.pages)}
                  </span>
                  {r.message !== null && (
                    <span data-testid="membership-request-text" className="block whitespace-pre-wrap break-words text-xs text-neutral-500">
                      {r.message}
                    </span>
                  )}
                </span>
                <span className="flex flex-none gap-1">
                  <button
                    type="button"
                    data-testid="membership-request-approve"
                    disabled={busy !== null}
                    onClick={() => void decide(r, 'approve')}
                    className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
                  >
                    {busy === r.id ? '처리하는 중…' : '멤버로 올리기'}
                  </button>
                  <button
                    type="button"
                    data-testid="membership-request-ignore"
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
        <p role="status" data-testid="membership-request-list-notice" className="mt-2 text-xs text-neutral-500">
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
