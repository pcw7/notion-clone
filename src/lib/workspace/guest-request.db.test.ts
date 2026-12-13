/**
 * 게스트 추가 요청 — RQ-4 (F-06-15 · F-06-11 · DB)
 *
 * 이 파일이 지키는 것(정본 §3.3 [보강 RQ-4]).
 *
 *   ① ★ 언제 서는가 — 정책이 멤버의 게스트 초대를 막았을 때만(켜져 있으면 not_needed) · 요청 정책을 끄면 policy_disabled
 *   ② ★ 누가 요청하는가 — 그 페이지의 공유 게이트를 지나는 로그인 세션만(보기만 · 못 보는 사람은 거부) · 게스트 레벨만
 *   ③ 이미 워크스페이스의 사람 · 같은 페이지 · 같은 이메일의 둘째 요청 · 수 제한은 접근 요청과 합쳐 센다
 *   ④ ★ 알림은 그 페이지에 manage_perm 이 있는 owner · membership_admin 에게만 — 요청한 사람 자신은 아니다
 *   ⑤ ★ 허락은 허락하는 사람의 초대다 — 계정 있는 이메일은 게스트 부여 · 없으면 대기 초대 · 게스트 한도가 차 있으면 거부되고 요청은 대기 그대로
 *   ⑥ 멤버는 처리하지 못한다 · 무시는 아무것도 만들지 않는다 · 휴지통 페이지는 처리할 수 없다 · 감사에 메시지 글이 없다
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { query, queryOne } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { listInbox } from '../notification/inbox.ts'
import { REQUESTS_PER_HOUR_MAX, REQUEST_MESSAGE_MAX } from '../permissions/access-request-message.ts'
import { grantAccess } from '../permissions/acl.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import {
  approveAddGuestRequest,
  canDecideGuestRequest,
  guestRequestAvailable,
  ignoreAddGuestRequest,
  listGuestRequests,
  requestAddGuest,
} from './guest-request.ts'
import { inviteGuestToPage } from './guest.ts'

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
const freshEmail = (): string => `rq4-${(seq += 1)}-${randomUUID().slice(0, 6)}@example.com`
const unique = (name: string): string => `${name} ${(seq += 1)}`

/** 정책이 멤버의 게스트 초대를 막은 사무실 — 대표(owner) · 멤버 관리자 · 멤버. 대표의 페이지는 모두에게 열려 있다(최상위). */
async function office(opts: { blocked?: boolean } = {}) {
  const ws = await createBareWorkspace('게스트 요청')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  if (opts.blocked !== false) assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_member_invite_guests', false), { ok: true, value: false })
  return { ws, boss, person }
}

const page = async (by: Actor, where: { privateTop?: true } = {}): Promise<BlockId> =>
  (await createPage(by.ctx, { ...where, title: titleFromPlainText(unique('문서')) })).id

const countOf = async (sql: string, params: unknown[]): Promise<number> => Number((await queryOne<{ n: string }>(sql, params)).n)
const requestRow = (id: string) =>
  queryOne<{ status: string; decided_by: string | null; invitee_email: string; requested_level: string; message: string | null; node_id: string }>(
    `SELECT status, decided_by, invitee_email::text AS invitee_email, requested_level, message, node_id FROM access_request WHERE id = $1`,
    [id],
  )
const membership = async (ws: string, userId: string) =>
  (await query<{ role: string; status: string }>(`SELECT role, status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, userId]))[0] ?? null
const pendingInvites = (ws: string, email: string) =>
  countOf(`SELECT count(*) AS n FROM workspace_invite WHERE workspace_id = $1 AND email = $2 AND role = 'guest' AND revoked_at IS NULL AND accepted_at IS NULL`, [ws, email])
const recipientsOf = async (ws: string, requestId: string): Promise<string[]> =>
  (
    await query<{ recipient_id: string }>(
      `SELECT n.recipient_id FROM notification n JOIN activity_event e ON e.id = n.event_ids[1]
        WHERE n.workspace_id = $1 AND n.kind = 'guest_requested' AND e.payload->>'request_id' = $2 ORDER BY n.recipient_id`,
      [ws, requestId],
    )
  ).map((r) => r.recipient_id)

async function ask(who: Actor, pageId: string, email: string, level = 'view', message?: unknown): Promise<string> {
  const result = await requestAddGuest(who.ctx, pageId, { email, level, message })
  assert.ok(result.ok, `요청이 거부됐다: ${JSON.stringify(result)}`)
  return result.value.requestId
}

// ── ① 언제 서는가 ─────────────────────────────────────────────────────

describe('① ★ 정책이 막았을 때만 선다', () => {
  test('정책이 켜져 있으면 not_needed — 아무것도 쓰지 않는다 · 막으면 요청이 서고 감사 한 줄 · 알림은 대표에게', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office({ blocked: false })
    const mate = await person('동료')
    const doc = await page(boss)
    const email = freshEmail()

    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email, level: 'view' }), { ok: false, reason: 'not_needed' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)

    assert.ok((await updateSetting(boss.ctx, 'workspace.allow_member_invite_guests', false)).ok)
    // 같은 사람이 초대하면 policy_disabled 다 — 그 자리가 요청이 서는 자리다
    assert.deepEqual(await inviteGuestToPage(mate.ctx, doc, email, 'view'), { ok: false, reason: 'policy_disabled' })
    const id = await ask(mate, doc, ` ${email} `, 'comment', '  같이 일할 외부 디자이너예요  ')

    assert.deepEqual(await requestRow(id), {
      status: 'pending',
      decided_by: null,
      invitee_email: email,
      requested_level: 'comment',
      message: '같이 일할 외부 디자이너예요',
      node_id: doc,
    })
    const audit = await query<{ actor_user_id: string; target_id: string | null; metadata: Record<string, unknown> }>(
      `SELECT actor_user_id, target_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.guest_add_requested'`,
      [ws],
    )
    assert.equal(audit.length, 1)
    assert.equal(audit[0]!.actor_user_id, mate.userId)
    assert.deepEqual(audit[0]!.metadata, { email, level: 'comment' })
    assert.ok(!JSON.stringify(audit[0]!.metadata).includes('디자이너'), '메시지 글이 감사에 있다')
    assert.deepEqual(await recipientsOf(ws, id), [boss.userId], '알림은 대표에게(요청한 사람 제외)')
    assert.equal(await countOf(`SELECT count(*) AS n FROM workspace_invite WHERE workspace_id = $1`, [ws]), 0, '요청은 초대를 만들지 않는다')
  })

  test('소유자 · 멤버 관리자는 정책이 면제한다 — 요청할 일이 없다(not_needed)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const admin = await person('관리자', 'membership_admin')
    const doc = await page(boss)
    for (const who of [boss, admin]) {
      assert.deepEqual(await requestAddGuest(who.ctx, doc, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'not_needed' }, who.userId)
    }
  })

  test('요청 정책을 끄면 policy_disabled · 이미 있는 요청은 그대로 · 단추도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    assert.equal(await guestRequestAvailable(mate.ctx), true)
    const before = await ask(mate, doc, freshEmail())

    assert.deepEqual(await updateSetting(boss.ctx, 'workspace.allow_member_request_add_guests', false), { ok: true, value: false })
    assert.equal(await guestRequestAvailable(mate.ctx), false)
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'policy_disabled' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1 AND kind = 'add_guest'`, [ws]), 1)
    // 이미 있는 요청은 관리자가 계속 처리한다
    assert.ok((await approveAddGuestRequest(boss.ctx, doc, before)).ok)
  })

  test('로그인 세션이 아니면(개인 토큰 · 위임) forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const token = { ...mate.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    const delegated = { ...mate.ctx, delegation: { automationId: randomUUID() } } as unknown as SessionContext
    for (const ctx of [token, delegated]) {
      assert.deepEqual(await requestAddGuest(ctx, doc, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'forbidden' })
    }
  })
})

// ── ② 누가 요청하는가 ─────────────────────────────────────────────────

describe('② ★ 공유 게이트를 지나는 사람만 · 게스트 레벨만', () => {
  test('보기만 하는 멤버는 forbidden · 못 보는 멤버는 not_found · 게스트는 forbidden — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const viewer = await person('보기만')
    const stranger = await person('못 보는 사람')
    const guest = await person('손님', 'guest')
    const doc = await page(boss, { privateTop: true })
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: viewer.userId }, 'view')).ok)
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: guest.userId }, 'edit')).ok)

    const email = freshEmail()
    assert.deepEqual(await requestAddGuest(viewer.ctx, doc, { email, level: 'view' }), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await requestAddGuest(stranger.ctx, doc, { email, level: 'view' }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await requestAddGuest(guest.ctx, doc, { email, level: 'view' }), { ok: false, reason: 'forbidden' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)
  })

  test('게스트 레벨(읽기 · 댓글 · 편집)만 — 전체 권한 · 내용 편집 · 모르는 값은 invalid_level · 이메일 모양 · 메시지 길이', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    for (const level of ['full_access', 'edit_content', 'create', 'owner', undefined, 3]) {
      assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level }), { ok: false, reason: 'invalid_level' }, String(level))
    }
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: 'not-an-email', level: 'view' }), { ok: false, reason: 'invalid_email' })
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: 42, level: 'view' }), { ok: false, reason: 'invalid_email' })
    const tooLong = 'ㅁ'.repeat(REQUEST_MESSAGE_MAX + 1)
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level: 'view', message: tooLong }), { ok: false, reason: 'invalid_message' })
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level: 'view', message: 7 }), { ok: false, reason: 'invalid_message' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)
    for (const level of ['view', 'comment', 'edit']) await ask(mate, doc, freshEmail(), level)
    await ask(mate, doc, freshEmail(), 'view', 'ㅁ'.repeat(REQUEST_MESSAGE_MAX))
  })

  test('휴지통 · 없는 페이지는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    await trashPage(boss.ctx, doc)
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await requestAddGuest(mate.ctx, randomUUID() as BlockId, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'not_found' })
  })
})

// ── ③ 이미 있는 사람 · 이미 있는 요청 · 수 제한 ───────────────────────

describe('③ 이미 있는 사람 · 이미 있는 요청 · 수 제한', () => {
  test('이미 이 워크스페이스의 사람(멤버 · 게스트 · 대소문자만 다른 주소)이면 already_in_workspace — 요청이 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const other = await person('다른 멤버')
    const guest = await person('손님', 'guest')
    const doc = await page(boss)
    for (const who of [other, guest]) {
      assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: who.email, level: 'view' }), { ok: false, reason: 'already_in_workspace' })
    }
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: other.email.toUpperCase(), level: 'view' }), { ok: false, reason: 'already_in_workspace' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1`, [ws]), 0)
    // 계정은 있지만 이 워크스페이스의 사람이 아니면 요청이 선다
    const outsider = await createUser('바깥 사람')
    await ask(mate, doc, outsider.email)
  })

  test('같은 페이지 · 같은 이메일의 둘째 요청은 요청자가 달라도 · 대소문자만 달라도 already_requested · 다른 페이지 · 다른 이메일 · 처리된 뒤에는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const a = await person('가')
    const b = await person('나')
    const doc = await page(boss)
    const otherDoc = await page(boss)
    const email = freshEmail()
    const first = await ask(a, doc, email)
    assert.deepEqual(await requestAddGuest(a.ctx, doc, { email, level: 'edit' }), { ok: false, reason: 'already_requested' })
    assert.deepEqual(await requestAddGuest(b.ctx, doc, { email: email.toUpperCase(), level: 'view' }), { ok: false, reason: 'already_requested' })
    await ask(a, doc, freshEmail()) // 같은 사람이 같은 페이지에 다른 이메일 — 된다
    await ask(a, otherDoc, email) // 다른 페이지 — 따로 선다
    assert.ok((await ignoreAddGuestRequest(boss.ctx, doc, first)).ok)
    await ask(b, doc, email)
  })

  test('★ 동시에 보내도 하나만 만들어진다 — 진 쪽도 already_requested', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const a = await person('가')
    const b = await person('나')
    const doc = await page(boss)
    const email = freshEmail()
    const results = await Promise.all([requestAddGuest(a.ctx, doc, { email, level: 'view' }), requestAddGuest(b.ctx, doc, { email, level: 'view' })])
    assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results))
    assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'already_requested' })
    assert.equal(await countOf(`SELECT count(*) AS n FROM access_request WHERE workspace_id = $1 AND kind = 'add_guest'`, [ws]), 1)
  })

  test('★ 수 제한은 접근 요청과 같은 표다 — 접근 요청 아홉 + 게스트 요청 하나 = 열 · 열한째는 rate_limited · 이미 있는 요청은 제한보다 먼저', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const other = await person('다른 멤버')
    const doc = await page(boss)
    for (let i = 0; i < REQUESTS_PER_HOUR_MAX - 1; i += 1) {
      await query(
        `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, 'page_access', $3, $4, 'ignored', $5, now(), now())`,
        [randomUUID(), ws, doc, mate.userId, boss.userId],
      )
    }
    const tenth = freshEmail()
    await ask(mate, doc, tenth)
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: freshEmail(), level: 'view' }), { ok: false, reason: 'rate_limited' })
    assert.deepEqual(await requestAddGuest(mate.ctx, doc, { email: tenth, level: 'view' }), { ok: false, reason: 'already_requested' })
    await ask(other, doc, freshEmail())
  })
})

// ── ④ 알림을 받는 사람 ────────────────────────────────────────────────

describe('④ ★ 알림은 그 페이지에 manage_perm 이 있는 관리 역할에게만', () => {
  test('개인 페이지는 그 페이지를 공유할 수 있는 관리 역할만 받는다 — 권한 없는 대표는 받지 않는다 · 멤버 관리자도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const admin = await person('관리자', 'membership_admin')
    const adminB = await person('다른 관리자', 'membership_admin')
    // 동료의 개인 페이지 — 대표 · 관리자는 이 페이지에 아무 권한이 없다
    const mine = await page(mate, { privateTop: true })
    assert.deepEqual(await recipientsOf(ws, await ask(mate, mine, freshEmail())), [], '아무도 공유할 수 없다')

    assert.ok((await grantAccess(mate.ctx, mine, { type: 'user', id: admin.userId }, 'full_access')).ok)
    assert.ok((await grantAccess(mate.ctx, mine, { type: 'user', id: adminB.userId }, 'view')).ok)
    assert.ok((await grantAccess(mate.ctx, mine, { type: 'user', id: boss.userId }, 'edit')).ok)
    const id = await ask(mate, mine, freshEmail())
    assert.deepEqual(await recipientsOf(ws, id), [admin.userId], '전체 권한이 있는 관리자에게만 — 읽기 · 편집뿐인 대표 · 관리자는 아니다')

    // 대표의 열린 페이지는 대표 · 관리자 모두(최상위는 전원이 전체 권한)
    const open = await page(boss)
    const idOpen = await ask(mate, open, freshEmail())
    assert.deepEqual(await recipientsOf(ws, idOpen), [boss.userId, admin.userId, adminB.userId].sort())
  })
})

describe('④-2 인박스 카드는 지금의 요청 행을 읽는다', () => {
  test('요청한 사람 · 이메일 · 레벨 · 메시지 · 상태 — 처리되면 지금 상태 · 요청한 사람의 인박스에는 없다 · N3 복제 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const email = freshEmail()
    const id = await ask(mate, doc, email, 'edit', '사정이 있어요 보고서용')

    const card = async () => (await listInbox(boss.ctx)).find((i) => i.pageId === doc && i.kind === 'guest_requested')
    const first = await card()
    assert.deepEqual(
      [first?.access?.requesterName, first?.access?.inviteeEmail, first?.access?.level, first?.access?.message, first?.access?.status, first?.access?.kind],
      ['동료', email, 'edit', '사정이 있어요 보고서용', 'pending', 'add_guest'],
    )
    assert.deepEqual((await listInbox(mate.ctx)).filter((i) => i.kind === 'guest_requested'), [], '요청한 사람은 알림을 받지 않는다')
    const copies = await queryOne<{ n: string }>(
      `SELECT (SELECT count(*) FROM activity_event WHERE payload::text LIKE '%보고서용%' OR payload::text LIKE $2)
            + (SELECT count(*) FROM notification n WHERE n.page_id = $1 AND (to_jsonb(n)::text LIKE '%보고서용%' OR to_jsonb(n)::text LIKE $2)) AS n`,
      [doc, `%${email}%`],
    )
    assert.equal(Number(copies.n), 0, '메시지 · 이메일이 알림 · 활동 이벤트에 복제됐다')

    assert.ok((await ignoreAddGuestRequest(boss.ctx, doc, id)).ok)
    assert.equal((await card())?.access?.status, 'ignored')
  })

  test('그 페이지를 공유할 수 없게 된 사람에게는 이메일 · 메시지가 내려가지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { person } = await office()
    const mate = await person('동료')
    const admin = await person('관리자', 'membership_admin')
    const doc = await page(mate, { privateTop: true })
    assert.ok((await grantAccess(mate.ctx, doc, { type: 'user', id: admin.userId }, 'full_access')).ok)
    await ask(mate, doc, freshEmail(), 'view', '비밀 메시지')
    assert.equal((await listInbox(admin.ctx)).find((i) => i.kind === 'guest_requested')?.access?.message, '비밀 메시지')
    // 전체 권한을 거두면(읽기로) 그 페이지는 보이지만 공유할 수 없다 — 알림 줄은 남아도 사람의 주소 · 글은 가린다
    assert.ok((await grantAccess(mate.ctx, doc, { type: 'user', id: admin.userId }, 'view')).ok)
    const line = (await listInbox(admin.ctx)).find((i) => i.kind === 'guest_requested')
    assert.equal(line?.access?.message ?? null, null)
    assert.equal(line?.access?.inviteeEmail ?? null, null)
  })
})

// ── ⑤ 허락 ────────────────────────────────────────────────────────────

describe('⑤ ★ 허락은 허락하는 사람의 초대다', () => {
  test('계정이 있는 이메일은 곧바로 게스트 — 부여 · 멤버십 · approved · 요청한 레벨', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const outsider = await createUser('바깥 사람')
    const id = await ask(mate, doc, outsider.email, 'comment')

    const result = await approveAddGuestRequest(boss.ctx, doc, id)
    assert.ok(result.ok, JSON.stringify(result))
    assert.equal(result.value.invite.as, 'guest')
    assert.equal(result.value.level, 'comment')
    assert.deepEqual(await membership(ws, outsider.userId), { role: 'guest', status: 'active' })
    const grant = await queryOne<{ level: string }>(
      `SELECT level FROM acl_entry WHERE node_id = $1 AND principal_type = 'user' AND principal_id = $2`,
      [doc, outsider.userId],
    )
    assert.equal(grant.level, 'comment')
    const row = await requestRow(id)
    assert.equal(row.status, 'approved')
    assert.equal(row.decided_by, boss.userId)
  })

  test('고른 레벨이 요청한 레벨을 이긴다 · 게스트 레벨이 아니면 invalid_level(요청은 대기 그대로)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const outsider = await createUser('바깥 사람')
    const id = await ask(mate, doc, outsider.email, 'view')
    assert.deepEqual(await approveAddGuestRequest(boss.ctx, doc, id, { level: 'full_access' }), { ok: false, reason: 'invalid_level' })
    assert.deepEqual(await approveAddGuestRequest(boss.ctx, doc, id, { level: 'edit_content' }), { ok: false, reason: 'invalid_level' })
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal(await membership(ws, outsider.userId), null)

    const result = await approveAddGuestRequest(boss.ctx, doc, id, { level: 'edit' })
    assert.ok(result.ok && result.value.level === 'edit', JSON.stringify(result))
  })

  test('계정이 없는 이메일은 대기 초대(페이지 · 레벨 · 초대한 사람 = 허락한 사람) — 토큰을 돌려준다 · approved', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const email = freshEmail()
    const id = await ask(mate, doc, email, 'edit')

    const result = await approveAddGuestRequest(boss.ctx, doc, id)
    assert.ok(result.ok && result.value.invite.as === 'pending', JSON.stringify(result))
    assert.equal(result.value.invite.as === 'pending' && result.value.invite.token.length > 10, true)
    assert.equal(await pendingInvites(ws, email), 1)
    const invite = await queryOne<{ page_id: string; page_level: string; created_by: string }>(
      `SELECT page_id, page_level, created_by FROM workspace_invite WHERE workspace_id = $1 AND email = $2 AND role = 'guest'`,
      [ws, email],
    )
    assert.deepEqual(invite, { page_id: doc, page_level: 'edit', created_by: boss.userId })
    assert.equal((await requestRow(id)).status, 'approved')
  })

  test('★ 허락할 때 게스트 한도가 차 있으면 guest_limit — 요청은 대기 그대로 · 초대도 멤버십도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const email = freshEmail()
    const id = await ask(mate, doc, email) // 요청은 한도를 묻지 않는다(허락 때 묻는다)
    // Free 요금제의 게스트 한도(10) — 대기 초대 열 개가 자리를 잡는다
    for (let i = 0; i < 10; i += 1) {
      const r = await inviteGuestToPage(boss.ctx, doc, freshEmail(), 'view')
      assert.ok(r.ok && r.value.as === 'pending', JSON.stringify(r))
    }
    assert.deepEqual(await approveAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'guest_limit' })
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal(await pendingInvites(ws, email), 0)
  })

  test('★ 허락하는 사람이 그 페이지를 공유할 수 없으면 거부 — 우회 없음 · 요청은 대기 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const mine = await page(mate, { privateTop: true })
    const outsider = await createUser('바깥 사람')
    const id = await ask(mate, mine, outsider.email)
    // 대표는 이 개인 페이지에 권한이 없다 — 대표여도 허락할 수 없다
    const result = await approveAddGuestRequest(boss.ctx, mine, id)
    assert.ok(!result.ok && (result.reason === 'not_found' || result.reason === 'forbidden'), JSON.stringify(result))
    assert.ok(!(await ignoreAddGuestRequest(boss.ctx, mine, id)).ok)
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal(await membership(ws, outsider.userId), null)
  })

  test('그사이 그 사람이 멤버가 됐으면 역할을 건드리지 않고 멤버로 공유한다 · 처리된 요청은 decided', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const joiner = await createUser('나중에 들어온 사람')
    const id = await ask(mate, doc, joiner.email, 'view')
    await joinAs(ws, joiner, 'member')
    const result = await approveAddGuestRequest(boss.ctx, doc, id)
    assert.ok(result.ok && result.value.invite.as === 'member', JSON.stringify(result))
    assert.deepEqual(await membership(ws, joiner.userId), { role: 'member', status: 'active' })
    assert.deepEqual(await approveAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'decided' })
    assert.deepEqual(await ignoreAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'decided' })
  })
})

// ── ⑥ 처리 · 목록 ─────────────────────────────────────────────────────

describe('⑥ 멤버는 처리하지 못한다 · 무시 · 목록 · 휴지통', () => {
  test('멤버 · 게스트는 허락도 무시도 forbidden — 요청한 사람 자신도 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    const other = await person('다른 멤버')
    const doc = await page(boss)
    const id = await ask(mate, doc, freshEmail())
    for (const who of [mate, other]) {
      assert.deepEqual(await approveAddGuestRequest(who.ctx, doc, id), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await ignoreAddGuestRequest(who.ctx, doc, id), { ok: false, reason: 'forbidden' })
    }
    assert.equal((await requestRow(id)).status, 'pending')
    assert.deepEqual([canDecideGuestRequest('owner'), canDecideGuestRequest('membership_admin'), canDecideGuestRequest('member'), canDecideGuestRequest('guest')], [true, true, false, false])
  })

  test('무시는 아무것도 만들지 않고 요청한 사람에게 알리지 않는다 — 멤버 관리자도 처리한다 · 다른 페이지의 주소로는 못 찾는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const admin = await person('관리자', 'membership_admin')
    const doc = await page(boss)
    const elsewhere = await page(boss)
    const outsider = await createUser('바깥 사람')
    const id = await ask(mate, doc, outsider.email)
    const notificationsBefore = await countOf(`SELECT count(*) AS n FROM notification WHERE workspace_id = $1`, [ws])

    assert.deepEqual(await ignoreAddGuestRequest(boss.ctx, elsewhere, id), { ok: false, reason: 'not_found' }, '요청은 그 페이지의 것이다')
    assert.deepEqual(await ignoreAddGuestRequest(admin.ctx, doc, id), { ok: true, value: null })
    const row = await requestRow(id)
    assert.equal(row.status, 'ignored')
    assert.equal(row.decided_by, admin.userId)
    assert.equal(await countOf(`SELECT count(*) AS n FROM notification WHERE workspace_id = $1`, [ws]), notificationsBefore, '알림이 늘었다')
    assert.equal(await membership(ws, outsider.userId), null)
    assert.equal(await pendingInvites(ws, outsider.email), 0)
    assert.deepEqual(await ignoreAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'decided' })
  })

  test('목록은 owner · membership_admin 이면서 그 페이지를 공유할 수 있는 사람에게만 · 대기 중만 · 오래된 것부터', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const first = await ask(mate, doc, freshEmail(), 'view', '첫째')
    const second = await ask(mate, doc, freshEmail(), 'edit')
    const third = await ask(mate, doc, freshEmail())
    assert.ok((await ignoreAddGuestRequest(boss.ctx, doc, third)).ok)

    const listed = await listGuestRequests(boss.ctx, doc)
    assert.ok(listed.ok)
    assert.deepEqual(listed.value.map((r) => r.id), [first, second])
    assert.deepEqual([listed.value[0]!.level, listed.value[0]!.message, listed.value[0]!.requesterId], ['view', '첫째', mate.userId])
    assert.deepEqual(await listGuestRequests(mate.ctx, doc), { ok: false, reason: 'forbidden' })
  })

  test('페이지가 휴지통이면 허락 · 무시 · 목록 모두 not_found — 요청은 그대로 대기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const mate = await person('동료')
    const doc = await page(boss)
    const outsider = await createUser('바깥 사람')
    const id = await ask(mate, doc, outsider.email)
    await trashPage(boss.ctx, doc)
    assert.deepEqual(await approveAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await ignoreAddGuestRequest(boss.ctx, doc, id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await listGuestRequests(boss.ctx, doc), { ok: false, reason: 'not_found' })
    assert.equal((await requestRow(id)).status, 'pending')
    assert.equal(await membership(ws, outsider.userId), null)
  })
})
