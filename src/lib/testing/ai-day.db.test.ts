/**
 * `freshAiDay` 의 `previousDays` — 고른 날 앞의 날 칸도 비어 있어야 한다(FX-18)
 *
 *   ① 고른 날과 그 앞날 둘 다 이 호출이 막 차지한 0 칸이다
 *   ② 앞날이 이미 쓰였으면 그 날을 고르지 않는다 — 후보가 하나뿐이면 다 골라도 없다고 던진다
 *
 * `usage.db.test.ts` 의 "어제 예약한 것이 오늘 실패하면 어제의 자리를 돌려준다" 가 어제 칸을 읽는다. 고른 날만 차지하면 어제가
 * 지난 판이 쓴 날과 겹쳐 `2 !== 1` 로 떨어졌다(2026-12-18 하루에 두 번 · DB 는 판마다 비우지 않는다).
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { query } from '../db/pool.ts'
import { freshAiDay } from './ai-day.ts'
import { probeDatabase } from './db-fixtures.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
const DAY_MS = 24 * 60 * 60 * 1000

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const dayOf = (at: Date): string => at.toISOString().slice(0, 10)
const responsesOn = async (day: string): Promise<number | null> =>
  (await query<{ responses: number }>(`SELECT responses FROM ai_daily_usage WHERE day = $1::date`, [day]))[0]?.responses ?? null

describe('freshAiDay — previousDays (FX-18)', () => {
  test('★ ① 고른 날과 그 앞날을 둘 다 비어 있는 0 칸으로 차지한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 다른 AI 시험(2200~2899)과 겹치지 않는 해
    const at = await freshAiDay({ years: [4000, 4999], previousDays: 1 })
    const yesterday = dayOf(new Date(at.getTime() - DAY_MS))
    assert.deepEqual([await responsesOn(dayOf(at)), await responsesOn(yesterday)], [0, 0])
  })

  test('★ ② 앞날이 이미 쓰였으면 그 날을 고르지 않는다 — 후보가 그 날 하나면 던진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 후보 날(Y-01-02)이 아직 비어 있는 해를 찾는다 — 지난 판이 이 시험으로 이미 차지했을 수 있다
    let year = 0
    for (let i = 0; i < 50 && year === 0; i++) {
      const y = 5000 + Math.floor(Math.random() * 1000)
      if ((await responsesOn(`${y}-01-02`)) === null) year = y
    }
    assert.ok(year > 0, '비어 있는 후보 해를 찾지 못했다')
    // 앞날(Y-01-01)을 지난 판이 쓴 것처럼 채워 둔다
    await query(`INSERT INTO ai_daily_usage (day, responses) VALUES ($1::date, 3) ON CONFLICT (day) DO UPDATE SET responses = 3`, [`${year}-01-01`])
    await assert.rejects(() => freshAiDay({ years: [year, year], month: 0, day: 2, previousDays: 1 }), /비어 있는 날이 없다/)
    // 앞날 없이(기본) 고르면 그 날이 이미 위에서 0 칸으로 차지됐으므로 역시 없다 — 차지한 줄은 0 이라 해가 없다
    assert.equal(await responsesOn(`${year}-01-02`), 0)
  })
})
