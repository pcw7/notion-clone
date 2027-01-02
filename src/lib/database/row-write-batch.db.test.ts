/**
 * 여러 행 쓰기의 묶음 (BU-1 · 정본 [보강 BU-1])
 *
 *   ① 행마다의 질의 수에 상한이 있다
 *   ② 묶음의 것이 아니면(다른 행 · ctx · 트랜잭션 · 소스) 스스로 읽는다
 *   ③ 행마다 권한이 달라도 단건과 답이 같다
 *   ④ 스키마 명령이 사이에 끼지 못하고 교착하지 않는다
 *   ⑤ 듣는 것(자동화 · 자동 채우기 · 웹훅)이 있으면 행마다 난다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import pg from 'pg'

import { setAutofill } from '../ai/autofill.ts'
import { setAiEnabled } from '../ai/usage.ts'
import { createApiToken } from '../api/api-token.ts'
import { createApiWebhook, verifyApiWebhook, type ApiWebhookSender } from '../api/webhooks.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withRolledBackTransaction, withTransaction } from '../db/tx.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setAccessRule } from '../permissions/access-rule.ts'
import { setPageLock } from '../permissions/lock.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { pasteCells, undoPasteCells } from './cell-paste.ts'
import { createDatabase } from './database.ts'
import { moveRows } from './group-move.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import type { MvpPropertyType } from './property-types.ts'
import { bulkSetCells } from './row-bulk.ts'
import { readRowWriteBatch, rowWriteEntry } from './row-write-batch.ts'
import { createRow, updateCellsIn, writeCellsIn, type RowCell } from './row.ts'
import { createView } from './view.ts'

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
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  if (!r.ok) throw new Error(`실패: ${r.reason}`)
  return r.value
}
const reasonOf = (r: { ok: boolean; reason?: string }) => (r.ok ? 'ok' : r.reason!)
const checkbox = (propertyId: string, on: boolean): RowCell => ({ propertyId, value: { type: 'checkbox', checkbox: on } })
const text = (propertyId: string, s: string): RowCell => ({ propertyId, value: { type: 'rich_text', rich_text: [textRun(s)] } })

async function table(by: Actor = fx.owner) {
  const created = unwrap(await createDatabase(by.ctx, { name: `묶음 ${randomUUID().slice(0, 6)}` }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(by.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const prop = async (name: string, type: MvpPropertyType): Promise<string> =>
    unwrap(await addProperty(by.ctx, ds, { name, type })).properties.find((p) => p.name === name)!.id
  const row = async (who: Actor = by) => unwrap(await createRow(who.ctx, ds, {})).id
  const rows = async (n: number) => {
    const ids: string[] = []
    for (let i = 0; i < n; i += 1) ids.push(await row())
    return ids
  }
  return { databaseId: created.id, ds, titleId, prop, row, rows }
}

/** 이 프로세스의 pg 질의 수. */
async function counted(run: () => Promise<{ ok: boolean; reason?: string }>): Promise<number> {
  const original = pg.Client.prototype.query as unknown as (...args: unknown[]) => unknown
  let n = 0
  ;(pg.Client.prototype as { query: unknown }).query = function (this: object, ...args: unknown[]) {
    n += 1
    return original.apply(this, args)
  }
  try {
    const result = await run()
    assert.equal(reasonOf(result), 'ok')
    return n
  } finally {
    ;(pg.Client.prototype as { query: unknown }).query = original
  }
}

describe('행마다의 질의 수', () => {
  /** 20행 · 40행의 차로 센다 — 처음 편집(활동을 접지 않는다)이 가장 비싸다. */
  async function perRow(run: (tb: Awaited<ReturnType<typeof table>>, ids: string[], done: string) => Promise<{ ok: boolean; reason?: string }>) {
    const counts: number[] = []
    for (const n of [20, 40]) {
      const tb = await table()
      const done = await tb.prop('끝', 'checkbox')
      const ids = await tb.rows(n)
      counts.push(await counted(() => run(tb, ids, done)))
    }
    return (counts[1]! - counts[0]!) / 20
  }

  test('★ 여러 행 고치기 — 행마다 8개 이하', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const n = await perRow((tb, ids, done) => bulkSetCells(fx.owner.ctx, tb.ds, ids, checkbox(done, true)))
    assert.ok(n <= 8, `행마다 ${n}`)
  })

  test('붙여넣기와 그 되돌리기 — 행마다 8개 이하', async (t) => {
    if (skipReason) return t.skip(skipReason)
    let changes: Parameters<typeof undoPasteCells>[2]['rows'] = []
    let undoCount = 0
    const n = await perRow(async (tb, ids, done) => {
      const pasted = await pasteCells(fx.owner.ctx, tb.ds, { rows: ids.map((rowId) => ({ rowId, cells: [checkbox(done, true)] })), creates: [] })
      if (pasted.ok) changes = pasted.changes
      return pasted
    })
    assert.ok(n <= 8, `붙여넣기 행마다 ${n}`)
    const tb = await table()
    const done = await tb.prop('끝', 'checkbox')
    for (const size of [20, 40]) {
      const ids = await tb.rows(size)
      const pasted = await pasteCells(fx.owner.ctx, tb.ds, { rows: ids.map((rowId) => ({ rowId, cells: [checkbox(done, true)] })), creates: [] })
      assert.equal(pasted.ok, true)
      if (pasted.ok) changes = pasted.changes
      const count = await counted(() => undoPasteCells(fx.owner.ctx, tb.ds, { rows: changes, created: [] }))
      if (size === 20) undoCount = count
      else assert.ok((count - undoCount) / 20 <= 8, `되돌리기 행마다 ${(count - undoCount) / 20}`)
    }
  })

  test('보드의 그룹 옮기기 — 행마다 10개 이하(값을 셈하는 읽기 포함)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const n = await perRow(async (tb, ids, done) => {
      const board = unwrap(await createView(fx.owner.ctx, tb.databaseId, { type: 'board', groupBy: { property_id: done } }))
      return moveRows(fx.owner.ctx, board.id, { rowIds: ids, groupKey: 'true' })
    })
    assert.ok(n <= 10, `행마다 ${n}`)
  })
})

describe('묶음의 것이 아니면 스스로 읽는다', () => {
  test('★ 같은 트랜잭션 · ctx · 소스의 묶음에 든 행일 때만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const other = await table()
    const done = await tb.prop('끝', 'checkbox')
    const [a, b] = await tb.rows(2)
    const foreign = await other.row()
    const guest = await joinAs(fx.workspaceId, await createUser('못 보는 사람'), 'guest')
    await withRolledBackTransaction(async (tx) => {
      const batch = await readRowWriteBatch(tx, fx.owner.ctx, tb.ds, [a!, foreign])
      const has = (ctx = fx.owner.ctx, row = a!, ds = tb.ds) => rowWriteEntry(batch, tx, ctx, row, ds) !== null
      assert.equal(has(), true)
      assert.equal(has(guest.ctx), false, '다른 ctx')
      assert.equal(has(fx.owner.ctx, b), false, '묶음에 없는 행')
      assert.equal(has(fx.owner.ctx, foreign), false, '다른 소스의 행은 들지 않는다')
      assert.equal(has(fx.owner.ctx, a, other.ds), false, '다른 소스')
      await withRolledBackTransaction(async (second) => {
        assert.equal(rowWriteEntry(batch, second, fx.owner.ctx, a!, tb.ds), null, '다른 트랜잭션')
      })
      // 주인의 묶음을 손님의 ctx 로 건네도 넓어지지 않는다
      assert.equal(reasonOf(await writeCellsIn(tx, guest.ctx, a!, { cells: [checkbox(done, true)] }, batch)), 'not_found')
      assert.equal(reasonOf(await writeCellsIn(tx, fx.owner.ctx, b!, { cells: [checkbox(done, true)] }, batch)), 'ok')
    })
    const mixed = await bulkSetCells(fx.owner.ctx, tb.ds, [a!, foreign], checkbox(done, true))
    assert.equal(reasonOf(mixed), 'not_found', '다른 소스의 행이 섞이면 통째로 거절')
  })

  test('★ 행마다 권한이 달라도 단건과 답이 같다 — 볼 수만 · 따로 부여 · 만든 사람 · 끊은 행 · 잠긴 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const who = await joinAs(fx.workspaceId, await createUser('섞인 사람'), 'member')
    const tb = await table()
    const done = await tb.prop('끝', 'checkbox')
    const mine = await tb.row(who)
    const [plain, granted, hidden, cut, locked] = await tb.rows(5)
    const node = asBlockId(tb.databaseId)
    const me = { type: 'user' as const, id: who.userId }
    assert.equal((await stopInheriting(fx.owner.ctx, node)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, node, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, node, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, node, me, 'view')).ok, true)
    unwrap(await setAccessRule(fx.owner.ctx, tb.databaseId, { dataSourceId: tb.ds, source: 'created_by', level: 'edit' }))
    for (const id of [granted!, locked!]) assert.equal((await grantAccess(fx.owner.ctx, asBlockId(id), me, 'edit')).ok, true)
    assert.equal((await stopInheriting(fx.owner.ctx, asBlockId(hidden!))).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, asBlockId(hidden!), me)).ok, true)
    assert.equal((await stopInheriting(fx.owner.ctx, asBlockId(cut!))).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, asBlockId(cut!), me, 'edit')).ok, true)
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(locked!), true)).ok, true)

    const ids = [plain!, mine, granted!, hidden!, cut!, locked!]
    const input = { cells: [checkbox(done, true)] }
    const single: string[] = []
    for (const id of ids) single.push(await withRolledBackTransaction(async (tx) => reasonOf(await updateCellsIn(tx, who.ctx, id, input))))
    const batched = await withRolledBackTransaction(async (tx) => {
      const batch = await readRowWriteBatch(tx, who.ctx, tb.ds, ids)
      const out: string[] = []
      for (const id of ids) {
        assert.notEqual(rowWriteEntry(batch, tx, who.ctx, id, tb.ds), null)
        out.push(reasonOf(await writeCellsIn(tx, who.ctx, id, input, batch)))
      }
      return out
    })
    assert.deepEqual(single, ['forbidden', 'ok', 'ok', 'not_found', 'ok', 'locked'])
    assert.deepEqual(batched, single)
  })
})

describe('스키마 명령과 동시에', () => {
  test('★ 묶음을 읽은 뒤의 속성 지우기는 커밋을 기다린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const done = await tb.prop('끝', 'checkbox')
    const a = await tb.row()
    let settled = false
    const deleting = await withTransaction(async (tx) => {
      const batch = await readRowWriteBatch(tx, fx.owner.ctx, tb.ds, [a])
      const running = deleteProperty(fx.owner.ctx, tb.ds, done).then((r) => {
        settled = true
        return r
      })
      await sleep(400)
      assert.equal(settled, false, '스키마 명령이 사이에 끼었다')
      assert.equal(reasonOf(await writeCellsIn(tx, fx.owner.ctx, a, { cells: [checkbox(done, true)] }, batch)), 'ok')
      return { running }
    })
    assert.equal(reasonOf(await deleting.running), 'ok')
  })

  test('★ 속성 지우기와 겹쳐도 교착하지 않는다 — 여러 행 고치기 · 그룹 옮기기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const ids = await tb.rows(10)
    for (let round = 0; round < 3; round += 1) {
      const doomed = await tb.prop(`끝 ${round}`, 'checkbox')
      const board = unwrap(await createView(fx.owner.ctx, tb.databaseId, { type: 'board', groupBy: { property_id: doomed } }))
      const [set, moved, gone] = await Promise.all([
        bulkSetCells(fx.owner.ctx, tb.ds, ids, checkbox(doomed, true)),
        moveRows(fx.owner.ctx, board.id, { rowIds: ids, groupKey: 'true' }),
        deleteProperty(fx.owner.ctx, tb.ds, doomed),
      ])
      assert.equal(reasonOf(gone), 'ok')
      assert.ok(set.ok || set.reason === 'unknown_property', reasonOf(set))
      // 지우기가 먼저 끝났으면 그 뷰는 더는 묶인 뷰가 아니다(`not_grouped`)
      assert.ok(moved.ok || ['not_grouped', 'unknown_property', 'not_found', 'invalid_value'].includes(moved.reason), reasonOf(moved))
    }
  })

  test('옵션을 새로 만드는 붙여넣기 둘이 겹쳐도 교착하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table()
    const pick = await tb.prop('고름', 'select')
    const ids = await tb.rows(6)
    for (let round = 0; round < 3; round += 1) {
      const paste = (rows: string[], name: string) =>
        pasteCells(fx.owner.ctx, tb.ds, { rows: rows.map((rowId) => ({ rowId, cells: [{ propertyId: pick, text: name }] })), creates: [] })
      const [a, b] = await Promise.all([paste(ids.slice(0, 3), `가${round}`), paste(ids.slice(3), `나${round}`)])
      assert.equal(reasonOf(a), 'ok')
      assert.equal(reasonOf(b), 'ok')
    }
  })
})

describe('듣는 것이 있으면 행마다 난다', () => {
  test('★ DB 자동화 · 자동 채우기 · 웹훅 구독', async (t) => {
    if (skipReason) return t.skip(skipReason)
    process.env.AUTH_SECRET ??= 'row-write-batch-test-secret-0123456789abcdef'
    process.env.AI_BASE_URL ??='http://127.0.0.1:9'
    process.env.AI_API_KEY ??= 'test-key'
    process.env.AI_MODEL ??= 'test-model'
    const local = await makeFixture()
    const owner = local.owner
    assert.equal((await setAiEnabled(owner.ctx, true)).ok, true)
    const tb = await table(owner)
    const memo = await tb.prop('메모', 'rich_text')
    const summary = await tb.prop('요약', 'rich_text')
    const done = await tb.prop('끝', 'checkbox')
    const ids = await tb.rows(3)

    const auto = unwrap(
      await createDbAutomation(owner.ctx, tb.ds, {
        name: '메모가 바뀌면',
        triggers: [{ type: 'property_edited', propertyId: memo, condition: null }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [checkbox(done, true)] } }],
      }),
    )
    const filled = await setAutofill(owner.ctx, tb.ds, summary, {
      settings: { kind: 'summary', trigger: 'edit', language: null, sourcePropertyId: null, instruction: null },
    })
    assert.equal(reasonOf(filled), 'ok')
    const token = unwrap(await createApiToken(owner.ctx, { name: '묶음' }))
    let challenge = ''
    const send: ApiWebhookSender = async (_url, json) => {
      challenge = (JSON.parse(json) as { verification_token: string }).verification_token
      return { ok: true, status: 200 }
    }
    const hook = unwrap(
      await createApiWebhook(owner.ctx, token.summary.id, { url: 'https://hooks.example.com/bu1', eventTypes: ['page.properties_updated'] }, { send }),
    )
    unwrap(await verifyApiWebhook(owner.ctx, token.summary.id, hook.id, challenge))

    assert.equal(reasonOf(await bulkSetCells(owner.ctx, tb.ds, ids, text(memo, '바뀜'))), 'ok')

    const events = await query<{ automation_id: string; page_id: string }>(
      `SELECT automation_id, page_id FROM automation_event WHERE page_id = ANY($1::uuid[])`,
      [ids],
    )
    const pagesOf = (ofAuto: boolean) => events.filter((e) => (e.automation_id === auto.id) === ofAuto).map((e) => e.page_id).sort()
    assert.deepEqual(pagesOf(true), [...ids].sort(), 'DB 자동화')
    assert.deepEqual(pagesOf(false), [...ids].sort(), '자동 채우기')
    const sent = await query<{ entity_id: string }>(`SELECT entity_id FROM api_webhook_event WHERE subscription_id = $1`, [hook.id])
    assert.deepEqual(sent.map((s) => s.entity_id).sort(), [...ids].sort(), '웹훅')
  })
})
