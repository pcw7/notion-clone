/**
 * 표의 여러 행 — 휴지통 · 복제 · 속성 바꾸기 · 되살리기 (MR-1 · 정본 [보강 MR-1])
 *
 * 이 파일이 지키는 것.
 *
 *   ① 전부 아니면 전무 — 볼 수만 · 잠긴 행 · 다른 소스 · 다른 워크스페이스 · 템플릿이 섞이면 아무것도 바뀌지 않는다
 *   ② 남이 먼저 버린 행은 건너뛰고 수를 돌려준다
 *   ③ 행마다의 일(활동 · 자동화 · 담당 알림 · 하위 페이지)은 단건처럼 행마다 한 번
 *   ④ 되살리기는 이번에 버린 것만 — 전부터 따로 버려진 자손은 그대로
 *   ⑤ 겹치는 두 요청이 교착하지 않는다 · 상한
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query, queryOne } from '../db/pool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock, setPageLock } from '../permissions/lock.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { asBlockId } from '../ids.ts'
import { createDatabase, setDependencyShiftMode } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { MAX_MULTI_SELECT, type MvpPropertyType } from './property-types.ts'
import { createRow, trashRow } from './row.ts'
import { createTemplate } from './template.ts'
import { enableDependencies } from './dependencies.ts'
import { linkRows } from './relation.ts'
import { MAX_BULK_DUPLICATE_ROWS, MAX_BULK_ROWS } from './limits.ts'
import { bulkDuplicateRows, bulkRestoreRows, bulkSetCells, bulkTrashRows } from './row-bulk.ts'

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

const lifecycleOf = async (ids: readonly string[]) => {
  const found = await query<{ id: string; lifecycle: string }>(`SELECT id, lifecycle::text AS lifecycle FROM block WHERE id = ANY($1::uuid[])`, [ids])
  return ids.map((id) => found.find((r) => r.id === id)?.lifecycle)
}
const valueOf = async (rowId: string, propertyId: string): Promise<unknown> =>
  (await query<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId]))[0]?.value
const liveRows = async (ds: string) =>
  (await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE parent_id = $1 AND lifecycle = 'live'`, [ds]))!.n
const activity = async (ids: readonly string[], type: string) =>
  Promise.all(ids.map(async (id) => (await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM activity_event WHERE page_id = $1 AND type = $2`, [id, type]))!.n))
const text = (propertyId: string, s: string) => ({ propertyId, value: { type: 'rich_text' as const, rich_text: [textRun(s)] } })

describe('휴지통 · 되살리기', () => {
  test('★ 행과 그 하위 페이지를 버리고 · 남이 먼저 버린 행은 건너뛴다 · 활동은 행마다 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const [a, b, c] = await tb.rows(3)
    const child = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(a!), title: titleFromPlainText('하위') })).id
    unwrap(await trashRow(fx.owner.ctx, b!))
    const r = done(await bulkTrashRows(fx.owner.ctx, tb.ds, [a!, b!, c!]))
    assert.deepEqual([...r.done].sort(), [a, c].sort())
    assert.equal(r.skipped, 1)
    assert.deepEqual(await lifecycleOf([a!, b!, c!, child]), ['trashed', 'trashed', 'trashed', 'trashed'])
    assert.deepEqual(await activity([a!, b!, c!], 'page.trashed'), [1, 1, 1])
  })

  test('★ 되살리기 — 이번에 버린 것만 · 전부터 따로 버린 하위 페이지와 행은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const [a, b, c] = await tb.rows(3)
    const kept = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(a!), title: titleFromPlainText('함께') })).id
    const earlier = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(a!), title: titleFromPlainText('먼저 버림') })).id
    await trashPage(fx.owner.ctx, asBlockId(earlier))
    unwrap(await trashRow(fx.owner.ctx, c!))
    const trashed = done(await bulkTrashRows(fx.owner.ctx, tb.ds, [a!, b!, c!]))
    const r = done(await bulkRestoreRows(fx.owner.ctx, tb.ds, trashed.done))
    assert.equal(r.done.length, 2)
    assert.deepEqual(await lifecycleOf([a!, b!, c!, kept, earlier]), ['live', 'live', 'trashed', 'live', 'trashed'])
    // 다시 보내면 모두 건너뛴다(이미 살아 있다)
    assert.equal(done(await bulkRestoreRows(fx.owner.ctx, tb.ds, trashed.done)).skipped, 2)
  })

  test('잠긴 행 · 잠긴 데이터베이스의 행도 버린다(RW-1 — 잠금은 휴지통을 막지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const [a, b] = await tb.rows(2)
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(a!), true)).ok, true)
    assert.equal((await setDatabaseLock(fx.owner.ctx, asBlockId(tb.databaseId), true)).ok, true)
    assert.equal(done(await bulkTrashRows(fx.owner.ctx, tb.ds, [a!, b!])).done.length, 2)
  })
})

describe('속성 바꾸기', () => {
  test('★ 고른 행 모두에 · 행마다 활동 한 번 · 다중 선택은 통째로 · 비우기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const tags = await tb.prop('태그', 'multi_select')
    const ids = await tb.rows(3)
    const r = done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, text(memo, '함께')))
    assert.equal(r.rows.length, 3)
    for (const id of ids) assert.match(JSON.stringify(await valueOf(id, memo)), /함께/)
    assert.deepEqual(await activity(ids, 'property.updated'), [1, 1, 1])
    const options = [randomUUID(), randomUUID()]
    for (const [i, id] of options.entries()) {
      await query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, $3, 'blue', $4)`, [id, tags, `태그 ${i}`, `a${i}`])
    }
    done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: tags, value: { type: 'multi_select', multi_select: [{ id: options[0]! }] } }))
    done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: tags, value: { type: 'multi_select', multi_select: [{ id: options[1]! }] } }))
    assert.deepEqual(await valueOf(ids[0]!, tags), { type: 'multi_select', multi_select: [{ id: options[1] }] })
    done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: memo, value: { type: 'rich_text', rich_text: [] } }))
    assert.deepEqual(await valueOf(ids[2]!, memo), { type: 'rich_text', rich_text: [] })
  })

  const optionsOf = async (propertyId: string, n: number): Promise<string[]> => {
    const ids = Array.from({ length: n }, () => randomUUID())
    for (const [i, id] of ids.entries()) {
      await query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, $3, 'blue', $4)`, [id, propertyId, `옵션 ${i}`, `a${String(i).padStart(4, '0')}`])
    }
    return ids
  }
  const tagged = (propertyId: string, ...ids: string[]) => ({ propertyId, value: { type: 'multi_select' as const, multi_select: ids.map((id) => ({ id })) } })
  const tagsOf = async (rowId: string, propertyId: string): Promise<string[]> =>
    ((await valueOf(rowId, propertyId)) as { multi_select?: { id: string }[] } | undefined)?.multi_select?.map((o) => o.id) ?? []

  test('★ 더하기 · 빼기 — 행마다의 지금 값에서 · 값이 그대로인 행은 쓰지 않는다(활동 · 자동화 없음) · 바꾸기는 전과 같다 (MR-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const tags = await tb.prop('태그', 'multi_select')
    const [x, y, z] = (await optionsOf(tags, 3)) as [string, string, string]
    const [a, b, c] = (await tb.rows(3)) as [string, string, string]
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [a], tagged(tags, x), 'replace'))
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [b], tagged(tags, y)))
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '태그가 바뀌면',
        triggers: [{ type: 'property_edited', propertyId: tags, condition: null }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: tb.titleId, value: { type: 'title', title: [textRun('자동화')] } }] } }],
      }),
    )
    const eventsOf = async () =>
      (await query<{ page_id: string }>(`SELECT page_id FROM automation_event WHERE automation_id = $1 ORDER BY page_id`, [auto.id])).map((e) => e.page_id)
    const before = await activity([a, b, c], 'property.updated')

    // a 는 이미 x 를 가졌다 — 쓰지 않는다
    const added = done(await bulkSetCells(fx.owner.ctx, tb.ds, [a, b, c], tagged(tags, x), 'add'))
    assert.equal(added.done.length, 3)
    assert.deepEqual(added.rows.map((r) => r.id).sort(), [b, c].sort())
    assert.deepEqual([await tagsOf(a, tags), await tagsOf(b, tags), await tagsOf(c, tags)], [[x], [y, x], [x]])
    assert.deepEqual(await eventsOf(), [b, c].sort())
    assert.equal((await activity([a], 'property.updated'))[0], before[0])

    const removed = done(await bulkSetCells(fx.owner.ctx, tb.ds, [a, b, c], tagged(tags, x, z), 'remove'))
    assert.equal(removed.rows.length, 3)
    assert.deepEqual([await tagsOf(a, tags), await tagsOf(b, tags), await tagsOf(c, tags)], [[], [y], []])
    assert.equal(done(await bulkSetCells(fx.owner.ctx, tb.ds, [a, b, c], tagged(tags, z), 'remove')).rows.length, 0)

    done(await bulkSetCells(fx.owner.ctx, tb.ds, [b], tagged(tags, z), 'replace'))
    assert.deepEqual(await tagsOf(b, tags), [z])
  })

  test('★ 동시에 두 사람이 더해도 둘 다 남는다 (MR-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const tags = await tb.prop('태그', 'multi_select')
    const options = await optionsOf(tags, 8)
    const ids = await tb.rows(3)
    const results = await Promise.all(options.map((option, i) => bulkSetCells(fx.owner.ctx, tb.ds, i % 2 === 0 ? ids : [...ids].reverse(), tagged(tags, option), 'add')))
    for (const r of results) done(r)
    for (const id of ids) assert.deepEqual((await tagsOf(id, tags)).sort(), [...options].sort())
  })

  test('★ 옵션 수 상한을 넘는 행이 하나라도 있으면 통째로 거부 · 모르는 옵션 더하기도 거부 (MR-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const tags = await tb.prop('태그', 'multi_select')
    const options = await optionsOf(tags, MAX_MULTI_SELECT + 1)
    const ids = (await tb.rows(2)).sort()
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [ids[1]!], tagged(tags, ...options.slice(0, MAX_MULTI_SELECT))))
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, tagged(tags, options[MAX_MULTI_SELECT]!), 'add'), 'invalid_value')
    assert.deepEqual(await tagsOf(ids[0]!, tags), [], '앞의 행도 바뀌지 않았다')
    assert.equal((await tagsOf(ids[1]!, tags)).length, MAX_MULTI_SELECT)
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, tagged(tags, randomUUID()), 'add'), 'invalid_value')
  })

  test('★ 다중 선택 · 사람이 아닌 타입의 더하기 · 빼기 · 틀린 모양은 거부 (MR-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const tags = await tb.prop('태그', 'multi_select')
    const ids = await tb.rows(2)
    for (const mode of ['add', 'remove'] as const) {
      refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, text(memo, '안 됨'), mode), 'invalid_value')
      refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: tags, value: { type: 'people', people: [] } }, mode), 'invalid_value')
    }
    assert.equal(await valueOf(ids[0]!, memo), undefined)
  })

  test('★ 사람의 더하기 — 새로 든 사람에게만 알림 · 값이 그대로인 잠긴 행도 거부한다 (MR-2)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const who = await tb.prop('담당', 'people')
    const [a, b] = (await tb.rows(2)) as [string, string]
    const other = await joinAs(fx.workspaceId, await createUser('더해지는 사람'), 'member')
    const people = (...ids: string[]) => ({ propertyId: who, value: { type: 'people' as const, people: ids.map((id) => ({ id })) } })
    const told = async (userId: string) =>
      (
        await query<{ page_id: string }>(`SELECT page_id FROM notification WHERE recipient_id = $1 AND page_id = ANY($2::uuid[]) AND kind = 'person_property_assigned'`, [userId, [a, b]])
      ).map((n) => n.page_id)
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [a], people(viewer.userId)))
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [a, b], people(other.userId), 'add'))
    assert.deepEqual(await told(viewer.userId), [a], '이미 든 사람에게 다시 알리지 않는다')
    assert.deepEqual((await told(other.userId)).sort(), [a, b].sort())
    assert.deepEqual(await valueOf(a, who), { type: 'people', people: [{ id: viewer.userId }, { id: other.userId }] })

    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(a), true)).ok, true)
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, [a, b], people(other.userId), 'add'), 'locked')
  })

  test('★ 잠긴 행이 가운데 있으면 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const ids = (await tb.rows(3)).sort()
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(ids[1]!), true)).ok, true)
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, text(memo, '안 됨')), 'locked')
    for (const id of ids) assert.equal(await valueOf(id, memo), undefined)
    assert.deepEqual(await activity(ids, 'property.updated'), [0, 0, 0])
  })

  test('★ 받지 않는 속성 · 틀린 값 · 모르는 속성', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const n = await tb.prop('수', 'number')
    const files = await tb.prop('파일', 'files')
    const ids = await tb.rows(2)
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: tb.titleId, value: { type: 'title', title: [textRun('x')] } }), 'readonly_property')
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: files, value: { type: 'files', files: [] } }), 'readonly_property')
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: 'nope', value: { type: 'number', number: 1 } }), 'unknown_property')
    refused(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: n, value: { type: 'number', number: 'x' as unknown as number } }), 'invalid_value')
    assert.equal(await valueOf(ids[0]!, n), undefined)
  })

  test('★ 자동화 — "속성이 바뀌면" 이 행마다 한 번 깨어난다 · 새로 든 담당자는 행마다 알림 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const done_ = await tb.prop('완료', 'checkbox')
    const who = await tb.prop('담당', 'people')
    const ids = await tb.rows(3)
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '메모가 바뀌면',
        triggers: [{ type: 'property_edited', propertyId: memo, condition: null }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: done_, value: { type: 'checkbox', checkbox: true } }] } }],
      }),
    )
    done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, text(memo, '자동화')))
    const events = await query<{ page_id: string }>(`SELECT page_id FROM automation_event WHERE automation_id = $1`, [auto.id])
    assert.deepEqual(events.map((e) => e.page_id).sort(), [...ids].sort())

    done(await bulkSetCells(fx.owner.ctx, tb.ds, ids, { propertyId: who, value: { type: 'people', people: [{ id: viewer.userId }] } }))
    const sent = await query<{ page_id: string; n: number }>(
      `SELECT page_id, count(*)::int AS n FROM notification WHERE recipient_id = $1 AND page_id = ANY($2::uuid[]) AND kind = 'person_property_assigned' GROUP BY page_id`,
      [viewer.userId, ids],
    )
    assert.deepEqual(sent.map((s) => s.n), [1, 1, 1])
  })

  test('★ 종속 관계의 자동 이동은 고른 행을 옮기지 않는다 — 고르지 않은 뒤 행은 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const due = await tb.prop('일정', 'date')
    const [a, b, c] = await tb.rows(3)
    const date = (start: string) => ({ propertyId: due, value: { type: 'date' as const, date: { start } } })
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [a!], date('2026-03-01')))
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [b!], date('2026-03-10')))
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [c!], date('2026-03-20')))
    const pair = unwrap(await enableDependencies(fx.owner.ctx, tb.ds))
    unwrap(await linkRows(fx.owner.ctx, b!, pair.blockedByPropertyId, { add: [a!] }))
    unwrap(await linkRows(fx.owner.ctx, c!, pair.blockedByPropertyId, { add: [b!] }))
    unwrap(await setDependencyShiftMode(fx.owner.ctx, tb.databaseId, 'maintain_gap'))
    const r = done(await bulkSetCells(fx.owner.ctx, tb.ds, [a!, b!], date('2026-04-01')))
    const startOf = async (id: string) => ((await valueOf(id, due)) as { date: { start: string } }).date.start
    assert.equal(await startOf(a!), '2026-04-01')
    assert.equal(await startOf(b!), '2026-04-01', '고른 행은 고른 값 그대로다')
    assert.notEqual(await startOf(c!), '2026-03-20', '고르지 않은 뒤 행은 따라간다')
    assert.deepEqual(r.shifted, [c])
  })
})

describe('복제', () => {
  test('★ 원본마다 사본 하나 · 값이 같고 원본 바로 뒤 · 남이 버린 행은 건너뛴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const [a, b, c] = await tb.rows(3)
    done(await bulkSetCells(fx.owner.ctx, tb.ds, [a!, b!], text(memo, '원본 값')))
    unwrap(await trashRow(fx.owner.ctx, c!))
    const r = done(await bulkDuplicateRows(fx.owner.ctx, tb.ds, [a!, b!, c!]))
    assert.equal(r.skipped, 1)
    assert.deepEqual(r.copies.map((x) => x.sourceId), [a, b])
    const order = await query<{ id: string }>(`SELECT id FROM block WHERE parent_id = $1 AND lifecycle = 'live' ORDER BY order_key COLLATE "C"`, [tb.ds])
    assert.deepEqual(order.map((o) => o.id), [a, r.copies[0]!.row.id, b, r.copies[1]!.row.id])
    assert.match(JSON.stringify(r.copies[1]!.row.properties[memo]), /원본 값/)
  })
})

describe('권한 · 섞인 요청', () => {
  test('★ 볼 수만 있는 사람 — 셋 다 forbidden 이고 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const ids = await tb.rows(2)
    const database = asBlockId(tb.databaseId)
    assert.equal((await stopInheriting(fx.owner.ctx, database)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, database, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: viewer.userId }, 'view')).ok, true)
    refused(await bulkTrashRows(viewer.ctx, tb.ds, ids), 'forbidden')
    refused(await bulkDuplicateRows(viewer.ctx, tb.ds, ids), 'forbidden')
    refused(await bulkSetCells(viewer.ctx, tb.ds, ids, text(memo, 'x')), 'forbidden')
    refused(await bulkRestoreRows(viewer.ctx, tb.ds, ids), 'forbidden')
    assert.deepEqual(await lifecycleOf(ids), ['live', 'live'])
    assert.equal(await liveRows(tb.ds), 2)
    assert.equal(await valueOf(ids[0]!, memo), undefined)
  })

  test('★ 다른 소스의 행 · 다른 워크스페이스의 행 · 템플릿 · 없는 id 가 섞이면 통째로 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const other = await table('다른 표')
    const memo = await tb.prop('메모', 'rich_text')
    const mine = await tb.row('내 행')
    const theirs = await other.row('다른 표의 행')
    const template = unwrap(await createTemplate(fx.owner.ctx, tb.ds, { title: '틀' })).id
    const far = await makeFixture()
    const farDb = unwrap(await createDatabase(far.owner.ctx, { name: '먼 표' }))
    const farRow = unwrap(await createRow(far.owner.ctx, farDb.dataSourceId)).id
    for (const stranger of [theirs, farRow, template, randomUUID()]) {
      refused(await bulkTrashRows(fx.owner.ctx, tb.ds, [mine, stranger]), 'not_found')
      refused(await bulkDuplicateRows(fx.owner.ctx, tb.ds, [mine, stranger]), 'not_found')
      refused(await bulkSetCells(fx.owner.ctx, tb.ds, [mine, stranger], text(memo, 'x')), 'not_found')
    }
    refused(await bulkTrashRows(far.owner.ctx, tb.ds, [mine]), 'not_found')
    assert.deepEqual(await lifecycleOf([mine, theirs, farRow, template]), ['live', 'live', 'live', 'live'])
    assert.equal(await valueOf(mine, memo), undefined)
    assert.equal(await liveRows(tb.ds), 2, '내 행과 템플릿 — 사본이 없다')
  })

  test('★ 상한 · 빈 목록 · 겹친 id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const a = await tb.row('하나')
    const many = Array.from({ length: MAX_BULK_ROWS + 1 }, () => randomUUID())
    refused(await bulkTrashRows(fx.owner.ctx, tb.ds, many), 'too_many_rows')
    refused(await bulkDuplicateRows(fx.owner.ctx, tb.ds, many.slice(0, MAX_BULK_DUPLICATE_ROWS + 1)), 'too_many_rows')
    refused(await bulkDuplicateRows(fx.owner.ctx, tb.ds, many.slice(0, MAX_BULK_DUPLICATE_ROWS)), 'not_found')
    refused(await bulkTrashRows(fx.owner.ctx, tb.ds, []), 'invalid_value')
    refused(await bulkTrashRows(fx.owner.ctx, tb.ds, [a, a]), 'invalid_value')
    assert.deepEqual(await lifecycleOf([a]), ['live'])
  })

  test('★ 겹치는 두 요청이 반대 순서로 와도 교착하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const memo = await tb.prop('메모', 'rich_text')
    const ids = await tb.rows(20)
    const reversed = [...ids].reverse()
    for (let round = 0; round < 3; round += 1) {
      const both = await Promise.all([
        bulkSetCells(fx.owner.ctx, tb.ds, ids, text(memo, `앞 ${round}`)),
        bulkSetCells(fx.owner.ctx, tb.ds, reversed, text(memo, `뒤 ${round}`)),
      ])
      assert.deepEqual(both.map((r) => r.ok), [true, true])
    }
    const [dup, trash] = await Promise.all([bulkDuplicateRows(fx.owner.ctx, tb.ds, reversed), bulkTrashRows(fx.owner.ctx, tb.ds, ids)])
    assert.equal(dup.ok, true)
    assert.equal(trash.ok, true)
  })
})
