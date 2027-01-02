/**
 * 타입 바꾸기 되돌리기 (UC-1 · F-03-14, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 UC-1] · 마이그레이션 0232
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 원래 타입으로 바꾸면 비었던 칸 · 꾸밈 · 링크가 글자까지 돌아온다
 *   ② ★ 그 뒤에 고친 칸은 고친 값이 산다 — 옛 값으로 덮지 않는다 · 새 행 · 비운 칸 · 휴지통의 행
 *   ③ 상태의 범주 · 기본 옵션 · 날짜의 뷰별 형식 · 숫자의 형식
 *   ④ 셋까지 쌓고 차례로 푼다 · 넷째에서 가장 오래된 것이 사라진다 · 기한 · 지운 옵션
 *   ⑤ 권한 · 한 트랜잭션 · 보존 잡
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withCommandTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { asBlockId } from '../ids.ts'
import { runDataRetention } from '../notification/retention.ts'
import { createDatabase } from './database.ts'
import { addProperty, updateProperty } from './property.ts'
import { deleteSelectOption, addSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import type { CellValue } from './property-types.ts'
import { createRow, trashRow, updateCells } from './row.ts'
import { setViewColumn } from './view-column-settings.ts'
import { convertProperty, convertPropertyIn } from './property-convert.ts'
import { getConversionUndo } from './property-convert-undo.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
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

const text = (content: string): CellValue => ({ type: 'rich_text', rich_text: [textRun(content)] })

type Added = 'rich_text' | 'number' | 'select' | 'multi_select' | 'status' | 'date'

/** `값` 속성 하나를 가진 표 — 행마다 그 속성의 칸(`null` 은 칸 없음). */
async function table(type: Added, values: readonly (CellValue | null)[]) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: `되돌리기 ${type}` }))
  const ds = created.dataSourceId
  const schema = unwrap(await addProperty(fx.owner.ctx, ds, { name: '값', type }))
  const id = schema.properties.find((p) => p.name === '값')!.id
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  const rows: string[] = []
  const addRow = async (value: CellValue | null) => {
    const cells: { propertyId: string; value: CellValue }[] = [{ propertyId: titleId, value: { type: 'title', title: [textRun(`행 ${rows.length}`)] } }]
    if (value !== null) cells.push({ propertyId: id, value })
    rows.push(unwrap(await createRow(fx.owner.ctx, ds, { cells })).id)
    return rows.at(-1)!
  }
  for (const value of values) await addRow(value)
  const property = async () => unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.id === id)!
  const convert = async (to: string) => unwrap(await convertProperty(fx.owner.ctx, ds, id, { type: to, confirmLoss: true }))
  const set = async (rowId: string, value: CellValue) => unwrap(await updateCells(fx.owner.ctx, rowId, { cells: [{ propertyId: id, value }] }))
  return { ds, id, titleId, rows, viewId: created.defaultViewId, databaseId: created.id, addRow, property, convert, set }
}

/** 저장된 모양 그대로 — 행 id → 칸 + 사이드카. */
async function stored(propertyId: string) {
  const rows = await query<{ page_id: string; value: unknown; num_value: string | null; text_value: string | null; date_start: Date | null; date_end: Date | null; bool_value: boolean | null }>(
    `SELECT page_id, value, num_value, text_value, date_start, date_end, bool_value FROM page_property_value WHERE property_id = $1`,
    [propertyId],
  )
  return new Map(rows.map(({ page_id, ...cell }) => [page_id, cell]))
}

const snapshots = async (propertyId: string) =>
  query<{ seq: number; from_type: string; to_type: string }>(
    `SELECT seq, from_type::text AS from_type, to_type::text AS to_type FROM property_conversion WHERE property_id = $1 ORDER BY seq`,
    [propertyId],
  )

const optionName = async (t: { property: () => Promise<{ options?: readonly { id: string; name: string }[] | null }> }, id: string | undefined) =>
  (await t.property()).options?.find((o) => o.id === id)?.name

describe('① 비었던 칸이 돌아온다', () => {
  test('★ 글 → 숫자 → 글 — 잃은 값 · 굵게 · 링크가 처음과 글자까지 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const link = { ...textRun('12', { bold: true }), href: 'https://example.com', text: { content: '12', link: { url: 'https://example.com' } } }
    const s = await table('rich_text', [text('약 3개'), { type: 'rich_text', rich_text: [link] }, text('7'), null])
    const before = await stored(s.id)

    const done = await s.convert('number')
    assert.deepEqual([done.lost, done.undone], [1, false])
    assert.equal((await stored(s.id)).has(s.rows[0]), false)
    const available = await getConversionUndo(fx.owner.ctx, s.ds, s.id)
    assert.equal(available.ok && available.undo?.from_type, 'rich_text')
    assert.equal(available.ok && available.undo?.lost, 1)

    // 되돌리기는 확인 없이 — 손대지 않은 칸만이라 잃는 것이 없다
    const back = unwrap(await convertProperty(fx.owner.ctx, s.ds, s.id, { type: 'rich_text' }))
    assert.deepEqual([back.undone, back.lost, back.converted], [true, 0, 3])
    assert.deepEqual(await stored(s.id), before)
    assert.deepEqual(await snapshots(s.id), [])
    assert.deepEqual(await getConversionUndo(fx.owner.ctx, s.ds, s.id), { ok: true, undo: null })
  })

  test('★ 값이 하나도 없던 바꾸기도 쌓고 풀린다 — 숫자의 형식이 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('number', [null])
    unwrap(await updateProperty(fx.owner.ctx, s.ds, s.id, { numberFormat: 'percent' }))
    const format = async () => (await query<{ config: { format?: string } }>(`SELECT config FROM property WHERE id = $1`, [s.id]))[0]!.config.format
    assert.equal(await format(), 'percent')
    await s.convert('rich_text')
    assert.equal(await format(), undefined)
    const back = await s.convert('number')
    assert.equal(back.undone, true)
    assert.equal(await format(), 'percent')
  })
})

describe('② 나중에 고친 값이 이긴다', () => {
  test('★ 고친 칸 · 새로 채운 칸 · 비운 칸 · 새 행 · 휴지통의 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('rich_text', [text('1'), text('약 2'), text('3'), text('약 4'), text('약 5')])
    const before = await stored(s.id)
    await s.convert('number')
    await s.set(s.rows[0], { type: 'number', number: 100 }) // 고친 칸
    await s.set(s.rows[1], { type: 'number', number: 200 }) // 비었다가 새로 채운 칸
    await s.set(s.rows[2], { type: 'number', number: null }) // 사람이 비운 칸
    const added = await s.addRow({ type: 'number', number: 300 })
    unwrap(await trashRow(fx.owner.ctx, s.rows[3])) // 휴지통의 행도 되살린다(복원하면 값이 있어야 한다)

    const back = unwrap(await convertProperty(fx.owner.ctx, s.ds, s.id, { type: 'rich_text' }))
    assert.equal(back.undone, true)
    const now = await stored(s.id)
    assert.deepEqual(now.get(s.rows[0])?.value, text('100'))
    assert.deepEqual(now.get(s.rows[1])?.value, text('200'))
    assert.equal(now.has(s.rows[2]), false)
    assert.deepEqual(now.get(added)?.value, text('300'))
    assert.deepEqual(now.get(s.rows[3]), before.get(s.rows[3]))
    assert.deepEqual(now.get(s.rows[4]), before.get(s.rows[4]))
  })

  test('★ 고친 칸이 옛 타입으로 못 읽히면 확인을 받는다 — 되돌릴 수 없다고 말한다 · 확인 없이는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('number', [{ type: 'number', number: 1 }])
    await s.convert('rich_text')
    await s.set(s.rows[0], text('글자'))
    const refused = await convertProperty(fx.owner.ctx, s.ds, s.id, { type: 'number' })
    assert.deepEqual(!refused.ok && [refused.reason, refused.lost, refused.undo], ['lossy_conversion', 1, true])
    assert.equal((await snapshots(s.id)).length, 1)
    assert.deepEqual((await stored(s.id)).get(s.rows[0])?.value, text('글자'))
  })

  test('장소로 바꾼 것도 되돌린다 — 장소에서는 글로만 나가지만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('number', [{ type: 'number', number: 9 }])
    const before = await stored(s.id)
    await s.convert('place')
    const back = await s.convert('number')
    assert.equal(back.undone, true)
    assert.deepEqual(await stored(s.id), before)
  })
})

describe('③ 함께 돌아오는 것', () => {
  test('★ 상태 → 선택 → 상태 — 범주와 기본 옵션 · 그 뒤에 생긴 옵션은 할 일', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('status', [])
    const options = (await s.property()).options!
    const done = options.find((o) => o.group === 'complete')!
    unwrap(await updateProperty(fx.owner.ctx, s.ds, s.id, { defaultOptionId: done.id }))
    const row = await s.addRow({ type: 'status', status: { id: done.id } })
    const shape = async () => (await s.property()).options!.map((o) => `${o.name}:${o.group ?? '-'}`)
    const before = await shape()

    await s.convert('select')
    unwrap(await addSelectOption(fx.owner.ctx, s.ds, s.id, { name: '나중' }))
    await s.convert('status')
    assert.deepEqual((await shape()).sort(), [...before, '나중:todo'].sort())
    const [{ config }] = await query<{ config: { default_option_id?: string } }>(`SELECT config FROM property WHERE id = $1`, [s.id])
    assert.equal(config.default_option_id, done.id)
    assert.deepEqual((await stored(s.id)).get(row)?.value, { type: 'status', status: { id: done.id } })
  })

  test('기본 옵션이 그사이 지워졌으면 첫 옵션', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('status', [])
    const done = (await s.property()).options!.find((o) => o.group === 'complete')!
    unwrap(await updateProperty(fx.owner.ctx, s.ds, s.id, { defaultOptionId: done.id }))
    await s.convert('select')
    unwrap(await deleteSelectOption(fx.owner.ctx, s.ds, s.id, done.id))
    await s.convert('status')
    const [{ config }] = await query<{ config: { default_option_id?: string } }>(`SELECT config FROM property WHERE id = $1`, [s.id])
    assert.equal(config.default_option_id, (await s.property()).options![0]!.id)
  })

  test('★ 날짜(시각 · 범위 · 뷰별 형식) → 글 → 날짜', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('date', [
      { type: 'date', date: { start: '2027-01-02T09:30:00+09:00' } },
      { type: 'date', date: { start: '2027-01-02', end: '2027-01-05' } },
    ])
    unwrap(await setViewColumn(fx.owner.ctx, s.viewId, s.id, { dateFormat: 'relative', timeFormat: '12_hour' }))
    const before = await stored(s.id)
    const format = async () =>
      query(`SELECT date_format, time_format FROM view_property WHERE view_id = $1 AND property_id = $2`, [s.viewId, s.id])
    const beforeFormat = await format()
    await s.convert('rich_text')
    assert.deepEqual(await format(), [{ date_format: null, time_format: null }])
    await s.convert('date')
    assert.deepEqual(await stored(s.id), before)
    assert.deepEqual(await format(), beforeFormat)
  })
})

describe('④ 쌓기 · 기한 · 지운 옵션', () => {
  test('★ 셋까지 쌓고 차례로 푼다 · 넷째를 쌓으면 가장 오래된 것이 사라진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('rich_text', [text('약 1'), text('2')])
    const first = await stored(s.id)
    await s.convert('number')
    const second = await stored(s.id)
    await s.convert('select')
    const third = await stored(s.id)
    await s.convert('checkbox')
    assert.equal((await snapshots(s.id)).length, 3)

    assert.equal((await s.convert('select')).undone, true)
    assert.deepEqual(await stored(s.id), third)
    assert.equal((await s.convert('number')).undone, true)
    assert.deepEqual(await stored(s.id), second)
    assert.equal((await s.convert('rich_text')).undone, true)
    assert.deepEqual(await stored(s.id), first)

    for (const to of ['number', 'select', 'checkbox', 'date']) await s.convert(to)
    assert.deepEqual(
      (await snapshots(s.id)).map((r) => `${r.from_type}>${r.to_type}`),
      ['number>select', 'select>checkbox', 'checkbox>date'],
    )
  })

  test('★ 기한이 지난 것은 없는 것 — 보통의 변환 · 잡이 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('rich_text', [text('약 1')])
    await s.convert('number')
    await query(`UPDATE property_conversion SET converted_at = now() - interval '31 days', expires_at = now() - interval '1 day' WHERE property_id = $1`, [s.id])
    assert.deepEqual(await getConversionUndo(fx.owner.ctx, s.ds, s.id), { ok: true, undo: null })

    const cells = async () => (await query<{ n: string }>(
      `SELECT count(*) AS n FROM property_conversion_cell c JOIN property_conversion p ON p.id = c.conversion_id WHERE p.property_id = $1`, [s.id]))[0]!.n
    assert.equal(await cells(), '1')
    const swept = await runDataRetention(new Date(), { workspaces: [fx.workspaceId], partitions: false })
    assert.ok(swept.propertyConversions >= 1)
    assert.deepEqual(await snapshots(s.id), [])

    await s.convert('rich_text')
    assert.equal((await stored(s.id)).size, 0, '옛 글은 오지 않는다')
  })

  test('★ 그사이 지운 옵션 — 그 칸은 비우고 손실로 세지 않는다 · 다중 선택은 남은 것만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('select', [])
    const a = unwrap(await addSelectOption(fx.owner.ctx, s.ds, s.id, { name: '가' })).option.id
    const b = unwrap(await addSelectOption(fx.owner.ctx, s.ds, s.id, { name: '나' })).option.id
    const ra = await s.addRow({ type: 'select', select: { id: a } })
    const rb = await s.addRow({ type: 'select', select: { id: b } })
    // 선택 → 숫자(둘 다 빈 칸 — 쌓기 1) → 상태(쌓기 2)에서 옵션 '가' 를 지우고 차례로 푼다. 숫자의 빈 칸은 손대지 않은 것이라 옛 값을 찾는다
    await s.convert('number')
    await s.convert('status')
    unwrap(await deleteSelectOption(fx.owner.ctx, s.ds, s.id, a))
    await s.convert('number')
    const back = unwrap(await convertProperty(fx.owner.ctx, s.ds, s.id, { type: 'select' }))
    assert.deepEqual([back.undone, back.lost], [true, 0])
    assert.equal((await stored(s.id)).has(ra), false)
    assert.equal(await optionName(s, ((await stored(s.id)).get(rb)?.value as { select: { id: string } }).select.id), '나')

  })

  test('다중 선택 — 지운 옵션은 빼고 남은 것만 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const m = await table('multi_select', [])
    const x = unwrap(await addSelectOption(fx.owner.ctx, m.ds, m.id, { name: '엑스' })).option.id
    const y = unwrap(await addSelectOption(fx.owner.ctx, m.ds, m.id, { name: '와이' })).option.id
    const row = await m.addRow({ type: 'multi_select', multi_select: [{ id: x }, { id: y }] })
    await m.convert('select')
    unwrap(await deleteSelectOption(fx.owner.ctx, m.ds, m.id, y))
    await m.convert('multi_select')
    assert.deepEqual((await stored(m.id)).get(row)?.value, { type: 'multi_select', multi_select: [{ id: x }] })
  })
})

describe('⑤ 권한 · 트랜잭션', () => {
  test('★ 남의 워크스페이스 · 볼 수만 있는 사람은 GET · POST 둘 다 안 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('rich_text', [text('약 1')])
    await s.convert('number')
    const other = (await makeFixture()).owner
    assert.deepEqual(await getConversionUndo(other.ctx, s.ds, s.id), { ok: false, reason: 'not_found' })
    assert.equal((await convertProperty(other.ctx, s.ds, s.id, { type: 'rich_text' })).ok, false)

    const viewer: Actor = await joinAs(fx.workspaceId, await createUser('보는이'), 'member')
    const database = asBlockId(s.databaseId)
    assert.equal((await stopInheriting(fx.owner.ctx, database)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, database, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: viewer.userId }, 'view')).ok, true)
    assert.deepEqual(await getConversionUndo(viewer.ctx, s.ds, s.id), { ok: false, reason: 'not_found' })
    const refused = await convertProperty(viewer.ctx, s.ds, s.id, { type: 'rich_text' })
    assert.equal(!refused.ok && refused.reason, 'forbidden')
    assert.equal((await snapshots(s.id)).length, 1)
  })

  test('★ 한 트랜잭션 — 뒤에서 실패하면 되돌리기 정보도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await table('rich_text', [text('약 1')])
    const before = await stored(s.id)
    await assert.rejects(
      withCommandTransaction(async (tx) => {
        unwrap(await convertPropertyIn(tx, fx.owner.ctx, s.ds, s.id, { type: 'number', confirmLoss: true }))
        throw new Error('뒤에서 실패')
      }),
      /뒤에서 실패/,
    )
    assert.deepEqual(await snapshots(s.id), [])
    assert.deepEqual(await stored(s.id), before)
  })
})
