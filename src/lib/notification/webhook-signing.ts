/**
 * 웹훅 서명 키 — 페이지 웹훅 · 자동화 "웹훅 보내기"의 서명 (80번 트랙 WH-1 · F-08-13 · F-11-19)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 WH-1]
 *
 * 공개 API 웹훅(API-8)이 이미 쓰는 서명을 **그대로 다시 쓴다** — `X-Notion-Signature: sha256=<HMAC-SHA256(키, 보내는 몸의 바이트)>`
 * (`api/webhook-format.ts` 의 `signWebhookBody` · `verifyWebhookSignature`). 셋이 같은 검증 코드로 확인된다. 이 파일은 키를 만들고 · 봉인을 풀고 ·
 * 머리글을 합치는 것만 더한다.
 *
 * 몸은 **글 한 번**만 만든다 — 그 글로 서명하고 그 글을 그대로 보낸다(서명한 뒤 다시 직렬화하지 않는다).
 */

import { randomBytes } from 'node:crypto'

import { SIGNATURE_HEADER, signWebhookBody } from '../api/webhook-format.ts'
import { unsealWebhookSecret } from '../net/url-seal.ts'

/** 서명 키 — `whsec_` + 무작위 32바이트(base64url). */
export function newSigningKey(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`
}

/**
 * 보낼 몸에 실을 서명 머리글. 키가 없으면(`sealed` 가 null) `{}` — 지금과 같다. 봉인을 풀지 못하면 null(보내지 않는다 — `unseal_failed`).
 */
export function signatureHeaders(body: string, sealed: Buffer | null): Readonly<Record<string, string>> | null {
  if (sealed === null) return {}
  const key = unsealWebhookSecret(sealed)
  if (key === null) return null
  return { [SIGNATURE_HEADER]: signWebhookBody(body, key) }
}

/** 사용자 머리글에 서명 머리글을 합친다 — 같은 이름(대소문자 무시)의 사용자 값은 버린다(서명이 이긴다). */
export function withSignature(
  userHeaders: Readonly<Record<string, string>>,
  signature: Readonly<Record<string, string>>,
): Record<string, string> {
  if (Object.keys(signature).length === 0) return { ...userHeaders }
  const mine = new Set(Object.keys(signature).map((n) => n.toLowerCase()))
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(userHeaders)) if (!mine.has(name.toLowerCase())) out[name] = value
  return { ...out, ...signature }
}
