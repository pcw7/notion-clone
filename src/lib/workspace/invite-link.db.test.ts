/**
 * 비밀 초대 링크 — IL-1 (F-14-10 ② · 정본 [보강 IL-1] · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 만들기 · 끄기 · 읽기는 초대할 수 있는 사람의 로그인 세션만 — 지금 역할로. 살아 있는 링크는 하나
 *   ② ★ 링크를 받으면 `member` 로 · 여러 번 · 기본 teamspace · 감사. 검증된 이메일이 있어야 하고, 만든 사람이 지금도 초대할 수 있어야 한다
 *   ③ ★ 내보낸 사람은 옛 링크로 돌아오지 못한다 · 멈춘 사람 · 활성 멤버 · 게스트(승격)
 *   ④ ★ 끄기 · 다시 만들기 · 기한 · 수락과의 겹침
 *   ⑤ 토큰은 DB · 감사에 없다 · 대기 초대 목록 · 이메일 초대 취소 길에 링크가 섞이지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { query, queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { admitGuestIn } from './guest.ts'
import { createInviteLink, inviteLinkToken, readInviteLink, revokeInviteLink } from './invite-link.ts'
import { acceptInvite, hashInviteToken, previewInvite, revokeInvite } from './invite.ts'
import { listPendingInvites } from './list.ts'
import { leaveWorkspace, removeMember } from './member.ts'
import { requestMembership } from './membership-request.ts'
import { createTeamspace, setDefaultTeamspace } from './teamspace.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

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

// ── 도우미 ────────────────────────────────────────────────────────────

async function office() {
  const ws = await createBareWorkspace('초대 링크')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

async function makeLink(by: Actor, days: 1 | 7 | 30 = 7) {
  const made = await createInviteLink(by.ctx, days)
  assert.ok(made.ok, `링크를 만들지 못했다: ${JSON.stringify(made)}`)
  return made.value
}

const memberRow = (ws: string, userId: string) =>
  queryOne<{ role: string; status: string; join_method: string | null }>(
    `SELECT role, status, join_method FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
    [ws, userId],
  )

const auditsOf = (ws: string, type: string) =>
  query<{ actor_user_id: string; metadata: Record<string, unknown> }>(
    `SELECT actor_user_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = $2 ORDER BY occurred_at`,
    [ws, type],
  )

const liveLinks = async (ws: string) =>
  (await query(`SELECT 1 FROM workspace_invite WHERE workspace_id = $1 AND kind = 'link' AND revoked_at IS NULL`, [ws])).length

const viewOf = async (by: Actor) => {
  const read = await readInviteLink(by.ctx)
  assert.ok(read.ok)
  return read.value
}

/** 검증된 이메일이 하나도 없는 사람. */
async function unverifiedUser(): Promise<string> {
  const userId = randomUUID()
  await query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, '미확인', now())`, [userId])
  return userId
}

/** 그 SQL 조각의 잠금 대기 수 — 경합 시험이 "정말 기다리는가"를 본다. */
async function waiting(like: string): Promise<number> {
  const row = await queryOne<{ n: string }>(
    `SELECT count(*) AS n FROM pg_stat_activity act JOIN pg_locks l ON l.pid = act.pid WHERE NOT l.granted AND act.query LIKE $1`,
    [like],
  )
  return Number(row.n)
}

/** `hold` 를 돌린 트랜잭션을 연 채로 `run` 이 잠금을 기다리는 것을 확인하고, 커밋한 뒤 `run` 의 답을 돌려준다. */
async function whileHolding<T>(hold: (tx: Parameters<Parameters<typeof withTransaction>[0]>[0]) => Promise<unknown>, run: () => Promise<T>, like: string): Promise<T> {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let locked!: () => void
  const holding = new Promise<void>((resolve) => (locked = resolve))
  const first = withTransaction(async (tx) => {
    await hold(tx)
    locked()
    await gate
  })
  await holding
  const baseline = await waiting(like)
  let settled = false
  const second = run().finally(() => (settled = true))
  try {
    const end = Date.now() + 5000
    while (Date.now() < end && (await waiting(like)) <= baseline) await new Promise((r) => setTimeout(r, 25))
    assert.ok((await waiting(like)) > baseline, '잠금을 기다린다(pg_locks)')
    assert.equal(settled, false, '앞 트랜잭션이 끝나기 전에는 답이 나지 않는다')
  } finally {
    release()
  }
  await first
  return second
}

// ── ① 누가 만드는가 ──────────────────────────────────────────────────

describe('① ★ 만들기 · 끄기 · 읽기는 초대할 수 있는 사람만', () => {
  test('owner · membership_admin 은 만들고 · member · guest · 개인 토큰 · 위임은 셋 다 forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const mate = await person('동료')
    const guest = await person('손님', 'guest')
    await makeLink(admin)
    await makeLink(boss)
    const token = { ...boss.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    const delegated = { ...boss.ctx, delegation: { automationId: randomUUID() } } as unknown as SessionContext
    for (const ctx of [mate.ctx, guest.ctx, token, delegated]) {
      assert.deepEqual(await createInviteLink(ctx, 7), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await revokeInviteLink(ctx), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await readInviteLink(ctx), { ok: false, reason: 'forbidden' })
    }
    assert.equal(await liveLinks(ws), 1, '거부는 아무것도 바꾸지 않는다')
  })

  test('★ 낡은 세션 — 내려갔거나 멈춘 관리자는 만들지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const demoted = await person('내려간 관리자', 'membership_admin')
    const stopped = await person('멈춘 관리자', 'membership_admin')
    await query(`UPDATE workspace_member SET role = 'member' WHERE workspace_id = $1 AND user_id = $2`, [ws, demoted.userId])
    await query(`UPDATE workspace_member SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2`, [ws, stopped.userId])
    for (const who of [demoted, stopped]) {
      assert.deepEqual(await createInviteLink(who.ctx, 7), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await readInviteLink(who.ctx), { ok: false, reason: 'forbidden' })
    }
    assert.equal(await liveLinks(ws), 0)
  })

  test('★ 두 관리자가 동시에 만들어도 살아 있는 것은 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const made = await Promise.all([createInviteLink(boss.ctx, 7), createInviteLink(admin.ctx, 30), createInviteLink(boss.ctx, 1)])
    assert.ok(made.every((r) => r.ok))
    assert.equal(await liveLinks(ws), 1)
  })

  test('읽기 — 꺼짐은 null · 켜짐은 같은 토큰 · 만든 사람 · 기한 · 서버 열쇠가 바뀌면 주소를 주지 않되 나간 링크는 통한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    assert.equal(await viewOf(boss), null)
    const made = await makeLink(boss, 30)
    const view = await viewOf(boss)
    assert.equal(view?.token, made.token)
    assert.equal(view?.createdBy, '대표')
    assert.equal(view?.joined, 0)
    const days = (view!.expiresAt.getTime() - view!.createdAt.getTime()) / 86_400_000
    assert.equal(days, 30)

    const before_ = process.env.AUTH_SECRET
    process.env.AUTH_SECRET = `${before_}-바뀐 열쇠`
    try {
      assert.equal((await viewOf(boss))?.token, null)
      assert.notEqual(inviteLinkToken(made.inviteId), made.token)
      assert.equal((await previewInvite(made.token))?.kind, 'link')
    } finally {
      process.env.AUTH_SECRET = before_
    }
  })
})

// ── ② 받기 ───────────────────────────────────────────────────────────

describe('② ★ 링크를 받으면 멤버가 된다', () => {
  test('여럿이 동시에 · member · invite_link · 기본 teamspace · 감사 · 링크는 남는다 · 들어온 수', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const everyone = await createTeamspace(boss.ctx, { name: `전사-${randomUUID().slice(0, 6)}` })
    assert.ok(everyone.ok)
    assert.ok((await setDefaultTeamspace(boss.ctx, everyone.value.id, true)).ok)
    const { token } = await makeLink(boss)

    const preview = await previewInvite(token)
    assert.deepEqual([preview?.kind, preview?.email, preview?.role, preview?.workspaceName], ['link', null, 'member', '초대 링크'])

    const [a, b] = [await createUser('하나'), await createUser('둘')]
    const results = await Promise.all([acceptInvite(token, a.userId), acceptInvite(token, b.userId)])
    for (const r of results) assert.deepEqual(r, { ok: true, workspaceId: ws, role: 'member' })
    for (const who of [a, b]) {
      assert.deepEqual(await memberRow(ws, who.userId), { role: 'member', status: 'active', join_method: 'invite_link' })
      const inTeamspace: unknown[] = await query(`SELECT 1 FROM teamspace_member WHERE teamspace_id = $1 AND principal_id = $2 AND removed_at IS NULL`, [
        everyone.value.id,
        who.userId,
      ])
      assert.equal(inTeamspace.length, 1, '기본 teamspace')
    }
    const joined = await auditsOf(ws, 'workspace.member_joined')
    assert.deepEqual(joined.map((e) => e.metadata), [{ role: 'member', via: 'invite_link' }, { role: 'member', via: 'invite_link' }])
    assert.equal((await viewOf(boss))?.joined, 2)

    assert.deepEqual(await acceptInvite(token, a.userId), { ok: false, reason: 'already_member' })
    const row = await queryOne<{ accepted_at: Date | null }>(`SELECT accepted_at FROM workspace_invite WHERE workspace_id = $1 AND kind = 'link'`, [ws])
    assert.equal(row.accepted_at, null)
  })

  test('★ 검증된 이메일이 없는 계정은 unverified — 멤버 행이 생기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const { token } = await makeLink(boss)
    const userId = await unverifiedUser()
    assert.deepEqual(await acceptInvite(token, userId), { ok: false, reason: 'unverified' })
    assert.equal((await query(`SELECT 1 FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, userId])).length, 0)
  })

  test('★ 만든 사람이 초대할 수 없게 되면 그 링크는 죽는다(수락 · 미리보기) · 다른 관리자의 화면은 주소를 주지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const { token } = await makeLink(admin)
    const newcomer = await createUser('새 사람')
    for (const change of [`role = 'member'`, `status = 'suspended'`, `status = 'removed', removed_at = now()`]) {
      await query(`UPDATE workspace_member SET ${change} WHERE workspace_id = $1 AND user_id = $2`, [ws, admin.userId])
      assert.deepEqual(await acceptInvite(token, newcomer.userId), { ok: false, reason: 'invalid' }, change)
      assert.equal(await previewInvite(token), null, change)
      assert.equal((await viewOf(boss))?.token, null, change)
      await query(`UPDATE workspace_member SET role = 'membership_admin', status = 'active', removed_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [ws, admin.userId])
    }
  })

  test('지운 워크스페이스의 링크는 죽었다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const { token } = await makeLink(boss)
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = $1`, [ws])
    assert.equal(await previewInvite(token), null)
    assert.deepEqual(await acceptInvite(token, (await createUser()).userId), { ok: false, reason: 'invalid' })
  })
})

// ── ③ 나갔던 사람 · 멈춘 사람 · 게스트 ───────────────────────────────

describe('③ ★ 나갔던 사람 · 멈춘 사람 · 게스트', () => {
  test('링크를 만든 뒤에 내보내졌거나 나간 사람은 unavailable · 새 링크로는 들어온다 · 링크보다 먼저 나간 사람은 들어온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const early = await person('먼저 나간 사람')
    assert.ok((await removeMember(boss.ctx, early.userId)).ok)
    const { token } = await makeLink(boss)
    const kicked = await person('내보낼 사람')
    const left = await person('나갈 사람')
    assert.ok((await removeMember(boss.ctx, kicked.userId)).ok)
    assert.ok((await leaveWorkspace(left.ctx)).ok)

    for (const who of [kicked, left]) {
      assert.deepEqual(await acceptInvite(token, who.userId), { ok: false, reason: 'unavailable' })
      assert.equal((await memberRow(ws, who.userId)).status, 'removed')
    }
    assert.equal((await acceptInvite(token, early.userId)).ok, true, '링크보다 먼저 나간 사람')
    const next = await makeLink(boss)
    assert.equal((await acceptInvite(next.token, kicked.userId)).ok, true, '새 링크')
  })

  test('★ 내보낸 뒤 게스트로 다시 부른 사람도 옛 링크로는 멤버가 되지 못한다 · 새 링크로는 된다 · 이메일로 다시 들인 멤버는 already_member', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const { token } = await makeLink(boss)
    const kicked = await person('내보낼 사람')
    assert.ok((await removeMember(boss.ctx, kicked.userId)).ok)
    assert.equal(await withTransaction((tx) => admitGuestIn(tx, boss.ctx, kicked.userId, 'access_request')), null)
    assert.deepEqual(await acceptInvite(token, kicked.userId), { ok: false, reason: 'unavailable' })
    const row = await memberRow(ws, kicked.userId)
    assert.deepEqual([row.status, row.role], ['active', 'guest'])
    const next = await makeLink(boss)
    assert.equal((await acceptInvite(next.token, kicked.userId)).ok, true, '새 링크')
    // 다시 멤버가 된 사람에게는 옛 링크도 "이미 멤버" 다
    const again = await person('다시 들인 사람')
    assert.ok((await removeMember(boss.ctx, again.userId)).ok)
    await query(`UPDATE workspace_member SET status = 'active', removed_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [ws, again.userId])
    assert.deepEqual(await acceptInvite(next.token, again.userId), { ok: false, reason: 'already_member' })
  })

  test('멈춘 사람은 unavailable', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const who = await person('멈춘 사람')
    await query(`UPDATE workspace_member SET status = 'suspended' WHERE workspace_id = $1 AND user_id = $2`, [ws, who.userId])
    const { token } = await makeLink(boss)
    assert.deepEqual(await acceptInvite(token, who.userId), { ok: false, reason: 'unavailable' })
    assert.equal((await memberRow(ws, who.userId)).status, 'suspended')
  })

  test('★ 활성 게스트는 멤버로 올라온다 — invite_link · 감사(행위자는 본인) · 대기 요청은 만든 사람이 닫은 것 · 들어온 수에 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    // 링크보다 먼저 들어와 있던 게스트다 — `accepted_at` 이 올라온 때로 바뀌어야 센다
    await query(`UPDATE workspace_member SET accepted_at = now() - interval '1 day' WHERE workspace_id = $1 AND user_id = $2`, [ws, guest.userId])
    const asked = await requestMembership(guest.ctx, {})
    assert.ok(asked.ok)
    const { token } = await makeLink(boss)

    assert.deepEqual(await acceptInvite(token, guest.userId), { ok: true, workspaceId: ws, role: 'member' })
    assert.deepEqual(await memberRow(ws, guest.userId), { role: 'member', status: 'active', join_method: 'invite_link' })
    assert.deepEqual(
      (await auditsOf(ws, 'workspace.member_role_changed')).map((e) => [e.actor_user_id, e.metadata]),
      [[guest.userId, { from: 'guest', to: 'member', via: 'invite_link' }]],
    )
    const request = await queryOne<{ status: string; decided_by: string }>(`SELECT status, decided_by FROM access_request WHERE id = $1`, [
      asked.value.requestId,
    ])
    assert.deepEqual([request.status, request.decided_by], ['approved', boss.userId])
    assert.equal((await viewOf(boss))?.joined, 1)
  })
})

// ── ④ 끄기 · 다시 만들기 · 기한 ──────────────────────────────────────

describe('④ ★ 끄기 · 다시 만들기 · 기한', () => {
  test('다시 만들면 옛 토큰은 invalid · 끄면 새것도 · 끄기는 두 번 해도 200 · 감사', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const first = await makeLink(boss)
    const second = await makeLink(boss, 1)
    const newcomer = await createUser()
    assert.deepEqual(await acceptInvite(first.token, newcomer.userId), { ok: false, reason: 'invalid' })
    assert.equal(await previewInvite(first.token), null)
    assert.deepEqual(await revokeInviteLink(boss.ctx), { ok: true, value: { revoked: true } })
    assert.deepEqual(await revokeInviteLink(boss.ctx), { ok: true, value: { revoked: false } })
    assert.deepEqual(await acceptInvite(second.token, newcomer.userId), { ok: false, reason: 'invalid' })
    assert.equal(await viewOf(boss), null)

    assert.deepEqual((await auditsOf(ws, 'workspace.invite_link_created')).map((e) => e.metadata), [
      { days: 7, renewed: false },
      { days: 1, renewed: true },
    ])
    assert.equal((await auditsOf(ws, 'workspace.invite_link_revoked')).length, 1)
  })

  test('기한이 지난 링크는 죽었고 · 화면은 꺼짐 · 새로 만들면 대신한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const old = await makeLink(boss)
    await query(`UPDATE workspace_invite SET expires_at = now() - interval '1 second' WHERE id = $1`, [old.inviteId])
    assert.equal(await previewInvite(old.token), null)
    assert.deepEqual(await acceptInvite(old.token, (await createUser()).userId), { ok: false, reason: 'invalid' })
    assert.equal(await viewOf(boss), null)
    await makeLink(boss)
    assert.equal(await liveLinks(ws), 1)
    assert.equal((await auditsOf(ws, 'workspace.invite_link_created')).at(-1)?.metadata.renewed, false)
  })

  test('★ 경합 — 끄는 트랜잭션이 링크 행을 잡고 있으면 수락이 기다렸다가 invalid', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const { token, inviteId } = await makeLink(boss)
    const newcomer = await createUser()
    const result = await whileHolding(
      (tx) => tx.query(`UPDATE workspace_invite SET revoked_at = now() WHERE id = $1`, [inviteId]),
      () => acceptInvite(token, newcomer.userId),
      '%FOR SHARE OF i%',
    )
    assert.deepEqual(result, { ok: false, reason: 'invalid' })
    assert.equal((await query(`SELECT 1 FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, newcomer.userId])).length, 0)
  })

  test('★ 경합 — 수락이 링크 행을 잡고 있는 동안 끄기가 기다린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const { inviteId } = await makeLink(boss)
    const result = await whileHolding(
      (tx) => tx.query(`SELECT 1 FROM workspace_invite WHERE id = $1 FOR SHARE`, [inviteId]),
      () => revokeInviteLink(boss.ctx),
      `%UPDATE workspace_invite SET revoked_at%kind = 'link'%`,
    )
    assert.deepEqual(result, { ok: true, value: { revoked: true } })
  })
})

// ── ⑤ 토큰 · 다른 길 ─────────────────────────────────────────────────

describe('⑤ 토큰은 저장하지 않고 · 다른 길에 섞이지 않는다', () => {
  test('DB 에는 해시만 · 감사에 토큰이 없다 · 대기 초대 목록에 없다 · 이메일 초대 취소 길로 꺼지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const { token, inviteId } = await makeLink(boss)
    await acceptInvite(token, (await createUser()).userId)

    const row = await queryOne<{ token_hash: string; email: string | null }>(`SELECT token_hash, email FROM workspace_invite WHERE id = $1`, [inviteId])
    assert.deepEqual(row, { token_hash: hashInviteToken(token), email: null })
    const audit = await query<{ line: string }>(`SELECT row_to_json(a)::text AS line FROM audit_event a WHERE workspace_id = $1`, [ws])
    assert.ok(audit.length >= 2)
    assert.ok(audit.every((a) => !a.line.includes(token) && !a.line.includes(hashInviteToken(token))))

    assert.deepEqual(await listPendingInvites(ws), [])
    assert.deepEqual(await revokeInvite(boss.ctx, inviteId), { ok: false, reason: 'not_found' })
    assert.equal(await liveLinks(ws), 1)
    await revokeInviteLink(boss.ctx)
  })
})
