/**
 * 암호가 있는 공개 링크의 "연 표시" (UL-1 · F-06-07 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 UL-1]
 *
 * 상태 없는 쿠키다 — 링크마다 하나. 이름은 `nc_pl_` + 토큰 해시의 앞 12자, 값은 `v1.{만료 초}.{HMAC}`. HMAC 의 열쇠는 `AUTH_SECRET` 에서
 * 용도를 갈라 만든다(HKDF). 서명에는 **토큰 · 만료 · 암호 해시의 지문**이 들어간다 — 암호를 바꾸거나 지웠다 다시 걸면(소금이 달라 해시가
 * 다르다) 모든 연 표시가 곧바로 죽는다. 주소를 바꾸면(토큰) 이름부터 달라진다.
 *
 * 쿠키의 값은 자격이다 — 로그에 남기지 않는다.
 */

import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'

export const UNLOCK_COOKIE_PREFIX = 'nc_pl_'
export const UNLOCK_SECONDS = 7 * 24 * 60 * 60

/**
 * 방문자가 들고 온 연 표시 — 쿠키 이름으로 값을 묻는다. 공개 경로의 판정(`resolvePublicPageIn`)은 이것을 **생략할 수 없는 인자**로 받는다 —
 * 넘기지 않은 길은 타입이 깨진다.
 */
export type Unlocks = { readonly get: (cookieName: string) => string | undefined }

/** 연 표시가 없다 — 쿠키를 읽을 요청이 없는 곳. 암호가 있는 링크는 닫힌다. */
export const NO_UNLOCK: Unlocks = { get: () => undefined }

export function unlockCookieName(token: string): string {
  return `${UNLOCK_COOKIE_PREFIX}${createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 12)}`
}

function key(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 설정되지 않았습니다. .env.example 참조.')
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'notion-clone/public-unlock/v1', 32))
}

function signature(token: string, expires: number, passwordHash: string): Buffer {
  const fingerprint = createHash('sha256').update(passwordHash, 'utf8').digest('base64url')
  return createHmac('sha256', key()).update(`v1\n${token}\n${expires}\n${fingerprint}`).digest()
}

/** 새 연 표시의 값 — 암호가 맞은 뒤에만 부른다. */
export function issueUnlock(token: string, passwordHash: string, nowMs: number = Date.now()): string {
  const expires = Math.floor(nowMs / 1000) + UNLOCK_SECONDS
  return `v1.${expires}.${signature(token, expires, passwordHash).toString('base64url')}`
}

const VALUE = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/

/** 이 방문자가 이 링크(토큰 · 지금의 암호 해시)를 연 적이 있고 아직 유효한가. */
export function isUnlocked(unlocks: Unlocks, token: string, passwordHash: string, nowMs: number = Date.now()): boolean {
  const match = VALUE.exec(unlocks.get(unlockCookieName(token)) ?? '')
  if (match === null) return false
  const expires = Number(match[1])
  if (expires * 1000 <= nowMs) return false
  // 글자로 견준다 — base64url 의 끝 글자는 남는 비트가 있어 다른 글자가 같은 바이트가 된다
  const given = Buffer.from(match[2]!)
  const expected = Buffer.from(signature(token, expires, passwordHash).toString('base64url'))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** `Set-Cookie` 의 값 — `HttpOnly` · `SameSite=Lax` · `Path=/` · 7일 · https 면 `Secure`. */
export function unlockSetCookie(token: string, value: string, secure: boolean): string {
  return `${unlockCookieName(token)}=${value}; Path=/; Max-Age=${UNLOCK_SECONDS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
}
