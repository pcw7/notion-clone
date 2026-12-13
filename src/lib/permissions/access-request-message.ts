/**
 * 접근 요청에 붙이는 메시지 — 다듬기와 수 제한의 상수 (RQ-1 · F-06-15 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 RQ-1] — 메시지 규칙 · 수 제한.
 *
 * 화면(권한 없음 화면)과 서버(`access-request.ts`)가 같은 길이 · 같은 다듬기를 쓴다 — 이 파일은 노드 · DB 를 불러오지 않는다.
 */

/** 메시지의 최대 길이 — 다듬은 **뒤** 코드 포인트(이모지 하나가 한 글자). */
export const REQUEST_MESSAGE_MAX = 500

/** 요청한 사람 하나가 한 워크스페이스에서 지난 1시간에 **새로 만든** 요청의 상한(페이지 접근 · 편집 권한 · 밖의 사람 요청을 함께 센다). */
export const REQUESTS_PER_HOUR_MAX = 10

/** 요청한 사람 하나가 한 워크스페이스에서 동시에 열어 둘 수 있는(`pending`) 요청의 상한. */
export const PENDING_REQUESTS_MAX = 30

/**
 * 메시지를 다듬는다.
 *   · 앞뒤 공백을 자른다
 *   · `\n` 을 뺀 제어 문자(탭 · `\r` 포함)를 지운다 — 줄바꿈은 `\n` 하나만 남는다(`\r\n` 은 `\n`)
 *   · 줄바꿈 연속 셋 이상은 둘로
 *   · 비면 null
 *
 * 길이는 보지 않는다 — `isRequestMessageTooLong` 이 다듬은 뒤의 값을 본다.
 */
export function normalizeRequestMessage(raw: string): string | null {
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '')
    .trim()
    .replace(/\n{3,}/g, '\n\n')
  return text === '' ? null : text
}

/** 다듬은 메시지가 너무 긴가 — 코드 포인트로 센다. */
export function isRequestMessageTooLong(message: string): boolean {
  // 코드 포인트로 센다 — UTF-16 길이가 500 이하면 코드 포인트도 500 이하라 펼칠 필요가 없다
  return message.length > REQUEST_MESSAGE_MAX && [...message].length > REQUEST_MESSAGE_MAX
}

export type RequestMessageParse = { readonly ok: true; readonly message: string | null } | { readonly ok: false }

/** 입력(몸체의 `message`)을 읽는다 — 없으면(undefined · null) 메시지 없음 · 문자열이 아니거나 다듬은 뒤 500자를 넘으면 거부. */
export function parseRequestMessage(raw: unknown): RequestMessageParse {
  if (raw === undefined || raw === null) return { ok: true, message: null }
  if (typeof raw !== 'string') return { ok: false }
  const message = normalizeRequestMessage(raw)
  if (message !== null && isRequestMessageTooLong(message)) return { ok: false }
  return { ok: true, message }
}
