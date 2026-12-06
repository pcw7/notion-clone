/**
 * AWS Signature Version 4 — S3 용 · F-09-08 · 정본 [보강 R2-1]
 *
 * 순수 모듈이다(`node:crypto` 만 쓴다 — 새 의존성 없음). 시계 · 네트워크 · 환경 변수를
 * 읽지 않는다: 시각은 인자로 받는다. 그래서 AWS 문서의 시험 벡터와 바이트 단위로
 * 맞춰 볼 수 있다(`s3-sign.test.ts`).
 *
 * 두 가지 서명만 한다.
 *  - `signRequest` — 요청 머리글 서명(PUT · GET · DELETE)
 *  - `presignGet` — 쿼리 문자열 서명(미리 서명한 GET)
 */

import { createHash, createHmac } from 'node:crypto'

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

/** 미리 서명한 URL 의 최대 유효 시간 — S3 가 7일을 넘기면 거부한다. */
export const MAX_PRESIGN_SECONDS = 604800

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

/**
 * RFC 3986 URI 인코딩. 비예약 문자(`A-Za-z0-9-_.~`)만 그대로 둔다.
 * `encodeURIComponent` 는 `!'()*` 를 남기므로 따로 인코딩한다.
 * `keepSlash` 면 `/` 를 그대로 둔다 — S3 의 경로(키 이름)가 그렇다.
 */
export function uriEncode(s: string, keepSlash: boolean): string {
  let out = ''
  for (const ch of s) {
    if (/^[A-Za-z0-9\-_.~]$/.test(ch)) out += ch
    else if (ch === '/' && keepSlash) out += ch
    else
      out += Buffer.from(ch, 'utf8')
        .reduce((acc, b) => acc + '%' + b.toString(16).toUpperCase().padStart(2, '0'), '')
  }
  return out
}

/** `20130524T000000Z` 꼴. */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function signingKey(secret: string, day: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac('AWS4' + secret, day), region), service), 'aws4_request')
}

function canonicalQuery(query: Record<string, string>): string {
  return Object.entries(query)
    .map(([k, v]) => [uriEncode(k, false), uriEncode(v, false)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

export type Credentials = {
  accessKeyId: string
  secretAccessKey: string
  region: string
  /** 기본 's3'. */
  service?: string
}

export type SignRequestInput = Credentials & {
  method: string
  /** `Host` 머리글 값(포트가 기본이 아니면 포트 포함). */
  host: string
  /** 인코딩 전의 경로 — `/` 로 시작한다(예: `/bucket/ws/한글 파일.png`). */
  path: string
  query?: Record<string, string>
  /** 서명에 넣을 추가 머리글(`host` · `x-amz-*` 는 여기서 만든다). 이름은 소문자로 취급한다. */
  headers?: Record<string, string>
  /** 몸의 sha256 hex. 빈 몸이면 `EMPTY_SHA256`. */
  payloadHash: string
  date: Date
}

export type SignedRequest = {
  /** 요청에 그대로 붙일 머리글(`host` 제외 — 전송 계층이 채운다). */
  headers: Record<string, string>
  canonicalRequest: string
  stringToSign: string
  signature: string
}

export function signRequest(input: SignRequestInput): SignedRequest {
  const service = input.service ?? 's3'
  const stamp = amzDate(input.date)
  const day = stamp.slice(0, 8)
  const scope = `${day}/${input.region}/${service}/aws4_request`

  const signed: Record<string, string> = { host: input.host }
  for (const [k, v] of Object.entries(input.headers ?? {})) signed[k.toLowerCase()] = v.trim()
  signed['x-amz-content-sha256'] = input.payloadHash
  signed['x-amz-date'] = stamp

  const names = Object.keys(signed).sort()
  const canonicalHeaders = names.map((n) => `${n}:${signed[n]}\n`).join('')
  const signedHeaders = names.join(';')

  const canonicalRequest = [
    input.method.toUpperCase(),
    uriEncode(input.path, true),
    canonicalQuery(input.query ?? {}),
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join('\n')

  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = hmac(signingKey(input.secretAccessKey, day, input.region, service), stringToSign).toString('hex')

  const headers: Record<string, string> = {}
  for (const n of names) if (n !== 'host') headers[n] = signed[n]
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return { headers, canonicalRequest, stringToSign, signature }
}

export type PresignGetInput = Credentials & {
  host: string
  path: string
  expiresSec: number
  /** `response-content-type` · `response-content-disposition` 같은 덮어쓰기. */
  query?: Record<string, string>
  date: Date
}

/** 미리 서명한 GET 의 쿼리 문자열(`?` 없이). 호스트 · 경로는 부르는 쪽이 붙인다. */
export function presignGet(input: PresignGetInput): { queryString: string; signature: string; canonicalRequest: string; stringToSign: string } {
  if (!Number.isInteger(input.expiresSec) || input.expiresSec < 1 || input.expiresSec > MAX_PRESIGN_SECONDS) {
    throw new Error(`만료 시간은 1~${MAX_PRESIGN_SECONDS}초여야 합니다: ${input.expiresSec}`)
  }
  const service = input.service ?? 's3'
  const stamp = amzDate(input.date)
  const day = stamp.slice(0, 8)
  const scope = `${day}/${input.region}/${service}/aws4_request`

  const query: Record<string, string> = {
    ...(input.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${input.accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(input.expiresSec),
    'X-Amz-SignedHeaders': 'host',
  }
  const cq = canonicalQuery(query)
  const canonicalRequest = ['GET', uriEncode(input.path, true), cq, `host:${input.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = hmac(signingKey(input.secretAccessKey, day, input.region, service), stringToSign).toString('hex')
  return { queryString: `${cq}&X-Amz-Signature=${signature}`, signature, canonicalRequest, stringToSign }
}
