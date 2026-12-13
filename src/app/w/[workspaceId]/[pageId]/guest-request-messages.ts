/**
 * 게스트 추가 요청의 문구 — RQ-4 (F-06-15 · DOM · DB 없음)
 *
 * 공유 패널의 "관리자에게 요청" 줄(`guest-request-form.tsx`)과 패널이 쓴다. 판정은 서버가 한다(`lib/workspace/guest-request.ts`) — 여기서 정하는 것은
 * 무엇을 말할지뿐이다. 문구 모듈은 서로 불러오지 않는다(노드 검사) — 이 모듈은 아무것도 import 하지 않는다.
 */

/** 정책이 막았고 요청 길이 열려 있을 때 — 초대 오류 자리에 서는 한 줄. */
export const GUEST_REQUEST_HINT = '워크스페이스 정책이 멤버의 게스트 초대를 막았습니다 — 소유자나 멤버 관리자에게 요청할 수 있습니다.'

export const GUEST_REQUEST_BUTTON = '관리자에게 요청'

/** 요청을 보낸 뒤 — 허락하면 초대 메일이 간다(무시는 알리지 않는다). */
export const GUEST_REQUEST_SENT = '요청을 보냈습니다 — 소유자나 멤버 관리자가 허락하면 그 사람에게 초대 메일이 갑니다.'

/** 요청 서버가 돌려주는 거부 코드 → 문구. 모르는 코드면 일반 문구. */
export function guestRequestFailureMessage(error: unknown): string {
  switch (error) {
    case 'policy_disabled':
      return '워크스페이스 정책이 멤버의 게스트 초대 요청을 막았습니다 — 소유자나 멤버 관리자에게 직접 부탁하세요.'
    case 'not_needed':
      return '이제 바로 초대할 수 있습니다 — 초대 단추를 누르세요.'
    case 'already_in_workspace':
      return '그 사람은 이미 이 워크스페이스에 있습니다 — 위의 목록에서 골라 바로 공유하세요.'
    case 'already_requested':
      return '이 페이지에 같은 주소로 보낸 요청이 이미 기다리고 있습니다.'
    case 'rate_limited':
      return '요청을 너무 많이 보냈습니다 — 잠시 뒤 다시 보내 주세요.'
    case 'invalid_message':
      return '메시지가 너무 깁니다 — 500자까지 붙일 수 있습니다.'
    case 'invalid_email':
      return '이메일 주소를 다시 확인하세요.'
    case 'invalid_level':
      return '게스트에게는 편집까지 줄 수 있습니다.'
    case 'forbidden':
      return '이 페이지의 공유 설정을 바꿀 수 있는 사람만 요청할 수 있습니다.'
    case 'not_found':
      return '페이지를 찾을 수 없습니다.'
    default:
      return '요청을 보내지 못했습니다.'
  }
}
