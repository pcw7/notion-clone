'use client'

/**
 * 멤버 요청 목록 — 설정의 "멤버 초대" 절, 멤버 추가 요청 옆 (RQ-5 · F-06-15)
 *
 * owner · membership_admin 에게만 온다(패널이 `canInvite` 로 가른다 — 판정은 라우트가 다시 한다). 줄마다 게스트 이름 · 이메일 · 받은 페이지 수 · 메시지와
 * "멤버로 올리기"(허락 — 같은 트랜잭션에서 역할을 멤버로 바꾼다) · "무시"(요청한 사람에게 알리지 않는다).
 *
 * 상태와 보내기는 `request-decisions.tsx`(멤버 추가 요청 목록과 함께).
 */

import { RequestDecisionButtons, RequestDecisionStatus, useRequestDecisions } from './request-decisions'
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
  const nameOf = (r: MembershipRequestView) => (r.requesterName === '' ? (r.requesterEmail ?? '알 수 없음') : r.requesterName)

  const { requests, decide, busy, notice, error } = useRequestDecisions(`/api/workspaces/${workspaceId}/membership-requests`, initialRequests, {
    done: (action, data, request) => (action === 'ignore' ? MEMBERSHIP_REQUEST_IGNORED : approveNotice({ promoted: data.promoted === true, name: nameOf(request) })),
    failed: decisionFailureMessage,
  })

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
                <RequestDecisionButtons testId="membership-request" approveLabel="멤버로 올리기" id={r.id} busy={busy} onDecide={(action) => decide(r, action)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <RequestDecisionStatus testId="membership-request-list-notice" notice={notice} error={error} />
    </div>
  )
}
