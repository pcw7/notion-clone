/**
 * 열린 업데이트 패널이 새 활동을 받는다 — UP-3 · F-04-24 본보기 · F-11-04 (DB 필요)
 *
 * 정본 §3.8 [보강 UP-3] · 마이그레이션 0195.
 *
 *   ★ 활동을 남기면 신호가 온다 — 커밋 뒤에만(롤백하면 안 온다) · 페이지 id 만 싣는다
 *   ★ 허브 — 그 페이지의 구독에게만 · 하위 포함 구독은 모든 페이지의 신호를 받는다(거르기는 라우트가) · 끊으면 더 받지 않는다
 *   ★ 거르기(`activityScopePageIds` + `shouldNotify`) — 이 페이지 · 볼 수 있는 하위는 보낸다 · **볼 수 없는 하위는 안 보낸다** · 다른 페이지는 안
 *     보낸다 · 하위 포함이 꺼져 있으면 하위는 안 보낸다
 *   ★ 접기 — 500ms 안에 몰린 신호는 하나로
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(HANDOFF §5). 순수 함수 시험은 DB 없이 돈다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { openChangeFeed, ACTIVITY_CHANNEL, parseCollabSignal, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'
import { withTransaction } from '../db/tx.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { recordActivity } from './activity.ts'
import {
  activityFeedListenerCount,
  closeActivityFeed,
  createFold,
  dispatchActivitySignal,
  SCOPE_REFRESH_MIN_MS,
  scopeRefreshDelay,
  shouldNotify,
  subscribeActivity,
  type ActivityFeedListener,
} from './activity-feed.ts'
import { activityScopePageIds } from './page-activity.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor
let feed: ChangeFeed | null = null
const signals: string[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('함께 보는 사람'), 'member')
  feed = await openChangeFeed(
    {
      onSignal: (s: CollabSignal) => {
        if (s.kind === 'activity') signals.push(s.pageId)
      },
      onResync: () => undefined,
    },
    { channels: [ACTIVITY_CHANNEL] },
  )
})

after(async () => {
  await feed?.close()
  await closeActivityFeed()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const make = async (title: string, parent: BlockId | null = null) =>
  (await createPage(fx.owner.ctx, { parentPageId: parent, title: titleFromPlainText(title) })).id
const record = (pageId: string) => withTransaction((tx) => recordActivity(tx, fx.owner.ctx, { pageId, type: 'property.updated', payload: {} }))
async function restrict(pageId: string): Promise<void> {
  assert.equal((await stopInheriting(fx.owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, pageId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

describe('UP-3 신호', () => {
  test('★ 활동을 남기면 그 페이지 id 가 온다 — 롤백하면 안 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await make('신호 페이지')
    const rolled = await make('롤백 페이지')
    await sleep(150)
    signals.length = 0
    await record(page)
    await assert.rejects(
      withTransaction(async (tx) => {
        await recordActivity(tx, fx.owner.ctx, { pageId: rolled, type: 'property.updated', payload: {} })
        throw new Error('되돌린다')
      }),
    )
    await sleep(300)
    assert.ok(signals.includes(page), '커밋한 활동의 신호')
    assert.ok(!signals.includes(rolled), '롤백한 활동의 신호는 오지 않는다')
  })

  test('신호는 uuid 하나만 받는다 — 아닌 것은 버린다', () => {
    const id = randomUUID()
    const ws = randomUUID()
    assert.deepEqual(parseCollabSignal(ACTIVITY_CHANNEL, `${ws}:${id}`), { kind: 'activity', workspaceId: ws, pageId: id })
    assert.equal(parseCollabSignal(ACTIVITY_CHANNEL, id), null, '워크스페이스가 없는 것')
    assert.equal(parseCollabSignal(ACTIVITY_CHANNEL, `${ws}:page.created`), null)
    assert.equal(parseCollabSignal(ACTIVITY_CHANNEL, 'page.created:사람'), null)
    assert.equal(parseCollabSignal(ACTIVITY_CHANNEL, undefined), null)
  })
})

describe('UP-3 허브', () => {
  test('★ 그 페이지의 구독에게만 · 하위 포함 구독은 다 받는다 · 끊으면 더 받지 않는다 · 닫으면 구독이 비워진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await make('허브 A')
    const b = await make('허브 B')
    const got = { a: [] as string[], aAll: [] as string[], b: [] as string[] }
    const listener = (pageId: string, includeSubpages: boolean, into: string[]): ActivityFeedListener => ({
      workspaceId: fx.workspaceId,
      userId: fx.owner.userId,
      pageId,
      includeSubpages,
      onActivity: (p) => into.push(p),
      onAccess: () => undefined,
      onSession: () => undefined,
    })
    const offA = await subscribeActivity(listener(a, false, got.a))
    const offAll = await subscribeActivity(listener(a, true, got.aAll))
    const offB = await subscribeActivity(listener(b, false, got.b))
    assert.equal(activityFeedListenerCount(), 3)

    await record(b)
    await sleep(300)
    assert.deepEqual(got.b, [b])
    assert.deepEqual(got.a, [], '다른 페이지의 신호는 하위 포함이 아닌 구독에게 가지 않는다')
    assert.deepEqual(got.aAll, [b], '하위 포함은 신호를 받아 라우트가 거른다')

    offB()
    got.b.length = 0
    await record(b)
    await sleep(300)
    assert.deepEqual(got.b, [], '끊은 구독은 더 받지 않는다')

    offA()
    offAll()
    assert.equal(activityFeedListenerCount(), 0)
    await subscribeActivity(listener(a, false, got.a))
    await closeActivityFeed()
    assert.equal(activityFeedListenerCount(), 0, '닫으면 구독이 비워진다')
  })

  test('권한 · 세션 신호는 그 워크스페이스 · 그 사람에게만', () => {
    const calls: string[] = []
    const mk = (workspaceId: string, userId: string): ActivityFeedListener => ({
      workspaceId,
      userId,
      pageId: 'p',
      includeSubpages: false,
      onActivity: () => undefined,
      onAccess: () => calls.push(`access:${workspaceId}`),
      onSession: () => calls.push(`session:${userId}`),
    })
    const ls = [mk('w1', 'u1'), mk('w2', 'u2')]
    dispatchActivitySignal({ kind: 'access', workspaceId: 'w1' }, ls)
    dispatchActivitySignal({ kind: 'session', userId: 'u2' }, ls)
    assert.deepEqual(calls, ['access:w1', 'session:u2'])
  })
})

describe('UP-3 워크스페이스 · 범위 재계산', () => {
  const mk = (workspaceId: string, pageId: string, includeSubpages: boolean, into: string[]): ActivityFeedListener => ({
    workspaceId,
    userId: 'u',
    pageId,
    includeSubpages,
    onActivity: (p) => into.push(p),
    onAccess: () => undefined,
    onSession: () => undefined,
  })

  test('★ 다른 워크스페이스의 신호는 하위 포함 구독에도 가지 않는다 — 같은 워크스페이스는 간다 · 이 페이지는 어디서든 일치하면 간다', () => {
    const mine: string[] = []
    const plain: string[] = []
    const ls = [mk('w1', 'p1', true, mine), mk('w1', 'p1', false, plain)]
    dispatchActivitySignal({ kind: 'activity', workspaceId: 'w2', pageId: 'x' }, ls)
    assert.deepEqual([mine, plain], [[], []])
    dispatchActivitySignal({ kind: 'activity', workspaceId: 'w1', pageId: 'x' }, ls)
    assert.deepEqual([mine, plain], [['x'], []], '같은 워크스페이스의 다른 페이지 — 하위 포함만')
    dispatchActivitySignal({ kind: 'activity', workspaceId: 'w1', pageId: 'p1' }, ls)
    assert.deepEqual([mine, plain], [['x', 'p1'], ['p1']])
  })

  test('★ 범위 재계산 속도 제한 — 처음은 바로 · 10초 안은 남은 만큼 기다린다 · 지나면 바로', () => {
    assert.equal(scopeRefreshDelay(null, 1000), 0)
    assert.equal(scopeRefreshDelay(1000, 1000), SCOPE_REFRESH_MIN_MS)
    assert.equal(scopeRefreshDelay(1000, 4000), SCOPE_REFRESH_MIN_MS - 3000)
    assert.equal(scopeRefreshDelay(1000, 1000 + SCOPE_REFRESH_MIN_MS), 0)
    assert.equal(scopeRefreshDelay(1000, 99_000), 0)
    assert.equal(scopeRefreshDelay(1000, 1500, 100), 0, '하한을 넣을 수 있다')
  })
})

describe('UP-3 거르기', () => {
  test('★ 이 페이지 · 볼 수 있는 하위는 범위 안 — 볼 수 없는 하위 · 다른 페이지는 밖', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('거르기 부모')
    const open = await make('열린 아이', parent)
    const closed = await make('닫힌 아이', parent)
    const underClosed = await make('닫힌 아이 아래', closed)
    const other = await make('남의 페이지')
    await restrict(closed)

    const seenByMate = await activityScopePageIds(mate.ctx, parent, true)
    assert.ok(seenByMate !== null)
    assert.deepEqual([...seenByMate].sort(), [parent, open].sort())
    // 볼 수 없는 하위의 신호 · 다른 페이지의 신호는 보내지 않는다
    assert.equal(shouldNotify(new Set([closed]), parent, seenByMate), false)
    assert.equal(shouldNotify(new Set([underClosed]), parent, seenByMate), false)
    assert.equal(shouldNotify(new Set([other]), parent, seenByMate), false)
    // 이 페이지 · 볼 수 있는 하위는 보낸다
    assert.equal(shouldNotify(new Set([parent]), parent, seenByMate), true)
    assert.equal(shouldNotify(new Set([open]), parent, seenByMate), true)
    // 같은 접기 묶음에 볼 수 없는 것과 볼 수 있는 것이 섞이면 보낸다(보이는 쪽 때문에)
    assert.equal(shouldNotify(new Set([closed, open]), parent, seenByMate), true)

    // 주인은 닫힌 아이도 본다
    const seenByOwner = await activityScopePageIds(fx.owner.ctx, parent, true)
    assert.ok(seenByOwner !== null && seenByOwner.has(closed) && seenByOwner.has(underClosed))
  })

  test('★ 하위 포함이 꺼져 있으면 하위는 범위 밖 · 볼 수 없는 페이지는 null(구독을 닫는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await make('끈 부모')
    const child = await make('끈 아이', parent)
    const off = await activityScopePageIds(mate.ctx, parent, false)
    assert.deepEqual([...(off ?? [])], [parent])
    assert.equal(shouldNotify(new Set([child]), parent, off), false)

    await restrict(child)
    assert.equal(await activityScopePageIds(mate.ctx, child, false), null, '볼 수 없는 페이지')
    assert.equal(await activityScopePageIds(mate.ctx, randomUUID(), true), null, '없는 페이지')
  })
})

describe('UP-3 접기', () => {
  test('★ 몰려온 신호는 한 번에 — 시계가 울린 뒤의 신호는 새 묶음', async () => {
    const batches: string[][] = []
    const fold = createFold(60, (s) => batches.push([...s].sort()))
    fold.push('a')
    fold.push('b')
    fold.push('a')
    assert.equal(batches.length, 0, '아직 접는 중')
    await sleep(120)
    assert.deepEqual(batches, [['a', 'b']])
    fold.push('c')
    await sleep(120)
    assert.deepEqual(batches, [['a', 'b'], ['c']])
  })

  test('취소하면 보내지 않는다', async () => {
    const batches: string[][] = []
    const fold = createFold(40, (s) => batches.push([...s]))
    fold.push('a')
    fold.cancel()
    await sleep(100)
    assert.deepEqual(batches, [])
  })
})
