/**
 * 표의 컬럼 고정 "여기까지 고정" — `view.frozen_upto_property_id` 경계 포인터 (FZ-1 · F-04-02, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.6 결정표 12번(C-6 부속) · 불변식 V2 · [보강 FZ-1]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 설정 — 읽으면 그 속성 id 가 온다 · 기본은 null
 *   ② ★ 풀기(null)
 *   ③ ★ 다른 데이터베이스의 속성 · 없는 id · 글자가 아닌 값은 invalid_layout 으로 거부하고 저장값은 그대로다
 *   ④ ★ 지운 속성(soft delete)은 거부한다 · 이미 걸린 경계가 지워져도 저장값은 남는다(되살리면 돌아온다)
 *   ⑤ ★ 보기만 되는 사람은 거부한다
 *   ⑥ ★ 저장이 되면 뷰의 updated_at 이 오른다 — 거부되면 오르지 않는다
 *   ⑦ 다른 설정(줄바꿈)을 지우지 않는다 · 컬럼을 숨겨도 경계 포인터는 그대로다
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { withTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDatabase } from './database.ts'
import { addProperty, deleteProperty } from './property.ts'
import { frozenEdge } from './frozen-columns.ts'
import { updateView } from './view.ts'
import { getView } from './view-read.ts'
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

/** 표 하나 — 글 속성 둘(메모 · 글2). 보는 사람에게는 'view' 만 준다. */
async function table(withViewer = true) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: `고정 ${Date.now()}` }))
  const ds = created.dataSourceId
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  const added = unwrap(await addProperty(fx.owner.ctx, ds, { name: '글2', type: 'rich_text' }))
  const memo = added.properties.find((p) => p.name === '메모')!.id
  const text2 = added.properties.find((p) => p.name === '글2')!.id
  if (withViewer) {
    assert.equal((await stopInheriting(fx.owner.ctx, created.id)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, created.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, created.id, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, created.id, { type: 'user', id: viewer.userId }, 'view')).ok, true)
  }
  return { viewId: created.defaultViewId, ds, memo, text2 }
}

const pointerOf = async (viewId: string): Promise<string | null> => unwrap(await getView(fx.owner.ctx, viewId)).frozenUptoPropertyId
const updatedAtOf = (viewId: string) =>
  withTransaction(async (tx) => (await tx.queryOne<{ t: string }>(`SELECT updated_at::text AS t FROM view WHERE id = $1`, [viewId])).t)

test('① ★ 설정하면 읽는다 — 기본은 null', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  assert.equal(await pointerOf(viewId), null)
  const set = unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  assert.equal(set.frozenUptoPropertyId, memo, '명령의 답')
  assert.equal(await pointerOf(viewId), memo, '다시 읽어도')
  assert.equal(unwrap(await getView(viewer.ctx, viewId)).frozenUptoPropertyId, memo, '보는 사람도 읽는다')
  const view = unwrap(await getView(fx.owner.ctx, viewId))
  assert.equal(frozenEdge(view.columns, view.frozenUptoPropertyId), memo)
})

test('② ★ 풀기(null)', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: null }))
  assert.equal(await pointerOf(viewId), null)
})

test('③ ★ 다른 데이터베이스의 속성 · 없는 id · 글자가 아닌 값은 invalid_layout', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  const other = await table(false)
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  for (const bad of [other.memo, 'no-such-property', 7 as unknown as string]) {
    const r = await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: bad })
    assert.deepEqual([r.ok, r.ok ? '' : r.reason], [false, 'invalid_layout'], String(bad))
  }
  assert.equal(await pointerOf(viewId), memo, '저장값은 그대로')
})

test('④ ★ 지운 속성은 거부한다 · 이미 걸린 경계가 지워져도 저장값은 남고 그리지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, ds, memo, text2 } = await table()
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: text2 }))
  unwrap(await deleteProperty(fx.owner.ctx, ds, memo))
  const r = await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo })
  assert.deepEqual([r.ok, r.ok ? '' : r.reason], [false, 'invalid_layout'], '지운 속성')
  unwrap(await deleteProperty(fx.owner.ctx, ds, text2))
  const view = unwrap(await getView(fx.owner.ctx, viewId))
  assert.equal(view.frozenUptoPropertyId, text2, '저장값은 그대로')
  assert.equal(frozenEdge(view.columns, view.frozenUptoPropertyId), null, '지운 속성이라 그리지 않는다')
})

test('⑤ ★ 보기만 되는 사람은 거부한다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  const r = await updateView(viewer.ctx, viewId, { frozenUptoPropertyId: memo })
  assert.equal(r.ok, false)
  assert.equal(await pointerOf(viewId), null, '저장되지 않았다')
})

test('⑥ ★ 저장되면 updated_at 이 오르고 거부되면 오르지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  const before0 = await updatedAtOf(viewId)
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  const after1 = await updatedAtOf(viewId)
  assert.notEqual(after1, before0, '올랐다')
  assert.equal((await updateView(viewer.ctx, viewId, { frozenUptoPropertyId: null })).ok, false)
  assert.equal((await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: 'no-such-property' })).ok, false)
  assert.equal(await updatedAtOf(viewId), after1, '거부는 오르지 않는다')
})

test('⑦ 다른 설정을 지우지 않는다 · 컬럼을 숨겨도 포인터는 그대로(숨긴 경계는 앞의 보이는 컬럼까지)', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { viewId, memo } = await table()
  unwrap(await setViewColumn(fx.owner.ctx, viewId, memo, { visible: true, wrap: true }))
  unwrap(await updateView(fx.owner.ctx, viewId, { frozenUptoPropertyId: memo }))
  let view = unwrap(await getView(fx.owner.ctx, viewId))
  assert.equal(view.columns.find((c) => c.propertyId === memo)?.wrap, true, '줄바꿈이 남았다')
  unwrap(await setViewColumn(fx.owner.ctx, viewId, memo, { visible: false }))
  view = unwrap(await getView(fx.owner.ctx, viewId))
  assert.equal(view.frozenUptoPropertyId, memo, '숨겨도 포인터는 그대로')
  const edge = frozenEdge(view.columns, view.frozenUptoPropertyId)
  assert.notEqual(edge, memo, '숨긴 경계는 그 자신이 아니다')
})
