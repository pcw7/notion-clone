/**
 * 게시 탭의 "암호" 줄 (UL-1 · F-06-07) — 걸기 · 바꾸기 · 지우기. 저장한 암호는 다시 보여 주지 않는다(서버가 해시만 가진다).
 *
 * 판정은 서버다(`publish/public-link.ts`). 이 파일은 게시 탭의 지연 조각 안에서 함께 실린다.
 */

import { useState } from 'react'

import { LINK_PASSWORD_MAX, LINK_PASSWORD_MIN } from '@/lib/publish/link-password'

import { PASSWORD_HINT, PASSWORD_PLACEHOLDER, PASSWORD_SUBPAGE_HINT } from './publish-messages'

const BUTTON = 'shrink-0 rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800'

export function LinkPassword({
  has,
  busy,
  onSave,
}: {
  has: boolean
  busy: boolean
  /** 성공하면 true — 입력칸을 닫는다. */
  onSave: (password: string | null) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const close = () => {
    setEditing(false)
    setDraft('')
  }
  return (
    <div data-testid="publish-password" className="flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="publish-password-state" data-has={has || undefined} className="text-neutral-600 dark:text-neutral-400">
          {has ? '암호가 있습니다' : '암호 없음'}
        </span>
        {!editing && (
          <button type="button" data-testid="publish-password-edit" disabled={busy} onClick={() => setEditing(true)} className={BUTTON}>
            {has ? '암호 바꾸기' : '암호 걸기'}
          </button>
        )}
        {!editing && has && (
          <button type="button" data-testid="publish-password-clear" disabled={busy} onClick={() => void onSave(null)} className="rounded px-2 py-0.5 underline disabled:opacity-50">
            암호 지우기
          </button>
        )}
      </div>
      {editing && (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            void onSave(draft).then((ok) => ok && close())
          }}
        >
          <input
            type="password"
            aria-label="공개 암호"
            data-testid="publish-password-input"
            required
            minLength={LINK_PASSWORD_MIN}
            maxLength={LINK_PASSWORD_MAX}
            autoComplete="new-password"
            placeholder={PASSWORD_PLACEHOLDER}
            value={draft}
            autoFocus
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
          />
          <button type="submit" data-testid="publish-password-save" disabled={busy} className={BUTTON}>
            저장
          </button>
          <button type="button" data-testid="publish-password-cancel" onClick={close} className="px-1 underline">
            취소
          </button>
        </form>
      )}
      <p className="text-neutral-500" data-testid="publish-password-hint">
        {PASSWORD_HINT} {PASSWORD_SUBPAGE_HINT}
      </p>
    </div>
  )
}
