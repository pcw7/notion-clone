/**
 * 멤버 추가 요청 — RQ-3 (F-06-15 · F-14-10 · DB)
 *
 * 이 파일이 지키는 것(정본 §3.3 [보강 RQ-3]).
 *
 *   ① ★ 누가 요청하는가 — 멤버의 로그인 세션만. 게스트 · 초대할 수 있는 역할 · 개인 토큰은 forbidden · 정책을 끄면 policy_disabled
 *   ② 이미 멤버 · 이미 초대 · 같은 이메일의 둘째 요청(다른 요청자 · 동시에도) — 대소문자만 다른 이메일도 같은 이메일이다
 *   ③ ★ 수 제한은 접근 요청(RQ-1)과 같은 표 · 같은 상한이다 — 합쳐 센다
 *   ④ 목록은 owner · membership_admin 만 · 대기 중만
 *   ⑤ ★ 허락은 같은 트랜잭션의 초대다 — 초대 하나 · 요청 approved · 그사이 멤버가 됐거나 초대가 생겼으면 새 초대 없이 닫힌다
 *   ⑥ 무시는 아무것도 만들지 않는다 · 멤버는 처리하지 못한다 · 감사에 메시지 글이 없다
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
import { createEmailInvite } from './invite.ts'
import {
  approveAddMemberRequest,
  canRequestAddMember,
  ignoreAddMemberRequest,
  listAddMemberRequests,
  memberRequestFormAvailable,
  parseInviteeEmail,
  requestAddMember,
} from './member-request.ts'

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

let seq = 0
const freshEmail = (): string => `rq3-${(seq += 1)}-${randomUUID().slice(0, 6)}@example.com`

async function office() {
  const ws = await createBareWorkspace('멤버 추가 요청')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

const countOf = async (sql: string, params: unknown[]): Promise<number> => Number((await queryOne<{ n: string }>(sql, params)).n)
const invitesOf = (ws: string, email: string) =>
  countOf(`SELECT count(*) AS n FROM workspace_invite WHERE workspace_id = $1 AND email = $2 AND revoked_at IS NULL AND accepted_at IS NULL`, [ws, email])
const requestRow = (id: string) =>
  queryOne<{ status: string; decided_by: string | null; invitee_email: string; message: string | null }>(
    `SELECT status, decided_by, invitee_email::text AS invitee_email, message FROM access_request WHERE id = $1`,
    [id],
  )

async function ask(who: Actor, email: string, message?: unknown): Promise<string> {
  const result = await requestAddMember(who.ctx, { email, message })
  assert.ok(result.ok, `요청이 거부됐다: ${JSON.stringify(result)}`)
  return result.value.requestId
}

// ── ① 누가 요청하는가 ─────────────────────────────────────────────────

describe('① ★ 누가 요청하는가', () => {
  test('멤버의 요청은 대기 요청 하나와 감사 한 줄을 남긴다 — 메시지 글은 감사에 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const mate = await person('동료')
    const email = freshEmail()
    const id = await ask(mate, ` ${email} `, '  우리 팀에 오면 좋겠어요  ')

    assert.deepEqual(await requestRow(id), { status: 'pending', decided_by: null, invitee_email: email, message: '우리 팀에 오면 좋겠어요' })
    const row = await queryOne<{ requester_id: string; kind: string; node_id: string | null }>(`SELECT requester_id, kind, node_id FROM access_request WHERE id = $1`, [id])
    assert.deepEqual(row, { requester_id: mate.userId, kind: 'add_member', node_id: null })

    const audit = await query<{ actor_user_id: string; metadata: Record<string, unknown> }>(
      `SELECT actor_user_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.member_add_requested'`,
      [ws],
    )
    assert.equal(audit.length, 1)
    assert.equal(audit[0]!.actor_user_id, mate.userId)
    assert.deepEqual(audit[0]!.metadata, { email })
    assert.ok(!JSON.stringify(audit[0]!.metadata).includes('좋겠어요'), '메시지 글이 감사에 있다')
  })

  test('게스트 · 초대할 수 있는 역할 · 개인 토큰은 forbidden — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const guest = await person('손님', 'guest')
    const admin = await person('관리자', 'membership_admin')
    const mate = await person('동료')
    const email = freshEmail()
    for (const who of [guest, admin, boss]) {
      assert.deepEqual(await requestAddMember(who.ctx, { email }), { ok: false, reason: 'forbidden' }, who.userId)
    }
    const token = { ...mate.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    assert.deepEqual(await requestAddMember(token, { email }), { ok: false, reason: 'forbidden' }, '개인 토큰')
    const delegated = { ...mate.ctx, delegation: { automationId: randomUUID() } } as unknown as SessionContext
    assert.deepEqual(await requestAddMember(delegated, { email }), { ok: false, reason: 'forbidden' }, '위임')
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)

    assert.deepEqual([canRequestAddMember('member'), canRequestAddMember('guest'), canRequestAddMember('owner'), canRequestAddMember('membership_admin')], [true, false, false, false])
  })

  test('내보내졌거나 나간 멤버의 세션은 forbidden — 역할을 지금 다시 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const mate = await person('곧 떠날 사람')
    await query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId]).catch(() => undefined)
    const status = (await queryOne<{ status: string }>(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId])).status
    if (status === 'active') return t.skip('멤버 상태를 바꿀 수 없다')
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail() }), { ok: false, reason: 'forbidden' })
  })

  test('정책을 끄면 policy_disabled · 폼도 없다 · 켜면 다시 된다 · 이미 있는 대기 요청은 관리자가 처리한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    assert.equal(await memberRequestFormAvailable(mate.ctx), true)
    const already = await ask(mate, freshEmail())

    assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_member_request_add_members', false), { ok: true, value: false })
    assert.equal(await memberRequestFormAvailable(mate.ctx), false)
    assert.equal(await memberRequestFormAvailable(boss.ctx), false, '관리자는 요청하지 않는다')
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail() }), { ok: false, reason: 'policy_disabled' })
    const listed = await listAddMemberRequests(boss.ctx)
    assert.ok(listed.ok && listed.value.some((r) => r.id === already), '이미 있는 요청은 보인다')
    assert.ok((await ignoreAddMemberRequest(boss.ctx, already)).ok)

    assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_member_request_add_members', true), { ok: true, value: true })
    assert.equal(await memberRequestFormAvailable(mate.ctx), true)
    await ask(mate, freshEmail())
  })

  test('입력 — 이메일 모양 · 메시지 500자(다듬은 뒤)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const mate = await person('동료')
    for (const bad of ['', 'no-at', 'a@b', 42, null, undefined, 'a b@c.d']) {
      assert.deepEqual(await requestAddMember(mate.ctx, { email: bad }), { ok: false, reason: 'invalid_email' }, String(bad))
    }
    assert.equal(parseInviteeEmail(' x@y.zz '), 'x@y.zz')
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail(), message: 'ㄱ'.repeat(REQUEST_MESSAGE_MAX + 1) }), { ok: false, reason: 'invalid_message' })
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail(), message: 7 }), { ok: false, reason: 'invalid_message' })
    await ask(mate, freshEmail(), 'ㄱ'.repeat(REQUEST_MESSAGE_MAX))
    const id = await ask(mate, freshEmail(), '   ')
    assert.equal((await requestRow(id)).message, null, '공백뿐인 메시지는 없는 것이다')
  })
})

// ── ② 이미 있는 것 ────────────────────────────────────────────────────

describe('② 이미 멤버 · 이미 초대 · 같은 이메일의 둘째 요청', () => {
  test('이미 멤버(별칭 아닌 대표 주소) · 대기 초대가 있으면 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const other = await person('다른 멤버')
    assert.deepEqual(await requestAddMember(mate.ctx, { email: other.email }), { ok: false, reason: 'already_member' })
    assert.deepEqual(await requestAddMember(mate.ctx, { email: other.email.toUpperCase() }), { ok: false, reason: 'already_member' }, '대소문자')

    const invited = freshEmail()
    assert.ok((await createEmailInvite(boss.ctx, { email: invited, role: 'member' })).ok)
    assert.deepEqual(await requestAddMember(mate.ctx, { email: invited }), { ok: false, reason: 'already_invited' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)
  })

  test('같은 이메일의 둘째 요청은 요청자가 달라도 · 대소문자만 달라도 already_requested · 처리된 뒤에는 다시 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const a = await person('가')
    const b = await person('나')
    const email = freshEmail()
    const first = await ask(a, email)
    assert.deepEqual(await requestAddMember(a.ctx, { email }), { ok: false, reason: 'already_requested' })
    assert.deepEqual(await requestAddMember(b.ctx, { email: email.toUpperCase() }), { ok: false, reason: 'already_requested' })
    assert.ok((await ignoreAddMemberRequest(boss.ctx, first)).ok)
    await ask(b, email)
  })

  test('★ 동시에 보내도 하나만 만들어진다 — 진 쪽도 already_requested', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const a = await person('가')
    const b = await person('나')
    const email = freshEmail()
    const results = await Promise.all([requestAddMember(a.ctx, { email }), requestAddMember(b.ctx, { email })])
    assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results))
    assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'already_requested' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1 AND kind = 'add_member'`, [ws]), 1)
  })
})

// ── ③ 수 제한 ─────────────────────────────────────────────────────────

describe('③ ★ 수 제한 — 접근 요청(RQ-1)과 합쳐 센다', () => {
  test('접근 요청 아홉 + 멤버 추가 하나 = 열 · 열한째는 rate_limited — 다른 사람 · 이미 있는 요청은 영향이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const other = await person('다른 멤버')
    const page = await createPage(boss.ctx, { title: titleFromPlainText('제한') })
    // 지난 1시간에 만든 접근 요청 아홉(이미 처리됨 — 결정된 것도 센다)
    for (let i = 0; i < REQUESTS_PER_HOUR_MAX - 1; i += 1) {
      await query(
        `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, 'page_access', $3, $4, 'ignored', $5, now(), now())`,
        [randomUUID(), ws, page.id, mate.userId, boss.userId],
      )
    }
    const tenth = freshEmail()
    await ask(mate, tenth)
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail() }), { ok: false, reason: 'rate_limited' })
    assert.deepEqual(await requestAddMember(mate.ctx, { email: tenth }), { ok: false, reason: 'already_requested' }, '이미 있는 요청은 제한보다 먼저')
    await ask(other, freshEmail())
  })

  test('한 번에 열어 둘 수 있는 대기 요청 30개 — 멤버 추가 요청도 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const mate = await person('동료')
    // 한 시간보다 오래된 대기 요청 서른(멤버 추가) — 시간당 제한은 닿지 않고 열린 수만 닿는다
    for (let i = 0; i < 30; i += 1) {
      await query(
        `INSERT INTO access_request (id, workspace_id, kind, requester_id, invitee_email, status, created_at)
         VALUES ($1, $2, 'add_member', $3, $4, 'pending', now() - interval '3 hours')`,
        [randomUUID(), ws, mate.userId, freshEmail()],
      )
    }
    assert.deepEqual(await requestAddMember(mate.ctx, { email: freshEmail() }), { ok: false, reason: 'rate_limited' })
  })
})

// ── ④ 목록 ────────────────────────────────────────────────────────────

describe('④ 목록 — owner · membership_admin 만 · 대기 중만 · 최근 순', () => {
  test('관리자는 요청한 사람 · 들일 이메일 · 메시지를 본다 · 멤버 · 게스트는 forbidden · 처리된 것은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const guest = await person('손님', 'guest')
    const mate = await person('동료')
    const e1 = freshEmail()
    const e2 = freshEmail()
    const id1 = await ask(mate, e1, '먼저')
    const id2 = await ask(mate, e2, '나중')

    for (const who of [mate, guest]) assert.deepEqual(await listAddMemberRequests(who.ctx), { ok: false, reason: 'forbidden' })
    for (const who of [boss, admin]) {
      const listed = await listAddMemberRequests(who.ctx)
      assert.ok(listed.ok)
      assert.deepEqual(
        listed.value.map((r) => [r.id, r.inviteeEmail, r.message, r.requesterId, r.requesterName]),
        [
          [id2, e2, '나중', mate.userId, '동료'],
          [id1, e1, '먼저', mate.userId, '동료'],
        ],
      )
      assert.equal(listed.value[0]!.requesterEmail, mate.email)
    }
    assert.ok((await ignoreAddMemberRequest(admin.ctx, id1)).ok)
    const after = await listAddMemberRequests(boss.ctx)
    assert.ok(after.ok && after.value.length === 1 && after.value[0]!.id === id2)
  })

  test('다른 워크스페이스의 요청은 보이지도 처리되지도 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await office()
    const b = await office()
    const id = await ask(await a.person('동료'), freshEmail())
    const listed = await listAddMemberRequests(b.boss.ctx)
    assert.ok(listed.ok && listed.value.length === 0)
    assert.deepEqual(await approveAddMemberRequest(b.boss.ctx, id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await ignoreAddMemberRequest(b.boss.ctx, id), { ok: false, reason: 'not_found' })
    assert.equal((await requestRow(id)).status, 'pending')
  })
})

// ── ⑤ 허락 ────────────────────────────────────────────────────────────

describe('⑤ ★ 허락은 같은 트랜잭션의 초대다', () => {
  test('허락하면 초대 하나(역할 member · 초대한 사람 = 허락한 사람) · 요청 approved · 감사 · 메일에 쓸 토큰', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const mate = await person('동료')
    const email = freshEmail()
    const id = await ask(mate, email, '부탁해요')

    const done = await approveAddMemberRequest(admin.ctx, id)
    assert.ok(done.ok && done.value.invited)
    assert.equal(done.value.email, email)
    assert.ok(done.value.invited && done.value.token.length > 20)

    const invite = await queryOne<{ role: string; created_by: string; kind: string }>(
      `SELECT role, created_by, kind FROM workspace_invite WHERE workspace_id = $1 AND email = $2`,
      [ws, email],
    )
    assert.deepEqual(invite, { role: 'member', created_by: admin.userId, kind: 'email' })
    assert.equal(await invitesOf(ws, email), 1)
    const row = await requestRow(id)
    assert.equal(row.status, 'approved')
    assert.equal(row.decided_by, admin.userId)
    assert.equal(await countOf(`SELECT count(*) AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.member_invited' AND actor_user_id = $2`, [ws, admin.userId]), 1)

    assert.deepEqual(await approveAddMemberRequest(boss.ctx, id), { ok: false, reason: 'decided' }, '두 번 허락하지 않는다')
    assert.deepEqual(await ignoreAddMemberRequest(boss.ctx, id), { ok: false, reason: 'decided' })
    assert.equal(await invitesOf(ws, email), 1)
  })

  test('그사이 멤버가 됐으면 초대 없이 approved 로 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const mate = await joinAs(ws, await createUser('동료'), 'member')
    const newcomer = await createUser('새 사람')
    const id = await ask(mate, newcomer.email)
    await joinAs(ws, newcomer, 'member')

    const done = await approveAddMemberRequest(boss.ctx, id)
    assert.deepEqual(done, { ok: true, value: { invited: false, email: newcomer.email, reason: 'already_member' } })
    assert.equal(await invitesOf(ws, newcomer.email), 0)
    assert.equal((await requestRow(id)).status, 'approved')
  })

  test('그사이 초대가 생겼으면 새 초대 없이 approved 로 닫는다 — 있던 초대는 그대로다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const email = freshEmail()
    const id = await ask(mate, email)
    const direct = await createEmailInvite(boss.ctx, { email, role: 'member' })
    assert.ok(direct.ok)

    assert.deepEqual(await approveAddMemberRequest(boss.ctx, id), { ok: true, value: { invited: false, email, reason: 'already_invited' } })
    assert.equal(await invitesOf(ws, email), 1)
    assert.equal((await queryOne<{ id: string }>(`SELECT id FROM workspace_invite WHERE workspace_id = $1 AND email = $2`, [ws, email])).id, direct.inviteId)
    assert.equal((await requestRow(id)).status, 'approved')
  })
})

// ── ⑥ 무시 · 처리 권한 ────────────────────────────────────────────────

describe('⑥ 무시 · 처리 권한', () => {
  test('무시는 초대를 만들지 않고 요청자에게 알리지 않는다 — 알림 행이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const email = freshEmail()
    const id = await ask(mate, email)
    const notificationsBefore = await countOf(`SELECT count(*) AS n FROM notification WHERE workspace_id = $1`, [ws])

    assert.deepEqual(await ignoreAddMemberRequest(boss.ctx, id), { ok: true, value: null })
    const row = await requestRow(id)
    assert.equal(row.status, 'ignored')
    assert.equal(row.decided_by, boss.userId)
    assert.equal(await invitesOf(ws, email), 0)
    assert.equal(await countOf(`SELECT count(*) AS n FROM notification WHERE workspace_id = $1`, [ws]), notificationsBefore)
  })

  test('★ 멤버 · 게스트는 허락도 무시도 못 한다 — 요청은 대기 그대로 · 모르는 id 는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, person } = await office()
    const mate = await person('동료')
    const guest = await person('손님', 'guest')
    const email = freshEmail()
    const id = await ask(mate, email)
    for (const who of [mate, guest]) {
      assert.deepEqual(await approveAddMemberRequest(who.ctx, id), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await ignoreAddMemberRequest(who.ctx, id), { ok: false, reason: 'forbidden' })
    }
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal(await invitesOf(ws, email), 0)
    const { boss } = await office()
    assert.deepEqual(await approveAddMemberRequest(boss.ctx, randomUUID()), { ok: false, reason: 'not_found' })
  })
})
