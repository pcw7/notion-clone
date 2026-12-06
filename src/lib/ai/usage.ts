/**
 * AI 게이트 · 원장 · 스위치 · 보충 — AI-1 (F-10-12 · F-10-25 · CLAUDE.md 절대 제약 2)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ③ ④ ⑤ ⑦ · 마이그레이션 0146
 *
 * **호출 전에 · 한 트랜잭션에서 예약한다**(`reserveAiResponse`) — 스위치 → 그 사람(게스트 아님 · 로그인 세션) · 그 맥락(페이지를 볼 수
 * 있는가 · 고치기(AI-3) · AI 블록(AI-5) · 자동 채우기(AF-1)면 고칠 수 있는가) → 앱 전체 하루 → 6시간 창 → 월 → 체험 → 보충. 모자라면 거부한다(`ai_limit_reached` + 어느 한도 · 언제 풀리는지 — 셈은
 * `quota.ts`). 통과하면 `ai_usage` 를 `reserved` 로 넣는 것이 곧 셈이다.
 *
 *   · 잠금의 차례는 늘 같다 — 워크스페이스의 AI 줄(`workspace_ai_setting`) → 그날의 전체 카운터(`ai_daily_usage`). 같은 워크스페이스의
 *     예약은 첫 잠금에서 줄을 서므로 같은 잔량을 두 번 쓰지 못하고, 다른 워크스페이스끼리는 하루 카운터에서 줄을 선다
 *   · 끝(`finishAiResponse`)은 예약만 바꾼다 — `completed`(토큰 기록) · `stopped`(셈에 든다) · `failed`(셈에서 빠진다 · 그 예약의 날의
 *     전체 카운터를 하나 돌려준다). 두 번 끝내지 않는다(이미 끝난 줄은 그대로)
 *   · 끝나지 않은 `reserved` 도 센다 — 서버가 도중에 죽으면 그 응답은 쓴 것으로 남는다(닫힌 쪽으로 실패한다)
 *   · **자동 충전 · 초과 과금 · 나중 청구는 없다** — 보충은 운영자 명령(`grantAiResponses` · `npm run ai:grant`)으로만 들어온다
 *
 * 게스트는 AI 를 쓰지 않는다(노션도 AI 는 멤버의 것이다 — 워크스페이스의 몫을 받은 페이지 하나의 손님이 쓰지 않게). 위임(자동화) · API
 * 토큰 컨텍스트도 아니다 — AI 는 앱 화면에서만 부른다. **예외 하나**: AI 자동 채우기의 자동 트리거(AF-2)는 켠 사람의 위임(`ai_autofill`
 * automation)으로 기능 `autofill` 만 예약한다(`canCallAi` — 정본 [보강 AF-0] ③ · [AF-2]). 같은 게이트 · 같은 한도를 지난다.
 */

import { randomUUID } from 'node:crypto'

import { recordForContextIn } from '../audit/audit.ts'
import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { aiProviderHost, type AiConfig } from './config.ts'
import { pickModel } from './models.ts'
import {
  aiQuotaView,
  decideAiQuota,
  utcDayOf,
  utcMonthStart,
  windowStart,
  type AiCounts,
  type AiFeature,
  type AiGrantLeft,
  type AiLimitKind,
  type AiLimits,
  type AiQuota,
  type AiQuotaView,
} from './quota.ts'
import type { TokenUsage } from './sse.ts'

type Reader = Pick<Tx, 'query' | 'queryMaybe'>

// ── 누가 ──────────────────────────────────────────────────────────────

/** 이 워크스페이스에서 AI 를 부를 수 있는 사람인가 — 게스트가 아니고 로그인 세션이다(머리말). */
export function canUseAi(ctx: SessionContext): boolean {
  return ctx.role !== 'guest' && isLoginSession(ctx)
}

/**
 * 이 기능의 응답을 예약할 수 있는가 — 게이트(`reserveAiResponse`)의 사람 판정. 로그인 세션은 `canUseAi` 그대로. 위임은 **AI 자동 채우기의
 * 자동 트리거**(`delegation.kind = 'ai_autofill'`)가 기능 `autofill` 을 부를 때만(AF-2) — DB automation 의 위임 · API 토큰은 여전히 아니다.
 * 게스트는 어느 길로도 아니다(켠 사람이 게스트가 됐으면 거부 — 워커가 트리거를 끈다).
 */
export function canCallAi(ctx: SessionContext, feature: AiFeature): boolean {
  if (canUseAi(ctx)) return true
  return ctx.role !== 'guest' && feature === 'autofill' && ctx.apiToken === undefined && ctx.delegation?.kind === 'ai_autofill'
}

/** 스위치를 바꿀 수 있는가 — 소유자 · 로그인 세션(정본 ⑤). */
export function canManageAi(ctx: SessionContext): boolean {
  return ctx.role === 'owner' && isLoginSession(ctx)
}

/** 설정의 AI 절을 보는가 — 게스트가 아닌 사람(쓴 양 · 공급자 · 스위치의 상태). 바꾸는 것은 `canManageAi`. */
export function canSeeAiSettings(ctx: Pick<SessionContext, 'role'>): boolean {
  return ctx.role !== 'guest'
}

// ── 읽기 ──────────────────────────────────────────────────────────────

async function aiEnabledIn(db: Reader, workspaceId: string): Promise<boolean> {
  return (await db.queryMaybe<{ enabled: boolean }>(`SELECT enabled FROM workspace_ai_setting WHERE workspace_id = $1`, [workspaceId]))?.enabled ?? false
}

async function aiLimitsIn(db: Reader, workspaceId: string): Promise<AiLimits> {
  return {
    trial: await entitlement(workspaceId, 'ai.trial_responses', db),
    monthly: await entitlement(workspaceId, 'ai.monthly_responses', db),
    window: await entitlement(workspaceId, 'ai.window_responses', db),
  }
}

/** 몫마다 쓴 양 — 실패는 세지 않는다 · 끝나지 않은 예약은 센다. */
async function aiCountsIn(db: Reader, workspaceId: string, now: Date): Promise<AiCounts> {
  const row = await db.queryMaybe<{ trial: string; month: string }>(
    `SELECT count(*) FILTER (WHERE quota = 'trial') AS trial,
            count(*) FILTER (WHERE quota = 'plan' AND created_at >= $2) AS month
       FROM ai_usage
      WHERE workspace_id = $1 AND status <> 'failed'`,
    [workspaceId, utcMonthStart(now)],
  )
  const times = await db.query<{ created_at: Date }>(
    `SELECT created_at FROM ai_usage
      WHERE workspace_id = $1 AND status <> 'failed' AND quota = 'plan' AND created_at > $2
      ORDER BY created_at, id`,
    [workspaceId, windowStart(now)],
  )
  return { trial: Number(row?.trial ?? 0), month: Number(row?.month ?? 0), windowTimes: times.map((r) => r.created_at) }
}

/** 만료 전이고 남은 것이 있는 보충 — 남은 수는 줄 수 - 그 보충에서 센 것. */
async function aiGrantsIn(db: Reader, workspaceId: string, now: Date): Promise<AiGrantLeft[]> {
  const rows = await db.query<{ id: string; remaining: number; granted_at: Date; expires_at: Date | null }>(
    `SELECT g.id, (g.responses - count(u.id))::int AS remaining, g.granted_at, g.expires_at
       FROM ai_grant g
       LEFT JOIN ai_usage u ON u.grant_id = g.id AND u.status <> 'failed'
      WHERE g.workspace_id = $1 AND (g.expires_at IS NULL OR g.expires_at > $2)
      GROUP BY g.id
     HAVING g.responses - count(u.id) > 0`,
    [workspaceId, now],
  )
  return rows.map((r) => ({ id: r.id, left: r.remaining, grantedAt: r.granted_at, expiresAt: r.expires_at }))
}

/** 지금의 쓴 양 · 남은 양 — 응답의 끝 사건과 설정 화면. */
export async function aiQuotaViewFor(workspaceId: string, now: Date = new Date()): Promise<AiQuotaView> {
  return withReadTransaction(async (tx) =>
    aiQuotaView(now, await aiLimitsIn(tx, workspaceId), await aiCountsIn(tx, workspaceId, now), await aiGrantsIn(tx, workspaceId, now)),
  )
}

/**
 * 편집기의 AI 입구(AI-2) — 빈 줄의 안내 · 스페이스는 `ready` 일 때만, `/ai` 는 늘 열리고 다른 상태면 까닭을 말한다. 화면 표시용이다 — 판정은
 * 부를 때 게이트(`reserveAiResponse`)가 다시 한다.
 */
export type AiEntryState = 'ready' | 'disabled' | 'unavailable' | 'forbidden'
export type AiEntry = { readonly state: AiEntryState; readonly canManage: boolean }

export async function aiEntryFor(ctx: SessionContext, config: AiConfig | null): Promise<AiEntry> {
  const canManage = canManageAi(ctx)
  if (config === null) return { state: 'unavailable', canManage }
  if (!canUseAi(ctx)) return { state: 'forbidden', canManage }
  const enabled = await withReadTransaction((tx) => aiEnabledIn(tx, ctx.workspaceId))
  return { state: enabled ? 'ready' : 'disabled', canManage }
}

export type AiSettingsSummary = {
  readonly enabled: boolean
  /** 스위치를 바꿀 수 있는가(소유자). */
  readonly canManage: boolean
  /** 운영자가 공급자를 설정했는가(주소 · 키 · 모델). */
  readonly available: boolean
  /** 글이 보내지는 곳 — 주소의 host. 설정이 없으면 null. */
  readonly providerHost: string | null
  readonly model: string | null
  readonly quota: AiQuotaView
}

/** 설정 → AI 절 — 게스트면 null(절이 서지 않는다). */
export async function aiSettingsSummary(
  ctx: SessionContext,
  options: { readonly config: AiConfig | null; readonly now?: Date },
): Promise<AiSettingsSummary | null> {
  if (!canSeeAiSettings(ctx)) return null
  const now = options.now ?? new Date()
  const ws = ctx.workspaceId
  return withReadTransaction(async (tx) => ({
    enabled: await aiEnabledIn(tx, ws),
    canManage: canManageAi(ctx),
    available: options.config !== null,
    providerHost: options.config === null ? null : aiProviderHost(options.config),
    model: options.config?.model ?? null,
    quota: aiQuotaView(now, await aiLimitsIn(tx, ws), await aiCountsIn(tx, ws, now), await aiGrantsIn(tx, ws, now)),
  }))
}

// ── 게이트 ────────────────────────────────────────────────────────────

export type AiReservation = {
  readonly id: string
  readonly workspaceId: string
  readonly quota: AiQuota
  readonly grantId: string | null
  /** 이 응답에 부를 모델(AI-7) — 원장 `ai_usage.model` 과 같다. 공급자에는 이것을 보낸다. 그림 턴(FI-3)이면 그림을 읽는 모델. */
  readonly model: string
  /** 허용 목록으로 고른 모델(AI-7 — 대화가 남기는 것) — 그림 턴(FI-3)이 아니면 `model` 과 같다. */
  readonly picked: string
}

export type AiGateRefusal =
  | { readonly ok: false; readonly reason: 'ai_unavailable' | 'ai_disabled' | 'forbidden' | 'not_found' | 'cannot_edit' | 'model_not_allowed' }
  | { readonly ok: false; readonly reason: 'ai_limit_reached'; readonly limit: AiLimitKind; readonly resetsAt: string | null }

export type AiReserveResult = { readonly ok: true; readonly reservation: AiReservation } | AiGateRefusal

export type AiPeek = { readonly ok: true } | { readonly ok: false; readonly limit: AiLimitKind; readonly resetsAt: string | null }

/**
 * 지금 응답 하나를 더 예약할 수 있는가 — **아무것도 쓰지 않고** 같은 판정(`decideAiQuota` — 앱 전체 하루 · 창 · 월 · 체험 · 보충)만 본다. 조사(RS-1)가 응답
 * 둘을 쓰므로, 첫 응답을 예약한 **직후** 이것으로 "하나 더" 가 되는지 보고 모자라면 공급자를 하나도 부르지 않고 한도 오류로 닫는다(fail-closed — 두 번째
 * 예약이 경합으로 실패해도 거기서 멈춘다 · 이것은 시작 전에 막는 그물일 뿐 진짜 게이트는 여전히 `reserveAiResponse`).
 */
export async function peekAiLimit(workspaceId: string, options: { readonly config: AiConfig; readonly now?: Date }): Promise<AiPeek> {
  const now = options.now ?? new Date()
  return withReadTransaction(async (tx) => {
    const daily = await tx.queryMaybe<{ responses: number }>(`SELECT responses FROM ai_daily_usage WHERE day = $1::date`, [utcDayOf(now)])
    const decision = decideAiQuota(
      now,
      await aiLimitsIn(tx, workspaceId),
      await aiCountsIn(tx, workspaceId, now),
      await aiGrantsIn(tx, workspaceId, now),
      { used: daily?.responses ?? 0, cap: options.config.dailyCap },
    )
    return decision.ok ? { ok: true } : { ok: false, limit: decision.limit, resetsAt: decision.resetsAt?.toISOString() ?? null }
  })
}

/**
 * 응답 하나를 예약한다 — 공급자를 부르기 **전에**. 거부면 아무것도 쓰지 않는다.
 *
 * 모델(AI-7 · 정본 ⑫) — `input.model` 이 없거나 null 이면 워크스페이스 기본(편집기의 기능 · 채팅의 자동). 글이면 허용(자동 ∪ 소유자가
 * 더한 것) 안이어야 한다 — 밖이면 `model_not_allowed`(예약 없음). `modelFallback` 이면 밖일 때 기본으로(회수된 대화의 모델).
 *
 * 그림 턴(FI-3 · `vision`) — 고른 모델은 위대로 본다(허용 밖이면 거부 · 대화가 남기는 것은 `picked`) · 부르고 원장에 적는 모델은 그림을 읽는
 * 모델(`AI_VISION_MODEL` — 운영자가 정한 것이라 자동처럼 허용 목록 밖이어도 된다). 그 모델이 없으면 `ai_unavailable`(예약 없음 — 닫힌 쪽 ·
 * 부르는 쪽(`chat-http`)이 예약 전에 `vision_unavailable` 로 먼저 거부한다 — 여기는 마지막 그물이다). 응답 하나 = 예약 하나는 그대로다.
 *
 * @param options.config 공급자 설정(없으면 `ai_unavailable`) — 하루 상한 · 자동 모델(`AI_MODEL`)을 여기서 읽는다
 * @param options.now 지금(시험이 시각을 정한다) — 창 · 달 · 날의 경계가 이것을 본다
 */
export async function reserveAiResponse(
  ctx: SessionContext,
  input: {
    readonly feature: AiFeature
    readonly pageId?: string | null
    readonly model?: string | null
    readonly modelFallback?: boolean
    readonly vision?: boolean
  },
  options: { readonly config: AiConfig | null; readonly now?: Date },
): Promise<AiReserveResult> {
  const config = options.config
  if (config === null) return { ok: false, reason: 'ai_unavailable' }
  if (input.vision === true && config.visionModel === null) return { ok: false, reason: 'ai_unavailable' }
  const now = options.now ?? new Date()
  const pageId = input.pageId ?? null
  if (pageId !== null && !isUuid(pageId)) return { ok: false, reason: 'not_found' }

  return withCommandTransaction(async (tx): Promise<AiReserveResult> => {
    // ① 스위치 — 이 줄을 잠가 이 워크스페이스의 예약을 줄 세운다(줄이 없으면 꺼짐 — 꺼진 곳은 셀 것도 없다)
    const setting = await tx.queryMaybe<{ enabled: boolean; allowed_models: string[]; default_model: string | null }>(
      `SELECT enabled, allowed_models, default_model FROM workspace_ai_setting WHERE workspace_id = $1 FOR UPDATE`,
      [ctx.workspaceId],
    )
    if (setting === null || !setting.enabled) return { ok: false, reason: 'ai_disabled' }

    // ② 그 사람(자동 채우기의 위임은 `autofill` 만 — AF-2) · 그 모델(AI-7) · 그 맥락(볼 수 있는 페이지만 — 볼 수 없으면 없는 것과 같다)
    if (!canCallAi(ctx, input.feature)) return { ok: false, reason: 'forbidden' }
    const pick = pickModel(config.model, { allowed: setting.allowed_models, defaultModel: setting.default_model }, input.model ?? null, input.modelFallback === true)
    if (!pick.ok) return { ok: false, reason: 'model_not_allowed' }
    const caps = pageId === null ? null : await effectiveCaps(tx, ctx, pageId)
    if (caps !== null && !can(caps, 'view')) return { ok: false, reason: 'not_found' }
    // 고치기(AI-3) · AI 블록(AI-5) · 자동 채우기(AF-1 — 그 행 페이지의 칸) — 답이 그 페이지에 든다: 살아 있는 페이지 · 고칠 수 있다
    // (`edit_content`) · 잠기지 않았다. 보기 · 코멘트 · 제안만 쓸 수 있는 사람은 거부한다(`cannot_edit` — 협업 연결의 `edit` 판정 · 셀 쓰기의
    // 행 판정 · 행 잠금과 같다)
    if (input.feature === 'edit' || input.feature === 'block' || input.feature === 'autofill') {
      if (pageId === null || caps === null) return { ok: false, reason: 'not_found' }
      const live = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
        [pageId, ctx.workspaceId],
      )
      if (live === null) return { ok: false, reason: 'not_found' }
      if (!can(caps, 'edit_content') || (await isLocked(tx, pageId))) return { ok: false, reason: 'cannot_edit' }
    }

    // ③ 앱 전체의 그날 — 줄을 만들고 잠근다(워크스페이스 줄 다음 — 늘 같은 차례)
    const day = utcDayOf(now)
    await tx.query(`INSERT INTO ai_daily_usage (day, responses) VALUES ($1::date, 0) ON CONFLICT (day) DO NOTHING`, [day])
    const daily = await tx.queryOne<{ responses: number }>(`SELECT responses FROM ai_daily_usage WHERE day = $1::date FOR UPDATE`, [day])

    // ④ 창 · 월 · 체험 · 보충 — 이 트랜잭션의 한 시점에서
    const decision = decideAiQuota(
      now,
      await aiLimitsIn(tx, ctx.workspaceId),
      await aiCountsIn(tx, ctx.workspaceId, now),
      await aiGrantsIn(tx, ctx.workspaceId, now),
      { used: daily.responses, cap: config.dailyCap },
    )
    if (!decision.ok) {
      return { ok: false, reason: 'ai_limit_reached', limit: decision.limit, resetsAt: decision.resetsAt?.toISOString() ?? null }
    }

    // ⑤ 넣는 것이 곧 셈이다 — 그림 턴(FI-3)이면 원장의 모델은 실제로 부르는 그림을 읽는 모델
    const id = randomUUID()
    const grantId = decision.quota === 'grant' ? decision.grantId : null
    const called = input.vision === true && config.visionModel !== null ? config.visionModel : pick.model
    await tx.query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, grant_id, model, page_id, created_at)
       VALUES ($1, $2, $3, $4, 'reserved', $5, $6, $7, $8, $9)`,
      [id, ctx.workspaceId, ctx.userId, input.feature, decision.quota, grantId, called, pageId, now],
    )
    await tx.query(`UPDATE ai_daily_usage SET responses = responses + 1 WHERE day = $1::date`, [day])
    return { ok: true, reservation: { id, workspaceId: ctx.workspaceId, quota: decision.quota, grantId, model: called, picked: pick.model } }
  })
}

export type AiOutcome = 'completed' | 'stopped' | 'failed'

const tokens = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? Math.min(n, 2_000_000_000) : null)

/**
 * 예약을 닫는다 — 예약인 줄만 바꾼다(두 번 닫지 않는다 · 닫았으면 true). `failed` 면 그 예약의 날(UTC)의 전체 카운터를 하나 돌려준다.
 */
export async function finishAiResponse(reservationId: string, outcome: AiOutcome, usage: TokenUsage | null, now: Date = new Date()): Promise<boolean> {
  return withTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ created_at: Date }>(
      `UPDATE ai_usage
          SET status = $2, input_tokens = $3, output_tokens = $4, finished_at = GREATEST($5::timestamptz, created_at)
        WHERE id = $1 AND status = 'reserved'
        RETURNING created_at`,
      [reservationId, outcome, tokens(usage?.inputTokens), tokens(usage?.outputTokens), now],
    )
    if (row === null) return false
    if (outcome === 'failed') {
      await tx.query(
        `UPDATE ai_daily_usage SET responses = responses - 1
          WHERE day = ($1::timestamptz AT TIME ZONE 'UTC')::date AND responses > 0`,
        [row.created_at],
      )
    }
    return true
  })
}

// ── 스위치 ────────────────────────────────────────────────────────────

export type AiSwitchResult =
  | { readonly ok: true; readonly value: { readonly enabled: boolean } }
  | { readonly ok: false; readonly reason: 'forbidden' | 'invalid_value' }

/** 스위치를 켜고 끈다 — 소유자만 · 바뀌었을 때만 감사(`workspace.setting_changed` · 키 `ai.enabled`). */
export async function setAiEnabled(ctx: SessionContext, raw: unknown): Promise<AiSwitchResult> {
  if (!canManageAi(ctx)) return { ok: false, reason: 'forbidden' }
  if (typeof raw !== 'boolean') return { ok: false, reason: 'invalid_value' }
  return withCommandTransaction(async (tx): Promise<AiSwitchResult> => {
    // 워크스페이스를 줄 세운다 — 처음 켜는 두 요청이 함께 "줄 없음" 을 읽고 감사를 두 번 쓰지 않게
    await tx.query(`SELECT 1 FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    const before = await aiEnabledIn(tx, ctx.workspaceId)
    if (before === raw) return { ok: true, value: { enabled: raw } }
    await tx.query(
      `INSERT INTO workspace_ai_setting (workspace_id, enabled, changed_by, changed_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (workspace_id) DO UPDATE SET enabled = EXCLUDED.enabled, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at`,
      [ctx.workspaceId, raw, ctx.userId],
    )
    await recordForContextIn(tx, ctx, 'workspace.setting_changed', {
      target: { type: 'setting', id: 'ai.enabled' },
      setting: { key: 'ai.enabled', before, after: raw },
    })
    return { ok: true, value: { enabled: raw } }
  })
}

// ── 운영자 보충 ───────────────────────────────────────────────────────

export const AI_GRANT_MAX = 1_000_000
export const AI_GRANT_MAX_DAYS = 3650
export const AI_GRANT_DEFAULT_REASON = '운영자 보충'

export type AiGrantResult =
  | { readonly ok: true; readonly value: { readonly grantId: string; readonly expiresAt: string | null; readonly balance: number } }
  | { readonly ok: false; readonly reason: 'not_found' | 'invalid_responses' | 'invalid_days' | 'invalid_reason' }

const wholeIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : v
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null
}

/**
 * 보충을 준다 — 운영자 명령(`npm run ai:grant` · 서버 셸에서만 · HTTP 로 열지 않는다). 요금제 몫을 다 쓴 뒤에 쓴다. 결제는 없다.
 * 같은 것을 두 번 부르면 두 번 준다(멱등이 아니다 — 명령이 남은 수를 찍는다).
 *
 * @returns 만든 보충 · 만료 전 보충의 남은 수 합(`balance`)
 */
export async function grantAiResponses(
  workspaceId: string,
  input: { readonly responses: unknown; readonly days?: unknown; readonly reason?: unknown; readonly now?: Date },
): Promise<AiGrantResult> {
  if (!isUuid(workspaceId)) return { ok: false, reason: 'not_found' }
  const responses = wholeIn(input.responses, 1, AI_GRANT_MAX)
  if (responses === null) return { ok: false, reason: 'invalid_responses' }
  const days = input.days === undefined || input.days === null ? null : wholeIn(input.days, 1, AI_GRANT_MAX_DAYS)
  if (input.days !== undefined && input.days !== null && days === null) return { ok: false, reason: 'invalid_days' }
  const reason = input.reason === undefined || input.reason === null ? AI_GRANT_DEFAULT_REASON : typeof input.reason === 'string' ? input.reason.trim() : ''
  if (reason.length < 1 || reason.length > 200) return { ok: false, reason: 'invalid_reason' }
  const now = input.now ?? new Date()
  const expiresAt = days === null ? null : new Date(now.getTime() + days * 24 * 60 * 60 * 1000)

  return withCommandTransaction(async (tx): Promise<AiGrantResult> => {
    const ws = await tx.queryMaybe<{ id: string }>(`SELECT id FROM workspace WHERE id = $1 AND deleted_at IS NULL`, [workspaceId])
    if (ws === null) return { ok: false, reason: 'not_found' }
    const grantId = randomUUID()
    await tx.query(
      `INSERT INTO ai_grant (id, workspace_id, responses, reason, granted_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [grantId, workspaceId, responses, reason, now, expiresAt],
    )
    // 보충이 들어왔다 — 한도로 멈춘 자동 채우기의 큐를 푼다(AF-2 · 다음 판에 게이트가 다시 본다)
    await tx.query(`UPDATE workspace_ai_setting SET autofill_hold_until = NULL, autofill_hold_limit = NULL WHERE workspace_id = $1`, [workspaceId])
    const balance = (await aiGrantsIn(tx, workspaceId, now)).reduce((sum, g) => sum + g.left, 0)
    return { ok: true, value: { grantId, expiresAt: expiresAt?.toISOString() ?? null, balance } }
  })
}
