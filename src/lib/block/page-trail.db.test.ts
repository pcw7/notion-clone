/**
 * 페이지의 경로를 읽는 한 곳 — 보는 사람의 권한으로 자른다 (ST-5 · F-07-16 · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 볼 수 없는 조상은 빠진다 — 소유자에게는 있고 공유받은 사람에게는 없다(제목이 새지 않는다)
 *   ② ★ 이름을 바꾸면 다음에 읽을 때 따라간다(`loadPageTrail` 은 읽을 때마다 새로 읽는다)
 *   ③ ★ 행 페이지는 데이터베이스가 부모 자리 · 못 여는 데이터베이스는 서지 않는다
 *   ④ ★ teamspace 는 멤버에게만
 *   ⑤ 볼 수 없는 페이지 · 없는 페이지는 null(API 의 404)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { createPage, renamePage, titleFromPlainText } from './page.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setAccessRule } from '../permissions/access-rule.ts'
import { createDatabase, renameDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { addTeamspaceMember, createTeamspace } from '../workspace/teamspace.ts'
import { loadPageTrail } from './page-trail.ts'
import { asBlockId } from '../ids.ts'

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

const labels = async (ctx: Fixture['owner']['ctx'], pageId: string): Promise<string[] | null> => {
  const trail = await loadPageTrail(ctx, asBlockId(pageId))
  return trail === null ? null : trail.map((i) => i.label)
}

describe('① · ② 조상 · 이름', () => {
  test('★ 볼 수 없는 조상은 빠진다 · 윗 페이지 이름을 바꾸면 다음 읽기가 새 이름이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await createPage(fx.owner.ctx, { title: titleFromPlainText('기밀 상위 ST5'), privateTop: true })
    const middle = await createPage(fx.owner.ctx, { title: titleFromPlainText('기밀 중간 ST5'), parentPageId: top.id })
    const leaf = await createPage(fx.owner.ctx, { title: titleFromPlainText('공유한 페이지'), parentPageId: middle.id })
    const member = await joinAs(fx.workspaceId, await createUser('경로를 보는 동료'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, leaf.id, { type: 'user', id: member.userId }, 'view')).ok)

    assert.deepEqual(await labels(fx.owner.ctx, leaf.id), ['워크스페이스', '기밀 상위 ST5', '기밀 중간 ST5', '공유한 페이지'])
    const shared = await labels(member.ctx, leaf.id)
    assert.deepEqual(shared, ['워크스페이스', '공유한 페이지'])
    assert.ok(!JSON.stringify(shared).includes('ST5'), '볼 수 없는 조상의 제목이 샜다')

    const renamed = await renamePage(fx.owner.ctx, middle.id, titleFromPlainText('바뀐 중간'))
    assert.ok(renamed, '이름 바꾸기')
    assert.deepEqual(await labels(fx.owner.ctx, leaf.id), ['워크스페이스', '기밀 상위 ST5', '바뀐 중간', '공유한 페이지'])
    assert.deepEqual(await labels(member.ctx, leaf.id), ['워크스페이스', '공유한 페이지'])
  })
})

describe('③ 행 페이지', () => {
  test('★ 데이터베이스가 부모 자리 · 이름을 바꾸면 따라간다 · 못 여는 데이터베이스는 서지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const created = unwrap(await createDatabase(fx.owner.ctx, { name: '경로 표 ST5' }))
    const row = unwrap(await createRow(fx.owner.ctx, created.dataSourceId))
    const trail = await loadPageTrail(fx.owner.ctx, asBlockId(row.id))
    assert.ok(trail !== null)
    assert.deepEqual(trail.map((i) => i.kind), ['workspace', 'database', 'current'])
    assert.equal(trail[1]!.label, '경로 표 ST5')

    unwrap(await renameDatabase(fx.owner.ctx, created.id, '바뀐 표 ST5'))
    assert.equal((await labels(fx.owner.ctx, row.id))![1], '바뀐 표 ST5')

    // 동료가 잠시 편집으로 행을 만들고 표의 부여를 거둔 뒤 "만든 사람" 규칙으로만 본다 — 표는 못 연다
    const other = await joinAs(fx.workspaceId, await createUser('규칙으로만 보는 동료'), 'member')
    assert.ok((await stopInheriting(fx.owner.ctx, created.id)).ok)
    assert.ok((await grantAccess(fx.owner.ctx, created.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok)
    assert.ok((await revokeAccess(fx.owner.ctx, created.id, { type: 'workspace_everyone', id: null })).ok)
    assert.ok((await grantAccess(fx.owner.ctx, created.id, { type: 'user', id: other.userId }, 'edit')).ok)
    const mine = unwrap(await createRow(other.ctx, created.dataSourceId))
    assert.ok((await revokeAccess(fx.owner.ctx, created.id, { type: 'user', id: other.userId })).ok)
    assert.ok((await setAccessRule(fx.owner.ctx, created.id, { dataSourceId: created.dataSourceId, source: 'created_by', level: 'edit' })).ok)
    const closed = await loadPageTrail(other.ctx, asBlockId(mine.id))
    assert.ok(closed !== null, '규칙으로 보는 행은 경로가 있다')
    assert.deepEqual(closed.map((i) => i.kind), ['workspace', 'current'])
    assert.ok(!JSON.stringify(closed).includes('바뀐 표 ST5'), '못 여는 데이터베이스의 이름이 샜다')
  })
})

describe('④ teamspace 는 멤버에게만', () => {
  test('★ 멤버의 경로에는 teamspace 가 있고 멤버가 아닌 사람에게는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const made = unwrap(await createTeamspace(fx.owner.ctx, { name: '경로 팀 ST5' }))
    const member = await joinAs(fx.workspaceId, await createUser('팀 멤버'), 'member')
    const outsider = await joinAs(fx.workspaceId, await createUser('팀 밖의 사람'), 'member')
    assert.ok((await addTeamspaceMember(fx.owner.ctx, made.id, { type: 'user', id: member.userId })).ok)
    const root = await createPage(fx.owner.ctx, { title: titleFromPlainText('팀의 페이지'), teamspaceId: made.id })
    assert.ok((await grantAccess(fx.owner.ctx, root.id, { type: 'user', id: outsider.userId }, 'view')).ok)

    const mine = await labels(fx.owner.ctx, root.id)
    assert.deepEqual(mine, ['워크스페이스', '경로 팀 ST5', '팀의 페이지'])
    const outside = await labels(outsider.ctx, root.id)
    assert.ok(outside !== null, '전제 — 따로 공유받아 본다')
    assert.ok(!outside.includes('경로 팀 ST5'), 'teamspace 이름이 멤버가 아닌 사람에게 샜다')
  })
})

describe('⑤ 볼 수 없는 페이지', () => {
  test('★ 볼 수 없는 페이지 · 없는 페이지는 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const secret = await createPage(fx.owner.ctx, { title: titleFromPlainText('남의 비밀'), privateTop: true })
    const stranger = await joinAs(fx.workspaceId, await createUser('못 보는 사람'), 'member')
    assert.equal(await loadPageTrail(stranger.ctx, asBlockId(secret.id)), null)
    assert.equal(await loadPageTrail(fx.owner.ctx, asBlockId(randomUUID())), null)
  })
})
