/**
 * 게스트 추가 요청 API 의 HTTP 경계 — 거부 코드 매핑 (RQ-4 · F-06-15)
 *
 *   not_found         → 404   그런 요청 · 페이지가 없다(볼 수 없는 페이지 · 휴지통 · 지워짐도 같다)
 *   forbidden         → 403   요청할 · 처리할 수 없는 사람(공유 게이트를 못 지난다 · 멤버가 처리하려 했다)
 *   policy_disabled   → 403   워크스페이스 정책이 요청을 막았다(`forbidden` 과 코드로 가른다)
 *   guest_limit       → 403   허락할 때 요금제의 게스트 한도에 닿았다(요청은 대기 그대로)
 *   invalid_email · invalid_level · guest_level · invalid_message → 400
 *   not_needed · already_in_workspace · already_requested · decided · unavailable → 409
 *   rate_limited      → 429   요청한 사람 하나의 수 제한(RQ-1 과 같은 표)
 */

import type { GuestRequestFailure } from './guest-request.ts'

const STATUS: Readonly<Record<GuestRequestFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  policy_disabled: 403,
  guest_limit: 403,
  invalid_email: 400,
  invalid_level: 400,
  guest_level: 400,
  invalid_message: 400,
  not_needed: 409,
  already_in_workspace: 409,
  already_requested: 409,
  decided: 409,
  unavailable: 409,
  rate_limited: 429,
}

export function guestRequestResponse(failure: { readonly reason: GuestRequestFailure }): Response {
  return Response.json({ error: failure.reason }, { status: STATUS[failure.reason] })
}
