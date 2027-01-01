/**
 * 관련 데이터베이스 탭 — LT-3 (F-16-08): 탭 안의 새 행(relation 자동 연결) · 첫 생성 경쟁
 *
 * 이 파일이 지키는 것.
 *
 *   ① 새 행 자동 연결 — 대상 표에 행이 서고, 그 행의 짝(Q)에 현재 행이 들어가며, 양방향이라 현재 행의 P 에도 선다 · 다른 행의 탭에는 보이지 않는다 ·
 *      제목을 주면 제목이 선다
 *   ② 거부 — 다른 소스의 행 · 휴지통의 행을 현재 행으로 주면 `not_found`(행이 남지 않는다) · 대상 표에 만들 권한이 없으면 `forbidden`(행이 남지 않는다) ·
 *      탭이 `ok` 가 아니면 `not_found`
 *   ③ `canCreate` — 행 응답이 보는 사람마다 "만들 수 있는가"를 싣는다(현재 행이 없으면 거짓)
 *   ④ **첫 생성 경쟁** — 머리가 없을 때(버전 `'0'`) 같은 탭 추가를 동시에 둘 보내면 정확히 하나만 성공하고 탭은 하나다
 *
 * 반사실: `linkRowsIn` 호출을 빼면 ① 의 DB 단언(엣지)이, `createRowIn` 의 거부를 무시하면 ② 의 "행이 남지 않는다"가, 첫 생성 잠금(`openForWrite` 의
 * 소스 행 잠금)을 빼면 ④ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { query } from '../db/pool.ts'
import { textRun } from '../contracts/rich-text.ts'
import { asBlockId } from '../ids.ts'
import { trashPage } from '../block/trash.ts'
import { createDatabase, getDatabase } from './database.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow, updateCells } from './row.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { addLayoutTab, createLayoutTabRow, listLayoutTabs, readLayoutTabRows } from './layout-tab.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  other = await joinAs(fx.workspaceId, await createUser('새 행의 다른 멤버'), 'member')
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
const reasonOf = (r: { ok: boolean; reason?: string }) => (r.ok ? undefined : r.reason)
const owner = () => fx.owner.ctx

/** 프로젝트(레이아웃의 소스) ↔ 작업(대상 표) 양방향 relation. 프로젝트 가 · 나, 작업 엑스(가의 것). */
async function world() {
  const table = async (name: string) => {
    const made = unwrap(await createDatabase(owner(), { name: `${name} ${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }))
    const titleId = unwrap(await getSchema(owner(), made.dataSourceId)).properties.find((p) => p.type === 'title')!.id
    const row = async (title: string) =>
      unwrap(await createRow(owner(), made.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).id
    return { ...made, titleId, row }
  }
  const projects = await table('프로젝트')
  const tasks = await table('작업')
  const made = unwrap(
    await addRelationProperty(owner(), projects.dataSourceId, { name: '작업들', targetDataSourceId: tasks.dataSourceId, twoWay: { name: '프로젝트' } }),
  )
  const P = made.propertyId
  const Q = made.syncedPropertyId!
  const x = await tasks.row('엑스')
  const [ga, na] = [await projects.row('가'), await projects.row('나')]
  unwrap(await linkRows(owner(), ga, P, { add: [x] }))
  const makePrivate = async (databaseId: string, share?: { userId: string; level: 'view' | 'edit' | 'full_access' }) => {
    assert.equal((await stopInheriting(owner(), databaseId)).ok, true)
    assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), databaseId, { type: 'workspace_everyone', id: null })).ok, true)
    if (share !== undefined) assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: share.userId }, share.level)).ok, true)
  }
  const added = unwrap(await addLayoutTab(owner(), projects.dataSourceId, { expectedVersion: '0', relationPropertyId: P }))
  return { projects, tasks, P, Q, x, ga, na, makePrivate, tabId: added.tabId }
}

type World = Awaited<ReturnType<typeof world>>

const count = async (dataSourceId: string) =>
  Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM page WHERE data_source_id = $1 AND is_template = false`, [dataSourceId]))[0]!.n)
const edges = async (propertyId: string, from: string) =>
  (await query<{ to_page_id: string }>(`SELECT to_page_id FROM relation_edge WHERE property_id = $1 AND from_page_id = $2`, [propertyId, from])).map((r) => r.to_page_id)
const rowIds = async (w: World, currentPageId: string | null, ctx = owner()) => {
  const read = unwrap(await readLayoutTabRows(ctx, w.projects.dataSourceId, w.tabId, { currentPageId }))
  return { ids: read.rows.map((r) => r.id).sort(), canCreate: read.canCreate }
}

describe('① 새 행 자동 연결', () => {
  test('★ 대상 표에 행이 서고 짝(Q)에 현재 행이 들어가며 현재 행의 P 에도 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const before = await count(w.tasks.dataSourceId)
    const { rowId } = unwrap(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.na }))
    assert.equal(await count(w.tasks.dataSourceId), before + 1)
    assert.deepEqual(await edges(w.Q, rowId), [w.na], '새 행의 짝(Q) = 현재 행')
    assert.deepEqual(await edges(w.P, w.na), [rowId], '양방향 — 현재 행의 P 에도 선다')
    assert.deepEqual((await rowIds(w, w.na)).ids, [rowId], '나 의 탭에 곧바로 보인다')
    assert.deepEqual((await rowIds(w, w.ga)).ids, [w.x], '가 의 탭은 그대로')
  })

  test('제목을 주면 제목이 서고, 공백뿐이면 빈 제목이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const named = unwrap(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga, title: '  새   작업 ' }))
    const read = unwrap(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga }))
    assert.equal(read.rows.find((r) => r.id === named.rowId)?.title, '새 작업')
    const blank = unwrap(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga, title: '   ' }))
    assert.equal(read.rows.length + 1, (await rowIds(w, w.ga)).ids.length)
    assert.deepEqual(await edges(w.Q, blank.rowId), [w.ga])
  })
})

describe('② 거부', () => {
  test('★ 다른 소스의 행 · 휴지통의 행 · 없는 행을 현재 행으로 주면 not_found 이고 행이 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const before = await count(w.tasks.dataSourceId)
    // 대상 표의 행(다른 소스)
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.x })), 'not_found')
    // 없는 행
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: '00000000-0000-4000-8000-000000000000' })), 'not_found')
    // 휴지통의 행
    const gone = await w.projects.row('지운 프로젝트')
    await trashPage(owner(), asBlockId(gone))
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: gone })), 'not_found')
    assert.equal(await count(w.tasks.dataSourceId), before, '거부는 아무 행도 남기지 않는다')
  })

  test('★ 대상 표에 만들 권한이 없는 사람은 forbidden 이고 행이 남지 않는다 · 만들 수 없다는 canCreate 가 거짓이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'view' })
    await w.makePrivate(w.tasks.id, { userId: other.userId, level: 'view' })
    const before = await count(w.tasks.dataSourceId)
    assert.equal(reasonOf(await createLayoutTabRow(other.ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'forbidden')
    assert.equal(await count(w.tasks.dataSourceId), before)
    assert.deepEqual(await edges(w.P, w.ga), [w.x])
    // 읽기는 된다 — 버튼만 없다
    const seen = await rowIds(w, w.ga, other.ctx)
    assert.deepEqual(seen.ids, [w.x])
    assert.equal(seen.canCreate, false)
    // 편집 권한을 주면 생긴다
    assert.equal((await grantAccess(owner(), w.tasks.id, { type: 'user', id: other.userId }, 'edit')).ok, true)
    assert.equal((await rowIds(w, w.ga, other.ctx)).canCreate, true)
    unwrap(await createLayoutTabRow(other.ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga }))
  })

  test('★ 탭이 ok 가 아니면(P 를 지웠다) not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.equal((await deleteProperty(owner(), w.projects.dataSourceId, w.P)).ok, true)
    assert.equal(unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId)).tabs[0]!.state, 'config_error')
    const before = await count(w.tasks.dataSourceId)
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found')
    assert.equal(await count(w.tasks.dataSourceId), before)
  })

  test('남의 소스의 탭 id · 모르는 탭 id 는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.tasks.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found')
    assert.equal(reasonOf(await createLayoutTabRow(owner(), w.projects.dataSourceId, '00000000-0000-4000-8000-000000000000', { currentPageId: w.ga })), 'not_found')
  })
})

describe('③ canCreate', () => {
  test('현재 행이 없으면 거짓 · 있으면 만들 수 있는 사람에게 참', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.equal((await rowIds(w, null)).canCreate, false)
    assert.equal((await rowIds(w, w.ga)).canCreate, true)
  })
})

describe('⑤ 탭에서 고치기(LT-4) — 권한 · 보이는 열 전부의 보조 값', () => {
  const read = async (w: World, ctx = owner()) => unwrap(await readLayoutTabRows(ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga }))

  test('★ 행 응답의 access 는 데이터베이스 화면과 같은 getDatabase 의 답 — 편집자 · 읽기만 · 행 하나만 편집', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const editor = await read(w)
    assert.deepEqual(editor.access, { canViewAllRows: true, canEditContent: true, canCreateRows: true, canEditStructure: true })

    await w.makePrivate(w.tasks.id, { userId: other.userId, level: 'view' })
    const viewer = await read(w, other.ctx)
    assert.deepEqual(viewer.access, { canViewAllRows: true, canEditContent: false, canCreateRows: false, canEditStructure: false })

    // 행 하나에만 편집을 더해도 표의 권한은 읽기다(데이터베이스 화면과 같다)
    assert.equal((await grantAccess(owner(), w.x, { type: 'user', id: other.userId }, 'edit')).ok, true)
    const partial = await read(w, other.ctx)
    const database = unwrap(await getDatabase(other.ctx, w.tasks.id))
    assert.deepEqual(partial.access, database.access)
    assert.equal(partial.access.canEditContent, false)
    assert.deepEqual(partial.rows.map((r) => r.id), [w.x])
  })

  test('★ 앞의 4개를 넘는 열의 보조 값도 싣고, 수식의 계획에는 열이 모두 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (const name of ['하나', '둘', '셋', '넷']) unwrap(await addProperty(owner(), w.tasks.dataSourceId, { name, type: 'number' }))
    const schema = unwrap(await addProperty(owner(), w.tasks.dataSourceId, { name: '담당', type: 'people' }))
    const who = schema.properties.find((p) => p.name === '담당')!.id
    unwrap(await updateCells(owner(), w.x, { cells: [{ propertyId: who, value: { type: 'people', people: [{ id: other.userId }] } }] }))
    const page = await read(w)
    assert.ok(page.view.columns.filter((c) => c.visible).findIndex((c) => c.propertyId === who) > 4, '담당은 다섯째보다 뒤다')
    assert.equal(page.extras.peopleNames[other.userId], '새 행의 다른 멤버')
    assert.deepEqual(
      page.formulaPlan.sources.map((s) => s.id),
      page.view.columns.map((c) => c.propertyId),
    )
  })

  test('새 행의 답은 이어진 뒤의 행이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const created = unwrap(await createLayoutTabRow(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.na }))
    assert.equal(created.row.id, created.rowId)
    assert.equal((created.row.properties[w.Q] as { count?: number }).count, 1)
  })
})

describe('④ 첫 생성 경쟁', () => {
  test('★ 머리가 없을 때 같은 탭 추가를 동시에 둘 보내면 정확히 하나만 성공하고 탭은 하나다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // `world()` 는 이미 탭을 만들었으므로 머리 없는 세계를 따로 만든다
    const projects = unwrap(await createDatabase(owner(), { name: `경쟁 ${Date.now()}` }))
    const tasks = unwrap(await createDatabase(owner(), { name: `경쟁 작업 ${Date.now()}` }))
    const made = unwrap(await addRelationProperty(owner(), projects.dataSourceId, { name: '작업들', targetDataSourceId: tasks.dataSourceId, twoWay: { name: '프로젝트' } }))
    const fresh = { ds: projects.dataSourceId, P: made.propertyId }
    assert.equal(unwrap(await listLayoutTabs(owner(), fresh.ds)).version, '0')
    const results = await Promise.all([
      addLayoutTab(owner(), fresh.ds, { expectedVersion: '0', relationPropertyId: fresh.P }),
      addLayoutTab(owner(), fresh.ds, { expectedVersion: '0', relationPropertyId: fresh.P }),
    ])
    const winners = results.filter((r) => r.ok)
    const losers = results.filter((r) => !r.ok)
    assert.equal(winners.length, 1, `정확히 하나만 성공해야 한다: ${JSON.stringify(results.map((r) => (r.ok ? 'ok' : r.reason)))}`)
    assert.equal(reasonOf(losers[0]!), 'layout_conflict')
    assert.equal(unwrap(await listLayoutTabs(owner(), fresh.ds)).tabs.length, 1)
    assert.equal(
      Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM layout_tab WHERE data_source_id = $1 AND kind = 'linked_view'`, [fresh.ds]))[0]!.n),
      1,
    )
  })
})
