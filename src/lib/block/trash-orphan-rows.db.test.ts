/**
 * TR-1 — 따로 먼저 버린 행이 소스보다 늦게 만료되면 되살릴 수 없었다 (DB 필요)
 *
 * 결함: 행 R 을 먼저 따로 버린다(`trash_root_id = R`). 그 뒤 `trash_days` 를 줄이고 소스 S 를 버리면 S 가 먼저 만료돼 `purged` 가 된다.
 * 남은 R 을 되살리려 하면 `source_trashed`("소스를 먼저 복원하세요")로 막히는데 S 는 되살릴 수 없다 — R 은 영원히 갇힌다. 손으로 소스를
 * 영구 삭제해도 같다.
 *
 * 이 파일이 지키는 것.
 *
 *   ⓐ 만료 비우기 — 소스가 `purged` 가 될 때 그 소스의 따로 버린 행(과 하위 페이지)도 함께. 다른 소스의 버린 행 · 살아 있는 소스의 버린 행은 그대로
 *   ⓑ 수동 영구 삭제 — 같다
 *   ⓒ 고치기 전 데이터(R 은 `trashed` · S 는 `purged`) — 되살리기는 `source_purged` 로 답하고 수동 영구 삭제는 된다
 *   ⓓ 소스를 만료 전에 되살리면 R 은 제 루트로 남는다(B3)
 *
 * 반사실: 소스 비우기가 소스의 버린 행을 함께 고르는 조건을 되돌리면 ⓐ · ⓑ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { purgePage, restorePage, trashPage, TrashError } from './trash.ts'
import { runTrashPurge } from './trash-purge.ts'
import { createDatabase } from '../database/database.ts'
import { addDataSource, purgeDataSource, restoreDataSource, trashDataSource } from '../database/data-source.ts'
import { createRow, trashRow } from '../database/row.ts'
import { asBlockId } from '../ids.ts'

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

const DAY = 86_400_000
const purge = (now: Date) => runTrashPurge(now, { workspaces: [fx.workspaceId] })
const settle = async (now: Date) => {
  while ((await purge(now)).more) {
    // 한 판이 꽉 찼으면 다시
  }
}

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const states = async (ids: readonly string[]) => {
  const rows = await query<{ id: string; lifecycle: string }>(
    `SELECT id, lifecycle::text AS lifecycle FROM block WHERE id = ANY($1::uuid[])`,
    [ids],
  )
  return ids.map((id) => rows.find((r) => r.id === id)?.lifecycle)
}

/** 소스 둘인 표 — 둘째 소스에 행 셋(R · 함께 갈 행 · 하위 페이지를 가진 R 의 자식). */
const seeded = async (name: string) => {
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const source = unwrap(await addDataSource(fx.owner.ctx, db.id, { name: '둘째' })).dataSource.id
  const orphan = unwrap(await createRow(fx.owner.ctx, source)).id
  const along = unwrap(await createRow(fx.owner.ctx, source)).id
  const orphanChild = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(orphan), title: titleFromPlainText('R 의 하위') })).id
  return { db, source, orphan, along, orphanChild }
}

/** 이 워크스페이스의 `trash_days` 를 잠시 바꿔 `run` 을 돈다 — 소스가 행보다 먼저 만료되게. */
async function withTrashDays<T>(days: number, run: () => Promise<T>): Promise<T> {
  await query(`UPDATE workspace SET trash_days = $2 WHERE id = $1`, [fx.workspaceId, days])
  try {
    return await run()
  } finally {
    await query(`UPDATE workspace SET trash_days = 30 WHERE id = $1`, [fx.workspaceId])
  }
}

describe('TR-1 소스가 purged 가 되면 그 소스의 따로 버린 행도 함께', () => {
  test('★ ⓐ 만료 비우기 — R 과 R 의 하위 페이지가 함께 purged · 다른 소스의 버린 행 · 살아 있는 소스의 버린 행은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const now = new Date(Date.now() + 2 * DAY)
    await settle(now)
    const s = await seeded('TR-1 만료')
    const other = await seeded('TR-1 다른 소스')
    const liveRow = unwrap(await createRow(fx.owner.ctx, s.db.dataSourceId)).id

    await trashPage(fx.owner.ctx, asBlockId(s.orphan)) // 소스보다 먼저 따로 — 제 루트(하위 페이지도 함께)
    unwrap(await trashRow(fx.owner.ctx, other.orphan))
    unwrap(await trashRow(fx.owner.ctx, liveRow)) // 살아 있는 소스의 버린 행
    await withTrashDays(1, async () => {
      unwrap(await trashDataSource(fx.owner.ctx, s.source))
    })
    // 시험이 그리는 전제 — R 은 소스보다 늦게 만료된다
    assert.deepEqual(await states([s.orphan, s.orphanChild, s.along]), ['trashed', 'trashed', 'trashed'])

    const result = await purge(now)
    assert.equal(result.sources, 1)
    assert.deepEqual(await states([s.along]), ['purged'], '소스와 함께 간 행')
    assert.deepEqual(await states([s.orphan, s.orphanChild]), ['purged', 'purged'], '따로 먼저 버린 행 R 과 그 하위 페이지')
    assert.deepEqual(await states([other.orphan]), ['trashed'], '다른 소스의 버린 행')
    assert.deepEqual(await states([liveRow]), ['trashed'], '살아 있는 소스의 버린 행')

    const again = await purge(now)
    assert.deepEqual([again.units, again.pages], [0, 0], '두 번 돌아도 같다')
  })

  test('★ ⓑ 수동 영구 삭제 — R 과 R 의 하위 페이지가 함께 purged · 다른 소스의 버린 행은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-1 수동')
    const other = await seeded('TR-1 수동 다른 소스')
    await trashPage(fx.owner.ctx, asBlockId(s.orphan))
    unwrap(await trashRow(fx.owner.ctx, other.orphan))
    unwrap(await trashDataSource(fx.owner.ctx, s.source))

    unwrap(await purgeDataSource(fx.owner.ctx, s.source))
    assert.deepEqual(await states([s.along, s.orphan, s.orphanChild]), ['purged', 'purged', 'purged'])
    assert.deepEqual(await states([other.orphan]), ['trashed'])
  })

  test('★ ⓒ 고치기 전 데이터 — 되살리기는 source_purged 로 답하고 수동 영구 삭제는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-1 갇힘')
    await trashPage(fx.owner.ctx, asBlockId(s.orphan))
    unwrap(await trashDataSource(fx.owner.ctx, s.source))
    // 고치기 전이 남긴 모양 — R 은 trashed · 소스만 purged (DML 로 꾸민다)
    await query(`UPDATE data_source SET lifecycle = 'purged', purged_at = now() WHERE id = $1`, [s.source])
    assert.deepEqual(await states([s.orphan]), ['trashed'])

    await assert.rejects(
      restorePage(fx.owner.ctx, asBlockId(s.orphan)),
      (e: unknown) => e instanceof TrashError && e.code === 'source_purged',
    )
    assert.deepEqual(await states([s.orphan]), ['trashed'])

    await purgePage(fx.owner.ctx, asBlockId(s.orphan))
    assert.deepEqual(await states([s.orphan, s.orphanChild]), ['purged', 'purged'])
  })

  test('★ ⓓ 소스를 만료 전에 되살리면 R 은 제 루트로 남는다(B3)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-1 되살림')
    unwrap(await trashRow(fx.owner.ctx, s.orphan))
    unwrap(await trashDataSource(fx.owner.ctx, s.source))
    unwrap(await restoreDataSource(fx.owner.ctx, s.source))
    assert.deepEqual(await states([s.orphan, s.along]), ['trashed', 'live'])
    const root = await query<{ trash_root_id: string }>(`SELECT trash_root_id FROM block WHERE id = $1`, [s.orphan])
    assert.equal(root[0]?.trash_root_id, s.orphan)
  })
})
