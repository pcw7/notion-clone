/**
 * 관리 역할 — 80번 트랙 AR-1조각 (F-17-13 · DB)
 *
 * 이 파일이 지키는 것(정본 [보강 AR-1]).
 *
 *   ① ★ 명령은 owner 의 로그인 세션만 — 멤버 관리자 · 멤버는 403 · 요금제 `admin.custom_roles` 가 아니면 `plan_required` · 입력 검증 · 이름 유일
 *   ② ★ `audit.read` 를 받은 멤버는 감사 로그를 읽고 콘텐츠 검색은 못 한다 · 분석은 콘텐츠 탭 하나 그대로
 *   ③ ★ `content.read` 만이면 조치는 forbidden · `content.moderate`(+ 열람)면 조치 허가가 난다
 *   ④ ★ `analytics.read` 면 분석 탭이 전부 · 열린다
 *   ⑤ ★ 역할을 지우면 · 고치면 바로 효력이 바뀐다(요청마다 읽는다)
 *   ⑥ ★ 멤버를 강등 · 내보내면 배정이 풀린다(감사 `admin_role.revoked`)
 *   ⑦ ★ 요금제를 내리면 효력만 꺼진다 · 올리면 돌아온다(정의 · 배정은 그대로)
 *   ⑧ ★ 개인 토큰 · 위임 컨텍스트에는 관리 권한이 없다
 *   ⑨ ★ 받을 수 없는 사람(owner · 제한된 멤버) · 다른 워크스페이스의 역할 · 감사 이벤트
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { canReadAudit, listWorkspaceAudit } from '../audit/audit.ts'
import { WORKSPACE_ANALYTICS_TABS, canReadWorkspaceAnalytics, workspaceAnalyticsGate, workspaceAnalyticsTabs } from '../analytics/workspace-analytics.ts'
import { hasAdminCap, resolveSessionContext, type SessionContext } from '../auth/session-context.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { query } from '../db/pool.ts'
import { asWorkspaceId } from '../ids.ts'
import { canOpenAdminContent, openAdminContentGrant } from '../search/admin-content.ts'
import { unpublishAsAdmin } from '../search/admin-content-actions.ts'
import { visiblePanels } from '../settings/panels.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { assignAdminRole, createAdminRole, deleteAdminRole, listAdminRoles, revokeAdminRole, updateAdminRole } from './admin-role.ts'
import { changeMemberRole, removeMember } from './member.ts'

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

async function office(plan: 'enterprise' | 'business' = 'enterprise') {
  const ws = await createBareWorkspace('관리 역할')
  const owner = await joinAs(ws, await createUser('대표'), 'owner')
  const admin = await joinAs(ws, await createUser('멤버 관리자'), 'membership_admin')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  const other = await joinAs(ws, await createUser('다른 멤버'), 'member')
  await setWorkspacePlan(ws, plan)
  return { ws, owner, admin, member, other }
}

/** 지금 상태로 컨텍스트를 다시 발급받는다 — 관리 권한은 요청마다 읽는다. */
async function fresh(actor: Actor, ws: string): Promise<SessionContext> {
  const resolved = await resolveSessionContext(actor.token, asWorkspaceId(ws))
  if (!resolved.ok) throw new Error(`컨텍스트를 얻지 못했다: ${resolved.reason}`)
  return resolved.context
}

async function mustCreate(ctx: SessionContext, name: string, caps: readonly string[]) {
  const made = await createAdminRole(ctx, { name, caps })
  assert.ok(made.ok, `역할 만들기 실패: ${JSON.stringify(made)}`)
  return made.ok ? made.value : (undefined as never)
}

const auditTypes = async (ws: string, prefix = 'admin_role.') =>
  (await query<{ event_type: string }>(`SELECT event_type FROM audit_event WHERE workspace_id = $1 AND event_type LIKE $2 ORDER BY occurred_at, id`, [ws, `${prefix}%`])).map(
    (r) => r.event_type,
  )

describe('① ★ 명령은 owner 의 로그인 세션만 · 요금제 · 입력', () => {
  test('멤버 관리자 · 멤버는 403 · owner 는 만들고 준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, admin, member } = await office()
    for (const who of [admin, member]) {
      assert.deepEqual(await createAdminRole(who.ctx, { name: '감사', caps: ['audit.read'] }), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await listAdminRoles(who.ctx), { ok: false, reason: 'forbidden' })
    }
    const role = await mustCreate(owner.ctx, '감사 담당', ['audit.read'])
    assert.equal(role.memberCount, 0)
    assert.deepEqual(await assignAdminRole(admin.ctx, member.userId, role.id), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await updateAdminRole(member.ctx, role.id, { name: '바꿈' }), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await deleteAdminRole(admin.ctx, role.id), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await assignAdminRole(owner.ctx, member.userId, role.id), { ok: true, value: { changed: true } })
    const listed = await listAdminRoles(owner.ctx)
    assert.ok(listed.ok)
    assert.equal(listed.ok && listed.value.roles[0]?.memberCount, 1)
    assert.equal(listed.ok && listed.value.members[0]?.userId, member.userId)
    void ws
  })

  test('Enterprise 가 아니면 plan_required · forbidden 이 먼저', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, admin } = await office('business')
    assert.deepEqual(await createAdminRole(owner.ctx, { name: '감사', caps: ['audit.read'] }), { ok: false, reason: 'plan_required' })
    assert.deepEqual(await listAdminRoles(owner.ctx), { ok: false, reason: 'plan_required' })
    assert.deepEqual(await createAdminRole(admin.ctx, { name: '감사', caps: ['audit.read'] }), { ok: false, reason: 'forbidden' })
  })

  test('입력 — 이름 · 권한 · 이름 유일(대소문자 무시) · 다른 워크스페이스는 같은 이름 가능', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await office()
    const bad = async (name: unknown, caps: unknown) => (await createAdminRole(owner.ctx, { name, caps })) as { ok: false; reason: string }
    assert.equal((await bad('', ['audit.read'])).reason, 'invalid_name')
    assert.equal((await bad(' 공백', ['audit.read'])).reason, 'invalid_name')
    assert.equal((await bad('ㄱ'.repeat(101), ['audit.read'])).reason, 'invalid_name')
    assert.equal((await bad(7, ['audit.read'])).reason, 'invalid_name')
    assert.equal((await bad('빈', [])).reason, 'invalid_caps')
    assert.equal((await bad('모름', ['audit.read', 'members.manage'])).reason, 'invalid_caps')
    assert.equal((await bad('중복', ['audit.read', 'audit.read'])).reason, 'invalid_caps')
    assert.equal((await bad('조치만', ['content.moderate'])).reason, 'invalid_caps')
    assert.equal((await bad('글 아님', 'audit.read')).reason, 'invalid_caps')
    await mustCreate(owner.ctx, 'Auditor', ['audit.read'])
    assert.equal((await bad('AUDITOR', ['audit.read'])).reason, 'name_taken')
    const second = await office()
    await mustCreate(second.owner.ctx, 'Auditor', ['audit.read'])
    // 이름을 바꾸다가 부딪혀도 name_taken · 자기 이름으로 바꾸는 것은 된다
    const x = await mustCreate(owner.ctx, 'X', ['content.read'])
    assert.deepEqual(await updateAdminRole(owner.ctx, x.id, { name: 'auditor' }), { ok: false, reason: 'name_taken' })
    const same = await updateAdminRole(owner.ctx, x.id, { name: 'X', caps: ['content.read'] })
    assert.ok(same.ok)
    assert.deepEqual(await updateAdminRole(owner.ctx, 'not-a-uuid', { name: 'Y' }), { ok: false, reason: 'not_found' })
  })
})

describe('② ★ audit.read — 감사 로그만', () => {
  test('받은 멤버는 감사 로그를 읽고 · 콘텐츠 검색은 못 하고 · 분석은 콘텐츠 탭 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, other } = await office()
    const role = await mustCreate(owner.ctx, '감사 담당', ['audit.read'])
    // 받기 전
    assert.equal(canReadAudit(await fresh(member, ws)), false)
    assert.deepEqual(await listWorkspaceAudit(await fresh(member, ws)), { ok: false, reason: 'forbidden' })
    await assignAdminRole(owner.ctx, member.userId, role.id)
    const ctx = await fresh(member, ws)
    assert.deepEqual(ctx.adminCaps, ['audit.read'])
    assert.equal(canReadAudit(ctx), true)
    const read = await listWorkspaceAudit(ctx)
    assert.ok(read.ok)
    assert.ok(read.ok && read.value.some((e) => e.type === 'admin_role.assigned'), '배정 감사가 읽힌다')
    assert.ok(visiblePanels(ctx).some((p) => p.id === 'audit'))
    // 다른 둘은 못 한다
    assert.equal(canOpenAdminContent(ctx), false)
    assert.deepEqual(await openAdminContentGrant(ctx), { ok: false, reason: 'forbidden' })
    assert.deepEqual(workspaceAnalyticsTabs(ctx), ['content'])
    // 받지 않은 멤버는 그대로
    assert.equal(canReadAudit(await fresh(other, ws)), false)
  })
})

describe('③ ★ content.read · content.moderate', () => {
  test('열람만이면 목록 허가 · 조치는 forbidden · 조치 역할이면 조치 허가', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, other } = await office()
    const read = await mustCreate(owner.ctx, '열람', ['content.read'])
    const moderate = await mustCreate(owner.ctx, '조치', ['content.read', 'content.moderate'])
    await assignAdminRole(owner.ctx, member.userId, read.id)
    await assignAdminRole(owner.ctx, other.userId, moderate.id)

    const readCtx = await fresh(member, ws)
    assert.equal(canOpenAdminContent(readCtx), true)
    const readGrant = await openAdminContentGrant(readCtx)
    assert.ok(readGrant.ok && readGrant.value.moderate === false)
    assert.deepEqual(await openAdminContentGrant(readCtx, { moderate: true }), { ok: false, reason: 'forbidden' })
    // 열람 허가로 조치 명령을 불러도(안전망) forbidden
    assert.deepEqual(await unpublishAsAdmin(readGrant.ok ? readGrant.value : (undefined as never), randomUUID()), { ok: false, reason: 'forbidden' })
    assert.equal(canReadAudit(readCtx), false)

    const modCtx = await fresh(other, ws)
    const modGrant = await openAdminContentGrant(modCtx, { moderate: true })
    assert.ok(modGrant.ok && modGrant.value.moderate === true)
    // 조치 허가는 일을 한다(없는 페이지라 not_found — forbidden 이 아니다)
    assert.deepEqual(await unpublishAsAdmin(modGrant.ok ? modGrant.value : (undefined as never), randomUUID()), { ok: false, reason: 'not_found' })
  })
})

describe('④ ★ analytics.read', () => {
  test('받으면 분석 탭이 전부 열린다 · 못 받은 멤버는 콘텐츠 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, other } = await office()
    const role = await mustCreate(owner.ctx, '분석', ['analytics.read'])
    assert.deepEqual(workspaceAnalyticsTabs(await fresh(member, ws)), ['content'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    const ctx = await fresh(member, ws)
    assert.deepEqual(workspaceAnalyticsTabs(ctx), [...WORKSPACE_ANALYTICS_TABS])
    for (const tab of WORKSPACE_ANALYTICS_TABS) {
      assert.equal(canReadWorkspaceAnalytics(ctx, tab), true, tab)
      assert.equal(await workspaceAnalyticsGate(ctx, tab), null, tab)
    }
    assert.equal(canReadAudit(ctx), false)
    assert.deepEqual(workspaceAnalyticsTabs(await fresh(other, ws)), ['content'])
  })
})

describe('⑤ ★ 지우기 · 고치기는 바로 효력', () => {
  test('역할을 지우면 효력이 없다 · 권한을 줄이면 바로 줄어든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, other } = await office()
    const role = await mustCreate(owner.ctx, '감사 · 분석', ['audit.read', 'analytics.read'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    await assignAdminRole(owner.ctx, other.userId, role.id)
    assert.equal(canReadAudit(await fresh(member, ws)), true)

    const narrowed = await updateAdminRole(owner.ctx, role.id, { caps: ['analytics.read'] })
    assert.ok(narrowed.ok && narrowed.value.memberCount === 2)
    const afterNarrow = await fresh(member, ws)
    assert.equal(canReadAudit(afterNarrow), false)
    assert.equal(workspaceAnalyticsTabs(afterNarrow).length, WORKSPACE_ANALYTICS_TABS.length)

    assert.deepEqual(await deleteAdminRole(owner.ctx, role.id), { ok: true, value: { unassigned: 2 } })
    for (const who of [member, other]) {
      const ctx = await fresh(who, ws)
      assert.equal(ctx.adminCaps, undefined)
      assert.deepEqual(workspaceAnalyticsTabs(ctx), ['content'])
    }
    const left = await query<{ admin_role_id: string | null }>(`SELECT admin_role_id FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, member.userId])
    assert.equal(left[0]?.admin_role_id, null)
    assert.deepEqual(await deleteAdminRole(owner.ctx, role.id), { ok: false, reason: 'not_found' })
  })

  test('거두기 — 있으면 changed · 없으면 아무것도 안 쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    assert.deepEqual(await revokeAdminRole(owner.ctx, member.userId), { ok: true, value: { changed: false } })
    await assignAdminRole(owner.ctx, member.userId, role.id)
    assert.deepEqual(await assignAdminRole(owner.ctx, member.userId, role.id), { ok: true, value: { changed: false } })
    assert.deepEqual(await revokeAdminRole(owner.ctx, member.userId), { ok: true, value: { changed: true } })
    assert.equal((await fresh(member, ws)).adminCaps, undefined)
    assert.deepEqual(await revokeAdminRole(owner.ctx, randomUUID()), { ok: false, reason: 'not_found' })
  })
})

describe('⑥ ★ 강등 · 내보내기는 배정을 푼다', () => {
  test('제한된 멤버로 강등하면 풀리고 감사가 남는다 · 멤버로 바꾸는 것(같은 급)은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, admin, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    await assignAdminRole(owner.ctx, admin.userId, role.id)
    // membership_admin ↔ member 는 같은 급이라 배정이 남는다
    const ownerFresh = await fresh(owner, ws)
    assert.ok((await changeMemberRole(ownerFresh, admin.userId, 'member')).ok)
    assert.equal((await fresh(admin, ws)).adminCaps?.[0], 'audit.read')
    // 제한된 멤버로 내리면 풀린다
    assert.ok((await changeMemberRole(ownerFresh, member.userId, 'restricted_member')).ok)
    const row = await query<{ admin_role_id: string | null; role: string }>(`SELECT admin_role_id, role FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, member.userId])
    assert.deepEqual(row[0], { admin_role_id: null, role: 'restricted_member' })
    assert.equal((await fresh(member, ws)).adminCaps, undefined)
    const revoked = await query<{ metadata: { why?: string } }>(
      `SELECT metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'admin_role.revoked' AND target_id = $2`,
      [ws, member.userId],
    )
    assert.equal(revoked[0]?.metadata.why, 'role_changed')
  })

  test('내보내면 풀리고 · 다시 들어와도 되살리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    assert.ok((await removeMember(await fresh(owner, ws), member.userId)).ok)
    const row = await query<{ admin_role_id: string | null; status: string }>(`SELECT admin_role_id, status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, member.userId])
    assert.deepEqual(row[0], { admin_role_id: null, status: 'removed' })
    assert.ok((await auditTypes(ws)).includes('admin_role.revoked'))
    const back = await joinAs(asWorkspaceId(ws), { userId: member.userId }, 'member')
    assert.equal(back.ctx.adminCaps, undefined)
  })
})

describe('⑦ ★ 요금제는 읽을 때 판정한다', () => {
  test('내리면 효력만 꺼지고 정의 · 배정은 남는다 · 올리면 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    assert.deepEqual((await fresh(member, ws)).adminCaps, ['audit.read'])

    await setWorkspacePlan(ws, 'business')
    const down = await fresh(member, ws)
    assert.equal(down.adminCaps, undefined)
    assert.equal(canReadAudit(down), false)
    const kept = await query<{ n: string }>(`SELECT count(*)::text AS n FROM workspace_member WHERE workspace_id = $1 AND admin_role_id = $2`, [ws, role.id])
    assert.equal(kept[0]?.n, '1')
    assert.equal((await query(`SELECT 1 FROM admin_role WHERE id = $1`, [role.id])).length, 1)
    // 명령도 막힌다
    assert.deepEqual(await revokeAdminRole(owner.ctx, member.userId), { ok: false, reason: 'plan_required' })

    await setWorkspacePlan(ws, 'enterprise')
    assert.deepEqual((await fresh(member, ws)).adminCaps, ['audit.read'])
  })
})

describe('⑧ ★ 개인 토큰 · 위임에는 관리 권한이 없다', () => {
  test('개인 토큰으로 푼 컨텍스트에 adminCaps 가 없다 · 위임을 흉내 낸 것도 거짓', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '전부', ['audit.read', 'content.read', 'content.moderate', 'analytics.read'])
    await assignAdminRole(owner.ctx, member.userId, role.id)
    const sessionCtx = await fresh(member, ws)
    assert.equal(hasAdminCap(sessionCtx, 'audit.read'), true)

    const made = await createApiToken(sessionCtx, { name: '시험' })
    assert.ok(made.ok)
    const viaToken = await resolveSessionContext({ apiToken: made.ok ? made.value.token : '' })
    assert.ok(viaToken.ok)
    const tokenCtx = viaToken.ok ? viaToken.context : (undefined as never)
    assert.equal(tokenCtx.adminCaps, undefined)
    for (const cap of ['audit.read', 'content.read', 'content.moderate', 'analytics.read'] as const) assert.equal(hasAdminCap(tokenCtx, cap), false, cap)
    assert.deepEqual(await listWorkspaceAudit(tokenCtx), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await openAdminContentGrant(tokenCtx), { ok: false, reason: 'forbidden' })
    assert.deepEqual(workspaceAnalyticsTabs(tokenCtx), [])

    // 위임 — 세션 컨텍스트에 delegation 만 얹은 것(어댑터가 adminCaps 를 싣지 않지만 판정이 한 번 더 거른다)
    const delegated = { ...sessionCtx, delegation: { automationId: randomUUID() } } as SessionContext
    assert.equal(hasAdminCap(delegated, 'audit.read'), false)
    assert.equal(hasAdminCap({ ...owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext, 'audit.read'), false, 'owner 의 위임도')
    // 토큰으로는 관리 역할 명령도 못 한다
    const ownerToken = await createApiToken(owner.ctx, { name: '대표 토큰' })
    assert.ok(ownerToken.ok)
    const ownerViaToken = await resolveSessionContext({ apiToken: ownerToken.ok ? ownerToken.value.token : '' })
    assert.ok(ownerViaToken.ok)
    assert.deepEqual(await createAdminRole(ownerViaToken.ok ? ownerViaToken.context : (undefined as never), { name: 'x', caps: ['audit.read'] }), { ok: false, reason: 'forbidden' })
  })
})

describe('⑨ ★ 받을 수 없는 사람 · 다른 워크스페이스 · 감사', () => {
  test('owner · 제한된 멤버 · 게스트는 not_assignable · 다른 워크스페이스의 역할은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    const restricted = await joinAs(asWorkspaceId(ws), await createUser('제한'), 'restricted_member')
    const guest = await joinAs(asWorkspaceId(ws), await createUser('게스트'), 'guest')
    for (const who of [owner, restricted, guest]) {
      assert.deepEqual(await assignAdminRole(owner.ctx, who.userId, role.id), { ok: false, reason: 'not_assignable' }, who.userId)
    }
    const stranger = await createUser('밖의 사람')
    assert.deepEqual(await assignAdminRole(owner.ctx, stranger.userId, role.id), { ok: false, reason: 'not_found' })
    const second = await office()
    const foreign = await mustCreate(second.owner.ctx, '감사', ['audit.read'])
    assert.deepEqual(await assignAdminRole(owner.ctx, member.userId, foreign.id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await updateAdminRole(owner.ctx, foreign.id, { name: '탈취' }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await deleteAdminRole(owner.ctx, foreign.id), { ok: false, reason: 'not_found' })
  })

  test('감사 이벤트 — 만들기 · 고치기 · 주기 · 거두기 · 지우기가 남는다(내용 없이)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const role = await mustCreate(owner.ctx, '감사', ['audit.read'])
    await updateAdminRole(owner.ctx, role.id, { name: '감사 담당', caps: ['audit.read', 'analytics.read'] })
    await updateAdminRole(owner.ctx, role.id, { name: '감사 담당' }) // 같은 값 — 줄이 늘지 않는다
    await assignAdminRole(owner.ctx, member.userId, role.id)
    await revokeAdminRole(owner.ctx, member.userId)
    await assignAdminRole(owner.ctx, member.userId, role.id)
    await deleteAdminRole(owner.ctx, role.id)
    assert.deepEqual(await auditTypes(ws), [
      'admin_role.created',
      'admin_role.updated',
      'admin_role.assigned',
      'admin_role.revoked',
      'admin_role.assigned',
      'admin_role.deleted',
    ])
    const deleted = await query<{ metadata: { name?: string; unassigned?: number; caps?: string[] } }>(
      `SELECT metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'admin_role.deleted'`,
      [ws],
    )
    assert.deepEqual(deleted[0]?.metadata, { roleId: role.id, name: '감사 담당', caps: ['audit.read', 'analytics.read'], unassigned: 1 })
  })
})
