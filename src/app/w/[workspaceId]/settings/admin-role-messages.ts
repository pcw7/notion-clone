/**
 * 관리 역할 화면의 순수 부분 — 거부 문구 · 권한 고르기 규칙 · 확인 글 (80번 트랙 AR-2 · F-17-13 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 AR-1]
 *
 * 판정은 서버가 한다(`lib/workspace/admin-role.ts`) — 여기서 정하는 것은 거부를 어떻게 말할지 · 체크박스가 서로 어떻게 묶이는지 · 지우기 전에 무엇을 말할지뿐이다.
 * 서버 모듈을 가져오지 않는다(단위 검사가 `@/` 별칭 · DB 를 풀지 못한다) — 상대 경로 · `.ts`.
 */

import { ADMIN_CAPS, ADMIN_CAP_LABELS, normalizeAdminCaps, type AdminCap } from '../../../../lib/auth/admin-caps.ts'
import type { AdminRoleFailure } from '../../../../lib/workspace/admin-role.ts'

/** 서버가 돌려주는 거부 코드 전부(`admin-role-http.ts` — 본문이 객체가 아닐 때의 `invalid_body` 포함). */
export type AdminRoleErrorCode = AdminRoleFailure | 'invalid_body'

/** 요금제가 관리 역할을 쓰게 하지 않을 때 — 패널이 이 말만 한다(정의 · 배정은 남아 있다). */
export const ADMIN_ROLE_PLAN_REQUIRED = '관리 역할은 엔터프라이즈 요금제에서만 쓸 수 있습니다.'

const FAILURE: Readonly<Record<AdminRoleErrorCode, string>> = {
  forbidden: '관리 역할은 소유자만 다룰 수 있습니다.',
  plan_required: ADMIN_ROLE_PLAN_REQUIRED,
  not_found: '그 역할이나 멤버가 이미 없습니다. 화면을 새로 고쳐 주세요.',
  invalid_name: '역할 이름은 1자에서 100자 사이로, 앞뒤에 공백 없이 적어 주세요.',
  invalid_caps: '권한을 하나 이상 고르세요.',
  invalid_body: '요청이 올바르지 않습니다.',
  name_taken: '같은 이름의 역할이 이미 있습니다.',
  limit_reached: '관리 역할은 더 만들 수 없습니다. 쓰지 않는 역할을 먼저 지우세요.',
  not_assignable: '소유자 · 제한된 멤버 · 게스트에게는 관리 역할을 줄 수 없습니다.',
}

/** 거부를 말한다(서버의 이유 코드). 모르는 코드는 일반 문구. */
export function adminRoleFailureMessage(reason: unknown): string {
  return typeof reason === 'string' && Object.hasOwn(FAILURE, reason) ? FAILURE[reason as AdminRoleErrorCode] : '처리하지 못했습니다.'
}

/** 시험용 — 거부 코드 전부. 모든 코드에 문구가 있는지 시험이 센다. */
export const ADMIN_ROLE_ERROR_CODES: readonly AdminRoleErrorCode[] = Object.keys(FAILURE) as AdminRoleErrorCode[]

/** 체크박스의 권한 넷 — 이름 · 차례는 `admin-caps.ts` 의 것이다. */
export const ADMIN_CAP_CHOICES: readonly { readonly cap: AdminCap; readonly label: string }[] = ADMIN_CAPS.map((cap) => ({ cap, label: ADMIN_CAP_LABELS[cap] }))

/**
 * 체크박스 하나를 켜고 끈 결과 — `content.moderate` 를 켜면 `content.read` 도 켜지고, `content.read` 를 끄면 `content.moderate` 도 꺼진다
 * (조치는 열람을 함께 — 서버 · DB 의 규칙과 같다). 정해진 차례로 돌려준다.
 */
export function toggleAdminCap(selected: readonly AdminCap[], cap: AdminCap, on: boolean): readonly AdminCap[] {
  const next = new Set<AdminCap>(selected)
  if (on) {
    next.add(cap)
    if (cap === 'content.moderate') next.add('content.read')
  } else {
    next.delete(cap)
    if (cap === 'content.read') next.delete('content.moderate')
  }
  return normalizeAdminCaps([...next])
}

/** 역할이 가진 권한을 한 줄로 — 차례대로 " · " 로 잇는다. */
export function adminCapsText(caps: readonly AdminCap[]): string {
  return caps.map((cap) => ADMIN_CAP_LABELS[cap]).join(' · ')
}

/** 받은 사람 수의 글. */
export function adminRoleMemberCountText(count: number): string {
  return count === 0 ? '받은 사람 없음' : `${count}명`
}

/** 지우기 전의 확인 글 — 받은 사람의 권한이 바로 사라진다는 것을 말한다. */
export function deleteAdminRoleNotice(name: string, memberCount: number): string {
  return memberCount === 0
    ? `"${name}" 역할을 지웁니다. 받은 사람이 없어 달라지는 것은 없습니다.`
    : `"${name}" 역할을 지우면 받은 ${memberCount}명의 권한이 바로 사라집니다.`
}

export function adminRoleDeletedNotice(name: string): string {
  return `"${name}" 역할을 지웠습니다.`
}

/** 멤버 목록의 "관리 역할 없음" 고르개 칸. */
export const NO_ADMIN_ROLE_LABEL = '관리 역할 없음'

export function adminRoleAssignedNotice(memberName: string, roleName: string | null): string {
  return roleName === null ? `${memberName} 님의 관리 역할을 거뒀습니다.` : `${memberName} 님에게 "${roleName}" 역할을 줬습니다.`
}
