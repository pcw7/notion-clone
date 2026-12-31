/**
 * 초대 링크 줄의 문구 — IL-1 (F-14-10 ② · DOM · DB 없음)
 */

export const INVITE_LINK_NOTICE = '이 링크를 가진 사람은 누구나 멤버로 들어옵니다.'

/** 살아는 있는데 주소를 다시 줄 수 없다 — 서버 열쇠가 바뀌었거나, 만든 사람이 이제 초대할 수 없다. */
export const INVITE_LINK_UNSHOWABLE = '이 링크의 주소를 다시 보여 줄 수 없습니다. 링크를 다시 만들어 주세요.'

export function inviteLinkExpiry(iso: string): string {
  return `${new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })} 까지`
}

export function inviteLinkJoined(count: number): string {
  return `이 링크로 ${count}명이 들어왔습니다`
}

export function inviteLinkFailureMessage(error: unknown): string {
  return error === 'forbidden' ? '초대 링크를 다룰 권한이 없습니다.' : '처리하지 못했습니다.'
}
