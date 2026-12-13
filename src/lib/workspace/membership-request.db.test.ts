/**
 * 게스트의 멤버 요청 — RQ-5 (F-06-15 · F-14-10 · DB)
 *
 * 이 파일이 지키는 것(정본 §3.3 [보강 RQ-5]).
 *
 *   ① ★ 누가 요청하는가 — 지금 역할이 게스트인 로그인 세션만. 멤버 · 관리자 · 개인 토큰 · 위임은 forbidden · 정책을 끄면 policy_disabled
 *   ② 한 사람에 대기 하나(동시에도) · 처리된 뒤에는 다시 · 입력(500자)
 *   ③ ★ 수 제한은 접근 요청(RQ-1)과 같은 표 · 같은 상한이다 — 합쳐 센다
 *   ④ 목록은 owner · membership_admin 만 · 대기 중만 · 들어와 있는 게스트의 것만(받은 페이지 수가 따라온다)
 *   ⑤ ★ 허락은 같은 트랜잭션의 승격이다 — 역할 member · guest_upgrade · 기본 teamspace · 감사 · 요청 approved · 그사이 멤버가 됐으면 승격 없이 닫힌다
 *   ⑥ 무시는 아무것도 만들지 않는다 · 멤버는 처리하지 못한다 · 빠진 게스트의 요청은 not_found · 감사에 메시지 글이 없다
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import { REQUESTS_PER_HOUR_MAX, REQUEST_MESSAGE_MAX } from '../permissions/access-request-message.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { inviteGuestToPage, promoteGuest, removeGuest } from './guest.ts'
import {
  approveMembershipRequest,
  canRequestMembership,
  ignoreMembershipRequest,
  listMembershipRequests,
  membershipRequestState,
  requestMembership,
} from './membership-request.ts'
import { createTeamspace, setDefaultTeamspace } from './teamspace.ts'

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
  const ws = await createBareWorkspace('멤버 요청')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

const countOf = async (sql: string, params: unknown[]): Promise<number> => Number((await queryOne<{ n: string }>(sql, params)).n)
const requestRow = (id: string) =>
  queryOne<{ status: string; decided_by: string | null; message: string | null; kind: string; node_id: string | null }>(
    `SELECT status, decided_by, message, kind, node_id FROM access_request WHERE id = $1`,
    [id],
  )
const roleOf = (ws: string, userId: string) =>
  queryOne<{ role: string; status: string; join_method: string | null }>(
    `SELECT role, status, join_method FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`,
    [ws, userId],
  )

async function ask(who: Actor, message?: unknown): Promise<string> {
  const result = await requestMembership(who.ctx, { message })
  assert.ok(result.ok, `요청이 거부됐다: ${JSON.stringify(result)}`)
  return result.value.requestId
}

// ── ① 누가 요청하는가 ─────────────────────────────────────────────────

describe('① ★ 누가 요청하는가', () => {
  test('게스트의 요청은 대기 요청 하나와 감사 한 줄을 남긴다 — 메시지 글은 감사에 없다 · 페이지 없는 join_workspace', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const guest = await person('손님', 'guest')
    assert.equal(await membershipRequestState(guest.ctx), 'form')
    const id = await ask(guest, '  함께 일하고 싶습니다  ')

    assert.deepEqual(await requestRow(id), { status: 'pending', decided_by: null, message: '함께 일하고 싶습니다', kind: 'join_workspace', node_id: null })
    assert.equal(await membershipRequestState(guest.ctx), 'pending')
    const audit = await query<{ actor_user_id: string; metadata: Record<string, unknown> }>(
      `SELECT actor_user_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.membership_requested'`,
      [ws],
    )
    assert.equal(audit.length, 1)
    assert.equal(audit[0]!.actor_user_id, guest.userId)
    assert.ok(!JSON.stringify(audit[0]!.metadata).includes('일하고'), '메시지 글이 감사에 있다')
  })

  test('멤버 · 관리자 · 개인 토큰 · 위임은 forbidden — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const admin = await person('관리자', 'membership_admin')
    const mate = await person('동료')
    for (const who of [mate, admin, boss]) {
      assert.deepEqual(await requestMembership(who.ctx, {}), { ok: false, reason: 'forbidden' }, who.userId)
      assert.equal(await membershipRequestState(who.ctx), 'none')
    }
    const token = { ...guest.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    assert.deepEqual(await requestMembership(token, {}), { ok: false, reason: 'forbidden' }, '개인 토큰')
    assert.equal(await membershipRequestState(token), 'none')
    const delegated = { ...guest.ctx, delegation: { automationId: randomUUID() } } as unknown as SessionContext
    assert.deepEqual(await requestMembership(delegated, {}), { ok: false, reason: 'forbidden' }, '위임')
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)

    assert.deepEqual([canRequestMembership('guest'), canRequestMembership('member'), canRequestMembership('owner'), canRequestMembership('membership_admin')], [true, false, false, false])
  })

  test('빠진 게스트의 세션은 forbidden — 역할을 지금 다시 읽는다 · 이미 멤버가 된 사람도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const gone = await person('떠난 손님', 'guest')
    const raised = await person('올라간 손님', 'guest')
    assert.ok((await removeGuest(boss.ctx, gone.userId)).ok)
    assert.ok((await promoteGuest(boss.ctx, raised.userId)).ok)
    assert.deepEqual(await requestMembership(gone.ctx, {}), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await requestMembership(raised.ctx, {}), { ok: false, reason: 'forbidden' }, '세션의 역할은 낡았다')
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)
  })

  test('정책을 끄면 policy_disabled · 폼도 없다 · 켜면 다시 된다 · 이미 있는 대기 요청은 관리자가 처리한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const guest = await person('손님', 'guest')
    const other = await person('다른 손님', 'guest')
    const already = await ask(guest)

    assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_guest_request_membership', false), { ok: true, value: false })
    assert.equal(await membershipRequestState(other.ctx), 'none')
    assert.deepEqual(await requestMembership(other.ctx, {}), { ok: false, reason: 'policy_disabled' })
    const listed = await listMembershipRequests(boss.ctx)
    assert.ok(listed.ok && listed.value.some((r) => r.id === already), '이미 있는 요청은 보인다')
    assert.ok((await ignoreMembershipRequest(boss.ctx, already)).ok)

    assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_guest_request_membership', true), { ok: true, value: true })
    assert.equal(await membershipRequestState(other.ctx), 'form')
    await ask(other)
  })

  test('설정은 소유자만 바꾼다 — 멤버 관리자는 못 바꾼다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const result = await updateSetting(admin.ctx, 'workspace.allow_guest_request_membership', false)
    assert.equal(result.ok, false)
  })

  test('입력 — 메시지 500자(다듬은 뒤)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const guest = await person('손님', 'guest')
    assert.deepEqual(await requestMembership(guest.ctx, { message: 'ㄱ'.repeat(REQUEST_MESSAGE_MAX + 1) }), { ok: false, reason: 'invalid_message' })
    assert.deepEqual(await requestMembership(guest.ctx, { message: 7 }), { ok: false, reason: 'invalid_message' })
    const id = await ask(guest, '   ')
    assert.equal((await requestRow(id)).message, null, '공백뿐인 메시지는 없는 것이다')
  })
})

// ── ② 대기 하나 ───────────────────────────────────────────────────────

describe('② 한 사람에 대기 요청 하나', () => {
  test('둘째 요청은 already_requested · 처리된 뒤에는 다시 된다 · 다른 게스트는 영향이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const a = await person('가', 'guest')
    const b = await person('나', 'guest')
    const first = await ask(a)
    assert.deepEqual(await requestMembership(a.ctx, {}), { ok: false, reason: 'already_requested' })
    await ask(b)
    assert.ok((await ignoreMembershipRequest(boss.ctx, first)).ok)
    await ask(a)
  })

  test('★ 동시에 보내도 하나만 만들어진다 — 진 쪽도 already_requested', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const guest = await person('손님', 'guest')
    const results = await Promise.all([requestMembership(guest.ctx, {}), requestMembership(guest.ctx, {})])
    assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results))
    assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'already_requested' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1 AND kind = 'join_workspace'`, [ws]), 1)
  })
})

// ── ③ 수 제한 ─────────────────────────────────────────────────────────

describe('③ ★ 수 제한 — 접근 요청(RQ-1)과 합쳐 센다', () => {
  test('접근 요청 열 개가 지난 1시간에 이미 있으면 멤버 요청은 rate_limited — 다른 게스트는 영향이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const other = await person('다른 손님', 'guest')
    const page = await createPage(boss.ctx, { title: titleFromPlainText('제한') })
    for (let i = 0; i < REQUESTS_PER_HOUR_MAX; i += 1) {
      await query(
        `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, 'page_access', $3, $4, 'ignored', $5, now(), now())`,
        [randomUUID(), ws, page.id, guest.userId, boss.userId],
      )
    }
    assert.deepEqual(await requestMembership(guest.ctx, {}), { ok: false, reason: 'rate_limited' })
    await ask(other)
  })

  test('멤버 요청도 제한의 수에 든다 — 아홉 + 멤버 요청 하나 = 열 · 다음 접근 요청 몫이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const page = await createPage(boss.ctx, { title: titleFromPlainText('제한') })
    for (let i = 0; i < REQUESTS_PER_HOUR_MAX - 1; i += 1) {
      await query(
        `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, 'page_access', $3, $4, 'ignored', $5, now(), now())`,
        [randomUUID(), ws, page.id, guest.userId, boss.userId],
      )
    }
    const id = await ask(guest)
    assert.deepEqual(await requestMembership(guest.ctx, {}), { ok: false, reason: 'already_requested' }, '이미 있는 요청은 제한보다 먼저')
    assert.ok((await ignoreMembershipRequest(boss.ctx, id)).ok)
    assert.deepEqual(await requestMembership(guest.ctx, {}), { ok: false, reason: 'rate_limited' }, '처리돼도 지난 1시간에 만든 것은 센다')
  })
})

// ── ④ 목록 ────────────────────────────────────────────────────────────

describe('④ 목록 — owner · membership_admin 만 · 대기 중만 · 들어와 있는 게스트의 것만', () => {
  test('관리자는 이름 · 이메일 · 메시지 · 받은 페이지 수를 본다 · 멤버 · 게스트는 forbidden · 처리된 것은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const mate = await person('동료')
    const guest = await person('손님', 'guest')
    const quiet = await person('조용한 손님', 'guest')
    const page = await createPage(boss.ctx, { title: titleFromPlainText('받은 페이지') })
    assert.ok((await inviteGuestToPage(boss.ctx, page.id, guest.email, 'view')).ok)
    const one = await ask(guest, '부탁드립니다')
    const two = await ask(quiet)

    for (const who of [boss, admin]) {
      const listed = await listMembershipRequests(who.ctx)
      assert.ok(listed.ok)
      assert.deepEqual(
        listed.value.map((r) => [r.id, r.requesterId, r.requesterEmail, r.message, r.pages]),
        [
          [two, quiet.userId, quiet.email, null, 0],
          [one, guest.userId, guest.email, '부탁드립니다', 1],
        ],
        '최근 순',
      )
    }
    for (const who of [mate, guest]) assert.deepEqual(await listMembershipRequests(who.ctx), { ok: false, reason: 'forbidden' })

    assert.ok((await ignoreMembershipRequest(boss.ctx, two)).ok)
    const after = await listMembershipRequests(boss.ctx)
    assert.ok(after.ok && after.value.length === 1 && after.value[0]!.id === one, '처리된 것이 남았다')
  })

  test('★ 게스트가 빠지면 목록에서 빠진다 — 다른 워크스페이스의 요청은 보이지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const guest = await person('손님', 'guest')
    const stay = await person('남는 손님', 'guest')
    await ask(guest)
    const kept = await ask(stay)
    const elsewhere = await office()
    const stranger = await elsewhere.person('다른 곳 손님', 'guest')
    await ask(stranger)

    assert.ok((await removeGuest(boss.ctx, guest.userId)).ok)
    const listed = await listMembershipRequests(boss.ctx)
    assert.ok(listed.ok)
    assert.deepEqual(listed.value.map((r) => r.id), [kept])
  })
})

// ── ⑤ 허락 ────────────────────────────────────────────────────────────

describe('⑤ ★ 허락은 같은 트랜잭션의 승격이다', () => {
  test('역할 member · guest_upgrade · 기본 teamspace · 감사 · 요청 approved(decided_by = 허락한 사람)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const guest = await person('손님', 'guest')
    const everyone = await createTeamspace(boss.ctx, { name: `전사-${randomUUID().slice(0, 6)}` })
    assert.ok(everyone.ok)
    assert.ok((await setDefaultTeamspace(boss.ctx, everyone.value.id, true)).ok)
    const id = await ask(guest)

    assert.deepEqual(await approveMembershipRequest(admin.ctx, id), { ok: true, value: { promoted: true, userId: guest.userId, teamspaces: 1 } })
    assert.deepEqual(await roleOf(ws, guest.userId), { role: 'member', status: 'active', join_method: 'guest_upgrade' })
    const row = await requestRow(id)
    assert.equal(row.status, 'approved')
    assert.equal(row.decided_by, admin.userId)
    const audit = await query<{ actor_user_id: string; metadata: Record<string, unknown> }>(
      `SELECT actor_user_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.member_role_changed' AND target_id = $2`,
      [ws, guest.userId],
    )
    assert.equal(audit.length, 1)
    assert.equal(audit[0]!.actor_user_id, admin.userId)
    assert.deepEqual(audit[0]!.metadata, { from: 'guest', to: 'member' })

    // 둘째 허락 · 무시는 decided · 이제 멤버라 목록에도 없다
    assert.deepEqual(await approveMembershipRequest(boss.ctx, id), { ok: false, reason: 'decided' })
    assert.deepEqual(await ignoreMembershipRequest(boss.ctx, id), { ok: false, reason: 'decided' })
    const listed = await listMembershipRequests(boss.ctx)
    assert.ok(listed.ok && listed.value.length === 0)
  })

  test('그사이 이미 멤버가 됐으면 승격 없이 approved 로 닫는다(역할을 건드리지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    // 다른 길(역할만 바뀐 상태)로 이미 멤버가 됐다 — 요청은 아직 대기
    await query(`UPDATE workspace_member SET role = 'member' WHERE workspace_id = $1 AND user_id = $2`, [ws, guest.userId])

    assert.deepEqual(await approveMembershipRequest(boss.ctx, id), { ok: true, value: { promoted: false, userId: guest.userId, reason: 'already_member' } })
    assert.equal((await requestRow(id)).status, 'approved')
    assert.deepEqual(await roleOf(ws, guest.userId), { role: 'member', status: 'active', join_method: (await roleOf(ws, guest.userId)).join_method })
    assert.equal(await countOf(`SELECT count(*) AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.member_role_changed'`, [ws]), 0, '올리지 않았는데 역할 변경 감사가 있다')
  })

  test('게스트 관리 패널의 "멤버로 올리기"(promoteGuest)도 그 사람의 대기 요청을 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    assert.ok((await promoteGuest(boss.ctx, guest.userId)).ok)
    const row = await requestRow(id)
    assert.equal(row.status, 'approved')
    assert.equal(row.decided_by, boss.userId)
    assert.deepEqual(await approveMembershipRequest(boss.ctx, id), { ok: false, reason: 'decided' })
  })

  test('그사이 빠진 게스트는 처리할 수 없다 — not_found · 요청은 대기 그대로 · 역할은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    assert.ok((await removeGuest(boss.ctx, guest.userId)).ok)

    assert.deepEqual(await approveMembershipRequest(boss.ctx, id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await ignoreMembershipRequest(boss.ctx, id), { ok: false, reason: 'not_found' })
    assert.equal((await requestRow(id)).status, 'pending')
    assert.deepEqual(await roleOf(ws, guest.userId), { role: 'guest', status: 'removed', join_method: (await roleOf(ws, guest.userId)).join_method })
  })

  test('없는 요청 · 다른 워크스페이스의 요청은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const elsewhere = await office()
    const stranger = await elsewhere.person('다른 곳 손님', 'guest')
    const foreign = await ask(stranger)
    assert.deepEqual(await approveMembershipRequest(boss.ctx, randomUUID()), { ok: false, reason: 'not_found' })
    assert.deepEqual(await approveMembershipRequest(boss.ctx, foreign), { ok: false, reason: 'not_found' })
    assert.deepEqual(await ignoreMembershipRequest(boss.ctx, foreign), { ok: false, reason: 'not_found' })
    assert.equal((await requestRow(foreign)).status, 'pending')
  })
})

// ── ⑥ 무시 · 권한 ─────────────────────────────────────────────────────

describe('⑥ 무시 · 처리할 수 없는 사람', () => {
  test('무시는 역할을 바꾸지 않는다 · decided_by 가 남는다 · 감사는 요청 한 줄뿐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    assert.deepEqual(await ignoreMembershipRequest(boss.ctx, id), { ok: true, value: null })
    const row = await requestRow(id)
    assert.equal(row.status, 'ignored')
    assert.equal(row.decided_by, boss.userId)
    assert.equal((await roleOf(ws, guest.userId)).role, 'guest')
    assert.equal(await countOf(`SELECT count(*) AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.member_role_changed'`, [ws]), 0)
  })

  test('멤버 · 게스트(자기 요청도)는 허락도 무시도 못 한다 — 요청은 대기 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const mate = await person('동료')
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    for (const who of [mate, guest]) {
      assert.deepEqual(await approveMembershipRequest(who.ctx, id), { ok: false, reason: 'forbidden' }, who.userId)
      assert.deepEqual(await ignoreMembershipRequest(who.ctx, id), { ok: false, reason: 'forbidden' }, who.userId)
    }
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal((await roleOf(ws, guest.userId)).role, 'guest', '스스로 올라갔다')
  })

  test('개인 토큰 · 위임 컨텍스트는 처리하지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const guest = await person('손님', 'guest')
    const id = await ask(guest)
    const token = { ...boss.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    assert.deepEqual(await approveMembershipRequest(token, id), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await listMembershipRequests(token), { ok: false, reason: 'forbidden' })
    assert.equal((await requestRow(id)).status, 'pending')
  })
})
