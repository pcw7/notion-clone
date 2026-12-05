/**
 * AI 로 데이터베이스 만들기의 HTTP — 제안 · 적용 · 버리기 (76번 트랙 BA-1 · F-10-15)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1] ⑤
 *
 *   POST /api/workspaces/{id}/ai/build                      `{ prompt }` → 200 `{ ok, run, usage, remaining, quota }` — 만들지 않는다(제안)
 *   POST /api/workspaces/{id}/ai/build/{runId}/apply        `{ spec?, teamspaceId?, privateTop? }` → 201(만들었다) · 200(이미 만든 것 — 멱등) `{ ok, runId, databaseId, created, dropped }`
 *   POST /api/workspaces/{id}/ai/build/{runId}/discard      `{}` → 200 `{ ok }`
 *   POST /api/workspaces/{id}/ai/build/extend               `{ databaseId, prompt }` → 200 `{ ok, run(kind extend), usage, remaining, quota }` — 있는 데이터베이스에 더할 것을 제안(BA-3 ·
 *        바꾸지 않는다 · 구조를 못 고치면 예약 없이 403/404 · 더할 것이 없으면 422 `nothing_to_add` + `dropped`). 적용 · 버리기는 위 두 길이 run 의 종류를 보고 가른다 —
 *        더하기의 적용은 `{ ok, runId, databaseId, created, added: { properties, views }, dropped }`(본문은 `{ spec? }` · 이름 · 아이콘이 있으면 422 `invalid_input`).
 *
 * 로그인 세션만이다(토큰 · 위임 · 게스트는 403 `forbidden` — `canCallAi`). 실패는 기존 AI 라우트의 꼴(`{ ok: false, error }`)이다: 한도 429
 * `ai_limit_reached` + `limit` · `resetsAt`(`Retry-After` 도) · 공급자 없음 503 `ai_unavailable` · 꺼짐 403 `ai_disabled` · 공급자가 바쁨 503 `ai_busy` +
 * `retryAfter` · 그 밖의 공급자 실패 502 `ai_provider_failed` + `reason`. 이 기능만의 것: 답이 구조가 아님 422 `unparseable` · 사람이 멈춤 409 `stopped` ·
 * 버린 제안 409 `discarded` · 적용한 제안을 버림 409 `already_applied` · 적용 중 거부 422 `build_failed`(전부 되돌렸다 — `detail`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { applyBuild, applyExtend, discardBuild, proposeBuild, proposeExtend, readBuildRun, type BuildOptions, type ExtendProposeResult, type ProposeResult } from './build.ts'
import { readAiConfig } from './config.ts'
import { aiFailureStatus, aiProviderFailureStatus } from './request.ts'
import { aiQuotaViewFor } from './usage.ts'

const STATUS: Readonly<Record<string, number>> = {
  unparseable: 422,
  nothing_to_add: 422,
  stopped: 409,
  discarded: 409,
  already_applied: 409,
  build_failed: 422,
}
const statusOf = (error: string): number => STATUS[error] ?? aiFailureStatus(error)
const refuse = (error: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  Response.json({ ok: false, error, ...extra }, { status: statusOf(error), ...(headers === undefined ? {} : { headers }) })

const bodyOf = (raw: unknown): Record<string, unknown> => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {})

/** 제안 — 설명을 받아 구조를 낸다(만들지 않는다). */
export async function buildProposeResponse(ctx: SessionContext, raw: unknown, signal: AbortSignal, options: BuildOptions = {}): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  const result = await proposeBuild(ctx, { prompt: bodyOf(raw).prompt }, { ...options, config, signal })
  return proposeResponse(ctx, result, clock)
}

/** 더하기 제안(BA-3) — `{ databaseId, prompt }`. 만들기와 같은 꼴 · 같은 실패 코드 + `not_found`(404) · `nothing_to_add`(422 · `dropped`). */
export async function buildExtendProposeResponse(ctx: SessionContext, raw: unknown, signal: AbortSignal, options: BuildOptions = {}): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  const body = bodyOf(raw)
  const result = await proposeExtend(ctx, { databaseId: body.databaseId, prompt: body.prompt }, { ...options, config, signal })
  return proposeResponse(ctx, result, clock)
}

async function proposeResponse(ctx: SessionContext, result: ProposeResult | ExtendProposeResult, clock: () => Date): Promise<Response> {
  if (result.ok) {
    const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
    return Response.json({ ok: true, run: result.run, usage: result.usage, remaining: result.remaining, quota })
  }
  switch (result.error) {
    case 'nothing_to_add':
      return refuse('nothing_to_add', { dropped: 'dropped' in result ? result.dropped : [] })
    case 'ai_limit_reached': {
      const retryAfter = result.resetsAt === null ? null : Math.max(1, Math.ceil((Date.parse(result.resetsAt) - clock().getTime()) / 1000))
      return refuse('ai_limit_reached', { limit: result.limit, resetsAt: result.resetsAt }, retryAfter === null ? undefined : { 'retry-after': String(retryAfter) })
    }
    case 'ai_busy':
    case 'ai_provider_failed':
      return Response.json(
        result.error === 'ai_busy' ? { ok: false, error: result.error, retryAfter: result.retryAfter } : { ok: false, error: result.error, reason: result.reason },
        { status: aiProviderFailureStatus(result.reason), headers: result.retryAfter === null ? undefined : { 'retry-after': String(result.retryAfter) } },
      )
    default:
      return refuse(result.error)
  }
}

/** 적용 — 만든다(멱등). */
export async function buildApplyResponse(ctx: SessionContext, runId: string, raw: unknown): Promise<Response> {
  const body = bodyOf(raw)
  // 더하기 제안이면 더하기로(BA-3 — 본문 꼴은 같다 `{ spec }`)
  if ((await readBuildRun(ctx, runId))?.kind === 'extend') {
    const extended = await applyExtend(ctx, { runId, ...('spec' in body ? { spec: body.spec } : {}) })
    if (!extended.ok) return refuse(extended.reason, extended.detail === undefined ? {} : { detail: extended.detail })
    const { runId: id, databaseId, created, added, dropped } = extended.value
    return Response.json({ ok: true, runId: id, databaseId, created, added, dropped }, { status: created ? 201 : 200 })
  }
  const result = await applyBuild(ctx, {
    runId,
    ...('spec' in body ? { spec: body.spec } : {}),
    teamspaceId: typeof body.teamspaceId === 'string' ? body.teamspaceId : null,
    privateTop: body.privateTop === true,
  })
  if (!result.ok) return refuse(result.reason, result.detail === undefined ? {} : { detail: result.detail })
  const { runId: id, databaseId, created, dropped } = result.value
  return Response.json({ ok: true, runId: id, databaseId, created, dropped }, { status: created ? 201 : 200 })
}

/** 버리기. */
export async function buildDiscardResponse(ctx: SessionContext, runId: string): Promise<Response> {
  const result = await discardBuild(ctx, { runId })
  return result.ok ? Response.json({ ok: true }) : refuse(result.reason)
}
