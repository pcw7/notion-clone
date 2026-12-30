/**
 * AI 자동 채우기 — 자동 트리거(만들 때 · 고칠 때) (62번 트랙 AF-2 · F-10-05 · F-10-12 · DB · 진짜 공급자를 부르지 않는다)
 *
 *   ① 만들 때 — 행 하나 = 묶음 하나 · 창(60초) 전에는 돌지 않고 뒤에 한 번 · **켠 사람으로**(예약 · 실행 기록의 사람) · 만든 뒤 고침은 새 묶음이 아니다
 *   ② 고칠 때 — 빠른 고침 셋(칸 · 칸 · 본문)이 한 번으로 · 공개 API 토큰이 만든 행도 받는다
 *   ③ 루프 — 자동 실행 · 수동 채우기가 쓴 칸은 트리거가 아니다(AI 속성 둘이 서로 깨우지 않는다)
 *   ④ 덮어쓰기 — 사람이 고친 AI 칸은 자동 실행이 덮어쓰지 않는다(공급자도 부르지 않는다)
 *   ⑤ 켠 사람 — 표를 못 보게 되면 공급자 없이 트리거가 꺼진다(no_access) · 떠나면 creator_left · 다시 저장하면 그 사람으로 켜진다
 *   ⑥ 한도 — 첫 거부에서 워크스페이스의 큐가 멈추고, 풀릴 때까지 예약을 다시 묻지 않는다 · 보충이 멈춤을 푼다
 *   ⑦ 표마다 분당 상한 · 바쁨의 물러남(세 번까지) · 복제한 사람으로 갈아 적기 · 위임의 AI 판정
 *
 * 시계 — 묶음의 창은 DB 의 now() 로 쌓이고, 디스패처는 검사가 준 `now` 로 판정한다(지금 + 초). 기다리지 않는다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type * as Y from 'yjs'

import { createApiToken } from '../api/api-token.ts'
import { resolveSessionContext, type SessionContext } from '../auth/session-context.ts'
import { appendDocUpdate } from '../block/body-write.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { addProperty, updateProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query } from '../db/pool.ts'
import { asBlockId, asWorkspaceId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import type { AutofillSettings, AutofillTrigger } from './autofill-config.ts'
import { AUTOFILL_AUTO_PER_MINUTE, readAutofillStatus, runAutofillDispatch } from './autofill-dispatch.ts'
import { autofillCellResponse } from './autofill-http.ts'
import { AUTOFILL_DEBOUNCE_SECONDS } from './autofill-route.ts'
import { setAutofill } from './autofill.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { canCallAi, grantAiResponses, setAiEnabled } from './usage.ts'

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

type Setup = { ws: string; owner: Actor; db: string; ds: string; title: string; memo: string; ai: string }

async function setup(): Promise<Setup> {
  const fx = await makeFixture()
  okr(await setAiEnabled(fx.owner.ctx, true))
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: `자동 트리거 ${randomUUID().slice(0, 6)}` }))
  unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '메모', type: 'rich_text' }))
  unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: 'AI 요약', type: 'rich_text' }))
  const props = unwrap(await getSchema(fx.owner.ctx, db.dataSourceId)).properties
  const id = (n: string) => props.find((p) => p.name === n)!.id
  return { ws: fx.workspaceId, owner: fx.owner, db: db.id, ds: db.dataSourceId, title: props.find((p) => p.type === 'title')!.id, memo: id('메모'), ai: id('AI 요약') }
}

const settingsOf = (trigger: AutofillTrigger): AutofillSettings => ({ kind: 'summary', trigger, language: null, sourcePropertyId: null, instruction: null })
const turnOn = async (s: Setup, trigger: AutofillTrigger, who: Actor = s.owner, propertyId: string = s.ai) =>
  setAutofill(who.ctx, s.ds, propertyId, { settings: settingsOf(trigger) })

const titleCell = (s: Setup, title: string) => ({ propertyId: s.title, value: { type: 'title' as const, title: [textRun(title)] } })
const memoCell = (s: Setup, text: string) => ({ propertyId: s.memo, value: { type: 'rich_text' as const, rich_text: [textRun(text)] } })
const addRow = async (s: Setup, title: string, who: Actor | SessionContext = s.owner) =>
  unwrap(await createRow('ctx' in who ? who.ctx : who, s.ds, { cells: [titleCell(s, title)] })).id

/** 디스패처 한 판 — 지금에서 `seconds` 뒤의 시각으로(이 워크스페이스의 묶음만). */
const tick = (s: Setup, seconds: number, batch?: number) =>
  runAutofillDispatch(new Date(Date.now() + seconds * 1000), { workspaces: [s.ws], config, ...(batch === undefined ? {} : { batch }) })
const AFTER = AUTOFILL_DEBOUNCE_SECONDS + 1

const eventsOf = (rowId: string) =>
  query<{ status: string; page_added: boolean; attempts: number; window_end: Date; automation_id: string }>(
    `SELECT status, page_added, attempts, window_end, automation_id FROM automation_event WHERE page_id = $1 ORDER BY created_at, id`,
    [rowId],
  )
const cellOf = async (rowId: string, propertyId: string) =>
  (await query<{ value: { rich_text?: { plain_text: string }[] }; filled_by: string | null }>(
    `SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
    [rowId, propertyId],
  ))[0] ?? null
const textOf = (cell: Awaited<ReturnType<typeof cellOf>>) => (cell?.value.rich_text ?? []).map((r) => r.plain_text).join('')
const usageOf = (ws: string) =>
  query<{ user_id: string; feature: string; page_id: string | null; status: string }>(
    `SELECT user_id, feature, page_id, status FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at, id`,
    [ws],
  )
const autoRunsOf = (ws: string) =>
  query<{ status: string; origin: string; actor_id: string; automation_id: string | null; depth: number; trigger_page_id: string; error: { reason?: string } | null }>(
    `SELECT status, origin, actor_id, automation_id, depth, trigger_page_id, error FROM automation_run
      WHERE workspace_id = $1 AND run_kind = 'ai_autofill' AND origin = 'automation' ORDER BY started_at, id`,
    [ws],
  )
const anchorOf = async (propertyId: string) =>
  (await query<{ id: string; enabled: boolean; disabled_reason: string | null; created_by: string }>(
    `SELECT id, enabled, disabled_reason, created_by FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1`,
    [propertyId],
  ))[0] ?? null

/** 협업 서버가 하는 일 — 참여자가 본문의 문단에 글을 친다(`appendDocUpdate` · 투영은 미룬다). */
async function typeInto(actor: Actor, pageId: string, blockId: string, text: string, clientId: number) {
  const state = await loadDocState(actor.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  const base: Y.Doc = state.value.ydoc
  const client = peer(base, clientId)
  edit(client, (tr: Transaction, doc: PmNode) => {
    tr.insertText(text, findBlock(doc, blockId).pos + 2)
  })
  const appended = await appendDocUpdate(actor.ctx, pageId, changesSince(client, base), { origin: 'editor', projection: 'deferred' })
  assert.ok(appended.ok && appended.appended, JSON.stringify(appended))
}

async function closeToEveryone(s: Setup): Promise<void> {
  okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: s.owner.userId }, 'full_access'))
  okr(await revokeAccess(s.owner.ctx, s.db, { type: 'workspace_everyone', id: null }))
}

describe('AI 자동 채우기 — 자동 트리거 (AF-2)', () => {
  test('① 만들 때 — 묶음 하나 · 창 뒤에 한 번 · 켠 사람으로 · 만든 뒤 고침은 새 묶음이 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, 'create'))
    const anchor = await anchorOf(s.ai)
    assert.deepEqual([anchor?.enabled, anchor?.created_by], [true, s.owner.userId], '켠 사람이 닻의 주인')
    const editor = await joinAs(asWorkspaceId(s.ws), await createUser('행을 만드는 사람'), 'member')

    const from = fake.requests.length
    const row = await addRow(s, '출시 계획', editor)
    assert.equal((await eventsOf(row)).length, 1, '행 하나 = 묶음 하나')
    assert.equal((await eventsOf(row))[0]!.page_added, true)
    // 만든 직후의 고침(제목을 치는 동안) — 새 묶음이 아니라 창만 민다
    const windowBefore = (await eventsOf(row))[0]!.window_end.getTime()
    okr(await updateCells(editor.ctx, row, { cells: [memoCell(s, '만든 직후')] }))
    const pushed = await eventsOf(row)
    assert.equal(pushed.length, 1)
    assert.ok(pushed[0]!.window_end.getTime() > windowBefore, '창 끝이 마지막 쓰기 + 60초로 밀렸다')

    const early = await tick(s, AUTOFILL_DEBOUNCE_SECONDS / 2)
    assert.equal(early.ran, 0, '창(60초) 전에는 돌지 않는다')
    assert.equal(fake.requests.length, from)

    const ran = await tick(s, AFTER)
    assert.equal(ran.ran, 1, JSON.stringify(ran))
    assert.equal(fake.requests.length, from + 1, '공급자 한 번')
    const cell = await cellOf(row, s.ai)
    assert.equal(textOf(cell), '요약: 출시 계획')
    assert.equal(cell?.filled_by, 'ai')
    const usage = await usageOf(s.ws)
    assert.deepEqual(usage.map((u) => [u.user_id, u.feature, u.page_id, u.status]), [[s.owner.userId, 'autofill', row, 'completed']], '예약은 켠 사람의 것(행을 만든 사람이 아니다)')
    const runs = await autoRunsOf(s.ws)
    assert.deepEqual(runs.map((r) => [r.status, r.origin, r.actor_id, r.automation_id, r.depth, r.trigger_page_id]), [['success', 'automation', s.owner.userId, null, 1, row]])
    assert.equal((await eventsOf(row)).length, 0, '끝나면 묶음을 지운다')

    // 만들 때 — 이미 돈 행을 고쳐도 새 묶음이 아니다
    okr(await updateCells(editor.ctx, row, { cells: [memoCell(s, '고객 A')] }))
    assert.equal((await eventsOf(row)).length, 0)
    assert.equal((await tick(s, AFTER)).ran, 0)

    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.ai)
    assert.deepEqual([status?.trigger, status?.enabled, status?.pending, status?.lastRun?.status, status?.author?.id], ['create', true, 0, 'success', s.owner.userId])
  })

  test('② 고칠 때 — 빠른 고침 셋(칸 · 칸 · 본문)이 한 번으로 · API 토큰이 만든 행도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, 'edit'))
    const row = await addRow(s, '디자인 검토')
    const para = randomUUID()
    assert.ok((await savePageBody(s.owner.ctx, asBlockId(row),{ blocks: [{ id: para, type: 'paragraph', title: [textRun('본문')], properties: {}, format: {}, children: [] }] })).ok)
    // 한 번 채워 둔다(만든 것도 고침이다)
    assert.equal((await tick(s, AFTER)).ran, 1)
    const from = fake.requests.length

    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '첫 고침')] }))
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '둘째 고침')] }))
    await typeInto(s.owner, row, para, ' 셋째 고침', 7001)
    assert.equal((await eventsOf(row)).length, 1, '모으는 묶음은 하나')
    const ran = await tick(s, AFTER)
    assert.equal(ran.ran, 1, '셋이 한 번으로')
    assert.equal(fake.requests.length, from + 1)
    const refilled = textOf(await cellOf(row, s.ai))
    assert.ok(refilled.startsWith('요약: 디자인 검토 / ') && refilled.includes('셋째 고침'), `본문의 고침까지 담아 다시 채운다 — ${refilled}`)
    assert.equal((await tick(s, AFTER * 2)).ran, 0, '다시 돌지 않는다')

    // 공개 API 의 개인 토큰이 만든 행 — 그 사람의 쓰기다(받는다)
    const made = unwrap(await createApiToken(s.owner.ctx, { name: 'AF-2 토큰' }))
    const resolved = await resolveSessionContext({ apiToken: made.token })
    assert.ok(resolved.ok)
    const viaToken = await addRow(s, '토큰이 만든 행', resolved.context)
    assert.equal((await eventsOf(viaToken)).length, 1, '토큰이 만든 행도 묶음이 쌓인다')
  })

  test('③ 루프 — 자동 실행 · 수동 채우기의 쓰기는 트리거가 아니다(AI 속성 둘이 서로 깨우지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await addProperty(s.owner.ctx, s.ds, { name: 'AI 둘', type: 'rich_text' }))
    const second = unwrap(await getSchema(s.owner.ctx, s.ds)).properties.find((p) => p.name === 'AI 둘')!.id
    okr(await turnOn(s, 'edit'))
    okr(await turnOn(s, 'edit', s.owner, second))
    const row = await addRow(s, '서로 깨우지 않기')
    assert.equal((await eventsOf(row)).length, 2, '속성마다 묶음 하나')

    const from = fake.requests.length
    const first = await tick(s, AFTER)
    assert.equal(first.ran, 2)
    assert.equal(fake.requests.length, from + 2)
    assert.equal((await eventsOf(row)).length, 0, '★ 자동 실행의 쓰기(출처 automation · AI 가 씀)는 묶음을 쌓지 않는다')
    assert.equal((await tick(s, AFTER * 3)).ran, 0)
    assert.equal(fake.requests.length, from + 2, '공급자를 다시 부르지 않는다')

    // 수동 채우기(누른 사람의 쓰기 · AI 가 씀)도 다른 AI 속성을 깨우지 않는다
    const manual = await autofillCellResponse(s.owner.ctx, { rowId: row, propertyId: s.ai }, new AbortController().signal, { config })
    assert.equal(manual.status, 200)
    assert.equal((await eventsOf(row)).length, 0, '★ AI 가 쓴 칸은 트리거가 아니다')
  })

  test('④ 덮어쓰기 — 사람이 고친 AI 칸은 자동 실행이 덮어쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, 'edit'))
    const row = await addRow(s, '사람의 값')
    assert.equal((await tick(s, AFTER)).ran, 1)
    assert.equal((await cellOf(row, s.ai))?.filled_by, 'ai')

    // 사람이 AI 칸을 고친다 — 그 속성 자신만의 쓰기는 트리거도 아니다
    okr(await updateCells(s.owner.ctx, row, { cells: [{ propertyId: s.ai, value: { type: 'rich_text', rich_text: [textRun('사람이 쓴 요약')] } }] }))
    assert.equal((await eventsOf(row)).length, 0, '그 속성 자신만 바뀐 쓰기는 묶음이 아니다')
    // 다른 칸을 고친다 — 묶음은 쌓이지만 돌 때 사람의 값을 본다
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '다른 칸')] }))
    assert.equal((await eventsOf(row)).length, 1)
    const from = fake.requests.length
    const usageFrom = (await usageOf(s.ws)).length
    const outcome = await tick(s, AFTER)
    assert.deepEqual([outcome.ran, outcome.skipped], [0, 1])
    assert.equal(fake.requests.length, from, '★ 공급자를 부르지 않는다')
    assert.equal((await usageOf(s.ws)).length, usageFrom, '예약도 없다')
    const cell = await cellOf(row, s.ai)
    assert.deepEqual([textOf(cell), cell?.filled_by], ['사람이 쓴 요약', 'user'])

    // 사람이 비우면 다시 AI 의 칸이다
    okr(await updateCells(s.owner.ctx, row, { cells: [{ propertyId: s.ai, value: { type: 'rich_text', rich_text: [] } }] }))
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '비운 뒤')] }))
    assert.equal((await tick(s, AFTER)).ran, 1)
    assert.equal((await cellOf(row, s.ai))?.filled_by, 'ai')
  })

  test('⑤ 켠 사람 — 표를 못 보게 되면 공급자 없이 꺼진다(no_access) · 떠나면 creator_left · 다시 저장하면 그 사람으로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const alice = await joinAs(asWorkspaceId(s.ws), await createUser('켠 사람'), 'member')
    await closeToEveryone(s)
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }, 'full_access'))
    okr(await turnOn(s, 'edit', alice))
    assert.equal((await anchorOf(s.ai))?.created_by, alice.userId)

    // 앨리스가 표를 못 보게 된다 — 소유자의 고침이 묶음을 쌓아도 앨리스로는 돌 수 없다
    okr(await revokeAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }))
    const row = await addRow(s, '권한이 사라진 뒤')
    const from = fake.requests.length
    const usageFrom = (await usageOf(s.ws)).length
    const outcome = await tick(s, AFTER)
    assert.equal(outcome.ran, 0)
    assert.equal(fake.requests.length, from, '★ 공급자를 부르지 않는다(고친 사람 · 소유자로 돌지 않는다)')
    assert.equal((await usageOf(s.ws)).length, usageFrom)
    assert.deepEqual([(await anchorOf(s.ai))?.enabled, (await anchorOf(s.ai))?.disabled_reason], [false, 'no_access'], '★ 트리거가 까닭과 함께 꺼진다')
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.ai)
    assert.deepEqual([status?.enabled, status?.disabledReason, status?.author?.id], [false, 'no_access', alice.userId])
    // 꺼진 트리거는 묶음을 쌓지 않는다
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '꺼진 뒤')] }))
    assert.equal((await eventsOf(row)).length, 0)

    // 소유자가 다시 저장한다 — 소유자로 켜진다
    okr(await turnOn(s, 'edit'))
    assert.deepEqual([(await anchorOf(s.ai))?.enabled, (await anchorOf(s.ai))?.disabled_reason, (await anchorOf(s.ai))?.created_by], [true, null, s.owner.userId])
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '다시 켠 뒤')] }))
    assert.equal((await tick(s, AFTER)).ran, 1)
    assert.equal((await usageOf(s.ws)).at(-1)?.user_id, s.owner.userId)

    // 켠 사람이 떠나면 creator_left
    const bob = await joinAs(asWorkspaceId(s.ws), await createUser('떠날 사람'), 'owner')
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: bob.userId }, 'full_access'))
    okr(await turnOn(s, 'edit', bob))
    await query(`UPDATE workspace_member SET status = 'removed' WHERE user_id = $1 AND workspace_id = $2`, [bob.userId, s.ws])
    okr(await updateCells(s.owner.ctx, row, { cells: [memoCell(s, '떠난 뒤')] }))
    const before = fake.requests.length
    assert.equal((await tick(s, AFTER)).ran, 0)
    assert.equal(fake.requests.length, before)
    assert.deepEqual([(await anchorOf(s.ai))?.enabled, (await anchorOf(s.ai))?.disabled_reason], [false, 'creator_left'])
  })

  test('⑥ 한도 — 첫 거부에서 큐가 멈추고 풀릴 때까지 예약을 묻지 않는다 · 보충이 멈춤을 푼다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, 'edit'))
    // 체험 몫(Free 20)을 미리 다 쓴 줄
    await query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
       SELECT gen_random_uuid(), $1, $2, 'ask', 'completed', 'trial', 'fake-model', now() - interval '1 minute', now() - interval '1 minute'
         FROM generate_series(1, 20)`,
      [s.ws, s.owner.userId],
    )
    const a = await addRow(s, '한도 하나')
    const b = await addRow(s, '한도 둘')
    const from = fake.requests.length
    const usageFrom = (await usageOf(s.ws)).length

    const first = await tick(s, AFTER)
    assert.deepEqual([first.ran, first.deferred], [0, 2], JSON.stringify(first))
    assert.equal(fake.requests.length, from)
    assert.equal((await usageOf(s.ws)).length, usageFrom, '예약이 없다')
    const hold = (await query<{ until: Date | null; limit: string | null }>(
      `SELECT autofill_hold_until AS until, autofill_hold_limit AS limit FROM workspace_ai_setting WHERE workspace_id = $1`, [s.ws]))[0]!
    assert.equal(hold.limit, 'trial')
    assert.ok(hold.until !== null && hold.until.getTime() > Date.now() + 30 * 60_000, '체험은 풀리는 때가 없다 — 한 시간 멈춘다')
    assert.deepEqual((await eventsOf(a)).map((e) => e.status), ['collecting'], '묶음은 버리지 않는다')

    // 멈춘 동안 — 묶음을 잡지도 않는다(예약을 묻지 않는다)
    okr(await updateCells(s.owner.ctx, a, { cells: [memoCell(s, '멈춘 동안')] }))
    const held = await tick(s, 10 * 60)
    assert.deepEqual([held.ran, held.deferred, held.dropped], [0, 0, 0], '★ 멈춘 워크스페이스의 묶음은 잡지 않는다')
    assert.equal((await usageOf(s.ws)).length, usageFrom)
    const status = await readAutofillStatus(s.owner.ctx, s.ds, s.ai)
    assert.deepEqual([status?.hold?.limit, status?.pending], ['trial', 2])

    // 보충이 들어오면 멈춤이 풀린다 — 다음 판에 돈다
    okr(await grantAiResponses(s.ws, { responses: 5 }))
    const resumed = await tick(s, 2 * 60 * 60)
    assert.equal(resumed.ran, 2)
    assert.equal(fake.requests.length, from + 2)
    assert.equal(textOf(await cellOf(b, s.ai)), '요약: 한도 둘')
  })

  test('⑦ 표마다 분당 상한 · 바쁨의 물러남(세 번까지) · 복제한 사람으로 · 위임의 AI 판정', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    okr(await turnOn(s, 'create'))
    const rows: string[] = []
    for (let i = 0; i < AUTOFILL_AUTO_PER_MINUTE + 2; i += 1) rows.push(await addRow(s, `행 ${i}`))
    const burst = await tick(s, AFTER, 50)
    assert.deepEqual([burst.ran, burst.deferred], [AUTOFILL_AUTO_PER_MINUTE, 2], '★ 1분에 표마다 상한까지만 · 나머지는 미룬다')
    assert.equal((await tick(s, AFTER + 2, 50)).ran, 0, '1분이 지나기 전에는 돌지 않는다')
    assert.equal((await tick(s, AFTER + 62, 50)).ran, 2, '1분 뒤 나머지')

    // 바쁨(429 · Retry-After 7초) — 30초에서 두 배씩 미루고 세 번 뒤에 버린다
    const busy = await addRow(s, '[429] 바쁜 행')
    const from = fake.requests.length
    let at = AFTER + 200
    for (const expected of [1, 2, 3]) {
      const step = await tick(s, at, 50)
      assert.equal(step.deferred, 1, `${expected}번째 — 미룬다`)
      const [event] = await eventsOf(busy)
      assert.equal(event?.attempts, expected)
      at = Math.ceil((event!.window_end.getTime() - Date.now()) / 1000) + 1
    }
    const last = await tick(s, at, 50)
    assert.equal(last.failed, 1, '세 번 미룬 뒤 넷째 실패는 버린다')
    assert.equal((await eventsOf(busy)).length, 0)
    assert.equal(fake.requests.length, from + 4, '공급자는 네 번')
    const busyRuns = (await autoRunsOf(s.ws)).filter((r) => r.trigger_page_id === busy)
    assert.deepEqual(busyRuns.map((r) => [r.status, r.error?.reason]), Array(4).fill(['failed', 'rate_limited']))

    // 복제 — 사본의 설정 · 닻은 복제한 사람의 것
    const bob = await joinAs(asWorkspaceId(s.ws), await createUser('복제한 사람'), 'owner')
    const copy = unwrap(await duplicateDatabase(bob.ctx, s.db, { content: false }))
    const copied = (await query<{ id: string; config: { ai_autofill?: { set_by?: string; trigger?: string } } }>(
      `SELECT p.id, p.config FROM property p JOIN data_source ds ON ds.id = p.data_source_id WHERE ds.owner_database_id = $1 AND p.name = 'AI 요약'`, [copy.id]))[0]!
    assert.deepEqual([copied.config.ai_autofill?.set_by, copied.config.ai_autofill?.trigger], [bob.userId, 'create'])
    assert.deepEqual([(await anchorOf(copied.id))?.created_by, (await anchorOf(copied.id))?.enabled], [bob.userId, true], '★ 사본의 자동 실행은 복제한 사람으로')

    // 위임의 AI 판정 — 자동 채우기의 위임은 autofill 만 · DB automation 의 위임은 아니다
    const delegated = (kind: string) => ({ ...s.owner.ctx, delegation: { automationId: randomUUID(), kind } }) as SessionContext
    assert.equal(canCallAi(delegated('ai_autofill'), 'autofill'), true)
    assert.equal(canCallAi(delegated('ai_autofill'), 'ask'), false)
    assert.equal(canCallAi(delegated('db_automation'), 'autofill'), false)
    assert.equal(canCallAi({ ...s.owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext, 'autofill'), false)
  })

  test('⑧ 속성 PATCH(config 통째)는 ai_autofill 을 넣거나 지우지 못한다 — 설정 · 닻은 setAutofill 만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const stranger = randomUUID()
    // 설정이 없는 속성에 PATCH 로 자동 트리거를 몰래 넣는다 — 다른 키는 들어가고 ai_autofill 은 들어가지 않는다
    okr(await updateProperty(s.owner.ctx, s.ds, s.memo, { config: { keep: 1, ai_autofill: { kind: 'summary', trigger: 'edit', set_by: stranger } } }))
    const memo = (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE id = $1`, [s.memo]))[0]!.config
    assert.deepEqual(memo, { keep: 1 })
    // 켠 설정은 PATCH 로 지워지지 않는다(다른 키만 바뀐다)
    okr(await turnOn(s, 'edit'))
    okr(await updateProperty(s.owner.ctx, s.ds, s.ai, { config: { other: 2 } }))
    const ai = (await query<{ config: { other?: number; ai_autofill?: { trigger?: string; set_by?: string } } }>(`SELECT config FROM property WHERE id = $1`, [s.ai]))[0]!.config
    assert.deepEqual([ai.other, ai.ai_autofill?.trigger, ai.ai_autofill?.set_by], [2, 'edit', s.owner.userId])
  })
})
