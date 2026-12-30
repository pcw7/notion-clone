/**
 * 관련 데이터베이스 탭 — LT-1 (F-16-08 · F-16-06)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 탭 만들기 — 머리(lazy) · 뷰(`owner_kind='layout_tab'` · 데이터베이스에 붙지 않는다 · 표 · 자동 조건) · 탭 행이 한 번에 선다 · 이름은 대상 표의
 *      이름 · 맨 뒤 · 버전이 오른다 · 탭을 지우면 뷰도 함께 사라진다
 *   ② 거부 — 한쪽 relation · 남의 소스의 속성 · relation 이 아닌 속성 · 모르는 속성 · 상한
 *   ③ **VW2** — 탭 뷰는 DB 의 뷰 탭 목록 · 뷰 읽기 · 고치기 · 옮기기 · 지우기 · 열 · 공개 표에 없다 · 두 번째 그물(`database_id` NULL)
 *   ④ `current_page` — 행 A 로 물으면 A 와 이어진 행만 · B 는 B 의 것만 · 현재 행이 없으면 0 · 보통 뷰에는 거부 · 사용자 조건과 AND ·
 *      자동 조건은 지우지 못한다(저장된 필터를 지워도 읽을 때 다시 붙는다)
 *   ⑤ **보는 사람 기준** — 대상을 볼 수 없으면 목록에서 빠지고 직접 질의도 `not_found` · 볼 수 없는 행 · 다른 소스의 행을 현재 행으로 주면
 *      `not_found` · 구조를 못 고치는 사람은 만들기 · 고치기 · 지우기가 거부된다
 *   ⑥ 상태 — P 를 지우면 `config_error`(편집자에게만) · 대상이 휴지통이면 `inaccessible`(편집자에게만) · 복원되면 `ok` · 구조는 파생
 *   ⑦ 낙관적 잠금 — 낡은 버전으로 순서를 바꾸면 충돌 · 순서 바꾸기는 모든 탭을 받는다
 *   ⑧ 데이터베이스 복제가 탭을 함께 옮긴다(대상이 다른 데이터베이스여도 뷰가 따라간다)
 *
 * 반사실(HANDOFF §3.3): 목록의 보는 사람 판정을 빼면 ⑤ 의 첫 시험이, `currentPageId` 의 행 열람 검사를 빼면 ⑤ 의 둘째 · 셋째가, 현재 행이 없을 때
 * 조건을 참으로 두면 ④ 의 "0" 이, 뷰 목록에서 `owner_kind` 를 빼면 ③ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { query } from '../db/pool.ts'
import { textRun } from '../contracts/rich-text.ts'
import { asBlockId } from '../ids.ts'
import { restorePage, trashPage } from '../block/trash.ts'
import { createDatabase } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import { addDataSource } from './data-source.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow } from './row.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { CURRENT_PAGE_NODE, type FilterNode } from './filter.ts'
import { updateView } from './view.ts'
import { deleteView, moveView } from './view-tabs.ts'
import { getView, listViews } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'
import {
  addLayoutTab,
  autoCondition,
  deleteLayoutTab,
  listLayoutTabs,
  MAX_LAYOUT_TABS,
  readLayoutTabRows,
  reorderLayoutTabs,
  updateLayoutTab,
} from './layout-tab.ts'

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
  other = await joinAs(fx.workspaceId, await createUser('탭의 다른 멤버'), 'member')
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

/**
 * 프로젝트(레이아웃의 소스) ↔ 작업(대상 표) 양방향 relation. 프로젝트 가 · 나, 작업 엑스 · 와이 · 제트.
 * 가 → 엑스 · 와이, 나 → 제트. `P` = 프로젝트의 "작업들", `Q` = 작업의 "프로젝트".
 */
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
  const [x, y, z] = [await tasks.row('엑스'), await tasks.row('와이'), await tasks.row('제트')]
  const [ga, na] = [await projects.row('가'), await projects.row('나')]
  unwrap(await linkRows(owner(), ga, P, { add: [x, y] }))
  unwrap(await linkRows(owner(), na, P, { add: [z] }))
  const makePrivate = async (databaseId: string, share?: { userId: string; level: 'view' | 'edit' | 'full_access' }) => {
    assert.equal((await stopInheriting(owner(), databaseId)).ok, true)
    assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), databaseId, { type: 'workspace_everyone', id: null })).ok, true)
    if (share !== undefined) assert.equal((await grantAccess(owner(), databaseId, { type: 'user', id: share.userId }, share.level)).ok, true)
  }
  return { projects, tasks, P, Q, x, y, z, ga, na, makePrivate }
}

type World = Awaited<ReturnType<typeof world>>

/** 탭 하나를 만든 세계 — 첫 버전은 `'0'`(머리가 없다). */
async function withTab() {
  const w = await world()
  const added = unwrap(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: '0', relationPropertyId: w.P }))
  return { ...w, tabId: added.tabId, list: added.list, tab: added.list.tabs[0]! }
}

const rowsOf = async (w: World, tabId: string, currentPageId: string | null, ctx = owner()) => {
  const read = await readLayoutTabRows(ctx, w.projects.dataSourceId, tabId, { currentPageId })
  return read.ok ? { ok: true as const, ids: read.value.rows.map((r) => r.id).sort(), value: read.value } : { ok: false as const, reason: read.reason }
}

describe('① 탭 만들기', () => {
  test('★ 머리(lazy) · 뷰 · 탭이 한 번에 서고 이름 · 순서 · 버전이 맞다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const before = unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))
    assert.equal(before.version, '0')
    assert.equal(before.structure, 'simple')
    assert.deepEqual(before.tabs, [])
    assert.equal((await query(`SELECT 1 FROM page_layout WHERE data_source_id = $1`, [w.projects.dataSourceId])).length, 0, '머리는 lazy')

    const added = unwrap(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: '0', relationPropertyId: w.P }))
    assert.equal(added.list.version, '1', '방금 만든 머리는 첫 버전')
    assert.equal(added.list.structure, 'tabbed')
    const tab = added.list.tabs[0]!
    assert.equal(tab.id, added.tabId)
    assert.equal(tab.state, 'ok')
    assert.equal(tab.relationPropertyId, w.P)
    assert.equal(tab.targetDataSourceId, w.tasks.dataSourceId)
    assert.match(tab.name, /^작업 /, '이름은 대상 표의 이름')
    assert.equal(tab.filter, null, '사용자 조건은 없다 — 자동 조건은 들어 있지 않다')

    const [view] = await query<{ owner_kind: string; database_id: string | null; data_source_id: string; type: string; filter: FilterNode }>(
      `SELECT owner_kind, database_id, data_source_id, type, filter FROM view WHERE id = $1`,
      [tab.viewId],
    )
    assert.equal(view!.owner_kind, 'layout_tab')
    assert.equal(view!.database_id, null, '탭 뷰는 데이터베이스에 붙지 않는다')
    assert.equal(view!.data_source_id, w.tasks.dataSourceId)
    assert.equal(view!.type, 'table')
    assert.deepEqual(view!.filter, { op: 'and', children: [autoCondition(w.Q)] })
    const props = await query(`SELECT 1 FROM view_property WHERE view_id = $1`, [tab.viewId])
    assert.ok(props.length >= 2, '대상 표의 속성이 보이는 채로 시드된다(VW3)')

    const tabs = await query<{ kind: string; order_idx: string }>(`SELECT kind, order_idx FROM layout_tab WHERE data_source_id = $1 ORDER BY order_idx`, [w.projects.dataSourceId])
    assert.deepEqual(tabs.map((r) => r.kind), ['content', 'linked_view'], '맨 뒤')

    // 둘째 탭 — 버전이 오르고 뒤에 선다
    const second = unwrap(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: '1', relationPropertyId: w.P, name: '  내 작업  ' }))
    assert.equal(second.list.version, '2')
    assert.deepEqual(second.list.tabs.map((x) => x.name).slice(1), ['내 작업'])
    assert.equal(second.list.tabs[1]!.id, second.tabId)
  })

  test('탭을 지우면 탭과 뷰가 함께 사라지고 버전이 오른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const removed = unwrap(await deleteLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '1' }))
    assert.deepEqual(removed.list.tabs, [])
    assert.equal(removed.list.structure, 'simple')
    assert.equal(removed.list.version, '2')
    assert.equal((await query(`SELECT 1 FROM view WHERE id = $1`, [w.tab.viewId])).length, 0)
    assert.equal((await query(`SELECT 1 FROM layout_tab WHERE id = $1`, [w.tabId])).length, 0)
    assert.equal(reasonOf(await deleteLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2' })), 'not_found')
  })

  test('이름 · 아이콘 바꾸기 — 이모지만 · 빈 이름은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const renamed = unwrap(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '1', name: ' 할 일 ', icon: { emoji: '✅' } }))
    assert.equal(renamed.list.tabs[0]!.name, '할 일')
    assert.deepEqual(renamed.list.tabs[0]!.icon, { type: 'emoji', emoji: '✅' })
    assert.equal(renamed.list.version, '2')
    assert.equal(reasonOf(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', name: '   ' })), 'invalid_tab')
    assert.equal(reasonOf(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', icon: { type: 'file', file_id: '00000000-0000-4000-8000-000000000000' } })), 'invalid_tab')
    assert.equal(reasonOf(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2' })), 'invalid_tab', '바꿀 것이 없다')
    const cleared = unwrap(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', icon: null }))
    assert.equal(cleared.list.tabs[0]!.icon, null)
  })
})

describe('② 거부', () => {
  test('★ 한쪽 relation · 남의 소스의 속성 · relation 이 아닌 속성 · 모르는 속성', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const oneWay = unwrap(await addRelationProperty(owner(), w.projects.dataSourceId, { name: '한쪽', targetDataSourceId: w.tasks.dataSourceId })).propertyId
    const number = unwrap(await addProperty(owner(), w.projects.dataSourceId, { name: '수', type: 'number' })).properties.find((p) => p.name === '수')!.id
    const ds = w.projects.dataSourceId
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: oneWay })), 'relation_not_two_way')
    // 남의 소스의 속성 — 대상 표의 Q 는 프로젝트 레이아웃의 속성이 아니다
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: w.Q })), 'invalid_tab')
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: number })), 'invalid_tab')
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: 'nope' })), 'invalid_tab')
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: w.P, name: '  ' })), 'invalid_tab')
    assert.equal((await query(`SELECT 1 FROM page_layout WHERE data_source_id = $1`, [ds])).length, 0, '거부가 머리를 남기지 않는다')
    // 같은 표가 대상이어도 한쪽이면 거부, 두 쪽이 맞물리면 통과(자기 표의 양방향)
    const self = unwrap(await addRelationProperty(owner(), ds, { name: '관련', targetDataSourceId: ds, twoWay: { name: '역관련' } }))
    unwrap(await addLayoutTab(owner(), ds, { expectedVersion: '0', relationPropertyId: self.propertyId }))
  })

  test('상한 — 탭은 MAX_LAYOUT_TABS 개까지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    let version = '0'
    for (let i = 0; i < MAX_LAYOUT_TABS; i += 1) {
      const added = unwrap(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: version, relationPropertyId: w.P, name: `탭 ${i}` }))
      version = added.list.version
    }
    assert.equal(reasonOf(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: version, relationPropertyId: w.P })), 'too_many_tabs')
  })
})

describe('③ VW2 — 탭 뷰는 어디에도 새지 않는다', () => {
  test('★ 뷰 탭 목록 · 읽기 · 고치기 · 옮기기 · 지우기 · 열', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const viewId = w.tab.viewId
    for (const databaseId of [w.projects.id, w.tasks.id]) {
      const listed = unwrap(await listViews(owner(), databaseId))
      assert.equal(listed.some((v) => v.id === viewId), false, '뷰 탭 목록에 없다')
    }
    // 지금 소스의 주인 · 대상 둘 다 뷰는 하나(기본 표)뿐이다
    assert.equal(unwrap(await listViews(owner(), w.tasks.id)).length, 1)
    assert.equal(reasonOf(await getView(owner(), viewId)), 'not_found')
    assert.equal(reasonOf(await updateView(owner(), viewId, { name: '새어 나감' })), 'not_found')
    assert.equal(reasonOf(await deleteView(owner(), viewId)), 'not_found')
    assert.equal(reasonOf(await moveView(owner(), viewId, null)), 'not_found')
    assert.equal(reasonOf(await setViewColumn(owner(), viewId, w.tasks.titleId, { visible: false })), 'not_found')
    // 어느 데이터베이스에도 붙지 않는다 — `database_id` 로 읽는 모든 목록의 두 번째 그물
    assert.equal((await query(`SELECT 1 FROM view WHERE owner_kind = 'layout_tab' AND database_id IS NOT NULL`)).length, 0)
    assert.equal((await query(`SELECT 1 FROM view WHERE database_id = $1 AND id = $2`, [w.tasks.id, viewId])).length, 0)
  })
})

describe('④ current_page — "현재 행"으로 거른다', () => {
  test('★ 행 A 는 A 의 것만 · B 는 B 의 것만 · 현재 행이 없으면 0', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort())
    assert.deepEqual((await rowsOf(w, w.tabId, w.na)).ids, [w.z])
    const none = await rowsOf(w, w.tabId, null)
    assert.equal(none.ok, true)
    assert.deepEqual(none.ok ? none.ids : null, [], '현재 행이 없으면 아무것도 맞지 않는다 — 모든 행을 보여 주지 않는다')
    const read = await rowsOf(w, w.tabId, w.ga)
    assert.ok(read.ok && read.value.view.columns.length >= 2, '컬럼도 함께')
  })

  test('★ 보통 DB 뷰 · 사용자 필터에 current_page 는 거부 · 탭 뷰의 사용자 조건은 AND', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const viewsOfTasks = unwrap(await listViews(owner(), w.tasks.id))
    const rejected = await updateView(owner(), viewsOfTasks[0]!.id, { filter: { property_id: w.Q, operator: 'contains', value: CURRENT_PAGE_NODE } })
    assert.equal(reasonOf(rejected), 'invalid_filter', '보통 DB 뷰는 current_page 를 받지 않는다')

    // 사용자가 더한 조건 — 제목이 "엑스" 인 것만 → 가 의 작업 중 엑스뿐
    const narrowed = unwrap(
      await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, {
        expectedVersion: '1',
        filter: { property_id: w.tasks.titleId, operator: 'equals', value: '엑스' },
      }),
    )
    assert.deepEqual(narrowed.list.tabs[0]!.filter, { property_id: w.tasks.titleId, operator: 'equals', value: '엑스' }, '자기 몫만 돌려준다')
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x])
    assert.deepEqual((await rowsOf(w, w.tabId, w.na)).ids, [], '나 의 작업(제트)은 조건에 안 맞는다')
    const [stored] = await query<{ filter: { op: string; children: unknown[] } }>(`SELECT filter FROM view WHERE id = $1`, [w.tab.viewId])
    assert.deepEqual(stored!.filter.children[0], autoCondition(w.Q), '자동 조건이 맨 앞 · 사용자 조건이 뒤')

    // 사용자 조건에 틀린 속성 · 틀린 연산자는 거부
    assert.equal(reasonOf(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', filter: { property_id: 'nope', operator: 'equals', value: 'x' } })), 'invalid_filter')
    assert.equal(reasonOf(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', sorts: [{ property_id: 'nope', direction: 'asc' }] })), 'invalid_sorts')

    // 사용자 조건을 비워도 자동 조건은 남는다
    unwrap(await updateLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '2', filter: null }))
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort())
  })

  test('★ 자동 조건은 지우지 못한다 — 저장된 필터를 지워도 읽을 때 다시 붙는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await query(`UPDATE view SET filter = NULL WHERE id = $1`, [w.tab.viewId])
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort(), '모든 행이 아니다')
    assert.deepEqual((await rowsOf(w, w.tabId, w.na)).ids, [w.z])
    assert.equal((unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))).tabs[0]!.filter, null)
  })
})

describe('⑤ 보는 사람 기준 — 권한', () => {
  test('★ 대상을 볼 수 없는 사람에게는 탭이 목록에서 빠지고 직접 질의도 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await w.makePrivate(w.tasks.id)
    const seen = unwrap(await listLayoutTabs(other.ctx, w.projects.dataSourceId))
    assert.deepEqual(seen.tabs, [], '빈 탭으로 보이지 않는다 — 이름도 정보다')
    assert.equal(seen.structure, 'simple')
    assert.equal(JSON.stringify(seen).includes('작업'), false)
    assert.equal(reasonOf(await readLayoutTabRows(other.ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found')
    // 소유자는 그대로 본다
    assert.equal(unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId)).tabs.length, 1)
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort())
  })

  test('★ 대상의 일부 행만 볼 수 있으면 그 행만 — 행 단위로 거른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    // 엑스만 비공개 — 다른 멤버에게는 와이만 보인다
    assert.equal((await stopInheriting(owner(), w.x)).ok, true)
    assert.equal((await grantAccess(owner(), w.x, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), w.x, { type: 'workspace_everyone', id: null })).ok, true)
    const read = await readLayoutTabRows(other.ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })
    assert.deepEqual(unwrap(read).rows.map((r) => r.id), [w.y])
  })

  test('★ 현재 행 — 볼 수 없는 행 · 다른 소스의 행 · 휴지통의 행은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    // 가 를 비공개로 — 다른 멤버는 가 로 물을 수 없다
    assert.equal((await stopInheriting(owner(), w.ga)).ok, true)
    assert.equal((await grantAccess(owner(), w.ga, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner(), w.ga, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal(reasonOf(await readLayoutTabRows(other.ctx, w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found')
    assert.equal((await rowsOf(w, w.tabId, w.na, other.ctx)).ok, true, '볼 수 있는 행은 된다')
    // 다른 데이터 소스의 행(작업) 을 현재 행으로 — 소유자도 not_found
    assert.equal((await rowsOf(w, w.tabId, w.x)).ok, false)
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.x })), 'not_found')
    // 휴지통의 행
    await trashPage(owner(), asBlockId(w.na))
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.na })), 'not_found')
    // uuid 가 아닌 값
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: 'x' })), 'not_found')
  })

  test('★ 구조를 못 고치는 사람은 만들기 · 고치기 · 지우기 · 순서가 거부된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'view' })
    const ds = w.projects.dataSourceId
    // 볼 수는 있다
    const listed = unwrap(await listLayoutTabs(other.ctx, ds))
    assert.equal(listed.canEdit, false)
    assert.equal(listed.tabs.length, 1)
    assert.equal(reasonOf(await addLayoutTab(other.ctx, ds, { expectedVersion: '1', relationPropertyId: w.P })), 'forbidden')
    assert.equal(reasonOf(await updateLayoutTab(other.ctx, ds, w.tabId, { expectedVersion: '1', name: '남의 이름' })), 'forbidden')
    assert.equal(reasonOf(await reorderLayoutTabs(other.ctx, ds, { expectedVersion: '1', order: [w.tabId] })), 'forbidden')
    assert.equal(reasonOf(await deleteLayoutTab(other.ctx, ds, w.tabId, { expectedVersion: '1' })), 'forbidden')
    assert.equal(unwrap(await listLayoutTabs(owner(), ds)).tabs.length, 1, '아무것도 바뀌지 않았다')
    // 볼 수도 없는 사람은 존재도 모른다
    await assert.doesNotReject(async () => {
      assert.equal(reasonOf(await listLayoutTabs((await joinAs(fx.workspaceId, await createUser('밖'), 'member')).ctx, w.tasks.dataSourceId)), undefined)
    })
  })

  test('잠긴 데이터베이스는 탭을 못 고친다(구조) — 읽기는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    assert.equal((await setDatabaseLock(owner(), w.projects.id, true)).ok, true)
    assert.equal(reasonOf(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: '1', relationPropertyId: w.P })), 'locked')
    assert.equal(reasonOf(await deleteLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '1' })), 'locked')
    assert.equal(unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId)).tabs.length, 1)
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort())
  })
})

describe('⑥ 상태 · 구조', () => {
  test('★ P 를 지우면 config_error — 편집자에게만 · 보는 사람에게는 빠진다 · 자동으로 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'view' })
    unwrap(await deleteProperty(owner(), w.projects.dataSourceId, w.P))
    const editor = unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))
    assert.equal(editor.tabs.length, 1)
    assert.equal(editor.tabs[0]!.state, 'config_error')
    assert.equal(editor.structure, 'tabbed', '편집자에게는 탭이 보인다')
    const viewer = unwrap(await listLayoutTabs(other.ctx, w.projects.dataSourceId))
    assert.deepEqual(viewer.tabs, [])
    assert.equal(viewer.structure, 'simple', '보는 사람에게 탭이 없으면 단순')
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found', '구성이 깨진 탭은 행을 주지 않는다')
    assert.equal((await query(`SELECT 1 FROM layout_tab WHERE id = $1`, [w.tabId])).length, 1, '자동으로 지우지 않는다')
    // 편집자는 지울 수 있다
    unwrap(await deleteLayoutTab(owner(), w.projects.dataSourceId, w.tabId, { expectedVersion: '1' }))
  })

  test('★ Q(짝) 를 지워도 config_error', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    unwrap(await deleteProperty(owner(), w.tasks.dataSourceId, w.Q))
    const editor = unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))
    assert.equal(editor.tabs[0]!.state, 'config_error')
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found', '짝이 없으면 모든 행이 아니라 거부')
  })

  test('★ 대상이 휴지통이면 inaccessible(편집자에게만) · 복원되면 저절로 ok', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    await w.makePrivate(w.projects.id, { userId: other.userId, level: 'view' })
    await trashPage(owner(), asBlockId(w.tasks.id))
    const editor = unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))
    assert.equal(editor.tabs[0]!.state, 'inaccessible')
    assert.deepEqual(unwrap(await listLayoutTabs(other.ctx, w.projects.dataSourceId)).tabs, [])
    assert.equal(reasonOf(await readLayoutTabRows(owner(), w.projects.dataSourceId, w.tabId, { currentPageId: w.ga })), 'not_found')
    await restorePage(owner(), asBlockId(w.tasks.id))
    const back = unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId))
    assert.equal(back.tabs[0]!.state, 'ok')
    assert.equal(unwrap(await listLayoutTabs(other.ctx, w.projects.dataSourceId)).tabs.length, 1)
    assert.deepEqual((await rowsOf(w, w.tabId, w.ga)).ids, [w.x, w.y].sort())
  })

  test('대상 소스(같은 데이터베이스의 둘째 소스)가 휴지통이어도 inaccessible', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const second = unwrap(await addDataSource(owner(), w.tasks.id, { name: '둘째 작업' }))
    const made = unwrap(await addRelationProperty(owner(), w.projects.dataSourceId, { name: '둘째', targetDataSourceId: second.dataSource.id, twoWay: { name: '둘째 역' } }))
    unwrap(await addLayoutTab(owner(), w.projects.dataSourceId, { expectedVersion: '0', relationPropertyId: made.propertyId }))
    const { trashDataSource, restoreDataSource } = await import('./data-source.ts')
    unwrap(await trashDataSource(owner(), second.dataSource.id))
    assert.equal(unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId)).tabs[0]!.state, 'inaccessible')
    unwrap(await restoreDataSource(owner(), second.dataSource.id))
    assert.equal(unwrap(await listLayoutTabs(owner(), w.projects.dataSourceId)).tabs[0]!.state, 'ok')
  })
})

describe('⑦ 낙관적 잠금 · 순서', () => {
  test('★ 낡은 버전으로 순서를 바꾸면 충돌 · 모든 탭을 받아야 한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const ds = w.projects.dataSourceId
    const second = unwrap(await addLayoutTab(owner(), ds, { expectedVersion: '1', relationPropertyId: w.P, name: '둘째' }))
    assert.equal(second.list.version, '2')
    const stale = await reorderLayoutTabs(owner(), ds, { expectedVersion: '1', order: [second.tabId, w.tabId] })
    assert.equal(stale.ok, false)
    assert.deepEqual(stale.ok ? null : { reason: stale.reason, currentVersion: stale.currentVersion }, { reason: 'layout_conflict', currentVersion: '2' })
    assert.deepEqual(unwrap(await listLayoutTabs(owner(), ds)).tabs.map((x) => x.id), [w.tabId, second.tabId], '아무것도 바뀌지 않았다')

    assert.equal(reasonOf(await reorderLayoutTabs(owner(), ds, { expectedVersion: '2', order: [second.tabId] })), 'invalid_tab', '빠진 탭')
    assert.equal(reasonOf(await reorderLayoutTabs(owner(), ds, { expectedVersion: '2', order: [second.tabId, second.tabId] })), 'invalid_tab', '겹침')
    assert.equal(reasonOf(await reorderLayoutTabs(owner(), ds, { expectedVersion: '2', order: [second.tabId, w.ga] })), 'invalid_tab', '모르는 id')

    const moved = unwrap(await reorderLayoutTabs(owner(), ds, { expectedVersion: '2', order: [second.tabId, w.tabId] }))
    assert.deepEqual(moved.list.tabs.map((x) => x.id), [second.tabId, w.tabId])
    assert.equal(moved.list.version, '3')
    // 낡은 버전으로 이름 · 지우기도 충돌
    assert.equal(reasonOf(await updateLayoutTab(owner(), ds, w.tabId, { expectedVersion: '2', name: '낡은' })), 'layout_conflict')
    assert.equal(reasonOf(await deleteLayoutTab(owner(), ds, w.tabId, { expectedVersion: '2' })), 'layout_conflict')
    assert.equal(reasonOf(await addLayoutTab(owner(), ds, { expectedVersion: '2', relationPropertyId: w.P })), 'layout_conflict')
  })
})

describe('⑧ 데이터베이스 복제', () => {
  test('★ 복제한 데이터베이스가 탭을 함께 가진다 — 대상이 다른 데이터베이스여도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await withTab()
    const copied = unwrap(await duplicateDatabase(owner(), w.projects.id, { content: false }))
    const copyDs = (await query<{ id: string }>(`SELECT ds.id FROM data_source ds WHERE ds.owner_database_id = $1`, [copied.id]))[0]!.id
    const listed = unwrap(await listLayoutTabs(owner(), copyDs))
    assert.equal(listed.tabs.length, 1)
    const tab = listed.tabs[0]!
    assert.notEqual(tab.viewId, w.tab.viewId, '뷰는 새것')
    assert.notEqual(tab.relationPropertyId, w.P, '관계 속성은 사본의 것')
    // 사본의 P 는 짝(대상의 Q)을 잃었다(대상은 복제하지 않았다) — 한쪽이 됐으니 구성 오류다
    assert.equal(tab.state, 'config_error')
    // 탭 뷰는 어느 데이터베이스에도 붙지 않는다
    assert.equal((await query(`SELECT 1 FROM view WHERE id = $1 AND owner_kind = 'layout_tab' AND database_id IS NULL`, [tab.viewId])).length, 1)
  })
})
