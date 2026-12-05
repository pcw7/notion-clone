/**
 * 패스키 도전값(challenge) — Valkey 에 5분 · 한 번만 (F-14-04 · 정본 [보강 PK-1] ②)
 *
 * 도전값은 서명이 "지금 이 요청의 것"임을 묻는 일회용 값이다. 두 번 쓸 수 있으면 가로챈 응답을 다시 보낼 수 있다 — 그래서 **읽으면서
 * 지운다**(`GETDEL`). 읽기와 지우기를 따로 하면 같은 도전값을 동시에 둘이 쓸 틈이 생긴다.
 *
 *   · 등록 — 키에 그 세션의 사용자를 묶는다(`passkey:reg:{userId}`). 사람마다 하나 — 새 시작이 앞의 것을 덮는다
 *   · 로그인 — 아직 사용자를 모르므로 임의 id(`passkey:login:{id}`)를 쿠키로 주고 그 id 로 찾는다
 *
 * Valkey 를 못 읽으면 **닫힌 쪽**이다 — 넣지 못하면 시작이 실패하고(`unavailable`), 꺼내지 못하면 없는 것으로 본다(로그인 실패). 코드
 * 로그인 · 비밀번호 로그인은 Valkey 에 기대지 않으므로 그대로다. Next 런타임 · 쿠키 없음(시험에서 그대로 부른다).
 */

import { randomBytes } from 'node:crypto'

import { getValkey } from '../valkey.ts'
import { PASSKEY_CHALLENGE_TTL_SECONDS } from './constants.ts'

export const registrationChallengeKey = (userId: string): string => `passkey:reg:${userId}`
export const loginChallengeKey = (challengeId: string): string => `passkey:login:${challengeId}`

/** 로그인 도전값을 찾는 임의 id — 256비트 · base64url(43자). */
export const newLoginChallengeId = (): string => randomBytes(32).toString('base64url')
/** 쿠키에서 온 값의 모양 — 키에 아무 문자열이나 들어가지 않게. */
export const isLoginChallengeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

/** 도전값을 둔다. 못 두면 예외 — 부르는 쪽이 `unavailable` 로 닫는다. */
export async function putChallenge(key: string, challenge: string): Promise<void> {
  await getValkey().set(key, challenge, 'EX', PASSKEY_CHALLENGE_TTL_SECONDS)
}

/** 도전값을 **꺼내면서 지운다**. 없거나(만료 · 이미 씀) Valkey 를 못 읽으면 null — 어느 쪽이든 그 요청은 실패다. */
export async function takeChallenge(key: string): Promise<string | null> {
  try {
    return await getValkey().getdel(key)
  } catch {
    return null
  }
}
