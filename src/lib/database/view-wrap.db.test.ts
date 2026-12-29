/**
 * 모든 열 줄바꿈 — `view_property.wrap` 일괄과 `view.configuration.wrap_cells` (WR-1 · F-04-02, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 WR-1]
 *
 *   ① ★ 켜면 지금 있는 모든 열(숨긴 것 · 지운 속성의 것도) · 끄면 모두 꺼진다
 *   ② ★ 뒤에 더한 열 · 관계의 역방향으로 생긴 열 · 되살린 속성이 그 값으로 선다
 *   ③ ★ 열 하나를 바꾸면 그 열만 · `wrap_cells` 는 그대로 · 변경 기록에 뷰가 적힌다
 *   ④ ★ 뷰 복제(공유 · 개인) · 데이터베이스 복제가 둘 다 옮긴다
 *   ⑤ ★ 보기만 하는 사람 · 남의 워크스페이스 · 잘못된 값은 거부 — 저장값 그대로
 *
 * ⚠ skip 은 테스트마다 `t.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { addProperty, deleteProperty, restoreProperty } from './property.ts'
import { addRelationProperty } from './relation.ts'
import { updateView } from './view.ts'
import { duplicateView } from './view-tabs.ts'
import { getView, listViews } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let viewer: Actor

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
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const addText = async (ds: string, name: string): Promise<string> =>
  unwrap(await addProperty(fx.owner.ctx, ds, { name, type: 'rich_text' })).properties.find((p) => p.name === name)!.id

async function table() {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: `줄바꿈 ${Date.now()}` }))
  const ds = created.dataSourceId
  const memo = await addText(ds, '메모')
  const hidden = await addText(ds, '숨김')
  unwrap(await setViewColumn(fx.owner.ctx, created.defaultViewId, hidden, { visible: false }))
  return { databaseId: created.id, viewId: created.defaultViewId, ds, memo, hidden }
}

/** 이름 → 줄바꿈. 뷰의 열(살아 있는 속성)만. */
const wrapsOf = async (viewId: string) =>
  Object.fromEntries(unwrap(await getView(fx.owner.ctx, viewId)).columns.map((c) => [c.name, c.wrap]))
const allOf = async (viewId: string) => [...new Set(Object.values(await wrapsOf(viewId)))]
const wrapCellsOf = async (viewId: string): Promise<unknown> =>
  (await query<{ v: unknown }>(`SELECT configuration -> 'wrap_cells' AS v FROM view WHERE id = $1`, [viewId]))[0]!.v

test('① ★ 켜면 숨긴 열까지 모든 열 · 끄면 모두 꺼진다 · 다른 설정은 남는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  const on = unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: true }))
  assert.deepEqual([...new Set(on.columns.map((c) => c.wrap))], [true], '명령의 답')
  assert.equal(on.columns.length, 3, '숨긴 열도')
  assert.equal(await wrapCellsOf(viewId), true)
  assert.equal(on.frozenUptoPropertyId, memo)
  unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: false }))
  assert.deepEqual(await allOf(viewId), [false])
  assert.equal(await wrapCellsOf(viewId), false)
})

test('② ★ 뒤에 더한 열 · 관계의 역방향 · 되살린 속성이 그 값으로 선다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const source = await table()
  const target = await table()
  unwrap(await updateView(fx.owner.ctx, source.viewId, { wrapCells: true }))
  unwrap(await updateView(fx.owner.ctx, target.viewId, { wrapCells: true }))
  await addText(source.ds, '뒤')
  unwrap(await addRelationProperty(fx.owner.ctx, source.ds, { name: '짝', targetDataSourceId: target.ds, twoWay: { name: '짝반대' } }))
  assert.equal((await wrapsOf(source.viewId))['뒤'], true)
  assert.equal((await wrapsOf(source.viewId))['짝'], true)
  assert.equal((await wrapsOf(target.viewId))['짝반대'], true, '역방향')

  // 지운 동안 끈 뒤 되살리면 지금 값이다
  unwrap(await deleteProperty(fx.owner.ctx, source.ds, source.memo))
  unwrap(await updateView(fx.owner.ctx, source.viewId, { wrapCells: false }))
  unwrap(await restoreProperty(fx.owner.ctx, source.ds, source.memo))
  assert.deepEqual(await allOf(source.viewId), [false])
  await addText(source.ds, '끈뒤')
  assert.equal((await wrapsOf(source.viewId))['끈뒤'], false)
})

test('③ ★ 열 하나를 바꾸면 그 열만 · wrap_cells 는 그대로 · 변경 기록에 뷰가 적힌다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, ds, memo } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: true }))
  const changes = async () =>
    Number((await query<{ n: string }>(`SELECT count(*) AS n FROM data_source_change WHERE data_source_id = $1 AND kind = 'view' AND view_id = $2`, [ds, viewId]))[0]!.n)
  const before = await changes()
  unwrap(await setViewColumn(fx.owner.ctx, viewId, memo, { wrap: false }))
  assert.ok((await changes()) > before, '동료의 표가 따라올 신호')
  const wraps = await wrapsOf(viewId)
  assert.equal(wraps['메모'], false)
  assert.equal(wraps['이름'], true)
  assert.equal(await wrapCellsOf(viewId), true)
  await addText(ds, '새것')
  assert.equal((await wrapsOf(viewId))['새것'], true)
})

test('④ ★ 뷰 복제(공유 · 개인)와 데이터베이스 복제가 열의 wrap 과 wrap_cells 를 옮긴다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { databaseId, viewId, memo } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { wrapCells: true }))
  unwrap(await setViewColumn(fx.owner.ctx, viewId, memo, { wrap: false }))
  const want = await wrapsOf(viewId)
  for (const personal of [false, true]) {
    const copy = unwrap(await duplicateView(fx.owner.ctx, viewId, { personal }))
    assert.deepEqual(await wrapsOf(copy.id), want, `개인 ${personal}`)
    assert.equal(await wrapCellsOf(copy.id), true)
  }
  const copied = await duplicateDatabase(fx.owner.ctx, databaseId, { content: true })
  assert.equal(copied.ok, true)
  if (!copied.ok) return
  const views = unwrap(await listViews(fx.owner.ctx, copied.value.id))
  assert.deepEqual(await wrapsOf(views[0]!.id), want)
  assert.equal(await wrapCellsOf(views[0]!.id), true)
})

test('⑤ ★ 보기만 하는 사람 · 남의 워크스페이스 · 잘못된 값은 거부하고 저장값은 그대로', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { databaseId, viewId } = await table()
  assert.equal((await stopInheriting(fx.owner.ctx, databaseId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: viewer.userId }, 'view')).ok, true)

  const refused = await updateView(viewer.ctx, viewId, { wrapCells: true })
  assert.deepEqual([refused.ok, refused.ok ? '' : refused.reason], [false, 'forbidden'])
  const outsider = await makeFixture()
  const gone = await updateView(outsider.owner.ctx, viewId, { wrapCells: true })
  assert.deepEqual([gone.ok, gone.ok ? '' : gone.reason], [false, 'not_found'])
  const bad = await updateView(fx.owner.ctx, viewId, { wrapCells: 'yes' as unknown as boolean })
  assert.deepEqual([bad.ok, bad.ok ? '' : bad.reason], [false, 'invalid_layout'])
  assert.deepEqual(await allOf(viewId), [false])
  assert.equal(await wrapCellsOf(viewId), null)
})
