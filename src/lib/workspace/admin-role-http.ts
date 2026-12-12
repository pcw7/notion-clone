/**
 * 관리 역할 API 의 HTTP 경계 — 거부 코드 매핑 (80번 트랙 AR-1 · F-17-13)
 *
 *   forbidden       403   owner 의 로그인 세션이 아니다
 *   plan_required   403   요금제가 관리 역할을 쓰게 하지 않는다(Enterprise 만 — 권한 거부와 코드가 다르다)
 *   not_found       404   이 워크스페이스의 역할 · 활성 멤버가 아니다
 *   invalid_name    400   이름이 비었거나 100자를 넘거나 앞뒤에 공백이 있다
 *   invalid_caps    400   권한 목록이 틀렸다(비었다 · 모르는 권한 · 중복 · 조치만)
 *   invalid_body    400   본문이 JSON 객체가 아니다
 *   name_taken      409   같은 이름(대소문자 무시)의 역할이 있다
 *   limit_reached   409   역할 수 상한
 *   not_assignable  409   받을 수 없는 사람(owner · 제한된 멤버 · 게스트)
 */

import type { AdminRoleFailure } from './admin-role.ts'

const STATUS: Readonly<Record<AdminRoleFailure | 'invalid_body', number>> = {
  forbidden: 403,
  plan_required: 403,
  not_found: 404,
  invalid_name: 400,
  invalid_caps: 400,
  invalid_body: 400,
  name_taken: 409,
  limit_reached: 409,
  not_assignable: 409,
}

export function adminRoleResponse(failure: { readonly reason: AdminRoleFailure | 'invalid_body' }): Response {
  return Response.json({ error: failure.reason }, { status: STATUS[failure.reason], headers: { 'cache-control': 'no-store' } })
}
