/**
 * 소프트웨어 패스키 인증기 — 시험 도우미 (72번 트랙 PK-1 · F-14-04)
 *
 * 브라우저 없이 서버의 등록 · 로그인을 시험하려고 인증기를 흉내 낸다: `node:crypto` 로 ES256 키쌍을 만들고 `authenticatorData` ·
 * `clientDataJSON` · `attestationObject`(fmt `none`) · 로그인 서명(`authData ‖ sha256(clientDataJSON)`)을 직접 만든다. CBOR 는 이 파일의
 * 작은 인코더(맵 · 바이트 · 글 · 정수)로 쓴다 — 라이브러리의 하위 의존성에 기대지 않는다. PK-2 의 단위 시험도 쓴다.
 *
 * 응답은 브라우저가 서버로 보내는 JSON 모양(`RegistrationResponseJSON` · `AuthenticationResponseJSON`)이다. 시험이 일부러 틀리게
 * 만들 수 있도록 출처 · rpID · 도전값 · UV · 카운터 · userHandle 을 덮어쓸 수 있다.
 */

import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

// ── 아주 작은 CBOR 인코더 ─────────────────────────────────────────────

type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n])
  if (n < 256) return Buffer.from([(major << 5) | 24, n])
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff])
  throw new Error('이 시험 인코더가 다루는 크기를 넘었다')
}

export function cborEncode(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === 'string') {
    const b = Buffer.from(value, 'utf8')
    return Buffer.concat([head(3, b.length), b])
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value])
  const parts: Buffer[] = [head(5, value.size)]
  for (const [k, v] of value) parts.push(cborEncode(k), cborEncode(v))
  return Buffer.concat(parts)
}

// ── 인증기 ────────────────────────────────────────────────────────────

const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest()
const b64u = (data: Uint8Array): string => Buffer.from(data).toString('base64url')

const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_BE = 0x08
const FLAG_BS = 0x10
const FLAG_AT = 0x40

export type SoftOptions = {
  /** 응답에 적는 출처(기본: 옵션을 받은 곳의 `http://localhost:3000`). 다른 값으로 "다른 출처" 를 만든다. */
  readonly origin?: string
  /** authenticatorData 의 rpIdHash 에 쓰는 rpID — 다르게 주면 "다른 rpID". */
  readonly rpID?: string
  /** 도전값을 덮어쓴다 — 옵션의 것이 아닌 값으로 서명한다. */
  readonly challenge?: string
  /** 사용자 확인 플래그(기본 true). false 면 UP 만 선다. */
  readonly uv?: boolean
  /** 서명 횟수 값(기본: 인증기가 쓸 때마다 하나씩 올린다). */
  readonly counter?: number
  /** 로그인 응답의 userHandle(base64url)을 덮어쓴다 — `null` 이면 싣지 않는다. */
  readonly userHandle?: string | null
}

export class SoftAuthenticator {
  readonly credentialId: Buffer = randomBytes(32)
  /** 이 인증기가 아는 사용자 핸들 — 등록 옵션의 `user.id`(base64url). 등록 전에는 null. */
  userHandle: string | null = null
  /** 다음 서명에 쓸 횟수(쓸 때마다 올린다). */
  counter = 0
  readonly aaguid: Buffer = Buffer.alloc(16)
  private readonly privateKey: KeyObject
  private readonly cosePublicKey: Buffer
  readonly defaultOrigin: string
  readonly defaultRpID: string

  constructor(opts: { readonly origin?: string; readonly rpID?: string } = {}) {
    this.defaultOrigin = opts.origin ?? 'http://localhost:3000'
    this.defaultRpID = opts.rpID ?? new URL(this.defaultOrigin).hostname
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.privateKey = createPrivateKey(privateKey.export({ format: 'pem', type: 'pkcs8' }))
    const jwk = privateKey.export({ format: 'jwk' })
    // COSE_Key — kty=EC2(2) · alg=ES256(-7) · crv=P-256(1) · x · y
    this.cosePublicKey = cborEncode(
      new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, 'base64url')],
        [-3, Buffer.from(jwk.y!, 'base64url')],
      ]),
    )
  }

  private authData(o: SoftOptions, withCredential: boolean): { data: Buffer; counter: number } {
    const rpIdHash = sha256(o.rpID ?? this.defaultRpID)
    let flags = FLAG_UP | FLAG_BE | FLAG_BS
    if (o.uv !== false) flags |= FLAG_UV
    if (withCredential) flags |= FLAG_AT
    const counter = o.counter ?? ++this.counter
    const counterBytes = Buffer.alloc(4)
    counterBytes.writeUInt32BE(counter)
    const parts = [rpIdHash, Buffer.from([flags]), counterBytes]
    if (withCredential) {
      const idLen = Buffer.alloc(2)
      idLen.writeUInt16BE(this.credentialId.length)
      parts.push(this.aaguid, idLen, this.credentialId, this.cosePublicKey)
    }
    return { data: Buffer.concat(parts), counter }
  }

  private clientData(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8')
  }

  /** 등록 응답 — `navigator.credentials.create` 의 JSON 결과. */
  register(options: { readonly challenge: string; readonly user: { readonly id: string } }, o: SoftOptions = {}) {
    this.userHandle = options.user.id
    const { data } = this.authData(o, true)
    const clientDataJSON = this.clientData('webauthn.create', o.challenge ?? options.challenge, o.origin ?? this.defaultOrigin)
    const attestationObject = cborEncode(
      new Map<Cbor, Cbor>([
        ['fmt', 'none'],
        ['attStmt', new Map<Cbor, Cbor>()],
        ['authData', data],
      ]),
    )
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: 'public-key' as const,
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal', 'hybrid'] },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
    }
  }

  /** 로그인 응답 — `navigator.credentials.get` 의 JSON 결과(서명 포함). */
  authenticate(options: { readonly challenge: string }, o: SoftOptions = {}) {
    const { data } = this.authData(o, false)
    const clientDataJSON = this.clientData('webauthn.get', o.challenge ?? options.challenge, o.origin ?? this.defaultOrigin)
    const signature = sign('sha256', Buffer.concat([data, sha256(clientDataJSON)]), this.privateKey)
    const handle = o.userHandle === undefined ? this.userHandle : o.userHandle
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: 'public-key' as const,
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(data),
        signature: b64u(signature),
        ...(handle === null ? {} : { userHandle: handle }),
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
    }
  }
}
