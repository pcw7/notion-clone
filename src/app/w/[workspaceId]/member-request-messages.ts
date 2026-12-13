/**
 * 멤버 추가 요청의 문구 — RQ-3 (F-06-15 · 순수 · DOM · DB 없음)
 *
 * 요청하는 폼(`member-request-form.tsx` — 초대할 수 없는 멤버)과 처리하는 목록(`member-request-list.tsx` — owner · membership_admin)이
 * 쓴다. 판정은 서버가 한다(`lib/workspace/member-request.ts`) — 여기는 서버의 거부 코드를 말로 바꾼다.
 */

/** 요청을 보낸 뒤 — 누구에게 무엇이 가는지까지(요청한 사람에게 결과를 알리지 않는다는 것도). */
export const MEMBER_REQUEST_SENT = '요청을 보냈습니다 — 관리자가 초대를 보내면 그 사람에게 메일이 갑니다.'

/** 무시한 뒤 — 요청한 사람에게 알리지 않는다. */
export const MEMBER_REQUEST_IGNORED = '요청을 무시했습니다. 요청한 사람에게는 알리지 않습니다.'

/** 요청하는 폼의 제목 · 설명. */
export const MEMBER_REQUEST_HEADING = '멤버 추가 요청'
export const MEMBER_REQUEST_NOTE =
  '멤버를 직접 초대할 수는 없습니다. 들이고 싶은 사람의 이메일을 적어 보내면 소유자 · 멤버 관리자가 보고 초대를 보냅니다.'

/** 처리하는 목록의 제목 — 건수. */
export function memberRequestCountLabel(count: number): string {
  return `멤버 추가 요청 ${count}건`
}

/** 요청을 보내지 못했을 때 — 서버의 거부 코드 → 문구. 모르는 코드면 일반 문구. */
export function requestFailureMessage(error: unknown): string {
  switch (error) {
    case 'already_member':
      return '이미 이 워크스페이스의 멤버입니다.'
    case 'already_invited':
      return '이미 초대를 보낸 사람입니다.'
    case 'already_requested':
      return '이미 요청한 사람입니다 — 관리자가 처리할 때까지 기다려 주세요.'
    case 'rate_limited':
      return '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.'
    case 'policy_disabled':
      return '이 워크스페이스는 멤버의 멤버 추가 요청을 받지 않습니다.'
    case 'invalid_email':
      return '이메일 주소를 확인해 주세요.'
    case 'invalid_message':
      return '메시지는 500자까지 쓸 수 있습니다.'
    case 'forbidden':
      return '멤버 추가를 요청할 수 있는 사람이 아닙니다.'
    default:
      return '요청을 보내지 못했습니다.'
  }
}

/** 허락의 결과 — 초대를 보냈거나, 그사이 멤버가 됐거나 초대가 있어 요청만 닫았다. */
export function approveNotice(outcome: { invited: boolean; email: string; reason?: unknown }): string {
  if (outcome.invited) return `${outcome.email} 에게 초대를 보냈습니다.`
  return outcome.reason === 'already_member'
    ? `${outcome.email} 은 이미 멤버입니다 — 초대 없이 요청을 닫았습니다.`
    : `${outcome.email} 에게는 이미 초대가 있습니다 — 새 초대 없이 요청을 닫았습니다.`
}

/** 처리하지 못했을 때(허락 · 무시) — 서버의 거부 코드 → 문구. */
export function decisionFailureMessage(error: unknown): string {
  switch (error) {
    case 'forbidden':
      return '요청을 처리할 수 있는 사람(owner · membership_admin)만 합니다.'
    case 'not_found':
    case 'decided':
      return '이미 처리됐거나 없는 요청입니다.'
    default:
      return '처리하지 못했습니다.'
  }
}
