'use client'

/**
 * AI 자동 채우기 설정 · 모든 행 채우기 — 속성 머리 메뉴의 "AI 자동 채우기" (62번 트랙 AF-1 · F-10-05 · 정본 §3.10 [보강 AF-0] ① ② ④)
 *
 * 종류는 속성 타입마다(`AUTOFILL_KINDS_BY_TYPE` — 서버가 같은 표로 거부한다): 텍스트는 넷(요약 · 번역 · 핵심 정보 · 직접 지시 — 노션의
 * Basic) · 선택 · 다중 선택은 분류 · 직접 지시(있는 옵션만 · 다중은 다섯까지 — AF-3) · 숫자 · 날짜는 핵심 정보 · 직접 지시. 번역은 언어 · 원본
 * 칸 · 핵심 정보 · 분류는 선택 지시 · 직접 지시는 1~300자. 저장하면 서버 렌더를 다시 받는다(컬럼에 설정이 실린다 — 머리의 ✦ · 칸의 단추).
 * 끄기는 설정만 지운다(채운 값은 남는다).
 *
 * "모든 행 채우기" — 저장한 설정으로 그 표의 볼 수 있는 행을 서버가 차례로(동시 둘) 채운다. 기본은 빈 칸만(무료 몫을 아낀다). 진행 · 멈추기 ·
 * 끝의 한 줄("N행 채움 · M행 남음 — 한도 도달 …"). 채운 행은 곧바로 표에 선다(`onRow`). 메뉴를 닫으면 멈춘다(일괄은 이 요청 안에서 돈다).
 *
 * 언제(AF-2 · [AF-2]) — 수동 · 페이지를 만들 때 · 페이지를 고칠 때. 자동이면 저장한 사람으로 공용 워커가 돈다 — 상태 한 줄("다음 실행 대기 N행 ·
 * 마지막 실행 …")과 멈춘 까닭(켠 사람이 떠났다 · 표를 못 고친다 · 한도)을 보이고, 꺼졌으면 "내 이름으로 다시 켜기"(같은 설정을 다시 저장).
 *
 * 메뉴(`column-menu.tsx`)를 열고 이 항목을 누를 때만 받는다(`editors-lazy.tsx`) — 표의 첫 JS 에 들지 않는다.
 *
 * 방식(AF-4 · [AF-4]) — "기본"(위의 종류) · "에이전트"(노션의 Custom Agent — 지시 · 함께 채울 속성 넷까지 · 하루 상한 · 언제에 "예약"(매일 ·
 * 매주 · 매월 · 시각 · 이 기기의 시간대)). 에이전트 칸은 `autofill-agent-fields.tsx`. 설정이 있으면 **활동**(이 속성의 실행 스물 — 수동 · 자동 ·
 * 예약 · 결과)과 자동 트리거의 **일시정지 / 다시 시작**(`autofill-activity.tsx`)을 보인다.
 */

import { useEffect, useRef, useState } from 'react'

import {
  AUTOFILL_AGENT_DAILY_CAP_DEFAULT,
  AUTOFILL_AGENT_DAILY_CAP_MAX,
  AUTOFILL_BASIC_TRIGGERS,
  AUTOFILL_INSTRUCTION_MAX,
  AUTOFILL_KIND_LABEL,
  AUTOFILL_KINDS_BY_TYPE,
  AUTOFILL_LANGUAGES,
  AUTOFILL_TRIGGERS,
  type AutofillKind,
  type AutofillSettings,
  type AutofillTrigger,
  type AutofillType,
} from '@/lib/ai/autofill-config'
import { AUTOFILL_TAGS_MAX } from '@/lib/ai/autofill-answer'
import {
  autofillQueueText,
  autofillTodayText,
  autofillWarningText,
  bulkResultText,
  fetchAutofillStatus,
  pauseAutofill,
  progressText,
  runAutofillBulk,
  saveAutofill,
  type AutofillProgress,
  type AutofillStatusJson,
} from '@/lib/ai/autofill-client'
import type { AutofillSchedule } from '@/lib/ai/autofill-schedule'
import { EDIT_LANGUAGE_LABEL, type EditLanguage } from '@/lib/ai/edit-prompt'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import type { RowJson } from '@/lib/database/http'
import { AutofillActivityList } from './autofill-activity'
import { AutofillAgentFields, AutofillScheduleFields, type AutofillPeer, type ScheduleDraft } from './autofill-agent-fields'

/** 종류의 설명 — 타입마다 답의 모양이 다르다(AF-3). */
function kindHint(kind: AutofillKind, type: AutofillType): string {
  const options = type === 'select' ? '있는 옵션 중 하나만 고릅니다' : `있는 옵션 중 ${AUTOFILL_TAGS_MAX}개까지 고릅니다`
  switch (kind) {
    case 'summary':
      return '이 행 페이지의 내용을 한두 문장으로 요약합니다.'
    case 'translate':
      return '고른 칸의 글을 다른 언어로 옮깁니다.'
    case 'categorize':
      return `이 행의 내용에 맞는 옵션을 ${options} — 새 옵션은 만들지 않습니다.`
    case 'key_info':
      return type === 'number'
        ? '이 행에서 속성 이름에 맞는 숫자 하나를 뽑습니다(예: 금액 · 수량). 없으면 비워 둡니다.'
        : type === 'date'
          ? '이 행에서 속성 이름에 맞는 날짜 하나를 뽑습니다(예: 마감일). 없으면 비워 둡니다.'
          : '날짜 · 담당 · 금액 같은 핵심을 한 줄로 뽑습니다.'
    case 'custom':
      return type === 'select' || type === 'multi_select'
        ? `쓴 지시대로 ${options} — 새 옵션은 만들지 않습니다.`
        : type === 'number'
          ? '쓴 지시대로 숫자 하나를 채웁니다.'
          : type === 'date'
            ? '쓴 지시대로 날짜 하나를 채웁니다.'
            : '쓴 지시대로 칸을 채웁니다.'
    case 'agent':
      return '지시대로 이 속성과 고른 속성들을 한 번에 채웁니다 — 행 하나에 AI 응답 1회 · 선택은 있는 옵션만 · 맞지 않는 칸만 버립니다.'
  }
}

/** 저장된 예약 → 입력 상태(없으면 매일 09:00 · 보는 사람의 시간대 — 계정 설정 > 기기 · LR-2). */
function scheduleDraftOf(s: AutofillSchedule | null | undefined, viewerZone: string): ScheduleDraft {
  return {
    every: s?.every ?? 'day',
    weekday: s?.weekday ?? 1,
    monthday: s?.monthday ?? 1,
    time: s?.time ?? '09:00',
    timeZone: s?.timeZone ?? viewerZone,
  }
}

const scheduleOf = (d: ScheduleDraft): AutofillSchedule => ({
  every: d.every,
  weekday: d.every === 'week' ? d.weekday : null,
  monthday: d.every === 'month' ? d.monthday : null,
  time: d.time,
  timeZone: d.timeZone,
})

/** 바뀌었나를 보는 꼴 — 칸의 차례를 고정하고 Basic 의 에이전트 칸은 없는 것으로. */
const shapeOfSettings = (s: AutofillSettings | null): string =>
  s === null
    ? 'null'
    : JSON.stringify([
        s.kind,
        s.trigger,
        s.language,
        s.sourcePropertyId,
        s.instruction,
        s.kind === 'agent' ? (s.targets ?? []) : [],
        s.kind === 'agent' ? (s.schedule ?? null) : null,
        s.kind === 'agent' ? (s.dailyCap ?? AUTOFILL_AGENT_DAILY_CAP_DEFAULT) : null,
      ])

/** 선택 지시 칸의 이름 — 핵심 정보 · 분류(직접 지시는 꼭). */
const OPTIONAL_INSTRUCTION: Readonly<Partial<Record<AutofillKind, string>>> = {
  key_info: '무엇을 뽑을까요(선택 — 비우면 핵심 사실)',
  categorize: '무엇으로 나눌까요(선택 — 비우면 내용에 맞게)',
}

const TRIGGER_LABEL: Readonly<Record<AutofillTrigger, string>> = {
  manual: '수동',
  create: '페이지를 만들 때',
  edit: '페이지를 고칠 때',
  schedule: '예약',
}

const TRIGGER_HINT: Readonly<Record<AutofillTrigger, string>> = {
  manual: '칸의 단추나 "모든 행 채우기"를 누를 때만 채웁니다.',
  create: '새 행이 생기고 1분 동안 고침이 없으면 한 번 채웁니다.',
  edit: '행 페이지(제목 · 속성 · 본문)를 고치고 1분 뒤 다시 채웁니다. 사람이 직접 고친 칸은 덮어쓰지 않습니다.',
  schedule: '정한 때에 지난 예약 뒤 만들거나 고친 행을 먼저 바뀐 차례로 채웁니다(한 번에 25행 — 나머지는 다음 예약). 사람이 직접 고친 칸은 덮어쓰지 않습니다.',
}

const FIELD = 'rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'
const BUTTON = 'rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:opacity-40 dark:border-neutral-700'

export function AutofillPanel({
  workspaceId,
  dataSourceId,
  propertyId,
  propertyName,
  propertyType,
  current,
  sources,
  peers = [],
  onSaved,
  onRow,
  onClose,
}: {
  workspaceId: string
  dataSourceId: string
  propertyId: string
  propertyName: string
  /** 속성 타입 — 고를 수 있는 종류 · 설명이 달라진다(AF-3). */
  propertyType: AutofillType
  /** 저장된 설정 — 없으면 꺼져 있다. */
  current: AutofillSettings | null
  /** 번역의 원본으로 고를 수 있는 다른 텍스트 칸(제목은 늘 있다 — 빈 값). */
  sources: readonly { readonly id: string; readonly name: string }[]
  /** 같은 표의 컬럼(타입 · 설정) — 에이전트가 함께 채울 속성을 고른다(AF-4). */
  peers?: readonly AutofillPeer[]
  /** 저장 · 끄기가 끝났다 — 서버 렌더를 다시 받고 메뉴를 닫는다. */
  onSaved: () => void
  /** 모든 행 채우기가 한 행을 채웠다 — 서버가 쓴 행. */
  onRow: (row: RowJson) => void
  onClose: () => void
}) {
  const kinds = AUTOFILL_KINDS_BY_TYPE[propertyType]
  const [kind, setKind] = useState<AutofillKind>(current !== null && kinds.includes(current.kind) ? current.kind : kinds[0]!)
  const choice = propertyType === 'select' || propertyType === 'multi_select'
  const [trigger, setTrigger] = useState<AutofillTrigger>(current?.trigger ?? 'manual')
  const [status, setStatus] = useState<AutofillStatusJson | null>(null)
  const [reload, setReload] = useState(0)
  // 에이전트(AF-4)
  const agentSaved = current?.kind === 'agent'
  const [mode, setMode] = useState<'basic' | 'agent'>(agentSaved ? 'agent' : 'basic')
  const [agentText, setAgentText] = useState(agentSaved ? (current?.instruction ?? '') : '')
  const [targets, setTargets] = useState<string[]>(agentSaved ? [...(current?.targets ?? [])] : [])
  const [dailyCap, setDailyCap] = useState<number>(agentSaved ? (current?.dailyCap ?? AUTOFILL_AGENT_DAILY_CAP_DEFAULT) : AUTOFILL_AGENT_DAILY_CAP_DEFAULT)
  const viewerZone = useViewerTimeZone()
  const [schedule, setSchedule] = useState<ScheduleDraft>(() => scheduleDraftOf(agentSaved ? current?.schedule : null, viewerZone))
  const [language, setLanguage] = useState<EditLanguage>(current?.language ?? 'en')
  const [source, setSource] = useState<string>(current?.sourcePropertyId ?? '')
  const [instruction, setInstruction] = useState(current?.instruction ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [onlyEmpty, setOnlyEmpty] = useState(true)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<AutofillProgress | null>(null)
  const [waiting, setWaiting] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const run = useRef<AbortController | null>(null)
  // 메뉴가 닫히면(이 패널이 내려가면) 일괄을 멈춘다 — 새 예약을 하지 않는다
  useEffect(() => () => run.current?.abort(), [])
  // 설정이 있으면 상태 · 활동을 받는다(열 때 · 멈추기 뒤 — AF-4 는 수동에도 활동을 보인다)
  const savedTrigger = current?.trigger ?? 'manual'
  const configured = current !== null
  useEffect(() => {
    if (!configured) return
    let live = true
    void fetchAutofillStatus(workspaceId, dataSourceId, propertyId).then((s) => {
      if (live) setStatus(s)
    })
    return () => {
      live = false
    }
  }, [workspaceId, dataSourceId, propertyId, configured, reload])

  const agentInstruction = agentText.trim() === '' ? null : agentText.trim()
  const draft: AutofillSettings =
    mode === 'agent'
      ? {
          kind: 'agent',
          trigger,
          language: null,
          sourcePropertyId: null,
          instruction: agentInstruction,
          targets,
          schedule: trigger === 'schedule' ? scheduleOf(schedule) : null,
          dailyCap,
        }
      : {
          kind,
          trigger: trigger === 'schedule' ? 'manual' : trigger,
          language: kind === 'translate' ? language : null,
          sourcePropertyId: kind === 'translate' && source !== '' ? source : null,
          instruction: kind === 'custom' || kind === 'key_info' || kind === 'categorize' ? (instruction.trim() === '' ? null : instruction.trim()) : null,
        }
  const invalid =
    mode === 'agent'
      ? agentInstruction === null ||
        !Number.isInteger(dailyCap) ||
        dailyCap < 1 ||
        dailyCap > AUTOFILL_AGENT_DAILY_CAP_MAX ||
        (trigger === 'schedule' && !/^\d{2}:\d{2}$/.test(schedule.time))
      : kind === 'custom' && draft.instruction === null
  const dirty = current === null || shapeOfSettings(current) !== shapeOfSettings(draft)
  const triggers = mode === 'agent' ? AUTOFILL_TRIGGERS : AUTOFILL_BASIC_TRIGGERS
  const chooseMode = (next: 'basic' | 'agent') => {
    setMode(next)
    if (next === 'basic' && trigger === 'schedule') setTrigger('manual')
  }
  const pause = async (paused: boolean) => {
    setBusy(true)
    setError(null)
    const failure = await pauseAutofill(workspaceId, dataSourceId, propertyId, paused)
    setBusy(false)
    if (failure !== null) setError(failure)
    setReload((n) => n + 1)
  }

  const save = async (next: AutofillSettings | null) => {
    setBusy(true)
    setError(null)
    const failure = await saveAutofill(workspaceId, dataSourceId, propertyId, next)
    setBusy(false)
    if (failure !== null) setError(failure)
    else onSaved()
  }

  const runAll = async () => {
    const controller = new AbortController()
    run.current = controller
    setRunning(true)
    setError(null)
    setResult(null)
    setWaiting(null)
    setProgress({ total: 0, filled: 0, skipped: 0, failed: 0 })
    const outcome = await runAutofillBulk(workspaceId, { dataSourceId, propertyId, onlyEmpty }, controller.signal, (e) => {
      if (e.kind === 'progress') {
        setProgress({ total: e.total, filled: e.filled, skipped: e.skipped, failed: e.failed, noValue: e.noValue ?? 0 })
        setWaiting(null)
      } else if (e.kind === 'row') onRow(e.row)
      else setWaiting(e.seconds)
    })
    if (run.current === controller) run.current = null
    setRunning(false)
    setWaiting(null)
    if (outcome.kind === 'done') {
      setProgress(outcome.result)
      setResult(bulkResultText(outcome.result))
    } else setError(outcome.message)
  }

  const done = progress === null ? 0 : progress.filled + progress.skipped + progress.failed

  return (
    <div className="flex max-w-[calc(100vw-2rem)] flex-col gap-2 p-1" data-testid="autofill-panel">
      <div className="px-1">
        <p className="text-sm font-medium">✦ AI 자동 채우기 · {propertyName}</p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          각 행 페이지의 내용(제목 · 속성 · 본문)만 외부 AI 로 보냅니다
          {mode === 'agent' ? ' — 채울 속성의 이름 · 옵션 이름도 함께 보냅니다(다른 페이지 · 웹은 보지 않습니다)' : choice ? ' — 이 속성의 이름 · 옵션 이름도 함께 보냅니다' : ''}. 한 행을
          채울 때마다 AI 응답 1회를 씁니다{mode === 'basic' && propertyType === 'rich_text' ? '' : ' — 맞는 값이 없으면 칸을 비워 둬도 응답은 쓰입니다'}.
        </p>
      </div>

      <div role="radiogroup" aria-label="자동 채우기 방식" className="grid grid-cols-2 gap-1" data-testid="autofill-mode">
        {(['basic', 'agent'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            data-testid={`autofill-mode-${m}`}
            disabled={busy || running}
            onClick={() => chooseMode(m)}
            className={`rounded-md px-2 py-0.5 text-xs font-medium disabled:opacity-40 ${
              mode === m
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
            }`}
          >
            {m === 'basic' ? '기본' : '✦ 에이전트'}
          </button>
        ))}
      </div>

      {mode === 'agent' && (
        <>
          <p className="px-1 text-xs text-neutral-500 dark:text-neutral-400" data-testid="autofill-kind-hint">
            {kindHint('agent', propertyType)}
          </p>
          <AutofillAgentFields
            hostId={propertyId}
            peers={peers}
            text={agentText}
            onText={setAgentText}
            targets={targets}
            onTargets={setTargets}
            dailyCap={dailyCap}
            onDailyCap={setDailyCap}
            disabled={busy || running}
          />
        </>
      )}

      {mode === 'basic' && (
      <>
      <div role="radiogroup" aria-label="채우는 방식" className="grid grid-cols-2 gap-1">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            data-testid={`autofill-kind-${k}`}
            disabled={busy || running}
            onClick={() => setKind(k)}
            className={`rounded border px-2 py-1 text-left text-sm disabled:opacity-40 ${
              kind === k
                ? 'border-violet-400 bg-violet-50 text-violet-900 dark:border-violet-500 dark:bg-violet-950/50 dark:text-violet-100'
                : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800'
            }`}
          >
            {AUTOFILL_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <p className="px-1 text-xs text-neutral-500 dark:text-neutral-400" data-testid="autofill-kind-hint">
        {kindHint(kind, propertyType)}
      </p>

      {kind === 'translate' && (
        <div className="flex flex-col gap-1 px-1">
          <label className="flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300">
            원본 칸
            <select data-testid="autofill-source" value={source} onChange={(e) => setSource(e.target.value)} className={`${FIELD} min-w-0 flex-1`}>
              <option value="">제목</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300">
            언어
            <select
              data-testid="autofill-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as EditLanguage)}
              className={`${FIELD} min-w-0 flex-1`}
            >
              {AUTOFILL_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {EDIT_LANGUAGE_LABEL[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {(kind === 'custom' || OPTIONAL_INSTRUCTION[kind] !== undefined) && (
        <label className="flex flex-col gap-1 px-1 text-xs text-neutral-600 dark:text-neutral-300">
          {kind === 'custom'
            ? '지시'
            : kind === 'key_info' && propertyType !== 'rich_text'
              ? '무엇을 뽑을까요(선택 — 비우면 속성 이름에 맞는 값)'
              : OPTIONAL_INSTRUCTION[kind]}
          <textarea
            data-testid="autofill-instruction"
            value={instruction}
            maxLength={AUTOFILL_INSTRUCTION_MAX}
            rows={3}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={
              kind === 'categorize'
                ? '예: 고객이 겪는 문제의 종류'
                : kind === 'custom'
                  ? choice
                    ? '예: 긴급하면 "높음", 아니면 "보통"'
                    : '예: 고객의 요청을 한 문장으로 정리'
                  : propertyType === 'number'
                    ? '예: 견적 금액(원)'
                    : propertyType === 'date'
                      ? '예: 마감일'
                      : '예: 마감일과 담당자'
            }
            className={`${FIELD} resize-y`}
          />
          <span className="self-end tabular-nums text-neutral-400">
            {instruction.length} / {AUTOFILL_INSTRUCTION_MAX}
          </span>
        </label>
      )}
      </>
      )}

      <div className="flex flex-col gap-1 px-1">
        <p className="text-xs text-neutral-600 dark:text-neutral-300">언제 채울까요</p>
        <div role="radiogroup" aria-label="언제 채울까요" className="flex flex-wrap gap-1" data-testid="autofill-trigger">
          {triggers.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={trigger === t}
              data-testid={`autofill-trigger-${t}`}
              disabled={busy || running}
              onClick={() => setTrigger(t)}
              className={`rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${
                trigger === t
                  ? 'border-violet-400 bg-violet-50 text-violet-900 dark:border-violet-500 dark:bg-violet-950/50 dark:text-violet-100'
                  : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800'
              }`}
            >
              {TRIGGER_LABEL[t]}
            </button>
          ))}
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {TRIGGER_HINT[trigger]}
          {trigger !== 'manual' && ' 자동 실행은 저장한 사람의 권한으로 돌고, 한 번에 AI 응답 1회를 씁니다.'}
        </p>
        {mode === 'agent' && trigger === 'schedule' && <AutofillScheduleFields draft={schedule} onChange={setSchedule} disabled={busy || running} />}
      </div>

      {savedTrigger !== 'manual' && status !== null && (
        <div className="flex flex-col gap-1 rounded border border-neutral-200 px-2 py-1 dark:border-neutral-700" data-testid="autofill-status">
          <p className="text-xs tabular-nums text-neutral-600 dark:text-neutral-300" data-testid="autofill-status-text">
            {autofillQueueText(status)}
          </p>
          {autofillTodayText(status) !== null && (
            <p className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400" data-testid="autofill-status-today">
              {autofillTodayText(status)}
            </p>
          )}
          {autofillWarningText(status) !== null && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="autofill-status-warning">
              {autofillWarningText(status)}
            </p>
          )}
          {!status.enabled && status.disabledReason !== 'paused' && current !== null && (
            <button
              type="button"
              data-testid="autofill-reenable"
              disabled={busy || running}
              onClick={() => void save(current)}
              className={`${BUTTON} self-end`}
            >
              내 이름으로 다시 켜기
            </button>
          )}
        </div>
      )}

      <div className="flex justify-end gap-1 px-1">
        {current !== null && (
          <button type="button" data-testid="autofill-off" disabled={busy || running} onClick={() => void save(null)} className={`${BUTTON} mr-auto text-red-600 dark:text-red-300`}>
            끄기
          </button>
        )}
        <button type="button" onClick={onClose} disabled={running} className="rounded px-2 py-0.5 text-sm text-neutral-500 disabled:opacity-40">
          닫기
        </button>
        <button type="button" data-testid="autofill-save" disabled={busy || running || invalid || !dirty} onClick={() => void save(draft)} className={BUTTON}>
          {current === null ? '켜기' : '저장'}
        </button>
      </div>

      {current !== null && (
        <div className="flex flex-col gap-1 border-t border-neutral-200 px-1 pt-2 dark:border-neutral-700" data-testid="autofill-bulk">
          {dirty ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">바꾼 설정을 저장한 뒤 모든 행을 채울 수 있습니다.</p>
          ) : (
            <>
              <label className="flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
                <input
                  type="checkbox"
                  data-testid="autofill-only-empty"
                  checked={onlyEmpty}
                  disabled={running}
                  onChange={(e) => setOnlyEmpty(e.target.checked)}
                />
                빈 칸만 채우기 (끄면 채운 칸도 다시 씁니다)
              </label>
              <div className="flex items-center justify-end gap-1">
                {running ? (
                  <button
                    type="button"
                    data-testid="autofill-cancel"
                    onClick={() => run.current?.abort()}
                    className={`${BUTTON} text-red-600 dark:text-red-300`}
                  >
                    멈추기
                  </button>
                ) : (
                  <button type="button" data-testid="autofill-run-all" disabled={busy} onClick={() => void runAll()} className={BUTTON}>
                    모든 행 채우기
                  </button>
                )}
              </div>
            </>
          )}
          {progress !== null && (running || result !== null) && (
            <div role="status" aria-live="polite" data-testid="autofill-progress" className="flex flex-col gap-1">
              <div className="h-1.5 overflow-hidden rounded bg-neutral-200 dark:bg-neutral-700">
                <div
                  className="h-full bg-violet-500 transition-[width] dark:bg-violet-400"
                  style={{ width: `${progress.total === 0 ? (running ? 0 : 100) : Math.round((done / progress.total) * 100)}%` }}
                />
              </div>
              <p className="text-xs tabular-nums text-neutral-600 dark:text-neutral-300" data-testid="autofill-progress-text">
                {progressText(progress)}
                {waiting !== null && ` · AI 서비스가 바빠 ${waiting}초 기다립니다`}
              </p>
            </div>
          )}
          {result !== null && (
            <p data-testid="autofill-result" className="text-xs text-neutral-700 dark:text-neutral-200">
              {result}
            </p>
          )}
        </div>
      )}

      {current !== null && status !== null && (
        <AutofillActivityList status={status} pausable={savedTrigger !== 'manual' && status.author !== null} busy={busy || running} onPause={(p) => void pause(p)} />
      )}

      {error !== null && (
        <p role="alert" data-testid="autofill-error" className="px-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
