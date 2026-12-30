/**
 * 사람 전용 표의 DB 제약 (60번 트랙 AC-4 · F-14-14)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑫ [AC-4] · 마이그레이션 0159 · `db/actor.ts`
 *
 * 공개 API 의 개인 토큰 컨텍스트는 계정 · 세션 · 토큰 · 멤버 · 요금제를 못 다룬다. 앱은 `isLoginSession()` 으로 먼저 거부하고, 그 검사를
 * 잊은 코드는 DB 가 거부한다 — 토큰 범위(`asActorOf`) 안에서 여는 트랜잭션마다 `stampActor` 가 `notion.actor_kind = 'api_token'` 을 적고
 * 트리거 `tg_human_only_actor` 가 쓰기를 떨어뜨린다. 여기서는 **앱 검사가 없는 저수준 함수를 곧바로** 부른다 — 세션 행 만들기 · 요금제
 * 바꾸기(운영자 명령) · 트랜잭션 밖의 한 문장 쓰기.
 *
 * 반사실: 트리거를 끄면(`ALTER TABLE … DISABLE TRIGGER tg_human_only_actor`) ② 가 떨어진다 · `stampActor` 가 아무것도 적지 않으면 ② ④ 가
 * 떨어진다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { asActorOf, currentDbActor } from '../db/actor.ts'
import { query } from '../db/pool.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { makePrimaryEmail, removeEmail, requestEmailVerification } from './account-email.ts'
import { createSession } from './session.ts'
import { resolveSessionContext, type SessionContext } from './session-context.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let workspaceId: string
let owner: Actor
let tokenCtx: SessionContext

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  workspaceId = await createBareWorkspace('사람 전용 표')
  owner = await joinAs(workspaceId as never, await createUser('사람 전용의 주인'), 'owner')
  const made = await createApiToken(owner.ctx, { name: 'AC-4 사람 전용' })
  if (!made.ok) throw new Error(made.reason)
  const resolved = await resolveSessionContext({ apiToken: made.value.token })
  if (!resolved.ok) throw new Error(resolved.reason)
  tokenCtx = resolved.context
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

/** 그 트리거의 이름으로 떨어졌는가 — 다른 까닭(FK · CHECK)으로 떨어지면 이 시험은 아무것도 보지 않은 것이다. */
const byGuard =
  (constraint = 'tg_human_only_actor') =>
  (e: unknown): boolean => {
    const err = e as { code?: string; constraint?: string }
    assert.equal(err.code, '23514', String(e))
    assert.equal(err.constraint, constraint, String(e))
    return true
  }

const newSession = (tx: Tx, userId: string) => createSession(tx, { userId, authMethod: 'login_code', mfaSatisfied: false, ip: null, userAgent: null })
const sessionsOf = async (userId: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM user_session WHERE user_id = $1`, [userId]))[0].n
const planOf = async () => (await query<{ plan_code: string }>(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0].plan_code

describe('① 앱 검사 — 토큰 컨텍스트의 계정 명령은 먼저 거부한다', () => {
  test('★ 주소 · 토큰 명령은 session_required · forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    assert.equal(tokenCtx.apiToken !== undefined, true, '토큰 컨텍스트다')
    assert.deepEqual(await requestEmailVerification(tokenCtx, { email: `ac4-${randomUUID().slice(0, 8)}@example.com` }, { ip: null, userAgent: null }), {
      ok: false,
      reason: 'session_required',
    })
    assert.equal((await makePrimaryEmail(tokenCtx, { emailId: randomUUID() })).ok, false)
    assert.equal((await removeEmail(tokenCtx, { emailId: randomUUID() })).ok, false)
    const token = await createApiToken(tokenCtx, { name: '토큰이 만드는 토큰' })
    assert.equal(token.ok, false, '토큰은 토큰을 만들지 못한다')
  })
})

describe('② DB 가 지킨다 — 앱 검사를 거치지 않는 저수준 함수도 토큰 범위에서는 떨어진다', () => {
  test('★ 세션 행 만들기 · 요금제 바꾸기 · 트랜잭션 밖의 한 문장 쓰기 — 모두 tg_human_only_actor · 아무것도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const sessions = await sessionsOf(owner.userId)
    const plan = await planOf()

    await assert.rejects(
      asActorOf(tokenCtx, () => withTransaction((tx) => newSession(tx, owner.userId))),
      byGuard(),
    )
    await assert.rejects(
      asActorOf(tokenCtx, () => setWorkspacePlan(workspaceId, plan === 'plus' ? 'business' : 'plus')),
      byGuard(),
    )
    await assert.rejects(
      asActorOf(tokenCtx, () => query(`UPDATE "user" SET name = '토큰이 바꾼 이름' WHERE id = $1`, [owner.userId])),
      byGuard(),
      '트랜잭션 밖의 한 문장 쓰기도(pool.ts) 행위자를 적는다',
    )
    await assert.rejects(
      asActorOf(tokenCtx, () => query(`DELETE FROM api_token WHERE id = $1`, [tokenCtx.apiToken?.tokenId])),
      byGuard(),
    )

    assert.equal(await sessionsOf(owner.userId), sessions, '세션이 생기지 않았다')
    assert.equal(await planOf(), plan, '요금제가 그대로다')
    const name = (await query<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [owner.userId]))[0].name
    assert.equal(name, '사람 전용의 주인')
  })

  test('★ 사람의 행만 — 봇의 세션은 사람이 만들어도 tg_human_only_person', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const bot = randomUUID()
    await query(`INSERT INTO "user" (id, type, name, created_at) VALUES ($1, 'bot', 'AC-4 시험 봇', now())`, [bot])
    try {
      await assert.rejects(
        withTransaction((tx) => newSession(tx, bot)),
        byGuard('tg_human_only_person'),
      )
    } finally {
      await query(`DELETE FROM "user" WHERE id = $1`, [bot])
    }
  })
})

describe('③ 로그인 세션은 그대로 쓴다', () => {
  test('★ 같은 저수준 함수가 범위 밖에서는 통과한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const sessions = await sessionsOf(owner.userId)
    await withTransaction((tx) => newSession(tx, owner.userId))
    assert.equal(await sessionsOf(owner.userId), sessions + 1)
    const changed = await setWorkspacePlan(workspaceId, 'plus')
    assert.equal(changed.ok, true)
    assert.equal(await planOf(), 'plus')
  })
})

describe('④ 범위는 새지 않는다', () => {
  test('★ 범위 안의 트랜잭션만 토큰을 적는다 · 함께 도는 다른 일은 사람 · 끝나면 사람 · 읽기는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const kindIn = (tx: Tx) =>
      tx.queryOne<{ kind: string; token: string }>(
        `SELECT coalesce(current_setting('notion.actor_kind', true), '') AS kind, coalesce(current_setting('notion.actor_token', true), '') AS token`,
      )
    const inside = await asActorOf(tokenCtx, () => withTransaction(kindIn))
    assert.deepEqual(inside, { kind: 'api_token', token: tokenCtx.apiToken?.tokenId })
    assert.deepEqual(await asActorOf(owner.ctx, () => withTransaction(kindIn)), { kind: '', token: '' }, '로그인 세션의 범위는 아무것도 적지 않는다')

    const [scoped, alongside] = await Promise.allSettled([
      asActorOf(tokenCtx, () => withTransaction((tx) => newSession(tx, owner.userId))),
      withTransaction((tx) => newSession(tx, owner.userId)),
    ])
    assert.equal(scoped.status, 'rejected')
    assert.equal(alongside.status, 'fulfilled', '같은 때 도는 범위 밖의 일은 사람이다')
    assert.equal(currentDbActor(), null, '범위가 끝나면 사람이다')
    assert.deepEqual(await withTransaction(kindIn), { kind: '', token: '' }, '연결을 돌려받은 다음 트랜잭션에 새지 않는다')

    const read = await asActorOf(tokenCtx, () => query<{ one: number }>(`SELECT 1 AS one`))
    assert.deepEqual(read, [{ one: 1 }], '범위 안의 읽기는 감싸지 않는다')
  })
})
