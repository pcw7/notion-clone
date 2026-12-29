/**
 * 날짜 필터의 하루 = 적힌 달력 날짜 — DE-1 (F-03-17 · 정본 [보강 DE-1])
 *
 * 앱 DB 세션은 UTC 라 순간(`date_start`)의 UTC 날짜로 세면 `2026-10-15T01:00+09:00` 이 "10월 15일과 같다" 에서 빠지고 그룹은 15일로 묶는다.
 * 여기는 ① 새벽 · 밤 시각이 모든 날짜 연산자 · 상대 날짜에서 적힌 날로 걸리고 ② 그룹의 일 단위 버킷과 답이 같고 ③ 날짜만 있는 값의 답은
 * 그대로이고 ④ 날짜를 내는 수식의 캐시도 같다는 것을 지킨다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withReadTransaction } from '../db/tx.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { addFormulaProperty } from './formula-property.ts'
import { createRow } from './row.ts'
import { queryRows } from './query.ts'
import { ParamBag, type FilterNode } from './filter.ts'
import { bucketKeySql, readDataBucket } from './group-bucket.ts'
import { RELATIVE_DATE_OPERATORS } from './relative-date.ts'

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

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

/** 이름 → 값. 적힌 날과 UTC 의 날이 다른 것 셋 · 날짜만 · 범위 · 빈 칸. */
const DATED: readonly (readonly [string, { start: string; end?: string; time_zone?: string } | null])[] = [
  ['서울새벽', { start: '2026-10-15T01:00:00+09:00', time_zone: 'Asia/Seoul' }], // UTC 10-14
  ['서울밤', { start: '2026-10-15T23:30:00+09:00', time_zone: 'Asia/Seoul' }], // UTC 10-15
  ['뉴욕밤', { start: '2026-10-15T22:00:00-04:00', time_zone: 'America/New_York' }], // UTC 10-16
  ['날짜만', { start: '2026-10-15' }],
  ['범위', { start: '2026-10-15T01:00:00+09:00', end: '2026-10-20', time_zone: 'Asia/Seoul' }],
  ['전날', { start: '2026-10-14' }],
  ['다음날', { start: '2026-10-16' }],
  ['빈칸', null],
]
const ON_15 = ['날짜만', '뉴욕밤', '범위', '서울밤', '서울새벽']

async function world() {
  const made = unwrap(await createDatabase(fx.owner.ctx, { name: `필터의 하루 ${Date.now()}` }))
  const ds = made.dataSourceId
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const due = unwrap(await addProperty(fx.owner.ctx, ds, { name: '마감', type: 'date' })).properties.find((p) => p.name === '마감')!.id
  for (const [title, date] of DATED) {
    unwrap(
      await createRow(fx.owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: { type: 'title', title: [textRun(title)] } },
          ...(date === null ? [] : [{ propertyId: due, value: { type: 'date' as const, date } }]),
        ],
      }),
    )
  }
  const titles = async (property: string, operator: string, value?: string, today?: string) => {
    const filter: FilterNode = { property_id: property, operator, ...(value === undefined ? {} : { value }) }
    const page = unwrap(await queryRows(fx.owner.ctx, ds, { filter, limit: 100, ...(today === undefined ? {} : { today }) }))
    return page.rows.map((r) => r.title).sort()
  }
  return { ds, due, titles }
}

const sorted = (names: readonly string[]) => [...names].sort()

/** 상수 — 날짜 연산자마다 "10월 15일" 로 거른 답. */
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  equals: ON_15,
  before: ['전날'],
  after: ['다음날'],
  on_or_before: [...ON_15, '전날'],
  on_or_after: [...ON_15, '다음날'],
}

describe('★ 필터의 하루는 값에 적힌 날이다', () => {
  test('날짜 연산자 다섯 — 새벽 · 밤 시각 · 견주는 값에 시각이 있어도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (const value of ['2026-10-15', '2026-10-15T00:30:00+09:00', '2026-10-15T23:00:00-04:00']) {
      for (const [operator, want] of Object.entries(EXPECTED)) {
        assert.deepEqual(await w.titles(w.due, operator, value), sorted(want), `${operator} ${value}`)
      }
    }
    assert.deepEqual(await w.titles(w.due, 'is_empty'), ['빈칸'])
  })

  test('상대 날짜 일곱 — 오늘이 10월 15일 하루인 것처럼 양 끝이 적힌 날', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (const operator of RELATIVE_DATE_OPERATORS) {
      // 지난 …은 [.., 10-15] · 다음 …은 [10-15, ..] · 이번 주(월 ~ 일)는 10-12 ~ 10-18
      const want = operator.startsWith('past') ? [...ON_15, '전날'] : operator.startsWith('next') ? [...ON_15, '다음날'] : [...ON_15, '전날', '다음날']
      assert.deepEqual(await w.titles(w.due, operator, undefined, '2026-10-15'), sorted(want), operator)
    }
  })

  test('같은 행의 일 단위 그룹 버킷과 답이 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const params = new ParamBag(2)
    const key = bucketKeySql(readDataBucket({ date_unit: 'day' }, 'date', '2026-10-15'), params)!
    const titleOf = new Map(unwrap(await queryRows(fx.owner.ctx, w.ds, { limit: 100 })).rows.map((r) => [r.id, r.title]))
    const cells = await withReadTransaction((tx) =>
      tx.query<{ id: string; day: string }>(`SELECT gv.page_id AS id, ${key} AS day FROM page_property_value gv WHERE gv.property_id = $1`, [w.due, ...params.values]),
    )
    const rows = cells.map((c) => ({ title: titleOf.get(c.id)!, day: c.day }))
    assert.equal(rows.length, DATED.length - 1)
    for (const day of new Set(rows.map((r) => r.day.slice(0, 10)))) {
      assert.deepEqual(await w.titles(w.due, 'equals', day), rows.filter((r) => r.day.slice(0, 10) === day).map((r) => r.title).sort(), day)
    }
  })

  test('날짜를 내는 수식의 캐시도 같은 날로 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const added = unwrap(await addFormulaProperty(fx.owner.ctx, w.ds, { name: '마감 따라', expression: 'prop("마감")' }))
    for (const [operator, want] of Object.entries(EXPECTED)) {
      assert.deepEqual(await w.titles(added.propertyId, operator, '2026-10-15'), sorted(want), operator)
    }
    assert.deepEqual(await w.titles(added.propertyId, 'next_week', undefined, '2026-10-15'), sorted([...ON_15, '다음날']))
    assert.deepEqual(await w.titles(added.propertyId, 'is_empty'), ['빈칸'])
  })
})
