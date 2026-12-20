/**
 * 부분 요청 — `Range` 머리를 읽는다 (AU-1 · 정본 §3.4 [보강 AU-1] ③ · RFC 9110 §14)
 *
 * `bytes=a-b` · `bytes=a-` · `bytes=-n` **하나**만 받는다. 모르는 단위 · 여러 범위 · 틀린 문법은 머리가 없는 것과 같다(전체 200 — RFC 가 허락한다).
 * 문법은 맞는데 파일 밖이면 416 이다.
 *
 * 순수 모듈이다 — 권한은 보지 않는다. 판정이 끝난 뒤 바이트를 내줄 때만 쓴다(`bytes-response.ts`).
 */

/** 끝(`end`)은 **들어간다** — `Content-Range` 와 같은 셈이다. */
export type RangeVerdict =
  | { readonly kind: 'full' }
  | { readonly kind: 'partial'; readonly start: number; readonly end: number }
  | { readonly kind: 'unsatisfiable' }

const FULL: RangeVerdict = { kind: 'full' }
const UNSATISFIABLE: RangeVerdict = { kind: 'unsatisfiable' }

export function parseRange(header: string | null, size: number): RangeVerdict {
  if (header === null) return FULL
  // 단위의 이름은 대소문자를 가리지 않는다(RFC 9110 §14.1). 쉼표가 들면(여러 범위) 여기서 걸러진다.
  const match = /^bytes=[ \t]*(\d*)-(\d*)[ \t]*$/i.exec(header.trim())
  if (match === null) return FULL
  const [, first, last] = match
  if (first === '') {
    if (last === '') return FULL
    // 끝에서 n 바이트 — 0 은 채울 수 없고, 파일보다 길면 전부다
    const count = Number(last)
    if (count === 0) return UNSATISFIABLE
    return size <= 0 ? FULL : { kind: 'partial', start: Math.max(0, size - count), end: size - 1 }
  }
  const start = Number(first)
  const end = last === '' ? Infinity : Number(last)
  // 거꾸로 된 범위는 틀린 문법이다 — 416 이 아니라 무시한다
  if (end < start) return FULL
  if (start >= size) return UNSATISFIABLE
  return { kind: 'partial', start, end: Math.min(end, size - 1) }
}

/**
 * `If-Range` 가 지금 것과 맞는가 — 맞을 때만 부분을 준다(아니면 앞서 받은 조각과 다른 파일이 이어 붙는다). 강한 비교다: 약한 표지(`W/`) · 날짜는
 * 맞지 않는 것으로 친다(`Last-Modified` 를 내지 않는다). 머리가 없으면 묻지 않은 것이니 맞다.
 */
export function ifRangeMatches(header: string | null, etag: string | null): boolean {
  if (header === null) return true
  return etag !== null && header.trim() === etag
}
