/**
 * 암호로 공개 링크를 연다 — 시도 제한과 함께 (UL-1 · F-06-07 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 UL-1]
 *
 * 차례: ① 그 토큰이 **지금 잠긴 링크**인가 — 공개 경로와 같은 판정(`resolvePublicPageIn`)에게 묻는다. 아니면(없음 · 해제 · 정책 · 휴지통 ·
 * 만료 · 암호 없음) `pass` — 아무것도 세지 않고 돌아간다(있는지 알려 주지 않는다) ② **해시를 계산하기 전에** 세고, 통과하면 실패 한 줄을 먼저
 * 적는다(argon2 는 비싸다 — 한꺼번에 퍼부어도 계산은 상한만큼만) ③ 견준다. 맞으면 그 줄을 지우고 연 표시를 준다.
 *
 * `SessionContext` 가 없다. 암호 · 쿠키 값 · IP 원문은 남기지 않는다.
 */

import { createHmac } from 'node:crypto'

import { verifyPassword } from '../auth/password-hash.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { isLinkPassword } from './link-password.ts'
import { resolvePublicPageIn } from './public-access.ts'
import { issueUnlock, NO_UNLOCK } from './public-unlock.ts'

/** 시도를 세는 창(분). */
export const UNLOCK_WINDOW_MINUTES = 15
/** 창 안에서 같은 방문자가 틀릴 수 있는 수. */
export const UNLOCK_VISITOR_LIMIT = 10
/** 창 안에서 한 링크가 모두 합쳐 틀릴 수 있는 수. */
export const UNLOCK_LINK_LIMIT = 200

export type UnlockVisitor = { readonly ip: string | null; readonly userAgent: string | null }

export type UnlockOutcome =
  /** 맞았다 — 쿠키에 넣을 값. */
  | { readonly result: 'opened'; readonly value: string }
  /** 열 것이 없다(있는지 말하지 않는다) — 그냥 돌아간다. */
  | { readonly result: 'pass' }
  | { readonly result: 'wrong' }
  /** 너무 자주 틀렸다 — 맞는 암호여도 열지 않는다. */
  | { readonly result: 'wait' }

/**
 * 방문자의 지문 — `AUTH_SECRET` 키의 HMAC(신고의 방법 · `reporterHashOf`). IP 를 알면 IP 로만 센다(UA 를 바꿔 빠져나가지 못하게). 프록시를 믿지
 * 않는 배포는 IP 가 없다 — 그때는 UA 로 가른다(링크마다의 상한이 지킨다).
 */
export function unlockVisitorOf(visitor: UnlockVisitor): string {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 설정되지 않았습니다. .env.example 참조.')
  const who = visitor.ip !== null ? `ip:${visitor.ip}` : `ua:${visitor.userAgent ?? ''}`
  return createHmac('sha256', secret).update(`unlock:${who}`).digest('hex')
}

export async function unlockPublicLink(token: string, password: unknown, visitor: UnlockVisitor): Promise<UnlockOutcome> {
  const link = await withReadTransaction(async (tx) => {
    const access = await resolvePublicPageIn(tx, token, NO_UNLOCK)
    if (access.ok || access.reason !== 'locked') return null
    return tx.queryOne<{ node_id: string; password_hash: string }>(`SELECT node_id, password_hash FROM public_link WHERE token = $1`, [token])
  })
  if (link === null) return { result: 'pass' }

  const who = unlockVisitorOf(visitor)
  // 세기와 적기를 링크마다 줄 세운다 — 한꺼번에 온 요청이 같은 수를 보고 모두 지나가지 않게
  const attempt = await withTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('public-unlock:' || $1::text, 0))`, [link.node_id])
    const count = await tx.queryOne<{ mine: number; total: number }>(
      `SELECT count(*) FILTER (WHERE visitor = $2)::int AS mine, count(*)::int AS total
         FROM public_unlock_failure
        WHERE node_id = $1 AND at > clock_timestamp() - make_interval(mins => $3::int)`,
      [link.node_id, who, UNLOCK_WINDOW_MINUTES],
    )
    if (count.mine >= UNLOCK_VISITOR_LIMIT || count.total >= UNLOCK_LINK_LIMIT) return null
    // 글자로 돌려받는다 — JS 의 시각은 마이크로초를 잃어 그 줄을 다시 짚지 못한다
    return tx.queryOne<{ at: string }>(`INSERT INTO public_unlock_failure (node_id, visitor) VALUES ($1, $2) RETURNING at::text AS at`, [link.node_id, who])
  })
  if (attempt === null) return { result: 'wait' }

  if (!isLinkPassword(password) || !(await verifyPassword(password, link.password_hash))) return { result: 'wrong' }

  await withTransaction(async (tx) => {
    await tx.query(`DELETE FROM public_unlock_failure WHERE node_id = $1 AND visitor = $2 AND at = $3::timestamptz`, [link.node_id, who, attempt.at])
  })
  return { result: 'opened', value: issueUnlock(token, link.password_hash) }
}
