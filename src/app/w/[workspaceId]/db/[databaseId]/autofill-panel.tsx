'use client'

/**
 * AI 자동 채우기 설정 · 모든 행 채우기 — 속성 머리 메뉴의 "AI 자동 채우기" (62번 트랙 AF-1 · F-10-05 · 정본 §3.10 [보강 AF-0] ① ② ④)
 *
 * 종류 넷(요약 · 번역 · 핵심 정보 · 직접 지시 — 노션의 Basic) · 번역은 언어 · 원본 칸 · 핵심 정보는 선택 지시 · 직접 지시는 1~300자. 저장하면
 * 서버 렌더를 다시 받는다(컬럼에 설정이 실린다 — 머리의 ✦ · 칸의 단추). 끄기는 설정만 지운다(채운 값은 남는다).
 *
 * "모든 행 채우기" — 저장한 설정으로 그 표의 볼 수 있는 행을 서버가 차례로(동시 둘) 채운다. 기본은 빈 칸만(무료 몫을 아낀다). 진행 · 멈추기 ·
 * 끝의 한 줄("N행 채움 · M행 남음 — 한도 도달 …"). 채운 행은 곧바로 표에 선다(`onRow`). 메뉴를 닫으면 멈춘다(일괄은 이 요청 안에서 돈다).
 *
 * 언제(AF-2 · [AF-2]) — 수동 · 페이지를 만들 때 · 페이지를 고칠 때. 자동이면 저장한 사람으로 공용 워커가 돈다 — 상태 한 줄("다음 실행 대기 N행 ·
 * 마지막 실행 …")과 멈춘 까닭(켠 사람이 떠났다 · 표를 못 고친다 · 한도)을 보이고, 꺼졌으면 "내 이름으로 다시 켜기"(같은 설정을 다시 저장).
 *
 * 메뉴(`column-menu.tsx`)를 열고 이 항목을 누를 때만 받는다(`editors-lazy.tsx`) — 표의 첫 JS 에 들지 않는다.
 */

import { useEffect, useRef, useState } from 'react'

import {
  AUTOFILL_INSTRUCTION_MAX,
  AUTOFILL_KIND_LABEL,
  AUTOFILL_KINDS,
  AUTOFILL_LANGUAGES,
  AUTOFILL_TRIGGERS,
  type AutofillKind,
  type AutofillSettings,
  type AutofillTrigger,
} from '@/lib/ai/autofill-config'
import {
  autofillQueueText,
  autofillWarningText,
  bulkResultText,
  fetchAutofillStatus,
  progressText,
  runAutofillBulk,
  saveAutofill,
  type AutofillProgress,
  type AutofillStatusJson,
} from '@/lib/ai/autofill-client'
import { EDIT_LANGUAGE_LABEL, type EditLanguage } from '@/lib/ai/edit-prompt'
import type { RowJson } from '@/lib/database/http'

const KIND_HINT: Readonly<Record<AutofillKind, string>> = {
  summary: '이 행 페이지의 내용을 한두 문장으로 요약합니다.',
  translate: '고른 칸의 글을 다른 언어로 옮깁니다.',
  key_info: '날짜 · 담당 · 금액 같은 핵심을 한 줄로 뽑습니다.',
  custom: '쓴 지시대로 칸을 채웁니다.',
}

const TRIGGER_LABEL: Readonly<Record<AutofillTrigger, string>> = {
  manual: '수동',
  create: '페이지를 만들 때',
  edit: '페이지를 고칠 때',
}

const TRIGGER_HINT: Readonly<Record<AutofillTrigger, string>> = {
  manual: '칸의 단추나 "모든 행 채우기"를 누를 때만 채웁니다.',
  create: '새 행이 생기고 1분 동안 고침이 없으면 한 번 채웁니다.',
  edit: '행 페이지(제목 · 속성 · 본문)를 고치고 1분 뒤 다시 채웁니다. 사람이 직접 고친 칸은 덮어쓰지 않습니다.',
}

const FIELD = 'rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'
const BUTTON = 'rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:opacity-40 dark:border-neutral-700'

export function AutofillPanel({
  workspaceId,
  dataSourceId,
  propertyId,
  propertyName,
  current,
  sources,
  onSaved,
  onRow,
  onClose,
}: {
  workspaceId: string
  dataSourceId: string
  propertyId: string
  propertyName: string
  /** 저장된 설정 — 없으면 꺼져 있다. */
  current: AutofillSettings | null
  /** 번역의 원본으로 고를 수 있는 다른 텍스트 칸(제목은 늘 있다 — 빈 값). */
  sources: readonly { readonly id: string; readonly name: string }[]
  /** 저장 · 끄기가 끝났다 — 서버 렌더를 다시 받고 메뉴를 닫는다. */
  onSaved: () => void
  /** 모든 행 채우기가 한 행을 채웠다 — 서버가 쓴 행. */
  onRow: (row: RowJson) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<AutofillKind>(current?.kind ?? 'summary')
  const [trigger, setTrigger] = useState<AutofillTrigger>(current?.trigger ?? 'manual')
  const [status, setStatus] = useState<AutofillStatusJson | null>(null)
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
  // 저장된 설정이 자동이면 상태를 받는다(열 때 한 번)
  const savedTrigger = current?.trigger ?? 'manual'
  useEffect(() => {
    if (savedTrigger === 'manual') return
    let live = true
    void fetchAutofillStatus(workspaceId, dataSourceId, propertyId).then((s) => {
      if (live) setStatus(s)
    })
    return () => {
      live = false
    }
  }, [workspaceId, dataSourceId, propertyId, savedTrigger])

  const draft: AutofillSettings = {
    kind,
    trigger,
    language: kind === 'translate' ? language : null,
    sourcePropertyId: kind === 'translate' && source !== '' ? source : null,
    instruction: kind === 'custom' || kind === 'key_info' ? (instruction.trim() === '' ? null : instruction.trim()) : null,
  }
  const invalid = kind === 'custom' && draft.instruction === null
  const dirty =
    current === null ||
    current.kind !== draft.kind ||
    current.trigger !== draft.trigger ||
    current.language !== draft.language ||
    current.sourcePropertyId !== draft.sourcePropertyId ||
    current.instruction !== draft.instruction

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
        setProgress({ total: e.total, filled: e.filled, skipped: e.skipped, failed: e.failed })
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
          각 행 페이지의 내용(제목 · 속성 · 본문)만 외부 AI 로 보냅니다. 한 행을 채울 때마다 AI 응답 1회를 씁니다.
        </p>
      </div>

      <div role="radiogroup" aria-label="채우는 방식" className="grid grid-cols-2 gap-1">
        {AUTOFILL_KINDS.map((k) => (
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
      <p className="px-1 text-xs text-neutral-500 dark:text-neutral-400">{KIND_HINT[kind]}</p>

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

      {(kind === 'custom' || kind === 'key_info') && (
        <label className="flex flex-col gap-1 px-1 text-xs text-neutral-600 dark:text-neutral-300">
          {kind === 'custom' ? '지시' : '무엇을 뽑을까요(선택 — 비우면 핵심 사실)'}
          <textarea
            data-testid="autofill-instruction"
            value={instruction}
            maxLength={AUTOFILL_INSTRUCTION_MAX}
            rows={3}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={kind === 'custom' ? '예: 고객의 요청을 한 문장으로 정리' : '예: 마감일과 담당자'}
            className={`${FIELD} resize-y`}
          />
          <span className="self-end tabular-nums text-neutral-400">
            {instruction.length} / {AUTOFILL_INSTRUCTION_MAX}
          </span>
        </label>
      )}

      <div className="flex flex-col gap-1 px-1">
        <p className="text-xs text-neutral-600 dark:text-neutral-300">언제 채울까요</p>
        <div role="radiogroup" aria-label="언제 채울까요" className="flex flex-wrap gap-1" data-testid="autofill-trigger">
          {AUTOFILL_TRIGGERS.map((t) => (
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
      </div>

      {savedTrigger !== 'manual' && status !== null && (
        <div className="flex flex-col gap-1 rounded border border-neutral-200 px-2 py-1 dark:border-neutral-700" data-testid="autofill-status">
          <p className="text-xs tabular-nums text-neutral-600 dark:text-neutral-300" data-testid="autofill-status-text">
            {autofillQueueText(status)}
          </p>
          {autofillWarningText(status) !== null && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="autofill-status-warning">
              {autofillWarningText(status)}
            </p>
          )}
          {!status.enabled && current !== null && (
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

      {error !== null && (
        <p role="alert" data-testid="autofill-error" className="px-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
