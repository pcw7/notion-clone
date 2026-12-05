/**
 * 패스키 로그인 도전값 id 의 쿠키 — **Next.js 런타임 전용**(`next/headers`). 도전값 자체는 Valkey 에 있다(`passkey-challenge.ts`).
 *
 * httpOnly · SameSite=Lax · 로그인 경로에만 실린다 · 도전값과 같은 5분. 검증이 끝나면(성패 무관) 지운다 — 도전값은 이미 일회용이다.
 */

import { cookies } from 'next/headers'

import { PASSKEY_CHALLENGE_TTL_SECONDS, PASSKEY_LOGIN_COOKIE } from './constants.ts'
import { isLoginChallengeId } from './passkey-challenge.ts'

const PATH = '/api/auth/passkey/login'

export async function setPasskeyLoginCookie(challengeId: string): Promise<void> {
  const jar = await cookies()
  jar.set(PASSKEY_LOGIN_COOKIE, challengeId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: PATH,
    maxAge: PASSKEY_CHALLENGE_TTL_SECONDS,
  })
}

/** 모양이 맞는 id 만 — 아니면 null(없는 것과 같다). */
export async function readPasskeyLoginCookie(): Promise<string | null> {
  const jar = await cookies()
  const value = jar.get(PASSKEY_LOGIN_COOKIE)?.value
  return isLoginChallengeId(value) ? value : null
}

export async function clearPasskeyLoginCookie(): Promise<void> {
  const jar = await cookies()
  jar.set(PASSKEY_LOGIN_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: PATH, maxAge: 0 })
}
