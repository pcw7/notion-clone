/**
 * 패스키 패널의 문구 — 72번 트랙 PK-2 (F-14-04 · DOM · DB 없음)
 *
 * 거부 코드의 말 · 해낸 뒤의 말 · 날짜 글을 한 곳에 둔다. 판정은 서버다(`auth/passkey.ts`) — 이 화면은 말만 옮긴다.
 */

export const PASSKEY_OFFLINE = '연결에 실패했습니다. 아무것도 바뀌지 않았습니다.'
export const PASSKEY_CANCELLED = '패스키 사용을 취소했습니다. 아무것도 바뀌지 않았습니다.'
export const PASSKEY_LIMIT = '패스키는 다섯 개까지 둘 수 있습니다.'
export const PASSKEY_RELOGIN = '오래전에 로그인한 세션입니다. 비밀번호가 없는 계정이라 다시 로그인한 뒤 추가하세요.'
export const PASSKEY_REAUTH = '보안을 위해 지금 비밀번호를 한 번 더 입력해 주세요.'

export function passkeyFailureMessage(reason: unknown): string {
  switch (reason) {
    case 'wrong_password':
      return '비밀번호가 맞지 않습니다.'
    case 'rate_limited':
      return '시도가 너무 잦습니다. 잠시 뒤 다시 해 주세요.'
    case 'limit_reached':
      return PASSKEY_LIMIT
    case 'already_registered':
      return '이 기기의 이 패스키는 이미 등록돼 있습니다.'
    case 'invalid_label':
      return '이름은 1~60자로 적어 주세요.'
    case 'verification_failed':
      return '패스키를 확인하지 못했습니다. 다시 해 주세요.'
    case 'not_found':
      return '이미 없는 패스키입니다. 목록을 새로 고쳤습니다.'
    case 'session_required':
      return '이 연결로는 패스키를 관리할 수 없습니다.'
    case 'unavailable':
      return '지금은 패스키를 쓸 수 없습니다. 잠시 뒤 다시 해 주세요.'
    case 'unauthenticated':
      return '이 기기의 로그인이 풀렸습니다. 다시 로그인해 주세요.'
  }
  return '패스키를 처리하지 못했습니다. 잠시 뒤 다시 해 주세요.'
}

export type PasskeyDone =
  | { readonly kind: 'added'; readonly label: string }
  | { readonly kind: 'renamed'; readonly label: string }
  | { readonly kind: 'removed'; readonly label: string }

export function passkeyDoneMessage(done: PasskeyDone): string {
  switch (done.kind) {
    case 'added':
      return `패스키 "${done.label}" 을(를) 추가했습니다.`
    case 'renamed':
      return `이름을 "${done.label}" (으)로 바꿨습니다.`
    case 'removed':
      return `패스키 "${done.label}" 을(를) 지웠습니다.`
  }
}

/** 날짜 하루 — 보는 사람의 시간대로("2026년 12월 5일"). 서버가 그려 넘긴다(서버 렌더와 하이드레이션이 같은 글). */
export function dayLabel(iso: string, timeZone: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('ko-KR', { timeZone, year: 'numeric', month: 'long', day: 'numeric' }).format(at)
  } catch {
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }).format(at)
  }
}

/** 마지막 사용 — 없으면 "사용 안 함". */
export const lastUsedLabel = (iso: string | null, timeZone: string): string => (iso === null ? '사용 안 함' : dayLabel(iso, timeZone))

/** 로그인 화면의 말 — 실패는 어느 쪽이 틀렸는지 말하지 않는다. */
export const PASSKEY_LOGIN_FAILED = '패스키로 로그인하지 못했습니다.'
export const PASSKEY_LOGIN_LOCKED = '여러 번 실패해 잠시 패스키로 들어올 수 없습니다. 로그인 코드로 들어오세요.'
export const PASSKEY_LOGIN_UNAVAILABLE = '지금은 패스키로 로그인할 수 없습니다. 로그인 코드로 들어오세요.'
