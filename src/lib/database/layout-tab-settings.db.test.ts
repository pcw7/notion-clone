/**
 * 관련 데이터베이스 탭의 설정 — LT-5 (F-16-08): 보이는 열 · 필터 · 정렬
 *
 *   ① 열 보이기 — 저장 · 다시 켜기 · 다른 행에서도 같다 · 이름 열 끄기 · 남의 속성 · 지운 속성은 거부(함께 보낸 것도 안 쓴다) · 못 고치는 사람 ·
 *      잠긴 표 · 대상을 못 보는 편집자 · 낡은 판(`layout_conflict`)
 *   ② 자동 조건은 어떤 사용자 입력(자동 조건과 같은 마디 · OR · 빈 묶음 · `current_page` 마디)으로도 빠지거나 넓어지지 않는다 · 3층 OR 도 저장된다
 *   ③ 사람 · 관계 조건의 값 이름이 행 응답에 온다 · 새 행은 걸린 조건이 정하는 값을 받는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { query } from '../db/pool.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from './database.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow } from './row.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { CURRENT_PAGE_NODE, type FilterNode } from './filter.ts'
import { addLayoutTab, autoCondition, createLayoutTabRow, listLayoutTabs, readLayoutTabRows, updateLayoutTab, type UpdateLayoutTabInput } from './layout-tab.ts'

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
  other = await joinAs(fx.workspaceId, await createUser('탭 설정의 다른 멤버'), 'member')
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

/** 프로젝트 가 · 나 ↔ 작업 엑스 · 와이(가) · 제트(나). 작업에 글 "메모" · 체크박스 "끝" 을 더하고 탭 하나를 만든다(판 1). */
async function withTab() {
  const table = async (name: string) => {
    const made = unwrap(await createDatabase(owner(), { name: `${name} ${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }))
    const titleId = unwrap(await getSchema(owner(), made.dataSourceId)).properties.find((p) => p.type === 'title')!.id
    const row = async (title: string) =>
      unwrap(await createRow(owner(), made.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).id
    return { ...made, titleId, row }
  }
  const projects = await table('설정 프로젝트')
  const tasks = await table('설정 작업')
  const add = async (name: string, type: 'rich_text' | 'checkbox' | 'people') =>
    unwrap(await addProperty(owner(), tasks.dataSourceId, { name, type })).properties.find((p) => p.name === name)!.id
  const note = await add('메모', 'rich_text')
  const done = await add('끝', 'checkbox')
  const who = await add('담당', 'people')
  const made = unwrap(
    await addRelationProperty(owner(), projects.dataSourceId, { name: '작업들', targetDataSourceId: tasks.dataSourceId, twoWay: { name: '프로젝트' } }),
  )
  const [x, y, z] = [await tasks.row('엑스'), await tasks.row('와이'), await tasks.row('제트')]
  const [ga, na] = [await projects.row('가'), await projects.row('나')]
  unwrap(await linkRows(owner(), ga, made.propertyId, { add: [x, y] }))
  unwrap(await linkRows(owner(), na, made.propertyId, { add: [z] }))
  const added = unwrap(await addLayoutTab(owner(), projects.dataSourceId, { expectedVersion: '0', relationPropertyId: made.propertyId }))
  const ds = projects.dataSourceId
  const tabId = added.tabId
  const patch = (version: string, input: Omit<UpdateLayoutTabInput, 'expectedVersion'>, ctx = owner()) =>
    updateLayoutTab(ctx, ds, tabId, { expectedVersion: version, ...input })
  const read = async (row: string, ctx = owner()) => unwrap(await readLayoutTabRows(ctx, ds, tabId, { currentPageId: row }))
  const ids = async (row: string) => (await read(row)).rows.map((r) => r.id).sort()
  const shown = async (row: string) => (await read(row)).view.columns.filter((c) => c.visible).map((c) => c.propertyId)
  const makePrivate = async (databaseId: string, share: { userId: string; level: 'view' | 'edit' | 'full_access' }) => {
    assert.equal((await stopInheriting(owner(), databaseId)).ok, true)
    assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), databaseId, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: share.userId }, share.level)).ok, true)
  }
  return { projects, tasks, note, done, who, Q: made.syncedPropertyId!, x, y, z, ga, na, ds, tabId, viewId: added.list.tabs[0]!.viewId, patch, read, ids, shown, makePrivate }
}

const visibleInDb = async (viewId: string, propertyId: string) =>
  (await query<{ visible: boolean }>(`SELECT visible FROM view_property WHERE view_id = $1 AND property_id = $2`, [viewId, propertyId]))[0]?.visible

describe('① 보이는 열', () => {
  test('★ 끄고 켜기 — view_property 에 남고 모든 행의 탭에 같다 · 판이 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const off = unwrap(await w.patch('1', { columns: [{ propertyId: w.note, visible: false }] }))
    assert.equal(off.list.version, '2')
    assert.equal(await visibleInDb(w.viewId, w.note), false)
    assert.equal((await w.shown(w.ga)).includes(w.note), false)
    assert.equal((await w.shown(w.na)).includes(w.note), false, '다른 행에서도 같다')
    unwrap(await w.patch('2', { columns: [{ propertyId: w.note, visible: true }] }))
    assert.equal((await w.shown(w.ga)).includes(w.note), true)
  })

  test('★ 이름 끄기 · 남의 속성 · 지운 속성은 거부 — 함께 보낸 것도 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const projectTitle = w.projects.titleId
    for (const bad of [w.tasks.titleId, projectTitle, 'nope']) {
      const got = await w.patch('1', { columns: [{ propertyId: w.note, visible: false }, { propertyId: bad, visible: false }] })
      assert.equal(reasonOf(got), 'invalid_tab', bad)
    }
    unwrap(await deleteProperty(owner(), w.tasks.dataSourceId, w.done))
    assert.equal(reasonOf(await w.patch('1', { columns: [{ propertyId: w.done, visible: false }] })), 'invalid_tab', '지운 속성')
    assert.equal(await visibleInDb(w.viewId, w.note), true, '아무것도 바뀌지 않았다')
    assert.equal(unwrap(await listLayoutTabs(owner(), w.ds)).version, '1')
    assert.equal(reasonOf(await w.patch('1', { columns: [] })), 'invalid_tab', '보낸 것이 없다')
  })

  test('★ 낡은 판 · 못 고치는 사람 · 잠긴 표', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const columns = [{ propertyId: w.note, visible: false }]
    assert.equal(reasonOf(await w.patch('0', { columns })), 'layout_conflict')
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'view' })
    assert.equal(reasonOf(await w.patch('1', { columns }, other.ctx)), 'forbidden')
    assert.equal((await setDatabaseLock(owner(), w.projects.id, true)).ok, true)
    assert.equal(reasonOf(await w.patch('1', { columns })), 'locked')
    assert.equal(await visibleInDb(w.viewId, w.note), true)
  })

  test('★ 대상 표를 못 보는 편집자는 열 · 조건 · 정렬을 못 고친다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'full_access' })
    assert.equal((await stopInheriting(owner(), w.tasks.id)).ok, true)
    assert.equal((await grantAccess(owner(), w.tasks.id, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), w.tasks.id, { type: 'workspace_everyone', id: null })).ok, true)
    for (const input of [{ columns: [{ propertyId: w.note, visible: false }] }, { filter: null }, { sorts: [] }]) {
      assert.equal(reasonOf(await w.patch('1', input, other.ctx)), 'not_found')
    }
  })
})

describe('② 자동 조건은 빠지지 않는다', () => {
  test('★ 어떤 사용자 조건도 다른 행의 것을 끌어오지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const equals = (title: string): FilterNode => ({ property_id: w.tasks.titleId, operator: 'equals', value: title })
    const current: FilterNode = { property_id: w.Q, operator: 'contains', value: CURRENT_PAGE_NODE }
    const inputs: (FilterNode | null)[] = [
      current,
      { op: 'or', children: [equals('제트'), current] },
      { op: 'or', children: [equals('제트'), equals('엑스')] },
      { op: 'and', children: [current, current] },
      { op: 'and', children: [] },
      { property_id: w.Q, operator: 'is_not_empty' },
      null,
    ]
    let version = 1
    for (const filter of inputs) {
      unwrap(await w.patch(String(version), { filter }))
      version += 1
      const got = await w.ids(w.ga)
      assert.equal(got.includes(w.z), false, JSON.stringify(filter))
      const [stored] = await query<{ filter: { op: string; children: unknown[] } }>(`SELECT filter FROM view WHERE id = $1`, [w.viewId])
      assert.deepEqual(stored!.filter.children[0], autoCondition(w.Q), JSON.stringify(filter))
    }
    assert.deepEqual(await w.ids(w.ga), [w.x, w.y].sort())
  })

  test('★ OR 루트 3층(패널이 만들 수 있는 가장 깊은 것)도 저장된다 · 4층은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const leaf: FilterNode = { property_id: w.tasks.titleId, operator: 'equals', value: '엑스' }
    const three: FilterNode = { op: 'or', children: [leaf, { op: 'and', children: [leaf, { op: 'or', children: [leaf] }] }] }
    unwrap(await w.patch('1', { filter: three }))
    assert.deepEqual(await w.ids(w.ga), [w.x])
    assert.deepEqual(unwrap(await listLayoutTabs(owner(), w.ds)).tabs[0]!.filter, three, '자기 몫만 그대로')
    assert.equal(reasonOf(await w.patch('2', { filter: { op: 'or', children: [three, leaf] } })), 'invalid_filter')
  })
})

describe('③ 이름 · 새 행', () => {
  test('★ 사람 · 관계 조건의 값 이름이 행 응답에 온다(행이 하나도 안 맞아도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const filter: FilterNode = {
      op: 'and',
      children: [
        { property_id: w.who, operator: 'contains', value: other.userId },
        { property_id: w.Q, operator: 'contains', value: w.na },
      ],
    }
    unwrap(await w.patch('1', { filter }))
    const got = await w.read(w.ga)
    assert.deepEqual(got.rows, [])
    assert.equal(got.extras.peopleNames[other.userId], '탭 설정의 다른 멤버')
    assert.equal(got.extras.relationLabels[w.na], '나')
  })

  test('★ 새 행 — 조건이 값 하나를 정하면 채우고(표와 같게) · 못 정하면 조건 밖으로 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const cell = async (rowId: string, propertyId: string) =>
      (await query<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId]))[0]?.value
    unwrap(await w.patch('1', { filter: { property_id: w.done, operator: 'equals', value: true } }))
    const filled = unwrap(await createLayoutTabRow(owner(), w.ds, w.tabId, { currentPageId: w.ga }))
    assert.match(JSON.stringify(await cell(filled.rowId, w.done)), /true/)
    assert.deepEqual(await w.ids(w.ga), [filled.rowId])

    unwrap(await w.patch('2', { filter: { property_id: w.note, operator: 'is_not_empty' } }))
    const outside = unwrap(await createLayoutTabRow(owner(), w.ds, w.tabId, { currentPageId: w.ga }))
    assert.equal((await w.ids(w.ga)).includes(outside.rowId), false, '행은 만들어지고 조건 밖이다')
    assert.equal((await query(`SELECT 1 FROM relation_edge WHERE from_page_id = $1 AND to_page_id = $2`, [outside.rowId, w.ga])).length, 1, '이어져 있다')
  })
})
