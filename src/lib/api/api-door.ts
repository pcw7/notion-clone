/**
 * 개인 토큰으로 들어오는 문들의 공용 부품 — `/v1`(`v1.ts`)과 `/mcp`(`lib/mcp/server.ts`)가 같은 것을 쓴다 (API-1 · MC-1)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ② ④ · [보강 MCP-1] ②
 *
 * 두 문이 같은 차례를 따른다 — 쿠키는 보지 않는다 · `Authorization: Bearer ntn_…` 의 모양을 먼저 거른다 · 발급자는 하나뿐(`resolveSessionContext`
 * — 같은 0단계 게이트) · 토큰마다 요청 제한 · 본문은 상한까지만 읽는다. 두 벌을 만들지 않는다.
 */

import { resolveSessionContext, type SessionContext } from '../auth/session-context.ts'
import { consume, type RateLimitRule } from '../rate-limit.ts'
import { isApiTokenShape } from './token-format.ts'
import { bearerToken, retryAfterSeconds } from './v1-protocol.ts'

/** `Authorization: Bearer` 의 우리 토큰 — 없거나 우리 토큰의 모양이 아니면 null. 쿠키는 보지 않는다(CSRF). */
export function bearerApiToken(request: Request): string | null {
  const token = bearerToken(request.headers.get('authorization'))
  return token === null || !isApiTokenShape(token) ? null : token
}

/**
 * 토큰 → 컨텍스트. 모르는 · 폐기한 · 만료된 토큰과 0단계 게이트가 막은 토큰(내보낸 멤버 · 멈춘 사람 · 지운 워크스페이스 · 지운 계정 · 게스트)은
 * 모두 null — 어느 쪽인지 말하지 않는다.
 */
export async function resolveApiTokenContext(token: string): Promise<SessionContext | null> {
  const resolved = await resolveSessionContext({ apiToken: token })
  return resolved.ok ? resolved.context : null
}

/** 토큰마다의 요청 제한 — 열쇠는 토큰 id(컨텍스트의 sessionId 자리 · 값은 열쇠에 넣지 않는다). 저장소 장애면 연다(`rate-limit.ts` 의 판단). */
export async function consumeTokenRate(
  ctx: SessionContext,
  namespace: string,
  rule: RateLimitRule,
): Promise<{ readonly allowed: true } | { readonly allowed: false; readonly retryAfter: number }> {
  const limit = await consume(namespace, ctx.sessionId, rule)
  return limit.allowed ? { allowed: true } : { allowed: false, retryAfter: retryAfterSeconds(limit.resetSeconds) }
}

/** 본문을 상한까지만 읽는다 — `content-length` 가 넘으면 읽지 않고, 없거나 거짓이면 읽으며 센다. */
export async function readCappedBody(request: Request, max: number): Promise<{ readonly ok: true; readonly bytes: Buffer } | { readonly ok: false }> {
  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > max) return { ok: false }
  if (request.body === null) return { ok: true, bytes: Buffer.alloc(0) }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return { ok: false }
    }
    chunks.push(value)
  }
  return { ok: true, bytes: Buffer.concat(chunks) }
}
