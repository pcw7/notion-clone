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
 *   ★ [TN-1 · 0209] 사이드바가 읽는 칸마다 신호가 온다 · 한 행을 고친 연결에서 큰 문장을 고쳐도 트리거가 느려지지 않는다
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(HANDOFF §5). 순수 함수 시험은 DB 없이 돈다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createBareWorkspace, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { openChangeFeed, TREE_CHANNEL, parseCollabSignal, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'
import { query } from '../db/pool.ts'
import { withRolledBackTransaction, withTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, updateCells } from '../database/row.ts'
import { createPage, renamePage, setPageIcon, titleFromPlainText } from './page.ts'
import { movePage } from './move-page.ts'
import { restorePage, trashPage } from './trash.ts'
import type { BlockId } from '../ids.ts'
import { answerTreePoll, closeTreeFeed, ensureTreeFeed, recordTreeSignal, treeChangedSince, treeFeedClock } from './tree-feed.ts'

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
const make = async (title: string, parent: BlockId | null = null) =>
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
    let a!: BlockId
    assert.ok((await signalsDuring(async () => (a = await make('만들기 신호')))) >= 1, '만들기')
    const b = await make('옮길 곳')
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

  test('★ [TN-1] 사이드바가 읽는 칸이면 하나만 바뀌어도 신호가 온다 · 보이던 행이 표의 행이 되어도 온다 · 같은 값이면 안 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await make('칸마다')
    const child = await make('칸마다 아래', top)
    const set = (id: string, what: string, params: unknown[] = []) => signalsDuring(() => query(`UPDATE block SET ${what} WHERE id = $1`, [id, ...params]))
    assert.equal(await set(child, `order_key = order_key, ancestor_path = ancestor_path, properties = properties`), 0, '같은 값')
    assert.equal(await set(child, `order_key = order_key || 'V'`), 1, 'order_key')
    assert.equal(await set(child, `ancestor_path = $2::uuid[] || ancestor_path`, [[randomUUID()]]), 1, 'ancestor_path')
    assert.equal(await set(child, `perm_scope_id = id`), 1, 'perm_scope_id')
    assert.equal(await set(top, `owner_user_id = $2`, [fx.owner.userId]), 1, 'owner_user_id')
    assert.equal(await set(child, `lifecycle = 'trashed', trashed_at = now(), trash_root_id = id`), 1, 'lifecycle')
    assert.equal(await set(child, `trashed_at = trashed_at - interval '1 day'`), 1, 'trashed_at')
    assert.equal(await set(child, `purge_after = now() + interval '3 days'`), 1, 'purge_after')
    assert.equal(await set(child, `format = format || '{"page_small_text": true}'`), 0, '아이콘이 아닌 format')
    assert.equal(await set(child, `properties = properties || '{"other": 1}'`), 0, '제목이 아닌 properties')
    // 사이드바에서 사라지는 쪽(차집합의 다른 방향) — 되돌릴 일이 없는 일회용 행이다
    assert.equal(await set(child, `parent_type = 'data_source'`), 1, '페이지 → 표의 행')
    assert.equal(await set(child, `order_key = order_key || 'V'`), 0, '표의 행이 된 뒤')
  })

  test('★ [TN-1] 한 행을 고친 연결에서 3,000행을 한 문장으로 고쳐도 트리거가 문장의 몫만큼만 쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await make('큰 서브트리')
    const spent = await withRolledBackTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, created_at, last_edited_at)
         SELECT gen_random_uuid(), b.workspace_id, 'paragraph', 'block', b.id, 'a' || lpad(n::text, 6, '0') || 'V', b.ancestor_path || b.id, b.perm_scope_id, '{"title":[]}'::jsonb, now(), now()
           FROM block b CROSS JOIN generate_series(1, 3000) AS n WHERE b.id = $1`,
        [page],
      )
      // 옮기기의 차례 — 옮긴 것 한 행이 먼저(여기서 함수의 계획이 굳는다), 그 아래 전부가 한 문장으로
      await tx.query(`UPDATE block SET order_key = order_key || 'V' WHERE id = $1`, [page])
      const [plan] = await tx.query<{ 'QUERY PLAN': { Triggers: { 'Trigger Name': string; Time: number }[] }[] }>(
        `EXPLAIN (ANALYZE, FORMAT JSON) UPDATE block SET ancestor_path = $2::uuid[] || ancestor_path WHERE parent_id = $1`,
        [page, [randomUUID()]],
      )
      return plan!['QUERY PLAN'][0]!.Triggers.find((x) => x['Trigger Name'] === 'tg_block_tree_notify_update')!.Time
    })
    assert.ok(spent < 250, `트리거 ${spent}ms`)
  })
})

describe('ST-1 허브 — 묻기의 판정 (FX-15)', () => {
  test('★ 신호는 그 워크스페이스의 시각으로만 남는다 · 접근은 그 워크스페이스 · 세션은 그 사용자만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await closeTreeFeed()
    await ensureTreeFeed()
    await sleep(30)
    const other = await createBareWorkspace('ST-1 다른 워크스페이스')
    const stranger = await joinAs(other, await createUser('다른 사람'), 'owner')
    const since = treeFeedClock()
    await sleep(20)
    await make('허브 신호')
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, since), true, '내 워크스페이스')
    assert.equal(treeChangedSince(other, stranger.userId, since), false, '다른 워크스페이스는 그대로')
    // 만들기는 접근 신호(collab_access)도 낸다 — 트리 신호만 내는 이름 바꾸기로 트리 시각 자체를 본다
    const p = await make('이름 바꿀 것')
    await sleep(300)
    const beforeRename = treeFeedClock()
    await sleep(20)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, beforeRename), false, '이름을 바꾸기 전 — 그대로')
    await renamePage(fx.owner.ctx, p, titleFromPlainText('바꾼 이름'))
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, beforeRename), true, '이름 바꾸기(트리 신호만)')

    // 접근 신호(`collab_access` ws:) — 그 워크스페이스의 사람 모두 · 세션 신호(user:) — 그 사용자만
    const base = treeFeedClock()
    await sleep(5)
    recordTreeSignal({ kind: 'access', workspaceId: other }, treeFeedClock())
    assert.equal(treeChangedSince(other, stranger.userId, base), true, '접근이 바뀐 워크스페이스')
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, base), false, '다른 워크스페이스는 접근이 안 바뀌었다')
    const u = randomUUID()
    recordTreeSignal({ kind: 'session', userId: u }, treeFeedClock())
    assert.equal(treeChangedSince(fx.workspaceId, u, base), true, '세션이 바뀐 그 사용자')
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, base), false, '다른 사용자는 그대로')
    await closeTreeFeed()
  })

  test('★ 롤백하면 시각이 움직이지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await closeTreeFeed()
    await ensureTreeFeed()
    await sleep(30)
    const p = await make('롤백 전')
    await sleep(300)
    const since = treeFeedClock()
    await sleep(20)
    await assert.rejects(
      withTransaction(async (tx) => {
        await tx.query(`UPDATE block SET properties = jsonb_set(properties, '{title}', '[]') WHERE id = $1`, [p])
        throw new Error('되돌린다')
      }),
    )
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, since), false)
    await closeTreeFeed()
  })

  test('★ 듣기 전의 since 는 바뀐 것으로 · 듣는 중이면 신호를 받은 시각으로 판정한다 · 답의 at 이 다음 since 다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await closeTreeFeed()
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, treeFeedClock()), true, '듣고 있지 않으면 모른다 — 바뀐 것으로')
    const startedBefore = treeFeedClock()
    const first = await answerTreePoll(fx.workspaceId, fx.owner.userId, startedBefore - 1000)
    assert.equal(first.changed, true, '허브가 시작되기 전의 since')
    assert.equal((await answerTreePoll(fx.workspaceId, fx.owner.userId, null)).changed, true, 'since 가 없으면 바뀐 것으로')
    await sleep(50)
    const quiet = await answerTreePoll(fx.workspaceId, fx.owner.userId, first.at)
    assert.equal(quiet.changed, false, '그 뒤에 신호가 없었다')
    await make('틈 신호')
    await sleep(300)
    const loud = await answerTreePoll(fx.workspaceId, fx.owner.userId, quiet.at)
    assert.equal(loud.changed, true, '읽은 뒤에 바뀌었다')
    assert.equal((await answerTreePoll(fx.workspaceId, fx.owner.userId, loud.at)).changed, false, '그 뒤에 읽은 것은 낡지 않았다')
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
    // 접근 신호는 허브가 접근 시각으로 남긴다 — 묻기가 "바뀌었다"로 답한다. 트리 신호(`signals`)는 멤버십 자체로 오지 않는다
    await closeTreeFeed()
    await ensureTreeFeed()
    await sleep(150)
    signals.length = 0
    let since = treeFeedClock()
    await sleep(10)
    await query(`INSERT INTO teamspace_member (teamspace_id, principal_type, principal_id, role) VALUES ($1, 'user', $2, 'member')`, [id, fx.owner.userId])
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, since), true, '들어가기 — 접근 신호')
    assert.equal(signals.filter((w) => w === fx.workspaceId).length, 0, '멤버십 자체는 workspace_tree 를 내지 않는다')
    since = treeFeedClock()
    await sleep(10)
    await query(`UPDATE teamspace_member SET removed_at = now() WHERE teamspace_id = $1`, [id])
    await sleep(300)
    assert.equal(treeChangedSince(fx.workspaceId, fx.owner.userId, since), true, '나가기 · 빼기 — 접근 신호')
    await closeTreeFeed()
  })
})
