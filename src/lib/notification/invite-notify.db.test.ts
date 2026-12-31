/**
 * 공유 초대 알림 — SN-1 (F-11-07 · 정본 §3.8 [보강 SN-1] · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 멤버에게 공유하면 그 사람에게 `invite` 하나(행위자 · 페이지 · 레벨) · 인박스 줄이 그 이름과 레벨을 말한다
 *   ② ★ 이메일로 들이는 계정 있는 게스트에게도 하나
 *   ③ 알리지 않는 것 — 나 자신 · 이미 직접 행이 있던 사람의 레벨 바꾸기 · 그룹 · 워크스페이스 전체
 *   ④ ★ 접근 요청의 허락은 `access_granted` 만 간다(`invite` 를 겹쳐 보내지 않는다)
 *   ⑤ ★ 거부된 공유는 알림도 없다(같은 트랜잭션)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { approveAccessRequest } from '../permissions/access-request.ts'
import { requestPageAccess } from '../testing/access-requests.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createGroup } from '../workspace/group.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { listInbox } from './inbox.ts'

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

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`

async function office() {
  const ws = await createBareWorkspace('공유 초대')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

const page = async (by: Actor): Promise<BlockId> =>
  (await createPage(by.ctx, { privateTop: true, title: titleFromPlainText(unique('문서')) })).id

/** 그 페이지에서 그 사람이 받은 알림 — kind 별. */
const received = async (pageId: string, userId: string) =>
  query<{ kind: string; event_ids: string[] }>(
    `SELECT kind, event_ids FROM notification WHERE page_id = $1 AND recipient_id = $2 ORDER BY created_at, id`,
    [pageId, userId],
  )

const kindsOf = async (pageId: string, userId: string): Promise<string[]> => (await received(pageId, userId)).map((r) => r.kind)

describe('① 멤버에게 공유', () => {
  test('★ 멤버에게 공유하면 그 사람에게 invite 하나 · 행위자 · 페이지 · 레벨 · 인박스 줄', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const friend = await person('동료')
    const doc = await page(boss)

    assert.deepEqual(await grantAccess(boss.ctx, doc, { type: 'user', id: friend.userId }, 'edit'), { ok: true })

    const rows = await received(doc, friend.userId)
    assert.deepEqual(rows.map((r) => r.kind), ['invite'])
    const event = await queryOne<{ actor_id: string; page_id: string; type: string; payload: { level?: string } }>(
      `SELECT actor_id, page_id, type, payload FROM activity_event WHERE id = $1`,
      [rows[0].event_ids[0]],
    )
    assert.equal(event.actor_id, boss.userId)
    assert.equal(event.page_id, doc)
    assert.equal(event.type, 'access.granted')
    assert.deepEqual(event.payload, { level: 'edit' })
    assert.deepEqual(await kindsOf(doc, boss.userId), [], '준 사람에게는 알림이 없다')

    const item = (await listInbox(friend.ctx)).find((i) => i.pageId === doc)
    assert.ok(item, '받은 사람의 인박스에 줄이 있어야 한다')
    assert.equal(item.kind, 'invite')
    assert.deepEqual(item.invite, { level: 'edit', actorName: '대표' })
  })
})

describe('② 계정 있는 게스트', () => {
  test('★ 이메일로 들이는 계정 있는 게스트에게도 invite 하나 — 이름은 게스트에게 흘리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const doc = await page(boss)
    const outsider = await createUser('손님')
    const email = (await queryOne<{ email: string }>(`SELECT email FROM user_email WHERE user_id = $1`, [outsider.userId])).email

    const invited = await inviteGuestToPage(boss.ctx, doc, email, 'comment')
    assert.ok(invited.ok, JSON.stringify(invited))
    assert.deepEqual(await kindsOf(doc, outsider.userId), ['invite'])

    const guest = await joinAs(ws, outsider, 'guest')
    const item = (await listInbox(guest.ctx)).find((i) => i.pageId === doc)
    assert.ok(item)
    assert.deepEqual(item.invite, { level: 'comment', actorName: null })

    // 이미 있는 게스트에게 레벨만 바꿔 다시 공유 — 새 알림은 없다
    const again = await inviteGuestToPage(boss.ctx, doc, email, 'edit')
    assert.ok(again.ok)
    assert.deepEqual(await kindsOf(doc, outsider.userId), ['invite'])
  })
})

describe('③ 알리지 않는 것', () => {
  test('나 자신 · 레벨 바꾸기 · 그룹 · 워크스페이스 전체에는 알림이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const friend = await person('동료')
    const doc = await page(boss)

    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: boss.userId }, 'full_access')).ok)
    assert.deepEqual(await kindsOf(doc, boss.userId), [], '나 자신에게는 알림이 없다')
    // 하위 페이지에는 나의 직접 행이 없다 — "레벨 바꾸기" 규칙이 아니라 "나 자신" 규칙만이 막는다
    const child = (await createPage(boss.ctx, { parentPageId: doc, title: titleFromPlainText(unique('하위')) })).id
    assert.ok((await grantAccess(boss.ctx, child, { type: 'user', id: boss.userId }, 'full_access')).ok)
    assert.deepEqual(await kindsOf(child, boss.userId), [], '직접 행이 없는 하위 페이지에서도 나 자신에게는 알림이 없다')

    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: friend.userId }, 'view')).ok)
    assert.deepEqual(await kindsOf(doc, friend.userId), ['invite'])
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: friend.userId }, 'edit')).ok)
    assert.deepEqual(await kindsOf(doc, friend.userId), ['invite'], '레벨 바꾸기는 새 알림이 아니다')

    const group = await createGroup(boss.ctx, unique('그룹'))
    assert.ok(group.ok)
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'group', id: group.value.id }, 'view')).ok)
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'workspace_everyone' }, 'view')).ok)
    const total = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM notification WHERE page_id = $1`, [doc])
    assert.equal(total.n, 1, '그룹 · 워크스페이스 전체 부여가 알림을 만들었다')
  })
})

describe('④ 접근 요청의 허락', () => {
  test('★ 허락은 access_granted 만 — invite 를 겹쳐 보내지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const doc = await page(boss)

    assert.deepEqual(await requestPageAccess(asker.ctx, doc), { ok: true, value: { sent: true } })
    const request = await queryOne<{ id: string }>(`SELECT id FROM access_request WHERE node_id = $1`, [doc])
    assert.deepEqual(await approveAccessRequest(boss.ctx, request.id, 'edit'), { ok: true, value: { granted: true } })
    assert.deepEqual(await kindsOf(doc, asker.userId), ['access_granted'])
  })
})

describe('⑤ 거부된 공유', () => {
  test('★ 공유할 권한이 없어 거부되면 알림도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const intruder = await person('끼어든 사람')
    const target = await person('받을 사람')
    const doc = await page(boss)

    const denied = await grantAccess(intruder.ctx, doc, { type: 'user', id: target.userId }, 'edit')
    assert.deepEqual(denied, { ok: false, reason: 'not_found' })
    assert.deepEqual(await kindsOf(doc, target.userId), [])

    // 게스트에게 전체 권한 — 부여가 거부되면 알림도 쓰이지 않는다
    const outsider = await createUser('손님')
    const email = (await queryOne<{ email: string }>(`SELECT email FROM user_email WHERE user_id = $1`, [outsider.userId])).email
    const invited = await inviteGuestToPage(boss.ctx, doc, email, 'full_access' as never)
    assert.equal(invited.ok, false)
    assert.deepEqual(await kindsOf(doc, outsider.userId), [])
  })
})
