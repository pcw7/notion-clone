/**
 * 받은 페이지에서 스스로 나가기 — GL-1 (정본 §3.3 [보강 GL-1])
 *
 * 지키는 것.
 *   ① ★ 게스트가 나가면 그 페이지 · 자손이 안 보이고 다른 페이지는 보인다 · 남의 부여는 그대로 · 감사 한 줄(left)
 *   ② 다른 권한으로 계속 보이면 stillVisible
 *   ③ 직접 부여가 없으면 no_direct_grant · 볼 수 없는 페이지는 not_found
 *   ④ 마지막 관리자는 would_orphan — 아무것도 지우지 않는다
 *   ⑤ 단추의 조건 — 직접 부여가 있고 전체 권한이 아닐 때만 · 데이터베이스도("만들기만" 포함)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { getDatabase, createDatabase } from '../database/database.ts'
import { query } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { readPageMarks } from '../nav/recent.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from './acl.ts'
import { canViewPage } from './effective.ts'
import { leavePage } from './leave.ts'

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

async function office() {
  const ws = await createBareWorkspace('페이지 나가기')
  const boss: Actor = await joinAs(ws, await createUser('대표'), 'owner')
  const mate: Actor = await joinAs(ws, await createUser('동료'), 'member')
  const guest: Actor = await joinAs(ws, await createUser('손님'), 'guest')
  return { ws, boss, mate, guest }
}

const page = async (by: Actor, title: string, parentPageId?: BlockId) =>
  (await createPage(by.ctx, { title: titleFromPlainText(title), ...(parentPageId ? { parentPageId } : {}) })).id as BlockId

const grant = async (by: Actor, pageId: string, to: Actor, level: Parameters<typeof grantAccess>[3]) =>
  assert.ok((await grantAccess(by.ctx, pageId as BlockId, { type: 'user', id: to.userId }, level)).ok)

const holders = async (nodeId: string) =>
  (await query<{ principal_id: string }>(`SELECT principal_id FROM acl_entry WHERE node_id = $1 AND principal_type = 'user'`, [nodeId]))
    .map((r) => r.principal_id)
    .sort()

const leftEvents = async (ws: string) =>
  query<{ actor_user_id: string; target_id: string; metadata: Record<string, unknown> }>(
    `SELECT actor_user_id, target_id, metadata FROM audit_event
      WHERE workspace_id = $1 AND event_type = 'page.permission_changed' AND metadata ->> 'left' = 'true'`,
    [ws],
  )

describe('받은 페이지에서 나가기 (GL-1)', () => {
  test('① ★ 게스트가 나가면 그 페이지 · 자손이 안 보인다 · 다른 페이지 · 남의 부여는 그대로 · 감사 한 줄', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, mate, guest } = await office()
    const shared = await page(boss, '나갈 페이지')
    const child = await page(boss, '그 아래', shared)
    const other = await page(boss, '남을 페이지')
    await grant(boss, shared, guest, 'edit')
    await grant(boss, other, guest, 'view')
    await grant(boss, shared, mate, 'view')

    assert.deepEqual(await readPageMarks(guest.ctx, shared), { favorite: false, leavable: true })
    assert.deepEqual(await readPageMarks(guest.ctx, child), { favorite: false, leavable: false }, '부여가 걸린 노드에서만')
    assert.deepEqual(await leavePage(guest.ctx, shared), { ok: true, stillVisible: false })
    assert.deepEqual(
      [await canViewPage(guest.ctx, shared), await canViewPage(guest.ctx, child), await canViewPage(guest.ctx, other)],
      [false, false, true],
    )
    assert.ok((await holders(shared)).includes(mate.userId), '남의 부여는 그대로')
    assert.ok(!(await holders(shared)).includes(guest.userId))
    const events = await leftEvents(ws)
    assert.deepEqual(
      events.map((e) => [e.actor_user_id, e.target_id, e.metadata.change]),
      [[guest.userId, shared, 'revoke']],
    )
    assert.deepEqual(await leavePage(guest.ctx, shared), { ok: false, reason: 'not_found' }, '이제는 없는 페이지다')
  })

  test('② 다른 권한으로 계속 보이면 stillVisible', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await office()
    // 최상위 페이지는 모든 멤버에게 열려 있다 — 거기에 직접 부여를 하나 더 얹는다
    const shared = await page(boss, '모두의 페이지')
    await grant(boss, shared, mate, 'edit')
    assert.deepEqual(await leavePage(mate.ctx, shared), { ok: true, stillVisible: true })
    assert.equal((await readPageMarks(mate.ctx, shared)).leavable, false)
  })

  test('③ 직접 부여가 없으면 no_direct_grant · 볼 수 없는 페이지와 없는 페이지는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, mate, guest } = await office()
    const shared = await page(boss, '상속으로 보는 페이지')
    await grant(boss, shared, guest, 'view')
    const child = await page(boss, '그 아래', shared)
    assert.deepEqual(await leavePage(guest.ctx, child), { ok: false, reason: 'no_direct_grant' })
    const hidden = (await createPage(boss.ctx, { title: titleFromPlainText('대표만'), privateTop: true })).id
    assert.deepEqual(await leavePage(mate.ctx, hidden), { ok: false, reason: 'not_found' })
    assert.deepEqual(await leavePage(mate.ctx, randomUUID()), { ok: false, reason: 'not_found' })
    assert.equal((await leftEvents(ws)).length, 0)
    assert.equal(await canViewPage(guest.ctx, child), true)
  })

  test('④ ★ 마지막 관리자는 would_orphan — 부여가 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await office()
    const shared = await page(boss, '관리자 하나')
    await grant(boss, shared, mate, 'full_access')
    assert.ok((await stopInheriting(boss.ctx, shared)).ok)
    const others = await query<{ principal_type: string; principal_id: string | null }>(
      `SELECT principal_type, principal_id FROM acl_entry WHERE node_id = $1 AND principal_id IS DISTINCT FROM $2`,
      [shared, mate.userId],
    )
    for (const row of others) {
      const principal = row.principal_type === 'workspace_everyone' ? { type: 'workspace_everyone' as const } : { type: row.principal_type as 'user', id: row.principal_id! }
      assert.ok((await revokeAccess(mate.ctx, shared, principal)).ok)
    }
    assert.equal((await readPageMarks(mate.ctx, shared)).leavable, false, '전체 권한에는 단추가 서지 않는다')
    assert.deepEqual(await leavePage(mate.ctx, shared), { ok: false, reason: 'would_orphan' })
    assert.deepEqual(await holders(shared), [mate.userId])
  })

  test('⑤ 데이터베이스 — "만들기만"도 나갈 수 있다 · 화면의 값이 같은 조건이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, mate } = await office()
    const made = await createDatabase(boss.ctx, { name: '제출함', privateTop: true })
    assert.ok(made.ok)
    const id = made.value.id
    await grant(boss, id, mate, 'create')
    const read = await getDatabase(mate.ctx, id)
    assert.ok(read.ok && read.value.leavable)
    const mine = await getDatabase(boss.ctx, id)
    assert.ok(mine.ok && !mine.value.leavable, '만든 사람에게는 서지 않는다')
    assert.deepEqual(await leavePage(mate.ctx, id), { ok: true, stillVisible: false })
    assert.deepEqual(await getDatabase(mate.ctx, id), { ok: false, reason: 'not_found' })
  })
})
