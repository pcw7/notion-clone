'use client'

/**
 * 속성 설명 · 데이터베이스 설명의 입력칸 (DD-1 · 정본 [보강 DD-1]) — 늦게 받는 조각이다(`editors-lazy.tsx`). 저장 요청도 여기서 보낸다 —
 * 표의 요청 모음(`table-api.ts`)에 얹으면 입력칸을 열지 않는 화면의 첫 JS 가 는다.
 */

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import { MAX_DATABASE_DESCRIPTION_LENGTH, MAX_PROPERTY_DESCRIPTION_LENGTH } from '@/lib/database/description'
import { base, call, JSON_HEADERS } from './table-api'

const isSave = (e: KeyboardEvent) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing
const isCancel = (e: KeyboardEvent) => e.key === 'Escape' && !e.nativeEvent.isComposing

/** 서면 입력칸에 포커스를 두고 커서를 끝에 — 늦은 포커스가 다른 곳의 포커스를 빼앗지 않게 그리기 전에(`useLayoutEffect`). */
function useFocusAtEnd() {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  return ref
}

const AREA = 'w-full resize-y rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'
const BUTTON = 'rounded px-2 py-0.5 text-sm aria-disabled:opacity-40'

/**
 * 열 머리 메뉴의 "설명" — 저장 · 취소 · `Ctrl/Cmd+Enter` 저장 · `Esc` 는 이 칸만 닫는다(메뉴로 돌아간다). 비우고 저장하면 설명이 없어진다.
 * 저장이 거절되면 친 글이 남고 까닭을 말한다. 보내는 동안 끄지 않는다(`readOnly` · `aria-disabled`) — 끄면 포커스가 문서로 떨어진다.
 */
export function PropertyDescriptionForm({
  workspaceId,
  dataSourceId,
  propertyId,
  initial,
  onSaved,
  onCancel,
}: {
  readonly workspaceId: string
  readonly dataSourceId: string
  readonly propertyId: string
  readonly initial: string
  readonly onSaved: (description: string | null) => void
  readonly onCancel: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useFocusAtEnd()

  const save = async () => {
    if (busy) return
    const next = draft.trim() === '' ? null : draft.trim()
    setBusy(true)
    setError(null)
    const result = await call(
      `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}`,
      { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ description: next }) },
      () => null,
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      ref.current?.focus({ preventScroll: true })
      return
    }
    onSaved(next)
  }

  return (
    <form
      data-testid="db-column-description-form"
      className="flex flex-col gap-1 p-1"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        if (isCancel(e)) {
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        } else if (isSave(e)) {
          e.preventDefault()
          e.stopPropagation()
          void save()
        }
      }}
    >
      <textarea
        ref={ref}
        data-testid="db-column-description-input"
        aria-label="속성 설명"
        rows={4}
        maxLength={MAX_PROPERTY_DESCRIPTION_LENGTH}
        readOnly={busy}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className={AREA}
      />
      {error !== null && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1">
        <button type="button" data-testid="db-column-description-cancel" onClick={onCancel} className={`${BUTTON} text-neutral-500`}>
          취소
        </button>
        <button
          type="submit"
          data-testid="db-column-description-save"
          aria-disabled={busy || undefined}
          className={`${BUTTON} border border-neutral-300 dark:border-neutral-700`}
        >
          저장
        </button>
      </div>
    </form>
  )
}

/**
 * 제목 아래의 데이터베이스 설명 고치기 — 벗어나면 저장(제목과 같은 규칙) · `Ctrl/Cmd+Enter` 저장 · `Esc` 는 되돌리고 닫는다. 저장이 거절되면
 * 칸이 남아 친 글과 까닭을 보인다(포커스는 빼앗지 않는다 — 사람은 이미 다른 곳에 있다).
 */
export function DatabaseDescriptionEditor({
  workspaceId,
  databaseId,
  initial,
  onSaved,
  onClose,
}: {
  readonly workspaceId: string
  readonly databaseId: string
  readonly initial: string
  /** 서버에 적혔다 — 새 설명(없으면 ''). */
  readonly onSaved: (description: string) => void
  /** 닫는다. `refocus` 면 연 단추로 포커스를 돌린다(키보드로 닫았다). */
  readonly onClose: (refocus: boolean) => void
}) {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const ref = useFocusAtEnd()
  const busy = useRef(false)
  const closed = useRef(false)

  const close = (refocus: boolean) => {
    closed.current = true
    onClose(refocus)
  }

  const save = async (refocus: boolean) => {
    // 닫은 뒤의 blur(입력칸이 사라지며) · 보내는 중의 두 번째 저장은 아무 일도 하지 않는다
    if (closed.current || busy.current) return
    const next = draft.trim()
    // 고치지 않았으면 보내지 않는다 — 그사이 남이 고친 것을 덮지 않는다
    if (draft === initial) return close(refocus)
    busy.current = true
    setError(null)
    const result = await call(
      `${base(workspaceId)}/databases/${databaseId}`,
      { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ description: next === '' ? null : next }) },
      () => null,
    )
    busy.current = false
    if (!result.ok) {
      setError(result.message)
      return
    }
    onSaved(next)
    close(refocus)
  }

  return (
    <div>
      <textarea
        ref={ref}
        data-testid="db-description-input"
        aria-label="데이터베이스 설명"
        placeholder="설명 추가"
        rows={Math.min(10, Math.max(2, draft.split('\n').length))}
        maxLength={MAX_DATABASE_DESCRIPTION_LENGTH}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save(false)}
        onKeyDown={(e) => {
          if (isCancel(e)) {
            e.preventDefault()
            e.stopPropagation()
            close(true)
          } else if (isSave(e)) {
            e.preventDefault()
            e.stopPropagation()
            void save(true)
          }
        }}
        className={AREA}
      />
      {error !== null && (
        <p role="alert" data-testid="db-description-error" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
