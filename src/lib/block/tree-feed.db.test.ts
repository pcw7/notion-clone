/**
 * 사이드바 트리가 바뀌면 열린 사이드바에 알린다 — ST-1 · F-07-16 · F-05-01 (DB 필요)
 *
 * 정본 §3.7 · [보강 ST-1] · 마이그레이션 0204.
 *
 *   ★ 이름 바꾸기 · 아이콘 · 옮기기 · 휴지통 · 되살리기 · 만들기에서 신호가 온다 — 페이로드는 워크스페이스 id 뿐
 *   ★ 본문 글자(자식 블록) · 페이지 행의 version · 표의 행 · 셀 값에서는 안 온다
 *   ★ 롤백하면 안 온다 · 한 트랜잭션에서 여러 행이 바뀌어도 한 번
 *   ★ 다른 워크스페이스의 신호는 그 워크스페이스의 구독에게만 간다(허브)
 *   ★ 구독이 붙기 전의 틈(`treeChangedSince`)
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(HANDOFF §5). 순수 함수 시험은 DB 없이 돈다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createBareWorkspace, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { openChangeFeed, TREE_CHANNEL, parseCollabSignal, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty, getSchema } from '../database/property.ts'
import { createRow, updateCells } from '../database/row.ts'
import { createPage, renamePage, setPageIcon, titleFromPlainText } from './page.ts'
import { movePage } from './move-page.ts'
import { restorePage, trashPage } from './trash.ts'
import {
  closeTreeFeed,
  dispatchTreeSignal,
  subscribeTree,
  treeChangedSince,
  treeFeedClock,
  treeFeedListenerCount,
  type TreeFeedListener,
} from './tree-feed.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let feed: ChangeFeed | null = null
/** 받은 신호의 워크스페이스 id 들(채널 `workspace_tree`). */
const signals: string[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  feed = await openChangeFeed(
    {
      onSignal: (s: CollabSignal) => {
        if (s.kind === 'tree') signals.push(s.workspaceId)
      },
      onResync: () => undefined,
    },
    { channels: [TREE_CHANNEL] },
  )
})

after(async () => {
  await feed?.close()
  await closeTreeFeed()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const make = async (title: string, parent: string | null = null) =>
  (await createPage(fx.owner.ctx, { parentPageId: parent, title: titleFromPlainText(title) })).id
/** 동작을 하고 그 동안 온 신호를 센다 — 이 워크스페이스의 것만. */
async function signalsDuring(action: () => Promise<unknown>): Promise<number> {
  await sleep(150)
  signals.length = 0
  await action()
  await sleep(300)
  return signals.filter((id) => id === fx.workspaceId).length
}
function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

describe('ST-1 신호', () => {
  test('신호는 워크스페이스 id(uuid) 하나만 받는다 — 아닌 것은 버린다', () => {
    const ws = randomUUID()
    assert.deepEqual(parseCollabSignal(TREE_CHANNEL, ws), { kind: 'tree', workspaceId: ws })
    assert.equal(parseCollabSignal(TREE_CHANNEL, `${ws}:${randomUUID()}`), null)
    assert.equal(parseCollabSignal(TREE_CHANNEL, 'page.renamed'), null)
    assert.equal(parseCollabSignal(TREE_CHANNEL, undefined), null)
  })

  test('★ 만들기 · 이름 바꾸기 · 아이콘 · 옮기기 · 휴지통 · 되살리기에서 신호가 온다 — 페이로드는 워크스페이스 id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    let a = ''
    let b = ''
    assert.ok((await signalsDuring(async () => (a = await make('만들기 신호')))) >= 1, '만들기')
    b = await make('옮길 곳')
    assert.ok((await signalsDuring(() => renamePage(fx.owner.ctx, a, titleFromPlainText('새 이름')))) >= 1, '이름 바꾸기')
    assert.ok((await signalsDuring(() => setPageIcon(fx.owner.ctx, a, { type: 'emoji', emoji: '🔥' }))) >= 1, '아이콘')
    assert.ok((await signalsDuring(() => setPageIcon(fx.owner.ctx, a, null))) >= 1, '아이콘 지우기')
    assert.ok((await signalsDuring(() => movePage(fx.owner.ctx, a, b))) >= 1, '옮기기')
    assert.ok((await signalsDuring(() => trashPage(fx.owner.ctx, a))) >= 1, '휴지통')
    assert.ok((await signalsDuring(() => restorePage(fx.owner.ctx, a))) >= 1, '되살리기')
  })

  test('★ 본문 글자 · 페이지 행의 version · last_edited_at 은 신호를 내지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await make('본문 편집')
    // 본문 블록 하나(자식 문단)를 직접 넣고 · 글자를 바꾸고 · 페이지 행의 version 을 올린다 — 본문 편집이 하는 일이다
    const child = randomUUID()
    const base = await signalsDuring(() =>
      query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, created_at, last_edited_at)
         SELECT $1, workspace_id, 'paragraph', 'block', id, 'a0', ancestor_path || id, perm_scope_id, '{"title":[]}'::jsonb, now(), now()
           FROM block WHERE id = $2`,
        [child, page],
      ),
    )
    assert.equal(base, 0, '본문 블록을 만들어도 신호는 없다(사이드바에 없는 블록)')
    const typed = await signalsDuring(async () => {
      await query(`UPDATE block SET properties = '{"title":[{"type":"text","text":{"content":"가나다"}}]}'::jsonb WHERE id = $1`, [child])
      await query(`UPDATE block SET version = version + 1, last_edited_at = now() WHERE id = $1`, [page])
    })
    assert.equal(typed, 0, '본문 글자 · version · last_edited_at')
    const removed = await signalsDuring(() => query(`DELETE FROM block WHERE id = $1`, [child]))
    assert.equal(removed, 0, '본문 블록을 지워도 신호는 없다')
  })

  test('★ 표의 행 · 셀 값에서는 신호가 없다 — 데이터베이스를 만들 때 · 이름을 바꿀 때는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    let db!: { readonly id: string; readonly dataSourceId: string }
    assert.ok((await signalsDuring(async () => (db = unwrap(await createDatabase(fx.owner.ctx, { name: 'ST-1 표' }))))) >= 1, '데이터베이스 만들기')
    const ds = db.dataSourceId
    unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
    const memo = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.name === '메모')!.id
    let row = ''
    const created = await signalsDuring(async () => (row = unwrap(await createRow(fx.owner.ctx, ds, { cells: [] })).id))
    assert.equal(created, 0, '행 만들기')
    const edited = await signalsDuring(() =>
      updateCells(fx.owner.ctx, row, { cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('값')] } }] }),
    )
    assert.equal(edited, 0, '셀 값')
    const setTitle = (id: string) =>
      query(`UPDATE block SET properties = jsonb_set(properties, '{title}', '[{"type":"text","text":{"content":"바뀐 이름"}}]') WHERE id = $1`, [id])
    assert.equal(await signalsDuring(() => setTitle(row)), 0, '행의 제목 — 행은 사이드바에 없다')
    assert.ok((await signalsDuring(() => setTitle(db.id))) >= 1, '데이터베이스 이름')
    assert.ok(
      (await signalsDuring(() => query(`UPDATE database SET icon = '{"type":"emoji","emoji":"🔥"}'::jsonb WHERE id = $1`, [db.id]))) >= 1,
      '데이터베이스 아이콘(database.icon)',
    )
  })

  test('★ 롤백하면 안 온다 · 한 트랜잭션에서 여러 행이 바뀌어도 한 번이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const p1 = await make('몰기 1')
    const p2 = await make('몰기 2')
    const p3 = await make('몰기 3')
    const rolled = await signalsDuring(() =>
      assert.rejects(
        withTransaction(async (tx) => {
          await tx.query(`UPDATE block SET properties = jsonb_set(properties, '{title}', '[]') WHERE id = $1`, [p1])
          throw new Error('되돌린다')
        }),
      ),
    )
    assert.equal(rolled, 0, '롤백')
    const once = await signalsDuring(() =>
      withTransaction(async (tx) => {
        for (const id of [p1, p2, p3]) await tx.query(`UPDATE block SET properties = jsonb_set(properties, '{title}', '[]') WHERE id = $1`, [id])
        await tx.query(`UPDATE block SET properties = jsonb_set(properties, '{title}', '[]'), format = format || '{"page_icon":{"type":"emoji","emoji":"🔥"}}' WHERE id = ANY($1::uuid[])`, [[p1, p2, p3]])
      }),
    )
    assert.equal(once, 1, '여러 문장 · 여러 행이어도 커밋 한 번에 신호 하나')
  })
})

describe('ST-1 허브', () => {
  test('★ 그 워크스페이스의 구독에게만 간다 · 끊으면 더 받지 않는다 · 닫으면 구독이 비워진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const other = await createBareWorkspace('ST-1 다른 워크스페이스')
    const stranger = await joinAs(other, await createUser('다른 사람'), 'owner')
    const got = { mine: 0, other: 0 }
    const listener = (workspaceId: string, userId: string, key: 'mine' | 'other'): TreeFeedListener => ({
      workspaceId,
      userId,
      onChanged: () => void (got[key] += 1),
      onAccess: () => undefined,
      onSession: () => undefined,
    })
    const offMine = await subscribeTree(listener(fx.workspaceId, fx.owner.userId, 'mine'))
    const offOther = await subscribeTree(listener(other, stranger.userId, 'other'))
    assert.equal(treeFeedListenerCount(), 2)

    await make('허브 신호')
    await sleep(300)
    assert.ok(got.mine >= 1, '내 워크스페이스의 구독')
    assert.equal(got.other, 0, '다른 워크스페이스의 구독에는 가지 않는다')

    offMine()
    const before = got.mine
    await make('끊은 뒤')
    await sleep(300)
    assert.equal(got.mine, before, '끊은 뒤에는 받지 않는다')
    offOther()
    assert.equal(treeFeedListenerCount(), 0)
    await closeTreeFeed()
  })

  test('dispatch — 트리는 그 워크스페이스 · 권한은 onAccess · 세션은 그 사용자', () => {
    const ws = randomUUID()
    const user = randomUUID()
    const calls: string[] = []
    const l: TreeFeedListener = {
      workspaceId: ws,
      userId: user,
      onChanged: () => calls.push('changed'),
      onAccess: () => calls.push('access'),
      onSession: () => calls.push('session'),
    }
    dispatchTreeSignal({ kind: 'tree', workspaceId: ws }, [l])
    dispatchTreeSignal({ kind: 'tree', workspaceId: randomUUID() }, [l])
    dispatchTreeSignal({ kind: 'access', workspaceId: ws }, [l])
    dispatchTreeSignal({ kind: 'session', userId: user }, [l])
    dispatchTreeSignal({ kind: 'session', userId: randomUUID() }, [l])
    dispatchTreeSignal({ kind: 'rows', dataSourceId: randomUUID() }, [l])
    assert.deepEqual(calls, ['changed', 'access', 'session'])
  })

  test('★ 구독이 붙기 전의 틈 — 듣기 전이면 바뀐 것으로 · 듣는 중이면 신호를 받은 시각으로 판정한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await closeTreeFeed()
    assert.equal(treeChangedSince(fx.workspaceId, treeFeedClock()), true, '듣고 있지 않으면 모른다 — 바뀐 것으로')
    const off = await subscribeTree({ workspaceId: fx.workspaceId, userId: fx.owner.userId, onChanged: () => undefined, onAccess: () => undefined, onSession: () => undefined })
    await sleep(50)
    const renderedAt = treeFeedClock()
    await sleep(20)
    assert.equal(treeChangedSince(fx.workspaceId, renderedAt), false, '그 뒤에 신호가 없었다')
    await make('틈 신호')
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, renderedAt), true, '읽은 뒤에 바뀌었다')
    assert.equal(treeChangedSince(fx.workspaceId, treeFeedClock()), false, '그 뒤에 읽은 것은 낡지 않았다')
    off()
    await closeTreeFeed()
  })
})

describe('ST-3 teamspace 신호 (마이그레이션 0205)', () => {
  const newTeamspace = async (name: string): Promise<string> => {
    const id = randomUUID()
    await query(`INSERT INTO teamspace (id, workspace_id, name, visibility) VALUES ($1, $2, $3, 'open')`, [id, fx.workspaceId, name])
    return id
  }

  test('★ 만들기 · 이름 · 아이콘 · 가시성 · 보관 · 되살리기 · 지우기에서 신호가 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    let id = ''
    assert.ok((await signalsDuring(async () => (id = await newTeamspace('ST-3 팀')))) >= 1, '만들기')
    assert.ok((await signalsDuring(() => query(`UPDATE teamspace SET name = 'ST-3 새 이름' WHERE id = $1`, [id]))) >= 1, '이름')
    assert.ok((await signalsDuring(() => query(`UPDATE teamspace SET icon = '🚀' WHERE id = $1`, [id]))) >= 1, '아이콘')
    assert.ok((await signalsDuring(() => query(`UPDATE teamspace SET visibility = 'closed' WHERE id = $1`, [id]))) >= 1, '가시성')
    assert.ok((await signalsDuring(() => query(`UPDATE teamspace SET archived_at = now() WHERE id = $1`, [id]))) >= 1, '보관')
    assert.ok((await signalsDuring(() => query(`UPDATE teamspace SET archived_at = NULL WHERE id = $1`, [id]))) >= 1, '되살리기')
    assert.ok((await signalsDuring(() => query(`DELETE FROM teamspace WHERE id = $1`, [id]))) >= 1, '지우기')
  })

  test('★ 설명 · 설정(초대 규칙 · 기본 여부)처럼 사이드바에 안 보이는 칸은 신호가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const id = await newTeamspace('ST-3 조용한 팀')
    assert.equal(await signalsDuring(() => query(`UPDATE teamspace SET who_can_invite = 'owners' WHERE id = $1`, [id])), 0, '초대 규칙')
    assert.equal(await signalsDuring(() => query(`UPDATE teamspace SET is_default = true WHERE id = $1`, [id])), 0, '기본 여부')
    assert.equal(await signalsDuring(() => query(`UPDATE teamspace SET name = name WHERE id = $1`, [id])), 0, '같은 값')
  })

  test('★ 롤백하면 안 온다 · 한 트랜잭션에서 여러 번 바뀌어도 한 번이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const id = await newTeamspace('ST-3 몰기')
    const rolled = await signalsDuring(() =>
      assert.rejects(
        withTransaction(async (tx) => {
          await tx.query(`UPDATE teamspace SET name = '되돌릴 이름' WHERE id = $1`, [id])
          throw new Error('되돌린다')
        }),
      ),
    )
    assert.equal(rolled, 0, '롤백')
    const once = await signalsDuring(() =>
      withTransaction(async (tx) => {
        await tx.query(`UPDATE teamspace SET name = '하나' WHERE id = $1`, [id])
        await tx.query(`UPDATE teamspace SET icon = '🔥' WHERE id = $1`, [id])
        await tx.query(`UPDATE teamspace SET name = '둘' WHERE id = $1`, [id])
      }),
    )
    assert.equal(once, 1, '여러 문장이어도 커밋 한 번에 신호 하나')
  })

  test('★ 멤버십은 기존 collab_access 신호가 허브의 onAccess 로 간다 — 새 신호를 더하지 않았다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const id = await newTeamspace('ST-3 멤버십')
    let access = 0
    let tree = 0
    const off = await subscribeTree({
      workspaceId: fx.workspaceId,
      userId: fx.owner.userId,
      onChanged: () => void (tree += 1),
      onAccess: () => void (access += 1),
      onSession: () => undefined,
    })
    await sleep(150)
    access = 0
    tree = 0
    await query(`INSERT INTO teamspace_member (teamspace_id, principal_type, principal_id, role) VALUES ($1, 'user', $2, 'member')`, [id, fx.owner.userId])
    await sleep(300)
    assert.ok(access >= 1, '들어가기 — onAccess')
    assert.equal(tree, 0, '멤버십 자체는 workspace_tree 를 내지 않는다')
    access = 0
    await query(`UPDATE teamspace_member SET removed_at = now() WHERE teamspace_id = $1`, [id])
    await sleep(300)
    assert.ok(access >= 1, '나가기 · 빼기 — onAccess')
    off()
    await closeTreeFeed()
  })
})
