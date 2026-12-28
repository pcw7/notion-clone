'use client'

/**
 * "Markdown 으로 복사" — 페이지 메뉴("···")의 한 줄 (MD-5 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-5]
 *
 * 글은 서버가 만든다(`GET …/pages/{id}/markdown` — 공개 API · MCP 와 같은 직렬화기). 여기는 `fetch` + `navigator.clipboard.writeText` 뿐이라
 * 이 부품은 페이지의 첫 JS 를 거의 키우지 않는다(직렬화기는 번들에 들어오지 않는다).
 *
 * 알림은 메뉴 밖(body)에 그린다 — 누르면 메뉴가 닫히고 닫힌 카드는 `hidden` 이라 그 안의 알림은 보이지 않는다.
 */

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import { copyText } from '@/lib/editor/copy-text'
import { MENU_ROW, usePageMenu } from './page-menu'

type Notice = { readonly text: string; readonly error: boolean }

/** 서버가 거절한 까닭 — 상태 코드와 본문의 `error` 로 말한다. */
function failureNotice(status: number, error: unknown): string {
  if (error === 'policy_disabled') return '워크스페이스 정책이 멤버의 내보내기를 막았습니다 — 소유자만 복사할 수 있습니다.'
  if (status === 401) return '로그인이 만료됐습니다. 다시 로그인해 주세요.'
  if (status === 404) return '복사할 페이지를 찾지 못했거나 볼 수 있는 권한이 없습니다.'
  return 'Markdown 을 준비하지 못했습니다.'
}

export function CopyMarkdownButton({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const menu = usePageMenu()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  const copy = async (): Promise<void> => {
    setBusy(true)
    menu?.close()
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/markdown`, { cache: 'no-store' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        setNotice({ text: failureNotice(res.status, body?.error), error: true })
        return
      }
      const data = (await res.json()) as { markdown: string; truncated: boolean }
      if (!(await copyText(data.markdown))) {
        setNotice({ text: 'Markdown 을 복사하지 못했습니다 — 브라우저가 클립보드를 막았습니다.', error: true })
        return
      }
      setNotice({
        text: data.truncated ? '일부만 복사했습니다 — 페이지가 너무 커서 앞부분만 담겼습니다.' : 'Markdown 을 복사했습니다.',
        error: false,
      })
    } catch {
      setNotice({ text: '연결에 실패했습니다.', error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        disabled={busy}
        data-testid="copy-markdown"
        className={menu ? MENU_ROW : 'rounded-md px-2 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800'}
      >
        Markdown 으로 복사
      </button>
      {notice !== null &&
        createPortal(
          <div
            role={notice.error ? 'alert' : 'status'}
            data-testid="copy-markdown-notice"
            className={`fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md px-3 py-2 text-sm shadow-lg ${notice.error ? 'bg-red-600 text-white' : 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'}`}
          >
            {notice.text}
          </div>,
          document.body,
        )}
    </>
  )
}
