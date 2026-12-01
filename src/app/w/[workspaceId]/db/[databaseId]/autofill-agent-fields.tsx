'use client'

/**
 * AI 자동 채우기 에이전트의 입력 — 지시 · 함께 채울 속성 · 하루 상한 · 예약 (62번 트랙 AF-4 · F-10-05 · 정본 §3.10 [AF-4] ① ③ ④)
 *
 * 패널(`autofill-panel.tsx` — 메뉴에서 열 때 받는다)만 부른다 — 표의 첫 JS 에 들지 않는다. 고를 수 있는 속성은 같은 표의 자동 채우기 타입
 * (텍스트 · 선택 · 다중 선택 · 숫자 · 날짜) · 제목 · 이 속성 말고. 이미 다른 자동 채우기 · 에이전트의 것은 고를 수 없다(서버도 409
 * `target_taken` 으로 막는다). 주인(이 속성)은 늘 첫 대상이다.
 */

import {
  AUTOFILL_AGENT_DAILY_CAP_MAX,
  AUTOFILL_AGENT_INSTRUCTION_MAX,
  AUTOFILL_AGENT_TARGETS_MAX,
  AUTOFILL_KIND_LABEL,
  type AutofillSettings,
} from '@/lib/ai/autofill-config'
import { AUTOFILL_WEEKDAY_LABEL, type AutofillScheduleEvery } from '@/lib/ai/autofill-schedule'

const FIELD = 'rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'

/** 같은 표의 다른 속성 — 표의 컬럼 그대로(타입 · 설정). */
export type AutofillPeer = { readonly propertyId: string; readonly name: string; readonly type: string; readonly autofill?: AutofillSettings }

const TYPE_LABEL: Readonly<Record<string, string>> = { rich_text: '텍스트', select: '선택', multi_select: '다중 선택', number: '숫자', date: '날짜' }

/** 이 속성이 이미 다른 자동 채우기의 것인가 — 자기 설정이 있다 · 다른 에이전트(주인 말고)의 대상이다. */
export function peerTakenBy(peer: AutofillPeer, peers: readonly AutofillPeer[], hostId: string): string | null {
  if (peer.autofill !== undefined) return `자기 AI 자동 채우기(${AUTOFILL_KIND_LABEL[peer.autofill.kind]})가 있습니다`
  const owner = peers.find((p) => p.propertyId !== hostId && p.autofill?.kind === 'agent' && (p.autofill.targets ?? []).includes(peer.propertyId))
  return owner === undefined ? null : `"${owner.name}" 에이전트가 채웁니다`
}

export function AutofillAgentFields({
  hostId,
  peers,
  text,
  onText,
  targets,
  onTargets,
  dailyCap,
  onDailyCap,
  disabled,
}: {
  hostId: string
  peers: readonly AutofillPeer[]
  text: string
  onText: (text: string) => void
  targets: readonly string[]
  onTargets: (targets: string[]) => void
  dailyCap: number
  onDailyCap: (cap: number) => void
  disabled: boolean
}) {
  const candidates = peers.filter((p) => p.propertyId !== hostId && TYPE_LABEL[p.type] !== undefined)
  const full = targets.length >= AUTOFILL_AGENT_TARGETS_MAX - 1
  const toggle = (id: string, on: boolean) => onTargets(on ? [...targets, id] : targets.filter((t) => t !== id))
  return (
    <div className="flex flex-col gap-2 px-1" data-testid="autofill-agent">
      <label className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
        지시 — 무엇을 어떻게 채울지 · 조건(예: 마감이 없으면 비워 둬)
        <textarea
          data-testid="autofill-agent-instruction"
          value={text}
          maxLength={AUTOFILL_AGENT_INSTRUCTION_MAX}
          rows={4}
          disabled={disabled}
          onChange={(e) => onText(e.target.value)}
          placeholder="예: 고객 요청을 한 문장으로 요약하고, 급하면 우선순위를 '높음'으로. 마감일이 없으면 비워 둬."
          className={`${FIELD} resize-y`}
        />
        <span className="self-end tabular-nums text-neutral-400">
          {text.length} / {AUTOFILL_AGENT_INSTRUCTION_MAX}
        </span>
      </label>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-xs text-neutral-600 dark:text-neutral-300">
          함께 채울 속성 — 이 속성과 {AUTOFILL_AGENT_TARGETS_MAX - 1}개까지 (한 행에 응답 1회)
        </legend>
        {candidates.length === 0 ? (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">고를 수 있는 다른 텍스트 · 선택 · 숫자 · 날짜 속성이 없습니다.</p>
        ) : (
          <ul className="flex max-h-32 flex-col gap-0.5 overflow-y-auto" data-testid="autofill-agent-targets">
            {candidates.map((p) => {
              const checked = targets.includes(p.propertyId)
              const taken = checked ? null : peerTakenBy(p, peers, hostId)
              return (
                <li key={p.propertyId}>
                  <label className={`flex min-w-0 items-center gap-1.5 text-xs ${taken === null ? 'text-neutral-700 dark:text-neutral-200' : 'text-neutral-400 dark:text-neutral-500'}`}>
                    <input
                      type="checkbox"
                      data-testid={`autofill-agent-target-${p.propertyId}`}
                      checked={checked}
                      disabled={disabled || taken !== null || (!checked && full)}
                      onChange={(e) => toggle(p.propertyId, e.target.checked)}
                    />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="shrink-0 text-neutral-400">{taken ?? TYPE_LABEL[p.type]}</span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
      </fieldset>

      <label className="flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300">
        하루 자동 실행 상한(24시간)
        <input
          type="number"
          data-testid="autofill-agent-cap"
          min={1}
          max={AUTOFILL_AGENT_DAILY_CAP_MAX}
          step={1}
          value={Number.isFinite(dailyCap) ? dailyCap : ''}
          disabled={disabled}
          onChange={(e) => onDailyCap(Number(e.target.value))}
          className={`${FIELD} w-20 tabular-nums`}
        />
      </label>
    </div>
  )
}

/** 예약의 입력 상태 — 화면이 쥐는 모양. */
export type ScheduleDraft = { every: AutofillScheduleEvery; weekday: number; monthday: number; time: string; timeZone: string }

export function AutofillScheduleFields({ draft, onChange, disabled }: { draft: ScheduleDraft; onChange: (next: ScheduleDraft) => void; disabled: boolean }) {
  const set = (patch: Partial<ScheduleDraft>) => onChange({ ...draft, ...patch })
  return (
    <div className="flex flex-col gap-1 rounded border border-neutral-200 px-2 py-1.5 dark:border-neutral-700" data-testid="autofill-schedule">
      <div className="flex flex-wrap items-center gap-1 text-xs text-neutral-600 dark:text-neutral-300">
        <select
          data-testid="autofill-schedule-every"
          value={draft.every}
          disabled={disabled}
          onChange={(e) => set({ every: e.target.value as AutofillScheduleEvery })}
          className={FIELD}
          aria-label="얼마나 자주"
        >
          <option value="day">매일</option>
          <option value="week">매주</option>
          <option value="month">매월</option>
        </select>
        {draft.every === 'week' && (
          <select
            data-testid="autofill-schedule-weekday"
            value={draft.weekday}
            disabled={disabled}
            onChange={(e) => set({ weekday: Number(e.target.value) })}
            className={FIELD}
            aria-label="요일"
          >
            {AUTOFILL_WEEKDAY_LABEL.map((label, i) => (
              <option key={label} value={i}>
                {label}요일
              </option>
            ))}
          </select>
        )}
        {draft.every === 'month' && (
          <select
            data-testid="autofill-schedule-monthday"
            value={draft.monthday}
            disabled={disabled}
            onChange={(e) => set({ monthday: Number(e.target.value) })}
            className={FIELD}
            aria-label="날"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}일
              </option>
            ))}
          </select>
        )}
        <input
          type="time"
          data-testid="autofill-schedule-time"
          value={draft.time}
          step={60}
          disabled={disabled}
          onChange={(e) => set({ time: e.target.value.slice(0, 5) })}
          className={`${FIELD} tabular-nums`}
          aria-label="시각"
        />
      </div>
      <p className="truncate text-xs text-neutral-500 dark:text-neutral-400" data-testid="autofill-schedule-zone">
        시간대 {draft.timeZone}
        {draft.every === 'month' && draft.monthday > 28 ? ' · 없는 달은 마지막 날' : ''}
      </p>
    </div>
  )
}
