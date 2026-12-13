'use client'

/**
 * 공유 패널의 "편집 권한 요청" 줄 (7e-2 · RQ-2 · F-06-15) — 볼 수는 있지만 고칠 수 없는 사람에게만 선다(서버가 `editRequest` 를 준다).
 *
 * 요청에 메시지를 붙일 수 있다(권한 없음 화면의 "메시지 붙이기"와 같은 입력 — `request-message-field.tsx`). 패널을 열고 목록이 온 뒤에야
 * 서는 줄이라 지연 로드한다(페이지 화면의 첫 JS 예산 · `share-panel.tsx`). 보내고 나면 목록을 다시 읽는 일은 패널이 한다(`onDone`) —
 * "요청했습니다"는 서버가 아는 상태로 선다(이미 열린 요청 · 하루 안에 무시된 요청도 같다).
 */

import { useState } from 'react'

import { EDIT_REQUEST_HINT, EDIT_REQUEST_SENT, accessRequestFailureMessage } from '../access-request-messages'
import { RequestMessageField, requestMessageOf } from './request-message-field'

export function EditRequestLine({
  workspaceId,
  pageId,
  requested,
  busy,
  onDone,
}: {
  workspaceId: string
  /** 노드 id — 페이지 · 데이터베이스(요청 라우트가 둘 다 받는다). */
  pageId: string
  requested: boolean
  busy: boolean
  /** 보낸 뒤 — 실패 문구(없으면 null) · 그 사이에 고칠 수 있게 됐는가(`has_access`). 패널이 목록을 다시 읽고 필요하면 화면을 새로 그린다. */
  onDone: (result: { readonly error: string | null; readonly hasAccess: boolean }) => Promise<void>
}) {
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')
  const { trimmed, tooLong } = requestMessageOf(message)

  async function send(): Promise<void> {
    if (tooLong) return
    setSending(true)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/access-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(trimmed === null ? { kind: 'edit_access' } : { kind: 'edit_access', message: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      const hasAccess = data.error === 'has_access'
      await onDone({ error: res.ok || hasAccess ? null : accessRequestFailureMessage(data.error), hasAccess })
    } catch {
      await onDone({ error: '연결에 실패했습니다.', hasAccess: false })
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      data-testid="edit-request"
      className="mt-3 flex flex-col gap-2 border-t border-neutral-200 pt-3 text-xs text-neutral-500 dark:border-neutral-800"
    >
      {requested ? (
        <span data-testid="edit-requested">{EDIT_REQUEST_SENT}</span>
      ) : (
        <>
          <p>
            {EDIT_REQUEST_HINT}{' '}
            <button
              type="button"
              data-testid="edit-request-send"
              disabled={busy || sending || tooLong}
              onClick={() => void send()}
              className="underline underline-offset-2"
            >
              편집 권한 요청
            </button>
          </p>
          <RequestMessageField value={message} onChange={setMessage} disabled={busy || sending} />
        </>
      )}
    </div>
  )
}
