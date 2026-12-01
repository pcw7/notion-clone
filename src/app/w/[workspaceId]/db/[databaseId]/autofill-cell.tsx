'use client'

/**
 * AI 자동 채우기의 칸 (62번 트랙 AF-1 · F-10-05 · 정본 §3.10 [보강 AF-0] ③ ⑤)
 *
 * 텍스트 · 선택 · 다중 선택 · 숫자 · 날짜 칸(AF-3 — 선택은 칩 옆 · 날짜는 리마인더 종 앞)에 둘을 단다:
 *   · "AI 로 채움" 표(✦) — AI 가 쓴 값(`row.aiFilled` · `filled_by = 'ai'`)일 때. 사람이 그 칸을 고치면 사라진다(그냥 값이다)
 *   · "AI 로 채우기 / 다시 채우기" 단추 — 속성에 설정이 있고 고칠 수 있는 사람에게. 마우스를 올리면 선다(터치에서는 늘). 누르면 그 행 하나를
 *     서버가 채우고(누른 사람으로 · 늘 덮어쓴다) 쓴 행을 돌려준다. 칸을 고르는 누르기로 번지지 않게 막는다
 *
 * 글리프는 CSS 로 그린다(제목 칸의 "열기" 와 같다) — 칸의 글자(textContent)에 섞이지 않게. 요청 · 문구 모듈은 누를 때 받는다(표의 첫 JS 에
 * 들지 않는다).
 */

import { useState, type ReactNode } from 'react'

import type { RowJson } from '@/lib/database/http'

export function AutofillCell({
  workspaceId,
  rowId,
  propertyId,
  propertyName,
  aiFilled,
  canRun,
  hasValue,
  onFilled,
  onError,
  children,
}: {
  workspaceId: string
  rowId: string
  propertyId: string
  propertyName: string
  /** 지금 값이 AI 가 쓴 것인가. */
  aiFilled: boolean
  /** 단추를 세우는가 — 설정이 있고 이 사람이 칸을 고칠 수 있다(화면 표시 — 서버가 다시 본다). */
  canRun: boolean
  hasValue: boolean
  onFilled: (row: RowJson) => void
  onError: (message: string) => void
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const label = `${propertyName} ${hasValue ? 'AI 로 다시 채우기' : 'AI 로 채우기'}`

  const run = async () => {
    if (busy) return
    setBusy(true)
    try {
      const { fillAutofillCell } = await import('@/lib/ai/autofill-client')
      const result = await fillAutofillCell(workspaceId, rowId, propertyId)
      if (result.ok) onFilled(result.row)
      else onError(result.message)
    } catch {
      onError('연결이 끊겼습니다. 다시 시도하세요.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="group/ai flex min-w-0 items-center gap-1" data-autofill-busy={busy || undefined}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {aiFilled && (
        <span
          role="img"
          data-testid="db-cell-ai-mark"
          aria-label="AI 로 채움"
          title="AI 로 채움"
          className="shrink-0 text-[11px] leading-none text-violet-600 after:content-['✦'] dark:text-violet-300"
        />
      )}
      {canRun && (
        <button
          type="button"
          data-testid="db-cell-autofill"
          aria-label={label}
          title={label}
          tabIndex={-1}
          disabled={busy}
          aria-busy={busy || undefined}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            void run()
          }}
          className={`shrink-0 rounded border border-neutral-200 bg-white px-1 text-[11px] leading-4 text-neutral-500 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 ${
            busy ? "after:content-['채우는_중…']" : "opacity-0 after:content-['✦_AI'] group-hover/ai:opacity-100 touch:opacity-100"
          }`}
        />
      )}
    </span>
  )
}
