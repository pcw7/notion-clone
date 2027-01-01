/**
 * 설정 — 설정 정보구조 8g-1조각 (F-17-12)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 읽기 — 역할마다 보이는 항목 · 값 · 고칠 수 있는가(소유자 · 멤버 · 게스트)
 *   ② **내 이름은 `"user".name` 을 고친다** — 게스트도 · 공백을 정리한 값으로 · 다른 워크스페이스에서도 같은 이름
 *   ③ 워크스페이스 이름은 소유자만 — 멤버는 보지만 못 고친다 · 목록 · 머리가 따라온다
 *   ④ 거부는 아무것도 쓰지 않는다 — 모르는 키 · 권한 · 값
 *   ⑤ 패널(8g-2 · 8i-1b · 6d-2 · 10d-2) — 그 기능의 판정 그대로 역할마다 선다(비밀번호 · 2단계 인증 · 접근성은 누구나 · 소유자 여섯 · 멤버 관리자 넷 · 멤버 둘)
 *   ⑥ 테마(8h) — 행이 없으면 system · 고르면 setting_value 한 줄 · 모든 워크스페이스에서 같다 · 세션 토큰으로 읽는다
 *   ⑦ 휴지통 보관 기간(4b-3) — 요금제가 막으면 보이되 읽기 전용 · 쓰기는 plan_required(값보다 먼저) · Enterprise 면 바꾼다 · 바꾼 값은
 *      지금부터 버리는 것에 · 내려도 값은 그대로
 *
 * 정책(`workspace.allow_nonmember_page_access_request`)의 판정은 `permissions/outsider-request.db.test.ts` ⑩ 이 본다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { probeDatabase, makeFixture, createBareWorkspace, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query, queryOne } from '../db/pool.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { listWorkspacesForUser, workspaceHeadOf } from '../workspace/list.ts'
import { visiblePanels } from './panels.ts'
import { readSettings, updateSetting } from './settings.ts'
import { themeOfSessionToken } from './theme.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let member: Actor
let guest: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  member = await joinAs(fx.workspaceId, await createUser('설정의 멤버'), 'member')
  guest = await joinAs(fx.workspaceId, await createUser('설정의 게스트'), 'guest')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const userName = async (userId: string) => (await query<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [userId]))[0]?.name
const rows = async (who: Actor) => (await readSettings(who.ctx)).map((item) => [item.key, item.editable])

describe('① 읽기', () => {
  test('★ 역할마다 보이는 항목과 고칠 수 있는가 — 소유자 열(커스텀 이모지 — 7c-1 · 웹훅 — 10n-70) · 멤버 셋(워크스페이스 이름은 읽기 전용) · 게스트 둘(내 계정만)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 프라이버시 둘(AC-5)은 내 계정의 것 — 누구나(게스트 포함)
    const mine = [
      ['account.name', true],
      ['account.theme', true],
      ['account.time_zone', true], // 언어와 지역(LR-1) — 누구나
      ['account.week_start', true],
      ['account.show_view_history', true],
      ['account.discoverable_by_email', true],
      ['account.notify_email', true], // 알림 메일(NE-2) — 누구나(게스트 포함)
      ['account.notify_always_email', true],
    ]
    assert.deepEqual(await rows(fx.owner), [
      ...mine,
      ['workspace.name', true],
      ['workspace.icon', true], // 아이콘(WI-1) — 이름과 같은 사람
      ['workspace.analytics_enabled', true], // 조회 분석(VA-1) — 소유자만
      ['workspace.allow_nonmember_page_access_request', true],
      ['workspace.allow_publish_sites_and_forms', true],
      ['workspace.allow_duplicate_to_other_workspace', true], // 다른 워크스페이스로 복제(DU-2) — 소유자만
      ['workspace.allow_export', true],
      ['workspace.emoji_owners_only', true],
      ['workspace.allow_member_invite_guests', true],
      ['workspace.allow_member_request_add_members', true], // 멤버 추가 요청(RQ-3) — 소유자만
      ['workspace.allow_member_request_add_guests', true], // 게스트 추가 요청(RQ-4) — 소유자만
      ['workspace.allow_guest_request_membership', true], // 게스트의 멤버 요청(RQ-5) — 소유자만
      ['workspace.skill_creators', true], // 스킬을 만들 수 있는 사람(SK-2) — 소유자만
      ['workspace.allow_webhooks', true],
      ['workspace.trash_days', false], // 요금제가 막는다(⑦)
    ])
    assert.deepEqual(await rows(member), [...mine, ['workspace.name', false], ['workspace.icon', false]])
    assert.deepEqual(await rows(guest), mine)
  })

  test('값은 그 설정이 사는 칸의 것이다 — 정책은 행이 없으면 켜짐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const items = await readSettings(fx.owner.ctx)
    const valueOf = (key: string) => items.find((item) => item.key === key)?.value
    assert.equal(valueOf('account.name'), await userName(fx.owner.userId))
    assert.equal(valueOf('workspace.name'), (await workspaceHeadOf(fx.owner.ctx)).name)
    assert.equal(valueOf('workspace.allow_nonmember_page_access_request'), true)
    assert.equal(valueOf('workspace.allow_publish_sites_and_forms'), true)
  })
})

describe('② 내 이름', () => {
  test('★ "user".name 을 고친다 — 공백을 정리한 값 · 게스트도 · 다른 워크스페이스에서도 같은 이름', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const user = await createUser('이름을 바꿀 사람')
    const here = await joinAs(fx.workspaceId, user, 'guest')
    const elsewhere = await joinAs(await createBareWorkspace('다른 곳'), user, 'member')

    assert.deepEqual(await updateSetting(here.ctx, 'account.name', '  새   이름 '), { ok: true, value: '새 이름' })
    assert.equal(await userName(user.userId), '새 이름')
    const there = (await readSettings(elsewhere.ctx)).find((item) => item.key === 'account.name')?.value
    assert.equal(there, '새 이름', '다른 워크스페이스에서 다른 이름이 보인다 — 계정의 것이다')
  })
})

describe('③ 워크스페이스 이름', () => {
  test('★ 소유자만 고친다 — 멤버 · 게스트는 forbidden · 목록과 머리가 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('처음 이름')
    const owner = await joinAs(ws, await createUser('주인'), 'owner')
    const mate = await joinAs(ws, await createUser('동료'), 'member')
    const visitor = await joinAs(ws, await createUser('손님'), 'guest')

    for (const who of [mate, visitor]) {
      assert.deepEqual(await updateSetting(who.ctx, 'workspace.name', '몰래 바꾼 이름'), { ok: false, reason: 'forbidden' })
    }
    assert.equal((await workspaceHeadOf(owner.ctx)).name, '처음 이름')

    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.name', ' 우리 팀 '), { ok: true, value: '우리 팀' })
    assert.equal((await workspaceHeadOf(mate.ctx)).name, '우리 팀')
    assert.equal((await listWorkspacesForUser(mate.userId)).find((w) => w.workspaceId === ws)?.name, '우리 팀')
  })
})

describe('④ 거부는 아무것도 쓰지 않는다', () => {
  test('모르는 키는 not_found · 값이 맞지 않으면 invalid_value — 이름이 그대로다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const before = await userName(fx.owner.userId)
    assert.deepEqual(await updateSetting(fx.owner.ctx, 'account.nickname', '별명'), { ok: false, reason: 'not_found' })
    for (const bad of ['', '    ', 'a'.repeat(101), 42, null, undefined]) {
      assert.deepEqual(await updateSetting(fx.owner.ctx, 'account.name', bad), { ok: false, reason: 'invalid_value' }, JSON.stringify(bad))
    }
    assert.equal(await userName(fx.owner.userId), before)
  })
})

describe('⑤ 패널', () => {
  test('★ 그 기능의 판정 그대로 — 비밀번호 · 접근성(10d-2 — 이 기기의 값) · 오프라인(OF-5 — 이 기기의 사본) · API 토큰(API-1 — 만들기는 패널이 가린다)은 누구나 · 소유자 열(관리 역할 — AR-2 · 삭제 — AD-1 · 감사 로그 — 6d-2 · 이모지 — 7c-2b · 사이트 — 6c-2) · 멤버 관리자 다섯(내보내기 · 감사 로그 없음) · 멤버 셋(목록 · 그룹 · 이모지) · 나가기는 멤버와 게스트(10o-3 · GL-1) · AI 는 게스트 아닌 사람(AI-1) · 분석은 게스트 아닌 멤버(VA-4 — 소유자가 아니면 콘텐츠 탭만) · 게스트는 자기 것 · 멤버 요청 · 나가기뿐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const admin = await joinAs(fx.workspaceId, await createUser('설정의 멤버 관리자'), 'membership_admin')
    const ids = (who: Actor) => visiblePanels(who.ctx).map((panel) => panel.id)
    // 이메일 주소(AC-1) — 누구나 · 보안 절의 맨 위 · 로그인한 기기(AC-3) — 누구나 · 2단계 인증 다음
    const mine = ['avatar', 'emails', 'password', 'mfa', 'passkeys', 'devices', 'account-delete', 'accessibility', 'offline', 'api-tokens']
    // AI(AI-1) — 게스트가 아닌 사람 모두(스위치는 패널이 소유자에게만 세운다)
    // 워크스페이스 분석(VA-3 · VA-4) — 감사 로그 앞 · 소유자는 멤버 + 콘텐츠 탭 · 게스트가 아닌 멤버는 콘텐츠 탭(볼 수 있는 페이지만)
    assert.deepEqual(ids(fx.owner), [...mine, 'members', 'invites', 'guests', 'groups', 'admin-roles', 'export', 'leave', 'delete', 'plan', 'emoji', 'site', 'ai', 'skills', 'analytics', 'audit', 'content-search'])
    assert.deepEqual(ids(admin), [...mine, 'members', 'invites', 'guests', 'groups', 'leave', 'plan', 'emoji', 'ai', 'skills', 'analytics'])
    // 멤버 추가 요청(RQ-3) — 초대할 수 없는 멤버(역할 member)에게만 · 관리자와 게스트에게는 없다
    assert.deepEqual(ids(member), [...mine, 'members', 'member-request', 'groups', 'leave', 'emoji', 'ai', 'skills', 'analytics'])
    // 게스트의 멤버 요청(RQ-5) — 게스트에게만(목록 끝)
    assert.deepEqual(ids(guest), [...mine, 'membership-request', 'leave'])
  })
})

describe('⑥ 테마', () => {
  test('★ 행이 없으면 system · 고르면 setting_value 한 줄 · 다른 워크스페이스 · 세션 토큰에서도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const user = await createUser('테마를 고르는 사람')
    const here = await joinAs(fx.workspaceId, user, 'member')
    const elsewhere = await joinAs(await createBareWorkspace('테마의 다른 곳'), user, 'guest')
    const themeOf = async (who: Actor) => (await readSettings(who.ctx)).find((item) => item.key === 'account.theme')?.value
    const stored = () => query<{ value: unknown }>(`SELECT value FROM setting_value WHERE scope = 'account' AND user_id = $1 AND key = 'account.theme'`, [user.userId])

    assert.equal(await themeOf(here), 'system')
    assert.equal(await themeOfSessionToken(here.token), 'system')
    assert.equal((await stored()).length, 0, '읽기만 했는데 행이 생겼다')

    assert.deepEqual(await updateSetting(here.ctx, 'account.theme', 'dark'), { ok: true, value: 'dark' })
    assert.deepEqual(await stored(), [{ value: 'dark' }])
    assert.equal(await themeOf(elsewhere), 'dark', '다른 워크스페이스에서 다른 테마 — 계정의 것이다')
    assert.equal(await themeOfSessionToken(elsewhere.token), 'dark')
    assert.equal(await themeOfSessionToken(fx.owner.token), 'system', '다른 사람의 테마가 따라왔다')
    assert.equal(await themeOfSessionToken(null), 'system')
    assert.equal(await themeOfSessionToken('없는 토큰'), 'system')

    // 기본으로 되돌려도 행은 남는다 — 사용자가 고른 값이다(정본 ②)
    assert.deepEqual(await updateSetting(here.ctx, 'account.theme', 'system'), { ok: true, value: 'system' })
    assert.deepEqual(await stored(), [{ value: 'system' }])

    assert.deepEqual(await updateSetting(here.ctx, 'account.theme', 'blue'), { ok: false, reason: 'invalid_value' })
    assert.deepEqual(await stored(), [{ value: 'system' }], '거부된 값이 쓰였다')
  })

  test('표에 모양이 맞지 않는 값이 있으면 기본으로 읽는다 — 행은 그대로 둔다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const user = await createUser('옛 테마 값을 가진 사람')
    const who = await joinAs(fx.workspaceId, user, 'member')
    await query(`INSERT INTO setting_value (scope, user_id, key, value) VALUES ('account', $1, 'account.theme', '"sepia"'::jsonb)`, [user.userId])
    assert.equal((await readSettings(who.ctx)).find((item) => item.key === 'account.theme')?.value, 'system')
    assert.equal(await themeOfSessionToken(who.token), 'system')
  })
})

describe('⑦ 휴지통 보관 기간(4b-3)', () => {
  test('★ 요금제가 막으면 보이되 읽기 전용 · plan_required(값보다 먼저) — Enterprise 면 바꾸고, 바꾼 값은 지금부터 버리는 것에 · 내려도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('보관 기간')
    const owner = await joinAs(ws, await createUser('보관 기간의 소유자'), 'owner')
    const item = async () => (await readSettings(owner.ctx)).find((i) => i.key === 'workspace.trash_days')
    const days = async () => (await queryOne<{ d: number }>(`SELECT trash_days AS d FROM workspace WHERE id = $1`, [ws])).d
    const purgeIn = async (pageId: string) =>
      (await queryOne<{ d: number }>(`SELECT round(extract(epoch FROM purge_after - trashed_at) / 86400)::int AS d FROM block WHERE id = $1`, [pageId])).d
    const page = async (title: string) => (await createPage(owner.ctx, { title: titleFromPlainText(title) })).id

    await setWorkspacePlan(ws, 'business')
    assert.deepEqual(
      [(await item())?.value, (await item())?.editable, (await item())?.planRequired],
      [30, false, true],
      'Business — 보이되 읽기 전용 · 요금제가 막는다',
    )
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.trash_days', 7), { ok: false, reason: 'plan_required' })
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.trash_days', 0), { ok: false, reason: 'plan_required' }, '값보다 요금제를 먼저')
    assert.equal(await days(), 30, '거부는 아무것도 쓰지 않는다')
    const before = await page('바꾸기 전에 버린 것')
    await trashPage(owner.ctx, before)

    await setWorkspacePlan(ws, 'enterprise')
    assert.deepEqual([(await item())?.editable, (await item())?.planRequired], [true, false])
    for (const bad of [0, 3651, 2.5, '7']) {
      assert.deepEqual(await updateSetting(owner.ctx, 'workspace.trash_days', bad), { ok: false, reason: 'invalid_value' }, String(bad))
    }
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.trash_days', 7), { ok: true, value: 7 })
    assert.equal(await days(), 7)
    const after = await page('바꾼 뒤에 버린 것')
    await trashPage(owner.ctx, after)
    assert.deepEqual([await purgeIn(before), await purgeIn(after)], [30, 7], '바꾼 값은 지금부터 버리는 것에 — 이미 버린 것은 그대로')

    await setWorkspacePlan(ws, 'free')
    assert.deepEqual([(await item())?.value, (await item())?.editable, (await item())?.planRequired], [7, false, true], '내려도 값은 그대로')
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.trash_days', 30), { ok: false, reason: 'plan_required' })
  })
})

describe('⑧ 알림 메일(NE-2 · F-11-11)', () => {
  const pref = (userId: string) =>
    query<{ email: boolean; always_send_email: boolean; desktop_push: boolean; slack: boolean }>(
      `SELECT email, always_send_email, desktop_push, slack FROM user_notification_pref WHERE user_id = $1`,
      [userId],
    )
  const valueOf = async (who: Actor, key: string) => (await readSettings(who.ctx)).find((item) => item.key === key)?.value

  test('★ 행이 없으면 기본(켬 · 끔) · 읽기만으로 행이 생기지 않는다 · 쓰면 upsert — 다른 칸은 보존', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const user = await createUser('알림 메일을 만지는 사람')
    const who = await joinAs(fx.workspaceId, user, 'guest')

    assert.deepEqual([await valueOf(who, 'account.notify_email'), await valueOf(who, 'account.notify_always_email')], [true, false])
    assert.equal((await pref(user.userId)).length, 0, '읽기만 했는데 행이 생겼다')

    // 행이 없을 때 쓰기 — 만들고, 다른 칸은 DDL 기본값
    assert.deepEqual(await updateSetting(who.ctx, 'account.notify_always_email', true), { ok: true, value: true })
    assert.deepEqual(await pref(user.userId), [{ email: true, always_send_email: true, desktop_push: true, slack: false }])
    assert.equal(await valueOf(who, 'account.notify_always_email'), true)

    // 다른 칸을 덮지 않는다 — email 을 끄면 always_send_email 은 그대로 · 이 조각이 모르는 칸(slack)도 그대로
    await query(`UPDATE user_notification_pref SET slack = true, desktop_push = false WHERE user_id = $1`, [user.userId])
    assert.deepEqual(await updateSetting(who.ctx, 'account.notify_email', false), { ok: true, value: false })
    assert.deepEqual(await pref(user.userId), [{ email: false, always_send_email: true, desktop_push: false, slack: true }])
    assert.equal(await query(`SELECT 1 FROM setting_value WHERE user_id = $1`, [user.userId]).then((r) => r.length), 0, 'setting_value 에 갔다')

    assert.deepEqual(await updateSetting(who.ctx, 'account.notify_email', true), { ok: true, value: true })
    assert.deepEqual(await updateSetting(who.ctx, 'account.notify_always_email', false), { ok: true, value: false })
    assert.deepEqual(await pref(user.userId), [{ email: true, always_send_email: false, desktop_push: false, slack: true }])
  })

  test('★ 남의 값은 못 쓴다 · 모양이 틀리면 invalid_value · 개인 토큰 · 위임 컨텍스트는 forbidden — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await joinAs(fx.workspaceId, await createUser('알림 메일 가'), 'member')
    const b = await joinAs(fx.workspaceId, await createUser('알림 메일 나'), 'member')

    // 쓰는 곳은 늘 ctx.userId — 가의 쓰기는 나의 값을 건드리지 않는다
    assert.deepEqual(await updateSetting(a.ctx, 'account.notify_email', false), { ok: true, value: false })
    assert.equal(await valueOf(b, 'account.notify_email'), true)
    assert.equal((await pref(b.userId)).length, 0)

    for (const bad of ['false', 0, 1, null, undefined]) {
      assert.deepEqual(await updateSetting(a.ctx, 'account.notify_always_email', bad), { ok: false, reason: 'invalid_value' }, JSON.stringify(bad))
    }

    const token = { ...a.ctx, apiToken: { tokenId: randomUUID() } } as SessionContext
    const delegated = { ...a.ctx, delegation: { automationId: randomUUID() } } as unknown as SessionContext
    for (const who of [token, delegated]) {
      assert.deepEqual(await updateSetting(who, 'account.notify_email', true), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await updateSetting(who, 'account.notify_always_email', true), { ok: false, reason: 'forbidden' })
    }
    assert.deepEqual(await pref(a.userId), [{ email: false, always_send_email: false, desktop_push: true, slack: false }], '거부가 썼다')
  })
})
