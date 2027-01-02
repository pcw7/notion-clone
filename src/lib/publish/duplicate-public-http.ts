/**
 * 공개 페이지 복제 라우트의 몸 (DU-1) — 속도 제한 → 몸체 → 명령 → HTTP. 세션은 라우트가 얻는다(개인 토큰은 닿지 않는다).
 *
 *   201 `{ pageId, isDatabase, pages, rows, truncatedDatabases, skippedDatabases, skippedFiles }`
 *   400 invalid_input · 403 not_allowed · forbidden · 404 not_found · 410 expired · 413 too_large · 429 rate_limited
 */

import type { SessionContext } from '../auth/session-context.ts'
import { consume } from '../rate-limit.ts'
import { duplicatePublicPage, type DuplicatePublicFailure } from './duplicate-public.ts'
import type { Unlocks } from './public-unlock.ts'

/** 사람마다 1시간에 20번 — 거부된 요청도 센다(토큰을 맞춰 보는 길이 되지 않게). */
export const DUPLICATE_PUBLIC_RULE = { limit: 20, windowSeconds: 60 * 60 } as const

const STATUS: Readonly<Record<DuplicatePublicFailure, number>> = {
  not_found: 404,
  expired: 410,
  not_allowed: 403,
  forbidden: 403,
  too_large: 413,
}

export async function duplicatePublicResponse(ctx: SessionContext, request: Request, unlocks: Unlocks): Promise<Response> {
  const rate = await consume('public-duplicate', ctx.userId, DUPLICATE_PUBLIC_RULE)
  if (!rate.allowed) return Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'retry-after': String(rate.resetSeconds) } })

  const body = (await request.json().catch(() => null)) as { token?: unknown; pageId?: unknown } | null
  if (typeof body?.token !== 'string' || (body.pageId !== undefined && typeof body.pageId !== 'string')) {
    return Response.json({ error: 'invalid_input' }, { status: 400 })
  }
  const result = await duplicatePublicPage(ctx, { token: body.token, unlocks, ...(body.pageId === undefined ? {} : { pageId: body.pageId }) })
  return result.ok ? Response.json(result.value, { status: 201 }) : Response.json({ error: result.reason }, { status: STATUS[result.reason] })
}
