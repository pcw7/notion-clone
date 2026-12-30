/**
 * 본문 안의 표의 묶음 — 서버 (IB-1a · F-04-14 · 정본 §3.5 [보강 IB-1], DB 필요)
 *
 *   ① 주인 — `ok` · 처음 10행 · 다음 커서 · 머리(커서 · 시각 · 뷰 목록 · 잠금) · relation · 사람 · rollup · 수식 계획이 실린다 · JSON 왕복이 같다
 *   ② 볼 수 없는 사람 · uuid 가 아닌 것 · 없는 것은 모두 `not_found`
 *   ③ 보기 전용 — 표의 `access` 가 닫힌다 · 구조 잠금은 `canEditStructure` 만 닫는다(행 · 칸은 열린다)
 *   ④ 본문 안에서 그리지 않는 뷰(폼 · 대시보드) — `unsupported`(표 · 행이 없다) · 그룹이 걸린 표 · 목록(IB-2b) — `shape: 'grouped'` · 그룹마다 첫 수 · 그려지는 행의 관계 ·
 *      사람 · rollup · 데이터베이스 화면과 같은 값 · 그룹 속성이 지워졌으면 평평한 표 · 그룹이 많으면 그룹마다의 행이 준다(그룹은 빠지지 않는다)
 *   ⑤ 연결 데이터베이스 — 원본의 권한과 그릇의 권한이 갈려 실린다 · 원본을 볼 수 없으면 `no_access`(원본의 이름 · 행이 새지 않는다)
 *   ⑥ 볼 수 없는 관계 대상의 이름이 실리지 않는다
 *   ⑦ 탭 줄의 값(IB-2a) — 고칠 수 있나 · 내보낼 수 있나 · 고를 소스(주인 · 보기 전용 · 잠김 · 그리지 않는 뷰에서도) · 볼 수 없는 원본의 id 는 null 이다
 *   ⑧ 도구줄의 값(IB-3) — 데이터베이스 화면이 넘기는 것과 같다 · 나만의 것 · 잠금 · 다듬은 검색어 · 조건을 뺐다는 알림 · 그리지 않는 뷰에는 없다
 *   ⑨ 보드 · 갤러리(IB-5a) — 열 · 칸 · 덩이마다의 첫 수 · 갤러리는 11장 · 그려지는 카드의 미리보기 · 관계 · 사람 · rollup · 데이터베이스 화면과 같은 값 ·
 *      칸이 많으면 준다 · 그룹 속성이 지워진 보드는 null(갤러리는 평평하게) · 보기 전용 · 볼 수 없는 대상의 이름 · 검색
 *   ⑩ 캘린더 · 타임라인 · 차트 · 지도(IB-5b) — 데이터베이스 화면과 같은 값 · 달 · 주(잘못된 값은 없는 것과 같다) · 보기 전용 · 볼 수 없는 대상의 이름 ·
 *      검색 · 그릴 속성이 지워졌으면 null · 붙인 소스의 타임라인은 막대를 원본의 권한으로 끈다
 *
 * 반사실: `screen-bundle` 이 `m` · `w` 를 넘기지 않으면 ⑩ 의 달이, 타임라인의 `canEditContent` 를 그릇의 것으로 하면 ⑩ 의 붙인 소스가, `normalizeSearch` 를 거치지 않으면 ⑧ 의 검색어가, `toolbar: false` 면 ⑧ 의 이름 · 알림이, `readViewScreen` 이 `rowLimit` 을 버리면 ① 의 10행이, `chooseView` 가 숨긴 소스를 건너뛰지 않으면 ⑤ 가, `queryGroups` 가 `rowLimit` 을 버리면 ④ 가
 * (12행 · 7행이 실린다), `splitLinkedAccess` 를 거치지 않으면 ⑤ 의 갈림이, 관계 이름을 걸러 주는 `loadRelationLabels` 를 우회하면 ⑥ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { createDatabase, getDatabase } from './database.ts'
import { addProperty, deleteProperty } from './property.ts'
import { addSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { addRollupProperty } from './rollup.ts'
import { addFormulaProperty } from './formula-property.ts'
import { attachLinkedDataSource } from './data-source.ts'
import { createRow, updateCells } from './row.ts'
import { createView, updateView } from './view.ts'
import { ackViewNotices } from './view-notices.ts'
import { getView } from './view-read.ts'
import { setPersonalView } from './view-personal.ts'
import { createFormView } from './form.ts'
import { INLINE_GALLERY_CARDS, inlineGroupRows, INLINE_PREVIEW_ROWS } from './inline-preview.ts'
import {
  boardJson,
  calendarJson,
  chartJson,
  galleryJson,
  groupedGalleryJson,
  inlineGroupedJson,
  mapJson,
  timelineJson,
  toolbarJson,
} from './inline-screen.ts'
import { mapTileUrl } from './map.ts'
import { readScreenBundle, type ScreenBundle, type ScreenContent } from './screen-bundle.ts'
import { MAX_SEARCH_LENGTH } from './search.ts'
import { readViewScreen } from './view-screen.ts'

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
  other = await joinAs(fx.workspaceId, await createUser('다른 멤버'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string; issues?: readonly unknown[] }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? `${r.reason} ${JSON.stringify(r.issues ?? '')}` : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const viewer = { readTimeZone: async () => 'UTC' }
type Period = { readonly m?: string; readonly w?: string }
const bundle = async (actor: Actor, databaseId: string, v: string | null = null, q: string | null = null, { m, w }: Period = {}) =>
  readScreenBundle(actor.ctx, databaseId, { v, q, m: m ?? null, w: w ?? null }, viewer)
const okBundle = async (actor: Actor, databaseId: string, v: string | null = null, q: string | null = null, period: Period = {}): Promise<ScreenBundle> =>
  unwrap(await bundle(actor, databaseId, v, q, period))

/** 데이터베이스 화면(`page.tsx`)이 넘기는 그대로 — 행 수는 뷰의 `loadLimit`, 그룹마다의 첫 수는 주지 않는다. */
const screenInput = async (actor: Actor, databaseId: string, viewId: string) => ({
  database: { value: unwrap(await getDatabase(actor.ctx, databaseId)) },
  view: { value: unwrap(await getView(actor.ctx, viewId)) },
  search: null,
  m: undefined,
  w: undefined,
  lock: null,
  rowLimit: null,
  toolbar: false,
  readToday: async () => '2026-12-19',
})

/** 다른 멤버에게 `level` 만 준다(워크스페이스 전체 상속을 끊고). */
async function onlyOtherSees(databaseId: string, level: 'view' | 'edit' | 'full_access' | null) {
  assert.equal((await stopInheriting(fx.owner.ctx, databaseId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok, true)
  if (level !== null) assert.equal((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: other.userId }, level)).ok, true)
}

async function newTable(name: string) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const schema = unwrap(await getSchema(fx.owner.ctx, created.dataSourceId))
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  return {
    databaseId: created.id,
    dataSourceId: created.dataSourceId,
    viewId: created.defaultViewId!,
    titleId,
    row: async (title: string, extra: { propertyId: string; value: never }[] = []) =>
      unwrap(
        await createRow(fx.owner.ctx, created.dataSourceId, {
          cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }, ...extra],
        }),
      ).id,
  }
}

/** 프로젝트 12행(첫 행에 작업 하나가 걸린다) ← 작업. 프로젝트에 select · people · rollup · formula 가 있다. */
async function world() {
  const tasks = await newTable('작업')
  const projects = await newTable('프로젝트')
  const prop = async (dataSourceId: string, name: string, type: 'select' | 'people' | 'number') =>
    ({ propertyId: unwrap(await addProperty(fx.owner.ctx, dataSourceId, { name, type })).properties.find((p) => p.name === name)!.id })
  const stage = await prop(projects.dataSourceId, '단계', 'select')
  const who = await prop(projects.dataSourceId, '담당', 'people')
  const hours = await prop(tasks.dataSourceId, '시간', 'number')
  const rel = unwrap(
    await addRelationProperty(fx.owner.ctx, tasks.dataSourceId, { name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '작업들' } }),
  )
  const sum = unwrap(
    await addRollupProperty(fx.owner.ctx, projects.dataSourceId, {
      name: '시간 합',
      relationPropertyId: rel.syncedPropertyId!,
      targetPropertyId: hours.propertyId,
      function: 'sum',
    }),
  )
  const formula = unwrap(await addFormulaProperty(fx.owner.ctx, projects.dataSourceId, { name: '둘', expression: '1 + 1' }))
  const rows: string[] = []
  for (let i = 1; i <= 12; i++) {
    rows.push(
      await projects.row(`프로젝트 ${String(i).padStart(2, '0')}`, i === 1 ? [{ propertyId: who.propertyId, value: { type: 'people', people: [{ id: fx.owner.userId }] } as never }] : []),
    )
  }
  const secretTask = await tasks.row('비밀 작업', [{ propertyId: hours.propertyId, value: { type: 'number', number: 3 } as never }])
  unwrap(await linkRows(fx.owner.ctx, secretTask, rel.propertyId, { add: [rows[0]] }))
  return { tasks, projects, stage, who, hours, rel, sum, formula, rows, secretTask }
}

describe('① 주인', () => {
  test('★ ok — 처음 10행 · 다음 커서 · 머리 · relation · 사람 · rollup · 수식 계획 · JSON 왕복', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const b = await okBundle(fx.owner, w.projects.databaseId)
    assert.equal(b.state, 'ok')
    if (b.state !== 'ok') return
    assert.equal(b.databaseId, w.projects.databaseId)
    assert.equal(b.name, '프로젝트')
    assert.equal(b.viewId, w.projects.viewId)
    assert.deepEqual(b.views.map((v) => v.id), [w.projects.viewId])
    assert.equal(typeof b.cursor, 'string', '읽기 전의 변경 기록 커서')
    assert.equal(typeof b.renderedAt, 'number')
    assert.deepEqual(b.lock, { locked: false, canToggle: true, note: null })
    assert.equal(typeof b.contentKey, 'string')

    assert.ok(b.shape === 'table')
    const table = b.table
    assert.equal(table.rows.length, INLINE_PREVIEW_ROWS, '처음 행 수는 10 — 뷰의 loadLimit 이 아니다')
    assert.equal(table.hasMore, true)
    assert.notEqual(table.nextCursor, null)
    assert.equal(table.workspaceId, fx.workspaceId)
    assert.equal(table.viewId, w.projects.viewId)
    assert.equal(table.dataSourceId, w.projects.dataSourceId)
    assert.equal(table.tableName, '프로젝트')
    assert.ok(table.columns.some((c) => c.propertyId === w.sum.propertyId), 'rollup 컬럼')
    // 사람 · relation · rollup · 수식 계획
    const first = table.rows.find((r) => r.id === w.rows[0])
    assert.ok(first, '첫 프로젝트가 처음 10행에 있다')
    assert.ok(Object.values(table.peopleNames ?? {}).length >= 1, '사람 칸의 이름')
    assert.deepEqual(Object.keys(table.relationLabels ?? {}), [w.secretTask], '볼 수 있는 대상의 제목')
    assert.equal(table.relationLabels[w.secretTask], '비밀 작업')
    assert.ok(table.rollupValues.values[w.rows[0]!], '첫 행의 rollup 값')
    assert.ok(table.formulaPlan && table.formulaPlan.sources.some((s) => s.id === w.formula.propertyId), '수식 계획에 속성 전부')
    assert.equal(table.access.canEditContent, true)
    // JSON 왕복 — Map · Set · Date · bigint 가 없다
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b)
  })

  test('★ 본문 안에서 그리지 않는 뷰(폼 · 대시보드) — unsupported 이고 재료가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(fx.owner.ctx, w.projects.databaseId)).viewId
    const dashboard = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'dashboard' })).id
    for (const viewId of [form, dashboard]) {
      const byType = await okBundle(fx.owner, w.projects.databaseId, viewId)
      assert.equal(byType.state, 'unsupported')
      if (byType.state === 'unsupported') assert.equal(byType.reason, 'view_type')
      assert.equal(byType.viewId, viewId)
      assert.ok(byType.views.some((v) => v.id === viewId), '머리는 같다 — 탭 줄')
      for (const key of ['shape', 'table', 'grouped', 'board', 'gallery', 'rows']) assert.ok(!(key in byType), '행을 읽지 않는다')
      assert.deepEqual(JSON.parse(JSON.stringify(byType)), byType)
    }
  })

  test('없는 v 는 기본 뷰다(데이터베이스 화면과 같다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const b = await okBundle(fx.owner, w.projects.databaseId, '00000000-0000-4000-8000-000000000000')
    assert.equal(b.viewId, w.projects.viewId)
    const junk = await okBundle(fx.owner, w.projects.databaseId, 'not-a-view')
    assert.equal(junk.viewId, w.projects.viewId)
  })
})

/** 12행은 "단계"가 비었고(값 없음), 13째 행 하나가 "가" 다 — 작업 · 담당이 걸려 있다. 평평한 처음 10행에는 없는 행이다. */
async function groupedWorld(type: 'table' | 'list' = 'table') {
  const w = await world()
  const ga = unwrap(await addSelectOption(fx.owner.ctx, w.projects.dataSourceId, w.stage.propertyId, { name: '가' })).option.id
  const late = await w.projects.row('늦은 프로젝트', [
    { propertyId: w.stage.propertyId, value: { type: 'select', select: { id: ga } } as never },
    { propertyId: w.who.propertyId, value: { type: 'people', people: [{ id: other.userId }] } as never },
  ])
  const lateTask = await w.tasks.row('늦은 작업', [{ propertyId: w.hours.propertyId, value: { type: 'number', number: 5 } as never }])
  unwrap(await linkRows(fx.owner.ctx, lateTask, w.rel.propertyId, { add: [late] }))
  const view = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type, groupBy: { property_id: w.stage.propertyId } }))
  return { ...w, ga, late, lateTask, groupedId: view.id }
}

const okGrouped = async (actor: Actor, databaseId: string, v: string) => {
  const b = await okBundle(actor, databaseId, v)
  assert.equal(b.state, 'ok')
  if (b.state !== 'ok' || b.shape !== 'grouped') throw new Error('그룹의 묶음이어야 한다')
  assert.ok(!('table' in b), '모양은 하나 — 평평한 표의 props 는 없다')
  return b
}

describe('④ 그룹이 걸린 표 · 목록 (IB-2b)', () => {
  test('★ 그룹마다 처음 10행 · 그려지는 행의 관계 · 사람 · rollup 이 실린다 · 화면과 같은 값 · JSON 왕복', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    const b = await okGrouped(fx.owner, w.projects.databaseId, w.groupedId)
    assert.equal(b.viewId, w.groupedId)
    assert.equal(typeof b.cursor, 'string')
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b)

    const { property, groups, table } = b.grouped
    assert.equal(property.id, w.stage.propertyId)
    assert.equal(table.viewId, w.groupedId)
    assert.ok(!('rows' in table), '행은 그룹마다')
    const ga = groups.find((g) => g.key === w.ga)!
    const none = groups.find((g) => g.key !== w.ga)!
    assert.equal(groups.length, 2)
    assert.deepEqual(ga.rows.map((r) => r.id), [w.late])
    assert.deepEqual([ga.count, ga.hasMore], [1, false])
    assert.deepEqual(none.rows.map((r) => r.id), w.rows.slice(0, INLINE_PREVIEW_ROWS), '그룹마다의 첫 수 — 뷰의 loadLimit 이 아니다')
    assert.deepEqual([none.count, none.hasMore, none.nextCursor !== null], [12, true, true], '개수는 전부의 것')
    // 평평한 처음 10행이 아니라 **그려지는 행**의 것 — 늦은 프로젝트는 13째 행이다
    assert.deepEqual(table.relationLabels, { [w.secretTask]: '비밀 작업', [w.lateTask]: '늦은 작업' })
    assert.deepEqual(Object.keys(table.peopleNames ?? {}).sort(), [fx.owner.userId, other.userId].sort())
    assert.ok(table.rollupValues.values[w.late] && table.rollupValues.values[w.rows[0]!], '그려지는 행의 rollup')

    // 데이터베이스 화면의 준비(그룹마다 loadLimit)와 같은 값 — 행 수만 다르다
    const screen = unwrap(await readViewScreen(fx.owner.ctx, await screenInput(fx.owner, w.projects.databaseId, w.groupedId)))
    assert.notEqual(screen.tablePage, null, '전제: 화면은 평평한 첫 페이지도 읽는다')
    const drawn = inlineGroupedJson(fx.workspaceId, unwrap(await getView(fx.owner.ctx, w.groupedId)), screen)!
    assert.deepEqual(property, drawn.property)
    assert.deepEqual(b.grouped.calculation, drawn.calculation)
    assert.deepEqual(b.grouped.columnCalculations, drawn.columnCalculations)
    assert.equal(drawn.groups.find((g) => g.key === none.key)!.rows.length, 12)
    assert.deepEqual(
      groups.map((g) => ({ ...g, hasMore: null, nextCursor: null })),
      drawn.groups.map((g) => ({ ...g, rows: g.rows.slice(0, INLINE_PREVIEW_ROWS), hasMore: null, nextCursor: null })),
    )
    assert.deepEqual(table.columns, drawn.table.columns)
    assert.deepEqual([table.access, table.viewAccess, table.sorts, table.frozenEdge], [drawn.table.access, drawn.table.viewAccess, drawn.table.sorts, drawn.table.frozenEdge])
  })

  test('★ 그룹 속성이 지워졌으면 평평한 표다 — 뷰를 읽은 뒤에 지워져도(not_grouped)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    const before = await screenInput(fx.owner, w.projects.databaseId, w.groupedId)
    assert.notEqual(before.view.value.groupBy, null)
    unwrap(await deleteProperty(fx.owner.ctx, w.projects.dataSourceId, w.stage.propertyId))

    // 뷰는 이미 읽었고(그룹이 걸려 있다) 행은 아직이다 — 그 사이에 지워졌다
    const raced = unwrap(await readViewScreen(fx.owner.ctx, { ...before, rowLimit: INLINE_PREVIEW_ROWS, groupRowLimit: inlineGroupRows }))
    assert.equal(inlineGroupedJson(fx.workspaceId, before.view.value, raced), null)
    assert.equal(raced.tablePage?.value.rows.length, INLINE_PREVIEW_ROWS, '평평한 첫 페이지를 그때 읽는다')

    const b = await okBundle(fx.owner, w.projects.databaseId, w.groupedId)
    if (b.state !== 'ok' || b.shape !== 'table') throw new Error('평평한 표여야 한다')
    assert.ok(!('grouped' in b))
    assert.equal(b.table.rows.length, INLINE_PREVIEW_ROWS)
    assert.equal(b.table.hasMore, true)
  })

  test('★ 못 보는 사람 — not_found · 볼 수만 있는 사람은 고치기가 닫힌다 · 볼 수 없는 관계 대상의 이름이 새지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    await onlyOtherSees(w.projects.databaseId, null)
    await onlyOtherSees(w.tasks.databaseId, null)
    assert.deepEqual(await bundle(other, w.projects.databaseId, w.groupedId), { ok: false, reason: 'not_found' })

    assert.equal((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: other.userId }, 'view')).ok, true)
    const b = await okGrouped(other, w.projects.databaseId, w.groupedId)
    assert.equal(b.grouped.table.access.canEditContent, false)
    assert.equal(b.grouped.groups.length, 2, '행은 보인다')
    assert.deepEqual(b.grouped.table.relationLabels, { [w.secretTask]: null, [w.lateTask]: null })
    for (const secret of ['비밀 작업', '늦은 작업']) assert.ok(!JSON.stringify(b).includes(secret), `${secret} 가 새었다`)
  })

  test('★ 그룹이 많으면 그룹마다의 행이 준다 — 그룹은 하나도 빠지지 않는다(목록도 같다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await newTable('그룹이 많다')
    const kind = unwrap(await addProperty(fx.owner.ctx, w.dataSourceId, { name: '갈래', type: 'select' })).properties.find((p) => p.name === '갈래')!.id
    const keys: string[] = []
    for (let i = 1; i <= 20; i++) {
      const id = unwrap(await addSelectOption(fx.owner.ctx, w.dataSourceId, kind, { name: `갈래 ${i}` })).option.id
      keys.push(id)
      for (let n = 1; n <= (i === 1 ? 7 : 1); n++) await w.row(`${i}의 ${n}`, [{ propertyId: kind, value: { type: 'select', select: { id } } as never }])
    }
    const list = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'list', groupBy: { property_id: kind } }))
    const b = await okGrouped(fx.owner, w.databaseId, list.id)
    assert.equal(b.grouped.table.variant, 'list')
    const shown = b.grouped.groups.filter((g) => g.count > 0)
    assert.deepEqual(shown.map((g) => g.key).sort(), [...keys].sort())
    const each = inlineGroupRows(20)
    assert.ok(each < 7, '전제: 20그룹이면 7행보다 적게')
    const first = shown.find((g) => g.key === keys[0])!
    assert.deepEqual([first.rows.length, first.count, first.hasMore], [each, 7, true], '나머지는 "더 보기" 로')
    assert.ok(shown.every((g) => g.rows.length >= 1), '행이 있는 그룹은 적어도 한 행')
  })
})

/** `shape` 의 묶음만 — 다른 모양의 열쇠는 하나도 없다. */
async function okShape<S extends ScreenContent['shape']>(actor: Actor, databaseId: string, v: string, shape: S, q: string | null = null) {
  const b = await okBundle(actor, databaseId, v, q)
  if (b.state !== 'ok' || b.shape !== shape) throw new Error(`${shape} 의 묶음이어야 한다 — ${b.state} ${b.state === 'ok' ? b.shape : ''}`)
  assert.equal(['table', 'grouped', 'board', 'gallery', 'groupedGallery'].filter((key) => key in b).length, 1, '모양은 하나다')
  assert.deepEqual(JSON.parse(JSON.stringify(b)), b, 'JSON 왕복')
  return b as Extract<typeof b, { shape: S }>
}

describe('⑨ 보드 · 갤러리 (IB-5a)', () => {
  const PICTURE = 'https://example.com/late.png'
  const setCover = (rowId: string) =>
    withTransaction((tx) => tx.query(`UPDATE block SET format = format || jsonb_build_object('page_cover', $2::jsonb) WHERE id = $1`, [rowId, JSON.stringify({ type: 'external', url: PICTURE })]))
  /** 화면이 그리는 것 — 같은 준비에서 같은 함수로. */
  const drawnBy = async (databaseId: string, viewId: string) => ({
    view: unwrap(await getView(fx.owner.ctx, viewId)),
    screen: unwrap(await readViewScreen(fx.owner.ctx, await screenInput(fx.owner, databaseId, viewId))),
  })
  /** 행 · 커서와 행에 딸린 것(이름 · 미리보기 · rollup)을 뺀 나머지 — 처음 수와 상관없이 화면과 같아야 한다. */
  const settings = ({ groups, rows, hasMore, nextCursor, covers, relationLabels, relationIcons, peopleNames, rollupValues, formulaPlan, sub, ...rest }: Record<string, unknown>) => {
    void [groups, rows, hasMore, nextCursor, covers, relationLabels, relationIcons, peopleNames, rollupValues, formulaPlan, sub]
    return rest
  }
  const firstOf = <G extends { rows: readonly unknown[] }>(groups: readonly G[], n: number) => groups.map((g) => ({ ...g, rows: g.rows.slice(0, n), hasMore: null, nextCursor: null }))

  test('★ 보드 — 열마다 처음 10장 · 그려지는 카드의 미리보기 · 관계 · 사람 · rollup · 화면과 같은 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    await setCover(w.late)
    unwrap(await updateView(fx.owner.ctx, w.groupedId, { type: 'board', gallery: { cover: 'page_cover' } }))
    const { board, toolbar, cursor } = await okShape(fx.owner, w.projects.databaseId, w.groupedId, 'board')
    assert.ok(board !== null)
    assert.equal(typeof cursor, 'string')
    const ga = board.groups.find((g) => g.key === w.ga)!
    const none = board.groups.find((g) => g.key !== w.ga)!
    assert.deepEqual([ga.rows.map((r) => r.id), ga.count, ga.hasMore], [[w.late], 1, false])
    assert.deepEqual([none.rows.map((r) => r.id), none.count, none.hasMore, none.nextCursor !== null], [w.rows.slice(0, INLINE_PREVIEW_ROWS), 12, true, true], '뷰의 loadLimit 이 아니다 · 개수는 전부의 것')
    assert.deepEqual(board.covers, { [w.late]: PICTURE })
    assert.deepEqual(board.relationLabels, { [w.secretTask]: '비밀 작업', [w.lateTask]: '늦은 작업' })
    assert.deepEqual(Object.keys(board.peopleNames ?? {}).sort(), [fx.owner.userId, other.userId].sort())
    assert.ok(board.rollupValues?.values[w.late] && board.rollupValues.values[w.rows[0]!])
    assert.deepEqual([board.sub, board.manualOrder, board.layout?.cover], [null, true, 'page_cover'])
    assert.equal(toolbar.board?.allowNone, false, '보드의 그룹은 비울 수 없다 — 화면과 같다')

    const { view, screen } = await drawnBy(w.projects.databaseId, w.groupedId)
    const drawn = boardJson(fx.workspaceId, view, screen)!
    assert.equal(drawn.groups.find((g) => g.key === none.key)!.rows.length, 12, '전제: 화면은 loadLimit 까지')
    assert.deepEqual(settings(board as never), settings(drawn as never))
    assert.deepEqual(firstOf(board.groups, INLINE_PREVIEW_ROWS), firstOf(drawn.groups, INLINE_PREVIEW_ROWS))
  })

  test('★ 하위 그룹이 있는 보드 — 칸마다의 행 · 그 행들의 미리보기 · 관계 이름까지(화면도 같다) · 칸이 많으면 준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    await setCover(w.late)
    const level = unwrap(await addProperty(fx.owner.ctx, w.projects.dataSourceId, { name: '우선순위', type: 'select' })).properties.find((p) => p.name === '우선순위')!.id
    const high = unwrap(await addSelectOption(fx.owner.ctx, w.projects.dataSourceId, level, { name: '높음' })).option.id
    unwrap(await updateCells(fx.owner.ctx, w.late, { cells: [{ propertyId: level, value: { type: 'select', select: { id: high } } as never }] }))
    unwrap(await updateView(fx.owner.ctx, w.groupedId, { type: 'board', subGroupBy: { property_id: level }, gallery: { cover: 'page_cover' } }))

    const { board } = await okShape(fx.owner, w.projects.databaseId, w.groupedId, 'board')
    assert.equal(board?.sub?.property.id, level)
    const lanes = board!.sub!.lanes
    const cellOf = (lane: string, column: string) => lanes.find((l) => l.key === lane)!.cells[column]
    assert.deepEqual(cellOf(high, w.ga)?.rows.map((r) => r.id), [w.late])
    const noneLane = lanes.find((l) => l.key !== high)!.key
    const noneColumn = board!.groups.find((g) => g.key !== w.ga)!.key
    assert.deepEqual([cellOf(noneLane, noneColumn)?.rows.length, cellOf(noneLane, noneColumn)?.count], [INLINE_PREVIEW_ROWS, 12])
    assert.deepEqual(board!.covers, { [w.late]: PICTURE }, '칸의 카드에도 미리보기가 실린다')
    assert.deepEqual(board!.relationLabels, { [w.secretTask]: '비밀 작업', [w.lateTask]: '늦은 작업' })
    assert.ok(board!.rollupValues?.values[w.late])

    const { view, screen } = await drawnBy(w.projects.databaseId, w.groupedId)
    const drawn = boardJson(fx.workspaceId, view, screen)!
    assert.deepEqual([drawn.covers, drawn.relationLabels], [board!.covers, board!.relationLabels], '데이터베이스 화면의 첫 그림에도 있다')
    assert.deepEqual(screen.drawnOrder.map((id) => (typeof id === 'string' ? id : (id as { id: string }).id)).sort(), [...w.rows, w.late].sort(), '피크의 이전 · 다음 행도 칸의 카드를 안다')
    assert.deepEqual(settings(board as never), settings(drawn as never))
    assert.deepEqual(lanes.map((l) => [l.key, l.count]), drawn.sub!.lanes.map((l) => [l.key, l.count]))
  })

  test('★ 칸이 많은 보드 — 행이 있는 칸의 수만큼 준다(행이 있는 칸은 적어도 한 장)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await newTable('칸이 많다')
    const axis = async (name: string, n: number) => {
      const id = unwrap(await addProperty(fx.owner.ctx, w.dataSourceId, { name, type: 'select' })).properties.find((p) => p.name === name)!.id
      const options: string[] = []
      for (let i = 1; i <= n; i++) options.push(unwrap(await addSelectOption(fx.owner.ctx, w.dataSourceId, id, { name: `${name} ${i}` })).option.id)
      return { id, options }
    }
    const [columns, lanes] = [await axis('열', 4), await axis('줄', 5)]
    const cell = (propertyId: string, id: string) => ({ propertyId, value: { type: 'select', select: { id } } as never })
    for (const c of columns.options) for (const l of lanes.options) await w.row('하나', [cell(columns.id, c), cell(lanes.id, l)])
    for (let n = 1; n <= 7; n++) await w.row(`더 ${n}`, [cell(columns.id, columns.options[0]!), cell(lanes.id, lanes.options[0]!)])
    const view = unwrap(await createView(fx.owner.ctx, w.databaseId, { type: 'board', groupBy: { property_id: columns.id } }))
    unwrap(await updateView(fx.owner.ctx, view.id, { subGroupBy: { property_id: lanes.id } }))

    const { board } = await okShape(fx.owner, w.databaseId, view.id, 'board')
    const cells = board!.sub!.lanes.flatMap((l) => Object.values(l.cells)).filter((c) => c!.count > 0)
    assert.equal(cells.length, 20)
    const each = inlineGroupRows(20)
    assert.ok(each < 8, '전제: 20칸이면 8장보다 적게')
    assert.deepEqual(cells.map((c) => c!.rows.length).sort((a, b) => b - a).slice(0, 2), [each, 1])
    assert.ok(cells.every((c) => c!.rows.length >= 1))
  })

  test('★ 갤러리 — 처음 11장 · 그 카드들의 미리보기 · 화면과 같은 값 · 그룹이 걸리면 덩이마다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    await setCover(w.late)
    await setCover(w.rows[1]!)
    const flat = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'gallery' }))
    unwrap(await updateView(fx.owner.ctx, flat.id, { gallery: { cover: 'page_cover' } }))
    const { gallery } = await okShape(fx.owner, w.projects.databaseId, flat.id, 'gallery')
    assert.deepEqual([gallery.rows.length, gallery.hasMore, gallery.nextCursor !== null, gallery.manualOrder], [INLINE_GALLERY_CARDS, true, true, true])
    assert.deepEqual(gallery.covers, { [w.rows[1]!]: PICTURE }, '그려지는 카드의 것만 — 13째 행은 아직 아니다')
    const shown = await drawnBy(w.projects.databaseId, flat.id)
    const drawn = galleryJson(fx.workspaceId, shown.view, shown.screen.tablePage!, shown.screen)
    assert.deepEqual(settings(gallery as never), settings(drawn as never))
    assert.deepEqual(gallery.rows, drawn.rows.slice(0, INLINE_GALLERY_CARDS))

    unwrap(await updateView(fx.owner.ctx, flat.id, { groupBy: { property_id: w.stage.propertyId } }))
    const { groupedGallery } = await okShape(fx.owner, w.projects.databaseId, flat.id, 'grouped_gallery')
    assert.deepEqual(groupedGallery.groups.map((g) => [g.key === w.ga, g.count, g.rows.length]).sort(), [[false, 12, INLINE_PREVIEW_ROWS], [true, 1, 1]])
    assert.deepEqual(groupedGallery.gallery.covers, { [w.rows[1]!]: PICTURE, [w.late]: PICTURE })
    assert.deepEqual(groupedGallery.gallery.relationLabels, { [w.secretTask]: '비밀 작업', [w.lateTask]: '늦은 작업' })
    const grouped = await drawnBy(w.projects.databaseId, flat.id)
    const drawnGrouped = groupedGalleryJson(fx.workspaceId, grouped.view, grouped.screen)!
    assert.deepEqual(settings(groupedGallery.gallery as never), settings(drawnGrouped.gallery as never))
    assert.deepEqual(firstOf(groupedGallery.groups, INLINE_PREVIEW_ROWS), firstOf(drawnGrouped.groups, INLINE_PREVIEW_ROWS))
  })

  test('★ 그룹 속성이 지워졌으면 보드는 안내(null) · 갤러리는 평평하게 선다 — 도구줄은 남는다(그룹을 다시 고르는 길)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    unwrap(await updateView(fx.owner.ctx, w.groupedId, { type: 'board' }))
    const gallery = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'gallery', groupBy: { property_id: w.stage.propertyId } }))
    unwrap(await deleteProperty(fx.owner.ctx, w.projects.dataSourceId, w.stage.propertyId))
    const b = await okShape(fx.owner, w.projects.databaseId, w.groupedId, 'board')
    assert.deepEqual([b.board, b.toolbar.canEdit, b.toolbar.viewId], [null, true, w.groupedId])
    assert.equal((await okShape(fx.owner, w.projects.databaseId, gallery.id, 'gallery')).gallery.rows.length, INLINE_GALLERY_CARDS)
  })

  test('★ 못 보는 사람 — not_found · 볼 수만 있으면 고치기가 닫힌다 · 볼 수 없는 관계 대상의 이름이 새지 않는다 · 검색은 카드와 개수를 좁힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    unwrap(await updateView(fx.owner.ctx, w.groupedId, { type: 'board' }))
    const gallery = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'gallery' }))
    await onlyOtherSees(w.projects.databaseId, null)
    await onlyOtherSees(w.tasks.databaseId, null)
    for (const v of [w.groupedId, gallery.id]) assert.deepEqual(await bundle(other, w.projects.databaseId, v), { ok: false, reason: 'not_found' })

    assert.equal((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: other.userId }, 'view')).ok, true)
    const seen = await okShape(other, w.projects.databaseId, w.groupedId, 'board')
    const cards = await okShape(other, w.projects.databaseId, gallery.id, 'gallery')
    for (const { access, viewAccess } of [seen.board!, cards.gallery]) {
      assert.deepEqual([access.canEditContent, access.canCreateRows, viewAccess?.canEditStructure], [false, false, false])
    }
    assert.deepEqual(seen.board!.relationLabels, { [w.secretTask]: null, [w.lateTask]: null })
    for (const b of [seen, cards]) for (const secret of ['비밀 작업', '늦은 작업']) assert.ok(!JSON.stringify(b).includes(secret), `${b.shape} 에 ${secret} 가 새었다`)

    const found = await okShape(fx.owner, w.projects.databaseId, w.groupedId, 'board', '늦은')
    assert.deepEqual(found.board!.groups.map((g) => [g.key === w.ga, g.count]).filter(([, n]) => n !== 0), [[true, 1]])
  })
})

/** 마감(날짜) · 위치(장소)가 있는 프로젝트 — 첫 행은 2026-12-10 ~ 14 · 둘째는 2027-01-05 · 나머지는 날짜가 없다. 첫 행에 담당 · 작업 · 장소가 있다. */
async function datedWorld() {
  const w = await world()
  const add = async (name: string, type: 'date' | 'place') =>
    unwrap(await addProperty(fx.owner.ctx, w.projects.dataSourceId, { name, type })).properties.find((p) => p.name === name)!.id
  const due = await add('마감', 'date')
  const spot = await add('위치', 'place')
  const put = async (rowId: string, propertyId: string, value: object) =>
    unwrap(await updateCells(fx.owner.ctx, rowId, { cells: [{ propertyId, value: value as never }] }))
  await put(w.rows[0]!, due, { type: 'date', date: { start: '2026-12-10', end: '2026-12-14' } })
  await put(w.rows[1]!, due, { type: 'date', date: { start: '2027-01-05' } })
  await put(w.rows[0]!, spot, { type: 'place', place: { name: '서울역', address: '', lat: 37.55, lng: 126.97 } })
  const create = async (input: object) => unwrap(await createView(fx.owner.ctx, w.projects.databaseId, input as never)).id
  return {
    ...w,
    due,
    spot,
    views: {
      calendar: await create({ type: 'calendar' }),
      timeline: await create({ type: 'timeline' }),
      chart: await create({ type: 'chart', groupBy: { property_id: w.stage.propertyId } }),
      map: await create({ type: 'map' }),
    },
  }
}

describe('⑩ 캘린더 · 타임라인 · 차트 · 지도 (IB-5b)', () => {
  const contentOf = async (actor: Actor, databaseId: string, viewId: string, period: Period = {}) => {
    const b = await okBundle(actor, databaseId, viewId, null, period)
    if (b.state !== 'ok') throw new Error(`ok 여야 한다 — ${b.state}`)
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b, 'JSON 왕복')
    return b as Extract<ScreenBundle, { state: 'ok' }> & Record<string, never>
  }
  /** 화면이 그리는 것 — 같은 오늘 · 같은 달로 준비해 같은 함수로. */
  const drawnBy = async (databaseId: string, viewId: string, period: Period = {}) => {
    const input = await screenInput(fx.owner, databaseId, viewId)
    const screen = unwrap(await readViewScreen(fx.owner.ctx, { ...input, m: period.m, w: period.w, toolbar: true, readToday: async () => new Date().toISOString().slice(0, 10) }))
    return { view: input.view.value, screen }
  }

  test('★ 넷 다 데이터베이스 화면과 같은 값이다 — 재료 · 도구줄 · 그려지는 카드의 관계 · 사람 · rollup', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    const id = w.projects.databaseId
    const period = { m: '2026-12' }
    const cal = await contentOf(fx.owner, id, w.views.calendar, period)
    const drawnCal = await drawnBy(id, w.views.calendar, period)
    const same = calendarJson(fx.workspaceId, drawnCal.view, drawnCal.screen)!
    // 수식의 "지금"은 읽을 때마다 다르다
    const still = ({ formulaPlan, ...rest }: Record<string, unknown>) => ({ ...rest, sources: (formulaPlan as { sources: unknown } | null)?.sources })
    assert.ok(cal.shape === 'calendar' && cal.calendar !== null)
    assert.deepEqual(still(cal.calendar), still(same))
    assert.deepEqual((cal.calendar as typeof same).rows.map((r) => r.id), [w.rows[0], w.rows[1]], '12월의 격자(6주)에 걸친 행')
    assert.deepEqual([same.undated, same.relationLabels, same.peopleNames], [10, { [w.secretTask]: '비밀 작업' }, { [fx.owner.userId]: Object.values(same.peopleNames!)[0] }])
    assert.equal(cal.contentKey, drawnCal.screen.contentKey)

    const line = await contentOf(fx.owner, id, w.views.timeline)
    const drawnLine = await drawnBy(id, w.views.timeline)
    assert.deepEqual(still(line.timeline as never), still(timelineJson(fx.workspaceId, drawnLine.view, drawnLine.screen) as never))
    const chart = await contentOf(fx.owner, id, w.views.chart)
    const drawnChart = await drawnBy(id, w.views.chart)
    assert.deepEqual(chart.chart, chartJson(fx.workspaceId, drawnChart.view, drawnChart.screen))
    assert.ok(chart.shape === 'chart' && chart.chart !== null)
    assert.equal(chart.chart.summary.groups.reduce((n, g) => n + g.count, 0), 12)
    const map = await contentOf(fx.owner, id, w.views.map)
    const drawnMap = await drawnBy(id, w.views.map)
    assert.deepEqual(map.map, mapJson(fx.workspaceId, drawnMap.view, drawnMap.screen, mapTileUrl(process.env.MAP_TILE_URL)))
    assert.ok(map.shape === 'map' && map.map !== null)
    assert.deepEqual(map.map.pins.map((p) => p.rowId), [w.rows[0]])

    const shapes = [cal, line, chart, map]
    assert.deepEqual(shapes.map((b) => b.shape), ['calendar', 'timeline', 'chart', 'map'])
    for (const [b, drawn] of [[cal, drawnCal], [line, drawnLine], [chart, drawnChart], [map, drawnMap]] as const) {
      assert.deepEqual(b.toolbar, toolbarJson(fx.workspaceId, drawn.view, drawn.screen, null), `도구줄 ${b.shape}`)
    }
    assert.deepEqual([cal.toolbar.calendar?.view_range, chart.toolbar.chart !== undefined, map.toolbar.map !== undefined], ['month', true, true])
  })

  test('★ 타임라인 막대의 속성(DP-1) — 첫 창의 행에 든 관계 이름 · 사람 이름 · rollup · 수식 계획이 실린다 · 화면과 같다 · 못 보는 이름은 가려진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    const id = w.projects.databaseId
    // 첫 행(2026-12-10 ~ 14)이 첫 창에 들어오게 — 넓은 창으로
    unwrap(await updateView(fx.owner.ctx, w.views.timeline, { timeline: { zoom: 'year' } }))
    const line = (await contentOf(fx.owner, id, w.views.timeline)).timeline as unknown as ReturnType<typeof timelineJson> & object
    const drawn = await drawnBy(id, w.views.timeline)
    const same = timelineJson(fx.workspaceId, drawn.view, drawn.screen)!
    const still = ({ formulaPlan, ...rest }: Record<string, unknown>) => ({ ...rest, sources: (formulaPlan as { sources: unknown } | null)?.sources })
    assert.deepEqual(still(line as never), still(same as never), '묶음에 실린 값이 화면과 같다')
    assert.ok(line.rows.some((r) => r.id === w.rows[0]), '첫 창에 첫 행이 있다')
    assert.ok([w.stage.propertyId, w.who.propertyId, w.sum.propertyId].every((p) => line.columns.some((c) => c.propertyId === p)), '보이는 컬럼')
    assert.equal(line.relationLabels[w.secretTask], '비밀 작업', '관계 이름')
    assert.ok(Object.values(line.peopleNames).length === 1 && line.peopleNames[fx.owner.userId] !== undefined, '사람 이름')
    assert.ok(line.rollupValues.values[w.rows[0]!]?.[w.sum.propertyId] !== undefined, 'rollup 값')
    assert.ok(line.formulaPlan !== null, '수식 계획')
    assert.equal(line.access.canEditContent, true)

    // 볼 수만 있는 사람 — 연필이 닫히고 볼 수 없는 대상의 이름은 새지 않는다
    await onlyOtherSees(id, null)
    await onlyOtherSees(w.tasks.databaseId, null)
    assert.equal((await grantAccess(fx.owner.ctx, id, { type: 'user', id: other.userId }, 'view')).ok, true)
    const seen = await contentOf(other, id, w.views.timeline)
    const timeline = seen.timeline as unknown as { access: { canEditContent: boolean }; relationLabels: object }
    assert.deepEqual([timeline.access.canEditContent, timeline.relationLabels], [false, { [w.secretTask]: null }])
    assert.ok(!JSON.stringify(seen).includes('비밀 작업'))
  })

  test('★ 캘린더의 달 · 주 — 청한 것의 행 · 달마다 새로 선다(contentKey) · 날짜의 모양이 아니면 없는 것과 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    const id = w.projects.databaseId
    const month = async (period: Period) => {
      const b = await contentOf(fx.owner, id, w.views.calendar, period)
      const calendar = b.calendar as unknown as { month: string; week: string; rows: { id: string }[] }
      return { key: b.contentKey, month: calendar.month, week: calendar.week, rows: calendar.rows.map((r) => r.id) }
    }
    const december = await month({ m: '2026-12' })
    const march = await month({ m: '2027-03' })
    assert.deepEqual([december.month, march.month, march.rows], ['2026-12', '2027-03', []])
    assert.notEqual(december.key, march.key)

    const plain = await month({})
    assert.equal(plain.month, new Date().toISOString().slice(0, 7), '청하지 않으면 이번 달')
    for (const m of ['2026-13', '2026-1', '', 'abc', '2026-12-01', "2026-12'; --"]) assert.deepEqual(await month({ m }), plain, `m=${m}`)
    for (const bad of ['2026-02-30', '2026-12', 'x']) assert.deepEqual(await month({ w: bad }), plain, `w=${bad}`)

    unwrap(await updateView(fx.owner.ctx, w.views.calendar, { calendar: { view_range: 'week' } }))
    const week = await month({ w: '2026-12-16' })
    assert.deepEqual([week.week, week.rows], ['2026-12-13', [w.rows[0]]], '그 날이 든 주 — 일요일부터 · 걸친 행')
    assert.deepEqual((await month({ w: '2026-12-20' })).rows, [], '그다음 주에는 없다')
  })

  test('★ 못 보는 사람 — not_found · 볼 수만 있으면 고치기가 닫힌다 · 볼 수 없는 관계 대상의 이름이 새지 않는다 · 검색은 걸러진 행만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    const id = w.projects.databaseId
    await onlyOtherSees(id, null)
    await onlyOtherSees(w.tasks.databaseId, null)
    for (const viewId of Object.values(w.views)) assert.deepEqual(await bundle(other, id, viewId), { ok: false, reason: 'not_found' })
    assert.equal((await grantAccess(fx.owner.ctx, id, { type: 'user', id: other.userId }, 'view')).ok, true)
    const cal = await contentOf(other, id, w.views.calendar, { m: '2026-12' })
    const calendar = cal.calendar as unknown as { access: { canEditContent: boolean; canCreateRows: boolean }; relationLabels: object }
    assert.deepEqual([calendar.access.canEditContent, calendar.access.canCreateRows, calendar.relationLabels], [false, false, { [w.secretTask]: null }])
    assert.ok(!JSON.stringify(cal).includes('비밀 작업'))
    const line = (await contentOf(other, id, w.views.timeline)).timeline as unknown as { canEditStructure: boolean; canEditContent: boolean }
    assert.deepEqual([line.canEditStructure, line.canEditContent], [false, false])
    for (const viewId of [w.views.chart, w.views.map]) assert.equal((await contentOf(other, id, viewId)).toolbar.canEdit, false)

    const found = await okBundle(fx.owner, id, w.views.calendar, '프로젝트 02', { m: '2026-12' })
    assert.deepEqual(found.state === 'ok' && found.shape === 'calendar' && found.calendar?.rows.map((r) => r.id), [w.rows[1]])
  })

  test('★ 그릴 속성이 지워졌으면 안내(null) — 도구줄은 남는다(다시 고르는 길)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    for (const propertyId of [w.due, w.spot, w.stage.propertyId]) unwrap(await deleteProperty(fx.owner.ctx, w.projects.dataSourceId, propertyId))
    for (const [shape, viewId] of Object.entries(w.views)) {
      const b = await contentOf(fx.owner, w.projects.databaseId, viewId)
      assert.deepEqual([b.shape, b[shape], b.toolbar.canEdit], [shape, null, true])
    }
  })

  test('★ 붙인 소스의 타임라인 — 막대는 원본의 권한으로 끌고, 줌은 그릇의 권한으로 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await datedWorld()
    const container = unwrap(await createDatabase(fx.owner.ctx, { name: '그릇' }))
    unwrap(await attachLinkedDataSource(fx.owner.ctx, container.id, { dataSourceId: w.projects.dataSourceId }))
    const view = unwrap(await createView(fx.owner.ctx, container.id, { type: 'timeline', dataSourceId: w.projects.dataSourceId } as never))
    await onlyOtherSees(container.id, 'view')
    const line = (await contentOf(other, container.id, view.id)).timeline as unknown as { canEditStructure: boolean; canEditContent: boolean }
    assert.deepEqual([line.canEditStructure, line.canEditContent], [false, true], '그릇은 볼 수만 있어도 원본은 고칠 수 있다')
  })
})

describe('② 볼 수 없는 것', () => {
  test('★ 볼 수 없는 사람 · uuid 가 아닌 것 · 없는 것은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await onlyOtherSees(w.projects.databaseId, null)
    assert.deepEqual(await bundle(other, w.projects.databaseId), { ok: false, reason: 'not_found' })
    assert.deepEqual(await bundle(fx.owner, 'nope'), { ok: false, reason: 'not_found' })
    assert.deepEqual(await bundle(fx.owner, '00000000-0000-4000-8000-000000000000'), { ok: false, reason: 'not_found' })
  })
})

describe('③ 보기 전용 · 구조 잠금', () => {
  test('★ 보기 전용은 access 가 닫힌다 · 잠금은 canEditStructure 만 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await onlyOtherSees(w.projects.databaseId, 'view')
    const viewOnly = await okBundle(other, w.projects.databaseId)
    assert.equal(viewOnly.state, 'ok')
    if (viewOnly.state !== 'ok') return
    assert.ok(viewOnly.shape === 'table')
    assert.equal(viewOnly.table.access.canEditContent, false)
    assert.equal(viewOnly.table.access.canEditStructure, false)
    assert.equal(viewOnly.lock.canToggle, false)

    assert.equal((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: other.userId }, 'edit')).ok, true)
    const editable = await okBundle(other, w.projects.databaseId)
    if (editable.state !== 'ok' || editable.shape !== 'table') throw new Error('ok 인 표여야 한다')
    assert.equal(editable.table.access.canEditContent, true)

    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, true))
    const locked = await okBundle(fx.owner, w.projects.databaseId)
    if (locked.state !== 'ok' || locked.shape !== 'table') throw new Error('ok 인 표여야 한다')
    assert.equal(locked.lock.locked, true)
    assert.equal(locked.lock.canToggle, true)
    assert.equal(typeof locked.lock.note, 'string', '풀 수 있는 사람에게는 누가 · 언제')
    assert.equal(locked.table.access.canEditStructure, false, '구조만 닫힌다')
    assert.equal(locked.table.access.canEditContent, true, '행 · 칸은 열려 있다')
    assert.equal(locked.table.access.canCreateRows, true)
    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, false))
  })
})

describe('⑤ 연결 데이터베이스', () => {
  test('★ 원본의 권한과 그릇의 권한이 갈린다 · 원본을 볼 수 없으면 no_access', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const container = unwrap(await createDatabase(fx.owner.ctx, { name: '그릇' }))
    const attached = unwrap(await attachLinkedDataSource(fx.owner.ctx, container.id, { dataSourceId: w.projects.dataSourceId }))
    // 그릇은 다른 멤버가 고칠 수 있고 원본은 볼 수만 있다
    await onlyOtherSees(container.id, 'full_access')
    await onlyOtherSees(w.projects.databaseId, 'view')

    const linked = await okBundle(other, container.id, attached.viewId)
    assert.equal(linked.state, 'ok')
    if (linked.state !== 'ok') return
    assert.ok(linked.shape === 'table')
    assert.equal(linked.name, '그릇')
    assert.equal(linked.table.dataSourceId, w.projects.dataSourceId)
    assert.equal(linked.table.access.canEditContent, false, '행 · 칸은 원본의 권한')
    assert.equal(linked.table.viewAccess?.canEditStructure, true, '뷰 안의 일은 그릇의 권한')
    assert.equal(linked.views.length, 2, '탭 줄은 그릇의 뷰 전부')

    // 원본을 볼 수 없게 되면 그 뷰는 열리지 않는다 — 이름 · 행이 새지 않는다
    assert.equal((await revokeAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: other.userId })).ok, true)
    const blocked = await okBundle(other, container.id, attached.viewId)
    assert.equal(blocked.state, 'no_access')
    assert.equal(blocked.viewId, attached.viewId)
    assert.ok(!('table' in blocked))
    const text = JSON.stringify(blocked)
    for (const secret of ['프로젝트 01', '프로젝트 12', '비밀 작업', w.projects.dataSourceId, w.projects.databaseId]) {
      assert.ok(!text.includes(secret), `no_access 에 ${secret} 가 새었다`)
    }
    // 고르지 않으면 열 수 있는 첫 뷰(그릇 자신의 표)다
    const fallback = await okBundle(other, container.id)
    assert.equal(fallback.state, 'ok')
    assert.notEqual(fallback.viewId, attached.viewId)
  })
})

describe('⑦ 탭 줄의 값 (IB-2a)', () => {
  const CLOSED = { canEdit: false, canAddPersonal: false, canExport: false, canMerge: false, sources: [] }

  test('★ 주인 · 보기 전용 · 잠김 — 그리지 않는 뷰(대시보드)에서도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const dashboard = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'dashboard' }))
    await onlyOtherSees(w.projects.databaseId, 'view')
    const source = { id: w.projects.dataSourceId, name: '프로젝트', owned: true }
    for (const v of [null, dashboard.id]) {
      const mine = await okBundle(fx.owner, w.projects.databaseId, v)
      assert.equal(mine.state, v === null ? 'ok' : 'unsupported')
      assert.deepEqual(mine.tabs, { canEdit: true, canAddPersonal: true, canExport: true, canMerge: true, sources: [source] }, `주인 ${mine.state}`)
      assert.deepEqual(
        mine.views.map((view) => [view.id, view.type, view.dataSourceId]),
        [
          [w.projects.viewId, 'table', w.projects.dataSourceId],
          [dashboard.id, 'dashboard', w.projects.dataSourceId],
        ],
      )
      const viewOnly = await okBundle(other, w.projects.databaseId, v)
      assert.deepEqual(viewOnly.tabs, { canEdit: false, canAddPersonal: true, canExport: true, canMerge: false, sources: [source] }, `보기 전용 ${viewOnly.state}`)
    }

    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, true))
    for (const v of [null, dashboard.id]) {
      assert.deepEqual((await okBundle(fx.owner, w.projects.databaseId, v)).tabs, { canEdit: false, canAddPersonal: true, canExport: true, canMerge: true, sources: [source] }, '잠그면 주인도 뷰를 고치지 못한다(행은 더한다)')
    }
    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, false))
  })

  test('내보내기 정책을 끄면 멤버의 canExport 만 닫힌다 · 소유자는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await newTable('정책')
    await withTransaction((tx) => writeExportPolicyIn(tx, fx.workspaceId, false))
    try {
      assert.equal((await okBundle(other, w.databaseId)).tabs.canExport, false)
      assert.equal((await okBundle(fx.owner, w.databaseId)).tabs.canExport, true)
    } finally {
      await withTransaction((tx) => writeExportPolicyIn(tx, fx.workspaceId, true))
    }
    assert.equal((await okBundle(other, w.databaseId)).tabs.canExport, true)
  })

  test('★ 볼 수 없는 원본 — 그 뷰의 소스 id 는 null 이고 고를 소스에도 없다(볼 수 있는 뷰를 열었을 때도) · 그 뷰를 열면 고치기가 닫힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const secret = await newTable('비밀 원본')
    const container = unwrap(await createDatabase(fx.owner.ctx, { name: '그릇' }))
    const attached = unwrap(await attachLinkedDataSource(fx.owner.ctx, container.id, { dataSourceId: secret.dataSourceId }))
    await onlyOtherSees(container.id, 'full_access')

    const seen = await okBundle(fx.owner, container.id)
    assert.deepEqual(seen.tabs.sources.map((source) => [source.id, source.name, source.owned]), [
      [container.dataSourceId, '그릇', true],
      [secret.dataSourceId, '비밀 원본', false],
    ])
    assert.equal(seen.views.find((view) => view.id === attached.viewId)?.dataSourceId, secret.dataSourceId)

    await onlyOtherSees(secret.databaseId, null)
    const own = await okBundle(other, container.id)
    assert.equal(own.state, 'ok')
    assert.deepEqual(own.tabs, { canEdit: true, canAddPersonal: true, canExport: true, canMerge: true, sources: [{ id: container.dataSourceId, name: '그릇', owned: true }] })
    const blocked = await okBundle(other, container.id, attached.viewId)
    assert.equal(blocked.state, 'no_access')
    assert.deepEqual(blocked.tabs, CLOSED)
    for (const b of [own, blocked]) {
      assert.equal(b.views.length, 2, '탭은 그릇의 것이라 선다')
      assert.equal(b.views.find((view) => view.id === attached.viewId)?.dataSourceId, null)
      // 그릇의 뷰 이름은 그릇의 것이라 실린다 — 원본의 id 는 어디에도 없다
      for (const id of [secret.dataSourceId, secret.databaseId]) assert.ok(!JSON.stringify(b).includes(id), `${b.state} 에 원본의 id 가 새었다`)
      assert.ok(!JSON.stringify(b.tabs).includes('비밀 원본'), `${b.state} 의 고를 소스에 원본의 이름이 새었다`)
    }
  })
})

describe('⑧ 도구줄의 값 · 검색어 (IB-3)', () => {
  const contains = (propertyId: string, value: string) => ({ op: 'and' as const, children: [{ property_id: propertyId, operator: 'contains', value }] })
  const okOf = async (actor: Actor, databaseId: string, v: string | null = null, q: string | null = null) => {
    const b = await okBundle(actor, databaseId, v, q)
    if (b.state !== 'ok') throw new Error('ok 여야 한다')
    return b
  }

  test('★ 데이터베이스 화면이 넘기는 것과 같다 — 거르기의 사람 · 행 이름 · 정렬 · 그룹 · JSON 왕복(평평한 표 · 그룹이 걸린 표)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    const taskColumn = unwrap(await getView(fx.owner.ctx, w.projects.viewId)).columns.find((c) => c.name === '작업들')!.propertyId
    for (const v of [w.projects.viewId, w.groupedId]) {
      unwrap(
        await updateView(fx.owner.ctx, v, {
          filter: { op: 'or', children: [contains(w.who.propertyId, fx.owner.userId).children[0]!, contains(taskColumn, w.lateTask).children[0]!] } as never,
          sorts: [{ property_id: w.projects.titleId, direction: 'desc' }],
        }),
      )
      const b = await okOf(fx.owner, w.projects.databaseId, v)
      const screen = unwrap(await readViewScreen(fx.owner.ctx, { ...(await screenInput(fx.owner, w.projects.databaseId, v)), toolbar: true }))
      assert.ok(screen.catalog.length > 0 && screen.automationBadge !== null, '전제: 화면의 준비는 연산자 목록 · automation 배지도 읽는다')
      assert.deepEqual(b.toolbar, toolbarJson(fx.workspaceId, unwrap(await getView(fx.owner.ctx, v)), screen, null))
      assert.deepEqual(JSON.parse(JSON.stringify(b)), b)

      assert.equal(b.toolbar.canEdit, true)
      assert.deepEqual(b.toolbar.peopleNames, screen.filterPeopleNames)
      assert.equal(Object.keys(b.toolbar.peopleNames!)[0], fx.owner.userId, '칩이 이름으로 그린다')
      assert.deepEqual(b.toolbar.rowTitles, { [w.lateTask]: '늦은 작업' })
      assert.ok(b.toolbar.board?.allowNone, '표는 그룹을 걸고 푼다')
      assert.equal(b.toolbar.board!.groups.length, v === w.groupedId ? 2 : 0, '그룹 패널의 목록')
      assert.deepEqual(b.notices, [])
      assert.ok(!('catalog' in b.toolbar), '연산자 목록은 따로 한 번만 받는다')
    }
  })

  test('★ 볼 수만 있는 사람 — 고치기가 닫히고, 자기 거르기는 "나만의 것" 으로 실린다(남의 묶음은 그대로) · 잠그면 주인도 닫힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await onlyOtherSees(w.projects.databaseId, 'view')
    const mine = contains(w.projects.titleId, '프로젝트 01')
    unwrap(await setPersonalView(other.ctx, w.projects.viewId, { filter: mine }))
    const b = await okOf(other, w.projects.databaseId)
    assert.deepEqual([b.toolbar.canEdit, b.toolbar.personal, b.toolbar.filter], [false, { filter: true, sorts: false }, mine])
    assert.deepEqual(b.shape === 'table' && b.table.rows.map((r) => r.id), [w.rows[0]])
    const owner = await okOf(fx.owner, w.projects.databaseId)
    assert.deepEqual([owner.toolbar.canEdit, owner.toolbar.personal, owner.toolbar.filter], [true, null, null])

    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, true))
    assert.equal((await okOf(fx.owner, w.projects.databaseId)).toolbar.canEdit, false)
    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, false))
  })

  test('★ 검색어 — 다듬어 쓰고(공백 · 길이) 쓴 것을 실어 준다 · 행과 그룹의 개수가 좁혀지고 · 표가 새로 선다(contentKey)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await groupedWorld()
    const plain = await okOf(fx.owner, w.projects.databaseId)
    assert.equal(plain.toolbar.search, null)
    const b = await okOf(fx.owner, w.projects.databaseId, null, '  프로젝트 03 ')
    assert.equal(b.toolbar.search, '프로젝트 03')
    assert.deepEqual(b.shape === 'table' && b.table.rows.map((r) => r.id), [w.rows[2]])
    assert.notEqual(b.contentKey, plain.contentKey)
    assert.equal((await okOf(fx.owner, w.projects.databaseId, null, '   ')).contentKey, plain.contentKey, '빈 글은 검색이 아니다')
    const long = await okOf(fx.owner, w.projects.databaseId, null, '가'.repeat(MAX_SEARCH_LENGTH + 50))
    assert.equal(long.toolbar.search?.length, MAX_SEARCH_LENGTH, '거부하지 않고 자른다')

    const grouped = await okOf(fx.owner, w.projects.databaseId, w.groupedId, '늦은')
    assert.ok(grouped.shape === 'grouped')
    assert.deepEqual(grouped.shape === 'grouped' && grouped.grouped.groups.map((g) => [g.key === w.ga, g.count]).filter(([, n]) => n !== 0), [[true, 1]])
  })

  test('★ 지운 속성의 조건을 뺐다는 알림이 실린다 — 지운 사람이 아니라 보던 사람에게 · 본 뒤에는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await updateView(fx.owner.ctx, w.projects.viewId, { filter: contains(w.who.propertyId, fx.owner.userId) as never }))
    unwrap(await deleteProperty(fx.owner.ctx, w.projects.dataSourceId, w.who.propertyId))
    const b = await okOf(other, w.projects.databaseId)
    assert.deepEqual(b.notices.map((n) => [n.propertyName, n.filters]), [['담당', 1]])
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b)
    unwrap(await ackViewNotices(other.ctx, w.projects.viewId, b.notices.map((n) => n.id)))
    assert.deepEqual((await okOf(other, w.projects.databaseId)).notices, [])
  })

  test('그리지 않는 뷰(폼)에는 도구줄의 값이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(fx.owner.ctx, w.projects.databaseId))
    const b = await okBundle(fx.owner, w.projects.databaseId, form.viewId, '찾을 글')
    assert.ok(b.state === 'unsupported' && !('toolbar' in b) && !('notices' in b))
  })
})

describe('⑥ 볼 수 없는 관계 대상', () => {
  test('★ 대상 표를 볼 수 없는 사람의 묶음에는 대상의 제목이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await onlyOtherSees(w.projects.databaseId, 'view')
    await onlyOtherSees(w.tasks.databaseId, null)
    const b = await okBundle(other, w.projects.databaseId)
    assert.equal(b.state, 'ok')
    if (b.state !== 'ok') return
    assert.ok(b.shape === 'table')
    assert.deepEqual(b.table.relationLabels, { [w.secretTask]: null }, '볼 수 없는 대상은 null(칩 대신 "볼 수 없는 연결") — 제목이 없다')
    assert.deepEqual(b.table.relationIcons, {})
    assert.ok(!JSON.stringify(b).includes('비밀 작업'))
  })
})
