/**
 * 본문 안의 표의 묶음 — 서버 (IB-1a · F-04-14 · 정본 §3.5 [보강 IB-1], DB 필요)
 *
 *   ① 주인 — `ok` · 처음 10행 · 다음 커서 · 머리(커서 · 시각 · 뷰 목록 · 잠금) · relation · 사람 · rollup · 수식 계획이 실린다 · JSON 왕복이 같다
 *   ② 볼 수 없는 사람 · uuid 가 아닌 것 · 없는 것은 모두 `not_found`
 *   ③ 보기 전용 — 표의 `access` 가 닫힌다 · 구조 잠금은 `canEditStructure` 만 닫는다(행 · 칸은 열린다)
 *   ④ 그룹이 걸린 표 · 다른 뷰 종류 — `unsupported`(표 · 행이 없다)
 *   ⑤ 연결 데이터베이스 — 원본의 권한과 그릇의 권한이 갈려 실린다 · 원본을 볼 수 없으면 `no_access`(원본의 이름 · 행이 새지 않는다)
 *   ⑥ 볼 수 없는 관계 대상의 이름이 실리지 않는다
 *   ⑦ 탭 줄의 값(IB-2a) — 고칠 수 있나 · 내보낼 수 있나 · 고를 소스(주인 · 보기 전용 · 잠김 · 못 그리는 뷰에서도) · 볼 수 없는 원본의 id 는 null 이다
 *
 * 반사실: `readViewScreen` 이 `rowLimit` 을 버리면 ① 의 10행이, `chooseView` 가 숨긴 소스를 건너뛰지 않으면 ⑤ 가, `grouped` 를 행 읽기 뒤로 미루면 ④ 가
 * (행이 실린다), `splitLinkedAccess` 를 거치지 않으면 ⑤ 의 갈림이, 관계 이름을 걸러 주는 `loadRelationLabels` 를 우회하면 ⑥ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { createDatabase } from './database.ts'
import { addProperty, getSchema } from './property.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { addRollupProperty } from './rollup.ts'
import { addFormulaProperty } from './formula-property.ts'
import { attachLinkedDataSource } from './data-source.ts'
import { createRow } from './row.ts'
import { createView } from './view.ts'
import { INLINE_PREVIEW_ROWS } from './inline-preview.ts'
import { readScreenBundle, type ScreenBundle } from './screen-bundle.ts'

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
const bundle = async (actor: Actor, databaseId: string, v: string | null = null) => readScreenBundle(actor.ctx, databaseId, v, viewer)
const okBundle = async (actor: Actor, databaseId: string, v: string | null = null): Promise<ScreenBundle> => unwrap(await bundle(actor, databaseId, v))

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
    assert.ok(Object.values(table.peopleNames).length >= 1, '사람 칸의 이름')
    assert.deepEqual(Object.keys(table.relationLabels), [w.secretTask], '볼 수 있는 대상의 제목')
    assert.equal(table.relationLabels[w.secretTask], '비밀 작업')
    assert.ok(table.rollupValues.values[w.rows[0]!], '첫 행의 rollup 값')
    assert.ok(table.formulaPlan && table.formulaPlan.sources.some((s) => s.id === w.formula.propertyId), '수식 계획에 속성 전부')
    assert.equal(table.access.canEditContent, true)
    // JSON 왕복 — Map · Set · Date · bigint 가 없다
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b)
  })

  test('★ 표가 아닌 뷰 · 있는 그룹 — unsupported 이고 표 · 행이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const board = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'board', groupBy: { property_id: w.stage.propertyId } }))
    const grouped = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'table', groupBy: { property_id: w.stage.propertyId } }))

    const byType = await okBundle(fx.owner, w.projects.databaseId, board.id)
    assert.equal(byType.state, 'unsupported')
    if (byType.state === 'unsupported') assert.equal(byType.reason, 'view_type')
    assert.equal(byType.viewId, board.id)
    assert.ok(!('table' in byType) && !('rows' in byType), '행을 읽지 않는다')

    const byGroup = await okBundle(fx.owner, w.projects.databaseId, grouped.id)
    assert.equal(byGroup.state, 'unsupported')
    if (byGroup.state === 'unsupported') assert.equal(byGroup.reason, 'grouped')
    assert.ok(!('table' in byGroup))
    assert.equal(byGroup.views.length, 3, '머리는 같다 — 탭 줄')
    assert.deepEqual(JSON.parse(JSON.stringify(byGroup)), byGroup)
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
    assert.equal(viewOnly.table.access.canEditContent, false)
    assert.equal(viewOnly.table.access.canEditStructure, false)
    assert.equal(viewOnly.lock.canToggle, false)

    assert.equal((await grantAccess(fx.owner.ctx, w.projects.databaseId, { type: 'user', id: other.userId }, 'edit')).ok, true)
    const editable = await okBundle(other, w.projects.databaseId)
    if (editable.state !== 'ok') throw new Error('ok 여야 한다')
    assert.equal(editable.table.access.canEditContent, true)

    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, true))
    const locked = await okBundle(fx.owner, w.projects.databaseId)
    if (locked.state !== 'ok') throw new Error('ok 여야 한다')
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
  const CLOSED = { canEdit: false, canExport: false, sources: [] }

  test('★ 주인 · 보기 전용 · 잠김 — 못 그리는 뷰(보드)에서도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const board = unwrap(await createView(fx.owner.ctx, w.projects.databaseId, { type: 'board', groupBy: { property_id: w.stage.propertyId } }))
    await onlyOtherSees(w.projects.databaseId, 'view')
    const source = { id: w.projects.dataSourceId, name: '프로젝트', owned: true }
    for (const v of [null, board.id]) {
      const mine = await okBundle(fx.owner, w.projects.databaseId, v)
      assert.equal(mine.state, v === null ? 'ok' : 'unsupported')
      assert.deepEqual(mine.tabs, { canEdit: true, canExport: true, sources: [source] }, `주인 ${mine.state}`)
      assert.deepEqual(
        mine.views.map((view) => [view.id, view.type, view.dataSourceId]),
        [
          [w.projects.viewId, 'table', w.projects.dataSourceId],
          [board.id, 'board', w.projects.dataSourceId],
        ],
      )
      const viewOnly = await okBundle(other, w.projects.databaseId, v)
      assert.deepEqual(viewOnly.tabs, { canEdit: false, canExport: true, sources: [source] }, `보기 전용 ${viewOnly.state}`)
    }

    unwrap(await setDatabaseLock(fx.owner.ctx, w.projects.databaseId, true))
    for (const v of [null, board.id]) {
      assert.deepEqual((await okBundle(fx.owner, w.projects.databaseId, v)).tabs, { canEdit: false, canExport: true, sources: [source] }, '잠그면 주인도 뷰를 고치지 못한다')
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
    assert.deepEqual(own.tabs, { canEdit: true, canExport: true, sources: [{ id: container.dataSourceId, name: '그릇', owned: true }] })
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

describe('⑥ 볼 수 없는 관계 대상', () => {
  test('★ 대상 표를 볼 수 없는 사람의 묶음에는 대상의 제목이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await onlyOtherSees(w.projects.databaseId, 'view')
    await onlyOtherSees(w.tasks.databaseId, null)
    const b = await okBundle(other, w.projects.databaseId)
    assert.equal(b.state, 'ok')
    if (b.state !== 'ok') return
    assert.deepEqual(b.table.relationLabels, { [w.secretTask]: null }, '볼 수 없는 대상은 null(칩 대신 "볼 수 없는 연결") — 제목이 없다')
    assert.deepEqual(b.table.relationIcons, {})
    assert.ok(!JSON.stringify(b).includes('비밀 작업'))
  })
})
