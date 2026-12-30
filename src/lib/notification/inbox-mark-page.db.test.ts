/**
 * 한 페이지의 내 알림 전부에 걸기 — 읽음 · 보관 (IG-1 · F-11-07 · DB · 정본 §3.8 [보강 IG-1])
 *
 *   ① 불러온 쪽과 무관하게 그 페이지의 내 알림 전부 · 다른 페이지는 그대로 · 배지의 수가 곧바로 맞는다
 *   ② 남의 알림 · 다른 워크스페이스의 같은 페이지 id 는 건드리지 않는다
 *   ③ 이미 그 상태인 줄은 시각을 다시 찍지 않는다
 *   ④ 지금 볼 수 없는 페이지여도 내 알림은 고친다 · 모르는 페이지는 0건(같은 답)
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { query } from '../db/pool.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { listInbox, markPageNotifications, unreadCount } from './inbox.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
/** 이 파일이 넣은 알림 — 끝에 이 id 로만 지운다. */
const made: string[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    if (made.length > 0) await query(`DELETE FROM notification WHERE id = ANY($1::uuid[])`, [made])
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

async function setup(): Promise<{ me: Actor; mate: Actor; pageId: string; otherPageId: string }> {
  const workspaceId = await createBareWorkspace('인박스 페이지 처리')
  const me = await joinAs(workspaceId, await createUser('받는 사람'), 'owner')
  const mate = await joinAs(workspaceId, await createUser('다른 사람'), 'member')
  const page = await createPage(me.ctx, { parentPageId: null, title: titleFromPlainText('묶음 페이지') })
  const other = await createPage(me.ctx, { parentPageId: null, title: titleFromPlainText('다른 페이지') })
  return { me, mate, pageId: page.id, otherPageId: other.id }
}

async function notify(userId: string, workspaceId: string, pageId: string): Promise<string> {
  const id = randomUUID()
  await query(
    `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key)
     VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'page_update', $6)`,
    [id, userId, workspaceId, pageId, randomUUID(), `mark-${id}`],
  )
  made.push(id)
  return id
}

type State = { read_at: string | null; archived_at: string | null }
const state = async (id: string): Promise<State> =>
  (await query<State>(`SELECT read_at::text AS read_at, archived_at::text AS archived_at FROM notification WHERE id = $1`, [id]))[0]!

test('★ ① 그 페이지의 내 알림 전부 — 다른 페이지는 그대로 · 배지가 맞는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { me, pageId, otherPageId } = await setup()
  const mine: string[] = []
  for (let i = 0; i < 35; i += 1) mine.push(await notify(me.userId, me.ctx.workspaceId, pageId))
  const kept = await notify(me.userId, me.ctx.workspaceId, otherPageId)

  assert.equal(await markPageNotifications(me.ctx, pageId, { read: true }), 35)
  assert.equal(await unreadCount(me.ctx), 1)
  assert.equal(await markPageNotifications(me.ctx, pageId, { archived: true }), 35)
  assert.deepEqual((await listInbox(me.ctx, { limit: 300 })).map((i) => i.pageId), [otherPageId], '불러오지 않은 옛 줄이 올라오지 않는다')
  assert.equal((await state(kept)).archived_at, null)
  assert.equal(await markPageNotifications(me.ctx, pageId, { archived: false }), 35, '보관 해제도 전부')
})

test('★ ② 남의 알림 · 다른 워크스페이스의 같은 페이지 id 는 그대로', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { me, mate, pageId } = await setup()
  const elsewhere = await createBareWorkspace('다른 곳')
  await joinAs(elsewhere, { userId: me.userId }, 'member')
  const mine = await notify(me.userId, me.ctx.workspaceId, pageId)
  const theirs = await notify(mate.userId, me.ctx.workspaceId, pageId)
  const abroad = await notify(me.userId, elsewhere, pageId)

  assert.equal(await markPageNotifications(me.ctx, pageId, { read: true, archived: true }), 1)
  assert.notEqual((await state(mine)).archived_at, null)
  assert.deepEqual(await state(theirs), { read_at: null, archived_at: null })
  assert.deepEqual(await state(abroad), { read_at: null, archived_at: null })
})

test('★ ③ 이미 보관 · 읽은 줄은 시각이 밀리지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { me, pageId } = await setup()
  const old = await notify(me.userId, me.ctx.workspaceId, pageId)
  await query(`UPDATE notification SET read_at = '2026-01-01 00:00:00+00', archived_at = '2026-01-02 00:00:00+00' WHERE id = $1`, [old])
  const before = await state(old)
  await notify(me.userId, me.ctx.workspaceId, pageId)

  assert.equal(await markPageNotifications(me.ctx, pageId, { archived: true }), 1)
  assert.deepEqual(await state(old), before)
  assert.equal(await markPageNotifications(me.ctx, pageId, {}), 0, '바꿀 것이 없으면 0')
})

test('★ ④ 볼 수 없는 페이지의 내 알림도 고친다 · 모르는 페이지는 0건', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { me, pageId } = await setup()
  const mate = await joinAs(me.ctx.workspaceId, await createUser('게스트'), 'guest')
  const hidden = { id: pageId }
  const id = await notify(mate.userId, me.ctx.workspaceId, hidden.id)
  assert.equal((await listInbox(mate.ctx)).length, 0, '전제 — 볼 수 없는 페이지의 알림은 목록에 없다')

  assert.equal(await markPageNotifications(mate.ctx, hidden.id, { archived: true }), 1)
  assert.notEqual((await state(id)).archived_at, null)
  assert.equal(await markPageNotifications(mate.ctx, randomUUID(), { archived: true }), 0)
})
