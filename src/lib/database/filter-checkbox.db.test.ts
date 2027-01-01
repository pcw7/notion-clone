/**
 * 한 번도 안 누른 체크박스는 "체크 안 됨" 이다 — FX-40 (F-03-03 *"미설정 = false"* · F-03-17)
 *
 * 새 행에는 체크박스 칸이 없다(값을 적은 적이 없다). 지키는 것.
 *   ① ★ 필터 — "체크 안 됨이다" 에 칸이 없는 행이 들고, "체크 안 됨이 아니다" 에는 들지 않는다(켰다 끈 행과 같다)
 *   ② ★ 정렬 — 칸이 없는 행이 켰다 끈 행과 한자리다(오름 · 내림) · 쪽을 나눠 읽어도 빠지거나 겹치지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import type { FilterNode, SortKey } from './filter.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase } from '../testing/db-fixtures.ts'
import { closePool } from '../db/pool.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { queryRows } from './query.ts'
import { createRow, updateCells } from './row.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) await closePool()
})

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

/** 행 넷 — 체크함 · 안 누름 · 켰다 끔 · 안 누름(만든 차례). */
async function table() {
  const ws = await createBareWorkspace('체크박스 필터')
  const { ctx } = await joinAs(ws, await createUser('대표'), 'owner')
  const { dataSourceId: ds } = unwrap(await createDatabase(ctx, { name: '할 일', privateTop: true }))
  const done = unwrap(await addProperty(ctx, ds, { name: '완료', type: 'checkbox' })).properties.find((p) => p.name === '완료')!.id
  const check = (row: string, checkbox: boolean) => updateCells(ctx, row, { cells: [{ propertyId: done, value: { type: 'checkbox', checkbox } }] })
  const rows: string[] = []
  for (let i = 0; i < 4; i += 1) rows.push(unwrap(await createRow(ctx, ds)).id)
  const [checked, untouched, cleared, untouched2] = rows
  unwrap(await check(checked, true))
  unwrap(await check(cleared, true))
  unwrap(await check(cleared, false))
  const ids = async (input: { filter?: FilterNode; sorts?: SortKey[]; limit?: number; cursor?: string | null }) => {
    const page = unwrap(await queryRows(ctx, ds, input))
    return { ids: page.rows.map((row) => row.id), next: page.nextCursor }
  }
  return { done, checked, untouched, cleared, untouched2, ids }
}

describe('체크박스의 빈 칸 (FX-40)', () => {
  test('★ ① 필터 — 안 누른 행은 "체크 안 됨" 이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await table()
    const where = async (operator: string, value: boolean) => (await fx.ids({ filter: { property_id: fx.done, operator, value } })).ids
    const open = [fx.untouched, fx.cleared, fx.untouched2]
    assert.deepEqual(await where('equals', false), open, '체크 안 됨이다')
    assert.deepEqual(await where('does_not_equal', true), open, '체크됨이 아니다')
    assert.deepEqual(await where('equals', true), [fx.checked], '체크됨이다')
    assert.deepEqual(await where('does_not_equal', false), [fx.checked], '체크 안 됨이 아니다')
  })

  test('★ ② 정렬 — 안 누른 행이 끈 행과 한자리다 · 쪽을 나눠도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const fx = await table()
    const open = [fx.untouched, fx.cleared, fx.untouched2]
    for (const [direction, want] of [['asc', [...open, fx.checked]], ['desc', [fx.checked, ...open]]] as const) {
      const sorts: SortKey[] = [{ property_id: fx.done, direction }]
      assert.deepEqual((await fx.ids({ sorts })).ids, want, direction)
      const paged: string[] = []
      let cursor: string | null = null
      do {
        const page: { ids: string[]; next: string | null } = await fx.ids({ sorts, limit: 1, cursor })
        paged.push(...page.ids)
        cursor = page.next
      } while (cursor !== null && paged.length < 10)
      assert.deepEqual(paged, want, `${direction} — 한 행씩`)
    }
  })
})
