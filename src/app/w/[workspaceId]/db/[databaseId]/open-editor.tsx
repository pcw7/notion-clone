'use client'

/**
 * "페이지 · 주소 열기" 의 편집 칸 (BO-1 · F-08-07) — `action-editor.tsx` 가 그 액션을 그릴 때만 받는다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BO-1]
 *
 * 셋 중 하나를 고른다 — 방금 만든 페이지(앞에 "다른 표에 행 추가"가 있을 때만) · 페이지(AI 범위 · 지시가 쓰는 페이지 고르개 `ai/page-picker.tsx`) · 주소.
 * 고른 페이지의 이름은 저장한 것이 id 뿐이라 따로 묻는다(`mention-labels` — 볼 수 없으면 null). 고르개는 "페이지 고르기"를 눌러야 선다: 라디오를
 * 화살표로 지나가는 것만으로 포커스를 검색 칸에 뺏기지 않게.
 */

import { useEffect, useId, useRef, useState } from 'react'

import { PagePicker } from '../../ai/page-picker'

export type OpenDraftTarget = { readonly kind: 'created' } | { readonly kind: 'page'; readonly pageId: string } | { readonly kind: 'url'; readonly url: string }

export default function OpenEditor({
  p,
  workspaceId,
  target,
  canCreated,
  onChange,
}: {
  p: string
  workspaceId: string
  target: OpenDraftTarget
  /** 이 액션 앞에 "다른 표에 행 추가"가 있는가. */
  canCreated: boolean
  onChange: (target: OpenDraftTarget) => void
}) {
  const name = useId()
  const [picking, setPicking] = useState(false)
  const pageId = target.kind === 'page' ? target.pageId : ''
  /** 이름을 물은 id 와 답 — null 은 볼 수 없는 페이지. */
  const [label, setLabel] = useState<{ readonly id: string; readonly title: string | null } | null>(null)
  const pickButton = useRef<HTMLButtonElement>(null)
  /** 고르개를 닫으면 연 단추로 포커스를 돌려준다. */
  const returnFocus = useRef(false)

  useEffect(() => {
    if (pageId === '') return
    let alive = true
    void fetch(`/api/workspaces/${workspaceId}/mention-labels?pages=${pageId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { pages?: Record<string, string | null> } | null) => {
        if (alive && body?.pages !== undefined) setLabel({ id: pageId, title: body.pages[pageId] ?? null })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [workspaceId, pageId])

  useEffect(() => {
    if (picking || !returnFocus.current) return
    returnFocus.current = false
    pickButton.current?.focus()
  }, [picking])

  const close = () => {
    returnFocus.current = true
    setPicking(false)
  }
  const radio = (kind: OpenDraftTarget['kind'], text: string, disabled = false) => (
    <label className={`flex items-center gap-1 ${disabled ? 'text-neutral-400 dark:text-neutral-500' : ''}`}>
      <input
        type="radio"
        name={name}
        data-testid={`${p}-open-${kind}`}
        checked={target.kind === kind}
        disabled={disabled}
        onChange={() => {
          setPicking(false)
          onChange(kind === 'created' ? { kind } : kind === 'page' ? { kind, pageId: '' } : { kind, url: '' })
        }}
      />
      {text}
    </label>
  )

  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="sr-only">무엇을 열까요</legend>
      {radio('created', '방금 만든 페이지', !canCreated)}
      {!canCreated && (
        <p data-testid={`${p}-open-created-note`} className={target.kind === 'created' ? 'text-amber-700 dark:text-amber-400' : 'text-neutral-500'}>
          앞에 &quot;다른 표에 행 추가&quot;가 있어야 고를 수 있습니다.
        </p>
      )}
      {radio('page', '페이지')}
      {target.kind === 'page' && (
        <div className="ml-5 flex flex-col gap-1">
          <div className="flex items-center gap-2">
            {pageId !== '' && (
              <span data-testid={`${p}-open-page-title`} className="min-w-0 truncate font-medium">
                {label?.id !== pageId ? '…' : label.title === null ? '볼 수 없는 페이지' : label.title || '제목 없음'}
              </span>
            )}
            {!picking && (
              <button
                ref={pickButton}
                type="button"
                data-testid={`${p}-open-pick`}
                onClick={() => setPicking(true)}
                className="shrink-0 rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
              >
                {pageId === '' ? '페이지 고르기' : '바꾸기'}
              </button>
            )}
          </div>
          {picking && (
            <PagePicker
              workspaceId={workspaceId}
              testId={`${p}-open-picker`}
              onCancel={close}
              onPick={(page) => {
                onChange({ kind: 'page', pageId: page.id })
                close()
              }}
            />
          )}
        </div>
      )}
      {radio('url', '주소')}
      {target.kind === 'url' && (
        <input
          type="text"
          inputMode="url"
          aria-label="여는 주소"
          data-testid={`${p}-open-address`}
          placeholder="https://"
          value={target.url}
          onChange={(e) => onChange({ kind: 'url', url: e.target.value })}
          className="ml-5 min-w-0 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
        />
      )}
    </fieldset>
  )
}
