/**
 * 패스키(WebAuthn) — 등록 · 로그인 · 목록 · 이름 바꾸기 · 삭제 (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] · 불변식 A6 · 시험 도우미 `testing/soft-authenticator.ts`(소프트웨어 인증기)
 *
 *   ① 등록 → 목록 → 로그인 → 세션 `auth_method='passkey'` · UV 를 요구한 패스키는 TOTP 단계를 건너뛴다
 *   ② 로그인 거부 — 다른 출처 · 다른 rpID · 다른 도전값 · **같은 도전값 두 번**(GETDEL) · UV 없음 · **카운터 뒤로** · 정지 · 지운 사용자 ·
 *      **userHandle 이 다른 사람** · 쿠키 없음 · 모르는 자격증명 — 모두 같은 모양의 실패 · 속도 제한
 *   ③ 등록 거부 — 다른 출처 · UV 없음 · 도전값 두 번 · 시작 없이 · 같은 패스키 두 번
 *   ④ A6 — 여섯째 거부 · **동시 등록 둘이 다섯째 자리 하나를 두고 하나만**
 *   ⑤ 세션 규칙 — 개인 토큰 · 위임 컨텍스트는 등록 · 삭제 · 이름 · 목록 거부 · 재인증 · 남의 것은 not_found
 *   ⑥ 목록에 공개 키 · cred_id 가 없다 · 이름 규칙
 *
 * 반사실(직접 해 보고 되돌렸다): GETDEL → GET 이면 ②의 "같은 도전값 두 번" · ③의 "도전값 두 번" · 다섯 개 검사(잠금 안)를 빼면 ④ ·
 * 카운터 검사를 빼면 ② 의 "카운터 뒤로" · userHandle 대조를 빼면 ② 의 "userHandle".
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createApiToken } from '../api/api-token.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { getValkey } from '../valkey.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { SoftAuthenticator, type SoftOptions } from '../testing/soft-authenticator.ts'
import { establishLogin } from './establish-login.ts'
import {
  beginPasskeyLogin,
  beginPasskeyRegistration,
  finishPasskeyLogin,
  finishPasskeyRegistration,
  listPasskeys,
  relyingPartyFor,
  removePasskey,
  renamePasskey,
} from './passkey.ts'
import { loginChallengeKey, registrationChallengeKey } from './passkey-challenge.ts'
import { resolveSessionContext, type SessionContext } from './session-context.ts'
import { PASSWORD_FAILURE_LIMIT } from './password.ts'
import { MAX_PASSKEYS } from './constants.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
const APP = 'http://localhost:3000'
const rp = relyingPartyFor(APP)
const INVALID = { ok: false, reason: 'invalid_credentials' } as const

let skipReason = ''
let fx: Fixture
let tokenCtx: SessionContext

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  try {
    await getValkey().ping()
  } catch (e) {
    skipReason = `Valkey 가 붙지 않는다: ${String(e)}`
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  const made = await createApiToken(fx.owner.ctx, { name: 'PK-1' })
  if (!made.ok) throw new Error(made.reason)
  const resolved = await resolveSessionContext({ apiToken: made.value.token })
  if (!resolved.ok) throw new Error(resolved.reason)
  tokenCtx = resolved.context
})

after(async () => {
  if (!skipReason) {
    const { closeValkey } = await import('../valkey.ts')
    const { closePool } = await import('../db/pool.ts')
    await closeValkey()
    await closePool()
  }
})

const person = async (name = '패스키의 사람') => joinAs(fx.workspaceId, await createUser(name), 'member')

/** 등록 한 번(시작 → 인증기 → 마무리). 응답을 `o` 로 틀리게 만들 수 있다. */
async function register(who: Actor, auth: SoftAuthenticator, o: SoftOptions = {}, label?: unknown) {
  const begun = await beginPasskeyRegistration(who.ctx, rp)
  if (!begun.ok) return begun
  return finishPasskeyRegistration(who.ctx, { response: auth.register(begun.value.options, o), label }, rp)
}

/** 등록이 성공해야 하는 자리. */
async function registered(who: Actor, auth = new SoftAuthenticator(), label?: unknown) {
  const r = await register(who, auth, {}, label)
  assert.equal(r.ok, true, JSON.stringify(r))
  return auth
}

/** 로그인 한 번(시작 → 인증기 → 마무리) — 인증기가 서명하기 전에 `mutate` 가 옵션을 고칠 수 있다. */
async function loginWith(auth: SoftAuthenticator, o: SoftOptions = {}, ip: string | null = null) {
  const begun = await beginPasskeyLogin(rp)
  assert.equal(begun.ok, true)
  if (!begun.ok) throw new Error('unreachable')
  return finishPasskeyLogin(
    { challengeId: begun.value.challengeId, response: auth.authenticate(begun.value.options, o), ip, userAgent: 'node:test' },
    rp,
  )
}

const passkeyRows = (userId: string) =>
  query<{ id: string; sign_count: string; last_used_at: Date | null; transports: string[]; backup_eligible: boolean; label: string }>(
    `SELECT id, sign_count, last_used_at, transports, backup_eligible, label FROM credential WHERE user_id = $1 AND kind = 'passkey' ORDER BY created_at`,
    [userId],
  )
const eventCount = async (userId: string, kind: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM auth_event WHERE user_id = $1 AND kind = $2`, [userId, kind]))[0]!.n

describe('① 등록 → 목록 → 로그인', () => {
  test('★ 등록한 패스키로 로그인한다 — 세션 auth_method=passkey · 카운터 · 마지막 사용', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)

    const rows = await passkeyRows(who.userId)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.label, '패스키 1')
    assert.deepEqual(rows[0]!.transports, ['internal', 'hybrid'])
    assert.equal(rows[0]!.backup_eligible, true) // 소프트 인증기는 BE 플래그를 세운다
    assert.equal(rows[0]!.last_used_at, null)

    const found = await loginWith(auth)
    assert.deepEqual(found, { ok: true, value: { userId: who.userId, email: who.email } })

    const login = await establishLogin({
      email: who.email,
      existingUserId: who.userId,
      authMethod: 'passkey',
      ip: null,
      userAgent: 'node:test',
      mfaSatisfied: true,
    })
    const session = await query<{ auth_method: string; mfa_satisfied: boolean }>(`SELECT auth_method, mfa_satisfied FROM user_session WHERE id = $1`, [
      login.session.sessionId,
    ])
    assert.deepEqual(session[0], { auth_method: 'passkey', mfa_satisfied: true })

    const after = await passkeyRows(who.userId)
    assert.equal(Number(after[0]!.sign_count), 2) // 등록 때 1 · 로그인 때 2
    assert.ok(after[0]!.last_used_at !== null)
    assert.equal(await eventCount(who.userId, 'passkey_added'), 1)
  })

  test('★ 2단계 인증을 켠 사람도 패스키로는 TOTP 단계 없이 들어온다 — 코드 세션은 막힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    await query(`INSERT INTO mfa_method (id, user_id, kind, label, totp_secret, confirmed_at, created_at) VALUES (gen_random_uuid(), $1, 'totp', 't', '\\x00', now(), now())`, [
      who.userId,
    ])
    const found = await loginWith(auth)
    assert.equal(found.ok, true)
    const viaPasskey = await establishLogin({ email: who.email, existingUserId: who.userId, authMethod: 'passkey', ip: null, userAgent: 't', mfaSatisfied: true })
    const ok = await resolveSessionContext(viaPasskey.session.token, fx.workspaceId)
    assert.equal(ok.ok, true, '패스키 세션은 둘째 단계 없이 들어온다')

    const viaCode = await establishLogin({ email: who.email, existingUserId: who.userId, authMethod: 'login_code', ip: null, userAgent: 't' })
    const blocked = await resolveSessionContext(viaCode.session.token, fx.workspaceId)
    assert.deepEqual(blocked.ok ? null : blocked.reason, 'mfa_required')
  })
})

describe('② 로그인 거부 — 모두 같은 모양의 실패', () => {
  test('★ 다른 출처 · 다른 rpID · 다른 도전값 · UV 없음 · 서명 아닌 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    assert.deepEqual(await loginWith(auth, { origin: 'https://evil.example' }), INVALID)
    assert.deepEqual(await loginWith(auth, { rpID: 'evil.example' }), INVALID)
    assert.deepEqual(await loginWith(auth, { challenge: Buffer.from('다른 도전값').toString('base64url') }), INVALID)
    assert.deepEqual(await loginWith(auth, { uv: false }), INVALID)
    // 다른 키로 서명한 응답 — 같은 자격증명 id · 다른 인증기
    const forger = new SoftAuthenticator()
    Object.defineProperty(forger, 'credentialId', { value: auth.credentialId })
    forger.userHandle = auth.userHandle
    assert.deepEqual(await loginWith(forger), INVALID)
    // 그리고 정직한 인증기는 여전히 들어온다
    assert.equal((await loginWith(auth)).ok, true)
  })

  test('★ 같은 도전값을 두 번 쓰지 못한다(GETDEL)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    const begun = await beginPasskeyLogin(rp)
    if (!begun.ok) throw new Error('begin')
    const response = auth.authenticate(begun.value.options)
    const input = { challengeId: begun.value.challengeId, response, ip: null, userAgent: 't' }
    assert.equal((await finishPasskeyLogin(input, rp)).ok, true)
    assert.deepEqual(await finishPasskeyLogin(input, rp), INVALID, '같은 응답을 다시 보내면 도전값이 이미 없다')
    assert.equal(await getValkey().get(loginChallengeKey(begun.value.challengeId)), null)
  })

  test('★ 카운터가 뒤로 가면 거부하고 복제 의심을 남긴다 — 0 은 "세지 않는 인증기"라 통과', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    assert.equal((await loginWith(auth, { counter: 10 })).ok, true)
    assert.deepEqual(await loginWith(auth, { counter: 5 }), INVALID, '뒤로')
    assert.deepEqual(await loginWith(auth, { counter: 10 }), INVALID, '같은 값')
    assert.equal(await eventCount(who.userId, 'passkey_clone_suspected'), 2)
    assert.equal(Number((await passkeyRows(who.userId))[0]!.sign_count), 10, '거부한 로그인은 카운터를 바꾸지 않는다')
    assert.equal((await loginWith(auth, { counter: 11 })).ok, true)

    // 세지 않는 인증기(카운터 0 · 0)
    const flat = new SoftAuthenticator()
    const whoFlat = await person()
    assert.equal((await register(whoFlat, flat, { counter: 0 })).ok, true)
    assert.equal((await loginWith(flat, { counter: 0 })).ok, true)
    assert.equal((await loginWith(flat, { counter: 0 })).ok, true)
  })

  test('★ userHandle 이 그 줄의 사용자와 다르면 서명이 맞아도 거부 — 없어도 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await person('에이')
    const b = await person('비')
    const authA = await registered(a)
    const authB = await registered(b)
    assert.deepEqual(await loginWith(authA, { userHandle: authB.userHandle }), INVALID)
    assert.deepEqual(await loginWith(authA, { userHandle: null }), INVALID)
    assert.equal((await loginWith(authA)).ok, true)
  })

  test('★ 정지 · 지운 사용자는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    for (const status of ['suspended', 'deleted']) {
      const who = await person()
      const auth = await registered(who)
      assert.equal((await loginWith(auth)).ok, true)
      await query(`UPDATE "user" SET status = $2 WHERE id = $1`, [who.userId, status])
      assert.deepEqual(await loginWith(auth), INVALID, status)
    }
  })

  test('★ 쿠키(도전값 id) 없음 · 모르는 자격증명 · 엉뚱한 본문도 같은 실패', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    const begun = await beginPasskeyLogin(rp)
    if (!begun.ok) throw new Error('begin')
    const response = auth.authenticate(begun.value.options)
    assert.deepEqual(await finishPasskeyLogin({ challengeId: null, response, ip: null, userAgent: 't' }, rp), INVALID)
    assert.deepEqual(await finishPasskeyLogin({ challengeId: 'x'.repeat(43), response, ip: null, userAgent: 't' }, rp), INVALID)
    assert.deepEqual(await loginWith(new SoftAuthenticator()), INVALID, '등록한 적 없는 인증기')
    const b2 = await beginPasskeyLogin(rp)
    if (!b2.ok) throw new Error('begin')
    for (const junk of [null, 'x', 42, {}, { id: 5 }, { id: 'a', response: 3 }]) {
      assert.deepEqual(await finishPasskeyLogin({ challengeId: b2.value.challengeId, response: junk, ip: null, userAgent: 't' }, rp), INVALID)
    }
  })

  test('같은 IP 에서 15분에 10번 틀리면 맞아도 막는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who)
    // 실패는 DB 에 15분 남는다 — 돌 때마다 다른 주소로(다시 돌려도 앞의 실패를 세지 않게)
    const ip = `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i++) assert.deepEqual(await loginWith(auth, { uv: false }, ip), INVALID)
    assert.deepEqual(await loginWith(auth, {}, ip), { ok: false, reason: 'too_many_attempts' })
    assert.equal((await loginWith(auth, {}, null)).ok, true, '다른 곳에서는 들어온다')
  })
})

describe('③ 등록 거부', () => {
  test('★ 다른 출처 · UV 없음 · 시작 없이 · 도전값 두 번 · 같은 패스키 두 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    assert.deepEqual(await register(who, new SoftAuthenticator(), { origin: 'https://evil.example' }), { ok: false, reason: 'verification_failed' })
    assert.deepEqual(await register(who, new SoftAuthenticator(), { rpID: 'evil.example' }), { ok: false, reason: 'verification_failed' })
    assert.deepEqual(await register(who, new SoftAuthenticator(), { uv: false }), { ok: false, reason: 'verification_failed' })
    assert.deepEqual(await register(who, new SoftAuthenticator(), { challenge: 'AAAA' }), { ok: false, reason: 'verification_failed' })

    // 시작 없이 마무리
    const stray = new SoftAuthenticator()
    const fake = stray.register({ challenge: 'AAAA', user: { id: 'AAAA' } })
    assert.deepEqual(await finishPasskeyRegistration(who.ctx, { response: fake }, rp), { ok: false, reason: 'verification_failed' })

    // 도전값 두 번
    const auth = new SoftAuthenticator()
    const begun = await beginPasskeyRegistration(who.ctx, rp)
    if (!begun.ok) throw new Error('begin')
    const response = auth.register(begun.value.options)
    assert.equal((await finishPasskeyRegistration(who.ctx, { response }, rp)).ok, true)
    assert.deepEqual(await finishPasskeyRegistration(who.ctx, { response }, rp), { ok: false, reason: 'verification_failed' })
    assert.equal(await getValkey().get(registrationChallengeKey(who.userId)), null)
    assert.equal((await passkeyRows(who.userId)).length, 1, '거부된 등록은 한 줄도 남기지 않는다')

    // 같은 패스키를 다시 — 새 도전값이어도 같은 cred_id 는 이미 있다
    assert.deepEqual(await register(who, auth), { ok: false, reason: 'already_registered' })
    assert.equal((await passkeyRows(who.userId)).length, 1)
  })

  test('등록 옵션 — 거주 키 · UV 필수 · 증명 없음 · 기존 패스키 제외 · userID 는 사용자 id 의 바이트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const first = await registered(who)
    const begun = await beginPasskeyRegistration(who.ctx, rp)
    if (!begun.ok) throw new Error('begin')
    const o = begun.value.options
    assert.equal(o.authenticatorSelection?.residentKey, 'required')
    assert.equal(o.authenticatorSelection?.userVerification, 'required')
    assert.equal(o.attestation, 'none')
    assert.equal(o.rp.id, 'localhost')
    assert.deepEqual(
      o.excludeCredentials?.map((c) => c.id),
      [first.credentialId.toString('base64url')],
    )
    assert.equal(o.user.id, Buffer.from(who.userId.replaceAll('-', ''), 'hex').toString('base64url'))
  })
})

describe('④ A6 — 사람마다 다섯 개까지', () => {
  test('★ 여섯째는 시작 · 마무리 모두 limit_reached', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    for (let i = 0; i < MAX_PASSKEYS; i++) await registered(who)
    assert.deepEqual(await beginPasskeyRegistration(who.ctx, rp), { ok: false, reason: 'limit_reached' })
    assert.equal((await passkeyRows(who.userId)).length, MAX_PASSKEYS)
    // 시작을 건너뛰고 마무리만 해도(도전값을 직접 둔다) 잠금 안의 검사가 막는다
    const auth = new SoftAuthenticator()
    const challenge = Buffer.from('여섯째').toString('base64url')
    await getValkey().set(registrationChallengeKey(who.userId), challenge, 'EX', 60)
    const sixth = await finishPasskeyRegistration(who.ctx, { response: auth.register({ challenge, user: { id: 'AAAA' } }) }, rp)
    assert.deepEqual(sixth, { ok: false, reason: 'limit_reached' })
    assert.equal((await passkeyRows(who.userId)).length, MAX_PASSKEYS)
    // 하나를 지우면 다시 더한다
    const rows = await passkeyRows(who.userId)
    assert.equal((await removePasskey(who.ctx, rows[0]!.id)).ok, true)
    await registered(who)
  })

  test('★ 동시 등록 둘이 다섯째 자리 하나를 두고 — 하나만 들어간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    for (let i = 0; i < MAX_PASSKEYS - 1; i++) await registered(who)

    // 사용자 행 잠금을 쥔 채로 두 등록을 모두 잠금 앞까지 보낸다 — 풀리면 둘이 한꺼번에 센다.
    const outcomes = await withTransaction(async (tx) => {
      await tx.query(`SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE`, [who.userId])
      const flow = async () => {
        const auth = new SoftAuthenticator()
        const begun = await beginPasskeyRegistration(who.ctx, rp)
        if (!begun.ok) return begun
        const response = auth.register(begun.value.options)
        return finishPasskeyRegistration(who.ctx, { response }, rp)
      }
      // 둘째 흐름은 첫째가 도전값을 꺼낸 뒤에 시작한다(도전값은 사람마다 하나 · 일회용이므로).
      const key = registrationChallengeKey(who.userId)
      const auth1 = new SoftAuthenticator()
      const begun1 = await beginPasskeyRegistration(who.ctx, rp)
      if (!begun1.ok) throw new Error('begin')
      const first = finishPasskeyRegistration(who.ctx, { response: auth1.register(begun1.value.options) }, rp)
      await waitFor(async () => (await getValkey().exists(key)) === 0) // 첫째가 도전값을 꺼냈다 — 이제 잠금 앞에서 기다린다
      const second = flow() // 둘째의 시작 · 마무리도 같은 잠금 앞에 선다
      await new Promise((r) => setTimeout(r, 600))
      return { first, second }
    }).then(async (pair) => Promise.all([pair.first, pair.second]))

    const oks = outcomes.filter((o) => o.ok).length
    assert.equal(oks, 1, JSON.stringify(outcomes))
    assert.equal(outcomes.find((o) => !o.ok && o.reason === 'limit_reached') !== undefined, true, JSON.stringify(outcomes))
    assert.equal((await passkeyRows(who.userId)).length, MAX_PASSKEYS)
  })
})

async function waitFor(cond: () => Promise<boolean>, ms = 5000): Promise<void> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await cond()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('기다린 조건이 오지 않았다')
}

describe('⑤ 세션 규칙 · 남의 것', () => {
  test('★ 개인 토큰 · 위임 컨텍스트는 등록 · 삭제 · 이름 · 목록을 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    await registered(who)
    const id = (await passkeyRows(who.userId))[0]!.id
    const delegated = { ...who.ctx, delegation: { automationId: 'a', kind: 'db_automation' } } as unknown as SessionContext
    const tokenOfMine = { ...who.ctx, apiToken: { tokenId: tokenCtx.apiToken!.tokenId, capabilities: [] } } as unknown as SessionContext
    for (const ctx of [tokenCtx, delegated, tokenOfMine]) {
      const denied = { ok: false, reason: 'session_required' }
      assert.deepEqual(await beginPasskeyRegistration(ctx, rp), denied)
      assert.deepEqual(await finishPasskeyRegistration(ctx, { response: {} }, rp), denied)
      assert.deepEqual(await listPasskeys(ctx), denied)
      assert.deepEqual(await renamePasskey(ctx, id, '바꿈'), denied)
      assert.deepEqual(await removePasskey(ctx, id), denied)
    }
    assert.equal((await passkeyRows(who.userId)).length, 1, '아무것도 지워지지 않았다')
  })

  test('★ 남의 패스키 이름 바꾸기 · 삭제는 not_found — 없는 id 도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await person('에이')
    const b = await person('비')
    await registered(a)
    const idOfA = (await passkeyRows(a.userId))[0]!.id
    assert.deepEqual(await renamePasskey(b.ctx, idOfA, '가로챔'), { ok: false, reason: 'not_found' })
    assert.deepEqual(await removePasskey(b.ctx, idOfA), { ok: false, reason: 'not_found' })
    assert.deepEqual(await removePasskey(b.ctx, '00000000-0000-4000-8000-000000000000'), { ok: false, reason: 'not_found' })
    const rows = await passkeyRows(a.userId)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.label, '패스키 1')
    const listed = await listPasskeys(b.ctx)
    assert.ok(listed.ok)
    assert.deepEqual(listed.value, [])
  })

  test('재인증 — 10분 넘은 세션은 등록 시작 · 삭제에 지금 비밀번호가 필요하다(없으면 reauth_required)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    await registered(who)
    const id = (await passkeyRows(who.userId))[0]!.id
    await query(`UPDATE user_session SET created_at = now() - interval '1 hour' WHERE id = $1`, [who.ctx.sessionId])
    assert.deepEqual(await beginPasskeyRegistration(who.ctx, rp), { ok: false, reason: 'reauth_required' })
    assert.deepEqual(await removePasskey(who.ctx, id), { ok: false, reason: 'reauth_required' })
    assert.equal((await passkeyRows(who.userId)).length, 1)
    // 이름 바꾸기 · 목록은 묻지 않는다
    assert.equal((await renamePasskey(who.ctx, id, '새 이름')).ok, true)
    assert.equal((await listPasskeys(who.ctx)).ok, true)
  })

  test('지우기 · 이름 바꾸기는 감사에 남는다(이름은 싣지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    await registered(who)
    const id = (await passkeyRows(who.userId))[0]!.id
    await renamePasskey(who.ctx, id, '비밀 이름')
    await removePasskey(who.ctx, id)
    assert.equal(await eventCount(who.userId, 'passkey_renamed'), 1)
    assert.equal(await eventCount(who.userId, 'passkey_removed'), 1)
    const audit = await query<{ metadata: { change: string } }>(
      `SELECT metadata FROM audit_event WHERE actor_user_id = $1 AND event_type = 'account.security_changed' ORDER BY occurred_at, id`,
      [who.userId],
    )
    assert.deepEqual(
      audit.map((a) => a.metadata.change),
      ['passkey_added', 'passkey_renamed', 'passkey_removed'],
    )
    assert.equal(JSON.stringify(audit).includes('비밀 이름'), false)
  })
})

describe('⑥ 목록 · 이름', () => {
  test('★ 목록에는 id · 이름 · 시각 · 백업 가능만 — 공개 키 · cred_id 가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    const auth = await registered(who, new SoftAuthenticator(), '  내 노트북  ')
    const listed = await listPasskeys(who.ctx)
    assert.equal(listed.ok, true)
    if (!listed.ok) return
    assert.equal(listed.value.length, 1)
    assert.deepEqual(Object.keys(listed.value[0]!).sort(), ['backupEligible', 'createdAt', 'id', 'label', 'lastUsedAt'])
    assert.equal(listed.value[0]!.label, '내 노트북')
    const text = JSON.stringify(listed)
    assert.equal(text.includes(auth.credentialId.toString('base64url')), false)
    assert.equal(text.includes(auth.credentialId.toString('base64')), false)
    assert.equal(/public|cred_id|credId/i.test(text), false)
  })

  test('이름 — 1~60자 문자열 · 기본은 "패스키 N" · 바꾸기에 빈 이름은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await person()
    await registered(who)
    await registered(who)
    assert.deepEqual((await passkeyRows(who.userId)).map((r) => r.label), ['패스키 1', '패스키 2'])
    const id = (await passkeyRows(who.userId))[0]!.id
    for (const bad of ['', '   ', 'ㄱ'.repeat(61), 7, null, {}]) {
      assert.deepEqual(await renamePasskey(who.ctx, id, bad), { ok: false, reason: 'invalid_label' }, JSON.stringify(bad))
    }
    assert.equal((await renamePasskey(who.ctx, id, 'ㄱ'.repeat(60))).ok, true)
    for (const bad of ['ㄱ'.repeat(61), 7, {}]) {
      assert.deepEqual(await register(who, new SoftAuthenticator(), {}, bad), { ok: false, reason: 'invalid_label' })
    }
    assert.equal((await passkeyRows(who.userId)).length, 2)
  })
})
