'use client'

/**
 * 막대 · 고리의 설정 — 색 · 나눌 값 · "숫자 함께 보이기" (NG-1 · 정본 [보강 NG-1])
 *
 * "보이기" 고르개(`show-as-picker.tsx`)의 아래에 선다. 색은 고르개의 항목(`menuitemradio`)이라 ↑↓ 로 이어 간다.
 * 고르는 즉시 저장한다. 나눌 값은 Enter · 포커스를 잃을 때(고르개가 닫힐 때도) 저장하고, 0 이하거나 수가 아니면 붉은 글과 함께 앞의 값을 지킨다.
 */

import { useEffect, useRef, useState } from 'react'

import type { ShowAs } from '@/lib/database/gauge'
import { parseNumber } from '@/lib/database/number-format'
import { OPTION_DOT_CLASS } from '@/lib/database/option-dot'
import { OPTION_COLORS } from '@/lib/database/property-types'
import { colorLabel } from '@/lib/editor/color-names'

export function ShowAsControls({ value, fixedDivide, onChange }: { value: ShowAs; fixedDivide: boolean; onChange: (next: ShowAs) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [wrong, setWrong] = useState(false)
  /** 아직 저장하지 않은 글 — 고르개가 닫히며 입력칸이 사라질 때도 저장한다. */
  const pending = useRef<string | null>(null)
  const latest = useRef({ value, onChange })
  useEffect(() => {
    latest.current = { value, onChange }
  })

  const commit = () => {
    const text = pending.current
    if (text === null) return
    pending.current = null
    const n = parseNumber(text)
    if (n === null || n <= 0) {
      setWrong(true)
      setDraft(null)
      return
    }
    setWrong(false)
    setDraft(null)
    const now = latest.current
    if (n !== now.value.divide_by) now.onChange({ ...now.value, divide_by: n })
  }
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })
  useEffect(() => () => commitRef.current(), [])

  return (
    <div className="flex flex-col gap-1.5 px-2 pb-1 pt-1.5" data-testid="db-show-as-controls">
      <div role="group" aria-label="색" className="flex flex-wrap gap-1">
        {OPTION_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            role="menuitemradio"
            aria-checked={color === value.color}
            aria-label={colorLabel(color)}
            title={colorLabel(color)}
            data-testid={`db-show-as-color-${color}`}
            onClick={() => onChange({ ...value, color })}
            className={`size-4 rounded-full ${OPTION_DOT_CLASS[color]} ${color === value.color ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-neutral-900' : ''}`}
          />
        ))}
      </div>
      {!fixedDivide && (
        <label className="flex items-center justify-between gap-2">
          <span>나눌 값</span>
          <input
            type="text"
            inputMode="decimal"
            data-testid="db-show-as-divide"
            aria-invalid={wrong || undefined}
            value={draft ?? String(value.divide_by)}
            onChange={(e) => {
              pending.current = e.target.value
              setDraft(e.target.value)
              setWrong(false)
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                // 닫기는 버리기다
                pending.current = null
              }
            }}
            className="w-24 rounded border border-neutral-300 bg-transparent px-1.5 py-0.5 text-right tabular-nums aria-invalid:border-red-500 dark:border-neutral-700"
          />
        </label>
      )}
      {wrong && (
        <p role="alert" data-testid="db-show-as-error" className="text-xs text-red-600 dark:text-red-400">
          0보다 큰 수를 넣어 주세요
        </p>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="db-show-as-number-shown"
          checked={value.show_number}
          onChange={(e) => onChange({ ...value, show_number: e.target.checked })}
        />
        숫자 함께 보이기
      </label>
    </div>
  )
}
