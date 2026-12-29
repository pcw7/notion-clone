/**
 * 본문 안의 데이터베이스 — 펼친 표 ↔ 링크 한 줄 (TI-1 · F-04-14 · DB)
 *
 * 세 모양 — A 최상위(`is_inline = false` · 본문에 없다) · B 펼친 표(본문 · `is_inline = true`) · C 링크 한 줄(본문 · `is_inline = false` — 하위 페이지처럼 이름 줄만).
 * 바꾸는 것은 `database.is_inline` 한 칸이다. 같은 `database_ref` 이고 모양은 그 열이 정한다 — 행 · 뷰 · 경로 · 권한 · Y.Doc 은 하나도 바뀌지 않는다.
 *
 *   ① ★ 바꾸기 — 같은 값이면 쓰지 않는다(version 그대로) · 바뀌면 version 을 올린다 · 행 · 뷰 · 경로 · 권한 스코프 · 본문 스냅샷 · Y.Doc 의 로그가 그대로다
 *   ② ★ 누가 · 어느 것 — 구조를 고칠 수 있는 사람만(forbidden · not_found) · 잠기면 locked · 최상위는 not_in_page · 연결된 데이터베이스는 linked_only ·
 *      잘못된 값은 invalid_inline · 두 사람이 동시에 눌러도 한쪽으로 닫힌다(마지막 값 · version 은 실제로 바뀐 만큼만)
 *   ③ ★ 만들기 · 이름 맵 · 따라가는 것 — 처음부터 링크 한 줄로 만들기(`inline: false` · 연결된 데이터베이스와는 linked_only) · 본문 읽기의 이름 맵이 모양을 싣는다
 *      (볼 수 없는 것은 열쇠가 없다 = 모른다) · 데이터베이스 복제 · 페이지 복제가 원본의 모양을 물려받는다 · 휴지통에서 되살려도 그대로
 *   ④ ★ 공개 읽기 — 링크 한 줄은 이름 줄만(표를 읽지 않는다) · 펼친 표는 지금 그대로 · 열 수 있는 조건은 같다
 *   ⑤ ★ 접근 요청 — 링크 한 줄은 부모 페이지의 권한을 상속한다(자기 ACL 이 없다) — `is_inline = false` 라도 풀페이지로 취급하지 않는다
 *
 * 반사실: `setDatabaseInline` 이 잠금을 보지 않으면 ② 의 locked 가, 권한을 `edit_content` 로 낮추면 ② 의 forbidden 이, 최상위 · 연결된 그릇의 거절을 빼면 ② 의 not_in_page ·
 * linked_only 가, 같은 값에도 쓰면 ① 의 version 이, 복제가 `is_inline` 을 `parent_type` 으로 정하면(원본의 모양을 버리면) ③ 의 복제가, 이름 맵이 모양을 싣지 않으면 ③ 의
 * 이름 맵이, 공개 읽기가 링크 한 줄의 표도 읽으면 ④ 가, `liveNode` 가 `is_inline = false` 만 보면 ⑤ 가 떨어진다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query, queryOne } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { duplicatePage } from '../block/duplicate.ts'
import { loadPageBody, loadPageRefLabels } from '../block/save-page-body.ts'
import { restorePage, trashPage } from '../block/trash.ts'
import { publishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { liveNode } from '../permissions/access-request.ts'
import { withReadTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase, createInlineDatabase, getDatabase, setDatabaseInline } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { getSchema } from './property-schema.ts'
import { createRow } from './row.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const hostPage = async (title: string, options: { privateTop?: boolean } = {}): Promise<string> =>
  (await createPage(fx.owner.ctx, { title: titleFromPlainText(title), ...options })).id as string

/** 저장된 그대로 — 열 값 · 블록의 version · 자리(부모 · 순서 · 경로 · 권한 스코프). */
async function stored(databaseId: string) {
  const row = await queryOne<{ inline: boolean; version: string; parent_type: string; parent_id: string; order_key: string; ancestor_path: string[]; perm_scope_id: string }>(
    `SELECT d.is_inline AS inline, b.version, b.parent_type, b.parent_id, b.order_key, b.ancestor_path, b.perm_scope_id
       FROM database d JOIN block b ON b.id = d.id WHERE d.id = $1`,
    [databaseId],
  )
  return { inline: row.inline, version: BigInt(row.version), place: [row.parent_type, row.parent_id, row.order_key, row.ancestor_path, row.perm_scope_id] as const }
}

/** 바뀌면 안 되는 것 한 벌 — 행(id · 값) · 뷰(이름 · 종류 · 필터 · 정렬) · 소스 · Y.Doc 의 로그 길이 · 본문 스냅샷. */
async function untouched(databaseId: string, dataSourceId: string, hostId: string) {
  const rows = await query<{ id: string; properties: unknown }>(
    `SELECT id, properties FROM block WHERE parent_type = 'data_source' AND parent_id = $1 ORDER BY id`,
    [dataSourceId],
  )
  const views = await query<{ id: string; name: string | null; type: string; filter: unknown; sorts: unknown }>(
    `SELECT id, name, type::text AS type, filter, sorts FROM view WHERE database_id = $1 ORDER BY id`,
    [databaseId],
  )
  const sources = await query<{ id: string; name: string }>(`SELECT id, name FROM data_source WHERE owner_database_id = $1 ORDER BY id`, [databaseId])
  const log = Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [hostId])).n)
  const body = await loadPageBody(fx.owner.ctx, hostId as never)
  return { rows, views, sources, log, body: JSON.stringify(body?.doc) }
}

async function tableWithRows(host: string, name: string) {
  const db = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name }))
  const titleId = unwrap(await getSchema(fx.owner.ctx, db.dataSourceId)).properties.find((p) => p.type === 'title')!.id
  for (const title of ['첫 행', '둘째 행']) {
    unwrap(await createRow(fx.owner.ctx, db.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] }))
  }
  return db
}

describe('① 바꾸기', () => {
  test('★ 같은 값이면 쓰지 않는다 · 바뀌면 version 을 올린다 · 행 · 뷰 · 경로 · 권한 · 본문 · Y.Doc 은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('모양 호스트')
    const db = await tableWithRows(host, '모양 표')
    const fresh = await stored(db.id)
    assert.equal(fresh.inline, true, '만들 때는 펼친 표')
    const before = await untouched(db.id, db.dataSourceId, host)
    assert.equal(before.rows.length, 2)
    assert.ok(before.views.length >= 1)

    // 같은 값 — 쓰지 않는다
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, db.id, true)), true)
    assert.equal((await stored(db.id)).version, fresh.version, '같은 값에는 version 이 그대로')

    // 링크 한 줄로
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, db.id, false)), false)
    const line = await stored(db.id)
    assert.equal(line.inline, false)
    assert.equal(line.version, fresh.version + 1n, '바뀌면 블록의 version 을 올린다')
    assert.deepEqual(line.place, fresh.place, '부모 · 순서 · 경로 · 권한 스코프가 그대로')
    assert.deepEqual(await untouched(db.id, db.dataSourceId, host), before, '행 · 뷰 · 소스 · 본문 · Y.Doc 의 로그가 그대로')
    assert.equal(unwrap(await getDatabase(fx.owner.ctx, db.id)).isInline, false)

    // 다시 같은 값
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, db.id, false)), false)
    assert.equal((await stored(db.id)).version, line.version)

    // 펼친 표로 되돌린다 — 그대로 돌아온다
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, db.id, true)), true)
    const back = await stored(db.id)
    assert.equal(back.inline, true)
    assert.equal(back.version, line.version + 1n)
    assert.deepEqual(await untouched(db.id, db.dataSourceId, host), before)
    assert.equal(unwrap(await getDatabase(fx.owner.ctx, db.id)).isInline, true)
  })

  test('그릇 하나의 설정이다 — 같은 본문의 다른 표는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('두 표 호스트')
    const a = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '앞 표' }))
    const b = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '뒤 표' }))
    unwrap(await setDatabaseInline(fx.owner.ctx, a.id, false))
    assert.equal((await stored(a.id)).inline, false)
    assert.equal((await stored(b.id)).inline, true)
  })
})

describe('② 누가 · 어느 것 · 동시에', () => {
  test('★ 구조를 고칠 수 있는 사람만 · 잠기면 locked · 잘못된 값 · 페이지는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('권한 호스트', { privateTop: true })
    const db = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '권한 표' }))
    const reader = await joinAs(fx.workspaceId, await createUser('모양 보기만'), 'member')
    const commenter = await joinAs(fx.workspaceId, await createUser('모양 댓글만 다는 사람'), 'member')
    const stranger = await joinAs(fx.workspaceId, await createUser('모양 못 보는 사람'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, host, { type: 'user', id: reader.userId }, 'view')).ok)
    assert.ok((await grantAccess(fx.owner.ctx, host, { type: 'user', id: commenter.userId }, 'comment')).ok)

    assert.deepEqual(await setDatabaseInline(reader.ctx, db.id, false), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await setDatabaseInline(commenter.ctx, db.id, false), { ok: false, reason: 'forbidden' }, '댓글 권한은 구조가 아니다')
    assert.deepEqual(await setDatabaseInline(stranger.ctx, db.id, false), { ok: false, reason: 'not_found' })
    assert.equal((await stored(db.id)).inline, true, '거부된 것은 아무것도 쓰지 않는다')

    // 값의 모양 — true · false 만
    for (const bad of ['false', 0, 1, null, undefined, {}, []]) {
      assert.deepEqual(await setDatabaseInline(fx.owner.ctx, db.id, bad), { ok: false, reason: 'invalid_inline' }, JSON.stringify(bad) ?? 'undefined')
    }

    // 잠기면 거부 — 구조 잠금이 막는다(새 판정을 만들지 않았다)
    unwrap(await setDatabaseLock(fx.owner.ctx, db.id, true))
    assert.deepEqual(await setDatabaseInline(fx.owner.ctx, db.id, false), { ok: false, reason: 'locked' })
    assert.equal((await stored(db.id)).inline, true)
    unwrap(await setDatabaseLock(fx.owner.ctx, db.id, false))
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, db.id, false)), false)

    // 페이지는 이 명령의 대상이 아니다
    assert.deepEqual(await setDatabaseInline(fx.owner.ctx, host, false), { ok: false, reason: 'not_found' })
  })

  test('★ 최상위는 not_in_page · 연결된 데이터베이스는 linked_only — 아무것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = unwrap(await createDatabase(fx.owner.ctx, { name: '최상위 표' }))
    const topBefore = await stored(top.id)
    assert.equal(topBefore.inline, false)
    assert.deepEqual(await setDatabaseInline(fx.owner.ctx, top.id, true), { ok: false, reason: 'not_in_page' })
    assert.deepEqual(await setDatabaseInline(fx.owner.ctx, top.id, false), { ok: false, reason: 'not_in_page' }, '같은 값이어도 본문에 설 자리가 없다')
    assert.deepEqual(await stored(top.id), topBefore)

    const host = await hostPage('연결 호스트')
    const linked = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, linkedDataSourceId: top.dataSourceId }))
    const linkedBefore = await stored(linked.id)
    assert.deepEqual(await setDatabaseInline(fx.owner.ctx, linked.id, false), { ok: false, reason: 'linked_only' })
    assert.deepEqual(await stored(linked.id), linkedBefore)

    // 처음부터 링크 한 줄 + 연결 — 같은 거절이고 아무것도 만들지 않는다
    const countUnder = async () => Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE parent_id = $1 AND type = 'database'`, [host])).n)
    const before = await countUnder()
    assert.deepEqual(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, linkedDataSourceId: top.dataSourceId, inline: false }), { ok: false, reason: 'linked_only' })
    assert.equal(await countUnder(), before)
  })

  test('★ 두 사람이 동시에 — 한쪽으로 닫힌다 · version 은 실제로 바뀐 만큼만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('동시 호스트', { privateTop: true })
    const db = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '동시 표' }))
    const mate = await joinAs(fx.workspaceId, await createUser('모양 동시 사람'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, host, { type: 'user', id: mate.userId }, 'full_access')).ok)

    // 같은 값 둘 — 한 번만 쓴다
    const start = await stored(db.id)
    const same = await Promise.all([setDatabaseInline(fx.owner.ctx, db.id, false), setDatabaseInline(mate.ctx, db.id, false)])
    assert.deepEqual(same.map((r) => r.ok), [true, true])
    const afterSame = await stored(db.id)
    assert.equal(afterSame.inline, false)
    assert.equal(afterSame.version, start.version + 1n, '같은 값 둘은 한 번만 쓴다')

    // 반대 값 — 줄을 서서 차례로(마지막이 이긴다 · 쓴 횟수만큼 version)
    const opposite = await Promise.all([setDatabaseInline(fx.owner.ctx, db.id, true), setDatabaseInline(mate.ctx, db.id, false)])
    assert.deepEqual(opposite.map((r) => r.ok), [true, true])
    const end = await stored(db.id)
    // 시작은 링크 한 줄(false) — (참 → 거짓) 순이면 둘 다 쓴다(+2 · 끝은 false) · (거짓 → 참) 순이면 앞은 같은 값이라 쓰지 않는다(+1 · 끝은 true)
    assert.equal(end.version, afterSame.version + (end.inline ? 1n : 2n), '차례로 쓴다 — 같은 값은 쓰지 않는다')
  })
})

describe('③ 만들기 · 이름 맵 · 따라가는 것', () => {
  test('★ 처음부터 링크 한 줄로 만든다 — 본문에는 참조 · 열은 false · 소스 · 뷰는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('링크 만들기 호스트')
    const made = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '링크 표', inline: false }))
    assert.equal(made.isInline, false)
    assert.equal((await stored(made.id)).inline, false)
    const detail = unwrap(await getDatabase(fx.owner.ctx, made.id))
    assert.equal(detail.isInline, false)
    assert.ok(detail.dataSources.some((s) => s.owned), '소유한 소스가 있다 — 풀페이지가 될 수 있는 그릇')
    const body = await loadPageBody(fx.owner.ctx, host as never)
    assert.ok(body?.doc.blocks.some((b) => b.type === 'database' && b.id === made.id), '본문에 참조')
    // 되돌릴 수 있다
    assert.equal(unwrap(await setDatabaseInline(fx.owner.ctx, made.id, true)), true)
  })

  test('★ 본문의 이름 맵이 모양을 싣는다 — 볼 수 없는 데이터베이스는 열쇠가 없다(모른다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('이름 맵 호스트')
    const open = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '펼친 표' }))
    const line = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '링크 줄', inline: false }))
    const secret = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '비밀 표' }))
    const other = await joinAs(fx.workspaceId, await createUser('이름 맵 보는 사람'), 'member')
    assert.equal((await stopInheriting(fx.owner.ctx, secret.id)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, secret.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, secret.id, { type: 'workspace_everyone', id: null })).ok, true)

    const mine = await loadPageRefLabels(fx.owner.ctx, host as never)
    assert.deepEqual(mine?.inline, { [open.id]: true, [line.id]: false, [secret.id]: true })
    const theirs = await loadPageRefLabels(other.ctx, host as never)
    assert.deepEqual(theirs?.inline, { [open.id]: true, [line.id]: false }, '볼 수 없는 표의 모양은 알려 주지 않는다')
    assert.equal(theirs?.titles[secret.id], null)
    assert.equal(Object.hasOwn(theirs?.inline ?? {}, secret.id), false)
    // 본문 읽기(`loadPageBody`)도 같은 맵
    const body = await loadPageBody(other.ctx, host as never)
    assert.deepEqual(body?.pageRefInline, theirs?.inline)

    // 바꾸면 다음 읽기가 새 값을 싣는다(남의 화면이 같은 읽기로 따라온다)
    unwrap(await setDatabaseInline(fx.owner.ctx, open.id, false))
    assert.equal((await loadPageRefLabels(other.ctx, host as never))?.inline[open.id], false)
  })

  test('★ 데이터베이스 복제 · 페이지 복제가 원본의 모양을 물려받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('모양 복제 호스트')
    const open = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '복제 펼친 표' }))
    const line = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '복제 링크 줄', inline: false }))

    // 데이터베이스 복제 — 같은 페이지 안에 서므로 원본의 모양
    const openCopy = unwrap(await duplicateDatabase(fx.owner.ctx, open.id, { content: false }))
    const lineCopy = unwrap(await duplicateDatabase(fx.owner.ctx, line.id, { content: false }))
    assert.equal((await stored(openCopy.id)).inline, true, '펼친 표의 사본은 펼친 표')
    assert.equal((await stored(lineCopy.id)).inline, false, '링크 한 줄의 사본은 링크 한 줄')
    assert.equal((await stored(line.id)).inline, false, '원본은 그대로')

    // 페이지 복제 — 본문 안의 데이터베이스마다 새 데이터베이스가 같은 모양으로
    const page = await duplicatePage(fx.owner.ctx, host as never)
    const body = await loadPageBody(fx.owner.ctx, page.page.id as never)
    const refs = body!.doc.blocks.filter((b) => b.type === 'database').map((b) => b.id)
    assert.equal(refs.length, 4)
    const shapes = await Promise.all(refs.map(async (id) => (await stored(id)).inline))
    assert.deepEqual(shapes.sort(), [false, false, true, true], '펼친 둘 · 링크 한 줄 둘')
    assert.deepEqual(body?.pageRefInline && Object.values(body.pageRefInline).sort(), [false, false, true, true], '사본 페이지의 이름 맵도 같은 모양')
  })

  test('★ 휴지통에서 되살려도 원래 모양 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('모양 휴지통 호스트')
    const open = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '휴지통 펼친 표' }))
    const line = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '휴지통 링크 줄', inline: false }))
    for (const [id, want] of [[open.id, true], [line.id, false]] as const) {
      await trashPage(fx.owner.ctx, id as never)
      const restored = await restorePage(fx.owner.ctx, id as never)
      assert.equal(restored.reparented, false, '원래 자리(부모가 살아 있다)')
      assert.equal((await stored(id)).inline, want)
      assert.equal((await stored(id)).place[1], host)
    }
  })
})

describe('④ 공개 읽기', () => {
  test('★ 링크 한 줄은 이름 줄만 — 표를 읽지 않는다 · 펼친 표는 그대로 · 바꾸면 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('공개 모양 호스트')
    const open = await tableWithRows(host, '공개 펼친 표')
    const line = await tableWithRows(host, '공개 링크 줄')
    unwrap(await setDatabaseInline(fx.owner.ctx, line.id, false))
    const published = await publishPage(fx.owner.ctx, host)
    assert.ok(published.ok, JSON.stringify(published))
    const read = await readPublicPage(published.value.token!)
    assert.ok(read.ok, JSON.stringify(read))
    assert.ok(read.value.databases.has(open.id), '펼친 표는 표를 읽었다')
    assert.equal(read.value.databases.has(line.id), false, '링크 한 줄은 표를 읽지 않았다')
    assert.deepEqual([...read.value.lineDatabases], [line.id])
    assert.ok(read.value.pages.has(line.id), '이름은 싣는다(이름 줄이 서야 한다)')
    assert.ok(read.value.doc.blocks.some((b) => b.id === line.id), '참조는 문서에 남는다(열 수 있다)')

    unwrap(await setDatabaseInline(fx.owner.ctx, line.id, true))
    const again = await readPublicPage(published.value.token!)
    assert.ok(again.ok)
    assert.ok(again.value.databases.has(line.id), '펼치면 표가 따라온다')
    assert.equal(again.value.lineDatabases.size, 0)
  })
})

describe('⑤ 접근 요청', () => {
  test('★ 링크 한 줄은 풀페이지로 취급하지 않는다 — 부모 페이지의 권한을 상속한다(최상위만 요청의 대상)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = await hostPage('요청 호스트')
    const open = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '요청 펼친 표' }))
    const line = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '요청 링크 줄', inline: false }))
    const top = unwrap(await createDatabase(fx.owner.ctx, { name: '요청 최상위 표' }))
    const kind = (id: string) => withReadTransaction((tx) => liveNode(tx, fx.workspaceId, id))
    assert.equal(await kind(open.id), null)
    assert.equal(await kind(line.id), null, '`is_inline = false` 여도 본문 안이면 요청의 대상이 아니다')
    assert.equal(await kind(top.id), 'database')
    assert.equal(await kind(host), 'page')
  })
})
