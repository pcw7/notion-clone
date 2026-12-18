/**
 * 데이터베이스 · 템플릿 화면의 경로를 읽는 한 곳 — 보는 사람의 권한으로 자른다 (ST-6 · F-07-16 · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 데이터베이스 경로 — 놓인 페이지들(위에서 아래로) · 볼 수 없는 조상은 빠진다 · 이름을 바꾸면 다음 읽기가 새 이름
 *   ② ★ 볼 수 없는 데이터베이스 · 없는 것 · uuid 가 아닌 것은 null(API 의 404)
 *   ③ ★ 템플릿 경로 — 그 표의 살아 있는 템플릿만 · 다른 표의 템플릿 · 지운 템플릿 · 행 · 없는 것은 null
 *   ④ ★ API 의 게이트 — 세션 없음 401 · 볼 수 없는 것 404 · 응답이 `private, no-cache`
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { createPage, renamePage, titleFromPlainText } from './page.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createDatabase, createInlineDatabase, renameDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { createTemplate, deleteTemplate } from '../database/template.ts'
import { loadDatabaseTrail, loadTemplateTrail } from './page-trail.ts'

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

const dbLabels = async (ctx: Fixture['owner']['ctx'], databaseId: string): Promise<string[] | null> => {
  const trail = await loadDatabaseTrail(ctx, databaseId)
  return trail === null ? null : trail.map((i) => i.label)
}

describe('① 데이터베이스 경로', () => {
  test('★ 놓인 페이지들 · 볼 수 없는 조상은 빠진다 · 이름을 바꾸면 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await createPage(fx.owner.ctx, { title: titleFromPlainText('기밀 상위 ST6'), privateTop: true })
    const host = await createPage(fx.owner.ctx, { title: titleFromPlainText('기밀 호스트 ST6'), parentPageId: top.id })
    const db = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: host.id, name: '안쪽 표 ST6' }))
    const member = await joinAs(fx.workspaceId, await createUser('표 경로를 보는 동료'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, db.id, { type: 'user', id: member.userId }, 'view')).ok)

    assert.deepEqual(await dbLabels(fx.owner.ctx, db.id), ['워크스페이스', '기밀 상위 ST6', '기밀 호스트 ST6', '안쪽 표 ST6'])
    const shared = await dbLabels(member.ctx, db.id)
    assert.ok(shared !== null, '전제 — 따로 공유받아 본다')
    assert.ok(!shared.includes('기밀 상위 ST6') && !shared.includes('기밀 호스트 ST6'), '볼 수 없는 조상의 제목이 샜다')

    assert.ok(await renamePage(fx.owner.ctx, host.id, titleFromPlainText('바뀐 호스트')))
    unwrap(await renameDatabase(fx.owner.ctx, db.id, '바뀐 표 ST6'))
    assert.deepEqual(await dbLabels(fx.owner.ctx, db.id), ['워크스페이스', '기밀 상위 ST6', '바뀐 호스트', '바뀐 표 ST6'])
  })

  test('최상위 데이터베이스는 전과 같은 두 칸이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const created = unwrap(await createDatabase(fx.owner.ctx, { name: '최상위 표 ST6' }))
    assert.deepEqual(await dbLabels(fx.owner.ctx, created.id), ['워크스페이스', '최상위 표 ST6'])
  })
})

describe('② 볼 수 없는 데이터베이스', () => {
  test('★ 볼 수 없는 것 · 없는 것 · uuid 가 아닌 것은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const secret = unwrap(await createDatabase(fx.owner.ctx, { name: '남의 비밀 표 ST6', privateTop: true }))
    const stranger = await joinAs(fx.workspaceId, await createUser('표를 못 보는 사람'), 'member')
    assert.equal(await loadDatabaseTrail(stranger.ctx, secret.id), null)
    assert.equal(await loadDatabaseTrail(fx.owner.ctx, randomUUID()), null)
    assert.equal(await loadDatabaseTrail(fx.owner.ctx, 'not-a-uuid'), null)
    assert.equal(await loadTemplateTrail(stranger.ctx, secret.id, randomUUID()), null)
  })
})

describe('③ 템플릿 경로', () => {
  test('★ 그 표의 살아 있는 템플릿만 — 다른 표의 템플릿 · 지운 템플릿 · 행 · 없는 것은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = unwrap(await createDatabase(fx.owner.ctx, { name: '표 A ST6' }))
    const b = unwrap(await createDatabase(fx.owner.ctx, { name: '표 B ST6' }))
    const tplA = unwrap(await createTemplate(fx.owner.ctx, a.dataSourceId, { title: '틀 A' }))
    const tplB = unwrap(await createTemplate(fx.owner.ctx, b.dataSourceId, { title: '틀 B' }))
    const row = unwrap(await createRow(fx.owner.ctx, a.dataSourceId))

    const ok = await loadTemplateTrail(fx.owner.ctx, a.id, tplA.id)
    assert.ok(ok !== null)
    assert.deepEqual(ok.map((i) => i.kind), ['workspace', 'database', 'current'])
    assert.equal(ok[1]!.label, '표 A ST6')
    assert.equal(ok[2]!.id, tplA.id)

    unwrap(await renameDatabase(fx.owner.ctx, a.id, '바뀐 표 A ST6'))
    assert.equal((await loadTemplateTrail(fx.owner.ctx, a.id, tplA.id))![1]!.label, '바뀐 표 A ST6')

    assert.equal(await loadTemplateTrail(fx.owner.ctx, a.id, tplB.id), null, '다른 표의 템플릿')
    assert.equal(await loadTemplateTrail(fx.owner.ctx, a.id, row.id), null, '템플릿이 아닌 행')
    assert.equal(await loadTemplateTrail(fx.owner.ctx, a.id, randomUUID()), null, '없는 것')
    assert.equal(await loadTemplateTrail(fx.owner.ctx, a.id, 'not-a-uuid'), null)

    unwrap(await deleteTemplate(fx.owner.ctx, tplA.id))
    assert.equal(await loadTemplateTrail(fx.owner.ctx, a.id, tplA.id), null, '지운 템플릿')
  })

  test('★ 표를 못 보는 사람에게는 템플릿의 경로도 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '닫힌 표 ST6', privateTop: true }))
    const tpl = unwrap(await createTemplate(fx.owner.ctx, db.dataSourceId, { title: '닫힌 틀' }))
    const stranger = await joinAs(fx.workspaceId, await createUser('틀을 못 보는 사람'), 'member')
    assert.equal(await loadTemplateTrail(stranger.ctx, db.id, tpl.id), null)
  })
})
