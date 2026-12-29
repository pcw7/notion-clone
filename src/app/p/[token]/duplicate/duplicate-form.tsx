'use client'

/**
 * 복제할 워크스페이스를 고르고 누르는 폼 (DU-2 · F-06-08) — DU-1 의 라우트를 부른다.
 *
 * 하이드레이션 전에는 단추가 막혀 있다 — 그 전의 제출은 GET 이 되어 주소의 `?page=`(뿌리)를 잃는다.
 */

import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react'

import { duplicateFailureMessage, duplicateOpenPath, duplicateResultMessage, type DuplicateOutcome } from '../../duplicate-messages'

const never = () => () => {}

export function DuplicateForm({
  token,
  pageId,
  workspaces,
}: {
  token: string
  pageId: string | undefined
  workspaces: readonly { readonly workspaceId: string; readonly name: string }[]
}) {
  const ready = useSyncExternalStore(never, () => true, () => false)
  const [chosen, setChosen] = useState(workspaces.length === 1 ? workspaces[0]!.workspaceId : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ readonly message: string; readonly href: string } | null>(null)
  // 두 번 누름 — 상태가 다시 그려지기 전의 둘째 제출도 막는다
  const sending = useRef(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || chosen === '') return
    sending.current = true
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${chosen}/public-duplicates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, ...(pageId === undefined ? {} : { pageId }) }),
      })
      const body = (await res.json().catch(() => null)) as (DuplicateOutcome & { error?: string }) | null
      if (res.status !== 201 || body === null) {
        setError(duplicateFailureMessage(body?.error, res.headers.get('retry-after')))
      } else {
        const href = duplicateOpenPath(chosen, body)
        const message = duplicateResultMessage(body)
        if (message === null) {
          // 떠날 때까지 막아 둔다(다시 누르면 사본이 하나 더 생긴다)
          window.location.assign(href)
          return
        }
        setResult({ message, href })
        return
      }
    } catch {
      setError(duplicateFailureMessage(null))
    }
    sending.current = false
    setBusy(false)
  }

  if (result !== null) {
    return (
      <div role="status" data-testid="public-duplicate-result">
        <p>{result.message}</p>
        <p>
          <a className="pub-duplicate-open" href={result.href} data-testid="public-duplicate-open">
            사본 열기
          </a>
        </p>
      </div>
    )
  }

  return (
    <form className="pub-duplicate-form" data-testid="public-duplicate-form" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        <legend>어디에 복제할까요?</legend>
        {workspaces.map((workspace) => (
          <label key={workspace.workspaceId} className="pub-duplicate-choice">
            <input
              type="radio"
              name="workspace"
              value={workspace.workspaceId}
              checked={chosen === workspace.workspaceId}
              onChange={() => setChosen(workspace.workspaceId)}
              data-testid="public-duplicate-workspace"
            />
            <span>{workspace.name}</span>
          </label>
        ))}
      </fieldset>
      {error !== null && (
        <p role="alert" className="pub-report-error" data-testid="public-duplicate-error">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="pub-note" data-testid="public-duplicate-busy">
          복제하는 중…
        </p>
      )}
      <button type="submit" disabled={!ready || busy || chosen === ''} data-testid="public-duplicate-submit">
        복제
      </button>
    </form>
  )
}
