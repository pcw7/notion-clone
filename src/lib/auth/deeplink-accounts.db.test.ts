/**
 * 딥링크에서 계정 고르기 — 함께 로그인한 다른 계정 중 이 워크스페이스에 들어올 수 있는 계정 (MA-1 · F-14-07)
 *
 *   ① 지금 계정은 멤버가 아니고 다른 계정이 멤버면 그 계정만(이름 · 이메일 · 워크스페이스 이름 — 토큰 없음)
 *   ② 어느 계정도 멤버가 아니면 null — 없는 워크스페이스와 같다
 *   ③ 제외 — 폐기 · 만료된 세션 · 멈춘 멤버십 · 지운 워크스페이스 · 둘째 단계 전의 세션 · 같은 사람은 한 번
 *   ④ 게스트는 들어올 수 있다(활성 멤버십)
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { createSession } from './session.ts'
import { hashSessionToken } from './session-context.ts'
import { accountsForWorkspace } from './deeplink-accounts.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const sessionFor = async (userId: string, mfaSatisfied = false) =>
  (await withTransaction((tx) => createSession(tx, { userId, authMethod: 'login_code', mfaSatisfied, ip: null, userAgent: 'node:test' }))).token

test('★ ① 지금 계정은 멤버가 아니고 다른 계정이 멤버면 그 계정만 돌려준다 — 이름 · 이메일 · 워크스페이스 이름뿐', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const ws = await createBareWorkspace('딥링크 공간')
  const member = await joinAs(ws, await createUser('딥링크 멤버'), 'member')
  const stranger = await createUser('딥링크 밖의 사람')
  const strangerToken = await sessionFor(stranger.userId)
  // 목록 쿠키: 밖의 사람(함께 로그인했지만 멤버 아님) · 멤버
  const got = await accountsForWorkspace([strangerToken, member.token], ws)
  assert.ok(got)
  assert.equal(got.workspaceName, '딥링크 공간')
  assert.deepEqual(got.accounts, [{ userId: member.userId, name: '딥링크 멤버', email: member.email }])
  assert.deepEqual(Object.keys(got.accounts[0]!).sort(), ['email', 'name', 'userId'])
  assert.ok(!JSON.stringify(got).includes(member.token))
})

test('★ ② 어느 계정도 멤버가 아니면 null · 토큰이 없으면 null', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const ws = await createBareWorkspace('딥링크 빈 공간')
  const a = await createUser('딥링크 A')
  const b = await createUser('딥링크 B')
  assert.equal(await accountsForWorkspace([await sessionFor(a.userId), await sessionFor(b.userId)], ws), null)
  assert.equal(await accountsForWorkspace([], ws), null)
})

test('③ 폐기 · 만료 · 멈춘 멤버십 · 둘째 단계 전 · 지운 워크스페이스는 제외, 같은 사람은 한 번', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const ws = await createBareWorkspace('딥링크 제외')
  const revoked = await joinAs(ws, await createUser('폐기됨'), 'member')
  const expired = await joinAs(ws, await createUser('만료됨'), 'member')
  const suspended = await joinAs(ws, await createUser('멈춤'), 'member')
  const pending = await joinAs(ws, await createUser('둘째 단계 전'), 'member')
  const twice = await joinAs(ws, await createUser('두 세션'), 'member')
  const live = await joinAs(ws, await createUser('살아 있음'), 'member')
  await query(`UPDATE user_session SET revoked_at = now(), revoked_reason = 'test' WHERE token_hash = $1`, [hashSessionToken(revoked.token)])
  await query(`UPDATE user_session SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`, [hashSessionToken(expired.token)])
  await query(`UPDATE workspace_member SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2`, [ws, suspended.userId])
  await query(
    `INSERT INTO mfa_method (id, user_id, kind, label, created_at, confirmed_at) VALUES (gen_random_uuid(), $1, 'totp', '시험', now(), now())`,
    [pending.userId],
  )
  const twiceAgain = await sessionFor(twice.userId)

  const got = await accountsForWorkspace(
    [revoked.token, expired.token, suspended.token, pending.token, twice.token, twiceAgain, live.token],
    ws,
  )
  assert.deepEqual(got?.accounts.map((a) => a.userId), [twice.userId, live.userId])

  await query(`UPDATE workspace SET deleted_at = now() WHERE id = $1`, [ws])
  assert.equal(await accountsForWorkspace([live.token], ws), null)
})

test('④ 게스트(활성 멤버십)도 들어올 수 있고, 떠난(removed) 멤버는 아니다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const ws = await createBareWorkspace('딥링크 게스트')
  const guest = await joinAs(ws, await createUser('딥링크 게스트'), 'guest')
  const left = await joinAs(ws, await createUser('딥링크 떠남'), 'member')
  await query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [ws, left.userId])
  const got = await accountsForWorkspace([left.token, guest.token], ws)
  assert.deepEqual(got?.accounts.map((a) => a.userId), [guest.userId])
})
