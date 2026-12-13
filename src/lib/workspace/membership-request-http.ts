/**
 * 게스트의 멤버 요청 API 의 HTTP 경계 — 거부 코드 매핑 (RQ-5 · F-06-15)
 *
 *   not_found         → 404   그런 요청이 없다 · 요청한 사람이 이 워크스페이스에서 빠졌다
 *   forbidden         → 403   요청할 수 없는 사람(게스트가 아니다) · 처리할 수 없는 사람(멤버)
 *   policy_disabled   → 403   워크스페이스 정책이 게스트의 요청을 막았다(`forbidden` 과 코드로 가른다)
 *   invalid_message   → 400
 *   already_requested · decided → 409
 *   rate_limited      → 429   요청한 사람 하나의 수 제한(RQ-1 과 같은 표)
 */

import type { MembershipRequestFailure } from './membership-request.ts'

const STATUS: Readonly<Record<MembershipRequestFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  policy_disabled: 403,
  invalid_message: 400,
  already_requested: 409,
  decided: 409,
  rate_limited: 429,
}

export function membershipRequestResponse(failure: { readonly reason: MembershipRequestFailure }): Response {
  return Response.json({ error: failure.reason }, { status: STATUS[failure.reason] })
}
