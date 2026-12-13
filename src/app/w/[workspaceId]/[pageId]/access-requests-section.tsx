'use client'

/**
 * 공유 패널의 "접근 요청" 절 (7e-1 · RQ-1 · F-06-15) — 대기 중인 요청과 허락 · 무시.
 *
 * 패널을 열고 목록이 온 뒤, 요청이 있을 때에야 선다 — 지연 로드한다(페이지 화면의 첫 JS 예산 · `share-panel.tsx`). 처리(`decide`)와
 * 목록 읽기는 패널이 한다 — 여기는 그리고 레벨을 고르게만 한다.
 *
 * 요청한 사람이 붙인 글(RQ-1)은 사람이 쓴 글이라 React 의 기본 이스케이프로만 그린다(HTML 로 넣지 않는다). 세 줄에서 자른다.
 */

import { useState } from 'react'

import { approveLevelOptions, defaultApproveLevel, requestKindLabel, requesterLabel } from '../access-request-messages'

export type AccessRequestRow = {
  id: string
  requesterId: string
  name: string
  email: string | null
  guest: boolean
  /** 워크스페이스 밖의 사람(7g-2) — 허락하면 게스트로 들어온다. */
  outsider: boolean
  kind: string
  requestedLevel: string | null
  /** 요청한 사람이 붙인 글(RQ-1) — 없으면 null. */
  message: string | null
  /** 게스트 추가 요청(RQ-4)의 들일 이메일 — 다른 요청은 null. 이 요청의 허락은 게스트 레벨만 고른다. */
  inviteeEmail: string | null
}

export function AccessRequestsSection({
  requests,
  busy,
  database = false,
  onDecide,
}: {
  requests: AccessRequestRow[]
  busy: boolean
  /** 데이터베이스의 공유 패널인가(RQ-2) — 허락할 레벨에 "내용 편집"이 더 선다. */
  database?: boolean
  onDecide: (request: AccessRequestRow, action: 'approve' | 'ignore', level: string) => void
}) {
  const [requestLevels, setRequestLevels] = useState<Record<string, string>>({})
  return (
    <section
      data-testid="access-requests"
      aria-label="접근 요청"
      className="mb-3 flex flex-col gap-2 border-b border-neutral-200 pb-3 dark:border-neutral-800"
    >
      <h3 className="text-xs font-medium text-neutral-500">접근 요청 {requests.length}</h3>
      <ul className="flex flex-col gap-2">
        {requests.map((r) => {
          const guestInvite = r.kind === 'add_guest' // 들일 사람은 게스트가 된다 — 게스트 레벨만(전체 권한 · 내용 편집 없음)
          const options = approveLevelOptions(r.guest || guestInvite, database && !guestInvite)
          const level = requestLevels[r.id] ?? defaultApproveLevel(options, r.requestedLevel)
          return (
            <li
              key={r.id}
              data-testid="access-request-row"
              data-request-id={r.id}
              className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm"
            >
              <span className="min-w-0 truncate">
                <span data-testid={r.outsider ? 'access-request-outsider' : undefined}>{requesterLabel(r)}</span>
                <span data-testid="access-request-kind" className="ml-1 text-xs text-neutral-400">
                  {requestKindLabel(r.kind)}
                </span>
                {r.inviteeEmail !== null && (
                  <span data-testid="access-request-invitee" className="ml-1">
                    → {r.inviteeEmail}
                  </span>
                )}
              </span>
              <span className="flex flex-none items-center gap-1">
                <select
                  aria-label={`${r.inviteeEmail ?? r.name} 님에게 줄 권한`}
                  data-testid="access-request-level"
                  value={level}
                  disabled={busy}
                  onChange={(e) => {
                    const value = e.target.value
                    setRequestLevels((prev) => ({ ...prev, [r.id]: value }))
                  }}
                  className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700"
                >
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="access-request-approve"
                  disabled={busy}
                  onClick={() => onDecide(r, 'approve', level)}
                  className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
                >
                  허락
                </button>
                <button
                  type="button"
                  data-testid="access-request-ignore"
                  disabled={busy}
                  onClick={() => onDecide(r, 'ignore', level)}
                  className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs text-neutral-500 dark:border-neutral-700"
                >
                  무시
                </button>
              </span>
              {r.message !== null && (
                <blockquote
                  data-testid="access-request-message"
                  className="line-clamp-3 w-full whitespace-pre-wrap border-l-2 border-neutral-300 pl-2 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
                >
                  {r.message}
                </blockquote>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
