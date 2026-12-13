'use client'

/**
 * AI 로 데이터베이스 만들기 — 창 (76번 트랙 BA-2 · F-10-15)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1] ⑤ · [보강 BA-2]
 *
 * 두 단계다. **입력** — 설명 칸 · 예시 칩 · "제안 받기"(AI 응답 1회). 기다리는 동안 "멈추기"가 요청을 끊고 입력으로 돌아간다(오류가 아니다).
 * **미리보기** — 이름 · 프로퍼티 표 · 뷰 줄 · "만들 수 없어 뺀 것". 이름을 고치고 프로퍼티 · 뷰를 지운 뒤 "만들기"가 고친 구조를 적용한다
 * (서버가 다시 정규화한다). "다시 제안"은 같은 설명으로 새 제안 · "버리기"는 제안을 버리고 닫는다. 제안이 남은 채 창을 닫아도 버리기를 부른다.
 *
 * 자리는 진입점이 정한다(사이드바 = 워크스페이스 최상위 · teamspace 화면 = 그 teamspace) — 창에 자리 고르기를 두지 않는다.
 * 열 때마다 새로 마운트되므로 입력 · 제안이 비워진 채 시작한다. 창은 눌러 연 뒤에야 받는다(`ai-build-button.tsx`).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'

import { useFocusTrap } from '@/app/use-focus-trap'

import {
  AI_BUILD_NETWORK_ERROR,
  AI_BUILD_PROMPT_MAX,
  AI_BUILD_VIEWS_EMPTY_NOTE,
  AI_EXTEND_EMPTY_NOTE,
  allViewsRemoved,
  buildApplyBody,
  buildDialogText,
  buildExtendApplyBody,
  buildFailureMessage,
  canRemoveProperty,
  draftOf,
  droppedHeading,
  droppedReasonText,
  extendDraftOf,
  nothingLeftToAdd,
  promptRemaining,
  promptSendable,
  propertyTypeLabel,
  viewTypeLabel,
  type Draft,
  type ProposedExtend,
  type ProposedSpec,
} from './ai-build-messages'

type Dropped = { readonly kind: string; readonly name: string; readonly type: string; readonly message: string; readonly reason?: string }
type Phase = 'input' | 'waiting' | 'preview' | 'creating'

const INPUT = 'rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'
const BUTTON = 'rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800'
const PRIMARY = 'rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white hover:bg-neutral-700 disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900'

export function AiBuildDialog({
  workspaceId,
  teamspaceId = null,
  databaseId = null,
  onClose,
}: {
  workspaceId: string
  teamspaceId?: string | null
  /** 있으면 더하기 모드(BA-4) — 그 데이터베이스에 프로퍼티 · 뷰를 더한다. 없으면 새 데이터베이스 만들기. */
  databaseId?: string | null
  onClose: () => void
}) {
  const router = useRouter()
  const mode = databaseId === null ? 'create' : 'extend'
  const text = buildDialogText(mode)
  const [phase, setPhase] = useState<Phase>('input')
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dropped, setDropped] = useState<readonly Dropped[]>([])
  const runRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const base = `/api/workspaces/${workspaceId}/ai/build`

  /** 남아 있는 제안을 버린다 — 실패는 무시한다(창을 닫는 길을 막지 않는다). */
  const discardRun = useCallback(() => {
    const id = runRef.current
    runRef.current = null
    if (id === null) return
    void fetch(`${base}/${id}/discard`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', keepalive: true }).catch(() => undefined)
  }, [base])

  const close = useCallback(() => {
    abortRef.current?.abort()
    discardRun()
    onClose()
  }, [discardRun, onClose])

  // Tab 은 창 안에서만 돈다 · 닫으면 연 요소로(FT-1)
  useFocusTrap(boxRef)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [close])

  const propose = async () => {
    if (!promptSendable(prompt) || phase === 'waiting') return
    discardRun() // 다시 제안이면 앞의 것은 버린다
    const controller = new AbortController()
    abortRef.current = controller
    setPhase('waiting')
    setError(null)
    try {
      const res = await fetch(mode === 'extend' ? `${base}/extend` : base, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mode === 'extend' ? { databaseId, prompt: prompt.trim() } : { prompt: prompt.trim() }),
        signal: controller.signal,
      })
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: unknown; run?: { id: string; spec: ProposedSpec | ProposedExtend; dropped?: Dropped[] } }
        | null
      if (!res.ok || data?.ok !== true || data.run === undefined) {
        const message = buildFailureMessage(data, mode)
        setError(message === '' ? null : message)
        setPhase('input')
        return
      }
      runRef.current = data.run.id
      setDraft(mode === 'extend' ? extendDraftOf(data.run.spec) : draftOf(data.run.spec as ProposedSpec))
      setDropped(data.run.dropped ?? [])
      setPhase('preview')
    } catch (e) {
      // 멈추기(요청을 끊음)는 오류가 아니다 — 입력으로 돌아간다
      setError(e instanceof DOMException && e.name === 'AbortError' ? null : AI_BUILD_NETWORK_ERROR)
      setPhase('input')
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  const stop = () => abortRef.current?.abort()

  const apply = async () => {
    const id = runRef.current
    if (draft === null || id === null || phase !== 'preview') return
    setPhase('creating')
    setError(null)
    try {
      const res = await fetch(`${base}/${id}/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mode === 'extend' ? buildExtendApplyBody(draft) : buildApplyBody(draft, { teamspaceId })),
      })
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown; databaseId?: string } | null
      if (!res.ok || data?.ok !== true || typeof data.databaseId !== 'string') {
        setError(buildFailureMessage(data, mode))
        setPhase('preview')
        return
      }
      runRef.current = null // 만들었으니 버릴 제안이 없다
      onClose()
      // 더하기는 그 화면에 머문다 — 새로 그려 새 프로퍼티 · 뷰 탭이 보이게 한다. 만들기는 새 데이터베이스로 간다.
      if (mode === 'create') router.push(`/w/${workspaceId}/db/${data.databaseId}`)
      router.refresh()
    } catch {
      setError(AI_BUILD_NETWORK_ERROR)
      setPhase('preview')
    }
  }

  const discardAndClose = () => {
    discardRun()
    onClose()
  }

  const edit = (patch: (d: Draft) => Draft) => setDraft((d) => (d === null ? d : patch(d)))
  const remaining = promptRemaining(prompt)

  // 문서 맨 위로 띄운다 — 사이드바 안에 그리면 데이터베이스 화면의 도구줄 아래로 깔려 눌리지 않는다(e2e 가 잡았다)
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 pt-20" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={text.title}
        data-testid="ai-build-dialog"
        data-phase={phase}
        data-mode={mode}
        className="flex max-h-[80vh] w-[34rem] max-w-[95vw] flex-col gap-3 overflow-y-auto rounded-lg border border-neutral-200 bg-white p-4 shadow-xl dark:border-neutral-800 dark:bg-neutral-950"
      >
        <h2 className="text-sm font-medium">{text.title}</h2>

        {(phase === 'input' || phase === 'waiting') && (
          <>
            <textarea
              data-testid="ai-build-prompt"
              aria-label={text.promptLabel}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={phase === 'waiting'}
              rows={4}
              placeholder={text.placeholder}
              className={`${INPUT} resize-none`}
              autoFocus
            />
            <div className="flex items-center justify-between text-xs text-neutral-500">
              <div className="flex flex-wrap gap-1">
                {text.examples.map((example) => (
                  <button
                    key={example}
                    type="button"
                    data-testid="ai-build-example"
                    disabled={phase === 'waiting'}
                    onClick={() => setPrompt(example)}
                    className="rounded-full border border-neutral-300 px-2 py-0.5 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    {example}
                  </button>
                ))}
              </div>
              <span data-testid="ai-build-remaining" className={prompt.length > AI_BUILD_PROMPT_MAX ? 'text-red-600' : ''}>
                {remaining}자 남음
              </span>
            </div>
            <p className="text-xs text-neutral-500">{text.costNote}</p>
          </>
        )}

        {phase === 'waiting' && (
          <p role="status" data-testid="ai-build-waiting" className="text-sm text-neutral-600">
            제안을 만드는 중…
          </p>
        )}

        {draft !== null && (phase === 'preview' || phase === 'creating') && (
          <section data-testid="ai-build-preview" className="flex flex-col gap-3">
            {mode === 'create' && (
              <div className="flex items-center gap-2">
                <span aria-hidden>{draft.icon ?? '▦'}</span>
                <input
                  data-testid="ai-build-name"
                  aria-label="데이터베이스 이름"
                  value={draft.name}
                  onChange={(e) => edit((d) => ({ ...d, name: e.target.value }))}
                  className={`${INPUT} flex-1`}
                />
              </div>
            )}

            {text.propsHead !== null && draft.properties.some((p) => !p.removed) && (
              <p data-testid="ai-build-props-head" className="text-xs font-medium text-neutral-600">
                {text.propsHead}
              </p>
            )}
            <ul data-testid="ai-build-props" className="flex flex-col gap-1">
              {draft.properties.map((p, i) =>
                p.removed ? null : (
                  <li key={p.was} data-testid="ai-build-prop" data-prop={p.was} className="flex items-center gap-2 text-sm">
                    <input
                      data-testid="ai-build-prop-name"
                      aria-label={`프로퍼티 이름 — ${p.was}`}
                      value={p.name}
                      onChange={(e) => edit((d) => ({ ...d, properties: d.properties.map((q) => (q.was === p.was ? { ...q, name: e.target.value } : q)) }))}
                      className={`${INPUT} w-40`}
                    />
                    <span data-testid="ai-build-prop-type" className="w-24 shrink-0 text-xs text-neutral-500">
                      {propertyTypeLabel(p.type)}
                    </span>
                    <span className="flex flex-1 flex-wrap gap-1">
                      {(p.options ?? []).map((o) => (
                        <span key={o.name} data-testid="ai-build-option" className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-800">
                          {o.name}
                        </span>
                      ))}
                    </span>
                    {canRemoveProperty(i, mode) && (
                      <button
                        type="button"
                        data-testid="ai-build-prop-remove"
                        aria-label={`프로퍼티 지우기 — ${p.name}`}
                        onClick={() => edit((d) => ({ ...d, properties: d.properties.map((q) => (q.was === p.was ? { ...q, removed: true } : q)) }))}
                        className="rounded px-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        ×
                      </button>
                    )}
                  </li>
                ),
              )}
            </ul>

            {text.viewsHead !== null && draft.views.some((v) => !v.removed) && (
              <p data-testid="ai-build-views-head" className="text-xs font-medium text-neutral-600">
                {text.viewsHead}
              </p>
            )}
            <ul data-testid="ai-build-views" className="flex flex-col gap-1">
              {draft.views.map((v, i) =>
                v.removed ? null : (
                  <li key={`${i}:${v.name}`} data-testid="ai-build-view" className="flex items-center gap-2 text-sm">
                    <span className="flex-1">{v.name}</span>
                    <span className="text-xs text-neutral-500">{viewTypeLabel(v.type)}</span>
                    <button
                      type="button"
                      data-testid="ai-build-view-remove"
                      aria-label={`뷰 지우기 — ${v.name}`}
                      onClick={() => edit((d) => ({ ...d, views: d.views.map((w, j) => (j === i ? { ...w, removed: true } : w)) }))}
                      className="rounded px-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      ×
                    </button>
                  </li>
                ),
              )}
            </ul>
            {mode === 'create' && allViewsRemoved(draft) && (
              <p data-testid="ai-build-views-empty" className="text-xs text-neutral-500">
                {AI_BUILD_VIEWS_EMPTY_NOTE}
              </p>
            )}
            {mode === 'extend' && nothingLeftToAdd(draft) && (
              <p data-testid="ai-build-views-empty" className="text-xs text-neutral-500">
                {AI_EXTEND_EMPTY_NOTE}
              </p>
            )}

            {dropped.length > 0 && (
              <div data-testid="ai-build-dropped" className="rounded-md bg-neutral-50 p-2 text-xs text-neutral-600 dark:bg-neutral-900">
                <p className="font-medium">{droppedHeading(mode, dropped.map((d) => d.reason))}</p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {dropped.map((d, i) => (
                    <li key={`${i}:${d.name}`} data-testid="ai-build-dropped-item">
                      {d.name === '' ? '' : <strong>{d.name}</strong>}
                      {d.name === '' ? '' : ' — '}
                      {droppedReasonText(d.reason, d.message)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {error !== null && (
          <p role="alert" data-testid="ai-build-error" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          {(phase === 'input' || phase === 'waiting') && (
            <>
              <button type="button" onClick={close} className={BUTTON}>
                닫기
              </button>
              {phase === 'waiting' ? (
                <button type="button" data-testid="ai-build-stop" onClick={stop} className={BUTTON}>
                  멈추기
                </button>
              ) : (
                <button type="button" data-testid="ai-build-propose" disabled={!promptSendable(prompt)} onClick={() => void propose()} className={PRIMARY}>
                  제안 받기
                </button>
              )}
            </>
          )}
          {(phase === 'preview' || phase === 'creating') && (
            <>
              <button type="button" data-testid="ai-build-discard" disabled={phase === 'creating'} onClick={discardAndClose} className={BUTTON}>
                버리기
              </button>
              <button type="button" data-testid="ai-build-retry" disabled={phase === 'creating'} onClick={() => void propose()} className={BUTTON} title="AI 응답 1회를 씁니다">
                다시 제안
              </button>
              <button type="button" data-testid="ai-build-apply" disabled={phase === 'creating' || (mode === 'create' ? (draft?.name.trim() ?? '') === '' : draft === null || nothingLeftToAdd(draft))} onClick={() => void apply()} className={PRIMARY}>
                {phase === 'creating' ? text.applying : text.apply}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
