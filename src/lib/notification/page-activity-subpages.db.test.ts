/**
 * 페이지 활동 읽기 — "하위 페이지 포함" (UP-1 · F-11-04, DB 필요)
 *
 * 정본 §3.8 [보강 UP-1].
 *
 *   ★ 켜면 하위 페이지의 활동이 섞여 최신순 · 항목에 그 페이지(id · 지금 제목)
 *   ★ 볼 수 없는 하위 페이지(상속 끊기)의 활동 · 제목은 없다
 *   ★ 버린 하위 페이지는 없다
 *   ★ 깊이 4 의 하위는 없다
 *   ★ 200 을 넘으면 `truncated`
 *   · 끄면 지금과 같다(하위의 활동이 없다 · pageTitle null)
 *   · 커서로 다음 쪽 · 블록 항목은 그 블록이 아직 있을 때만 `blockId`
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { withTransaction } from '../db/tx.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { recordActivity, type ActivityType } from './activity.ts'
import { listPageActivity, SUBPAGE_LIMIT, type PageActivityItem } from './page-activity.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('함께 보는 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const make = async (title: string, parent: string | null = null) =>
  (await createPage(fx.owner.ctx, { parentPageId: parent, title: titleFromPlainText(title) })).id
const record = (pageId: string, type: ActivityType, blockId?: string) =>
  withTransaction((tx) => recordActivity(tx, fx.owner.ctx, { pageId, type, blockId, payload: {} }))
const read = async (who: Actor, pageId: string, subpages: boolean, extra: { cursor?: string | null; limit?: number } = {}) => {
  const listed = await listPageActivity(who.ctx, pageId, { includeSubpages: subpages, ...extra })
  assert.ok(listed.ok, JSON.stringify(listed))
  return listed
}
const pagesOf = (items: readonly PageActivityItem[]) => new Set(items.map((i) => i.pageId))
async function restrict(pageId: string): Promise<void> {
  assert.equal((await stopInheriting(fx.owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, pageId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

describe('UP-1 하위 페이지 포함', () => {
  test('★ 켜면 하위의 활동이 섞여 최신순 · 항목에 그 페이지 · 끄면 하위는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('부모')
    const child = await make('아이', parent)
    await record(parent, 'comment.created')
    await record(child, 'property.updated')
    await record(parent, 'property.updated')

    const off = await read(mate, parent, false)
    assert.deepEqual([...pagesOf(off.items)], [parent])
    assert.ok(off.items.every((i) => i.pageTitle === null))
    assert.equal(off.truncated, false)

    const on = await read(mate, parent, true)
    const times = on.items.map((i) => i.at.getTime())
    assert.deepEqual(times, [...times].sort((a, b) => b - a), '최신순')
    assert.deepEqual(pagesOf(on.items), new Set([parent, child]))
    const fromChild = on.items.filter((i) => i.pageId === child)
    assert.ok(fromChild.length >= 2 && fromChild.every((i) => i.pageTitle === '아이'))
    assert.ok(on.items.filter((i) => i.pageId === parent).every((i) => i.pageTitle === null))
    assert.equal(on.truncated, false)
  })

  test('★ 볼 수 없는 하위 페이지의 활동 · 제목은 없다 — 그 아래의 열린 페이지도(상속 끊기)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('열린 부모')
    const open = await make('열린 아이', parent)
    const closed = await make('닫힌 아이', parent)
    const underClosed = await make('닫힌 아이 아래', closed)
    await restrict(closed)
    await record(closed, 'property.updated')
    await record(underClosed, 'property.updated')

    const seenByMate = await read(mate, parent, true)
    assert.deepEqual(pagesOf(seenByMate.items), new Set([parent, open]))
    assert.ok(!JSON.stringify(seenByMate).includes('닫힌'), '제목이 새지 않는다')

    const seenByOwner = await read(fx.owner, parent, true)
    assert.deepEqual(pagesOf(seenByOwner.items), new Set([parent, open, closed, underClosed]))
  })

  test('★ 버린 하위 페이지는 없다 — 그 아래도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('버리는 부모')
    const gone = await make('버릴 아이', parent)
    const under = await make('버릴 아이 아래', gone)
    await record(gone, 'property.updated')
    await record(under, 'property.updated')
    assert.deepEqual(pagesOf((await read(mate, parent, true)).items), new Set([parent, gone, under]))
    await trashPage(fx.owner.ctx, asBlockId(gone))
    assert.deepEqual(pagesOf((await read(mate, parent, true)).items), new Set([parent]))
  })

  test('★ 깊이 3 까지 — 깊이 4 의 하위는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const root = await make('깊이 0')
    const d1 = await make('깊이 1', root)
    const d2 = await make('깊이 2', d1)
    const d3 = await make('깊이 3', d2)
    const d4 = await make('깊이 4', d3)
    const seen = pagesOf((await read(mate, root, true)).items)
    assert.deepEqual(seen, new Set([root, d1, d2, d3]))
    assert.ok(!seen.has(d4))
  })

  test('★ 200 을 넘으면 truncated · 200 개까지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('많은 부모')
    for (let i = 0; i < SUBPAGE_LIMIT + 1; i++) await make(`아이 ${i}`, parent)
    const listed = await read(mate, parent, true, { limit: 100 })
    assert.equal(listed.truncated, true)
    // 첫 쪽(100) + 이어서 모두 읽어 페이지 수를 센다 — 부모 1 + 200
    const seen = pagesOf(listed.items)
    let cursor = listed.nextCursor
    while (cursor !== null) {
      const next = await read(mate, parent, true, { cursor, limit: 100 })
      for (const id of pagesOf(next.items)) seen.add(id)
      cursor = next.nextCursor
    }
    assert.equal(seen.size, SUBPAGE_LIMIT + 1)
    // 정확히 200 개면 truncated 가 아니다
    const exact = await make('딱 맞는 부모')
    for (let i = 0; i < 3; i++) await make(`적은 아이 ${i}`, exact)
    assert.equal((await read(mate, exact, true)).truncated, false)
  })

  test('커서로 다음 쪽 — 하위가 섞여도 겹치거나 빠지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('쪽 부모')
    const child = await make('쪽 아이', parent)
    for (let i = 0; i < 3; i++) {
      await record(parent, 'property.updated')
      await record(child, 'property.updated')
    }
    const all = (await read(mate, parent, true)).items.map((i) => i.id)
    const ids: string[] = []
    let cursor: string | null = null
    do {
      const pageRead = await read(mate, parent, true, { cursor, limit: 2 })
      ids.push(...pageRead.items.map((i) => i.id))
      cursor = pageRead.nextCursor
    } while (cursor !== null)
    assert.deepEqual(ids, all)
  })

  test('블록 항목은 그 블록이 아직 있을 때만 blockId — 페이지 스레드(블록 = 페이지)는 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('블록 부모')
    const { query } = await import('../db/pool.ts')
    const row = await query<{ id: string }>(`SELECT id FROM block WHERE workspace_id = $1 AND type <> 'page' LIMIT 1`, [fx.workspaceId])
    const realBlock = row[0]?.id
    await record(parent, 'comment.created', randomUUID())
    await record(parent, 'comment.created', parent)
    if (realBlock !== undefined) await record(parent, 'comment.created', realBlock)
    const comments = (await read(mate, parent, false)).items.filter((i) => i.type === 'comment.created')
    assert.ok(comments.every((i) => i.blockId === null || i.blockId === realBlock))
    assert.equal(comments.filter((i) => i.blockId !== null).length, realBlock === undefined ? 0 : 1)
  })
})
