'use client'

/**
 * 멤버 추가 요청 목록 — 설정의 "멤버 초대" 절, 대기 중인 초대 옆 (RQ-3 · F-06-15)
 *
 * owner · membership_admin 에게만 온다(패널이 `canInvite` 로 가른다 — 판정은 라우트가 다시 한다). 줄마다 들일 이메일 · 요청한 사람 ·
 * 메시지와 "초대 보내기"(허락 — 같은 트랜잭션에서 초대를 만들고 메일을 보낸다) · "무시"(요청한 사람에게 알리지 않는다).
 *
 * 상태와 보내기는 `request-decisions.tsx`(멤버 요청 목록과 함께) — 새 초대는 서버 렌더를 다시 받아 옆의 "대기 중인 초대" 에 선다.
 */

import { MEMBER_REQUEST_IGNORED, approveNotice, decisionFailureMessage, memberRequestCountLabel } from './member-request-messages'
import { RequestDecisionButtons, RequestDecisionStatus, useRequestDecisions } from './request-decisions'

export type MemberRequestView = {
  readonly id: string
  readonly requesterName: string
  readonly requesterEmail: string | null
  readonly inviteeEmail: string
  readonly message: string | null
}

export function MemberRequestList({ workspaceId, initialRequests }: { workspaceId: string; initialRequests: MemberRequestView[] }) {
  const { requests, decide, busy, notice, error } = useRequestDecisions(`/api/workspaces/${workspaceId}/member-requests`, initialRequests, {
    done: (action, data, request) =>
      action === 'ignore'
        ? MEMBER_REQUEST_IGNORED
        : approveNotice({ invited: data.invited === true, email: typeof data.email === 'string' ? data.email : request.inviteeEmail, reason: data.reason }),
    failed: decisionFailureMessage,
  })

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
                <RequestDecisionButtons testId="member-request" approveLabel="초대 보내기" id={r.id} busy={busy} onDecide={(action) => decide(r, action)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <RequestDecisionStatus testId="member-request-list-notice" notice={notice} error={error} />
    </div>
  )
}
