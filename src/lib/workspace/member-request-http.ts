/**
 * 멤버 추가 요청 API 의 HTTP 경계 — 거부 코드 매핑 (RQ-3 · F-06-15)
 *
 *   not_found         → 404   그런 요청이 없다(다른 워크스페이스의 요청도 같다)
 *   forbidden         → 403   요청할 수 없는 사람 · 처리할 수 없는 사람
 *   policy_disabled   → 403   워크스페이스 정책이 멤버의 요청을 막았다(`forbidden` 과 코드로 가른다)
 *   invalid_email · invalid_message → 400
 *   already_member · already_invited · already_requested · decided → 409
 *   rate_limited      → 429   요청한 사람 하나의 수 제한(RQ-1 과 같은 표)
 */

import type { MemberRequestFailure } from './member-request.ts'

const STATUS: Readonly<Record<MemberRequestFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  policy_disabled: 403,
  invalid_email: 400,
  invalid_message: 400,
  already_member: 409,
  already_invited: 409,
  already_requested: 409,
  decided: 409,
  rate_limited: 429,
}

export function memberRequestResponse(failure: { readonly reason: MemberRequestFailure }): Response {
  return Response.json({ error: failure.reason }, { status: STATUS[failure.reason] })
}
