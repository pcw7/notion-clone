/**
 * 암호를 연 뒤 돌아갈 주소(UL-1) — 허용 목록. 정본: 00-canonical-data-model.md §3.3 끝 [보강 UL-1]
 *
 * 받는 모양은 넷뿐이다: `/p/{이 토큰}` · `/p/{이 토큰}/{uuid}` · `/s/{주소}/{슬러그}` · `/s/{주소}/{슬러그}/{uuid}`. 쿼리 · 조각 · 다른 토큰 ·
 * `//…` · `/\…` · 절대 주소는 받지 않고 `/p/{토큰}` 으로 간다 — 열린 리다이렉트가 되지 않는다.
 */

import { MAX_SLUG_LENGTH, SITE_NAME_PATTERN, SLUG_PATTERN } from './site.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `token` 은 모양을 확인한 값이어야 한다(`PUBLIC_TOKEN_PATTERN`). */
export function unlockBack(token: string, back: unknown): string {
  const fallback = `/p/${token}`
  if (typeof back !== 'string') return fallback
  const parts = back.split('/')
  // 첫 글자가 `/` 인 주소만 — parts[0] 은 빈 글자다
  if (parts[0] !== '' || parts.length < 3) return fallback
  const [, root, a, b, c] = parts
  if (root === 'p') {
    const ok = a === token && (parts.length === 3 || (parts.length === 4 && UUID.test(b ?? '')))
    return ok ? back : fallback
  }
  if (root === 's') {
    const site = SITE_NAME_PATTERN.test(a ?? '') && SLUG_PATTERN.test(b ?? '') && (b ?? '').length <= MAX_SLUG_LENGTH
    const ok = site && (parts.length === 4 || (parts.length === 5 && UUID.test(c ?? '')))
    return ok ? back : fallback
  }
  return fallback
}
