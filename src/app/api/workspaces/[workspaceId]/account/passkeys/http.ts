/**
 * 패스키 라우트 공용 — 실패 코드 → 상태 · 본문 모양 (72번 트랙 PK-1 · F-14-04)
 *
 * 계정의 것이지만 이 워크스페이스의 세션으로 쓴다(비밀번호 · 이메일과 같은 길). 로그인 세션만 — 위임 · 개인 토큰은 403 `session_required`.
 */

import type { PasskeyFailure, PasskeySummary } from '@/lib/auth/passkey'

const STATUS: Readonly<Record<PasskeyFailure, number>> = {
  session_required: 403,
  reauth_required: 403,
  wrong_password: 403,
  rate_limited: 429,
  unavailable: 503,
  limit_reached: 409,
  already_registered: 409,
  invalid_label: 400,
  verification_failed: 400,
  not_found: 404,
}

export const passkeyFailure = (reason: PasskeyFailure): Response => Response.json({ error: reason }, { status: STATUS[reason] })

/** 밖에 내는 모양 — 공개 키 · cred_id 는 없다. */
export const passkeyJson = (p: PasskeySummary) => ({
  id: p.id,
  label: p.label,
  created_at: p.createdAt.toISOString(),
  last_used_at: p.lastUsedAt?.toISOString() ?? null,
  backup_eligible: p.backupEligible,
})

export const fieldsOf = (parsed: unknown) =>
  (typeof parsed === 'object' && parsed !== null ? parsed : {}) as { label?: unknown; response?: unknown; currentPassword?: unknown }
