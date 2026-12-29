/**
 * 표 뷰의 세로 구분선 — `view.configuration.show_vertical_lines` (VL-1 · F-04-02, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 VL-1]
 *
 *   ① ★ 끄면 `false` 를 적고 켜면 키를 지운다 · 다른 설정은 남는다
 *   ② ★ 뷰 복제(공유 · 개인) · 데이터베이스 복제가 옮긴다
 *   ③ ★ 보기만 하는 사람 · 남의 워크스페이스 · 잘못된 값은 거부 — 저장값 그대로
 *   ④ ★ 공개 읽기와 공개 복제가 끈 것을 옮긴다
 *
 * ⚠ skip 은 테스트마다 `t.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { duplicatePublicPage } from '../publish/duplicate-public.ts'
import { publishPage, updatePublicLink } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { createDatabase } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { createRow } from './row.ts'
import { updateView } from './view.ts'
import { duplicateView } from './view-tabs.ts'
import { getView, listViews } from './view-read.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let viewer: Actor
const others: Fixture[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  viewer = await joinAs(fx.workspaceId, await createUser('보는 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    // 이 시험이 만든 워크스페이스만
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [[fx, ...others].map((f) => f.workspaceId)])
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { getValkey } = await import('../valkey.ts')
    getValkey().disconnect()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const table = async () => {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: `구분선 ${Date.now()}` }))
  return { databaseId: created.id, viewId: created.defaultViewId, ds: created.dataSourceId }
}

const linesOf = async (viewId: string) => unwrap(await getView(fx.owner.ctx, viewId)).showVerticalLines
const configurationOf = async (viewId: string): Promise<Record<string, unknown>> =>
  (await query<{ v: Record<string, unknown> }>(`SELECT configuration AS v FROM view WHERE id = $1`, [viewId]))[0]!.v

test('① ★ 끄면 false 를 적고 켜면 키를 지운다 · 다른 설정은 남는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId } = await table()
  assert.equal(await linesOf(viewId), true, '처음에는 긋는다')
  unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: true }))
  const off = unwrap(await updateView(fx.owner.ctx, viewId, { showVerticalLines: false }))
  assert.equal(off.showVerticalLines, false)
  assert.deepEqual(await configurationOf(viewId), { wrap_cells: true, show_vertical_lines: false })
  // 다른 것만 고치면 그대로
  unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: false }))
  assert.equal(await linesOf(viewId), false)
  unwrap(await updateView(fx.owner.ctx, viewId, { showVerticalLines: true }))
  assert.equal(await linesOf(viewId), true)
  assert.deepEqual(await configurationOf(viewId), { wrap_cells: false })
})

test('② ★ 뷰 복제(공유 · 개인)와 데이터베이스 복제가 옮긴다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { databaseId, viewId } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { showVerticalLines: false }))
  for (const personal of [false, true]) {
    const copy = unwrap(await duplicateView(fx.owner.ctx, viewId, { personal }))
    assert.equal(await linesOf(copy.id), false, `개인 ${personal}`)
  }
  const copied = unwrap(await duplicateDatabase(fx.owner.ctx, databaseId, { content: true }))
  const views = unwrap(await listViews(fx.owner.ctx, copied.id))
  assert.equal(await linesOf(views[0]!.id), false)
})

test('③ ★ 보기만 하는 사람 · 남의 워크스페이스 · 잘못된 값은 거부하고 저장값은 그대로', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { databaseId, viewId } = await table()
  assert.equal((await stopInheriting(fx.owner.ctx, databaseId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: viewer.userId }, 'view')).ok, true)

  const refused = await updateView(viewer.ctx, viewId, { showVerticalLines: false })
  assert.deepEqual([refused.ok, refused.ok ? '' : refused.reason], [false, 'forbidden'])
  const outsider = await makeFixture()
  others.push(outsider)
  const gone = await updateView(outsider.owner.ctx, viewId, { showVerticalLines: false })
  assert.deepEqual([gone.ok, gone.ok ? '' : gone.reason], [false, 'not_found'])
  const bad = await updateView(fx.owner.ctx, viewId, { showVerticalLines: 'no' as unknown as boolean })
  assert.deepEqual([bad.ok, bad.ok ? '' : bad.reason], [false, 'invalid_layout'])
  assert.deepEqual(await configurationOf(viewId), {})
})

test('④ ★ 공개 읽기와 공개 복제가 끈 것을 옮긴다 · 켠 뷰는 싣지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { databaseId, viewId, ds } = await table()
  unwrap(await createRow(fx.owner.ctx, ds, { cells: [] }))
  const token = unwrap(await publishPage(fx.owner.ctx, databaseId)).token!
  unwrap(await updatePublicLink(fx.owner.ctx, databaseId, { allowDuplicate: true }))
  const read = async () => {
    const r = await readPublicPage(token)
    assert.ok(r.ok, JSON.stringify(r))
    return r.value.table!
  }
  assert.equal('verticalLines' in (await read()), false)
  unwrap(await updateView(fx.owner.ctx, viewId, { showVerticalLines: false }))
  assert.equal((await read()).verticalLines, false)

  const target = await makeFixture()
  others.push(target)
  const copied = await duplicatePublicPage(target.owner.ctx, { token })
  assert.ok(copied.ok, JSON.stringify(copied))
  const rows = await query<{ configuration: Record<string, unknown> }>(
    `SELECT v.configuration FROM view v JOIN block b ON b.id = v.database_id WHERE b.workspace_id = $1`,
    [target.workspaceId],
  )
  assert.deepEqual(rows.map((r) => r.configuration), [{ show_vertical_lines: false }])
})
