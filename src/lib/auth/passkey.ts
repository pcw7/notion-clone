/**
 * 패스키(WebAuthn) — 등록 · 로그인 · 목록 · 이름 바꾸기 · 삭제 (F-14-04 · 72번 트랙 PK-1)
 *
 * 정본: 00-canonical-data-model.md §3.2 `credential` · 불변식 A6 · [보강 PK-1]
 *       14-auth-accounts.md F-14-04
 *
 * 패스키는 `credential(kind='passkey')` 한 줄이다. 이 모듈이 그 줄을 쓰는 유일한 곳이다. CBOR · COSE · 서명 검증은 손으로 짜지 않는다 —
 * `@simplewebauthn/server`(MIT)가 한다. 이 모듈은 그 앞뒤(도전값 · 누구의 것인가 · 몇 개까지 · 카운터 · 세션)를 맡는다.
 *
 *   · 등록 — 로그인 세션에서만(위임 · 개인 토큰 거부 — 비밀번호 바꾸기와 같은 규칙). `residentKey=required` · `userVerification=required` ·
 *     `attestation=none`. 사람마다 **다섯 개까지**(A6) — 사용자 행을 `FOR UPDATE` 로 잡고 센 뒤 넣는다(동시 등록 둘이 여섯을 만들지 않게)
 *   · 로그인 — 세션 없음 · 사용자 이름 없이(discoverable). `cred_id` 로 줄을 찾고 → `userHandle` 이 그 줄의 사용자와 같아야 하고 → 사용자가
 *     살아 있어야 하고 → 서명 · 출처 · rpID · UV 를 검증하고 → **카운터가 뒤로 가면 거부**(복제 의심)한다. 못 찾은 것 · 서명 실패 · 도전값
 *     없음은 모두 같은 `invalid_credentials` 다(어느 것인지 밖에 드러내지 않는다)
 *   · 목록 · 이름 바꾸기 · 삭제 — 그 사람 자신의 것만(남의 id 는 `not_found`). 목록에 공개 키 · cred_id 는 없다
 *
 * 세션은 여기서 만들지 않는다 — 라우트가 `establishLogin`(authMethod='passkey' · mfaSatisfied)으로 만든다(셋째 발급자 없음).
 */

import { randomUUID } from 'node:crypto'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'

import { recordAuditIn } from '../audit/audit.ts'
import { query, queryMaybe } from '../db/pool.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { APP_NAME } from '../nav/screen-title.ts'
import { reauthFailure } from './account-email.ts'
import { MAX_PASSKEYS, PASSKEY_LABEL_MAX } from './constants.ts'
import { PASSWORD_FAILURE_LIMIT, PASSWORD_FAILURE_WINDOW_MINUTES } from './password.ts'
import {
  loginChallengeKey,
  newLoginChallengeId,
  putChallenge,
  registrationChallengeKey,
  takeChallenge,
} from './passkey-challenge.ts'
import { isLoginSession, type SessionContext } from './session-context.ts'

// ── 상대방(RP) ────────────────────────────────────────────────────────

export type RelyingParty = { readonly rpID: string; readonly origin: string; readonly rpName: string }

/**
 * 앱 주소(`NEXT_PUBLIC_APP_URL` · 없으면 요청의 출처 — 초대 링크 · 새 기기 알림과 같은 값)에서 RP 를 만든다. `rpID` 는 그 호스트,
 * `expectedOrigin` 은 그 출처 — 둘 다 **요청이 아니라 서버 설정에서** 온다(클라이언트가 말한 출처를 믿지 않는다).
 */
/**
 * RP 의 앱 주소 — `PASSKEY_RP_ORIGIN`(실행할 때의 서버 설정 · 비어 있으면) → `NEXT_PUBLIC_APP_URL` → 요청의 출처. `NEXT_PUBLIC_` 값은 Next 가 빌드 때
 * 서버 번들에 박아 버려 실행할 때 못 바꾼다 — 다른 포트로 서버를 띄우는 e2e(가상 인증기가 그 출처로 서명한다)에서 `expectedOrigin` 이 어긋난다([보강 PK-2] ⑥).
 * 배포에서는 `PASSKEY_RP_ORIGIN` 을 두지 않으면 지금과 같다.
 */
export const passkeyAppUrl = (request: Request): string =>
  process.env.PASSKEY_RP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin

export function relyingPartyFor(appUrl: string): RelyingParty {
  const url = new URL(appUrl)
  return { rpID: url.hostname, origin: url.origin, rpName: APP_NAME }
}

// ── 결과 ──────────────────────────────────────────────────────────────

export type PasskeyFailure =
  /** 로그인 세션이 아니다 — 위임 · API 토큰의 컨텍스트(세션에 매인 명령). */
  | 'session_required'
  /** 도전값 저장소(Valkey)를 쓸 수 없다 — 닫힌 쪽. */
  | 'unavailable'
  /** 이미 다섯 개다(A6). */
  | 'limit_reached'
  /** 이름이 1~60자 문자열이 아니다. */
  | 'invalid_label'
  /** 응답을 검증하지 못했다(도전값 없음 · 만료 · 출처 · rpID · UV · 서명 …). */
  | 'verification_failed'
  /** 이 인증기의 이 패스키는 이미 등록돼 있다. */
  | 'already_registered'
  /** 그 id 의 내 패스키가 없다(남의 것 포함). */
  | 'not_found'
  /** 10분 안에 로그인한 세션이 아니고 지금 비밀번호가 오지 않았다(등록 시작 · 삭제 — 이메일 바꾸기와 같은 재인증). */
  | 'reauth_required'
  | 'wrong_password'
  | 'rate_limited'

export type PasskeyResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: PasskeyFailure }

const fail = (reason: PasskeyFailure) => ({ ok: false, reason }) as const

export type PasskeySummary = {
  readonly id: string
  readonly label: string
  readonly createdAt: Date
  readonly lastUsedAt: Date | null
  readonly backupEligible: boolean
}

// ── 도우미 ────────────────────────────────────────────────────────────

const KNOWN_TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card'])

/** 클라이언트가 말한 transports 중 아는 것만 · 중복 없이. */
function cleanTransports(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((t): t is string => typeof t === 'string' && KNOWN_TRANSPORTS.has(t)))]
}

/** 사용자 id(uuid) → 16바이트. `user.id` 로 로그인 때 `userHandle` 로 돌아온다. */
const userHandleBytes = (userId: string): Uint8Array<ArrayBuffer> =>Uint8Array.from(Buffer.from(userId.replaceAll('-', ''), 'hex'))

const isUniqueViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '23505'

/** 이름: 비었으면 null(기본 이름) · 1~60자(앞뒤 공백 뺀)면 그 값 · 아니면 'invalid'. */
function parseLabel(raw: unknown): string | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') return 'invalid'
  const label = raw.trim()
  if (label === '') return null
  return [...label].length <= PASSKEY_LABEL_MAX ? label : 'invalid'
}

/** 최근 재인증의 문 — 이메일 바꾸기와 같은 것(10분 안의 세션이거나 지금 비밀번호). 통과하면 null. */
async function reauthDenial(ctx: SessionContext, currentPassword: unknown): Promise<PasskeyFailure | null> {
  const denied = await withReadTransaction((tx) => reauthFailure(tx, ctx, currentPassword))
  if (denied === null) return null
  return denied === 'wrong_password' || denied === 'rate_limited' ? denied : 'reauth_required'
}

const recordEvent = async (tx: Tx, ctx: SessionContext, kind: string): Promise<void> => {
  await tx.query(`INSERT INTO auth_event (at, user_id, kind, meta) VALUES (now(), $1, $2, $3)`, [
    ctx.userId,
    kind,
    JSON.stringify({ session_id: ctx.sessionId }),
  ])
  // 감사 로그(F-11-12 · 계정 범위 — 비밀번호 · 2단계 인증과 같은 이벤트) — 이름은 싣지 않는다
  await recordAuditIn(tx, { type: 'account.security_changed', workspaceId: null, actorUserId: ctx.userId, sessionId: ctx.sessionId, metadata: { change: kind } })
}

// ── 등록 ──────────────────────────────────────────────────────────────

/** 등록 시작 — 브라우저에 줄 옵션을 만들고 도전값을 Valkey 에 둔다(그 사람 몫 하나). */
export async function beginPasskeyRegistration(
  ctx: SessionContext,
  rp: RelyingParty,
  input: { readonly currentPassword?: unknown } = {},
): Promise<PasskeyResult<{ readonly options: PublicKeyCredentialCreationOptionsJSON }>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const denied = await reauthDenial(ctx, input.currentPassword)
  if (denied !== null) return fail(denied)
  const me = await queryMaybe<{ name: string; email: string | null }>(
    `SELECT u.name, e.email::text AS email FROM "user" u LEFT JOIN user_email e ON e.id = u.primary_email_id WHERE u.id = $1 AND u.status = 'active'`,
    [ctx.userId],
  )
  if (me === null) return fail('not_found')
  const existing = await query<{ cred_id: Buffer; transports: string[] | null }>(
    `SELECT cred_id, transports FROM credential WHERE user_id = $1 AND kind = 'passkey'`,
    [ctx.userId],
  )
  // 다섯째 뒤는 시작부터 막는다(친절) — 진짜 문은 마무리의 잠금 안이다(A6).
  if (existing.length >= MAX_PASSKEYS) return fail('limit_reached')

  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: me.email ?? ctx.userId,
    userDisplayName: me.name,
    userID: userHandleBytes(ctx.userId),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.cred_id.toString('base64url'), transports: c.transports ?? undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  try {
    await putChallenge(registrationChallengeKey(ctx.userId), options.challenge)
  } catch {
    return fail('unavailable')
  }
  return { ok: true, value: { options } }
}

/**
 * 등록 마무리 — 도전값을 꺼내(한 번만) 응답을 검증하고 한 줄을 넣는다. 사용자 행을 `FOR UPDATE` 로 잡고 센 뒤 넣는다(A6 — 동시 등록이
 * 여섯을 만들지 않는다). 이름은 1~60자(없으면 "패스키 N").
 */
export async function finishPasskeyRegistration(
  ctx: SessionContext,
  input: { readonly response: unknown; readonly label?: unknown },
  rp: RelyingParty,
): Promise<PasskeyResult<PasskeySummary>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const label = parseLabel(input.label)
  if (label === 'invalid') return fail('invalid_label')

  const expectedChallenge = await takeChallenge(registrationChallengeKey(ctx.userId))
  if (expectedChallenge === null) return fail('verification_failed')

  let verified
  try {
    verified = await verifyRegistrationResponse({
      response: input.response as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    })
  } catch {
    return fail('verification_failed')
  }
  if (!verified.verified) return fail('verification_failed')
  const { credential, aaguid, credentialDeviceType } = verified.registrationInfo
  const transports = cleanTransports((input.response as { response?: { transports?: unknown } }).response?.transports)

  try {
    return await withCommandTransaction(async (tx) => {
      // 같은 사람의 동시 등록을 줄 세운다 — 센 뒤 넣는 사이에 다른 등록이 끼지 않게(A6).
      await tx.query(`SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE`, [ctx.userId])
      const count = await tx.queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM credential WHERE user_id = $1 AND kind = 'passkey'`, [ctx.userId])
      if (count.n >= MAX_PASSKEYS) return fail('limit_reached')
      const row = await tx.queryOne<{ id: string; label: string; created_at: Date }>(
        `INSERT INTO credential (id, user_id, kind, cred_id, public_key, sign_count, aaguid, transports, backup_eligible, label, created_at)
         VALUES ($1, $2, 'passkey', $3, $4, $5, $6::uuid, $7, $8, $9, now())
         RETURNING id, label, created_at`,
        [
          randomUUID(),
          ctx.userId,
          Buffer.from(credential.id, 'base64url'),
          Buffer.from(credential.publicKey),
          credential.counter,
          aaguid,
          transports,
          credentialDeviceType === 'multiDevice',
          label ?? `패스키 ${count.n + 1}`,
        ],
      )
      await recordEvent(tx, ctx, 'passkey_added')
      return {
        ok: true,
        value: { id: row.id, label: row.label, createdAt: row.created_at, lastUsedAt: null, backupEligible: credentialDeviceType === 'multiDevice' },
      } as const
    })
  } catch (e) {
    if (isUniqueViolation(e)) return fail('already_registered')
    throw e
  }
}

// ── 목록 · 이름 바꾸기 · 삭제 ─────────────────────────────────────────

/** 내 패스키 목록 — 공개 키 · cred_id 는 내보내지 않는다. */
export async function listPasskeys(ctx: SessionContext): Promise<PasskeyResult<readonly PasskeySummary[]>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const rows = await query<{ id: string; label: string | null; created_at: Date; last_used_at: Date | null; backup_eligible: boolean | null }>(
    `SELECT id, label, created_at, last_used_at, backup_eligible FROM credential WHERE user_id = $1 AND kind = 'passkey' ORDER BY created_at, id`,
    [ctx.userId],
  )
  return {
    ok: true,
    value: rows.map((r) => ({
      id: r.id,
      label: r.label ?? '패스키',
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      backupEligible: r.backup_eligible === true,
    })),
  }
}

/** 이름 바꾸기 — 내 것만(남의 id · 없는 id 는 `not_found`). */
export async function renamePasskey(ctx: SessionContext, passkeyId: string, rawLabel: unknown): Promise<PasskeyResult<PasskeySummary>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const label = parseLabel(rawLabel)
  if (label === null || label === 'invalid') return fail('invalid_label')
  return withCommandTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ id: string; label: string; created_at: Date; last_used_at: Date | null; backup_eligible: boolean | null }>(
      `UPDATE credential SET label = $3 WHERE id = $1 AND user_id = $2 AND kind = 'passkey'
       RETURNING id, label, created_at, last_used_at, backup_eligible`,
      [passkeyId, ctx.userId, label],
    )
    if (row === null) return fail('not_found')
    await recordEvent(tx, ctx, 'passkey_renamed')
    return {
      ok: true,
      value: { id: row.id, label: row.label, createdAt: row.created_at, lastUsedAt: row.last_used_at, backupEligible: row.backup_eligible === true },
    } as const
  })
}

/** 삭제 — 내 것만. 세션 규칙은 등록과 같다(위임 · 개인 토큰 거부). */
export async function removePasskey(
  ctx: SessionContext,
  passkeyId: string,
  input: { readonly currentPassword?: unknown } = {},
): Promise<PasskeyResult<null>> {
  if (!isLoginSession(ctx)) return fail('session_required')
  const denied = await reauthDenial(ctx, input.currentPassword)
  if (denied !== null) return fail(denied)
  return withCommandTransaction(async (tx) => {
    const gone = await tx.query<{ id: string }>(
      `DELETE FROM credential WHERE id = $1 AND user_id = $2 AND kind = 'passkey' RETURNING id`,
      [passkeyId, ctx.userId],
    )
    if (gone.length === 0) return fail('not_found')
    await recordEvent(tx, ctx, 'passkey_removed')
    return { ok: true, value: null } as const
  })
}

// ── 로그인 ────────────────────────────────────────────────────────────

/**
 * 로그인 시작 — `allowCredentials` 없음(사용자 이름 없이 · discoverable) · `userVerification=required`. 도전값은 임의 id 로 Valkey 에
 * 둔다 — 그 id 는 라우트가 쿠키로 준다. Valkey 를 못 쓰면 `unavailable`(패스키 로그인만 막힌다).
 */
export async function beginPasskeyLogin(
  rp: RelyingParty,
): Promise<PasskeyResult<{ readonly options: PublicKeyCredentialRequestOptionsJSON; readonly challengeId: string }>> {
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required' })
  const challengeId = newLoginChallengeId()
  try {
    await putChallenge(loginChallengeKey(challengeId), options.challenge)
  } catch {
    return fail('unavailable')
  }
  return { ok: true, value: { options, challengeId } }
}

export type PasskeyLoginResult =
  | { readonly ok: true; readonly value: { readonly userId: string; readonly email: string } }
  | { readonly ok: false; readonly reason: 'invalid_credentials' | 'too_many_attempts' }

/** 밖에 보이는 실패의 모양 — 하나뿐이다. */
const bad = { ok: false, reason: 'invalid_credentials' } as const

/**
 * 로그인 마무리 — 도전값을 꺼내(한 번만) 응답을 검증하고 들어올 사람을 돌려준다. 세션은 부르는 쪽이 만든다(`establishLogin`).
 *
 * 실패는 모두 `invalid_credentials` 다(못 찾은 자격증명 · 서명 · 출처 · 도전값 없음 · 쿠키 없음 · userHandle 다름 · 지운 계정 · 카운터).
 * 실패는 `auth_event('passkey_failed')` 로 남고, 같은 IP 에서 15분에 10번 틀리면 막는다(`too_many_attempts` — 비밀번호 로그인의 것을 따른다).
 * 카운터가 뒤로 가면 복제 의심으로 `passkey_clone_suspected` 를 남기고 거부한다.
 */
export async function finishPasskeyLogin(
  input: {
    /** 쿠키에서 온 도전값 id — 없으면 null. */
    readonly challengeId: string | null
    readonly response: unknown
    readonly ip: string | null
    readonly userAgent: string | null
  },
  rp: RelyingParty,
): Promise<PasskeyLoginResult> {
  if (input.ip !== null) {
    const recent = await queryMaybe<{ n: number }>(
      `SELECT count(*)::int AS n FROM auth_event
        WHERE ip = $1 AND kind = 'passkey_failed' AND at > now() - make_interval(mins => $2)`,
      [input.ip, PASSWORD_FAILURE_WINDOW_MINUTES],
    )
    if ((recent?.n ?? 0) >= PASSWORD_FAILURE_LIMIT) return { ok: false, reason: 'too_many_attempts' }
  }

  // 도전값은 성패와 무관하게 여기서 소비된다(GETDEL) — 같은 응답을 두 번 쓸 수 없다.
  const expectedChallenge = input.challengeId === null ? null : await takeChallenge(loginChallengeKey(input.challengeId))

  return withTransaction(async (tx) => {
    // 실패는 남아야 한다 — 이 트랜잭션은 거부해도 커밋한다(`withTransaction`).
    const reject = async (userId: string | null, why: string, kind = 'passkey_failed') => {
      await tx.query(`INSERT INTO auth_event (at, user_id, kind, ip, user_agent, meta) VALUES (now(), $1, $2, $3, $4, $5)`, [
        userId,
        kind,
        input.ip,
        input.userAgent,
        JSON.stringify({ reason: why }),
      ])
      return bad
    }

    const response = input.response as AuthenticationResponseJSON | null
    const credIdText = typeof response?.id === 'string' ? response.id : ''
    const handleText = typeof response?.response?.userHandle === 'string' ? response.response.userHandle : ''
    if (expectedChallenge === null) return reject(null, 'no_challenge')
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(credIdText)) return reject(null, 'bad_request')

    // 이 줄을 잡아 둔다 — 같은 패스키의 동시 로그인이 카운터를 서로 덮지 않게.
    const row = await tx.queryMaybe<{
      id: string
      user_id: string
      public_key: Buffer
      sign_count: string | null
      transports: string[] | null
      email: string | null
    }>(
      `SELECT c.id, c.user_id, c.public_key, c.sign_count, c.transports, e.email::text AS email
         FROM credential c
         JOIN "user" u ON u.id = c.user_id AND u.status = 'active'
         LEFT JOIN user_email e ON e.id = u.primary_email_id AND e.verified_at IS NOT NULL
        WHERE c.kind = 'passkey' AND c.cred_id = $1
          FOR UPDATE OF c`,
      [Buffer.from(credIdText, 'base64url')],
    )
    if (row === null || row.email === null) return reject(null, 'unknown_credential')

    // userHandle 은 이 줄의 사용자여야 한다 — 다른 사람의 핸들을 단 응답은 서명이 맞아도 거부.
    if (handleText === '' || !Buffer.from(handleText, 'base64url').equals(Buffer.from(userHandleBytes(row.user_id)))) {
      return reject(row.user_id, 'user_handle_mismatch')
    }

    const storedCounter = Number(row.sign_count ?? 0)
    let verified
    try {
      verified = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        // 카운터는 아래에서 우리가 본다(복제 의심을 감사에 남기려고) — 라이브러리의 검사는 켜지 않는다.
        credential: { id: credIdText, publicKey: Uint8Array.from(row.public_key), counter: 0, transports: row.transports ?? undefined },
        requireUserVerification: true,
      })
    } catch {
      return reject(row.user_id, 'verification_failed')
    }
    if (!verified.verified) return reject(row.user_id, 'verification_failed')

    // 카운터 — 저장된 값과 새 값이 둘 다 0 이 아닌데 새 값이 더 크지 않으면 복제 의심이다(0 은 "세지 않는 인증기").
    const newCounter = verified.authenticationInfo.newCounter
    if (storedCounter !== 0 && newCounter !== 0 && newCounter <= storedCounter) {
      await recordAuditIn(tx, {
        type: 'account.security_changed',
        workspaceId: null,
        actorUserId: row.user_id,
        sessionId: null,
        metadata: { change: 'passkey_clone_suspected' },
      })
      return reject(row.user_id, 'counter_regressed', 'passkey_clone_suspected')
    }

    await tx.query(`UPDATE credential SET sign_count = $2, last_used_at = now() WHERE id = $1`, [row.id, newCounter])
    return { ok: true, value: { userId: row.user_id, email: row.email } } as const
  })
}
