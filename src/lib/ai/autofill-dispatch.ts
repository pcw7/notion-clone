/**
 * AI 자동 채우기의 자동 실행 — 공용 워커의 열한 번째 소비자 · 패널의 상태 (62번 트랙 AF-2 · F-10-05 · F-10-12)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ③ ④ ⑤ ⑥ · [AF-2] · [보강] DB automation ①(위임) · CLAUDE.md 절대 제약 2
 *
 * 창이 끝난 묶음(`autofill-route.ts` 가 쌓았다)을 잡아(`dispatching` · 임대) 하나씩 돌린다:
 *
 *   ① 위임 — 트리거를 **켠 사람**으로(`resolveDelegatedContext` — 그 속성의 `ai_autofill` automation 이 닻). 떠났거나 지워졌으면 트리거를 끈다
 *      (`creator_left`). 셋째 발급자를 만들지 않는다.
 *   ② 다시 보기 — 닻이 켜져 있다 · 속성이 살아 있는 자동 채우기 타입(텍스트 · 선택 · 다중 선택 · 숫자 · 날짜 — AF-3)이고 그 타입에 맞는 설정의
 *      트리거가 자동이다(만들 때면 행 추가를 담은 묶음만) · 행이 그 표의
 *      살아 있는 행이다. 아니면 버린다.
 *   ③ 켠 사람의 지금 권한 — 그 행을 보고 고칠 수 있고 잠기지 않았다. 못 하면 **그 표를 더는 못 고치는지** 본다: 그렇다(또는 게스트가 됐다)면
 *      트리거를 끈다(`no_access` — 패널이 까닭을 말한다) · 그 행만이면(행의 따로 준 제한 · 잠긴 행) 그 행을 건너뛴다.
 *   ④ 표마다 분당 상한(`AUTOFILL_AUTO_PER_MINUTE`) — 넘으면 가장 오랜 실행이 1분을 지날 때로 미룬다(버리지 않는다).
 *   ⑤ 채우기(`fillRow` — 출처 `automation` · 사람이 쓴 값은 덮어쓰지 않는다 · 예약은 게이트가 한다: 응답 하나를 부르기 전에).
 *      · 한도(`ai_limit_reached`) — 그 워크스페이스의 큐를 풀리는 때까지 멈춘다(`workspace_ai_setting.autofill_hold_until` · 모르면 1시간).
 *        멈춘 동안 그 워크스페이스의 묶음은 잡지 않는다(예약을 다시 묻지 않는다 — 돌지 않는다).
 *      · 바쁨 · 시간 초과 · 연결 실패 — 묶음을 미룬다(공급자가 말한 시각 · 30초에서 두 배씩 · 10분까지 · 세 번까지). 다른 실패는 기록만.
 *      · 꺼짐 · 공급자 없음 — 버린다(스위치를 켜면 다음 쓰기부터 다시 쌓인다).
 *   ⑥ 기록 — 공급자까지 간 것만 `automation_run`(`run_kind 'ai_autofill'` · origin `automation` · depth 1 · 행위자 = 켠 사람 · automation_id 는
 *      NULL — 속성에 매단다). 셈의 원장은 `ai_usage`.
 *
 * 세션 없는 시스템 주체가 묶음을 잡고, 판정 · 실행은 위임 컨텍스트로 한다.
 */

import { query } from '../db/pool.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { asWorkspaceId } from '../ids.ts'
import { resolveDelegatedContext, type SessionContext } from '../auth/session-context.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { canAutofillType, readAutofillConfig, type AutofillTrigger } from './autofill-config.ts'
import { fillRow, recordAutofillRun } from './autofill.ts'
import type { AiConfig } from './config.ts'
import type { AiLimitKind } from './quota.ts'
import { canCallAi } from './usage.ts'

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** 한 판에 잡는 묶음 — 하나씩 차례로 부른다(공급자의 분당 한도 · 앱 전체 하루 상한을 한꺼번에 먹지 않게). */
export const AUTOFILL_DISPATCH_BATCH = 10
/** 표(데이터 소스)마다 1분에 부르는 자동 실행의 상한 — 수백 행을 한꺼번에 만들어도 무료 몫을 몇 분에 다 쓰지 않게. */
export const AUTOFILL_AUTO_PER_MINUTE = 10
/** 바쁨 · 시간 초과 · 연결 실패를 다시 미루는 횟수. */
export const AUTOFILL_AUTO_RETRIES = 3
const RETRY_BASE_SECONDS = 30
const RETRY_MAX_SECONDS = 600
/** 한도가 언제 풀리는지 모르면(체험을 다 썼다 — 보충이 필요하다) 이만큼 멈춘다. 보충이 들어오면 곧바로 풀린다(`grantAiResponses`). */
export const AUTOFILL_HOLD_FALLBACK_MS = 60 * 60_000
/** 잡은 묶음의 임대 — 차례로 부르므로 한 판이 길다. */
const LEASE_MS = 5 * 60_000

/** 트리거를 끈 까닭 — 켠 사람이 떠났다 · 그 표를 더는 고칠 수 없다. */
export type AutofillDisabledReason = 'creator_left' | 'no_access'

export type AutofillDispatchOutcome = {
  readonly ran: number
  readonly skipped: number
  readonly dropped: number
  readonly deferred: number
  readonly failed: number
  readonly more: boolean
}

type Claimed = {
  readonly id: string
  readonly automation_id: string
  readonly workspace_id: string
  readonly page_id: string
  readonly page_added: boolean
  readonly attempts: number
  readonly property_id: string
  readonly data_source_id: string
}

type Step =
  | { readonly kind: 'ran' | 'skipped' | 'dropped' | 'failed' }
  | { readonly kind: 'defer'; readonly at: Date; readonly attempts: number }
  | { readonly kind: 'hold'; readonly until: Date; readonly limit: AiLimitKind }

const NEVER = new AbortController().signal

/**
 * @param options.workspaces 이 워크스페이스들의 묶음만 — 검사가 다른 검사의 묶음을 돌리지 않게(워커는 주지 않는다)
 * @param options.config 공급자 설정(워커는 `readAiConfig()`) — 없으면 묶음을 버린다
 * @param options.fetchImpl 시험이 공급자를 바꿔 끼운다
 */
export async function runAutofillDispatch(
  now: Date,
  options: { readonly workspaces?: readonly string[]; readonly batch?: number; readonly config: AiConfig | null; readonly fetchImpl?: FetchLike },
): Promise<AutofillDispatchOutcome> {
  const batch = options.batch ?? AUTOFILL_DISPATCH_BATCH
  const lease = new Date(now.getTime() + LEASE_MS)
  const claimed = await withTransaction(async (tx) => {
    const due = await tx.query<Claimed>(
      `SELECT e.id, e.automation_id, a.workspace_id, e.page_id, e.page_added, e.attempts, a.host_property_id AS property_id, pr.data_source_id
         FROM automation_event e
         JOIN automation a ON a.id = e.automation_id
         JOIN property pr ON pr.id = a.host_property_id
        WHERE ((e.status = 'collecting' AND e.window_end <= $1) OR (e.status = 'dispatching' AND e.locked_until < $1))
          AND a.kind = 'ai_autofill'
          AND ($3::uuid[] IS NULL OR a.workspace_id = ANY($3::uuid[]))
          AND NOT EXISTS (SELECT 1 FROM workspace dw WHERE dw.id = a.workspace_id AND dw.deleted_at IS NOT NULL)
          -- 한도로 멈춘 워크스페이스의 묶음은 잡지 않는다(풀리는 때까지 예약을 다시 묻지 않는다)
          AND NOT EXISTS (SELECT 1 FROM workspace_ai_setting s WHERE s.workspace_id = a.workspace_id AND s.autofill_hold_until > $1)
        ORDER BY e.window_end, e.id
        LIMIT $2
        FOR UPDATE OF e SKIP LOCKED`,
      [now, batch, options.workspaces ?? null],
    )
    if (due.length === 0) return []
    await tx.query(`UPDATE automation_event SET status = 'dispatching', locked_until = $2 WHERE id = ANY($1::uuid[])`, [due.map((d) => d.id), lease])
    return due
  })

  const counts = { ran: 0, skipped: 0, dropped: 0, deferred: 0, failed: 0 }
  /** 이 판에서 한도에 닿은 워크스페이스 — 남은 묶음은 예약하지 않고 그때로 미룬다. */
  const held = new Map<string, Date>()
  for (const event of claimed) {
    let step: Step
    const hold = held.get(event.workspace_id)
    try {
      step = hold !== undefined ? { kind: 'defer', at: hold, attempts: event.attempts } : await dispatchOne(event, now, options)
    } catch (e) {
      console.error(`[autofill] 묶음 ${event.id} 을 돌리지 못했다: ${e instanceof Error ? e.message : String(e)}`)
      step = { kind: 'failed' }
    }
    if (step.kind === 'hold') {
      held.set(event.workspace_id, step.until)
      await query(`UPDATE workspace_ai_setting SET autofill_hold_until = $2, autofill_hold_limit = $3 WHERE workspace_id = $1`, [
        event.workspace_id,
        step.until,
        step.limit,
      ])
      step = { kind: 'defer', at: step.until, attempts: event.attempts }
    }
    if (step.kind === 'defer') {
      counts.deferred += 1
      await requeue(event, lease, step.at, step.attempts)
      continue
    }
    counts[step.kind] += 1
    // 끝나면 지운다 — 기록은 실행 기록이 남는다. 내 임대일 때만.
    await query(`DELETE FROM automation_event WHERE id = $1 AND locked_until = $2`, [event.id, lease])
  }
  return { ...counts, more: claimed.length === batch }
}

/** 트리거를 끈다 — 까닭을 남긴다(패널이 말한다 · 다시 저장하면 그 사람으로 켜진다). */
async function disable(automationId: string, reason: AutofillDisabledReason): Promise<void> {
  await query(`UPDATE automation SET enabled = false, disabled_reason = $2, updated_at = now() WHERE id = $1 AND enabled`, [automationId, reason])
}

/**
 * 묶음을 다시 모으는 중으로 — `at` 에 돈다. 그사이 같은 (속성, 행)에 새 묶음이 쌓였으면 그것이 이것을 대신한다(행 추가 · 늦은 시각 · 시도
 * 수를 넘기고 이것은 지운다 — 모으는 것은 하나다).
 */
async function requeue(event: Claimed, lease: Date, at: Date, attempts: number): Promise<void> {
  try {
    await withTransaction(async (tx) => {
      const moved = await tx.query<{ id: string }>(
        `UPDATE automation_event SET status = 'collecting', locked_until = NULL, window_end = $3, attempts = $4
          WHERE id = $1 AND locked_until = $2
            AND NOT EXISTS (SELECT 1 FROM automation_event o WHERE o.automation_id = $5 AND o.page_id = $6 AND o.status = 'collecting')
          RETURNING id`,
        [event.id, lease, at, attempts, event.automation_id, event.page_id],
      )
      if (moved.length > 0) return
      await tx.query(
        `UPDATE automation_event SET page_added = page_added OR $3, window_end = GREATEST(window_end, $4), attempts = GREATEST(attempts, $5)
          WHERE automation_id = $1 AND page_id = $2 AND status = 'collecting'`,
        [event.automation_id, event.page_id, event.page_added, at, attempts],
      )
      await tx.query(`DELETE FROM automation_event WHERE id = $1 AND locked_until = $2`, [event.id, lease])
    })
  } catch (e) {
    // 같은 순간에 새 묶음이 들어와 하나 규칙에 부딪혔다 — 그 묶음이 대신한다
    console.warn(`[autofill] 묶음 ${event.id} 을 다시 넣지 못했다(새 묶음이 대신한다): ${e instanceof Error ? e.message : String(e)}`)
    await query(`DELETE FROM automation_event WHERE id = $1 AND locked_until = $2`, [event.id, lease])
  }
}

type Judged = 'go' | 'skip' | 'drop' | 'no_access'

/** ② 다시 보기 · ③ 켠 사람의 지금 권한 — 한 읽기 트랜잭션에서. */
async function judge(ctx: SessionContext, event: Claimed): Promise<Judged> {
  return withReadTransaction(async (tx): Promise<Judged> => {
    const anchor = await tx.queryMaybe<{ enabled: boolean }>(`SELECT enabled FROM automation WHERE id = $1`, [event.automation_id])
    if (anchor === null || !anchor.enabled) return 'drop'
    const prop = await tx.queryMaybe<{ type: string; config: unknown; deleted: boolean }>(
      `SELECT type, config, deleted_at IS NOT NULL AS deleted FROM property WHERE id = $1`,
      [event.property_id],
    )
    if (prop === null || prop.deleted || !canAutofillType(prop.type)) return 'drop'
    const settings = readAutofillConfig(prop.config, prop.type)
    if (settings === null || settings.trigger === 'manual') return 'drop'
    // 만들 때 — 행 추가를 담은 묶음만(트리거를 "고칠 때" 에서 바꾸기 전에 쌓인 고침의 묶음은 버린다)
    if (settings.trigger === 'create' && !event.page_added) return 'drop'
    const row = await tx.queryMaybe<{ container_id: string }>(
      `SELECT ds.owner_database_id AS container_id
         FROM page p
         JOIN block b ON b.id = p.id
         JOIN data_source ds ON ds.id = p.data_source_id
        WHERE p.id = $1 AND p.data_source_id = $2 AND b.lifecycle = 'live' AND NOT p.is_template AND ds.lifecycle = 'live'`,
      [event.page_id, event.data_source_id],
    )
    if (row === null) return 'drop'
    // 켠 사람이 게스트가 됐다 — AI 를 부를 수 없다(트리거를 끈다)
    if (!canCallAi(ctx, 'autofill')) return 'no_access'
    const caps = await effectiveCaps(tx, ctx, event.page_id)
    if (can(caps, 'view') && can(caps, 'edit_content') && !(await isLocked(tx, event.page_id))) return 'go'
    // 그 행은 못 고친다 — 표 자체를 못 고치게 됐으면 트리거를 끄고, 그 행만이면(따로 준 제한 · 잠긴 행) 건너뛴다
    const table = await effectiveCaps(tx, ctx, row.container_id)
    return can(table, 'view') && can(table, 'edit_content') ? 'skip' : 'no_access'
  })
}

/** 바쁨 · 시간 초과 · 연결 실패 — 잠시 뒤 풀린다. 다른 실패(키 · 요청이 틀렸다)는 다시 보내도 같다. */
const RETRIABLE: ReadonlySet<string> = new Set(['rate_limited', 'timeout', 'network'])

/** 묶음 하나(머리말의 ① ~ ⑥). */
async function dispatchOne(
  event: Claimed,
  now: Date,
  options: { readonly config: AiConfig | null; readonly fetchImpl?: FetchLike },
): Promise<Step> {
  // ① 위임 — 켠 사람으로
  const delegated = await resolveDelegatedContext(asWorkspaceId(event.workspace_id), event.automation_id)
  if (!delegated.ok) {
    if (delegated.reason === 'creator_left') await disable(event.automation_id, 'creator_left')
    return { kind: 'dropped' }
  }
  const ctx = delegated.context
  if (options.config === null) return { kind: 'dropped' }

  // ② ③
  const judged = await judge(ctx, event)
  if (judged === 'no_access') {
    await disable(event.automation_id, 'no_access')
    return { kind: 'dropped' }
  }
  if (judged === 'drop') return { kind: 'dropped' }
  if (judged === 'skip') return { kind: 'skipped' }

  // ④ 표마다 분당 상한 — 넘으면 가장 오랜 실행이 1분을 지날 때로
  const since = new Date(now.getTime() - 60_000)
  const [recent] = await query<{ n: number; oldest: Date | null }>(
    `SELECT count(*)::int AS n, min(r.started_at) AS oldest
       FROM automation_run r
       JOIN property pr ON pr.id = r.property_id
      WHERE r.run_kind = 'ai_autofill' AND r.origin = 'automation' AND pr.data_source_id = $1 AND r.started_at > $2`,
    [event.data_source_id, since],
  )
  if (recent !== undefined && recent.n >= AUTOFILL_AUTO_PER_MINUTE && recent.oldest !== null) {
    return { kind: 'defer', at: new Date(recent.oldest.getTime() + 60_000 + 1_000), attempts: event.attempts }
  }

  // ⑤ 채우기 — 켠 사람으로 · 출처 automation · 사람이 쓴 값은 덮어쓰지 않는다
  const clock = () => new Date(Math.max(Date.now(), now.getTime()))
  const outcome = await fillRow(ctx, event.page_id, event.property_id, {
    config: options.config,
    clock,
    signal: NEVER,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    dataSourceId: event.data_source_id,
    origin: 'automation',
    keepHuman: true,
  })
  // ⑥ 기록 — 공급자까지 간 것만
  await recordAutofillRun(ctx, event.page_id, event.property_id, outcome, now, 'automation')

  switch (outcome.kind) {
    case 'filled':
      return { kind: 'ran' }
    case 'skipped':
      return { kind: 'skipped' }
    case 'refused':
      // 켠 사람이 AI 를 부를 수 없다(게스트가 됐다) — 끈다. 꺼짐 · 공급자 없음 · 모델은 버린다(스위치를 켜면 다음 쓰기부터)
      if (outcome.reason === 'forbidden') await disable(event.automation_id, 'no_access')
      return { kind: 'dropped' }
    case 'limit':
      return { kind: 'hold', limit: outcome.limit, until: outcome.resetsAt === null ? new Date(now.getTime() + AUTOFILL_HOLD_FALLBACK_MS) : new Date(outcome.resetsAt) }
    case 'provider': {
      if (!RETRIABLE.has(outcome.failure.reason) || event.attempts >= AUTOFILL_AUTO_RETRIES) return { kind: 'failed' }
      const backoff = Math.min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** event.attempts)
      const wait = Math.max(backoff, Math.min(RETRY_MAX_SECONDS, outcome.failure.retryAfterSeconds ?? 0))
      return { kind: 'defer', at: new Date(now.getTime() + wait * 1000), attempts: event.attempts + 1 }
    }
    case 'stopped':
      return { kind: 'dropped' }
    case 'write_failed':
      return { kind: 'failed' }
    // 맞는 값이 없었다(AF-3) — 응답은 셈에 들었다 · 다시 보내지 않는다(같은 페이지면 같은 답이다 — 다음 고침에서 다시 돈다)
    case 'no_value':
      return { kind: 'failed' }
  }
}

// ── 패널의 상태 ────────────────────────────────────────────────────────

export type AutofillStatus = {
  readonly trigger: AutofillTrigger
  /** 자동 실행이 도는 사람(트리거를 켠 사람) — 수동이면 null. */
  readonly author: { readonly id: string; readonly name: string } | null
  readonly enabled: boolean
  readonly disabledReason: AutofillDisabledReason | null
  /** 다음 실행을 기다리는 행 수 · 가장 이른 때. */
  readonly pending: number
  readonly nextAt: string | null
  /** 마지막 자동 실행(공급자까지 간 것). */
  readonly lastRun: { readonly status: string; readonly at: string; readonly reason: string | null } | null
  /** 한도로 멈췄으면 — 어느 한도 · 언제까지. */
  readonly hold: { readonly limit: AiLimitKind; readonly until: string } | null
}

/**
 * 속성 메뉴의 패널이 보이는 자동 실행의 상태 — 그 표를 볼 수 있는 사람만(아니면 null · 없는 것과 같다). 설정이 없으면 null.
 */
export async function readAutofillStatus(ctx: SessionContext, dataSourceId: string, propertyId: string, now: Date = new Date()): Promise<AutofillStatus | null> {
  return withReadTransaction(async (tx) => {
    const prop = await tx.queryMaybe<{ type: string; config: unknown; container_id: string }>(
      `SELECT pr.type, pr.config, ds.owner_database_id AS container_id
         FROM property pr
         JOIN data_source ds ON ds.id = pr.data_source_id
         JOIN block db ON db.id = ds.owner_database_id
        WHERE pr.id = $1 AND pr.data_source_id = $2 AND pr.deleted_at IS NULL AND db.workspace_id = $3`,
      [propertyId, dataSourceId, ctx.workspaceId],
    )
    if (prop === null || !can(await effectiveCaps(tx, ctx, prop.container_id), 'view')) return null
    const settings = readAutofillConfig(prop.config, prop.type)
    if (settings === null) return null
    const anchor = await tx.queryMaybe<{ id: string; enabled: boolean; disabled_reason: AutofillDisabledReason | null; created_by: string; name: string | null; deleted: boolean | null }>(
      `SELECT a.id, a.enabled, a.disabled_reason, a.created_by, u.name, u.deleted_at IS NOT NULL AS deleted
         FROM automation a LEFT JOIN "user" u ON u.id = a.created_by
        WHERE a.kind = 'ai_autofill' AND a.host_property_id = $1`,
      [propertyId],
    )
    const queue = anchor === null
      ? null
      : await tx.queryOne<{ n: number; next: Date | null }>(
          `SELECT count(*)::int AS n, min(window_end) FILTER (WHERE status = 'collecting') AS next FROM automation_event WHERE automation_id = $1`,
          [anchor.id],
        )
    const last = await tx.queryMaybe<{ status: string; at: Date; error: { reason?: unknown } | null }>(
      `SELECT status, coalesce(finished_at, started_at) AS at, error FROM automation_run
        WHERE property_id = $1 AND run_kind = 'ai_autofill' AND origin = 'automation'
        ORDER BY started_at DESC, id DESC LIMIT 1`,
      [propertyId],
    )
    const hold = await tx.queryMaybe<{ until: Date; limit: AiLimitKind }>(
      `SELECT autofill_hold_until AS until, autofill_hold_limit AS limit FROM workspace_ai_setting
        WHERE workspace_id = $1 AND autofill_hold_until > $2`,
      [ctx.workspaceId, now],
    )
    return {
      trigger: settings.trigger,
      author: anchor === null ? null : { id: anchor.created_by, name: anchor.deleted ? '' : (anchor.name ?? '') },
      enabled: anchor?.enabled ?? false,
      disabledReason: anchor?.disabled_reason ?? null,
      pending: queue?.n ?? 0,
      nextAt: queue?.next?.toISOString() ?? null,
      lastRun: last === null ? null : { status: last.status, at: last.at.toISOString(), reason: typeof last.error?.reason === 'string' ? last.error.reason : null },
      hold: hold === null ? null : { limit: hold.limit, until: hold.until.toISOString() },
    }
  })
}
