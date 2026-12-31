'use client'

/**
 * "실행 전에 묻기" 의 편집 칸 (CQ-1 · F-08-07) — `action-editor.tsx` 가 그 액션을 그릴 때만 받는다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 CQ-1]
 *
 * 물음(여러 줄) · 단추 글 둘. 보통 글이다. 비운 단추 글은 서버가 "계속" · "취소" 로 채운다. 물음이 비면 칸 옆에서 까닭을 말한다(저장은 서버가 거절한다).
 */

import { useId } from 'react'

import { CANCEL_LABEL_DEFAULT, CONFIRM_LABEL_DEFAULT, MAX_CONFIRM_LABEL, MAX_CONFIRM_TEXT } from '@/lib/automation/confirm-limits'

export type ConfirmDraftValue = { readonly text: string; readonly confirmLabel: string; readonly cancelLabel: string }

const BOX = 'min-w-0 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'

export default function ConfirmEditor({ p, value, onChange }: { p: string; value: ConfirmDraftValue; onChange: (value: ConfirmDraftValue) => void }) {
  const note = useId()
  const empty = value.text.trim() === ''
  const label = (key: 'confirmLabel' | 'cancelLabel', name: string, placeholder: string) => (
    <label className="flex items-center gap-1">
      <span className="w-20 shrink-0 text-neutral-500">{name}</span>
      <input
        type="text"
        data-testid={`${p}-confirm-${key === 'confirmLabel' ? 'ok-label' : 'cancel-label'}`}
        value={value[key]}
        maxLength={MAX_CONFIRM_LABEL}
        placeholder={placeholder}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        className={`${BOX} flex-1`}
      />
    </label>
  )
  return (
    <div className="flex flex-col gap-1">
      <textarea
        aria-label="묻는 글"
        aria-describedby={empty ? note : undefined}
        aria-invalid={empty}
        data-testid={`${p}-confirm-text`}
        value={value.text}
        maxLength={MAX_CONFIRM_TEXT}
        rows={3}
        placeholder="예: 정말 보낼까요?"
        onChange={(e) => onChange({ ...value, text: e.target.value })}
        className={`${BOX} resize-y`}
      />
      {empty && (
        <p id={note} data-testid={`${p}-confirm-text-note`} className="text-amber-700 dark:text-amber-400">
          물음을 적어야 저장됩니다(300자까지).
        </p>
      )}
      {label('confirmLabel', '확인 단추', CONFIRM_LABEL_DEFAULT)}
      {label('cancelLabel', '취소 단추', CANCEL_LABEL_DEFAULT)}
      <p className="text-neutral-500">누르면 먼저 묻고, 확인해야 아래의 일을 합니다.</p>
    </div>
  )
}
