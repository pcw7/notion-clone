/**
 * 기한이 있는 임시 멤버 — TM-1 (F-06-02 · 정본 §3.3 [보강 TM-1] · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 문 — 로그인 세션 · 개인 토큰(값) · 웹훅 배달(토큰 id) · 위임, 네 길이 기한 전에는 열리고 뒤에는 닫힌다. 워크스페이스 목록에서도
 *      빠진다 · 컨텍스트의 만료는 세션과 기한 중 이른 쪽
 *   ② ★ 워커 — 지난 사람만 내보낸다(M1 · 감사 `expired`) · 그새 늘렸으면 둔다 · teamspace 의 마지막 owner 는 둔다 · 한 사람의 실패가
 *      다른 사람을 막지 않는다
 *   ③ ★ 다시 들어오면 기한이 지워진다 — 이메일 초대 · 초대 링크 · 게스트로(곧바로 · 대기 초대)
 *   ④ ★ 누가 정하는가 · 어떤 값인가 · 임시 멤버의 역할 바꾸기는 거부
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createApiToken } from '../api/api-token.ts'
import { resolveDelegatedContext, resolveSessionContext } from '../auth/session-context.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { createDatabase } from '../database/database.ts'
import { query, queryOne } from '../db/pool.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { inviteGuestToPage } from './guest.ts'
import { createInviteLink } from './invite-link.ts'
import { acceptInvite, createEmailInvite } from './invite.ts'
import { listMembers, listWorkspacesForUser } from './list.ts'
import { changeMemberRole, removeMember, runMemberExpiry, setMemberExpiry, teamspaceBlockedMembers } from './member.ts'
import { createTeamspace } from './teamspace.ts'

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
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

async function office() {
  const ws = await createBareWorkspace('임시 멤버')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name = '계약직', role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

/** 임시로 만들고 기한을 지금에서 `interval` 만큼에 둔다 — 지난 기한은 명령이 받지 않으므로 DML 이다. */
const expireIn = (who: Actor, interval: string) =>
  query(`UPDATE workspace_member SET is_temporary = true, expires_at = now() + $3::interval WHERE workspace_id = $1 AND user_id = $2`, [
    who.ctx.workspaceId,
    who.userId,
    interval,
  ])

const memberRow = (who: Actor) =>
  queryOne<{ role: string; status: string; is_temporary: boolean; expires_at: Date | null }>(
    `SELECT role, status, is_temporary, expires_at FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
    [who.ctx.workspaceId, who.userId],
  )

const auditsOf = (who: Actor, type: string) =>
  query<{ actor_user_id: string | null; metadata: Record<string, unknown> }>(
    `SELECT actor_user_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = $2 AND target_id = $3 ORDER BY occurred_at, id`,
    [who.ctx.workspaceId, type, who.userId],
  )

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

const entered = async (who: Actor) => {
  const r = await resolveSessionContext(who.token, who.ctx.workspaceId)
  return r.ok ? 'ok' : r.reason
}

// ── ① 문 ──────────────────────────────────────────────────────────────

describe('① ★ 문 — 네 길', () => {
  test('기한 전에는 모두 열리고 뒤에는 모두 닫힌다 · 만료는 이른 쪽 · 목록에서 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const temp = await person()
    const made = unwrap(await createApiToken(temp.ctx, { name: '임시의 토큰' }))
    const db = unwrap(await createDatabase(temp.ctx, { name: '표', privateTop: true }))
    const auto = unwrap(await createDbAutomation(temp.ctx, db.dataSourceId, { name: '자동화', triggers: [{ type: 'page_added' }], actions: [] }))

    const fourRoads = async () => {
      const viaToken = await resolveSessionContext({ apiToken: made.token })
      const viaId = await resolveSessionContext({ apiTokenId: made.summary.id })
      const delegated = await resolveDelegatedContext(ws, auto.id)
      return [
        await entered(temp),
        viaToken.ok ? 'ok' : viaToken.reason,
        viaId.ok ? 'ok' : viaId.reason,
        delegated.ok ? 'ok' : delegated.reason,
      ]
    }

    await expireIn(temp, '1 hour')
    assert.deepEqual(await fourRoads(), ['ok', 'ok', 'ok', 'ok'])
    assert.equal((await listWorkspacesForUser(temp.userId)).some((w) => w.workspaceId === ws), true)
    const due = (await memberRow(temp)).expires_at!.getTime()
    const session = await resolveSessionContext(temp.token, ws)
    assert.equal(session.ok && session.context.expiresAt?.getTime(), due, '세션(30일)보다 멤버 기한이 이르다')
    const token = await resolveSessionContext({ apiToken: made.token })
    assert.equal(token.ok && token.context.expiresAt?.getTime(), due)

    await expireIn(temp, '100 days')
    const later = await resolveSessionContext(temp.token, ws)
    const sessionEnds = await queryOne<{ e: Date }>(`SELECT max(expires_at) AS e FROM user_session WHERE user_id = $1`, [temp.userId])
    assert.equal(later.ok && later.context.expiresAt?.getTime(), sessionEnds.e.getTime(), '세션이 이르면 세션')

    await expireIn(temp, '-1 second')
    assert.deepEqual(await fourRoads(), ['member_inactive', 'member_inactive', 'member_inactive', 'creator_left'])
    assert.equal((await listWorkspacesForUser(temp.userId)).some((w) => w.workspaceId === ws), false)
    assert.equal((await memberRow(temp)).status, 'active', '워커 전이다 — 문만 닫혔다')
    const listed = (await listMembers(ws)).find((m) => m.userId === temp.userId)
    assert.equal(listed?.expired, true)
  })
})

// ── ② 워커 ────────────────────────────────────────────────────────────

describe('② ★ 워커의 훑기', () => {
  test('지난 사람만 내보낸다 — M1 · 행위자 없는 감사 · 두 번 돌려도 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const [gone, ahead, regular] = [await person('지남'), await person('남음'), await person('정식')]
    await expireIn(gone, '-1 minute')
    await expireIn(ahead, '1 day')

    await runMemberExpiry(new Date())
    await runMemberExpiry(new Date())
    assert.equal((await memberRow(gone)).status, 'removed')
    assert.equal((await memberRow(ahead)).status, 'active')
    assert.equal((await memberRow(regular)).status, 'active')
    const audits = await auditsOf(gone, 'workspace.member_removed')
    assert.deepEqual(audits, [{ actor_user_id: null, metadata: { role: 'member', expired: true } }])
    assert.equal(await entered(gone), 'member_inactive')
  })

  test('고른 뒤 잠그기 전에 늘렸으면 둔다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const temp = await person()
    await expireIn(temp, '-1 minute')
    await runMemberExpiry(new Date(), {
      before: async (m) => {
        if (m.userId === temp.userId) unwrap(await setMemberExpiry(boss.ctx, temp.userId, inDays(3)))
      },
    })
    assert.equal((await memberRow(temp)).status, 'active')
    assert.equal(await entered(temp), 'ok')
  })

  test('teamspace 의 마지막 owner 는 둔다 — 문은 닫혀 있고, 행동할 수 있는 owner 로 세지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const temp = await person()
    unwrap(await createTeamspace(temp.ctx, { name: '임시의 팀' }))
    await expireIn(temp, '-1 minute')

    const result = await runMemberExpiry(new Date())
    assert.ok(result.kept >= 1)
    assert.equal((await memberRow(temp)).status, 'active')
    assert.equal(await entered(temp), 'member_inactive')
    assert.deepEqual([...(await teamspaceBlockedMembers(ws, [temp.userId]))], [temp.userId])
    assert.deepEqual(await auditsOf(temp, 'workspace.member_removed'), [])
  })

  test('기한이 지난 사람은 teamspace 의 남은 owner 로 치지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const [temp, mate] = [await person('임시 소유자'), await person('동료')]
    const space = unwrap(await createTeamspace(mate.ctx, { name: '둘의 팀' }))
    await query(`INSERT INTO teamspace_member (teamspace_id, principal_type, principal_id, role) VALUES ($1, 'user', $2, 'owner')`, [space.id, temp.userId])
    await expireIn(temp, '-1 minute')
    const removed = await removeMember(boss.ctx, mate.userId)
    assert.equal(removed.ok === false && removed.reason, 'teamspace_last_owner')
  })

  test('한 사람의 실패가 다른 사람의 만료를 막지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const [broken, fine] = [await person('실패'), await person('성공')]
    await expireIn(broken, '-2 minutes')
    await expireIn(fine, '-1 minute')
    const error = console.error
    console.error = () => {}
    try {
      const result = await runMemberExpiry(new Date(), {
        before: async (m) => {
          if (m.userId === broken.userId) throw new Error('시험이 끼운 실패')
        },
      })
      assert.equal(result.failed, 1)
    } finally {
      console.error = error
    }
    assert.equal((await memberRow(broken)).status, 'active')
    assert.equal((await memberRow(fine)).status, 'removed')
  })
})

// ── ③ 다시 들어오기 ───────────────────────────────────────────────────

describe('③ ★ 다시 들어오면 기한이 지워진다', () => {
  async function expired() {
    const office_ = await office()
    const temp = await office_.person()
    await expireIn(temp, '-1 minute')
    await runMemberExpiry(new Date())
    const row = await memberRow(temp)
    assert.deepEqual([row.status, row.is_temporary, row.expires_at === null], ['removed', true, false], '전제: 옛 기한이 남아 있다')
    return { ...office_, temp }
  }
  const cleared = async (temp: Actor, role: string) => {
    const row = await memberRow(temp)
    assert.deepEqual(row, { role, status: 'active', is_temporary: false, expires_at: null })
    assert.equal(await entered(temp), 'ok')
  }

  test('이메일 초대', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, temp } = await expired()
    const invite = await createEmailInvite(boss.ctx, { email: temp.email, role: 'member' })
    assert.ok(invite.ok, JSON.stringify(invite))
    assert.ok((await acceptInvite(invite.token, temp.userId)).ok)
    await cleared(temp, 'member')
  })

  test('초대 링크', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, temp } = await expired()
    const link = unwrap(await createInviteLink(boss.ctx, 7))
    await query(`UPDATE "user_email" SET verified_at = now() WHERE user_id = $1`, [temp.userId])
    const joined = await acceptInvite(link.token, temp.userId)
    assert.ok(joined.ok, JSON.stringify(joined))
    await cleared(temp, 'member')
  })

  test('게스트 — 곧바로 들인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, temp } = await expired()
    const page = await createPage(boss.ctx, { title: titleFromPlainText('공유할 페이지') })
    const invited = await inviteGuestToPage(boss.ctx, page.id, temp.email, 'view')
    assert.ok(invited.ok, JSON.stringify(invited))
    await cleared(temp, 'guest')
  })

  test('게스트 — 대기 초대를 받아들인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, temp } = await expired()
    const page = await createPage(boss.ctx, { title: titleFromPlainText('공유할 페이지') })
    await query(`UPDATE "user" SET discoverable_by_email = false WHERE id = $1`, [temp.userId])
    const invited = await inviteGuestToPage(boss.ctx, page.id, temp.email, 'view')
    assert.ok(invited.ok && invited.value.as === 'pending', JSON.stringify(invited))
    const accepted = await acceptInvite((invited.value as { token: string }).token, temp.userId)
    assert.ok(accepted.ok, JSON.stringify(accepted))
    await cleared(temp, 'guest')
  })
})

// ── ④ 명령 ────────────────────────────────────────────────────────────

describe('④ ★ 누가 · 무엇을', () => {
  test('owner · membership_admin 만 · 대상은 member · 자기 자신과 토큰은 안 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const plain = await person('보통')
    const temp = await person()
    const restricted = await person('제한', 'restricted_member')
    const guest = await person('손님', 'guest')
    const at = inDays(10)
    const reason = async (by: Actor, to: Actor, value: unknown = at) => {
      const r = await setMemberExpiry(by.ctx, to.userId, value)
      return r.ok ? 'ok' : r.reason
    }

    assert.equal(await reason(plain, temp), 'forbidden')
    assert.equal(await reason(boss, boss), 'self')
    assert.equal(await reason(admin, boss), 'forbidden', 'membership_admin 은 owner 를 건드리지 못한다')
    assert.equal(await reason(boss, admin), 'role_not_member')
    assert.equal(await reason(boss, restricted), 'role_not_member')
    assert.equal(await reason(boss, guest), 'not_found')
    const token = unwrap(await createApiToken(boss.ctx, { name: '대표의 토큰' }))
    const viaToken = await resolveSessionContext({ apiToken: token.token })
    assert.ok(viaToken.ok)
    assert.deepEqual(await setMemberExpiry(viaToken.context, temp.userId, at), { ok: false, reason: 'forbidden' })
    for (const bad of [undefined, 1, '', '2027-01-31', '2027-01-31T00:00:00', inDays(-1), inDays(367)]) {
      // `reason` 의 기본 인자는 `undefined` 를 바꿔 끼우므로 명령을 곧바로 부른다
      assert.deepEqual(await setMemberExpiry(boss.ctx, temp.userId, bad), { ok: false, reason: 'invalid_expiry' }, String(bad))
    }
    assert.deepEqual(await auditsOf(temp, 'workspace.member_role_changed'), [], '거부는 아무것도 쓰지 않는다')
    assert.equal((await memberRow(temp)).is_temporary, false)

    assert.equal(await reason(admin, temp), 'ok')
    assert.equal(await reason(admin, temp), 'ok', '같은 값은 그대로')
    assert.equal((await memberRow(temp)).expires_at?.toISOString(), at)
    assert.equal(await reason(boss, temp, null), 'ok')
    assert.deepEqual([(await memberRow(temp)).is_temporary, (await memberRow(temp)).expires_at], [false, null])
    assert.deepEqual(
      (await auditsOf(temp, 'workspace.member_role_changed')).map((a) => a.metadata),
      [
        { from: 'member', to: 'member', expiresFrom: null, expiresTo: at },
        { from: 'member', to: 'member', expiresFrom: at, expiresTo: null },
      ],
    )
  })

  test('임시 멤버의 역할은 member 밖으로 바꾸지 못한다 — 기한을 없애면 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const temp = await person()
    unwrap(await setMemberExpiry(boss.ctx, temp.userId, inDays(5)))
    for (const role of ['owner', 'membership_admin', 'restricted_member']) {
      assert.deepEqual(await changeMemberRole(boss.ctx, temp.userId, role), { ok: false, reason: 'temporary' }, role)
    }
    assert.ok((await changeMemberRole(boss.ctx, temp.userId, 'member')).ok, '같은 역할은 그대로')
    unwrap(await setMemberExpiry(boss.ctx, temp.userId, null))
    assert.ok((await changeMemberRole(boss.ctx, temp.userId, 'restricted_member')).ok)
  })
})
