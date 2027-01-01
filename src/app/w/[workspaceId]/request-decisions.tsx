'use client'

/**
 * 요청 목록(멤버 추가 요청 · 멤버 요청)이 함께 쓰는 것 — 허락 · 무시의 상태와 보내기 · 두 단추 · 알림 줄.
 *
 * 목록은 **props 가 정본**이고 여기는 처리한 id 만 든다(`PendingInviteList` 와 같다) — 처리하면 그 줄을 곧바로 빼고 서버 렌더를 다시 받는다.
 * 이미 처리됐거나 없는 요청(404 · 409)도 그 줄을 뺀다 — 목록이 낡았다는 뜻이다.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export type RequestAction = 'approve' | 'ignore'

export function useRequestDecisions<T extends { readonly id: string }>(
  /** 요청 하나의 주소 앞부분 — 뒤에 `/{id}/{action}` 이 붙는다. */
  url: string,
  initialRequests: T[],
  messages: {
    done: (action: RequestAction, data: Record<string, unknown>, request: T) => string
    failed: (error: unknown) => string
  },
) {
  const router = useRouter()
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const requests = initialRequests.filter((r) => !removed.has(r.id))
  const drop = (id: string) => setRemoved((prev) => new Set(prev).add(id))
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function decide(request: T, action: RequestAction): Promise<void> {
    setBusy(request.id)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`${url}/${request.id}/${action}`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (res.ok) {
        drop(request.id)
        setNotice(messages.done(action, data, request))
        router.refresh()
        return
      }
      if (data.error === 'not_found' || data.error === 'decided') drop(request.id)
      setError(messages.failed(data.error))
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(null)
    }
  }

  return { requests, decide, busy, notice, error }
}

/** 줄의 "허락" · "무시" — `data-testid` 는 `{testId}-approve` · `{testId}-ignore`. */
export function RequestDecisionButtons({
  testId,
  approveLabel,
  id,
  busy,
  onDecide,
}: {
  testId: string
  approveLabel: string
  id: string
  /** 처리하는 중인 요청 — 있는 동안은 어느 줄도 못 누른다. */
  busy: string | null
  onDecide: (action: RequestAction) => Promise<void>
}) {
  return (
    <span className="flex flex-none gap-1">
      <button
        type="button"
        data-testid={`${testId}-approve`}
        disabled={busy !== null}
        onClick={() => void onDecide('approve')}
        className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
      >
        {busy === id ? '처리하는 중…' : approveLabel}
      </button>
      <button
        type="button"
        data-testid={`${testId}-ignore`}
        disabled={busy !== null}
        onClick={() => void onDecide('ignore')}
        className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-700"
      >
        무시
      </button>
    </span>
  )
}

export function RequestDecisionStatus({ testId, notice, error }: { testId: string; notice: string | null; error: string | null }) {
  return (
    <>
      {notice !== null && (
        <p role="status" data-testid={testId} className="mt-2 text-xs text-neutral-500">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </>
  )
}
