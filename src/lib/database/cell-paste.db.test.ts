/**
 * 표의 칸 범위에 붙여넣기 · 비우기 · 되돌리기 (CB-1 · 정본 [보강 CB-1])
 *
 * 이 파일이 지키는 것.
 *
 *   ① 전부 아니면 전무 — 권한 · 잠금 · 다른 소스의 행 · 값의 모양이 하나라도 틀리면 아무것도 바뀌지 않는다
 *   ② 읽지 못한 값은 그 칸만 두고 센다 · 남이 먼저 버린 행은 건너뛴다 · 상한
 *   ③ 행마다의 일(자동화)은 단건처럼 행마다 한 번
 *   ④ 되돌리기 — 지금 값이 붙인 값과 같은 칸만 · 남이 고친 새 행은 남긴다
 *   ⑤ 겹치는 두 요청이 교착하지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query, queryOne } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { textRun } from '../contracts/rich-text.ts'
import { asBlockId } from '../ids.ts'
import { createDatabase } from './database.ts'
import { MAX_PASTE_CELLS, MAX_PASTE_ROWS } from './limits.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import type { MvpPropertyType } from './property-types.ts'
import { createRow, trashRow, updateCells } from './row.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { pasteCells, undoPasteCells, type PasteCell } from './cell-paste.ts'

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
const done = <R extends { ok: boolean; reason?: string }>(r: R): Extract<R, { ok: true }> => {
  assert.equal(r.ok, true, `실패: ${r.reason ?? ''}`)
  return r as Extract<R, { ok: true }>
}
const refused = (r: { ok: true } | { ok: false; reason: string }, reason: string) => assert.equal(r.ok === false ? r.reason : 'ok', reason)

async function table(name = '표') {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const prop = async (n: string, type: MvpPropertyType): Promise<string> =>
    unwrap(await addProperty(fx.owner.ctx, ds, { name: n, type })).properties.find((p) => p.name === n)!.id
  const row = async (title: string) =>
    unwrap(await createRow(fx.owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).id
  const rows = async (n: number) => {
    const ids: string[] = []
    for (let i = 0; i < n; i += 1) ids.push(await row(`행 ${i + 1}`))
    return ids
  }
  return { databaseId: created.id, ds, titleId, prop, row, rows }
}

const valueOf = async (rowId: string, propertyId: string): Promise<unknown> =>
  (await query<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId]))[0]?.value
const numberOf = async (rowId: string, propertyId: string) => ((await valueOf(rowId, propertyId)) as { number?: number | null } | undefined)?.number
const liveRows = async (ds: string) =>
  (await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE parent_id = $1 AND lifecycle = 'live'`, [ds]))!.n
const t_ = (propertyId: string, text: string): PasteCell => ({ propertyId, text })
const paste = (ds: string, rows: { rowId: string; cells: PasteCell[] }[], creates: { cells: PasteCell[] }[] = []) =>
  pasteCells(fx.owner.ctx, ds, { rows, creates })

describe('붙여넣기', () => {
  test('★ 여러 타입의 글을 읽고 · 읽지 못한 칸만 두고 센다 · 없는 옵션은 만든다 · 새 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const s = await tb.prop('분류', 'select')
    const d = await tb.prop('날짜', 'date')
    const who = await tb.prop('담당', 'people')
    const [a, b] = await tb.rows(2)
    done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '1'), t_(d, '2026-01-02')] }]))

    const r = done(
      await paste(
        tb.ds,
        [
          { rowId: a!, cells: [t_(n, '$1,200'), t_(s, '빨강'), t_(d, '내일쯤'), t_(who, '보는 사람')] },
          { rowId: b!, cells: [t_(n, '50%'), t_(s, '빨강')] },
        ],
        [{ cells: [t_(tb.titleId, '새 줄'), t_(n, '글자')] }],
      ),
    )
    assert.equal(r.unreadable, 2)
    assert.equal(r.pasted, 6)
    assert.equal(r.created.length, 1)
    assert.equal(r.options.length, 1)
    assert.equal(await numberOf(a!, n), 1200)
    assert.equal(await numberOf(b!, n), 0.5)
    // 읽지 못한 날짜는 있던 값 그대로
    assert.equal(((await valueOf(a!, d)) as { date: { start: string } }).date.start, '2026-01-02')
    assert.deepEqual((await valueOf(a!, who)) as unknown, { type: 'people', people: [{ id: viewer.userId }] })
    assert.equal(await liveRows(tb.ds), 3)
    assert.equal(await numberOf(r.created[0]!.rowId, n), undefined)
  })

  test('빈 글은 비우기 · 상태의 없는 이름은 만들지 않는다 · 계산 · 자동 속성은 건너뛴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const st = await tb.prop('상태', 'status')
    const [a] = await tb.rows(1)
    done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '3')] }]))
    const r = done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, ''), t_(st, '없는 상태')] }]))
    assert.equal(r.unreadable, 1)
    assert.equal(r.options.length, 0)
    assert.equal((await numberOf(a!, n)) ?? null, null)
  })

  test('★ 사이에 버려진 행은 건너뛰고 수를 돌려준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const [a, b] = await tb.rows(2)
    unwrap(await trashRow(fx.owner.ctx, b!))
    const r = done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '1')] }, { rowId: b!, cells: [t_(n, '2')] }]))
    assert.equal(r.skippedRows, 1)
    assert.equal(r.pasted, 1)
  })

  test('연결 — 우리 형식의 값으로만 · 글은 읽지 못한 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const target = await table('상대')
    const rel = unwrap(await addRelationProperty(fx.owner.ctx, tb.ds, { name: '연결', targetDataSourceId: target.ds })).propertyId
    const [a, b] = await tb.rows(2)
    const [x, y] = await target.rows(2)
    unwrap(await linkRows(fx.owner.ctx, a!, rel, { add: [x!] }))
    const r = done(
      await paste(tb.ds, [
        { rowId: a!, cells: [{ propertyId: rel, value: { type: 'relation', relation: [{ id: y }] } }] },
        { rowId: b!, cells: [t_(rel, '행 1')] },
      ]),
    )
    assert.equal(r.unreadable, 1)
    assert.deepEqual(r.changes[0]!.cells[0]!.after, { type: 'relation', relation: [{ id: y }] })
    const edges = async () => (await query<{ to_page_id: string }>(`SELECT to_page_id FROM relation_edge WHERE from_page_id = $1 AND property_id = $2`, [a, rel])).map((e) => e.to_page_id)
    assert.deepEqual(await edges(), [y])
    done(await undoPasteCells(fx.owner.ctx, tb.ds, { rows: r.changes, created: [] }))
    assert.deepEqual(await edges(), [x])
  })
})

describe('전부 아니면 전무', () => {
  test('★ 잠긴 행 · 틀린 값이 뒤에 있으면 앞의 행과 새 행도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const ids = (await tb.rows(2)).sort()
    const [first, last] = ids
    // 잠금은 id 순으로 뒤의 행에 — 앞의 행을 먼저 쓴 뒤에 거절된다
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(last!), true)).ok, true)
    refused(await paste(tb.ds, [{ rowId: first!, cells: [t_(n, '1')] }, { rowId: last!, cells: [t_(n, '2')] }], [{ cells: [t_(n, '3')] }]), 'locked')
    assert.equal(await numberOf(first!, n), undefined)
    assert.equal(await liveRows(tb.ds), 2)

    refused(await paste(tb.ds, [{ rowId: first!, cells: [t_(n, '1')] }], [{ cells: [{ propertyId: n, value: { type: 'number', number: '글' } }] }]), 'invalid_value')
    assert.equal(await numberOf(first!, n), undefined)
    assert.equal(await liveRows(tb.ds), 2)
  })

  test('★ 볼 수만 있는 사람은 붙이지도 · 만들지도 · 되돌리지도 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const [a] = await tb.rows(1)
    const database = asBlockId(tb.databaseId)
    assert.equal((await stopInheriting(fx.owner.ctx, database)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, database, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: viewer.userId }, 'view')).ok, true)
    refused(await pasteCells(viewer.ctx, tb.ds, { rows: [{ rowId: a!, cells: [t_(n, '1')] }], creates: [] }), 'forbidden')
    refused(await pasteCells(viewer.ctx, tb.ds, { rows: [], creates: [{ cells: [t_(n, '1')] }] }), 'forbidden')
    assert.equal(await numberOf(a!, n), undefined)
    assert.equal(await liveRows(tb.ds), 1)
    const r = done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '5')] }]))
    refused(await undoPasteCells(viewer.ctx, tb.ds, { rows: r.changes, created: [] }), 'forbidden')
    assert.equal(await numberOf(a!, n), 5)
  })

  test('다른 소스의 행 · 없는 id · 없는 속성 · 상한', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const other = await table('다른 표')
    const n = await tb.prop('수', 'number')
    const [a] = await tb.rows(1)
    const [z] = await other.rows(1)
    refused(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '1')] }, { rowId: z!, cells: [t_(n, '1')] }]), 'not_found')
    refused(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '1')] }, { rowId: randomUUID(), cells: [t_(n, '1')] }]), 'not_found')
    refused(await paste(tb.ds, [{ rowId: a!, cells: [t_('없는속성', '1')] }]), 'unknown_property')
    refused(await paste(tb.ds, [], Array.from({ length: MAX_PASTE_ROWS + 1 }, () => ({ cells: [t_(n, '1')] }))), 'too_many_rows')
    refused(await paste(tb.ds, [], [{ cells: Array.from({ length: MAX_PASTE_CELLS + 1 }, (_, i) => t_(`p${i}`, '1')) }]), 'too_many_cells')
    assert.equal(await numberOf(a!, n), undefined)
    assert.equal(await liveRows(tb.ds), 1)
  })
})

describe('행마다의 일 · 동시성', () => {
  test('★ 자동화는 행마다 한 번 · 바뀌지 않은 행에는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const flag = await tb.prop('완료', 'checkbox')
    const ids = await tb.rows(3)
    done(await paste(tb.ds, [{ rowId: ids[2]!, cells: [t_(memo, '같은 글')] }]))
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '메모가 바뀌면',
        triggers: [{ type: 'property_edited', propertyId: memo, condition: null }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: flag, value: { type: 'checkbox', checkbox: true } }] } }],
      }),
    )
    done(await paste(tb.ds, ids.map((rowId) => ({ rowId, cells: [t_(memo, '같은 글'), t_(flag, 'No')] }))))
    const events = await query<{ page_id: string }>(`SELECT page_id FROM automation_event WHERE automation_id = $1`, [auto.id])
    assert.deepEqual(events.map((e) => e.page_id).sort(), [ids[0], ids[1]].sort())
  })

  test('★ 겹치는 두 붙여넣기가 반대 순서로 와도 교착하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const ids = await tb.rows(20)
    const of = (list: string[], text: string) => list.map((rowId) => ({ rowId, cells: [t_(memo, text)] }))
    for (let round = 0; round < 3; round += 1) {
      const both = await Promise.all([paste(tb.ds, of(ids, `앞 ${round}`)), paste(tb.ds, of([...ids].reverse(), `뒤 ${round}`))])
      assert.deepEqual(both.map((r) => r.ok), [true, true])
    }
  })
})

describe('되돌리기', () => {
  test('★ 남이 그 사이 고친 칸 · 새 행은 두고 · 나머지만 되돌린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const [a, b] = await tb.rows(2)
    done(await paste(tb.ds, [{ rowId: a!, cells: [t_(n, '1')] }, { rowId: b!, cells: [t_(n, '2')] }]))
    const r = done(
      await paste(
        tb.ds,
        [{ rowId: a!, cells: [t_(n, '10')] }, { rowId: b!, cells: [t_(n, '20')] }],
        [{ cells: [t_(n, '30')] }, { cells: [t_(n, '40')] }],
      ),
    )
    const [edited, plain] = r.created
    unwrap(await updateCells(fx.owner.ctx, b!, { cells: [{ propertyId: n, value: { type: 'number', number: 99 } }] }))
    unwrap(await updateCells(fx.owner.ctx, edited!.rowId, { cells: [{ propertyId: n, value: { type: 'number', number: 31 } }] }))
    const u = done(await undoPasteCells(fx.owner.ctx, tb.ds, { rows: r.changes, created: r.created }))
    assert.equal(u.keptCells, 1)
    assert.equal(u.keptRows, 1)
    assert.deepEqual(u.trashed, [plain!.rowId])
    assert.equal(await numberOf(a!, n), 1)
    assert.equal(await numberOf(b!, n), 99)
    assert.equal(await numberOf(edited!.rowId, n), 31)
  })
})
