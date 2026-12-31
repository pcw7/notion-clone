/**
 * 접근 요청 — 풀페이지 데이터베이스 (RQ-2 · F-06-15 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 RQ-2] · [보강] 접근 요청 ⑩ (b) · [보강 I-1] ①(인라인은 부모의 권한을 상속한다)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 볼 수 없는 풀페이지 데이터베이스를 연 멤버 — 요청 화면의 상태가 서고 요청이 그 데이터베이스 노드로 쓰인다 · 관리자(만든 사람)에게 알림
 *   ② ★ 허락하면 그 멤버가 데이터베이스를 연다(`getDatabase` ok) · 부여가 데이터베이스 노드에 쓰인다 · 데이터베이스에는 "내용 편집"을 줄 수 있고
 *      페이지에는 줄 수 없다 · 인박스 줄은 데이터베이스로 표시된다
 *   ③ ★ 밖의 사람은 데이터베이스에 요청할 수 없다 — 요청 화면도 요청도 없는 페이지와 같다(정본 ⑩ (b))
 *   ④ 요청할 수 없는 것 — 이미 열 수 있다 · 휴지통 · 인라인 데이터베이스 · 다른 종류의 주소(페이지 주소에 데이터베이스 id · 그 반대)
 *   ⑤ 편집 권한 요청 — 볼 수는 있지만 고칠 수 없는 멤버가 데이터베이스에서 · 요청 레벨은 내용 편집 · 메시지
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { createDatabase, createInlineDatabase, getDatabase } from '../database/database.ts'
import { query } from '../db/pool.ts'
import { withReadTransaction } from '../db/tx.ts'
import type { BlockId } from '../ids.ts'
import { listInbox } from '../notification/inbox.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, visitAsOutsider, type Actor } from '../testing/db-fixtures.ts'
import {
  approveAccessRequest,
  editRequestState,
  listAccessRequests,
  noAccessState,
  outsiderNoAccessState,
  requestAccessAsOutsider,
} from './access-request.ts'
import { requestEditAccess, requestPageAccess } from '../testing/access-requests.ts'
import { grantAccess } from './acl.ts'
import { effectiveCaps } from './effective.ts'
import { can } from './levels.ts'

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

// ── 도우미 ────────────────────────────────────────────────────────────

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`

async function office() {
  const ws = await createBareWorkspace('데이터베이스 요청')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  const stranger = async (name = '밖의 사람') => visitAsOutsider(ws, await createUser(name))
  return { ws, boss, person, stranger }
}

/** 풀페이지 데이터베이스 — `privateTop` 이면 만든 사람만 본다. */
async function database(by: Actor, privateTop = true): Promise<string> {
  const made = await createDatabase(by.ctx, { name: unique('표'), privateTop })
  assert.ok(made.ok)
  return made.value.id
}

const requestsOf = async (nodeId: string) =>
  query<{ id: string; requester_id: string; kind: string; requested_level: string | null; status: string; message: string | null }>(
    `SELECT id, requester_id, kind, requested_level, status, message FROM access_request WHERE node_id = $1 ORDER BY created_at, id`,
    [nodeId],
  )

const notified = async (nodeId: string, kind: string) =>
  (await query<{ recipient_id: string }>(`SELECT recipient_id FROM notification WHERE page_id = $1 AND kind = $2 ORDER BY recipient_id`, [nodeId, kind])).map(
    (r) => r.recipient_id,
  )

const directLevel = async (nodeId: string, userId: string) =>
  (
    await query<{ level: string }>(
      `SELECT level FROM acl_entry WHERE node_kind = 'block' AND node_id = $1 AND principal_type = 'user' AND principal_id = $2`,
      [nodeId, userId],
    )
  )[0]?.level ?? null

const capsOf = (who: Actor, nodeId: string) => withReadTransaction((tx) => effectiveCaps(tx, who.ctx, nodeId))

// ── ① ─────────────────────────────────────────────────────────────────

describe('① 멤버의 데이터베이스 요청', () => {
  test('★ 볼 수 없는 풀페이지 데이터베이스 — 요청 화면의 상태 · 요청은 그 데이터베이스 노드로 · 관리자에게 알림 · 다시 눌러도 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    await person('구경꾼')
    const db = await database(boss)

    assert.equal((await getDatabase(asker.ctx, db)).ok, false, '전제 — 볼 수 없다')
    assert.deepEqual(await noAccessState(asker.ctx, db, 'database'), { requested: false })
    assert.deepEqual(await requestPageAccess(asker.ctx, db, '표 링크를 받았어요'), { ok: true, value: { sent: true } })

    const rows = await requestsOf(db)
    assert.equal(rows.length, 1)
    assert.deepEqual(
      [rows[0]?.requester_id, rows[0]?.kind, rows[0]?.requested_level, rows[0]?.status, rows[0]?.message],
      [asker.userId, 'page_access', null, 'pending', '표 링크를 받았어요'],
    )
    assert.deepEqual(await notified(db, 'access_requested'), [boss.userId], '만든 사람만 받아야 한다')
    assert.deepEqual(await noAccessState(asker.ctx, db, 'database'), { requested: true })
    assert.deepEqual(await requestPageAccess(asker.ctx, db), { ok: true, value: { sent: false } })
    assert.equal((await requestsOf(db)).length, 1)
    assert.deepEqual(await notified(db, 'access_requested'), [boss.userId])
    assert.equal((await getDatabase(asker.ctx, db)).ok, false, '요청만으로 열리면 안 된다')
  })

  test('주소의 종류가 다르면 없는 것과 같다 — 페이지 주소에 데이터베이스 id · 데이터베이스 주소에 페이지 id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const db = await database(boss)
    const doc = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText(unique('문서')) })).id

    assert.equal(await noAccessState(asker.ctx, db), null, '페이지 주소가 데이터베이스의 존재를 알렸다')
    assert.equal(await noAccessState(asker.ctx, db, 'page'), null)
    assert.equal(await noAccessState(asker.ctx, doc, 'database'), null, '데이터베이스 주소가 페이지의 존재를 알렸다')
    assert.deepEqual(await noAccessState(asker.ctx, doc), { requested: false }, '전제 — 페이지는 페이지 주소에서 요청한다')
  })
})

// ── ② ─────────────────────────────────────────────────────────────────

describe('② 허락', () => {
  test('★ 허락하면 그 멤버가 데이터베이스를 연다 — 부여는 데이터베이스 노드에 · 알림 · 인박스 줄은 데이터베이스', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const db = await database(boss)
    assert.ok((await requestPageAccess(asker.ctx, db, '봐도 될까요')).ok)
    const id = (await requestsOf(db))[0]?.id as string

    const list = await listAccessRequests(boss.ctx, db)
    assert.ok(list.ok)
    assert.deepEqual(
      list.value.map((r) => [r.id, r.kind, r.requestedLevel, r.message]),
      [[id, 'page_access', null, '봐도 될까요']],
    )
    // 허락할 수 없는 사람은 목록을 받지 못한다
    assert.deepEqual(await listAccessRequests(asker.ctx, db), { ok: false, reason: 'not_found' })

    const line = (await listInbox(boss.ctx)).find((i) => i.pageId === db && i.kind === 'access_requested')
    assert.ok(line, '관리자의 인박스에 요청 줄이 없다')
    assert.equal(line.database, true, '인박스 줄이 데이터베이스로 표시되지 않았다 — 링크가 페이지 주소로 간다')
    assert.equal(line.access?.message, '봐도 될까요')

    assert.deepEqual(await approveAccessRequest(boss.ctx, id, 'view'), { ok: true, value: { granted: true } })
    assert.equal(await directLevel(db, asker.userId), 'view', '부여가 데이터베이스 노드에 쓰이지 않았다')
    const opened = await getDatabase(asker.ctx, db)
    assert.ok(opened.ok, '허락했는데 데이터베이스가 열리지 않는다')
    assert.equal(opened.value.access.canViewAllRows, true)
    assert.equal(await noAccessState(asker.ctx, db, 'database'), null, '이제 열 수 있으면 요청 화면이 아니다')

    const mine = await listInbox(asker.ctx)
    assert.deepEqual(
      mine.map((i) => [i.pageId, i.kind, i.database]),
      [[db, 'access_granted', true]],
    )
  })

  test('데이터베이스에는 "내용 편집"을 줄 수 있고 페이지에는 줄 수 없다(invalid_level — 요청은 대기로 남는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const db = await database(boss)
    const doc = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText(unique('문서')) })).id
    assert.ok((await requestPageAccess(asker.ctx, db)).ok)
    assert.ok((await requestPageAccess(asker.ctx, doc)).ok)
    const dbRequest = (await requestsOf(db))[0]?.id as string
    const pageRequest = (await requestsOf(doc))[0]?.id as string

    assert.deepEqual(await approveAccessRequest(boss.ctx, pageRequest, 'edit_content'), { ok: false, reason: 'invalid_level' })
    assert.equal((await requestsOf(doc))[0]?.status, 'pending')
    assert.deepEqual(await approveAccessRequest(boss.ctx, dbRequest, 'edit_content'), { ok: true, value: { granted: true } })
    assert.equal(await directLevel(db, asker.userId), 'edit_content')
    assert.equal(can(await capsOf(asker, db), 'edit_content'), true)
    assert.equal(can(await capsOf(asker, db), 'edit_structure'), false, '내용 편집이 구조까지 열었다')
  })
})

// ── ③ ─────────────────────────────────────────────────────────────────

describe('③ 밖의 사람은 데이터베이스에 요청할 수 없다', () => {
  test('★ 요청 화면도 요청도 없다 — 없는 페이지와 같은 답 · 아무것도 쓰지 않는다(정본 ⑩ (b))', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, stranger } = await office()
    const outside = await stranger()
    const db = await database(boss)
    const doc = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText(unique('문서')) })).id

    assert.deepEqual(await outsiderNoAccessState(outside.outsider, doc), { requested: false }, '전제 — 페이지에는 요청 화면이 선다')
    assert.equal(await outsiderNoAccessState(outside.outsider, db), null, '밖의 사람에게 데이터베이스의 요청 화면이 섰다')
    assert.deepEqual(await requestAccessAsOutsider(outside.outsider, db), { ok: false, reason: 'not_found' })
    assert.deepEqual(await requestAccessAsOutsider(outside.outsider, randomUUID()), { ok: false, reason: 'not_found' }, '없는 id 와 같은 답이어야 한다')
    assert.equal((await requestsOf(db)).length, 0)
    const written = await query(`SELECT 1 FROM access_request WHERE workspace_id = $1 AND node_id = $2`, [ws, db])
    assert.equal(written.length, 0)
    assert.deepEqual(await notified(db, 'access_requested'), [])
  })
})

// ── ④ ─────────────────────────────────────────────────────────────────

describe('④ 요청할 수 없는 것', () => {
  test('이미 열 수 있다(has_access · 화면은 null) · 휴지통 · 인라인 데이터베이스 · 다른 워크스페이스 · 없는 id — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const asker = await person('요청하는 사람')
    const open = await database(boss, false) // 워크스페이스 최상위 — 멤버 모두가 본다
    const trashed = await database(boss)
    await trashPage(boss.ctx, trashed as BlockId)
    const parent = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText(unique('부모')) })).id
    const inline = await createInlineDatabase(boss.ctx, { parentPageId: parent, name: unique('인라인') })
    assert.ok(inline.ok)
    const elsewhere = await office()
    const foreign = await database(elsewhere.boss)

    assert.deepEqual(await requestPageAccess(asker.ctx, open), { ok: false, reason: 'has_access' })
    assert.equal(await noAccessState(asker.ctx, open, 'database'), null)
    for (const id of [trashed, inline.value.id, foreign, randomUUID()]) {
      assert.deepEqual(await requestPageAccess(asker.ctx, id), { ok: false, reason: 'not_found' }, id)
      assert.equal(await noAccessState(asker.ctx, id, 'database'), null, id)
    }
    // 인라인은 부모 페이지의 권한을 상속한다 — 관리자도 요청의 대상이 아니다
    assert.deepEqual(await requestPageAccess(boss.ctx, inline.value.id), { ok: false, reason: 'not_found' })
    const written = await query(`SELECT 1 FROM access_request WHERE workspace_id = $1`, [ws])
    assert.equal(written.length, 0, '거부했는데 요청이 남았다')
  })

  test('"만들기만"(create)으로 표를 열 수 있는 멤버는 요청할 것이 없다(getDatabase 와 같은 문)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const maker = await person('만들기만')
    const db = await database(boss)
    assert.ok((await grantAccess(boss.ctx, db as BlockId, { type: 'user', id: maker.userId }, 'create')).ok)
    assert.ok((await getDatabase(maker.ctx, db)).ok, '전제 — 표는 열린다')
    assert.deepEqual(await requestPageAccess(maker.ctx, db), { ok: false, reason: 'has_access' })
    assert.equal(await noAccessState(maker.ctx, db, 'database'), null)
  })
})

// ── ⑤ ─────────────────────────────────────────────────────────────────

describe('⑤ 편집 권한 요청 — 데이터베이스', () => {
  test('★ 볼 수는 있지만 고칠 수 없는 멤버 — 요청 레벨은 내용 편집 · 메시지 · 허락하면 고친다 · 볼 수 없는 멤버는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const reader = await person('읽기만')
    const blind = await person('못 보는 사람')
    const db = await database(boss)
    assert.ok((await grantAccess(boss.ctx, db as BlockId, { type: 'user', id: reader.userId }, 'view')).ok)

    assert.deepEqual(await editRequestState(reader.ctx, db), { requested: false })
    assert.equal(await editRequestState(blind.ctx, db), null)
    assert.equal(await editRequestState(boss.ctx, db), null, '관리자는 늘 고칠 수 있다')
    assert.deepEqual(await requestEditAccess(blind.ctx, db), { ok: false, reason: 'not_found' }, '볼 수 없는 사람이 편집 요청으로 존재를 알아냈다')
    assert.deepEqual(await requestEditAccess(reader.ctx, db, '행을 고치고 싶어요'), { ok: true, value: { sent: true } })

    const row = (await requestsOf(db))[0]
    assert.deepEqual([row?.kind, row?.requested_level, row?.message], ['edit_access', 'edit_content', '행을 고치고 싶어요'])
    assert.deepEqual(await notified(db, 'access_requested'), [boss.userId])
    assert.deepEqual(await editRequestState(reader.ctx, db), { requested: true })

    const list = await listAccessRequests(boss.ctx, db)
    assert.ok(list.ok)
    assert.deepEqual(list.value.map((r) => [r.kind, r.requestedLevel]), [['edit_access', 'edit_content']])
    assert.deepEqual(await approveAccessRequest(boss.ctx, row?.id as string, 'edit_content'), { ok: true, value: { granted: true } })
    assert.equal(can(await capsOf(reader, db), 'edit_content'), true)
    assert.equal(await editRequestState(reader.ctx, db), null, '고칠 수 있으면 요청할 것이 없다')
  })
})
