/**
 * 날짜의 끝 · 시각 — 붙여넣기 · CSV 합치기 · 새 데이터베이스 · ZIP (DE-2 · 정본 [보강 DE-2]) — DB
 *
 *   ① 붙여넣은 글은 그 사람의 시간대 · 오늘로 읽는다 · 우리 값(복사)은 끝 · 시간대 그대로 · 권한이 없으면 거절
 *   ② CSV 는 해가 적힌 날짜만 · 가져온 사람의 시간대 · 같은 파일을 두 번 합치면 같은 값의 행이 더해진다(합치기는 행을 갱신하지 않는다)
 *   ③ 내보낸 CSV 를 다시 가져오면 시작 · 끝 · 시각 · 오프셋이 같다
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { textRun } from '../contracts/rich-text.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { asBlockId } from '../ids.ts'
import { createZipWriter } from '../export/zip.ts'
import { exportViewCsv } from '../export/view-csv.ts'
import { importFiles, importZip } from '../import/import.ts'
import { mergeCsv, previewCsvMerge } from '../import/csv-merge.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow } from './row.ts'
import { pasteCells } from './cell-paste.ts'
import type { DateValue } from './property-types.ts'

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
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.equal(r.ok, true, JSON.stringify(r))
  return r as Extract<T, { ok: true }>
}

const DATES = { zone: 'America/New_York', today: '2026-10-15', weekStart: 'monday' } as const
const file = (text: string, name = 'm.csv') => ({ name, bytes: new TextEncoder().encode(text) })

async function table() {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name: '일정' }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const dateId = unwrap(await addProperty(fx.owner.ctx, ds, { name: '날짜', type: 'date' })).properties.find((p) => p.name === '날짜')!.id
  const row = async (title: string, date?: DateValue) =>
    unwrap(
      await createRow(fx.owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: { type: 'title', title: [textRun(title)] } },
          ...(date === undefined ? [] : [{ propertyId: dateId, value: { type: 'date' as const, date } }]),
        ],
      }),
    ).id
  return { databaseId: created.id, viewId: created.defaultViewId, ds, titleId, dateId, row }
}

const dateOf = async (rowId: string, propertyId: string): Promise<DateValue | undefined> =>
  (await query<{ value: { date: DateValue } }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowId, propertyId]))[0]?.value.date

/** 데이터베이스의 살아 있는 행의 날짜 값 — 제목 순서가 아니라 놓인 순서. */
const datesIn = async (databaseId: string): Promise<(DateValue | null)[]> =>
  (
    await query<{ date: DateValue | null }>(
      `SELECT v.value -> 'date' AS date
         FROM block b
         JOIN data_source s ON s.id = b.parent_id
         JOIN property p ON p.data_source_id = s.id AND p.type = 'date'
         LEFT JOIN page_property_value v ON v.page_id = b.id AND v.property_id = p.id
        WHERE s.owner_database_id = $1 AND b.lifecycle = 'live'
        ORDER BY b.order_key`,
      [databaseId],
    )
  ).map((r) => r.date)

test('★ 붙여넣기 — 그 사람의 시간대 · 오늘 · 범위 · 우리 값은 그대로 · 볼 수만 있으면 거절', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  const [a, b, c, d] = [await tb.row('가'), await tb.row('나'), await tb.row('다'), await tb.row('라')]
  const copied: DateValue = { start: '2026-01-02T09:00:00+09:00', end: '2026-01-03T10:00:00+09:00', time_zone: 'Asia/Seoul' }
  const cell = (rowId: string, text: string) => ({ rowId, cells: [{ propertyId: tb.dateId, text }] })

  const r = ok(
    await pasteCells(fx.owner.ctx, tb.ds, {
      rows: [
        cell(a, '2026. 10. 15. 오후 3:00'),
        cell(b, '내일 ~ 2026. 10. 20.'),
        cell(c, '2026. 10. 15. 17:00 → 15:00'),
        { rowId: d, cells: [{ propertyId: tb.dateId, value: { type: 'date', date: copied } }] },
      ],
      creates: [],
      dates: DATES,
    }),
  )
  assert.equal(r.unreadable, 1)
  assert.deepEqual(await dateOf(a, tb.dateId), { start: '2026-10-15T15:00:00-04:00', time_zone: 'America/New_York' })
  assert.deepEqual(await dateOf(b, tb.dateId), { start: '2026-10-16', end: '2026-10-20' })
  assert.equal(await dateOf(c, tb.dateId), undefined)
  assert.deepEqual(await dateOf(d, tb.dateId), copied)

  const database = asBlockId(tb.databaseId)
  assert.equal((await stopInheriting(fx.owner.ctx, database)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, database, { type: 'workspace_everyone', id: null })).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: viewer.userId }, 'view')).ok, true)
  const refused = await pasteCells(viewer.ctx, tb.ds, { rows: [cell(a, '2026-12-01')], creates: [], dates: DATES })
  assert.equal(refused.ok === false ? refused.reason : 'ok', 'forbidden')
  assert.deepEqual(await dateOf(a, tb.dateId), { start: '2026-10-15T15:00:00-04:00', time_zone: 'America/New_York' })
})

test('★ CSV 합치기 — 가져오는 사람의 시간대 · 말은 읽지 않는다 · 같은 파일을 두 번 넣으면 같은 값', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  const text = '이름,날짜\n하나,"October 15, 2026 3:00 PM"\n둘,2026. 10. 15. → 2026. 10. 20.\n셋,10/15\n넷,내일'
  const run = async () => {
    const preview = ok(await previewCsvMerge(fx.owner.ctx, tb.ds, file(text), null, 'Asia/Seoul'))
    assert.equal(preview.columns[1]!.unreadable, 2)
    return ok(await mergeCsv(fx.owner.ctx, tb.ds, file(text), preview.columns.map((c) => c.choice), 'Asia/Seoul'))
  }
  const want = [{ start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' }, { start: '2026-10-15', end: '2026-10-20' }, null, null]
  assert.equal((await run()).unreadable, 2)
  assert.deepEqual(await datesIn(tb.databaseId), want)
  assert.equal((await run()).added, 4)
  assert.deepEqual(await datesIn(tb.databaseId), [...want, ...want])
})

test('★ 새 데이터베이스 · ZIP — 시각이 든 열은 날짜 · 가져온 사람의 시간대', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const csv = '이름,날짜,섞임\n하나,"Oct 15, 2026 3:00 PM",2026-10-15\n둘,2026-10-16,10/15'
  const want = [{ start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' }, { start: '2026-10-16' }]

  const made = ok(await importFiles(fx.owner.ctx, [file(csv, '새.csv')], { timeZone: 'Asia/Seoul' }))
  assert.deepEqual(await datesIn(made.value.pages[0]!.id), want)

  const zip = createZipWriter()
  const bytes = Buffer.concat([...zip.add('압축.csv', new TextEncoder().encode(csv)), zip.finish()])
  const zipped = ok(await importZip(fx.owner.ctx, { name: 'a.zip', bytes: new Uint8Array(bytes) }, { timeZone: 'Asia/Seoul' }))
  assert.deepEqual(await datesIn(zipped.value.pages[0]!.id), want)
})

test('★ 내보낸 CSV 를 다시 가져오면 시작 · 끝 · 시각 · 오프셋이 같다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  const values: DateValue[] = [
    { start: '2026-10-15' },
    { start: '2026-10-15', end: '2026-10-20' },
    { start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' },
    { start: '2026-03-07T12:00:00-05:00', end: '2026-03-09T12:00:00-04:00', time_zone: 'America/New_York' },
  ]
  for (const [i, value] of values.entries()) await tb.row(`행 ${i}`, value)
  const exported = ok(await exportViewCsv(fx.owner.ctx, tb.viewId))

  // 다른 시간대의 사람이 가져와도 적힌 오프셋 그대로
  const made = ok(await importFiles(fx.owner.ctx, [file(exported.value.csv, '다시.csv')], { timeZone: 'Europe/Paris' }))
  const got = await datesIn(made.value.pages[0]!.id)
  assert.deepEqual(got, values.map(({ start, end }) => ({ start, ...(end === undefined ? {} : { end }) })))
})
