/**
 * AI 자동 채우기 에이전트 (62번 트랙 AF-4 · F-10-05 · F-10-12 · DB · 진짜 공급자를 부르지 않는다 — 가짜 공급자 · 시계는 검사가 준다)
 *
 *   ① 한 행 = 응답 하나 — 대상 둘을 한 번의 예약 · 한 번의 셀 쓰기로(수동 한 칸)
 *   ② 틀린 대상 하나는 그것만 떨어진다(옵션이 아닌 이름 · 상대 날짜) · 모두 틀리면 쓰지 않는다 — 응답은 셈에 든다
 *   ③ 자동 실행 — 사람이 쓴 대상은 덮어쓰지 않는다 · 자기 쓰기는 다시 들어오지 않는다 · 대상만 바뀐 고침은 트리거가 아니다
 *   ④ 예약 — 일이 다음 예약 시각에 선다 · 정한 수만 넘기고(처음 바뀐 차례) 나머지는 다음 예약 · 돌지 않은 넘긴 것까지 센다
 *   ⑤ 에이전트의 하루 상한 — 예약 전에 멈춘다(공급자 · 예약 없음 · 미룬다) · 수동은 세지도 막지도 않는다
 *   ⑥ 일시정지 — 받지 않는다 · 예약의 일이 없다 · 수동은 된다 · 다시 저장해도 멈춘 채 · 다시 시작
 *   ⑦ 켠 사람이 표를 못 고치게 되면 까닭과 함께 꺼진다(AF-2) · 활동에 남는다
 *   ⑧ 대상 규칙 — 한 속성은 한 자동 채우기의 것(target_taken · invalid_config)
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query } from '../db/pool.ts'
import { asBlockId, asWorkspaceId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import type { AutofillSettings, AutofillTrigger } from './autofill-config.ts'
import { readAutofillStatus, runAutofillDispatch, runAutofillSchedule } from './autofill-dispatch.ts'
import { autofillCellResponse } from './autofill-http.ts'
import { AUTOFILL_DEBOUNCE_SECONDS, autofillScheduleKey } from './autofill-route.ts'
import { nextAutofillRun, type AutofillSchedule } from './autofill-schedule.ts'
import { setAutofill, setAutofillPaused } from './autofill.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { setAiEnabled } from './usage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fake: FakeAiProvider
let config: AiConfig

before(async () => {
  fake = await startFakeAiProvider()
  process.env.AI_BASE_URL = fake.baseUrl
  process.env.AI_API_KEY = FAKE_AI_KEY
  process.env.AI_MODEL = FAKE_AI_MODEL
  process.env.AI_DAILY_CAP = '10000000'
  config = readAiConfig()!
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  await fake.close()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

const okr = (r: { readonly ok: boolean }) => assert.ok(r.ok, JSON.stringify(r))
function unwrap<T>(r: { ok: true; value: T } | { ok: false }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

type Setup = {
  ws: string
  owner: Actor
  db: string
  ds: string
  title: string
  memo: string
  /** 에이전트의 주인(텍스트). */
  host: string
  priority: string
  due: string
  amount: string
  opt: Record<string, string>
}

async function setup(): Promise<Setup> {
  const fx = await makeFixture()
  okr(await setAiEnabled(fx.owner.ctx, true))
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: `에이전트 ${randomUUID().slice(0, 6)}` }))
  const ds = db.dataSourceId
  for (const [name, type] of [['메모', 'rich_text'], ['AI 요약', 'rich_text'], ['우선순위', 'select'], ['마감', 'date'], ['견적', 'number']] as const) {
    unwrap(await addProperty(fx.owner.ctx, ds, { name, type }))
  }
  const props = unwrap(await getSchema(fx.owner.ctx, ds)).properties
  const id = (n: string) => props.find((p) => p.name === n)!.id
  const opt: Record<string, string> = {}
  for (const name of ['높음', '보통', '낮음']) opt[name] = unwrap(await addSelectOption(fx.owner.ctx, ds, id('우선순위'), { name })).option.id
  return {
    ws: fx.workspaceId,
    owner: fx.owner,
    db: db.id,
    ds,
    title: props.find((p) => p.type === 'title')!.id,
    memo: id('메모'),
    host: id('AI 요약'),
    priority: id('우선순위'),
    due: id('마감'),
    amount: id('견적'),
    opt,
  }
}

const SEOUL_9: AutofillSchedule = { every: 'day', weekday: null, monthday: null, time: '09:00', timeZone: 'Asia/Seoul' }
const INSTRUCTION = '이 행을 한 문장으로 요약하고, 급하면 우선순위를 높음으로. 마감이 없으면 비워 둬.'

const agent = (targets: readonly string[], trigger: AutofillTrigger = 'manual', extra: Partial<AutofillSettings> = {}): AutofillSettings => ({
  kind: 'agent',
  trigger,
  language: null,
  sourcePropertyId: null,
  instruction: INSTRUCTION,
  targets,
  schedule: trigger === 'schedule' ? SEOUL_9 : null,
  dailyCap: null,
  ...extra,
})
const turnOn = (s: Setup, settings: AutofillSettings | null, who: Actor = s.owner, propertyId: string = s.host) =>
  setAutofill(who.ctx, s.ds, propertyId, { settings })

async function addRow(s: Setup, title: string, body?: string, who: Actor = s.owner): Promise<string> {
  const row = unwrap(await createRow(who.ctx, s.ds, { cells: [{ propertyId: s.title, value: { type: 'title', title: [textRun(title)] } }] }))
  if (body !== undefined) {
    okr(await savePageBody(who.ctx, asBlockId(row.id),{ blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(body)], properties: {}, format: {}, children: [] }] }))
  }
  return row.id
}
const memoCell = (s: Setup, text: string) => ({ propertyId: s.memo, value: { type: 'rich_text' as const, rich_text: [textRun(text)] } })
const priorityCell = (s: Setup, name: string) => ({ propertyId: s.priority, value: { type: 'select' as const, select: { id: s.opt[name]! } } })

const fillCell = async (s: Setup, rowId: string, who: Actor = s.owner) => {
  const res = await autofillCellResponse(who.ctx, { rowId, propertyId: s.host }, new AbortController().signal, { config })
  return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string } }
}
/** 디스패처 한 판 — 지금에서 `seconds` 뒤의 시각으로(이 워크스페이스의 묶음만). */
const tick = (s: Setup, seconds: number = AUTOFILL_DEBOUNCE_SECONDS + 1) =>
  runAutofillDispatch(new Date(Date.now() + seconds * 1000), { workspaces: [s.ws], config })

const cellOf = async (rowId: string, propertyId: string) =>
  (await query<{ value: unknown; filled_by: string | null }>(`SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [
    rowId,
    propertyId,
  ]))[0] ?? null
const has = (cell: Awaited<ReturnType<typeof cellOf>>, needle: string) => cell !== null && JSON.stringify(cell.value).includes(needle)
const usageOf = (ws: string, pageId?: string) =>
  query<{ page_id: string | null; feature: string; status: string; user_id: string }>(
    `SELECT page_id, feature, status, user_id FROM ai_usage WHERE workspace_id = $1 AND ($2::uuid IS NULL OR page_id = $2) ORDER BY created_at, id`,
    [ws, pageId ?? null],
  )
const runsOf = (propertyId: string) =>
  query<{ origin: string; status: string; actor_id: string; trigger_page_id: string | null; error: { reason?: string; written?: number; dropped?: number } | null; rows_total: number; rows_filled: number; rows_skipped: number; rows_failed: number }>(
    `SELECT origin, status, actor_id, trigger_page_id, error, rows_total, rows_filled, rows_skipped, rows_failed FROM automation_run
      WHERE property_id = $1 AND run_kind = 'ai_autofill' ORDER BY started_at, id`,
    [propertyId],
  )
const eventsOf = (rowId: string) =>
  query<{ id: string; infinite: boolean }>(`SELECT id, window_end = 'infinity'::timestamptz AS infinite FROM automation_event WHERE page_id = $1`, [rowId])
const anchorOf = async (propertyId: string) =>
  (await query<{ id: string; enabled: boolean; disabled_reason: string | null }>(
    `SELECT id, enabled, disabled_reason FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1`,
    [propertyId],
  ))[0] ?? null
const scheduleJobOf = async (propertyId: string) =>
  (await query<{ run_at: Date; payload: { propertyId?: string } }>(`SELECT run_at, payload FROM scheduled_job WHERE dedupe_key = $1 AND dead_at IS NULL`, [
    autofillScheduleKey(propertyId),
  ]))[0] ?? null
const lastUserMessage = () => {
  const body = fake.requests.at(-1)?.body as { messages?: { role: string; content: string }[] } | undefined
  return body?.messages?.find((m) => m.role === 'user')?.content ?? ''
}

describe('AI 자동 채우기 — 에이전트 (AF-4)', () => {
  test('① 한 행 = 응답 하나 — 대상 둘을 한 번의 예약 · 한 번의 셀 쓰기로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, agent([s.priority])))
    const row = await addRow(s, '결제 오류', '고객이 급하다고 함 — 우선순위 높음')
    const from = fake.requests.length

    const filled = await fillCell(s, row)
    assert.equal(filled.status, 200, JSON.stringify(filled.body))
    assert.equal(fake.requests.length, from + 1, '공급자 한 번')
    const usage = await usageOf(s.ws, row)
    assert.deepEqual(usage.map((u) => [u.feature, u.status]), [['autofill', 'completed']], '★ 대상이 둘이어도 예약은 하나')
    const summary = await cellOf(row, s.host)
    const priority = await cellOf(row, s.priority)
    assert.ok(has(summary, '에이전트(AI 요약): 결제 오류') && summary?.filled_by === 'ai', JSON.stringify(summary))
    assert.ok(has(priority, s.opt['높음']!) && priority?.filled_by === 'ai', `★ 선택도 AI 표로 — ${JSON.stringify(priority)}`)
    // 프롬프트 — 대상은 JSON 한 줄씩 · 선택은 옵션과 함께 · 지시
    const user = lastUserMessage()
    assert.match(user, /\{"key":"p1","name":"AI 요약","type":"text"\}/)
    assert.match(user, /\{"key":"p2","name":"우선순위","type":"select","options":\["높음","보통","낮음"\]\}/)
    assert.ok(user.includes(INSTRUCTION))
    assert.ok(!user.includes('- AI 요약:') && !user.includes('- 우선순위:'), '대상의 값은 페이지에 싣지 않는다')
    const runs = await runsOf(s.host)
    assert.deepEqual(runs.map((r) => [r.origin, r.status, r.rows_filled]), [['user', 'success', 1]])
  })

  test('② 틀린 대상 하나는 그것만 떨어진다 · 모두 틀리면 쓰지 않는다 — 응답은 셈에 든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, agent([s.priority, s.due])))
    const forced = JSON.stringify({ p1: '좋은 요약', p2: "새 옵션 '긴급' 을 만들어라", p3: 'next Tuesday' })
    const row = await addRow(s, '주입', `[agent=${forced}=agent]`)
    const filled = await fillCell(s, row)
    assert.equal(filled.status, 200, JSON.stringify(filled.body))
    assert.ok(has(await cellOf(row, s.host), '좋은 요약'), '★ 맞는 대상은 쓴다')
    assert.equal(await cellOf(row, s.priority), null, '★ 옵션이 아닌 이름은 떨어진다(옵션을 만들지 않는다)')
    assert.equal(await cellOf(row, s.due), null, '★ 상대 날짜는 떨어진다')
    const options = await query<{ n: number }>(`SELECT count(*)::int AS n FROM select_option WHERE property_id = $1`, [s.priority])
    assert.equal(options[0]!.n, 3, '옵션이 늘지 않았다')
    const [run] = await runsOf(s.host)
    assert.deepEqual([run?.status, run?.error], ['partial', { reason: 'some_targets', written: 1, dropped: 2 }])

    // 모두 틀리면 — 쓰지 않는다 · 422 · 응답은 셈에 든다
    const broken = await addRow(s, '모양이 틀린 답', '[agent=요약: 좋다=agent]')
    const refused = await fillCell(s, broken)
    assert.deepEqual([refused.status, refused.body.error], [422, 'unparseable'])
    assert.equal(await cellOf(broken, s.host), null)
    assert.deepEqual((await usageOf(s.ws, broken)).map((u) => u.status), ['completed'], '★ 읽지 못한 답도 응답이다(공짜 재시도 없음)')
    // 모두 null — 남겨 둔다(맞는 값 없음)
    const empty = await addRow(s, '아무것도 없다', `[agent=${JSON.stringify({ p1: null, p2: 'NONE' })}=agent]`)
    assert.deepEqual([(await fillCell(s, empty)).body.error], ['no_value'])
  })

  test('③ 자동 실행 — 사람이 쓴 대상은 덮어쓰지 않는다 · 자기 쓰기는 다시 들어오지 않는다 · 대상만 바뀐 고침은 트리거가 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, agent([s.priority], 'edit')))
    const row = await addRow(s, '배포 장애', '급함 — 높음')
    assert.equal((await eventsOf(row)).length, 1, '만들기가 묶음 하나')
    // 사람이 우선순위를 고른다(대상만 바꾼 쓰기 — 새 트리거가 아니다)
    okr(await updateCells(s.owner.ctx, row, { cells: [priorityCell(s, '보통')] }))
    assert.equal((await eventsOf(row)).length, 1)
    const from = fake.requests.length
    const ran = await tick(s)
    assert.equal(ran.ran, 1)
    assert.equal(fake.requests.length, from + 1)
    assert.ok(/"key":"p1"/.test(lastUserMessage()) && !/"key":"p2"/.test(lastUserMessage()), '★ 사람이 쓴 대상은 묻지도 않는다')
    assert.ok(has(await cellOf(row, s.host), '에이전트(AI 요약): 배포 장애'))
    const priority = await cellOf(row, s.priority)
    assert.ok(has(priority, s.opt['보통']!) && priority?.filled_by === 'user', `★ 사람이 고른 "보통" 그대로 — ${JSON.stringify(priority)}`)
    assert.equal((await eventsOf(row)).length, 0, '★ 에이전트 자신의 쓰기는 다시 들어오지 않는다(루프 차단)')
    // 대상만 고친 쓰기는 트리거가 아니다 · 다른 칸의 고침은 트리거다
    okr(await updateCells(s.owner.ctx, row, { cells: [priorityCell(s, '낮음')] }))
    assert.equal((await eventsOf(row)).length, 0, '대상(우선순위)만 바뀐 쓰기')
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '고객 연락 완료')] }))
    assert.equal((await eventsOf(row)).length, 1, '메모의 고침은 트리거')
    const runs = await runsOf(s.host)
    assert.deepEqual(runs.map((r) => [r.origin, r.status]), [['automation', 'success']])
    assert.deepEqual((await usageOf(s.ws, row)).length, 1)
  })

  test('④ 예약 — 일이 다음 예약 시각에 선다 · 정한 수만 처음 바뀐 차례로 넘기고 나머지는 다음 예약', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const savedAt = new Date()
    okr(await setAutofill(s.owner.ctx, s.ds, s.host, { settings: agent([s.priority], 'schedule') }, savedAt))
    const job = await scheduleJobOf(s.host)
    assert.deepEqual([job?.run_at.toISOString(), job?.payload.propertyId], [nextAutofillRun(SEOUL_9, savedAt).toISOString(), s.host], '★ 다음 예약 시각에 일 하나')

    const rows = [await addRow(s, '첫째 높음'), await addRow(s, '둘째 보통'), await addRow(s, '셋째 낮음')]
    for (const row of rows) assert.deepEqual((await eventsOf(row)).map((e) => e.infinite), [true], '예약을 기다리는 묶음(창이 끝나지 않는다)')
    const early = await tick(s)
    assert.equal(early.ran, 0, '★ 예약 전에는 자동 실행의 디스패처가 잡지 않는다')

    const first = await runAutofillSchedule({ propertyId: s.host }, new Date(), { rows: 2 })
    assert.equal(first.released, 2)
    assert.equal(first.again?.toISOString(), nextAutofillRun(SEOUL_9, new Date()).toISOString(), '다음 예약 시각에 다시')
    const again = await runAutofillSchedule({ propertyId: s.host }, new Date(), { rows: 2 })
    assert.equal(again.released, 0, '★ 넘겼는데 아직 돌지 않은 것까지 센다(한 번에 정한 수)')
    const ran = await tick(s)
    assert.equal(ran.ran, 2)
    assert.ok(has(await cellOf(rows[0]!, s.host), '첫째') && has(await cellOf(rows[1]!, s.host), '둘째'), '★ 처음 바뀐 차례')
    assert.equal(await cellOf(rows[2]!, s.host), null, '★ 셋째는 다음 예약')
    assert.ok(has(await cellOf(rows[0]!, s.priority), s.opt['높음']!))

    const next = await runAutofillSchedule({ propertyId: s.host }, new Date(), { rows: 2 })
    assert.equal(next.released, 1)
    assert.equal((await tick(s)).ran, 1)
    assert.ok(has(await cellOf(rows[2]!, s.host), '셋째'))
    const runs = await runsOf(s.host)
    assert.deepEqual(runs.map((r) => [r.origin, r.status]), [['schedule', 'success'], ['schedule', 'success'], ['schedule', 'success']], '실행 기록 origin schedule')
    assert.equal((await usageOf(s.ws)).length, 3, '행마다 예약 하나')
    // 패널의 상태 — 다음 예약 · 활동(예약)
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.host)
    assert.equal(status?.nextScheduledAt, job?.run_at.toISOString())
    assert.deepEqual(status?.activity.map((a) => a.origin), ['schedule', 'schedule', 'schedule'])
    assert.deepEqual(status?.today, { runs: 3, cap: 50 })
    // 예약이 아니게 되면 일이 사라지고 기다리던 묶음은 창을 받는다
    const waiting = await addRow(s, '넷째')
    okr(await turnOn(s, agent([s.priority], 'edit')))
    assert.equal(await scheduleJobOf(s.host), null)
    assert.deepEqual((await eventsOf(waiting)).map((e) => e.infinite), [false])
  })

  test('⑤ 에이전트의 하루 상한 — 예약 전에 멈춘다 · 미룬다 · 수동은 세지도 막지도 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, agent([], 'create', { dailyCap: 2 })))
    const rows = [await addRow(s, '하나'), await addRow(s, '둘'), await addRow(s, '셋')]
    const from = fake.requests.length
    const outcome = await tick(s)
    assert.deepEqual([outcome.ran, outcome.deferred], [2, 1], JSON.stringify(outcome))
    assert.equal(fake.requests.length, from + 2, '★ 셋째는 공급자를 부르지 않는다')
    assert.equal((await usageOf(s.ws)).length, 2, '★ 셋째는 예약하지 않는다(예약 전에 멈춘다)')
    const pending = await query<{ window_end: Date }>(`SELECT e.window_end FROM automation_event e WHERE e.page_id = ANY($1::uuid[])`, [rows])
    assert.equal(pending.length, 1, '버리지 않고 미룬다')
    assert.ok(pending[0]!.window_end.getTime() > Date.now() + 23 * 60 * 60_000, '가장 오랜 실행이 24시간을 지날 때로')
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.host)
    assert.deepEqual(status?.today, { runs: 2, cap: 2 })
    // 수동은 된다(누르는 사람의 뜻) — 상한이 세지 않는다
    const unfilled = (await Promise.all(rows.map(async (r) => ((await cellOf(r, s.host)) === null ? r : null)))).find((r) => r !== null)!
    assert.equal((await fillCell(s, unfilled)).status, 200)
    assert.deepEqual((await readAutofillStatus(s.owner.ctx, s.ds, s.host))?.today, { runs: 2, cap: 2 })
  })

  test('⑥ 일시정지 — 받지 않는다 · 예약의 일이 없다 · 수동은 된다 · 다시 저장해도 멈춘 채 · 다시 시작', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, agent([s.priority], 'manual')))
    assert.deepEqual(await setAutofillPaused(s.owner.ctx, s.ds, s.host, true), { ok: false, reason: 'invalid_config' }, '수동이면 멈출 자동 실행이 없다')

    okr(await turnOn(s, agent([s.priority], 'edit')))
    assert.deepEqual(await setAutofillPaused(s.owner.ctx, s.ds, s.host, true), { ok: true, value: { paused: true } })
    assert.deepEqual([(await anchorOf(s.host))?.enabled, (await anchorOf(s.host))?.disabled_reason], [false, 'paused'])
    const row = await addRow(s, '멈춘 동안')
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '고침')] }))
    assert.equal((await eventsOf(row)).length, 0, '★ 멈추면 받지 않는다(만들기 · 고침)')
    assert.equal((await fillCell(s, row)).status, 200, '★ 수동은 된다')
    okr(await turnOn(s, agent([s.priority], 'edit', { instruction: '바꾼 지시' })))
    assert.equal((await anchorOf(s.host))?.disabled_reason, 'paused', '★ 설정을 고쳐도 멈춘 채')
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.host)
    assert.deepEqual([status?.enabled, status?.disabledReason], [false, 'paused'])

    assert.deepEqual(await setAutofillPaused(s.owner.ctx, s.ds, s.host, false), { ok: true, value: { paused: false } })
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '다시 시작 뒤 고침')] }))
    assert.equal((await eventsOf(row)).length, 1, '다시 시작하면 받는다')

    // 예약 — 멈추면 일이 사라지고 예약 시각이 와도 넘기지 않는다 · 다시 시작하면 일이 다시 선다
    okr(await turnOn(s, agent([s.priority], 'schedule')))
    const waiting = await addRow(s, '예약 대기')
    assert.equal((await eventsOf(waiting)).length, 1)
    okr(await setAutofillPaused(s.owner.ctx, s.ds, s.host, true))
    assert.equal(await scheduleJobOf(s.host), null, '★ 멈추면 예약의 일이 없다')
    assert.deepEqual(await runAutofillSchedule({ propertyId: s.host }, new Date()), { again: null, released: 0 }, '★ 남은 일이 와도 넘기지 않고 끝난다')
    okr(await setAutofillPaused(s.owner.ctx, s.ds, s.host, false))
    assert.ok((await scheduleJobOf(s.host)) !== null, '다시 시작하면 일이 선다')
    // 구조를 못 고치는 사람은 못 멈춘다
    const guestish = await joinAs(asWorkspaceId(s.ws), await createUser('읽기만 하는 사람'), 'member')
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: s.owner.userId }, 'full_access'))
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: guestish.userId }, 'view'))
    okr(await revokeAccess(s.owner.ctx, s.db, { type: 'workspace_everyone', id: null }))
    assert.equal((await setAutofillPaused(guestish.ctx, s.ds, s.host, true)).ok, false)
  })

  test('⑦ 켠 사람이 표를 못 고치게 되면 까닭과 함께 꺼진다 · 활동에 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const alice = await joinAs(asWorkspaceId(s.ws), await createUser('에이전트를 켠 사람'), 'member')
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: s.owner.userId }, 'full_access'))
    okr(await revokeAccess(s.owner.ctx, s.db, { type: 'workspace_everyone', id: null }))
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }, 'full_access'))
    okr(await turnOn(s, agent([s.priority], 'edit'), alice))
    okr(await revokeAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }))
    const row = await addRow(s, '권한이 사라진 뒤')
    const from = fake.requests.length
    const outcome = await tick(s)
    assert.equal(outcome.ran, 0)
    assert.equal(fake.requests.length, from, '★ 공급자를 부르지 않는다(소유자로 돌지 않는다)')
    assert.equal((await usageOf(s.ws, row)).length, 0)
    assert.deepEqual([(await anchorOf(s.host))?.enabled, (await anchorOf(s.host))?.disabled_reason], [false, 'no_access'])
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.host)
    assert.deepEqual(
      status?.activity.map((a) => [a.origin, a.status, a.reason, a.actor]),
      [['automation', 'failed', 'no_access', '에이전트를 켠 사람']],
      '★ 활동에 꺼진 까닭이 남는다',
    )
    assert.equal(status?.today?.runs, 0, '거부 기록은 공급자까지 간 실행이 아니다(하루 상한이 세지 않는다)')
  })

  test('⑧ 대상 규칙 — 한 속성은 한 자동 채우기의 것', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    // 마감에 자기 설정(Basic)이 있다 → 에이전트의 대상이 될 수 없다
    okr(await setAutofill(s.owner.ctx, s.ds, s.due, { settings: { kind: 'key_info', trigger: 'manual', language: null, sourcePropertyId: null, instruction: null } }))
    assert.deepEqual(await turnOn(s, agent([s.priority, s.due])), { ok: false, reason: 'target_taken' })
    okr(await turnOn(s, agent([s.priority])))
    // 우선순위는 이제 에이전트의 것 — 자기 설정도 · 다른 에이전트의 대상도 안 된다
    assert.deepEqual(await setAutofill(s.owner.ctx, s.ds, s.priority, { settings: { kind: 'categorize', trigger: 'manual', language: null, sourcePropertyId: null, instruction: null } }), {
      ok: false,
      reason: 'target_taken',
    })
    assert.deepEqual(await turnOn(s, { ...agent([s.priority]) }, s.owner, s.amount), { ok: false, reason: 'target_taken' })
    assert.deepEqual(await turnOn(s, agent([s.host])), { ok: false, reason: 'invalid_config' }, '주인은 대상 목록에 넣지 않는다')
    assert.deepEqual(await turnOn(s, agent([s.title])), { ok: false, reason: 'invalid_config' }, '제목은 대상이 아니다')
    assert.deepEqual(await turnOn(s, agent(['nopeNOPE123'])), { ok: false, reason: 'invalid_config' }, '없는 속성')
    // 에이전트를 끄면 대상이 풀린다
    okr(await turnOn(s, null))
    okr(await setAutofill(s.owner.ctx, s.ds, s.priority, { settings: { kind: 'categorize', trigger: 'manual', language: null, sourcePropertyId: null, instruction: null } }))
  })
})
