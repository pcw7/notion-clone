/**
 * 허용 이메일 도메인의 규칙 — 다듬기 · 공용 메일 목록 (DJ-1 · F-14-10 ③ · 순수 · 서버 전용)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 DJ-1]
 *
 * 모양은 마이그레이션 0230 의 CHECK(`email_domains_well_formed`)와 같아야 한다 — `email-domains.db.test.ts` 가 같은 표본을 둘에 넣어 견준다.
 * `node:url` 을 가져오므로 화면에서 부르지 않는다.
 */

import { domainToASCII } from 'node:url'

const DOMAIN_SHAPE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

export const MAX_ALLOWED_EMAIL_DOMAINS = 10

/**
 * 누구나 주소를 만들 수 있는 메일(공용 · 일회용) — 넣을 수 없고, **참여할 때도 다시 본다**(목록이 늘면 이미 적어 둔 것도 통하지 않는다).
 */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com', 'googlemail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'outlook.com', 'outlook.kr', 'hotmail.com',
  'live.com', 'live.co.kr', 'msn.com', 'yahoo.com', 'yahoo.co.kr', 'yahoo.co.jp', 'icloud.com', 'me.com', 'mac.com', 'proton.me',
  'protonmail.com', 'pm.me', 'aol.com', 'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'mail.ru', 'yandex.com', 'yandex.ru', 'qq.com',
  '163.com', '126.com', 'zoho.com', 'fastmail.com', 'tutanota.com', 'tuta.io', 'hey.com', 'korea.com', 'dreamwiz.com', 'empal.com',
  'lycos.co.kr', 'paran.com', 'freechal.com', 'hanmir.com', 'chol.com', 'unitel.co.kr',
  // 일회용 메일
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'temp-mail.org', 'yopmail.com',
]

const PUBLIC = new Set(PUBLIC_EMAIL_DOMAINS)

export const isPublicEmailDomain = (domain: string): boolean => PUBLIC.has(domain)

/**
 * 사람이 적은 글 → 저장하는 도메인(소문자 ASCII · 국제화 도메인은 퓨니코드). 도메인이 아니면 null — 이메일을 통째로 붙여도 뽑지 않는다.
 * `domainToASCII` 는 URL 의 호스트처럼 읽어 `/` · `?` 뒤를 잘라 낼 수 있으므로 그런 글자는 먼저 거른다.
 */
export function normalizeEmailDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replace(/^@/, '').toLowerCase()
  if (text === '' || text.length > 253 || /[\s@/\\:?#%[\]]/.test(text)) return null
  const ascii = domainToASCII(text)
  return ascii.length <= 253 && DOMAIN_SHAPE.test(ascii) ? ascii : null
}
