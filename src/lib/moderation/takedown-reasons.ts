/**
 * 테이크다운 까닭의 코드 · 말 (MN-1 · F-17-09 · 순수 — DB 를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 MN-1]
 *
 * 운영자 명령(`operator.ts` — DB)과 인박스 문구(브라우저)가 함께 쓴다. 코드 목록은 `moderation_action.reason_code` 의 CHECK 과 같다.
 */

export const TAKEDOWN_REASONS = ['phishing', 'malware', 'illegal', 'harassment', 'copyright', 'spam', 'other'] as const
export type TakedownReason = (typeof TAKEDOWN_REASONS)[number]

export function isTakedownReason(value: unknown): value is TakedownReason {
  return typeof value === 'string' && (TAKEDOWN_REASONS as readonly string[]).includes(value)
}

/** 소유자가 읽는 까닭의 말 — 운영자의 메모가 아니라 코드의 고정 문구다. 모르는 코드는 말을 붙이지 않는다. */
export const TAKEDOWN_REASON_TEXT: Readonly<Record<TakedownReason, string>> = {
  phishing: '피싱',
  malware: '악성 코드',
  illegal: '불법 콘텐츠',
  harassment: '괴롭힘',
  copyright: '저작권',
  spam: '스팸',
  other: '기타 운영 정책 위반',
}

/** 까닭 코드의 말 — 코드가 아니면 null. */
export function takedownReasonText(reason: unknown): string | null {
  return isTakedownReason(reason) ? TAKEDOWN_REASON_TEXT[reason] : null
}
