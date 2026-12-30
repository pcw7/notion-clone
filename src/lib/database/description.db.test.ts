/**
 * 속성 설명 · 데이터베이스 설명 — DD-1 (F-03-02 · F-03-01 · DB · 정본 [보강 DD-1])
 *
 *   ① ★ 넣기 · 비우기 · 2,001자 · 같은 글이면 쓰지 않는다
 *   ② ★ 누가 — 구조를 고칠 수 있는 사람만(볼 수만 · 내용 편집이면 forbidden · 못 보면 not_found) · 잠기면 locked
 *   ③ ★ 복제하면 함께 간다 · 휴지통에서 되살려도 남는다 · 속성 설명은 뷰의 열에 실린다
 *   ④ ★ 공개 화면 — 데이터베이스 설명만 새로 나간다(속성 설명은 나가지 않는다) · 링크 한 줄의 것은 싣지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { restorePage, trashPage } from '../block/trash.ts'
import { asBlockId } from '../ids.ts'
import { publishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { createDatabase, createInlineDatabase, getDatabase, setDatabaseDescription } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { addProperty, updateProperty } from './property.ts'
import { getView, listViews } from './view-read.ts'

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
  mate = await joinAs(fx.workspaceId, await createUser('설명 동료'), 'member')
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

async function stored(databaseId: string): Promise<{ description: string | null; version: string }> {
  const [row] = await query<{ description: string | null; version: string }>(
    `SELECT d.description, b.version FROM database d JOIN block b ON b.id = d.id WHERE d.id = $1`,
    [databaseId],
  )
  return { description: row.description, version: String(row.version) }
}

const descriptionOf = async (databaseId: string) => unwrap(await getDatabase(fx.owner.ctx, databaseId)).description

describe('데이터베이스 설명', () => {
  test('★ 넣기 · 비우기 · 2,001자 · 같은 글이면 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '설명 표' }))
    assert.equal(await descriptionOf(db.id), null)
    const fresh = await stored(db.id)

    assert.equal(unwrap(await setDatabaseDescription(fx.owner.ctx, db.id, '  첫 줄\r\n둘째 줄  ')), '첫 줄\n둘째 줄')
    const once = await stored(db.id)
    assert.equal(once.description, '첫 줄\n둘째 줄')
    assert.equal(BigInt(once.version), BigInt(fresh.version) + 1n)
    unwrap(await setDatabaseDescription(fx.owner.ctx, db.id, '첫 줄\n둘째 줄'))
    assert.equal((await stored(db.id)).version, once.version, '같은 글이면 쓰지 않는다')

    for (const bad of ['가'.repeat(2001), 7, undefined]) {
      assert.deepEqual(await setDatabaseDescription(fx.owner.ctx, db.id, bad), { ok: false, reason: 'invalid_description' })
    }
    assert.equal((await stored(db.id)).description, '첫 줄\n둘째 줄')
    unwrap(await setDatabaseDescription(fx.owner.ctx, db.id, '😀'.repeat(1000)))
    unwrap(await setDatabaseDescription(fx.owner.ctx, db.id, '   '))
    assert.equal((await stored(db.id)).description, null, '빈 글은 SQL NULL')
  })

  test('★ 구조를 고칠 수 있는 사람만 — 내용 편집이면 forbidden · 못 보면 not_found · 잠기면 locked', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '권한 표', privateTop: true }))
    const attempt = () => setDatabaseDescription(mate.ctx, db.id, '몰래')
    assert.deepEqual(await attempt(), { ok: false, reason: 'not_found' })
    for (const level of ['view', 'edit_content'] as const) {
      assert.equal((await grantAccess(fx.owner.ctx, db.id, { type: 'user', id: mate.userId }, level)).ok, true)
      assert.deepEqual(await attempt(), { ok: false, reason: 'forbidden' }, level)
    }
    assert.equal((await stored(db.id)).description, null)
    unwrap(await setDatabaseLock(fx.owner.ctx, db.id, true))
    assert.deepEqual(await setDatabaseDescription(fx.owner.ctx, db.id, '잠긴 채'), { ok: false, reason: 'locked' })
    assert.equal((await stored(db.id)).description, null)
  })

  test('★ 복제하면 함께 가고 휴지통에서 되살려도 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '원본' }))
    unwrap(await setDatabaseDescription(fx.owner.ctx, db.id, `⟦${db.id}⟧ 글 그대로`))
    const added = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '메모', description: '열 설명' }))
    assert.ok(added.properties.some((p) => p.description === '열 설명'))

    const copy = unwrap(await duplicateDatabase(fx.owner.ctx, db.id, { content: false }))
    assert.equal(await descriptionOf(copy.id), `⟦${db.id}⟧ 글 그대로`)
    const views = unwrap(await listViews(fx.owner.ctx, copy.id))
    const view = unwrap(await getView(fx.owner.ctx, views[0].id))
    assert.equal(view.columns.find((c) => c.name === '메모')?.description, '열 설명')
    assert.equal('description' in view.columns.find((c) => c.type === 'title')!, false, '설명 없는 열에는 칸이 없다')

    await trashPage(fx.owner.ctx, asBlockId(db.id))
    await restorePage(fx.owner.ctx, asBlockId(db.id))
    assert.equal(await descriptionOf(db.id), `⟦${db.id}⟧ 글 그대로`)

    const prop = added.properties.find((p) => p.name === '메모')!
    unwrap(await updateProperty(fx.owner.ctx, db.dataSourceId, prop.id, { description: null }))
    const source = unwrap(await listViews(fx.owner.ctx, db.id))
    assert.equal('description' in unwrap(await getView(fx.owner.ctx, source[0].id)).columns.find((c) => c.name === '메모')!, false)
  })

  test('★ 공개 화면 — 데이터베이스 설명만 나간다 · 속성 설명 · 링크 한 줄의 설명은 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const host = (await createPage(fx.owner.ctx, { title: titleFromPlainText('설명 공개') })).id as string
    const shown = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '펼친 표' }))
    const line = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '링크 한 줄', inline: false }))
    const plain = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host, name: '설명 없음' }))
    unwrap(await setDatabaseDescription(fx.owner.ctx, shown.id, '<script>alert(1)</script> **굵게**'))
    unwrap(await setDatabaseDescription(fx.owner.ctx, line.id, '줄의 설명'))
    unwrap(await addProperty(fx.owner.ctx, shown.dataSourceId, { name: '비밀 열', description: '속성-설명-비공개' }))
    const published = await publishPage(fx.owner.ctx, host)
    assert.ok(published.ok, JSON.stringify(published))

    const read = await readPublicPage(published.value.token!)
    assert.ok(read.ok, JSON.stringify(read))
    assert.deepEqual([...read.value.databaseDescriptions], [[shown.id, '<script>alert(1)</script> **굵게**']])
    assert.ok(read.value.databases.has(plain.id))
    assert.ok(!JSON.stringify([...read.value.databases]).includes('속성-설명-비공개'))

    const direct = await readPublicPage(published.value.token!, shown.id)
    assert.ok(direct.ok, JSON.stringify(direct))
    assert.equal(direct.value.databaseDescriptions.get(shown.id), '<script>alert(1)</script> **굵게**')
    assert.ok(!JSON.stringify(direct.value.table).includes('속성-설명-비공개'))
  })
})
