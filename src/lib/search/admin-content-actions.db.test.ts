/**
 * 관리자 콘텐츠 검색 — 동작 · 74번 트랙 CS-3조각 (F-07-15 · F-11-06 나머지 · DB)
 *
 * 이 파일이 지키는 것(정본 [보강 CS-3]).
 *
 *   ① ★ 접근 회수 — 소유자가 **권한 없는** 멤버의 비공개 페이지에서 게스트 공유를 회수한다(그 줄의 audience 가 바뀐다 · 감사에 `admin: true`)
 *   ② ★ 직접 걸린 항목만 — 상속 항목은 `not_direct` · 마지막 관리자는 `would_orphan`
 *   ③ ★ 게시 취소 — 하위 게시로 공개인 페이지를 취소하면 **게시 루트**가 꺼진다 · 게시 중이 아니면 `not_published`
 *   ④ ★ 즉시 영구 삭제 — 휴지통의 삭제 루트만(`purged`) · 루트 아닌 휴지통 페이지 `not_a_trash_root` · 살아 있는 페이지 `not_in_trash`
 *   ⑤ ★ 다른 워크스페이스의 페이지는 세 동작 모두 `not_found`
 *   ⑥ 공유 보기 — 직접 · 상속 · 이름 · 역할
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { query } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, stopInheriting } from '../permissions/acl.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { publishPage } from '../publish/public-link.ts'
import { withReadTransaction } from '../db/tx.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { openAdminContentGrant, searchAdminContent, type AdminContentGrant } from './admin-content.ts'
import { listAccessAsAdmin, purgeAsAdmin, revokeAccessAsAdmin, unpublishAsAdmin } from './admin-content-actions.ts'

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

const RUN = Date.now().toString(36)

async function office() {
  const ws = await createBareWorkspace('관리자 동작')
  const owner = await joinAs(ws, await createUser('대표'), 'owner')
  const admin = await joinAs(ws, await createUser('멤버 관리자'), 'membership_admin')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  const mate = await joinAs(ws, await createUser('동료'), 'member')
  await setWorkspacePlan(ws, 'enterprise')
  return { ws, owner, admin, member, mate }
}

const pageBy = async (who: Actor, title: string, place: { parentPageId?: BlockId; privateTop?: boolean } = {}): Promise<BlockId> =>
  (await createPage(who.ctx, { title: titleFromPlainText(title), ...place })).id

async function grantOf(actor: Actor): Promise<AdminContentGrant> {
  const grant = await openAdminContentGrant(actor.ctx, { moderate: true }) // 조치 허가(AR-1 — 열람 허가로는 조치가 forbidden)
  assert.ok(grant.ok, JSON.stringify(grant))
  return grant.value
}

const auditRows = (ws: string, type: string) =>
  query<{ metadata: Record<string, unknown>; target_id: string | null; actor_user_id: string }>(
    `SELECT metadata, target_id, actor_user_id FROM audit_event WHERE workspace_id = $1 AND event_type = $2 ORDER BY occurred_at, id`,
    [ws, type],
  )

const lifecycleOf = async (id: string): Promise<string> => (await query<{ lifecycle: string }>(`SELECT lifecycle FROM block WHERE id = $1`, [id]))[0]!.lifecycle

async function itemOf(grant: AdminContentGrant, pageId: string) {
  const out = await searchAdminContent(grant, { query: pageId })
  assert.ok(out.ok, JSON.stringify(out))
  return out.value.items.find((i) => i.pageId === pageId)
}

// ── ① · ② 접근 회수 ───────────────────────────────────────────────────

describe('① ★ 접근 회수 — 소유자는 그 페이지에 권한이 없어도 된다', () => {
  test('멤버의 비공개 페이지에서 게스트 공유를 회수 → audience 가 비공개로 · 감사에 admin: true', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const page = await pageBy(member, `회수 대상 ${RUN}`, { privateTop: true })
    const guest = await createUser('손님')
    const invited = await inviteGuestToPage(member.ctx, page, guest.email, 'view')
    assert.ok(invited.ok, JSON.stringify(invited))
    // 대조 — 소유자는 이 페이지를 볼 수 없다
    assert.equal(can(await withReadTransaction((tx) => effectiveCaps(tx, owner.ctx, page)), 'view'), false, '소유자가 이미 볼 수 있으면 이 시험은 우회를 증명하지 못한다')

    const grant = await grantOf(owner)
    assert.equal((await itemOf(grant, page))?.audience, 'external')
    const listed = await listAccessAsAdmin(grant, page)
    assert.ok(listed.ok)
    const entry = listed.ok ? listed.value.entries.find((e) => e.memberRole === 'guest') : undefined
    assert.ok(entry, '게스트 항목이 목록에 있다')
    assert.equal(entry?.inherited, false)
    assert.equal(entry?.name, '손님')

    const revoked = await revokeAccessAsAdmin(grant, page, { type: 'user', id: entry!.principalId! })
    assert.ok(revoked.ok, JSON.stringify(revoked))
    assert.equal(revoked.ok && revoked.value.item.audience, 'private', '동작 응답이 그 줄의 새 메타데이터를 준다')
    assert.equal((await itemOf(grant, page))?.audience, 'private')

    const rows = await auditRows(ws, 'page.permission_changed')
    const mine = rows.filter((r) => r.target_id === page && r.metadata.change === 'revoke')
    assert.equal(mine.length, 1)
    assert.equal(mine[0]!.metadata.admin, true)
    assert.equal(mine[0]!.metadata.via, 'content_search')
    assert.equal(mine[0]!.actor_user_id, owner.userId)
  })

  test('상속 항목은 not_direct · 마지막 관리자는 would_orphan', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, mate } = await office()
    const parent = await pageBy(member, `상속 위 ${RUN}`, { privateTop: true })
    assert.ok((await grantAccess(member.ctx, parent, { type: 'user', id: mate.userId }, 'view')).ok)
    const child = await pageBy(member, `상속 아래 ${RUN}`, { parentPageId: parent })
    const grant = await grantOf(owner)

    const listed = await listAccessAsAdmin(grant, child)
    assert.ok(listed.ok)
    const inherited = listed.ok ? listed.value.entries.find((e) => e.principalId === mate.userId) : undefined
    assert.equal(inherited?.inherited, true, '상속 항목은 읽기 전용으로 보인다')
    assert.deepEqual(await revokeAccessAsAdmin(grant, child, { type: 'user', id: mate.userId }), { ok: false, reason: 'not_direct' })

    // 마지막 관리자 — 상속을 끊으면 아래 페이지의 관리자는 복사된 멤버 한 사람이다
    assert.ok((await stopInheriting(member.ctx, child)).ok)
    const before = await auditRows((await query<{ workspace_id: string }>(`SELECT workspace_id FROM block WHERE id = $1`, [child]))[0]!.workspace_id, 'page.permission_changed')
    assert.deepEqual(await revokeAccessAsAdmin(grant, child, { type: 'user', id: member.userId }), { ok: false, reason: 'would_orphan' })
    const after = await auditRows((await query<{ workspace_id: string }>(`SELECT workspace_id FROM block WHERE id = $1`, [child]))[0]!.workspace_id, 'page.permission_changed')
    assert.equal(after.length, before.length, '거부된 동작은 감사를 쌓지 않는다')
  })
})

// ── ③ 게시 취소 ───────────────────────────────────────────────────────

describe('③ ★ 게시 취소 — 게시 루트를 끈다', () => {
  test('하위 게시로 공개인 페이지를 취소하면 루트가 꺼진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    // 소유자가 게시한 루트 아래에 멤버가 만든 페이지 — 소유자가 그 아래 페이지에 권한이 없어도 된다
    const root = await pageBy(owner, `게시 루트 ${RUN}`, { privateTop: true })
    assert.ok((await publishPage(owner.ctx, root)).ok)
    assert.ok((await grantAccess(owner.ctx, root, { type: 'user', id: member.userId }, 'edit')).ok)
    const child = await pageBy(member, `게시 아래 ${RUN}`, { parentPageId: root })
    const grant = await grantOf(owner)

    const before = await itemOf(grant, child)
    assert.equal(before?.audience, 'public')
    assert.equal(before?.publishRootId, root)
    assert.equal(before?.publishRootTitle, `게시 루트 ${RUN}`)

    const done = await unpublishAsAdmin(grant, child)
    assert.ok(done.ok, JSON.stringify(done))
    assert.equal(done.ok && done.value.rootId, root)
    assert.notEqual(done.ok && done.value.item.audience, 'public')
    assert.equal((await query<{ enabled: boolean }>(`SELECT enabled FROM public_link WHERE node_id = $1`, [root]))[0]!.enabled, false)

    const rows = (await auditRows(ws, 'page.publish_changed')).filter((r) => r.metadata.change === 'unpublish')
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.target_id, root)
    assert.equal(rows[0]!.metadata.admin, true)
    assert.equal(rows[0]!.metadata.via, 'content_search')
    assert.equal(rows[0]!.metadata.requestedPageId, child)

    // 또 취소하면 — 이미 열려 있지 않다
    assert.deepEqual(await unpublishAsAdmin(grant, child), { ok: false, reason: 'not_published' })
  })
})

// ── ④ 즉시 영구 삭제 ──────────────────────────────────────────────────

describe('④ ★ 즉시 영구 삭제 — 휴지통의 삭제 루트만', () => {
  test('루트는 purged · 루트 아닌 것은 not_a_trash_root · 살아 있는 것은 not_in_trash', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const grant = await grantOf(owner)

    const parent = await pageBy(member, `삭제 루트 ${RUN}`, { privateTop: true })
    const child = await pageBy(member, `삭제 자손 ${RUN}`, { parentPageId: parent })
    const live = await pageBy(member, `살아 있음 ${RUN}`, { privateTop: true })
    await trashPage(member.ctx, parent)

    assert.deepEqual(await purgeAsAdmin(grant, live), { ok: false, reason: 'not_in_trash' })
    assert.deepEqual(await purgeAsAdmin(grant, child), { ok: false, reason: 'not_a_trash_root' })
    assert.equal(await lifecycleOf(child), 'trashed', '거부된 동작은 아무것도 바꾸지 않는다')

    const done = await purgeAsAdmin(grant, parent)
    assert.ok(done.ok, JSON.stringify(done))
    assert.equal(done.ok && done.value.purgedDescendants, 1)
    assert.equal(await lifecycleOf(parent), 'purged')
    assert.equal(await lifecycleOf(child), 'purged')
    assert.equal(await lifecycleOf(live), 'live')
    assert.equal(await itemOf(grant, parent), undefined, '영구 삭제된 것은 검색에 없다')

    const rows = (await auditRows(ws, 'page.permanently_deleted')).filter((r) => r.target_id === parent)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.metadata.admin, true)
    assert.equal(rows[0]!.metadata.via, 'content_search')
    // 다시 하면 없는 것이다
    assert.deepEqual(await purgeAsAdmin(grant, parent), { ok: false, reason: 'not_found' })
  })
})

// ── ⑤ 다른 워크스페이스 ───────────────────────────────────────────────

describe('⑤ ★ 다른 워크스페이스의 페이지는 not_found', () => {
  test('세 동작 · 공유 보기 모두', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mine = await office()
    const other = await office()
    const grant = await grantOf(mine.owner)

    const theirs = await pageBy(other.member, `남의 워크스페이스 ${RUN}`, { privateTop: true })
    const guest = await createUser('남의 손님')
    assert.ok((await inviteGuestToPage(other.member.ctx, theirs, guest.email, 'view')).ok)
    const theirsTrashed = await pageBy(other.member, `남의 휴지통 ${RUN}`, { privateTop: true })
    await trashPage(other.member.ctx, theirsTrashed)

    assert.deepEqual(await unpublishAsAdmin(grant, theirs), { ok: false, reason: 'not_found' })
    assert.deepEqual(await revokeAccessAsAdmin(grant, theirs, { type: 'user', id: other.member.userId }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await listAccessAsAdmin(grant, theirs), { ok: false, reason: 'not_found' })
    assert.deepEqual(await purgeAsAdmin(grant, theirsTrashed), { ok: false, reason: 'not_found' })
    assert.equal(await lifecycleOf(theirsTrashed), 'trashed')
    assert.deepEqual(await purgeAsAdmin(grant, 'not-a-uuid'), { ok: false, reason: 'not_found' })
    assert.deepEqual(await purgeAsAdmin(grant, randomUUID()), { ok: false, reason: 'not_found' })
  })
})
