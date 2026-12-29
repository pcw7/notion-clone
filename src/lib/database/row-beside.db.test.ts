/**
 * 행 사이에 새 행 — IR-1 (정본 §3.5 [보강 IR-1])
 *
 * 이 파일이 지키는 것.
 *
 *   ① 기준 행의 바로 위 · 아래(맨 앞의 위 · 맨 끝의 아래도) · 이웃 키가 붙어 있어도 100번 넣어 차례가 맞다
 *   ② 기준이 휴지통 · 남의 표 · 없는 id · 템플릿 · 글자가 uuid 가 아니면 맨 끝에 선다(실패하지 않는다)
 *   ③ 손으로 둔 차례(`row_position`)가 있는 뷰에서도 위 · 아래 · 뷰 둘 · 그룹 안의 차례와 그룹의 값
 *   ④ 하위 항목 — 기준 행과 같은 부모 · 최상위면 최상위(템플릿으로 만들 때도)
 *   ⑤ 뷰 필터의 값 · 템플릿의 값 · 권한(`create_child`) · 다른 워크스페이스
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { withTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { readRelation, linkRows } from './relation.ts'
import { createRow, trashRow, updateCells, type RowPlace, type RowSummary } from './row.ts'
import { createRowBeside, type CreateRowBesideResult } from './row-beside.ts'
import { moveViewRow } from './row-order.ts'
import { queryRows } from './query.ts'
import { queryGroupRows } from './group.ts'
import { moveRows } from './group-move.ts'
import { createTemplate } from './template.ts'
import { createView, updateView } from './view.ts'
import { enableSubItems, type SubItemPair } from './sub-items.ts'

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

type Table = { databaseId: string; dataSourceId: string; viewId: string; titleId: string }

const unwrap = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.equal(r.ok, true, `실패: ${JSON.stringify(r)}`)
  return r as Extract<T, { ok: true }>
}

const newTable = async (): Promise<Table> => {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: '표' }))
  const schema = unwrap(await getSchema(fx.owner.ctx, created.value.dataSourceId))
  return {
    databaseId: created.value.id,
    dataSourceId: created.value.dataSourceId,
    viewId: created.value.defaultViewId as string,
    titleId: schema.value.properties.find((p) => p.type === 'title')!.id,
  }
}

const titleCell = (propertyId: string, text: string) => ({ propertyId, value: { type: 'title' as const, title: [textRun(text)] } })

const rowOf = async (table: Table, title: string): Promise<RowSummary> =>
  unwrap(await createRow(fx.owner.ctx, table.dataSourceId, { cells: [titleCell(table.titleId, title)] })).value

const nameOf = (row: { readonly title: string }) => row.title

const beside = (table: Table, anchor: string, side: RowPlace['side'], title: string, extra: { templateId?: string } = {}, ctx = fx.owner.ctx) =>
  createRowBeside(ctx, table.dataSourceId, { rowId: anchor, side }, { cells: title === '' ? [] : [titleCell(table.titleId, title)], ...extra })

const made = async (result: Promise<CreateRowBesideResult>): Promise<RowSummary> => unwrap(await result).value.row

/** 그 뷰가 보이는 차례(손으로 둔 차례 → 트리 순서). */
const shown = async (table: Table, viewId = table.viewId): Promise<string> =>
  unwrap(await queryRows(fx.owner.ctx, table.dataSourceId, { manualOrderViewId: viewId, limit: 200 })).value.rows.map(nameOf).join(' ')

const abc = async () => {
  const table = await newTable()
  const a = await rowOf(table, 'a')
  const b = await rowOf(table, 'b')
  const c = await rowOf(table, 'c')
  return { table, a: a.id, b: b.id, c: c.id }
}

describe('행 사이에 새 행 — 자리', () => {
  test('★ 위 · 아래 · 맨 앞의 위 · 맨 끝의 아래', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, a, b, c } = await abc()
    await made(beside(table, b, 'above', 'u'))
    await made(beside(table, b, 'below', 'd'))
    await made(beside(table, a, 'above', '앞'))
    await made(beside(table, c, 'below', '뒤'))
    assert.equal(await shown(table), '앞 a u b d c 뒤')
  })

  test('이웃 키가 붙어 있어도 — 같은 행의 아래에 100번 · 위에 100번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, a, b } = await abc()
    for (let i = 0; i < 100; i += 1) await made(beside(table, a, 'below', `d${i}`))
    for (let i = 0; i < 100; i += 1) await made(beside(table, b, 'above', `u${i}`))
    const expected = [
      'a',
      ...Array.from({ length: 100 }, (_, i) => `d${99 - i}`),
      ...Array.from({ length: 100 }, (_, i) => `u${i}`),
      'b',
      'c',
    ]
    // 한 번에 읽는 상한(100)을 넘으므로 키 차례로 직접 읽는다
    const rows = await withTransaction((tx) =>
      tx.query<{ title: string }>(
        `SELECT v.value -> 'title' -> 0 ->> 'plain_text' AS title FROM block b
           JOIN page_property_value v ON v.page_id = b.id AND v.property_id = $2
          WHERE b.parent_id = $1 ORDER BY b.order_key COLLATE "C"`,
        [table.dataSourceId, table.titleId],
      ),
    )
    assert.equal(rows.map((r) => r.title).join(' '), expected.join(' '))
  })

  test('★ 기준이 휴지통 · 남의 표 · 템플릿 · 없는 id · uuid 가 아닌 글자면 맨 끝', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, a, b } = await abc()
    const elsewhere = await newTable()
    const foreign = await rowOf(elsewhere, '남')
    const template = unwrap(await createTemplate(fx.owner.ctx, table.dataSourceId, { title: '틀' })).value
    unwrap(await trashRow(fx.owner.ctx, a))
    await made(beside(table, a, 'above', '1'))
    await made(beside(table, foreign.id, 'above', '2'))
    await made(beside(table, template.id, 'above', '3'))
    await made(beside(table, randomUUID(), 'below', '4'))
    await made(beside(table, '아무거나', 'below', '5'))
    assert.equal(await shown(table), 'b c 1 2 3 4 5')
    assert.ok(b)
  })
})

describe('행 사이에 새 행 — 손으로 둔 차례 · 그룹', () => {
  test('★ 자리 있는 행 · 없는 행 · 뷰 둘 — 뷰마다 기준 행의 바로 위 · 아래', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, a, b, c } = await abc()
    const list = unwrap(await createView(fx.owner.ctx, table.databaseId, { type: 'list' })).value.id
    // 첫 뷰: c b a (a 만 자리가 없게 — c 를 b 앞에)
    unwrap(await moveViewRow(fx.owner.ctx, table.viewId, { rowId: c, beforeRowId: a }))
    unwrap(await moveViewRow(fx.owner.ctx, table.viewId, { rowId: b, beforeRowId: a }))
    assert.equal(await shown(table), 'c b a')
    unwrap(await moveViewRow(fx.owner.ctx, list, { rowId: a, beforeRowId: null }))
    assert.equal(await shown(table, list), 'b c a')
    await made(beside(table, b, 'above', 'u'))
    await made(beside(table, b, 'below', 'd'))
    await made(beside(table, c, 'above', '앞'))
    assert.equal(await shown(table), '앞 c u b d a')
    assert.equal(await shown(table, list), 'u b d 앞 c a')
  })

  test('★ 그룹 안에서 — 그 그룹의 값을 받고 손으로 둔 차례에서도 곁에 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = await newTable()
    const schema = unwrap(await addProperty(fx.owner.ctx, table.dataSourceId, { name: '종류', type: 'select' })).value
    const kind = schema.properties.find((p) => p.name === '종류')!.id
    const option = randomUUID()
    await withTransaction((tx) =>
      tx.query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, '가', 'blue', 'a0')`, [option, kind]),
    )
    const cell = { propertyId: kind, value: { type: 'select' as const, select: { id: option } } }
    const rows: string[] = []
    for (const title of ['a', 'b', 'c']) {
      const row = unwrap(await createRow(fx.owner.ctx, table.dataSourceId, { cells: [titleCell(table.titleId, title), cell] })).value
      rows.push(row.id)
    }
    unwrap(await updateView(fx.owner.ctx, table.viewId, { groupBy: { property_id: kind } }))
    unwrap(await moveRows(fx.owner.ctx, table.viewId, { rowIds: [rows[2]!], groupKey: option, beforeRowId: rows[0]!, within: true }))
    const inGroup = async () => unwrap(await queryGroupRows(fx.owner.ctx, table.viewId, option)).value.rows.map(nameOf).join(' ')
    assert.equal(await inGroup(), 'c a b')
    unwrap(
      await createRowBeside(fx.owner.ctx, table.dataSourceId, { rowId: rows[0]!, side: 'above' }, { cells: [titleCell(table.titleId, 'u'), cell] }),
    )
    unwrap(
      await createRowBeside(fx.owner.ctx, table.dataSourceId, { rowId: rows[2]!, side: 'below' }, { cells: [titleCell(table.titleId, 'd'), cell] }),
    )
    assert.equal(await inGroup(), 'c d u a b')
  })
})

describe('행 사이에 새 행 — 하위 항목 · 값 · 권한', () => {
  const subTable = async () => {
    const table = await newTable()
    const enabled = unwrap(await enableSubItems(fx.owner.ctx, table.dataSourceId))
    const pair: SubItemPair = enabled.value
    const parent = await rowOf(table, '부모')
    const first = await rowOf(table, '자1')
    const second = await rowOf(table, '자2')
    unwrap(await linkRows(fx.owner.ctx, first.id, pair.parentPropertyId, { add: [parent.id] }))
    unwrap(await linkRows(fx.owner.ctx, second.id, pair.parentPropertyId, { add: [parent.id] }))
    return { table, pair, parent: parent.id, first: first.id, second: second.id }
  }
  const parentsOf = async (pair: SubItemPair, rowId: string) =>
    unwrap(await readRelation(fx.owner.ctx, rowId, pair.parentPropertyId)).value.items.map((r) => r.id)

  test('★ 기준이 하위 항목이면 같은 부모 · 최상위면 최상위', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, pair, parent, second } = await subTable()
    const child = await made(beside(table, second, 'above', '자사이'))
    assert.deepEqual(await parentsOf(pair, child.id), [parent])
    const top = await made(beside(table, parent, 'below', '위층'))
    assert.deepEqual(await parentsOf(pair, top.id), [])
    const children = unwrap(await readRelation(fx.owner.ctx, parent, pair.childrenPropertyId)).value.items.map((r) => r.id)
    assert.ok(children.includes(child.id), '부모의 하위 항목 칸에도 있다')
  })

  test('템플릿으로 만들 때도 — 템플릿의 값 · 자리 · 기준 행의 부모', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, pair, parent, first } = await subTable()
    const template = unwrap(await createTemplate(fx.owner.ctx, table.dataSourceId, { title: '틀 제목' })).value
    // 템플릿이 다른 부모를 적어 두었어도 기준 행의 자리가 정한다
    const stray = await rowOf(table, '다른 부모')
    unwrap(await linkRows(fx.owner.ctx, template.id, pair.parentPropertyId, { add: [stray.id] }))
    const child = await made(beside(table, first, 'above', '', { templateId: template.id }))
    assert.equal(nameOf(child), '틀 제목')
    assert.deepEqual(await parentsOf(pair, child.id), [parent])
    const top = await made(beside(table, parent, 'above', '', { templateId: template.id }))
    assert.deepEqual(await parentsOf(pair, top.id), [])
    assert.equal(await shown(table), '틀 제목 부모 틀 제목 자1 자2 다른 부모')
    const gone = await createRowBeside(fx.owner.ctx, table.dataSourceId, { rowId: first, side: 'above' }, { templateId: randomUUID() })
    assert.deepEqual(gone.ok === false ? [gone.status, gone.reason] : gone, [404, 'not_found'])
  })

  test('뷰 필터의 값을 채운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, b } = await abc()
    const schema = unwrap(await addProperty(fx.owner.ctx, table.dataSourceId, { name: '완료', type: 'checkbox' })).value
    const done = schema.properties.find((p) => p.name === '완료')!.id
    unwrap(await updateCells(fx.owner.ctx, b, { cells: [{ propertyId: done, value: { type: 'checkbox', checkbox: true } }] }))
    const row = await made(
      createRowBeside(
        fx.owner.ctx,
        table.dataSourceId,
        { rowId: b, side: 'below' },
        { viewFilter: { property_id: done, operator: 'equals', value: true } },
      ),
    )
    const stored = await withTransaction((tx) =>
      tx.query<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row.id, done]),
    )
    assert.deepEqual(stored[0]?.value, { type: 'checkbox', checkbox: true })
  })

  test('★ 볼 수만 있으면 forbidden · 못 보면 not_found · 다른 워크스페이스는 not_found — 아무것도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { table, a } = await abc()
    unwrap(await grantAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: fx.owner.userId }, 'full_access'))
    unwrap(await grantAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: other.userId }, 'view'))
    unwrap(await revokeAccess(fx.owner.ctx, table.databaseId, { type: 'workspace_everyone', id: null }))
    const viewer = await beside(table, a, 'above', 'x', {}, other.ctx)
    assert.deepEqual(viewer.ok === false ? viewer.status : 201, 403)
    unwrap(await revokeAccess(fx.owner.ctx, table.databaseId, { type: 'user', id: other.userId }))
    const blind = await beside(table, a, 'above', 'x', {}, other.ctx)
    assert.deepEqual(blind.ok === false ? blind.status : 201, 404)
    const stranger = await makeFixture()
    const outside = await beside(table, a, 'above', 'x', {}, stranger.owner.ctx)
    assert.deepEqual(outside.ok === false ? outside.status : 201, 404)
    assert.equal(await shown(table), 'a b c')
  })
})
