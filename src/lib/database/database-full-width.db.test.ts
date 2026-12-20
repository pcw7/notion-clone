/**
 * 본문 안의 데이터베이스를 페이지 폭 전체로 — FW-1 (F-04-14 · DB)
 *
 * 저장 자리는 정본의 `database.is_full_width` 다(0013 — 읽고 쓰는 곳이 없었다). 그 블록이 품은 데이터베이스(그릇) 하나의 설정이다 — 연결된 뷰는 그릇이
 * 따로라 저마다다. 바꾸는 사람은 이름 · 아이콘과 같다(`edit_structure` · 데이터베이스 잠금).
 *
 *   ① ★ 켜고 끄기 — 같은 값이면 쓰지 않는다(version 그대로) · 바뀌면 version 을 올린다 · 묶음(`readScreenBundle`)의 머리가 싣는다(어느 답에나)
 *   ② ★ 누가 · 어떤 값 — 구조를 고칠 수 있는 사람만(볼 수만 있으면 · 내용 편집이면 forbidden · 못 보면 not_found) · 잠기면 locked · true · false 가 아닌 값은
 *      invalid_full_width · 페이지 id 는 not_found. 머리의 `canSetFullWidth` 가 같은 판정을 표시한다(권한 없음 · 잠김이면 false)
 *   ③ ★ 따라가는 것 — 데이터베이스 복제 · 페이지 복제(본문 안의 데이터베이스)가 값을 남긴다 · 공개 화면도 같은 값을 읽는다
 *
 * 반사실: `setDatabaseFullWidth` 가 잠금을 보지 않으면 ② 의 locked 가, 권한을 `edit_content` 로 낮추면 ② 의 forbidden 이, 값의 모양을 보지 않으면 ② 의
 * invalid_full_width 가, 같은 값에도 쓰면 ① 의 version 이, 머리가 `canSetFullWidth` 에 잠금을 빼면 ② 의 머리가, 복제가 행을 한 열씩 골라 옮기면(`to_jsonb` 를
 * 버리면) ③ 의 복제가 떨어진다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { duplicatePage } from '../block/duplicate.ts'
import { loadPageBody } from '../block/save-page-body.ts'
import { publishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { createDatabase, createInlineDatabase, readDatabaseFullWidth, setDatabaseFullWidth } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { readScreenBundle } from './screen-bundle.ts'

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

const viewer = { readTimeZone: async () => 'UTC' }
const head = async (actor: Actor, databaseId: string) => unwrap(await readScreenBundle(actor.ctx, databaseId, { v: null, q: null, m: null, w: null }, viewer))

/** 저장된 그대로 — 열 값과 블록의 version. */
async function stored(databaseId: string): Promise<{ on: boolean; version: bigint }> {
  const [row] = await query<{ on: boolean; version: string }>(
    `SELECT d.is_full_width AS on, b.version FROM database d JOIN block b ON b.id = d.id WHERE d.id = $1`,
    [databaseId],
  )
  return { on: row.on, version: BigInt(row.version) }
}

describe('① 켜고 끄기', () => {
  test('★ 같은 값이면 쓰지 않는다 · 바뀌면 version 을 올린다 · 묶음의 머리가 싣는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = (await createPage(fx.owner.ctx, { title: titleFromPlainText('폭 호스트') })).id as string
    const db = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '넓은 표' }))
    const fresh = await stored(db.id)
    assert.equal(fresh.on, false, '만들 때는 꺼져 있다')
    assert.equal((await head(fx.owner, db.id)).fullWidth, false)
    assert.equal(await readDatabaseFullWidth(db.id), false)

    assert.equal(unwrap(await setDatabaseFullWidth(fx.owner.ctx, db.id, true)), true)
    const once = await stored(db.id)
    assert.equal(once.on, true)
    assert.equal(once.version, fresh.version + 1n, '바꾸면 블록의 version 을 올린다')
    assert.equal((await head(fx.owner, db.id)).fullWidth, true, '묶음의 머리가 싣는다')
    assert.equal(await readDatabaseFullWidth(db.id), true)

    // 같은 값 — 쓰지 않는다(version 그대로)
    assert.equal(unwrap(await setDatabaseFullWidth(fx.owner.ctx, db.id, true)), true)
    assert.equal((await stored(db.id)).version, once.version)

    assert.equal(unwrap(await setDatabaseFullWidth(fx.owner.ctx, db.id, false)), false)
    const off = await stored(db.id)
    assert.equal(off.on, false)
    assert.equal(off.version, once.version + 1n)
    assert.equal((await head(fx.owner, db.id)).fullWidth, false)
  })

  test('그릇 하나의 설정이다 — 다른 표는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = (await createPage(fx.owner.ctx, { title: titleFromPlainText('두 표 호스트') })).id as string
    const a = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '앞 표' }))
    const b = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '뒤 표' }))
    unwrap(await setDatabaseFullWidth(fx.owner.ctx, a.id, true))
    assert.equal((await stored(a.id)).on, true)
    assert.equal((await stored(b.id)).on, false)
  })
})

describe('② 누가 · 어떤 값', () => {
  test('★ 구조를 고칠 수 있는 사람만 · 잠기면 locked · 잘못된 값 · 페이지는 not_found · 머리의 canSetFullWidth 가 같은 판정', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '개인 폭 표', privateTop: true }))
    const reader = await joinAs(fx.workspaceId, await createUser('폭 보기만'), 'member')
    const stranger = await joinAs(fx.workspaceId, await createUser('폭 못 보는 사람'), 'member')
    const content = await joinAs(fx.workspaceId, await createUser('폭 내용만 고치는 사람'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, db.id, { type: 'user', id: reader.userId }, 'view')).ok)
    assert.ok((await grantAccess(fx.owner.ctx, db.id, { type: 'user', id: content.userId }, 'edit_content')).ok)

    assert.deepEqual(await setDatabaseFullWidth(reader.ctx, db.id, true), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await setDatabaseFullWidth(content.ctx, db.id, true), { ok: false, reason: 'forbidden' }, '내용 편집은 구조가 아니다')
    assert.deepEqual(await setDatabaseFullWidth(stranger.ctx, db.id, true), { ok: false, reason: 'not_found' })
    assert.equal((await stored(db.id)).on, false, '거부된 것은 아무것도 쓰지 않는다')

    // 머리의 표시 — 구조를 고칠 수 있는 사람만 true
    assert.equal((await head(fx.owner, db.id)).canSetFullWidth, true)
    assert.equal((await head(reader, db.id)).canSetFullWidth, false)
    assert.equal((await head(content, db.id)).canSetFullWidth, false)

    // 값의 모양 — true · false 만
    for (const bad of ['true', 1, 0, null, undefined, {}, []]) {
      assert.deepEqual(await setDatabaseFullWidth(fx.owner.ctx, db.id, bad), { ok: false, reason: 'invalid_full_width' }, JSON.stringify(bad) ?? 'undefined')
    }
    assert.equal((await stored(db.id)).on, false)

    // 잠기면 거부 — 켜진 값도 못 끈다. 머리의 표시도 닫힌다
    unwrap(await setDatabaseFullWidth(fx.owner.ctx, db.id, true))
    unwrap(await setDatabaseLock(fx.owner.ctx, db.id, true))
    assert.deepEqual(await setDatabaseFullWidth(fx.owner.ctx, db.id, false), { ok: false, reason: 'locked' })
    assert.equal((await stored(db.id)).on, true)
    const locked = await head(fx.owner, db.id)
    assert.equal(locked.canSetFullWidth, false, '잠기면 바꿀 수 없다')
    assert.equal(locked.fullWidth, true, '값은 그대로 읽힌다(잠겨도 폭은 보인다)')
    unwrap(await setDatabaseLock(fx.owner.ctx, db.id, false))
    assert.equal(unwrap(await setDatabaseFullWidth(fx.owner.ctx, db.id, false)), false)

    // 페이지는 이 명령의 대상이 아니다
    const page = await createPage(fx.owner.ctx, { title: [] })
    assert.deepEqual(await setDatabaseFullWidth(fx.owner.ctx, page.id, true), { ok: false, reason: 'not_found' })
  })
})

describe('③ 따라가는 것', () => {
  test('★ 데이터베이스 복제 · 페이지 복제(본문 안의 표)가 값을 남긴다 · 끈 것은 끈 채로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = (await createPage(fx.owner.ctx, { title: titleFromPlainText('복제 호스트') })).id as string
    const on = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '켠 표' }))
    const off = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '끈 표' }))
    unwrap(await setDatabaseFullWidth(fx.owner.ctx, on.id, true))

    // 데이터베이스 복제
    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, on.id, { content: false }))
    assert.equal((await stored(copied.id)).on, true, '복제본이 값을 남긴다')
    assert.equal((await stored(on.id)).on, true, '원본은 그대로')

    // 페이지 복제 — 본문의 데이터베이스 참조가 새 데이터베이스를 가리키고 그 값이 남는다
    const page = await duplicatePage(fx.owner.ctx, host as never)
    const body = await loadPageBody(fx.owner.ctx, page.page.id as never)
    const refs = body!.doc.blocks.filter((b) => b.type === 'database').map((b) => b.id)
    // 호스트에는 켠 표 · 그 복제본(켜져 있다 — 위) · 끈 표가 있다
    assert.equal(refs.length, 3)
    assert.ok(!refs.includes(on.id) && !refs.includes(off.id) && !refs.includes(copied.id), '새 데이터베이스다')
    const values = await Promise.all(refs.map(async (id) => (await stored(id)).on))
    assert.deepEqual(values.sort(), [false, true, true], '켠 표는 켠 채로 · 끈 표는 끈 채로')
  })

  test('★ 공개 화면도 같은 값을 읽는다 — 켠 표만 wideDatabases 에 든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = (await createPage(fx.owner.ctx, { title: titleFromPlainText('공개 폭 호스트') })).id as string
    const on = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '공개 켠 표' }))
    const off = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '공개 끈 표' }))
    unwrap(await setDatabaseFullWidth(fx.owner.ctx, on.id, true))
    const published = await publishPage(fx.owner.ctx, host)
    assert.ok(published.ok, JSON.stringify(published))
    const read = await readPublicPage(published.value.token!)
    assert.ok(read.ok, JSON.stringify(read))
    assert.ok(read.value.databases.has(on.id) && read.value.databases.has(off.id))
    assert.deepEqual([...read.value.wideDatabases], [on.id])
  })
})
