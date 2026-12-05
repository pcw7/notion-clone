'use client'

/**
 * 템플릿의 반복 정하기 — `New ▾` → 템플릿 `•••` → 반복… (65번 트랙 RP-2 · F-08-04 · 지연 로드)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ② ⑧ ⑨
 *
 * 노션: *"daily / weekly / monthly / yearly"* · *"how many weeks, months, or years in between"* · 시작 날짜 · 시각. 그래서 칸은 넷이고 시간대는
 * **이 기기의 것**을 보인다(읽기만 — 정한 사람의 시간대가 규칙의 시간대다 · ② · 시간대 고르개는 앱에 없다 · AF-4 예약과 같다). 저장된 규칙의
 * 시간대가 이 기기와 다르면 그렇다고 말한다 — 다시 정하면 정한 사람이 바뀌고 시간대도 그 사람의 것이 된다(⑦ "다시 정하면 정한 사람이 그
 * 사람이다").
 *
 * "다음: …" 미리보기는 **규칙의 계산 하나**(`repeat-rule.ts` 의 `upcomingOccurrences` · 서버의 다음 셋과 같은 함수)로 고치는 동안 그린다 — 다시
 * 짓지 않는다. 범위 밖의 간격처럼 틀린 규칙도 저장을 막지 않는다 — 서버가 판정하고(400) 그 말을 칸 아래에 보인다. 권한(403) · 잠김 · 상한
 * (409)도 같은 자리에.
 *
 * 이 화면은 `New ▾` 의 층 안에서 목록 자리를 바꿔 그린다(새 층을 띄우지 않는다) — 좁은 화면(375px)에서도 그 층이 화면 안에 선다
 * (`AnchoredLayer`). Esc · 뒤로는 목록으로 돌아가 그 템플릿의 `•••` 에 포커스를 돌려준다(부르는 쪽).
 */

import { useEffect, useRef, useState, type FormEvent } from 'react'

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
import { START_RANGE_TEXT, intervalRangeText, repeatErrorMessage } from '@/lib/database/repeat-messages'
import {
  REPEAT_FREQUENCY_LABEL,
  REPEAT_INTERVAL_UNIT,
  repeatPausedText,
  repeatSummary,
  upcomingText,
  type TemplateRepeatBriefJson,
} from '@/lib/database/repeat-summary'
import { normalizeTimeZone } from '@/lib/settings/time-zone'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'

/** `GET | PUT …/templates/{id}/repeat` 의 `repeat`(RP-1 route 의 `repeatJson`). */
type RepeatViewJson = TemplateRepeatBriefJson & {
  readonly nextRunAt: string
  readonly lastRunAt: string | null
  readonly setBy: { readonly id: string; readonly name: string }
  readonly upcoming: readonly { readonly at: string; readonly date: string; readonly time: string }[]
}

type Reply<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

async function repeatRequest<T>(url: string, init: RequestInit, pick: (body: Record<string, unknown>) => T): Promise<Reply<T>> {
  try {
    const res = await fetch(url, init)
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) return { ok: false, message: repeatErrorMessage(res.status, typeof body?.error === 'string' ? body.error : undefined) }
    return { ok: true, value: pick(body ?? {}) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 반복이 저장되지 않았습니다.' }
  }
}

const briefOf = (v: RepeatViewJson): TemplateRepeatBriefJson => ({
  frequency: v.frequency,
  interval: v.interval,
  startDate: v.startDate,
  time: v.time,
  timeZone: v.timeZone,
  pausedReason: v.pausedReason,
})

type Draft = { frequency: RepeatFrequency; interval: string; startDate: string; time: string }

const FIELD =
  'rounded border border-neutral-300 bg-white px-1.5 py-1 text-sm text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100'

export function TemplateRepeatEditor(props: {
  readonly workspaceId: string
  readonly templateId: string
  readonly templateName: string
  /** 목록이 실어 온 반복 — 있으면 받는 동안에도 칸을 채운다. */
  readonly initial: TemplateRepeatBriefJson | null
  /**
   * 끝났다 — 저장한 반복 · 껐다(null) · 바꾸지 않고 돌아간다(undefined). 목록의 🔁 를 고치고 목록으로 돌아가는 것은 부르는 쪽이다.
   */
  readonly onDone: (next: TemplateRepeatBriefJson | null | undefined) => void
}) {
  const { workspaceId, templateId, templateName, initial, onDone } = props
  const url = `/api/workspaces/${workspaceId}/templates/${templateId}/repeat`
  // 보는 사람의 시간대(계정 설정 > 기기 · LR-2) · 연 때의 "지금" — 미리보기 · 기본 시작일이 이것으로 센다(여는 동안 바뀌지 않는다)
  const viewerZone = useViewerTimeZone()
  const [opened] = useState(() => {
    const zone = normalizeTimeZone(viewerZone)
    const now = new Date()
    return { zone, now, today: localOf(now, zone).date }
  })
  const { zone, now, today } = opened
  const [draft, setDraft] = useState<Draft>(() =>
    initial === null
      ? { frequency: 'weekly', interval: '1', startDate: today, time: '09:00' }
      : { frequency: initial.frequency, interval: String(initial.interval), startDate: initial.startDate, time: initial.time },
  )
  const [saved, setSaved] = useState<RepeatViewJson | null>(null)
  const [hasRepeat, setHasRepeat] = useState(initial !== null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const firstField = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    firstField.current?.focus()
  }, [])

  // 연 때 한 번 — 정한 사람 · 멈춘 까닭 · 저장된 규칙(목록 뒤에 남이 바꿨을 수 있다)
  useEffect(() => {
    let alive = true
    void (async () => {
      const read = await repeatRequest(url, { method: 'GET' }, (body) => (body.repeat ?? null) as RepeatViewJson | null)
      if (!alive) return
      setLoading(false)
      if (!read.ok) {
        setError(read.message)
        return
      }
      setSaved(read.value)
      setHasRepeat(read.value !== null)
      if (read.value !== null) {
        const v = read.value
        setDraft({ frequency: v.frequency, interval: String(v.interval), startDate: v.startDate, time: v.time })
      }
    })()
    return () => {
      alive = false
    }
  }, [url])

  const set = (patch: Partial<Draft>) => {
    setError(null)
    setDraft((d) => ({ ...d, ...patch }))
  }

  const candidate = { frequency: draft.frequency, interval: Number(draft.interval), startDate: draft.startDate, time: draft.time, timeZone: zone }
  const rule = parseRepeatRule(candidate)
  const thisYear = Number(today.slice(0, 4))
  const preview = rule === null ? '' : upcomingText(upcomingOccurrences(rule, now, 3).map((at) => localOf(at, zone)), thisYear)
  const savedZone = saved?.timeZone ?? initial?.timeZone ?? null
  const paused = saved?.pausedReason ?? initial?.pausedReason ?? null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    // 틀린 규칙도 보낸다 — 판정은 서버다(400 의 말을 그대로 보인다)
    const put = await repeatRequest(
      url,
      { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(candidate) },
      (body) => body.repeat as RepeatViewJson,
    )
    setBusy(false)
    if (!put.ok) {
      setError(put.message)
      return
    }
    onDone(briefOf(put.value))
  }

  const turnOff = async () => {
    setBusy(true)
    setError(null)
    const off = await repeatRequest(url, { method: 'DELETE' }, () => null)
    setBusy(false)
    if (!off.ok) {
      setError(off.message)
      return
    }
    onDone(null)
  }

  const max = REPEAT_INTERVAL_MAX[draft.frequency]

  return (
    <form
      data-testid="db-template-repeat-editor"
      data-loading={loading ? 'true' : 'false'}
      aria-label={`${templateName} 반복`}
      // 브라우저의 기본 검증(간격 칸의 max)은 제출을 조용히 막고 브라우저의 말로 말풍선을 띄운다 — 판정은 서버이고 말은 칸 아래의 한국어다
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-2 p-1 text-sm"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          data-testid="db-template-repeat-back"
          onClick={() => onDone(undefined)}
          className="flex-none rounded px-1.5 py-1 text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
          aria-label="템플릿 목록으로"
        >
          ←
        </button>
        <p className="min-w-0 flex-1 truncate font-medium text-neutral-800 dark:text-neutral-100">
          <span aria-hidden="true">🔁 </span>반복 — {templateName}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
        <label className="flex items-center gap-1">
          <span className="sr-only">빈도</span>
          <select
            ref={firstField}
            data-testid="db-template-repeat-frequency"
            value={draft.frequency}
            disabled={busy}
            onChange={(e) => {
              const frequency = e.target.value as RepeatFrequency
              // 빈도를 바꾸면 그 빈도의 상한 안으로(매일 100 → 매주 52)
              const n = Number(draft.interval)
              set({ frequency, interval: Number.isFinite(n) && n > REPEAT_INTERVAL_MAX[frequency] ? String(REPEAT_INTERVAL_MAX[frequency]) : draft.interval })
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
            data-testid="db-template-repeat-interval"
            min={1}
            max={max}
            step={1}
            value={draft.interval}
            disabled={busy}
            onChange={(e) => set({ interval: e.target.value })}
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
            data-testid="db-template-repeat-start"
            min={REPEAT_START_MIN}
            max={REPEAT_START_MAX}
            value={draft.startDate}
            disabled={busy}
            onChange={(e) => set({ startDate: e.target.value })}
            className={`${FIELD} w-full min-w-0 tabular-nums`}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-0.5">
          시각
          <input
            type="time"
            data-testid="db-template-repeat-time"
            step={60}
            value={draft.time}
            disabled={busy}
            onChange={(e) => set({ time: e.target.value.slice(0, 5) })}
            className={`${FIELD} w-full min-w-0 tabular-nums`}
          />
        </label>
      </div>

      <p className="text-xs text-neutral-500 dark:text-neutral-400" data-testid="db-template-repeat-zone">
        시간대 {zone}
        {savedZone !== null && savedZone !== zone ? ` · 지금은 ${savedZone} 기준 — 저장하면 ${zone} 기준이 됩니다` : ''}
      </p>

      <div className="rounded bg-neutral-50 px-2 py-1.5 text-xs dark:bg-neutral-900" aria-live="polite">
        {rule === null ? (
          <p className="text-amber-700 dark:text-amber-300" data-testid="db-template-repeat-invalid">
            간격은 {intervalRangeText(draft.frequency)}, 시작일은 {START_RANGE_TEXT}으로 정합니다.
          </p>
        ) : (
          <>
            <p className="font-medium text-neutral-700 dark:text-neutral-200" data-testid="db-template-repeat-draft-summary">
              {repeatSummary(rule)}
            </p>
            <p className="mt-0.5 text-neutral-500 dark:text-neutral-400" data-testid="db-template-repeat-preview">
              {preview}
            </p>
          </>
        )}
      </div>

      {paused !== null && (
        <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="db-template-repeat-editor-paused" role="note">
          <span aria-hidden="true">⚠ </span>
          {repeatPausedText(paused)}
        </p>
      )}
      {saved !== null && saved.setBy.name !== '' && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400" data-testid="db-template-repeat-set-by">
          정한 사람 {saved.setBy.name} — 회차는 이 사람으로 만들어집니다. 다시 저장하면 저장한 사람으로 바뀝니다.
        </p>
      )}

      {error !== null && (
        <p role="alert" data-testid="db-template-repeat-error" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex items-center gap-1.5">
        <button
          type="submit"
          data-testid="db-template-repeat-save"
          disabled={busy}
          className="rounded bg-blue-600 px-3 py-1 text-white hover:bg-blue-700 disabled:opacity-40 dark:bg-blue-500 dark:hover:bg-blue-400"
        >
          저장
        </button>
        {hasRepeat && (
          <button
            type="button"
            data-testid="db-template-repeat-off"
            disabled={busy}
            onClick={() => void turnOff()}
            className="rounded px-2 py-1 text-neutral-600 hover:bg-neutral-100 hover:text-red-600 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            반복 끄기
          </button>
        )}
      </div>
    </form>
  )
}
