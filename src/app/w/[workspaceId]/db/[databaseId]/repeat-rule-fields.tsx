'use client'

/**
 * 반복 규칙의 칸 — 빈도 · 간격 · 시작일 · 시각 · 시간대 · 다음 셋 (RP-2 · AE-1 · 지연 로드되는 두 편집기가 함께 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ② · §3.10 [보강 AE-1]
 *
 * 템플릿의 반복(`template-repeat-editor.tsx`)과 자동화의 "정한 시각마다"(`automation-editor.tsx`)는 같은 다섯 칸의 규칙을 받는다. 초안은 부르는
 * 쪽이 들고 있고, "다음: …" 미리보기는 **규칙의 계산 하나**(`repeat-rule.ts`)로 고치는 동안 그린다. 틀린 규칙도 저장을 막지 않는다 — 서버가
 * 판정한다.
 */

import type { Ref } from 'react'

import {
  REPEAT_FREQUENCIES,
  REPEAT_INTERVAL_MAX,
  REPEAT_START_MAX,
  REPEAT_START_MIN,
  localOf,
  parseRepeatRule,
  upcomingOccurrences,
  type RepeatFrequency,
} from '@/lib/database/repeat-rule'
import { START_RANGE_TEXT, intervalRangeText } from '@/lib/database/repeat-messages'
import { REPEAT_FREQUENCY_LABEL, REPEAT_INTERVAL_UNIT, repeatSummary, upcomingText } from '@/lib/database/repeat-summary'

/** 입력 중인 규칙 — 간격은 칸의 글 그대로. */
export type RepeatDraft = { frequency: RepeatFrequency; interval: string; startDate: string; time: string }

/** 새로 정할 때의 기본 — 매주 · 오늘부터 · 09:00. */
export const newRepeatDraft = (today: string): RepeatDraft => ({ frequency: 'weekly', interval: '1', startDate: today, time: '09:00' })

/** 보낼 모양 — 틀려도 그대로 보낸다(판정은 서버). */
export const ruleCandidate = (draft: RepeatDraft, timeZone: string) => ({
  frequency: draft.frequency,
  interval: Number(draft.interval),
  startDate: draft.startDate,
  time: draft.time,
  timeZone,
})

const FIELD =
  'rounded border border-neutral-300 bg-white px-1.5 py-1 text-sm text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100'

export function RepeatRuleFields({
  draft,
  onChange,
  zone,
  savedZone = null,
  now,
  disabled,
  testId,
  firstFieldRef,
}: {
  draft: RepeatDraft
  onChange: (patch: Partial<RepeatDraft>) => void
  /** 규칙의 시간대 — 저장하면 이것이 된다. */
  zone: string
  /** 저장된 규칙의 시간대가 `zone` 과 다르면 그렇다고 말한다. */
  savedZone?: string | null
  /** 연 때의 "지금" — 미리보기의 기준. */
  now: Date
  disabled: boolean
  /** 검사가 잡는 이름의 앞. */
  testId: string
  firstFieldRef?: Ref<HTMLSelectElement>
}) {
  const rule = parseRepeatRule(ruleCandidate(draft, zone))
  const thisYear = Number(localOf(now, zone).date.slice(0, 4))
  const preview = rule === null ? '' : upcomingText(upcomingOccurrences(rule, now, 3).map((at) => localOf(at, zone)), thisYear)
  const max = REPEAT_INTERVAL_MAX[draft.frequency]

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
        <label className="flex items-center gap-1">
          <span className="sr-only">빈도</span>
          <select
            ref={firstFieldRef}
            data-testid={`${testId}-frequency`}
            value={draft.frequency}
            disabled={disabled}
            onChange={(e) => {
              const frequency = e.target.value as RepeatFrequency
              // 빈도를 바꾸면 그 빈도의 상한 안으로(매일 100 → 매주 52)
              const n = Number(draft.interval)
              onChange({ frequency, interval: Number.isFinite(n) && n > REPEAT_INTERVAL_MAX[frequency] ? String(REPEAT_INTERVAL_MAX[frequency]) : draft.interval })
            }}
            className={FIELD}
          >
            {REPEAT_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {REPEAT_FREQUENCY_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span className="sr-only">간격</span>
          <input
            type="number"
            inputMode="numeric"
            data-testid={`${testId}-interval`}
            min={1}
            max={max}
            step={1}
            value={draft.interval}
            disabled={disabled}
            onChange={(e) => onChange({ interval: e.target.value })}
            className={`${FIELD} w-16 tabular-nums`}
          />
          <span>{REPEAT_INTERVAL_UNIT[draft.frequency]}마다</span>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
        <label className="flex min-w-0 flex-col gap-0.5">
          시작일
          <input
            type="date"
            data-testid={`${testId}-start`}
            min={REPEAT_START_MIN}
            max={REPEAT_START_MAX}
            value={draft.startDate}
            disabled={disabled}
            onChange={(e) => onChange({ startDate: e.target.value })}
            className={`${FIELD} w-full min-w-0 tabular-nums`}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-0.5">
          시각
          <input
            type="time"
            data-testid={`${testId}-time`}
            step={60}
            value={draft.time}
            disabled={disabled}
            onChange={(e) => onChange({ time: e.target.value.slice(0, 5) })}
            className={`${FIELD} w-full min-w-0 tabular-nums`}
          />
        </label>
      </div>

      <p className="text-xs text-neutral-500 dark:text-neutral-400" data-testid={`${testId}-zone`}>
        시간대 {zone}
        {savedZone !== null && savedZone !== zone ? ` · 지금은 ${savedZone} 기준 — 저장하면 ${zone} 기준이 됩니다` : ''}
      </p>

      <div className="rounded bg-neutral-50 px-2 py-1.5 text-xs dark:bg-neutral-900" aria-live="polite">
        {rule === null ? (
          <p className="text-amber-700 dark:text-amber-300" data-testid={`${testId}-invalid`}>
            간격은 {intervalRangeText(draft.frequency)}, 시작일은 {START_RANGE_TEXT}으로 정합니다.
          </p>
        ) : (
          <>
            <p className="font-medium text-neutral-700 dark:text-neutral-200" data-testid={`${testId}-draft-summary`}>
              {repeatSummary(rule)}
            </p>
            <p className="mt-0.5 text-neutral-500 dark:text-neutral-400" data-testid={`${testId}-preview`}>
              {preview}
            </p>
          </>
        )}
      </div>
    </>
  )
}
