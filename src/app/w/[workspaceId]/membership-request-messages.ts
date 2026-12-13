/**
 * 게스트의 멤버 요청의 문구 — RQ-5 (F-06-15 · 순수 · DOM · DB 없음)
 *
 * 요청하는 폼(`membership-request-form.tsx` — 게스트)과 처리하는 목록(`membership-request-list.tsx` — owner · membership_admin)이 쓴다.
 * 판정은 서버가 한다(`lib/workspace/membership-request.ts`) — 여기는 서버의 거부 코드를 말로 바꾼다.
 */

/** 요청을 보낸 뒤 — 누가 허락하면 무엇이 되는지까지(요청한 사람에게 결과를 알리지 않는다는 것도 · 허락되면 역할이 바뀐다). */
export const MEMBERSHIP_REQUEST_SENT = '요청을 보냈습니다 — 소유자나 멤버 관리자가 허락하면 멤버가 됩니다.'

/** 이미 보낸 대기 요청이 있을 때. */
export const MEMBERSHIP_REQUEST_PENDING = '요청을 보냈습니다(대기 중) — 소유자나 멤버 관리자가 허락하면 멤버가 됩니다.'

/** 무시한 뒤 — 요청한 사람에게 알리지 않는다. */
export const MEMBERSHIP_REQUEST_IGNORED = '요청을 무시했습니다. 요청한 사람에게는 알리지 않습니다.'

/** 요청하는 폼의 제목 · 설명. */
export const MEMBERSHIP_REQUEST_HEADING = '멤버 요청'
export const MEMBERSHIP_REQUEST_NOTE =
  '지금은 받은 페이지만 볼 수 있는 게스트입니다. 이 워크스페이스의 멤버가 되고 싶다면 요청을 보내세요 — 소유자 · 멤버 관리자가 보고 정합니다.'

/** 처리하는 목록의 제목 — 건수. */
export function membershipRequestCountLabel(count: number): string {
  return `멤버가 되려는 게스트 ${count}건`
}

/** 줄의 보조 글 — 게스트가 받은 페이지 수. */
export function membershipRequestPagesLabel(pages: number): string {
  return pages === 0 ? '받은 페이지 없음' : `받은 페이지 ${pages}개`
}

/** 요청을 보내지 못했을 때 — 서버의 거부 코드 → 문구. 모르는 코드면 일반 문구. */
export function membershipRequestFailureMessage(error: unknown): string {
  switch (error) {
    case 'already_requested':
      return '이미 요청을 보냈습니다 — 관리자가 처리할 때까지 기다려 주세요.'
    case 'rate_limited':
      return '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.'
    case 'policy_disabled':
      return '이 워크스페이스는 게스트의 멤버 요청을 받지 않습니다.'
    case 'invalid_message':
      return '메시지는 500자까지 쓸 수 있습니다.'
    case 'forbidden':
      return '멤버 요청을 보낼 수 있는 사람이 아닙니다.'
    default:
      return '요청을 보내지 못했습니다.'
  }
}

/** 허락의 결과 — 멤버로 올렸거나, 그사이 이미 멤버가 되어 요청만 닫았다. */
export function approveNotice(outcome: { promoted: boolean; name: string }): string {
  return outcome.promoted ? `${outcome.name} 님을 멤버로 올렸습니다.` : `${outcome.name} 님은 이미 멤버입니다 — 올리지 않고 요청을 닫았습니다.`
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
