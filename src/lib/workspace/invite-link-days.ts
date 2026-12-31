/**
 * 초대 링크의 기한(IL-1) — 서버의 판정과 화면의 고르개가 같은 목록을 쓴다(브라우저가 부르므로 다른 것을 가져오지 않는다).
 * "기한 없음" 은 두지 않는다.
 */
export const INVITE_LINK_DAYS = [1, 7, 30] as const
export type InviteLinkDays = (typeof INVITE_LINK_DAYS)[number]
export const DEFAULT_INVITE_LINK_DAYS: InviteLinkDays = 7

export function isInviteLinkDays(value: unknown): value is InviteLinkDays {
  return (INVITE_LINK_DAYS as readonly unknown[]).includes(value)
}
