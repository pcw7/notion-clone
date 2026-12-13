'use client'

/**
 * 볼 수 없는 페이지의 화면 — 접근 요청 (7e-1 · F-06-15)
 *
 * 서버가 "요청할 수 있는 페이지"라고 정한 뒤에만 온다(`page.tsx` — `noAccessState`). 제목도 경로도 싣지 않는다 — 이 화면이
 * 알려 주는 것은 "그 주소의 페이지가 있다"뿐이다(정본 §3.3 [보강] 접근 요청 ②).
 *
 * 이미 요청했으면(대기 중 · 하루 안에 무시됨) 버튼 대신 "보냈습니다"다 — 무시를 드러내지 않는다(같은 [보강] ③).
 *
 * 워크스페이스 밖의 사람(`outsider` · 7g-2)도 같은 화면 · 같은 요청 라우트다 — 말만 다르다(허락되면 게스트로 들어온다). 이 화면은
 * 레이아웃의 사이드바 없이 선다(그 사람에게는 워크스페이스의 아무것도 싣지 않는다 · `layout.tsx`).
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import {
  DATABASE_NO_ACCESS_HINT,
  DATABASE_NO_ACCESS_TITLE,
  NO_ACCESS_HINT,
  NO_ACCESS_TITLE,
  OUTSIDER_NO_ACCESS_HINT,
  OUTSIDER_REQUEST_SENT,
  REQUEST_SENT,
  accessRequestFailureMessage,
} from '../access-request-messages'
import { NoticeBack } from '../notice-back'
import { RequestMessageField, requestMessageOf } from './request-message-field'

export function NoAccess({
  workspaceId,
  pageId,
  requested,
  outsider = false,
  target = 'page',
}: {
  workspaceId: string
  /** 요청의 노드 id — `target` 이 `database` 면 데이터베이스 id 다(요청 라우트가 둘 다 받는다). */
  pageId: string
  requested: boolean
  /** 워크스페이스 밖의 사람인가(7g-2) — 문구만 바뀐다. */
  outsider?: boolean
  /** 무엇을 열려다 왔나(RQ-2) — 풀페이지 데이터베이스면 문구만 바뀐다(밖의 사람은 데이터베이스에 오지 않는다). */
  target?: 'page' | 'database'
}) {
  const router = useRouter()
  const [sent, setSent] = useState(requested)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 요청에 붙이는 글(RQ-1) — 접힌 채로 시작한다. 길이는 서버와 같은 다듬기 · 코드 포인트로 센다.
  const [message, setMessage] = useState('')
  const { trimmed, tooLong } = requestMessageOf(message)
  const database = target === 'database'

  async function request(): Promise<void> {
    if (tooLong) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/access-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(trimmed === null ? { kind: 'page_access' } : { kind: 'page_access', message: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (res.ok) {
        setSent(true)
        return
      }
      // 그 사이에 볼 수 있게 됐다 — 페이지를 다시 그린다.
      if (data.error === 'has_access') {
        router.refresh()
        return
      }
      setError(accessRequestFailureMessage(data.error))
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main
      data-testid="no-access"
      className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 py-12 text-center"
    >
      <h1 className="text-lg font-semibold">{database ? DATABASE_NO_ACCESS_TITLE : NO_ACCESS_TITLE}</h1>
      {sent ? (
        <p data-testid="access-requested" role="status" className="text-sm text-neutral-500">
          {outsider ? OUTSIDER_REQUEST_SENT : REQUEST_SENT}
        </p>
      ) : (
        <>
          <p className="text-sm text-neutral-500">{outsider ? OUTSIDER_NO_ACCESS_HINT : database ? DATABASE_NO_ACCESS_HINT : NO_ACCESS_HINT}</p>
          <RequestMessageField value={message} onChange={setMessage} disabled={busy} />
          <button
            type="button"
            data-testid="access-request"
            disabled={busy || tooLong}
            onClick={() => void request()}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            접근 요청
          </button>
        </>
      )}
      {error !== null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {/* "뒤로"(NV-2 · ⑥) — 404 화면과 같은 단추. 밖의 사람에게 워크스페이스 홈은 404 라 앞 항목이 없으면 `/`(자기 워크스페이스 목록) */}
      <NoticeBack fallbackHref={outsider ? '/' : undefined} />
    </main>
  )
}
