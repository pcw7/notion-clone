/**
 * AI 자동 채우기 — 화면 쪽: 설정 저장 · 한 칸 · 모든 행(스트림 읽기) · 문구 (62번 트랙 AF-1 · F-10-05 · 브라우저 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ③ ④
 *
 * 표의 첫 JS 에 들지 않는다 — 칸의 단추는 누를 때 이 모듈을 받고(`import()`), 설정 패널(`autofill-panel.tsx`)은 메뉴에서 열 때 받는다. 던지지
 * 않는다 — 실패는 사람이 읽을 문구로 돌려준다.
 */

import { askFailureMessage, askFailureOf, clockText } from './ask-client.ts'
import type { AutofillSettings } from './autofill-config.ts'
import type { AiQuotaView } from './quota.ts'
import { createSseParser } from './sse.ts'
import type { RowJson } from '../database/http.ts'

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** 거부의 JSON → 사람이 읽을 문구. 자동 채우기만의 것을 먼저 · 나머지(꺼짐 · 한도 · 바쁨 …)는 AI 공통 문구. */
export function autofillErrorText(body: unknown, now: Date = new Date()): string {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  switch (b.error) {
    case 'not_configured':
      return '이 속성에 AI 자동 채우기가 켜져 있지 않습니다.'
    case 'not_enough_content':
      return '채울 내용이 없습니다 — 이 행의 제목 · 속성 · 본문이 비었습니다.'
    case 'cannot_edit':
      return '이 행을 고칠 수 없습니다 — 편집 권한이 있어야 AI 로 채울 수 있습니다.'
    case 'not_found':
      return '이 행을 읽을 수 없습니다 — 권한이 바뀌었거나 지워졌습니다.'
    case 'empty_answer':
      return 'AI 가 빈 답을 주었습니다 — 다시 시도하세요.'
    case 'no_options':
      return '이 속성에 옵션이 없습니다 — AI 는 있는 옵션 중에서만 고릅니다. 옵션을 먼저 만드세요.'
    case 'no_value':
      return 'AI 가 이 행에서 채울 값을 찾지 못했습니다 — 칸은 그대로입니다(응답 1회를 썼습니다).'
    case 'no_match':
      return 'AI 의 답이 이 속성의 옵션과 맞지 않아 칸을 그대로 두었습니다 — 새 옵션은 만들지 않습니다(응답 1회를 썼습니다).'
    case 'unparseable':
      return 'AI 의 답이 숫자 · 날짜 모양이 아니어서 칸을 그대로 두었습니다(응답 1회를 썼습니다).'
    case 'stopped':
      return '멈췄습니다.'
    case 'invalid_config':
      return '설정이 올바르지 않습니다 — 직접 지시는 1~300자, 번역은 언어를 골라야 하고, 이 속성 유형에서 쓸 수 있는 방식이어야 합니다.'
    case 'locked':
      return '데이터베이스가 잠겨 있습니다 — 잠금을 풀어야 설정을 바꿀 수 있습니다.'
    case 'target_taken':
      return '고른 속성이 이미 다른 AI 자동 채우기 · 에이전트의 것입니다 — 한 속성은 하나의 자동 채우기만 채웁니다.'
    case 'human_edited':
      return '사람이 직접 쓴 칸이라 자동 실행이 덮어쓰지 않았습니다.'
    default:
      return askFailureMessage(askFailureOf(body), now)
  }
}

/** 설정을 저장한다(null 이면 끈다). 실패면 문구. */
export async function saveAutofill(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  settings: AutofillSettings | null,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}/autofill`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings }),
    })
    if (res.ok) return null
    return autofillErrorText(await res.json().catch(() => null))
  } catch {
    return '연결이 끊겼습니다. 다시 시도하세요.'
  }
}

// ── 자동 실행의 상태(AF-2) ──────────────────────────────────────────────

/** 활동 한 줄(AF-4) — 서버의 `AutofillActivity` 와 같은 모양. */
export type AutofillActivityJson = {
  readonly id: string
  readonly at: string
  readonly origin: 'user' | 'automation' | 'schedule'
  readonly actor: string
  readonly status: string
  readonly total: number
  readonly filled: number
  readonly skipped: number
  readonly failed: number
  readonly reason: string | null
  readonly targets: { readonly written: number; readonly dropped: number } | null
}

/** 서버의 `readAutofillStatus` 와 같은 모양(JSON). */
export type AutofillStatusJson = {
  readonly kind?: string
  readonly trigger: 'manual' | 'create' | 'edit' | 'schedule'
  readonly author: { readonly id: string; readonly name: string } | null
  readonly enabled: boolean
  readonly disabledReason: 'creator_left' | 'no_access' | 'paused' | null
  readonly pending: number
  readonly nextAt: string | null
  /** 예약 에이전트의 다음 예약 시각(AF-4). */
  readonly nextScheduledAt?: string | null
  /** 에이전트의 지난 24시간 자동 실행 · 하루 상한(AF-4). */
  readonly today?: { readonly runs: number; readonly cap: number } | null
  readonly lastRun: { readonly status: string; readonly at: string; readonly reason: string | null } | null
  readonly hold: { readonly limit: string; readonly until: string } | null
  /** 활동(AF-4) — 최근부터. */
  readonly activity?: readonly AutofillActivityJson[]
}

/** 자동 실행의 상태를 받는다 — 못 받으면 null(패널은 상태 줄을 그리지 않는다). */
export async function fetchAutofillStatus(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  fetchImpl: FetchLike = fetch,
): Promise<AutofillStatusJson | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}/autofill`, {
      method: 'GET',
    })
    if (!res.ok) return null
    const json = (await res.json().catch(() => null)) as { status?: AutofillStatusJson } | null
    return json?.status ?? null
  } catch {
    return null
  }
}

const RUN_LABEL: Readonly<Record<string, string>> = { success: '채움', partial: '일부', failed: '실패', running: '도는 중' }

/** 지난 시각 — "방금" · "N분 전" · "N시간 전" · 그보다 오래면 시각. */
export function agoText(iso: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 60_000) return '방금'
  if (ms < 60 * 60_000) return `${Math.floor(ms / 60_000)}분 전`
  if (ms < 24 * 60 * 60_000) return `${Math.floor(ms / (60 * 60_000))}시간 전`
  return clockText(iso, now)
}

/** 상태의 한 줄 — "다음 실행 대기 N행 · 마지막 실행 3분 전(채움)". 예약이면 앞에 "다음 예약 …"(AF-4). */
export function autofillQueueText(s: AutofillStatusJson, now: Date = new Date()): string {
  const last = s.lastRun === null ? '아직 실행 없음' : `마지막 실행 ${agoText(s.lastRun.at, now)}(${RUN_LABEL[s.lastRun.status] ?? s.lastRun.status})`
  const next = s.trigger === 'schedule' && s.nextScheduledAt ? `다음 예약 ${clockText(s.nextScheduledAt, now)} · ` : ''
  return `${next}다음 실행 대기 ${s.pending}행 · ${last}`
}

/** 에이전트의 오늘 — "지난 24시간 자동 실행 3 / 50회"(AF-4). 에이전트가 아니면 null. */
export function autofillTodayText(s: AutofillStatusJson): string | null {
  if (s.today === null || s.today === undefined) return null
  const full = s.today.runs >= s.today.cap ? ' — 하루 상한에 닿아 다음 자동 실행을 미룹니다' : ''
  return `지난 24시간 자동 실행 ${s.today.runs} / ${s.today.cap}회${full}`
}

/** 멈춘 까닭 — 사람이 멈췄다 · 트리거가 꺼졌다(켠 사람) · 한도로 멈췄다. 없으면 null. */
export function autofillWarningText(s: AutofillStatusJson, now: Date = new Date()): string | null {
  const who = s.author === null || s.author.name === '' ? '켠 사람' : `켠 사람(${s.author.name})`
  if (!s.enabled && s.disabledReason === 'paused') return '자동 실행을 멈췄습니다 — 다시 시작할 때까지 만들 때 · 고칠 때 · 예약으로 채우지 않습니다(수동은 됩니다).'
  if (!s.enabled && s.disabledReason === 'creator_left') return `자동 실행이 꺼졌습니다 — ${who}이 워크스페이스를 떠났습니다.`
  if (!s.enabled && s.disabledReason === 'no_access') return `자동 실행이 꺼졌습니다 — ${who}이 이 표를 더는 고칠 수 없습니다.`
  if (s.hold !== null) {
    return `AI 한도에 닿아 자동 실행을 멈췄습니다 — ${clockText(s.hold.until, now)} 에 다시 시작합니다.`
  }
  return null
}

/** 일시정지 · 다시 시작(AF-4) — 실패면 문구. */
export async function pauseAutofill(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  paused: boolean,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/properties/${encodeURIComponent(propertyId)}/autofill`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paused }),
    })
    if (res.ok) return null
    return autofillErrorText(await res.json().catch(() => null))
  } catch {
    return '연결이 끊겼습니다. 다시 시도하세요.'
  }
}

const ORIGIN_LABEL: Readonly<Record<AutofillActivityJson['origin'], string>> = { user: '수동', automation: '자동', schedule: '예약' }

/** 실패의 까닭 → 짧은 말(활동 목록). */
const REASON_LABEL: Readonly<Record<string, string>> = {
  limit: 'AI 한도 도달 — 큐를 멈춤',
  no_access: '켠 사람이 표를 못 고쳐 꺼짐',
  creator_left: '켠 사람이 떠나 꺼짐',
  none: '맞는 값 없음',
  no_value: '맞는 값 없음',
  no_match: '옵션과 맞지 않음',
  unparseable: '답의 모양이 틀림',
  human_edited: '사람이 쓴 칸이라 그대로',
  empty_answer: '빈 답',
  stopped: '멈춤',
  busy: 'AI 서비스가 바빠 멈춤',
  provider: 'AI 서비스 오류',
  unavailable: 'AI 를 쓸 수 없음',
  some_failed: '일부 실패',
}

/** 활동 한 줄의 결과 — "채움" · "채움 · 2칸 씀 · 1칸 버림" · "3 / 5행 채움 · 1행 건너뜀" · "맞는 값 없음" …(AF-4). */
export function activityOutcomeText(a: AutofillActivityJson): string {
  const reason = a.reason === null ? null : (REASON_LABEL[a.reason] ?? '실패')
  if (a.total > 1 || (a.status !== 'failed' && a.total === 0)) {
    const parts = [`${a.filled} / ${a.total}행 채움`]
    if (a.skipped > 0) parts.push(`${a.skipped}행 건너뜀`)
    if (a.failed > 0) parts.push(`${a.failed}행 실패`)
    if (reason !== null && a.reason !== 'some_failed') parts.push(reason)
    return parts.join(' · ')
  }
  if (a.status === 'success') return '채움'
  if (a.targets !== null) return `채움 · ${a.targets.written}칸 씀 · ${a.targets.dropped}칸 버림`
  if (a.status === 'running') return '도는 중'
  return reason ?? '실패'
}

/** 활동 한 줄 — "3분 전 · 수동(김철수) · 채움". */
export function activityText(a: AutofillActivityJson, now: Date = new Date()): string {
  return `${agoText(a.at, now)} · ${ORIGIN_LABEL[a.origin] ?? a.origin}${a.actor === '' ? '' : `(${a.actor})`} · ${activityOutcomeText(a)}`
}

export type AutofillCellResult = { readonly ok: true; readonly row: RowJson; readonly remaining: number | null } | { readonly ok: false; readonly message: string }

/** 한 칸을 채운다 — 서버가 쓴 행을 돌려준다. */
export async function fillAutofillCell(workspaceId: string, rowId: string, propertyId: string, fetchImpl: FetchLike = fetch): Promise<AutofillCellResult> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/autofill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rowId, propertyId }),
    })
    const json = (await res.json().catch(() => null)) as { ok?: unknown; row?: RowJson; remaining?: unknown } | null
    if (res.ok && json?.ok === true && json.row !== undefined) {
      return { ok: true, row: json.row, remaining: typeof json.remaining === 'number' ? json.remaining : null }
    }
    return { ok: false, message: autofillErrorText(json) }
  } catch {
    return { ok: false, message: '연결이 끊겼습니다. 다시 시도하세요.' }
  }
}

// ── 모든 행 ───────────────────────────────────────────────────────────

export type AutofillStop =
  | { readonly reason: 'limit'; readonly limit: string; readonly resetsAt: string | null }
  | { readonly reason: 'stopped' | 'busy' | 'provider' | 'unavailable' }

/** `noValue` — 실패 가운데 맞는 값이 없어 비워 둔 행(AF-3 · 옵션이 아닌 답 · 모양이 틀린 숫자 · 날짜 · 없음). */
export type AutofillProgress = { readonly total: number; readonly filled: number; readonly skipped: number; readonly failed: number; readonly noValue?: number }

export type AutofillBulkResult = AutofillProgress & {
  readonly status: 'success' | 'partial' | 'failed'
  readonly remaining: number
  readonly stop: AutofillStop | null
  readonly remainingResponses: number | null
  readonly quota: AiQuotaView | null
}

export type AutofillBulkEvent =
  | ({ readonly kind: 'progress' } & AutofillProgress)
  | { readonly kind: 'row'; readonly row: RowJson }
  | { readonly kind: 'wait'; readonly seconds: number }

export type AutofillBulkOutcome = { readonly kind: 'done'; readonly result: AutofillBulkResult } | { readonly kind: 'failed'; readonly message: string }

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function stopOf(raw: unknown): AutofillStop | null {
  if (typeof raw !== 'object' || raw === null) return null
  const s = raw as Record<string, unknown>
  if (s.reason === 'limit') return { reason: 'limit', limit: typeof s.limit === 'string' ? s.limit : '', resetsAt: typeof s.resetsAt === 'string' ? s.resetsAt : null }
  if (s.reason === 'stopped' || s.reason === 'busy' || s.reason === 'provider' || s.reason === 'unavailable') return { reason: s.reason }
  return null
}

/**
 * 모든 행을 채운다 — 사건마다 `onEvent`. `signal` 로 끊으면 서버가 새 예약을 멈추고 흐르던 것은 `stopped` 로 닫는다(끝 사건은 이 연결로 오지 않을
 * 수 있다 — 끊긴 뒤면 `멈춤` 으로 끝낸다). 던지지 않는다.
 */
export async function runAutofillBulk(
  workspaceId: string,
  body: { readonly dataSourceId: string; readonly propertyId: string; readonly onlyEmpty: boolean },
  signal: AbortSignal,
  onEvent: (e: AutofillBulkEvent) => void,
  fetchImpl: FetchLike = fetch,
): Promise<AutofillBulkOutcome> {
  let res: Response
  try {
    res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/autofill/bulk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    return { kind: 'failed', message: signal.aborted ? '멈췄습니다.' : '연결이 끊겼습니다. 다시 시도하세요.' }
  }
  if (!res.ok || res.body === null) return { kind: 'failed', message: autofillErrorText(await res.json().catch(() => null)) }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSseParser()
  let last: AutofillProgress = { total: 0, filled: 0, skipped: 0, failed: 0 }
  try {
    for (;;) {
      const chunk = await reader.read()
      const events = chunk.done ? [...parser.push(decoder.decode()), ...parser.end()] : parser.push(decoder.decode(chunk.value, { stream: true }))
      for (const event of events) {
        let data: Record<string, unknown>
        try {
          data = JSON.parse(event.data) as Record<string, unknown>
        } catch {
          continue
        }
        if (event.event === 'start' || event.event === 'progress') {
          last = { total: num(data.total), filled: num(data.filled), skipped: num(data.skipped), failed: num(data.failed), noValue: num(data.noValue) }
          onEvent({ kind: 'progress', ...last })
        } else if (event.event === 'row' && typeof data.row === 'object' && data.row !== null) {
          onEvent({ kind: 'row', row: data.row as RowJson })
        } else if (event.event === 'wait') {
          onEvent({ kind: 'wait', seconds: num(data.seconds) })
        } else if (event.event === 'done') {
          const status = data.status === 'success' || data.status === 'partial' || data.status === 'failed' ? data.status : 'partial'
          return {
            kind: 'done',
            result: {
              status,
              total: num(data.total),
              filled: num(data.filled),
              skipped: num(data.skipped),
              failed: num(data.failed),
              noValue: num(data.noValue),
              remaining: num(data.remaining),
              stop: stopOf(data.stop),
              remainingResponses: typeof data.remainingResponses === 'number' ? data.remainingResponses : null,
              quota: (data.quota ?? null) as AiQuotaView | null,
            },
          }
        }
      }
      if (chunk.done) break
    }
  } catch {
    // 끊겼다 — 아래에서 지금까지로 끝낸다
  }
  // 끝 사건 없이 닫혔다(멈춤 · 연결) — 받은 데까지로
  const remaining = Math.max(0, last.total - last.filled - last.skipped - last.failed)
  return signal.aborted
    ? { kind: 'done', result: { status: 'partial', ...last, remaining, stop: { reason: 'stopped' }, remainingResponses: null, quota: null } }
    : { kind: 'failed', message: '연결이 끊겼습니다 — 채운 행은 그대로 남습니다.' }
}

/** 진행의 한 줄 — "3 / 10행 · 채움 2 · 건너뜀 1 · 맞는 값 없음 1". 맞는 값 없음(AF-3)은 실패에서 따로 센다. */
export function progressText(p: AutofillProgress): string {
  const done = p.filled + p.skipped + p.failed
  const none = p.noValue ?? 0
  const failed = p.failed - none
  return [
    `${done} / ${p.total}행`,
    `채움 ${p.filled}`,
    ...(p.skipped > 0 ? [`건너뜀 ${p.skipped}`] : []),
    ...(none > 0 ? [`맞는 값 없음 ${none}`] : []),
    ...(failed > 0 ? [`실패 ${failed}`] : []),
  ].join(' · ')
}

const STOP_TEXT: Readonly<Record<Exclude<AutofillStop['reason'], 'limit'>, string>> = {
  stopped: '멈춤',
  busy: 'AI 서비스가 바빠 멈춤 — 잠시 뒤 다시 하세요',
  provider: 'AI 서비스 오류가 이어져 멈춤',
  unavailable: 'AI 를 쓸 수 없게 되어 멈춤',
}

/** 끝의 한 줄 — "3행 채움 · 2행 남음 — 한도 도달. 체험 응답을 모두 썼습니다 …". */
export function bulkResultText(r: AutofillBulkResult, now: Date = new Date()): string {
  if (r.total === 0) return '채울 행이 없습니다.'
  const none = r.noValue ?? 0
  const failed = r.failed - none
  const parts = [`${r.filled}행 채움`]
  if (r.skipped > 0) parts.push(`${r.skipped}행 건너뜀`)
  if (none > 0) parts.push(`${none}행 맞는 값 없음`)
  if (failed > 0) parts.push(`${failed}행 실패`)
  if (r.remaining > 0) parts.push(`${r.remaining}행 남음`)
  const head = parts.join(' · ')
  if (r.stop === null) return failed > 0 ? `${head} — 실패한 행은 다시 채워 보세요.` : `${head} — 끝났습니다.`
  if (r.stop.reason === 'limit') return `${head} — 한도 도달. ${askFailureMessage({ kind: 'limit', limit: r.stop.limit, resetsAt: r.stop.resetsAt }, now)}`
  return `${head} — ${STOP_TEXT[r.stop.reason]}.`
}
