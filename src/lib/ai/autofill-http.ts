/**
 * AI 자동 채우기의 HTTP — 한 칸 · 모든 행 (62번 트랙 AF-1 · F-10-05 · F-10-12)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ③ ④ ⑥ · CLAUDE.md 절대 제약 2
 *
 * `POST /api/workspaces/{id}/ai/autofill` `{ rowId, propertyId }` — 한 칸(늘 덮어쓴다 · 누른 사람으로). JSON:
 *   200 `{ ok, row, remaining, quota }` · 거부 `{ ok: false, error }` — 공급자 없음 503 `ai_unavailable` · 꺼짐 403 `ai_disabled` · 게스트 403
 *   `forbidden` · 볼 수 없는 행 · 없는 속성 404 `not_found` · 못 고침 · 잠김 403 `cannot_edit` · 설정 없음 400 `not_configured` · 보낼 글 없음
 *   400 `not_enough_content` · 틀만으로 넘침 400 `input_too_long` · 모양 400 `invalid_input` · 한도 429 `ai_limit_reached`(+ `limit` · `resetsAt`)
 *   · 선택에 옵션이 없음 400 `no_options`(AF-3)
 *   — 여기까지는 예약 전이다(세지 않는다). 공급자 실패 503 `ai_busy` / 502 `ai_provider_failed`(그 예약은 `failed` — 셈에서 빠진다 · 칸 그대로) ·
 *   받은 답이 비었다 502 `empty_answer` · 그사이 못 고치게 됨 403 `cannot_edit` · 행이 사라짐 404(둘 다 받은 응답은 셈에 든다) · **맞는 값
 *   없음**(AF-3 — 받은 응답은 셈에 든다 · 칸 그대로 · 채움이 아니다) 422 `no_value`(NONE) / `no_match`(옵션이 아닌 이름만) / `unparseable`(숫자 ·
 *   날짜의 모양이 틀렸다).
 *
 * `POST /api/workspaces/{id}/ai/autofill/bulk` `{ dataSourceId, propertyId, onlyEmpty? }` — 그 표의 행(템플릿 · 휴지통 빼고 · `order_key` 차례 ·
 * 그 사람이 볼 수 있는 것만 · 1,000행까지). 기본은 **빈 칸만**(`onlyEmpty` 기본 참 — 무료 몫을 아낀다 · 끄면 모두 덮어쓴다). 거부는 한 칸과 같은
 * JSON(예약 전). 통과하면 실행 한 줄을 열고 SSE:
 *
 *   event: start     data: {"runId","total","queued","skipped","truncated"}
 *   event: row       data: {"row"}                                         한 행을 채웠다(화면이 그 행을 갈아 끼운다)
 *   event: progress  data: {"done","total","filled","skipped","failed","noValue"}    한 행이 끝날 때마다(noValue — 실패 가운데 맞는 값이
 *                                                                                    없어 비워 둔 행 · AF-3)
 *   event: wait      data: {"seconds"}                                     공급자가 바빠(429) 기다린다(행마다 두 번까지)
 *   event: done      data: {"status","total","filled","skipped","failed","noValue","remaining","stop"?,"remainingResponses","quota"}
 *
 * **동시 둘**(`AUTOFILL_CONCURRENCY`) — 한 사람의 일괄이 앱 전체의 하루 상한 · 공급자의 분당 한도를 한꺼번에 먹지 않게. 행마다 예약한다(fillRow).
 * 첫 `ai_limit_reached` 에서 **새 예약을 멈추고**(흐르던 것은 끝낸다) `stop: { reason: 'limit', limit, resetsAt }`. 사람이 멈추면(요청의 신호 ·
 * 스트림 취소) 새 예약을 하지 않고 흐르던 응답은 `stopped`(셈에 든다 · 쓰지 않는다). 바쁘면 retryAfter(≤ 20초)를 기다려 같은 행을 두 번까지 다시 ·
 * 그래도 바쁘면 멈춘다(`busy`). 공급자의 다른 실패는 그 행을 실패로 세고 계속하다 **잇달아 셋**이면 멈춘다(`provider`). 스위치가 꺼지는 등 게이트가
 * 거부하면 멈춘다(`unavailable`). 일괄은 요청 안에서 돈다(번역과 같다 — 화면을 떠나면 멈춘다 · 큐는 AF-2).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction } from '../db/tx.ts'
import { readCell } from '../database/cell-format.ts'
import { rowJson } from '../database/http.ts'
import { isEmptyValue } from '../database/property-types.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { canAutofillType, readAutofillConfig } from './autofill-config.ts'
import { closeAutofillRun, fillRow, openAutofillRun, recordAutofillRun, type AutofillCounts, type FillEnv, type FillOutcome } from './autofill.ts'
import type { AiCompleteOptions } from './complete-http.ts'
import { readAiConfig } from './config.ts'
import type { AiLimitKind } from './quota.ts'
import { aiFailureStatus, aiProviderFailureError, aiProviderFailureStatus } from './request.ts'
import { aiEntryFor, aiQuotaViewFor } from './usage.ts'

/** 일괄에서 한꺼번에 부르는 응답 수. */
export const AUTOFILL_CONCURRENCY = 2
/** 한 번의 일괄이 맡는 행의 상한 — 앱 전체 하루 상한(기본 900)보다 크다(넘는 표는 다시 누른다 · `truncated`). */
export const AUTOFILL_BULK_MAX = 1000
/** 공급자가 바쁠 때 한 행을 다시 보내는 횟수 · 한 번 기다리는 최대 초(번역과 같다). */
export const AUTOFILL_BUSY_RETRIES = 2
export const AUTOFILL_BUSY_WAIT_MAX = 20
/** 공급자의 실패(바쁨이 아닌)가 잇달아 이만큼이면 멈춘다. */
export const AUTOFILL_FAILURE_STREAK = 3
const BUSY_WAIT_DEFAULT = 5

export type AutofillHttpOptions = AiCompleteOptions & {
  /** 기다리기 — 시험은 기다리지 않는다. 멈추면(신호) false. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<boolean>
}

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
} as const

const STATUS: Readonly<Record<string, number>> = {
  not_found: 404,
  cannot_edit: 403,
  not_configured: 400,
  not_enough_content: 400,
  input_too_long: 400,
  already_filled: 409,
  no_options: 400,
  no_value: 422,
  no_match: 422,
  unparseable: 422,
  empty_answer: 502,
  write_failed: 500,
  stopped: 409,
  // 에이전트(AF-4) — 대상이 모두 사람이 쓴 값이다(자동 실행만 — 수동은 덮어쓴다)
  human_edited: 409,
}
const statusOf = (error: string): number => STATUS[error] ?? aiFailureStatus(error)
const refuse = (error: string) => Response.json({ ok: false, error }, { status: statusOf(error) })

function limitResponse(limit: AiLimitKind, resetsAt: string | null, now: Date): Response {
  const retryAfter = resetsAt === null ? null : Math.max(1, Math.ceil((Date.parse(resetsAt) - now.getTime()) / 1000))
  return Response.json(
    { ok: false, error: 'ai_limit_reached', limit, resetsAt },
    { status: 429, headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
  )
}

/** 스위치 · 공급자 · 그 사람 — 아무것도 읽거나 쓰기 전에. */
async function entryRefusal(ctx: SessionContext, config: ReturnType<typeof readAiConfig>): Promise<string | null> {
  if (config === null) return 'ai_unavailable'
  const entry = await aiEntryFor(ctx, config)
  if (entry.state === 'ready') return null
  return entry.state === 'disabled' ? 'ai_disabled' : entry.state === 'forbidden' ? 'forbidden' : 'ai_unavailable'
}

const isPropertyId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)

// ── 한 칸 ─────────────────────────────────────────────────────────────

export function parseAutofillCellInput(raw: unknown): { readonly rowId: string; readonly propertyId: string } | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const b = raw as Record<string, unknown>
  if (typeof b.rowId !== 'string' || !isUuid(b.rowId) || !isPropertyId(b.propertyId)) return null
  return { rowId: b.rowId.toLowerCase(), propertyId: b.propertyId }
}

/** 한 칸을 채운다(머리말) — JSON. */
export async function autofillCellResponse(ctx: SessionContext, raw: unknown, signal: AbortSignal, options: AutofillHttpOptions = {}): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  const input = parseAutofillCellInput(raw)
  if (input === null) return refuse('invalid_input')
  const blocked = await entryRefusal(ctx, config)
  if (blocked !== null || config === null) return refuse(blocked ?? 'ai_unavailable')

  const outcome = await fillRow(ctx, input.rowId, input.propertyId, {
    config,
    clock,
    signal,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  })
  await recordAutofillRun(ctx, input.rowId, input.propertyId, outcome, clock())
  switch (outcome.kind) {
    case 'filled': {
      const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
      return Response.json({ ok: true, row: rowJson(outcome.row), usage: outcome.usage, remaining: quota?.remaining ?? null, quota })
    }
    case 'skipped':
      return refuse(outcome.why)
    case 'refused':
      return refuse(outcome.reason)
    case 'limit':
      return limitResponse(outcome.limit, outcome.resetsAt, clock())
    case 'provider': {
      const error = aiProviderFailureError(outcome.failure.reason)
      const retryAfter = outcome.failure.retryAfterSeconds
      return Response.json(
        error === 'ai_busy' ? { ok: false, error, retryAfter } : { ok: false, error, reason: outcome.failure.reason },
        { status: aiProviderFailureStatus(outcome.failure.reason), headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
      )
    }
    case 'stopped':
      return refuse('stopped')
    case 'write_failed':
      return refuse(outcome.why)
    case 'no_value':
      return refuse(noValueError(outcome.why))
  }
}

/** 맞는 값 없음의 까닭 → 오류 이름(NONE 은 `no_value`). */
const noValueError = (why: 'none' | 'no_match' | 'unparseable'): string => (why === 'none' ? 'no_value' : why)

// ── 모든 행 ───────────────────────────────────────────────────────────

export function parseAutofillBulkInput(raw: unknown): { readonly dataSourceId: string; readonly propertyId: string; readonly onlyEmpty: boolean } | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const b = raw as Record<string, unknown>
  if (typeof b.dataSourceId !== 'string' || !isUuid(b.dataSourceId) || !isPropertyId(b.propertyId)) return null
  if (b.onlyEmpty !== undefined && typeof b.onlyEmpty !== 'boolean') return null
  return { dataSourceId: b.dataSourceId.toLowerCase(), propertyId: b.propertyId, onlyEmpty: b.onlyEmpty !== false }
}

type BulkPlan = { readonly queue: readonly string[]; readonly total: number; readonly skipped: number; readonly truncated: boolean }

/**
 * 맡을 행 — 그 표(볼 수 있다 · 살아 있다)의 행 중 그 사람이 **볼 수 있는 것**이 전체다(볼 수 없는 행은 세지도 않는다 — 있다는 것이 새지 않게).
 * 그중 고칠 수 없는 · 잠긴 행 · (빈 칸만이면) 이미 찬 칸은 건너뜀으로 센다. 판정은 지금의 것이다 — 행마다 부를 때 다시 본다.
 */
async function planBulk(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  onlyEmpty: boolean,
): Promise<BulkPlan | 'not_found' | 'not_configured'> {
  return withReadTransaction(async (tx) => {
    const ds = await tx.queryMaybe<{ container_id: string }>(
      `SELECT ds.owner_database_id AS container_id
         FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
        WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
      [dataSourceId, ctx.workspaceId],
    )
    if (ds === null || !can(await effectiveCaps(tx, ctx, ds.container_id), 'view')) return 'not_found' as const
    const property = await tx.queryMaybe<{ type: string; config: unknown }>(
      `SELECT type, config FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [propertyId, dataSourceId],
    )
    if (property === null) return 'not_found' as const
    const settings = canAutofillType(property.type) ? readAutofillConfig(property.config, property.type) : null
    if (!canAutofillType(property.type) || settings === null) return 'not_configured' as const
    const type = property.type
    // 에이전트(AF-4)는 대상이 여럿이다 — "빈 칸만" 은 행을 준비할 때 대상마다 본다(빈 대상이 하나도 없으면 그때 건너뜀)
    const hostOnly = settings.kind !== 'agent'

    const rows = await tx.query<{ id: string; cell: unknown }>(
      `SELECT b.id, p.properties_cache -> $2 AS cell
         FROM page p JOIN block b ON b.id = p.id
        WHERE p.data_source_id = $1 AND b.lifecycle = 'live' AND p.is_template = false
        ORDER BY b.order_key, b.id
        LIMIT $3`,
      [dataSourceId, propertyId, AUTOFILL_BULK_MAX + 1],
    )
    const queue: string[] = []
    let total = 0
    let skipped = 0
    for (const row of rows.slice(0, AUTOFILL_BULK_MAX)) {
      const caps = await effectiveCaps(tx, ctx, row.id)
      if (!can(caps, 'view')) continue
      total += 1
      if (!can(caps, 'edit_content') || (await isLocked(tx, row.id))) skipped += 1
      else if (hostOnly && onlyEmpty && !isEmptyValue(readCell(type, row.cell))) skipped += 1
      else queue.push(row.id)
    }
    return { queue, total, skipped, truncated: rows.length > AUTOFILL_BULK_MAX }
  })
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false)
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

type StopInfo =
  | { readonly reason: 'limit'; readonly limit: AiLimitKind; readonly resetsAt: string | null }
  | { readonly reason: 'stopped' | 'busy' | 'provider' | 'unavailable'; readonly retryAfter?: number | null }

/** 모든 행을 채운다(머리말) — 거부는 JSON · 통과하면 SSE. */
export async function autofillBulkResponse(ctx: SessionContext, raw: unknown, signal: AbortSignal, options: AutofillHttpOptions = {}): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  const sleep = options.sleep ?? abortableSleep
  const input = parseAutofillBulkInput(raw)
  if (input === null) return refuse('invalid_input')
  const blocked = await entryRefusal(ctx, config)
  if (blocked !== null || config === null) return refuse(blocked ?? 'ai_unavailable')
  const plan = await planBulk(ctx, input.dataSourceId, input.propertyId, input.onlyEmpty)
  if (typeof plan === 'string') return refuse(plan)

  const runId = await openAutofillRun(ctx, { propertyId: input.propertyId, total: plan.total, skipped: plan.skipped }, clock())
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  if (signal.aborted) stop.abort()
  else signal.addEventListener('abort', onAbort, { once: true })
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const write = (event: string, data: unknown) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          open = false
        }
      }
      let filled = 0
      let skipped = plan.skipped
      let failed = 0
      /** 실패 가운데 맞는 값이 없어 비워 둔 행(AF-3) — 공급자는 답했다(잇단 실패에 들지 않는다). */
      let noValue = 0
      let streak = 0
      // 일꾼(클로저)이 바꾼다 — 선언에서 null 로 좁혀지지 않게 단언으로 둔다
      let stopped = null as StopInfo | null
      let next = 0
      const counts = (): AutofillCounts => ({ total: plan.total, filled, skipped, failed })
      const progress = () => write('progress', { done: filled + skipped + failed, ...counts(), noValue })
      const env: FillEnv = {
        config,
        clock,
        signal: stop.signal,
        onlyEmpty: input.onlyEmpty,
        dataSourceId: input.dataSourceId,
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      }

      /** 한 행 — 바쁘면 기다려 다시(두 번까지). 끝난 행이면 그 결과, 멈춰야 하면 멈춤을 남긴다. */
      const one = async (rowId: string): Promise<void> => {
        for (let attempt = 0; ; attempt += 1) {
          if (stop.signal.aborted) {
            stopped ??= { reason: 'stopped' }
            return
          }
          const outcome: FillOutcome = await fillRow(ctx, rowId, input.propertyId, env)
          switch (outcome.kind) {
            case 'filled':
              filled += 1
              streak = 0
              write('row', { row: rowJson(outcome.row) })
              return progress()
            case 'skipped':
              skipped += 1
              return progress()
            case 'limit':
              stopped ??= { reason: 'limit', limit: outcome.limit, resetsAt: outcome.resetsAt }
              return
            case 'refused':
              stopped ??= { reason: 'unavailable' }
              return
            case 'stopped':
              stopped ??= { reason: 'stopped' }
              return
            case 'write_failed':
              failed += 1
              return progress()
            case 'no_value':
              failed += 1
              noValue += 1
              streak = 0
              return progress()
            case 'provider': {
              if (outcome.failure.reason !== 'rate_limited') {
                failed += 1
                streak += 1
                if (streak >= AUTOFILL_FAILURE_STREAK) stopped ??= { reason: 'provider' }
                return progress()
              }
              if (attempt >= AUTOFILL_BUSY_RETRIES) {
                stopped ??= { reason: 'busy', retryAfter: outcome.failure.retryAfterSeconds }
                return
              }
              const seconds = Math.min(outcome.failure.retryAfterSeconds ?? BUSY_WAIT_DEFAULT, AUTOFILL_BUSY_WAIT_MAX)
              write('wait', { seconds })
              if (!(await sleep(seconds * 1000, stop.signal))) {
                stopped ??= { reason: 'stopped' }
                return
              }
            }
          }
        }
      }

      /** 일꾼 — 멈춤이 없고 남은 행이 있는 동안 다음 행을 맡는다(예약은 행마다 fillRow 안에서). */
      const worker = async (): Promise<void> => {
        while (stopped === null && !stop.signal.aborted && next < plan.queue.length) {
          const rowId = plan.queue[next]!
          next += 1
          await one(rowId)
        }
      }

      write('start', { runId, total: plan.total, queued: plan.queue.length, skipped: plan.skipped, truncated: plan.truncated })
      try {
        await Promise.all(Array.from({ length: Math.min(AUTOFILL_CONCURRENCY, plan.queue.length) }, () => worker()))
        if (stopped === null && stop.signal.aborted) stopped = { reason: 'stopped' }
      } catch (e) {
        console.error(`[ai] 자동 채우기 일괄이 도중에 멈췄다: ${e instanceof Error ? e.message : String(e)}`)
        stopped ??= { reason: 'provider' }
      } finally {
        signal.removeEventListener('abort', onAbort)
      }

      const done = counts()
      const status = stopped === null && failed === 0 ? 'success' : filled === 0 && skipped === plan.skipped && failed > 0 ? 'failed' : 'partial'
      const error = stopped !== null ? { ...stopped } : failed > 0 ? { reason: 'some_failed' } : null
      await closeAutofillRun(runId, status, done, error, clock())
      try {
        const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
        write('done', {
          status,
          ...done,
          noValue,
          remaining: done.total - done.filled - done.skipped - done.failed,
          ...(stopped === null ? {} : { stop: stopped }),
          remainingResponses: quota?.remaining ?? null,
          quota,
        })
      } finally {
        open = false
        try {
          controller.close()
        } catch {
          // 이미 닫혔다(받는 쪽이 끊었다)
        }
      }
    },
    cancel() {
      stop.abort()
    },
  })

  return new Response(stream, { headers: SSE_HEADERS })
}
