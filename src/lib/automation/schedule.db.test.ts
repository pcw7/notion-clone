/**
 * 시각 트리거 "정한 시각마다" — 정의 · 워커 (AE-1 · F-08-09, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AE-1]
 *
 *   ① 규칙이 저장되고 그대로 읽힌다 · 다음 회차는 지금 뒤 · 다른 트리거와 섞지 못한다 · 모드는 any
 *   ② 트리거된 행을 쓰는 액션은 거절한다(needs_row) — 버튼 블록이 거절하는 것과 같다 · 고치기로도 못 들어온다
 *   ③ 회차가 오면 행 하나 · 두 번 · 두 워커가 돌려도 하나 · 낡은 고르기도 하나 · 사흘 놓쳤으면 하나 · 만든 행은 "행이 생기면" 을 깨우지 않는다
 *   ④ 끄면 돌지 않는다 · 다시 켜거나 규칙을 고치면 지금 뒤 · 이름만 고치면 다음 회차 그대로
 *   ⑤ 만든 사람이 떠나면 꺼진다 · 잠긴 · 휴지통의 데이터베이스는 건너뛴다 · 잇달아 실패하면 꺼진다
 *   ⑥ 알림은 데이터베이스로 · 실행 기록의 origin 은 schedule · 워크스페이스의 상한
 *
 * 시각은 모두 `now` 를 넣어 준다. 시작일은 2027년 — 진짜 워커가 건드리지 않는다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { query } from '../db/pool.ts'
import { withReadTransaction } from '../db/tx.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { nextOccurrence } from '../database/repeat-rule.ts'
import { listInbox } from '../notification/inbox.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { checkActions } from './action-check.ts'
import { parseActions } from './actions.ts'
import { createDbAutomation, listDbAutomationRuns, listDbAutomations, MAX_SCHEDULES_PER_WORKSPACE, updateDbAutomation, type DbAutomation } from './db-automation.ts'
import { runAutomationDispatch } from './dispatch.ts'
import { actionNeedsRow } from './row-need.ts'
import { runScheduled, runScheduledAutomations, SCHEDULE_DUE_SQL, type ScheduleDue } from './schedule.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

/** 이 검사가 만든 워크스페이스 — 끝나면 그 자동화를 지운다(남은 시각 트리거를 개발 DB 의 워커가 돌리지 않게). */
const made: string[] = []

after(async () => {
  if (!skipReason) {
    await query(`DELETE FROM automation WHERE workspace_id = ANY($1::uuid[])`, [made])
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

type Table = { fx: Fixture; db: string; ds: string; qty: string; who: string; due: string }

/** 검사마다 워크스페이스 하나 — 워커가 다른 검사의 트리거를 돌리지 않게. */
async function table(): Promise<Table> {
  const fx = await makeFixture()
  made.push(fx.workspaceId)
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: `시각 ${randomUUID().slice(0, 6)}` }))
  const idOf = async (name: string, type: 'number' | 'people' | 'date') =>
    unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name, type })).properties.find((p) => p.name === name)!.id
  return { fx, db: db.id, ds: db.dataSourceId, qty: await idOf('수량', 'number'), who: await idOf('담당', 'people'), due: await idOf('날', 'date') }
}

/** 서울 매일 09:00 — 2027-01-04 부터. 첫 회차는 2027-01-04T00:00Z. */
const DAILY = { frequency: 'daily', interval: 1, startDate: '2027-01-04', time: '09:00', timeZone: 'Asia/Seoul' } as const
const at = (iso: string) => new Date(iso)
const BEFORE = at('2027-01-01T00:00:00Z')
const FIRST = at('2027-01-04T00:00:00Z')

const onSchedule = (rule: unknown = DAILY) => [{ type: 'schedule', rule }]
const addRow = (t: Table, cells: unknown[] = []) => ({ type: 'add_page_to', config: { v: 1, dataSourceId: t.ds, cells, templateId: null } })
const num = (propertyId: string, n: number) => ({ propertyId, value: { type: 'number', number: n } })

const make = async (t: Table, actions: unknown[] = [addRow(t)], who: Actor = t.fx.owner, now = BEFORE): Promise<DbAutomation> =>
  unwrap(await createDbAutomation(who.ctx, t.ds, { name: '정한 시각', triggers: onSchedule(), actions }, now))

const tick = (t: Table, now: string) => runScheduledAutomations(at(now), { workspaces: [t.fx.workspaceId] })
const rowsOf = async (t: Table) =>
  query<{ id: string }>(`SELECT p.id FROM page p JOIN block b ON b.id = p.id WHERE p.data_source_id = $1 AND b.lifecycle = 'live' ORDER BY b.order_key`, [t.ds])
const triggerOf = async (automationId: string) =>
  (await query<{ id: string; next_run_at: Date; last_run_at: Date | null }>(
    `SELECT id, next_run_at, last_run_at FROM automation_trigger WHERE automation_id = $1 AND type = 'schedule'`,
    [automationId],
  ))[0]!
const stateOf = async (id: string) =>
  (await query<{ enabled: boolean; disabled_reason: string | null }>(`SELECT enabled, disabled_reason FROM automation WHERE id = $1`, [id]))[0]!
const runsOf = (automationId: string) =>
  query<{ status: string; origin: string; depth: number; actor_id: string; idempotency_key: string }>(
    `SELECT status, origin, depth, actor_id, idempotency_key FROM automation_run WHERE automation_id = $1 ORDER BY started_at, id`,
    [automationId],
  )
const patch = (t: Table, id: string, body: Parameters<typeof updateDbAutomation>[3], now = BEFORE) => updateDbAutomation(t.fx.owner.ctx, t.ds, id, body, now)

describe('① 정의', () => {
  test('★ 규칙이 저장되고 그대로 읽힌다 · 다음 회차는 지금 뒤 · 모드는 any', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const made = unwrap(await createDbAutomation(t.fx.owner.ctx, t.ds, { name: '아침', triggers: onSchedule(), triggerMode: 'all', actions: [addRow(t)] }, BEFORE))
    assert.deepEqual(made.triggers, [{ type: 'schedule', rule: DAILY, nextRunAt: FIRST }])
    assert.equal(made.triggerMode, 'any')
    assert.deepEqual(unwrap(await listDbAutomations(t.fx.owner.ctx, t.ds))[0]!.triggers, made.triggers)
    // 시작일이 지났어도 지난 회차를 만들지 않는다
    const late = await make(t, [addRow(t)], t.fx.owner, at('2027-01-10T12:00:00Z'))
    assert.deepEqual((await triggerOf(late.id)).next_run_at, at('2027-01-11T00:00:00Z'))
  })

  test('★ 다른 트리거와 섞지 못한다 · 틀린 규칙', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const create = (triggers: unknown) => createDbAutomation(t.fx.owner.ctx, t.ds, { name: '섞기', triggers, actions: [] }, BEFORE)
    assert.deepEqual(await create([...onSchedule(), { type: 'page_added' }]), { ok: false, reason: 'invalid_trigger', problem: 'schedule_alone', index: 0 })
    assert.deepEqual(await create([{ type: 'page_added' }, ...onSchedule()]), { ok: false, reason: 'invalid_trigger', problem: 'schedule_alone', index: 1 })
    assert.deepEqual(await create([...onSchedule(), ...onSchedule()]), { ok: false, reason: 'invalid_trigger', problem: 'schedule_alone', index: 0 })
    assert.deepEqual(await create(onSchedule({ ...DAILY, timeZone: 'Nowhere/City' })), { ok: false, reason: 'invalid_trigger', problem: 'invalid_schedule', index: 0 })
  })

  test('★ 트리거된 행을 쓰는 액션은 needs_row — 버튼 블록(빈 표)이 거절하는 것과 같다 · 고치기로도 못 들어온다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const cell = (propertyId: string, from: unknown) => ({ propertyId, from })
    const refused: unknown[] = [
      { type: 'edit_property', config: { v: 1, cells: [num(t.qty, 1)] } },
      addRow(t, [cell(t.qty, { kind: 'row_property', propertyId: t.qty })]),
      addRow(t, [cell(t.qty, { kind: 'formula', expression: '1 + 1' })]),
      { type: 'send_notification', config: { v: 1, to: { users: [], people_property_ids: [t.who] }, message: [] } },
      {
        type: 'send_notification',
        config: { v: 1, to: { users: [t.fx.owner.userId], people_property_ids: [] }, message: [{ type: 'text', text: { content: `{{row:${t.qty}}}`, link: null }, plain_text: `{{row:${t.qty}}}`, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, href: null }] },
      },
    ]
    const allowed: unknown[] = [
      addRow(t, [num(t.qty, 3), cell(t.due, { kind: 'now' }), cell(t.who, { kind: 'actor' })]),
      { type: 'send_notification', config: { v: 1, to: { users: [t.fx.owner.userId], people_property_ids: [] }, message: [] } },
    ]
    const NO_TABLE = { dataSourceId: '', properties: new Map() }
    for (const [list, expectNeeds] of [[refused, true], [allowed, false]] as const) {
      for (const action of list) {
        const parsed = parseActions([action])
        assert.ok(parsed.ok, JSON.stringify(parsed))
        const byButtonBlock = await withReadTransaction((tx) => checkActions(tx, t.fx.owner.ctx, NO_TABLE, parsed.actions, null, { insertBlocks: true }))
        assert.equal(byButtonBlock !== null, expectNeeds, `버튼 블록 ${JSON.stringify(action)}`)
        assert.equal(actionNeedsRow(parsed.actions[0]!), expectNeeds, JSON.stringify(action))
        const made = await createDbAutomation(t.fx.owner.ctx, t.ds, { name: '검사', triggers: onSchedule(), actions: [action] }, BEFORE)
        if (expectNeeds) assert.deepEqual(made, { ok: false, reason: 'invalid_action', problem: 'needs_row', index: 0 })
        else assert.ok(made.ok, JSON.stringify(made))
      }
    }
    // 행 트리거에는 그대로 된다 — 시각 트리거로 바꾸면 저장된 액션을 본다 · 시각 트리거에 액션만 바꿔도 본다
    const rowAuto = unwrap(await createDbAutomation(t.fx.owner.ctx, t.ds, { name: '행', triggers: [{ type: 'page_added' }], actions: [refused[0]] }, BEFORE))
    assert.deepEqual(await patch(t, rowAuto.id, { triggers: onSchedule() }), { ok: false, reason: 'invalid_action', problem: 'needs_row', index: 0 })
    const scheduled = await make(t)
    assert.deepEqual(await patch(t, scheduled.id, { actions: [addRow(t), refused[0]] }), { ok: false, reason: 'invalid_action', problem: 'needs_row', index: 1 })
    // 행 트리거에서 바꾸면 다음 회차가 서고, 되돌리면 사라진다
    const moved = unwrap(await patch(t, rowAuto.id, { triggers: onSchedule(), actions: [addRow(t)] }))
    assert.equal(moved.triggers[0]!.type, 'schedule')
    unwrap(await patch(t, rowAuto.id, { triggers: [{ type: 'page_added' }] }))
    assert.equal(await triggerOf(rowAuto.id), undefined)
  })
})

describe('② 실행', () => {
  test('★ 회차가 오면 행 하나 — 두 번 · 두 워커 · 낡은 고르기도 하나 · 만든 행은 "행이 생기면" 을 깨우지 않는다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const watcher = unwrap(await createDbAutomation(t.fx.owner.ctx, t.ds, { name: '행이 생기면', triggers: [{ type: 'page_added' }], actions: [] }, BEFORE))
    const auto = await make(t, [addRow(t, [num(t.qty, 5), { propertyId: t.who, from: { kind: 'actor' } }])])
    assert.equal((await tick(t, '2027-01-03T23:59:00Z')).ran, 0)
    assert.equal((await rowsOf(t)).length, 0, '때 전에는 없다')

    // 낡은 고르기 — 다른 워커가 고른 뒤에 늦게 온다
    const stale = (await query<ScheduleDue>(SCHEDULE_DUE_SQL, [at('2027-01-04T00:00:30Z'), 10, [t.fx.workspaceId]]))[0]!
    const both = await Promise.all([tick(t, '2027-01-04T00:00:30Z'), tick(t, '2027-01-04T00:00:30Z')])
    assert.equal(both[0].ran + both[1].ran, 1)
    assert.equal(both[0].failed + both[1].failed, 0)
    assert.equal(await runScheduled(stale, at('2027-01-04T00:00:30Z')), 'not_due')
    assert.equal((await tick(t, '2027-01-04T00:05:00Z')).ran, 0)

    const rows = await rowsOf(t)
    assert.equal(rows.length, 1)
    const [who] = await query<{ value: { people: { id: string }[] } }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rows[0]!.id, t.who])
    assert.deepEqual(who!.value.people.map((p) => p.id), [t.fx.owner.userId], '"실행한 사람" 은 만든 사람')
    const trigger = await triggerOf(auto.id)
    assert.deepEqual([trigger.last_run_at, trigger.next_run_at], [FIRST, at('2027-01-05T00:00:00Z')])
    assert.deepEqual(await runsOf(auto.id), [
      { status: 'success', origin: 'schedule', depth: 1, actor_id: t.fx.owner.userId, idempotency_key: `schedule:${trigger.id}:${FIRST.toISOString()}` },
    ])
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [t.fx.workspaceId] })
    assert.equal((await runsOf(watcher.id)).length, 0)

    // 기록 — origin schedule · 트리거된 행은 없다
    const { runs } = unwrap(await listDbAutomationRuns(t.fx.owner.ctx, t.ds, auto.id))
    assert.deepEqual([runs[0]!.origin, runs[0]!.triggerPageId, typeof runs[0]!.steps[0]!.pageId], ['schedule', null, 'string'])
  })

  test('★ 사흘 놓쳤으면 하나 — 가장 늦은 회차 · 다음 회차는 지금 뒤', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const auto = await make(t)
    assert.equal((await tick(t, '2027-01-07T12:00:00Z')).ran, 1)
    assert.equal((await tick(t, '2027-01-07T12:01:00Z')).ran, 0)
    assert.equal((await rowsOf(t)).length, 1)
    const trigger = await triggerOf(auto.id)
    assert.deepEqual([trigger.last_run_at, trigger.next_run_at], [at('2027-01-07T00:00:00Z'), at('2027-01-08T00:00:00Z')])
  })

  test('★ 끄면 돌지 않는다 · 다시 켜면 지금 뒤 · 이름만 고치면 다음 회차 그대로 · 규칙을 고치면 지금 뒤', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const auto = await make(t)
    // 이름만 — 때가 됐는데 워커가 아직 집지 않은 회차를 잃지 않는다
    unwrap(await patch(t, auto.id, { name: '새 이름', triggers: onSchedule() }, at('2027-01-04T00:00:10Z')))
    assert.deepEqual((await triggerOf(auto.id)).next_run_at, FIRST)

    unwrap(await patch(t, auto.id, { enabled: false }))
    assert.equal((await tick(t, '2027-01-06T00:00:30Z')).ran, 0)
    assert.equal((await rowsOf(t)).length, 0)
    assert.equal((await runsOf(auto.id)).length, 0)

    const on = unwrap(await patch(t, auto.id, { enabled: true }, at('2027-01-09T12:00:00Z')))
    assert.deepEqual(on.triggers, [{ type: 'schedule', rule: DAILY, nextRunAt: at('2027-01-10T00:00:00Z') }])
    assert.equal((await tick(t, '2027-01-09T12:00:30Z')).ran, 0, '끈 동안의 회차는 돌지 않는다')

    const weekly = { ...DAILY, frequency: 'weekly' as const, time: '10:00' }
    unwrap(await patch(t, auto.id, { triggers: onSchedule(weekly) }, at('2027-01-12T00:00:00Z')))
    assert.deepEqual((await triggerOf(auto.id)).next_run_at, nextOccurrence(weekly, at('2027-01-12T00:00:00Z')))
  })

  test('★ 만든 사람이 떠나면 만들지 않고 꺼진다 · 다음 회차가 앞에 남지 않는다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const maker = await joinAs(t.fx.workspaceId, await createUser('만든 사람'), 'owner')
    const auto = await make(t, [addRow(t)], maker)
    await query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [t.fx.workspaceId, maker.userId])
    const outcome = await tick(t, '2027-01-04T00:00:30Z')
    assert.deepEqual([outcome.disabled, outcome.ran, outcome.failed], [1, 0, 0])
    assert.deepEqual(await stateOf(auto.id), { enabled: false, disabled_reason: 'creator_left' })
    assert.equal((await rowsOf(t)).length, 0)
    assert.deepEqual((await triggerOf(auto.id)).next_run_at, at('2027-01-05T00:00:00Z'))
  })

  test('★ 잠겼거나 휴지통이면 건너뛰고 다음 회차로(끄지 않는다)', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const auto = await make(t)
    await query(`INSERT INTO node_lock (node_id, kind, locked_by, locked_at) VALUES ($1, 'database', $2, now())`, [t.db, t.fx.owner.userId])
    assert.equal((await tick(t, '2027-01-04T00:00:30Z')).skipped, 1)
    await query(`DELETE FROM node_lock WHERE node_id = $1`, [t.db])
    await query(`UPDATE block SET lifecycle = 'trashed', trashed_at = now(), trash_root_id = id WHERE id = $1`, [t.db])
    assert.equal((await tick(t, '2027-01-05T00:00:30Z')).skipped, 1)
    assert.equal((await rowsOf(t)).length, 0)
    assert.equal((await runsOf(auto.id)).length, 0)
    assert.deepEqual(await stateOf(auto.id), { enabled: true, disabled_reason: null })
    assert.deepEqual((await triggerOf(auto.id)).next_run_at, at('2027-01-06T00:00:00Z'))
  })

  test('★ 실패한 회차도 다음으로 밀린다 · 세 번 이어지면 끈다 · 다른 자동화는 돈다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const broken = await make(t, [addRow(t, [num(t.qty, 1)])])
    const fine = await make(t)
    await query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [t.qty])
    for (const day of ['04', '05', '06']) await tick(t, `2027-01-${day}T00:00:30Z`)
    assert.deepEqual((await runsOf(broken.id)).map((r) => [r.status, r.origin]), [['failed', 'schedule'], ['failed', 'schedule'], ['failed', 'schedule']])
    assert.deepEqual(await stateOf(broken.id), { enabled: false, disabled_reason: 'failures' })
    assert.deepEqual((await triggerOf(broken.id)).next_run_at, at('2027-01-07T00:00:00Z'))
    assert.deepEqual((await runsOf(fine.id)).map((r) => r.status), ['success', 'success', 'success'])
  })

  test('★ 알림은 데이터베이스로 간다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const mate = await joinAs(t.fx.workspaceId, await createUser('받는 사람'), 'member')
    const auto = await make(t, [{ type: 'send_notification', config: { v: 1, to: { users: [mate.userId], people_property_ids: [] }, message: [] } }])
    await tick(t, '2027-01-04T00:00:30Z')
    assert.deepEqual((await runsOf(auto.id)).map((r) => r.status), ['success'])
    const inbox = await listInbox(mate.ctx)
    assert.deepEqual(inbox.map((i) => [i.kind, i.pageId, i.database]), [['automation', t.db, true]])
  })
})

describe('③ 상한', () => {
  test('★ 워크스페이스마다 켜진 시각 트리거 200개 — 끈 것은 세지 않는다 · 켜기도 막는다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const t = await table()
    const auto = await make(t)
    // 나머지 199개는 표에 직접(명령 200번은 표마다 50개 상한에 걸린다)
    await query(
      `WITH made AS (
         INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, created_by)
         SELECT gen_random_uuid(), $1, 'db_automation', $2, '채움', $3 FROM generate_series(1, $4)
         RETURNING id)
       INSERT INTO automation_trigger (id, automation_id, type, schedule, next_run_at)
       SELECT gen_random_uuid(), id, 'schedule', $5::jsonb, '2999-01-01' FROM made`,
      [t.fx.workspaceId, t.ds, t.fx.owner.userId, MAX_SCHEDULES_PER_WORKSPACE - 1, JSON.stringify(DAILY)],
    )
    const other = unwrap(await createDatabase(t.fx.owner.ctx, { name: '둘째' }))
    const create = () => createDbAutomation(t.fx.owner.ctx, other.dataSourceId, { name: '넘침', triggers: onSchedule(), actions: [] }, BEFORE)
    assert.deepEqual(await create(), { ok: false, reason: 'too_many', problem: 'schedule_limit' })
    unwrap(await patch(t, auto.id, { name: '이름은 고친다', triggers: onSchedule() }))
    unwrap(await patch(t, auto.id, { enabled: false }))
    const filled = unwrap(await create())
    assert.deepEqual(await patch(t, auto.id, { enabled: true }), { ok: false, reason: 'too_many', problem: 'schedule_limit' })
    assert.ok(filled.id)
    // 채운 줄은 지운다 — 방금 만든 워크스페이스의 것만
    await query(`DELETE FROM automation WHERE workspace_id = $1 AND name = '채움'`, [t.fx.workspaceId])
  })
})
