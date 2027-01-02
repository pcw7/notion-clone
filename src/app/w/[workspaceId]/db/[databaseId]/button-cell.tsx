'use client'

/**
 * 버튼 칸 — 속성 이름의 단추 (자동화 5a-3 · F-03-15)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑩
 *
 * 누르면 그 행에서 버튼의 액션을 실행하고(`table-api.ts` `pressButton` — 누를 때마다 새 멱등 키) 결과를 칸에 짧게 말한다. 도는 동안은
 * 단추를 막는다(두 번 눌러도 한 번). 실행 전에 묻는 버튼(CQ-1)은 확인 창(`button-confirm.ts`)을 거친다. 값을 고칠 수 없는 사람에게는 눌리지 않는다(서버가 다시 묻는다 — 거절은 말로). 바뀐 칸은 표 변경
 * 알림이 다시 그린다(X-5) — 이 칸은 결과만 말한다.
 *
 * 칸을 고르는 누르기(`onCellMouseDown`) · 카드를 여는 누르기로 번지지 않게 막는다 — 단추를 누르는 것이 칸을 고르거나 카드를 여는 것이
 * 아니다. 표 · 행 페이지 · 보드 · 갤러리의 카드가 이 칸을 쓴다(5a-4 · 정본 ⑪).
 */

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import type { ButtonTone } from './button-messages'

const TONE: Record<ButtonTone, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-warning',
  error: 'text-danger',
}

export function ButtonCell({
  workspaceId,
  rowId,
  propertyId,
  name,
  canPress,
}: {
  workspaceId: string
  rowId: string
  propertyId: string
  name: string
  canPress: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ readonly text: string; readonly tone: ButtonTone; readonly blockedUrl?: string } | null>(null)
  const router = useRouter()
  const button = useRef<HTMLButtonElement>(null)
  /** 누른 일이 끝나지 않았다 — 물음 창이 떠 있는 동안은 단추를 막지 않으므로(닫으면 포커스가 돌아온다) 두 번 누르기는 여기서 막는다. */
  const running = useRef(false)
  /** 확인해서 다시 보내면 단추가 막히며 포커스를 잃는다 — 끝나면 돌려준다(CQ-1). */
  const refocus = useRef(false)
  const leaving = useRef<AbortController | null>(null)
  useEffect(() => () => leaving.current?.abort(), [])
  useEffect(() => {
    if (busy || !refocus.current) return
    refocus.current = false
    if (document.activeElement === document.body) button.current?.focus()
  }, [busy])

  const press = async () => {
    if (running.current) return
    running.current = true
    leaving.current = new AbortController()
    setBusy(true)
    setResult(null)
    // 누르는 일과 결과 문구는 누를 때 받는다 — 처음 화면에 싣지 않는다(BD-5). 못 받으면(연결이 끊겼다) 누르지 않은 것이다
    const loaded = await import('./button-press').catch(() => null)
    setResult(
      loaded === null
        ? { text: '연결에 실패해 누르지 못했습니다.', tone: 'error' }
        : await loaded.pressRowButton(workspaceId, rowId, propertyId, (href) => router.push(href), {
            title: name || '버튼',
            opener: button.current,
            signal: leaving.current.signal,
            asking: () => setBusy(false),
            running: () => {
              refocus.current = true
              setBusy(true)
            },
          }),
    )
    running.current = false
    setBusy(false)
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <button
        ref={button}
        type="button"
        data-testid="db-button-cell"
        aria-busy={busy}
        disabled={!canPress || busy}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        // 보드 카드는 pointerdown 으로 끌기를 시작한다 — 단추를 누르는 것이 카드를 끄는 것이 아니다
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          // 카드(보드 · 갤러리)를 여는 누르기로 번지지 않게
          e.stopPropagation()
          e.preventDefault()
          void press()
        }}
        title={canPress ? undefined : '이 표의 값을 고칠 수 있는 사람만 누를 수 있습니다'}
        className="max-w-full shrink-0 truncate rounded-md border border-neutral-300 bg-white px-2 py-0.5 text-xs font-medium hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-900 dark:hover:bg-neutral-800"
      >
        {busy ? '…' : name || '버튼'}
      </button>
      {/* 칸이 좁으면 잘린다 — 실패의 까닭은 올려 두면 다 보인다 */}
      {result !== null && (
        <span role="status" data-testid="db-button-result" title={result.text} data-tone={result.tone} className={`min-w-0 truncate text-xs ${TONE[result.tone]}`}>
          {/* 막힌 새 탭(BO-1) — 칸이 좁아 글이 잘려도 링크는 보이게 앞에 둔다. 카드 · 칸의 누르기로 번지지 않게 */}
          {result.blockedUrl !== undefined && (
            <a
              href={result.blockedUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={result.blockedUrl}
              data-testid="db-button-open-link"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="mr-1 underline"
            >
              주소 열기
            </a>
          )}
          {result.text}
        </span>
      )}
    </span>
  )
}
