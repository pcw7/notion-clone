/**
 * AI 자동 채우기 — 설정 · 한 칸 · 격리 · 거부 · 모든 행 (62번 트랙 AF-1 · F-10-05 · F-10-12 · DB · 진짜 공급자를 부르지 않는다)
 *
 *   ① 설정 — 구조를 고칠 수 있는 사람만 켜고 끈다(내용만 고치는 사람 · 게스트는 못 한다) · 텍스트만 · 다른 config 키는 그대로
 *   ② 한 칸 — 셀 쓰기 명령으로(판 · 행위자) · filled_by ai · 행의 aiFilled · 응답 하나(기능 autofill · 그 행) · 실행 기록 · 사람이 고치면 표가 사라진다
 *   ③ 격리 — 넷(요약 · 번역 · 핵심 정보 · 직접 지시)의 프롬프트가 그 행 페이지 하나만 · 다른 행 · 하위 페이지의 본문은 공급자에 닿지 않는다
 *   ④ 거부 — 보기만 하는 사람 403 cannot_edit · 게스트 403 · 꺼짐 403 · 공급자 없음 503 — 예약 · 공급자 없음. 공급자 실패는 failed(세지 않는다) · 칸 그대로
 *   ⑤ 모든 행 — 못 고치는 · 잠긴 · 이미 찬 행은 건너뛰고 센다 · 첫 한도에서 정확한 수로 멈춘다 · 동시 둘 · 멈추면 새 예약이 없다
 *
 * 환경(AI_BASE_URL · AI_API_KEY · AI_MODEL)은 가짜 공급자를 가리킨다 — `.env` 에 진짜 키가 있어도 닿지 않는다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import type { AutofillSettings } from './autofill-config.ts'
import { autofillBulkResponse, autofillCellResponse, AUTOFILL_CONCURRENCY } from './autofill-http.ts'
import { setAutofill } from './autofill.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
import { aiQuotaViewFor, setAiEnabled } from './usage.ts'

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
  }
})

/** 겹치지 않는 먼 UTC 날 — 하루 카운터를 이 시험만 쓴다. */
const farDay = (): Promise<Date> => freshAiDay()

const okr = (r: { readonly ok: boolean }) => assert.ok(r.ok, JSON.stringify(r))

function unwrap<T>(r: { ok: true; value: T } | { ok: false }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

const blk = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
const SUMMARY: AutofillSettings = { kind: 'summary', trigger: 'manual', language: null, sourcePropertyId: null, instruction: null }

type Setup = { ws: string; owner: Actor; db: string; ds: string; title: string; memo: string; ai: string; stage: string; now: Date }

async function setup(): Promise<Setup> {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: `자동 채우기 ${Date.now()}` }))
  const ds = db.dataSourceId
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  unwrap(await addProperty(fx.owner.ctx, ds, { name: 'AI 요약', type: 'rich_text' }))
  unwrap(await addProperty(fx.owner.ctx, ds, { name: '단계', type: 'number' }))
  const props = unwrap(await getSchema(fx.owner.ctx, ds)).properties
  const id = (n: string) => props.find((p) => p.name === n)!.id
  return {
    ws: fx.workspaceId,
    owner: fx.owner,
    db: db.id,
    ds,
    title: props.find((p) => p.type === 'title')!.id,
    memo: id('메모'),
    ai: id('AI 요약'),
    stage: id('단계'),
    now: await farDay(),
  }
}

async function addRow(s: Setup, title: string, extra: { memo?: string; body?: string[]; stage?: number; ai?: string } = {}): Promise<string> {
  const cells = [
    { propertyId: s.title, value: { type: 'title' as const, title: [textRun(title)] } },
    ...(extra.memo === undefined ? [] : [{ propertyId: s.memo, value: { type: 'rich_text' as const, rich_text: [textRun(extra.memo)] } }]),
    ...(extra.stage === undefined ? [] : [{ propertyId: s.stage, value: { type: 'number' as const, number: extra.stage } }]),
    ...(extra.ai === undefined ? [] : [{ propertyId: s.ai, value: { type: 'rich_text' as const, rich_text: [textRun(extra.ai)] } }]),
  ]
  const row = unwrap(await createRow(s.owner.ctx, s.ds, { cells }))
  if (extra.body !== undefined) assert.ok((await savePageBody(s.owner.ctx, asBlockId(row.id), { blocks: extra.body.map(blk) })).ok)
  return row.id
}

const turnOn = async (s: Setup, settings: AutofillSettings = SUMMARY, who: Actor = s.owner) =>
  setAutofill(who.ctx, s.ds, s.ai, { settings }, s.now)

const fillCell = async (s: Setup, who: Actor, rowId: string, options: { config?: AiConfig | null } = {}) => {
  const res = await autofillCellResponse(who.ctx, { rowId, propertyId: s.ai }, new AbortController().signal, {
    config: options.config === undefined ? config : options.config,
    now: () => s.now,
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

const cellOf = async (rowId: string, propertyId: string) =>
  (await query<{ value: { rich_text?: { plain_text: string }[] }; filled_by: string | null }>(
    `SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
    [rowId, propertyId],
  ))[0] ?? null
const textOf = (cell: Awaited<ReturnType<typeof cellOf>>) => (cell?.value.rich_text ?? []).map((r) => r.plain_text).join('')
const usageOf = async (ws: string) =>
  query<{ status: string; feature: string; page_id: string | null }>(`SELECT status, feature, page_id FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at, id`, [ws])
const runsOf = async (ws: string) =>
  query<{ status: string; run_kind: string; property_id: string; trigger_page_id: string | null; actor_id: string; rows_total: number; rows_filled: number; rows_skipped: number; rows_failed: number; error: unknown }>(
    `SELECT status, run_kind, property_id, trigger_page_id, actor_id, rows_total, rows_filled, rows_skipped, rows_failed, error
       FROM automation_run WHERE workspace_id = $1 AND run_kind = 'ai_autofill' ORDER BY started_at, id`,
    [ws],
  )

async function events(res: Response, onEvent?: (e: SseEvent) => void): Promise<SseEvent[]> {
  const parser = createSseParser()
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  const out: SseEvent[] = []
  for (;;) {
    const chunk = await reader.read()
    const got = chunk.done ? [...parser.push(decoder.decode()), ...parser.end()] : parser.push(decoder.decode(chunk.value, { stream: true }))
    for (const e of got) {
      out.push(e)
      onEvent?.(e)
    }
    if (chunk.done) return out
  }
}
const dataOf = (es: readonly SseEvent[], name: string) => es.filter((e) => e.event === name).map((e) => JSON.parse(e.data) as Record<string, unknown>)

/** 공급자 요청을 붙들어 동시에 열린 수를 센다 — 답의 끝(스트림이 닫힌 때)까지가 하나다. */
function trackingFetch(onStart?: () => void) {
  let open = 0
  const stats = { max: 0, calls: 0 }
  const impl = async (input: string, init: RequestInit): Promise<Response> => {
    open += 1
    stats.calls += 1
    stats.max = Math.max(stats.max, open)
    onStart?.()
    let closed = false
    const close = () => {
      if (!closed) {
        closed = true
        open -= 1
      }
    }
    try {
      const res = await fetch(input, init)
      if (res.body === null) {
        close()
        return res
      }
      const reader = res.body.getReader()
      const body = new ReadableStream<Uint8Array>({
        async pull(c) {
          try {
            const r = await reader.read()
            if (r.done) {
              close()
              c.close()
            } else c.enqueue(r.value)
          } catch (e) {
            close()
            c.error(e)
          }
        },
        cancel(reason) {
          close()
          return reader.cancel(reason)
        },
      })
      return new Response(body, { status: res.status, headers: res.headers })
    } catch (e) {
      close()
      throw e
    }
  }
  return { impl, stats }
}

const bulk = async (
  s: Setup,
  who: Actor,
  body: Record<string, unknown>,
  options: { signal?: AbortSignal; fetchImpl?: ReturnType<typeof trackingFetch>['impl']; onEvent?: (e: SseEvent) => void } = {},
) => {
  const res = await autofillBulkResponse(who.ctx, { dataSourceId: s.ds, propertyId: s.ai, ...body }, options.signal ?? new AbortController().signal, {
    config,
    now: () => s.now,
    sleep: async () => true,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  })
  if (res.headers.get('content-type')?.startsWith('application/json')) return { status: res.status, json: (await res.json()) as Record<string, unknown>, es: [] as SseEvent[] }
  return { status: res.status, json: null, es: await events(res, options.onEvent) }
}

describe('AI 자동 채우기 (AF-1)', () => {
  test('① 설정 — 구조를 고치는 사람만 · 텍스트만 · 다른 키는 그대로 · 끄기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const editor = await joinAs(asWs(s), await createUser('내용만 고치는 사람'), 'member')
    const guest = await joinAs(asWs(s), await createUser('손님'), 'guest')
    await closeToEveryone(s)
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: editor.userId }, 'edit_content'))
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: guest.userId }, 'edit'))

    await query(`UPDATE property SET config = '{"keep":1}'::jsonb WHERE id = $1`, [s.ai])
    const on = await turnOn(s, { kind: 'custom', trigger: 'manual', language: null, sourcePropertyId: null, instruction: '한 줄로' })
    assert.ok(on.ok, JSON.stringify(on))
    assert.deepEqual(on.value.autofill, { kind: 'custom', trigger: 'manual', language: null, sourcePropertyId: null, instruction: '한 줄로', setBy: s.owner.userId, setAt: s.now.toISOString() })
    const stored = (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE id = $1`, [s.ai]))[0]!.config
    assert.equal(stored.keep, 1, '다른 키는 그대로')

    assert.deepEqual(await turnOn(s, SUMMARY, editor), { ok: false, reason: 'forbidden' }, '내용만 고치는 사람은 구조를 못 고친다')
    assert.deepEqual(await turnOn(s, SUMMARY, guest), { ok: false, reason: 'forbidden' }, '게스트')
    assert.deepEqual(await setAutofill(s.owner.ctx, s.ds, s.stage, { settings: SUMMARY }), { ok: false, reason: 'invalid_config' }, '숫자 속성의 요약(AF-3 — 숫자는 핵심 정보 · 직접 지시만)')
    assert.deepEqual(await setAutofill(s.owner.ctx, s.ds, s.title, { settings: SUMMARY }), { ok: false, reason: 'invalid_config' }, '제목 속성')
    assert.deepEqual(
      await turnOn(s, { kind: 'translate', trigger: 'manual', language: 'en', sourcePropertyId: s.ai, instruction: null }),
      { ok: false, reason: 'invalid_config' },
      '번역의 원본이 자기',
    )
    assert.deepEqual(await setAutofill(s.owner.ctx, s.ds, s.ai, { settings: { kind: 'custom' } }), { ok: false, reason: 'invalid_config' }, '빈 직접 지시')

    const off = await setAutofill(s.owner.ctx, s.ds, s.ai, { settings: null })
    assert.ok(off.ok && off.value.autofill === null)
    const after = (await query<{ config: Record<string, unknown> }>(`SELECT config FROM property WHERE id = $1`, [s.ai]))[0]!.config
    assert.deepEqual(after, { keep: 1 }, '끄면 그 키만 빠진다')
  })

  test('② 한 칸 — 셀 쓰기 명령 · AI 표 · 응답 하나 · 실행 기록 · 사람이 고치면 표가 사라진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await turnOn(s)).ok)
    const rowId = await addRow(s, '출시 계획', { body: ['결정: 화요일에 낸다'] })
    const before = (await query<{ version: string }>(`SELECT version FROM block WHERE id = $1`, [rowId]))[0]!.version
    const editor = await joinAs(asWs(s), await createUser('편집자'), 'member')

    const res = await fillCell(s, editor, rowId)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const row = res.body.row as { aiFilled?: string[]; properties: Record<string, { rich_text: { plain_text: string }[] }> }
    assert.deepEqual(row.aiFilled, [s.ai])
    assert.equal(row.properties[s.ai]!.rich_text.map((r) => r.plain_text).join(''), '요약: 출시 계획 / 결정: 화요일에 낸다')
    const cell = await cellOf(rowId, s.ai)
    assert.equal(cell?.filled_by, 'ai')
    const meta = (await query<{ version: string; last_edited_by: string }>(`SELECT version, last_edited_by FROM block WHERE id = $1`, [rowId]))[0]!
    assert.ok(BigInt(meta.version) > BigInt(before), '판이 올랐다(셀 쓰기 명령)')
    assert.equal(meta.last_edited_by, editor.userId, '행위자는 누른 사람')
    assert.deepEqual(await usageOf(s.ws), [{ status: 'completed', feature: 'autofill', page_id: rowId }])
    const runs = await runsOf(s.ws)
    assert.equal(runs.length, 1)
    assert.deepEqual(
      { ...runs[0], error: undefined },
      { status: 'success', run_kind: 'ai_autofill', property_id: s.ai, trigger_page_id: rowId, actor_id: editor.userId, rows_total: 1, rows_filled: 1, rows_skipped: 0, rows_failed: 0, error: undefined },
    )

    // 사람이 그 칸을 고치면 그냥 값이다 — 표가 사라진다
    const edited = await updateCells(s.owner.ctx, rowId, { cells: [{ propertyId: s.ai, value: { type: 'rich_text', rich_text: [textRun('손으로 고침')] } }] })
    assert.ok(edited.ok)
    assert.equal(edited.value.aiFilled, undefined)
    assert.equal((await cellOf(rowId, s.ai))?.filled_by, 'user')
    // 다시 누르면 덮어쓴다(수동은 늘)
    assert.equal((await fillCell(s, s.owner, rowId)).status, 200)
    assert.equal(textOf(await cellOf(rowId, s.ai)), '요약: 출시 계획 / 결정: 화요일에 낸다')
  })

  test('③ 격리 — 네 종류의 프롬프트가 그 행 페이지 하나만 싣는다(다른 행 · 하위 페이지의 본문은 공급자에 닿지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const rowId = await addRow(s, '출시 계획', { memo: '고객 A', stage: 3, body: ['결정: 화요일에 낸다'] })
    await addRow(s, '다른행비밀 제목', { memo: '다른행비밀 메모', body: ['다른행비밀 본문'] })
    const child = await createPage(s.owner.ctx, { parentPageId: asBlockId(rowId), title: titleFromPlainText('하위 페이지') })
    assert.ok((await savePageBody(s.owner.ctx, child.id, { blocks: [blk('하위페이지비밀 본문')] })).ok)
    const outside = await createPage(s.owner.ctx, { title: titleFromPlainText('외부페이지비밀') })
    assert.ok((await savePageBody(s.owner.ctx, outside.id, { blocks: [blk('외부페이지비밀 본문')] })).ok)
    const SECRETS = ['다른행비밀', '하위페이지비밀', '외부페이지비밀']

    const cases: { settings: AutofillSettings; kind: string; mustHave: string[]; answer: string }[] = [
      { settings: SUMMARY, kind: 'summary', mustHave: ['Title: 출시 계획', '- 메모: 고객 A', '- 단계: 3', '결정: 화요일에 낸다'], answer: '요약: 출시 계획 / 결정: 화요일에 낸다' },
      { settings: { kind: 'translate', trigger: 'manual', language: 'en', sourcePropertyId: s.memo, instruction: null }, kind: 'translate', mustHave: ['<text>\n고객 A\n</text>'], answer: '[EN] 고객 A' },
      { settings: { kind: 'key_info', trigger: 'manual', language: null, sourcePropertyId: null, instruction: null }, kind: 'key_info', mustHave: ['- 메모: 고객 A'], answer: '핵심: 메모: 고객 A' },
      { settings: { kind: 'custom', trigger: 'manual', language: null, sourcePropertyId: null, instruction: '한 줄로' }, kind: 'custom', mustHave: ['<instruction>\n한 줄로\n</instruction>'], answer: '지시(한 줄로): 출시 계획' },
    ]
    for (const c of cases) {
      assert.ok((await turnOn(s, c.settings)).ok, c.kind)
      const from = fake.requests.length
      const res = await fillCell(s, s.owner, rowId)
      assert.equal(res.status, 200, `${c.kind} ${JSON.stringify(res.body)}`)
      const sent = fake.requests.slice(from)
      assert.equal(sent.length, 1, c.kind)
      const messages = sent[0]!.body.messages as { role: string; content: string }[]
      const all = messages.map((m) => m.content).join('\n')
      assert.match(messages[0]!.content, new RegExp(`^Kind: ${c.kind}$`, 'm'), c.kind)
      for (const want of c.mustHave) assert.ok(messages[1]!.content.includes(want), `${c.kind}: ${want} 없음 — ${messages[1]!.content}`)
      for (const secret of SECRETS) assert.ok(!all.includes(secret), `${c.kind}: ${secret} 이 공급자에 닿았다`)
      assert.ok(!messages[1]!.content.includes('AI 요약:'), `${c.kind}: 대상 칸 자신은 싣지 않는다`)
      assert.equal(textOf(await cellOf(rowId, s.ai)), c.answer, c.kind)
    }
  })

  test('④ 거부 — 보기만 · 게스트 · 꺼짐 · 공급자 없음은 예약 전 · 공급자 실패는 failed(세지 않는다) · 칸 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await turnOn(s)).ok)
    const rowId = await addRow(s, '출시 계획')
    const viewer = await joinAs(asWs(s), await createUser('보기만'), 'member')
    const guest = await joinAs(asWs(s), await createUser('손님'), 'guest')
    await closeToEveryone(s)
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: viewer.userId }, 'view'))
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: guest.userId }, 'edit'))
    const from = fake.requests.length

    assert.deepEqual(await fillCell(s, viewer, rowId), { status: 403, body: { ok: false, error: 'cannot_edit' } })
    assert.deepEqual(await fillCell(s, guest, rowId), { status: 403, body: { ok: false, error: 'forbidden' } })
    assert.deepEqual(await fillCell(s, s.owner, rowId, { config: null }), { status: 503, body: { ok: false, error: 'ai_unavailable' } })
    const other = await addRow(s, '설정 없는 칸')
    const noConfig = await autofillCellResponse(s.owner.ctx, { rowId: other, propertyId: s.memo }, new AbortController().signal, { config, now: () => s.now })
    assert.equal(noConfig.status, 400)
    assert.deepEqual(await noConfig.json(), { ok: false, error: 'not_configured' })
    assert.ok((await setAiEnabled(s.owner.ctx, false)).ok)
    assert.deepEqual(await fillCell(s, s.owner, rowId), { status: 403, body: { ok: false, error: 'ai_disabled' } })
    assert.deepEqual(await usageOf(s.ws), [], '예약이 없다')
    assert.equal(fake.requests.length, from, '공급자를 부르지 않았다')
    assert.equal(await cellOf(rowId, s.ai), null)

    // 공급자 실패 — 예약은 failed(셈에서 빠진다) · 칸은 그대로 · 실행 기록은 실패
    assert.ok((await setAiEnabled(s.owner.ctx, true)).ok)
    const broken = await addRow(s, '고장 [500]')
    const remaining = (await aiQuotaViewFor(s.ws, s.now)).remaining
    const failed = await fillCell(s, s.owner, broken)
    assert.equal(failed.status, 502)
    assert.equal(failed.body.error, 'ai_provider_failed')
    assert.ok(!JSON.stringify(failed.body).includes('sk-live'), '공급자의 말이 새지 않는다')
    assert.deepEqual(await usageOf(s.ws), [{ status: 'failed', feature: 'autofill', page_id: broken }])
    assert.equal((await aiQuotaViewFor(s.ws, s.now)).remaining, remaining, '실패는 세지 않는다')
    assert.equal(await cellOf(broken, s.ai), null, '칸 그대로')
    const runs = await runsOf(s.ws)
    assert.equal(runs.length, 1)
    assert.equal(runs[0]!.status, 'failed')
    assert.deepEqual(runs[0]!.error, { reason: 'provider_error' })
  })

  test('⑤ 모든 행 — 못 고치는 · 잠긴 · 이미 찬 행은 건너뛰고 센다 · 보기만 하는 사람은 예약이 없다 · 빈 칸만을 끄면 덮어쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    assert.ok((await turnOn(s)).ok)
    const a = await addRow(s, '가 행')
    const locked = await addRow(s, '잠긴 행')
    const filled = await addRow(s, '찬 행', { ai: '사람이 쓴 요약' })
    const d = await addRow(s, '라 행')
    assert.ok((await setPageLock(s.owner.ctx, locked, true)).ok)

    const first = await bulk(s, s.owner, {})
    assert.equal(first.status, 200)
    const done = dataOf(first.es, 'done').at(-1)!
    assert.deepEqual(
      { status: done.status, total: done.total, filled: done.filled, skipped: done.skipped, failed: done.failed, remaining: done.remaining },
      { status: 'success', total: 4, filled: 2, skipped: 2, failed: 0, remaining: 0 },
    )
    assert.equal(dataOf(first.es, 'row').length, 2)
    assert.equal(textOf(await cellOf(a, s.ai)), '요약: 가 행')
    assert.equal(textOf(await cellOf(d, s.ai)), '요약: 라 행')
    assert.equal(await cellOf(locked, s.ai), null, '잠긴 행은 그대로')
    assert.equal(textOf(await cellOf(filled, s.ai)), '사람이 쓴 요약', '빈 칸만 — 찬 칸은 그대로')
    const run = (await runsOf(s.ws)).at(-1)!
    assert.deepEqual([run.status, run.rows_total, run.rows_filled, run.rows_skipped, run.rows_failed, run.trigger_page_id], ['success', 4, 2, 2, 0, null])

    // 빈 칸만을 끄면 찬 칸도 다시 쓴다(잠긴 행은 여전히 건너뛴다)
    const all = dataOf((await bulk(s, s.owner, { onlyEmpty: false })).es, 'done').at(-1)!
    assert.deepEqual([all.filled, all.skipped], [3, 1])
    assert.equal(textOf(await cellOf(filled, s.ai)), '요약: 찬 행')

    // 보기만 하는 사람 — 모두 건너뛴다 · 예약 없음
    const viewer = await joinAs(asWs(s), await createUser('보기만'), 'member')
    await closeToEveryone(s)
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: viewer.userId }, 'view'))
    const usageBefore = (await usageOf(s.ws)).length
    const seen = dataOf((await bulk(s, viewer, {})).es, 'done').at(-1)!
    assert.deepEqual([seen.total, seen.filled, seen.skipped], [4, 0, 4])
    assert.equal((await usageOf(s.ws)).length, usageBefore)

    // 설정이 없는 속성 · 모양
    assert.equal((await bulk(s, s.owner, { propertyId: s.memo })).status, 400)
    assert.equal((await bulk(s, s.owner, { onlyEmpty: 'yes' })).status, 400)
  })

  test('⑤ 모든 행 — 첫 한도에서 멈춘다(정확한 수) · 동시 둘 · 멈추면 새 예약이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 한도 — 남은 응답 둘 · 행 다섯 → 둘을 채우고 셋이 남는다
    const s = await setup()
    assert.ok((await turnOn(s)).ok)
    const rows = []
    for (let i = 0; i < 5; i += 1) rows.push(await addRow(s, `행 ${i}`))
    const left = (await aiQuotaViewFor(s.ws, s.now)).remaining
    assert.ok(left !== null && left > 2, `체험 몫이 있어야 한다: ${left}`)
    await query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
       SELECT gen_random_uuid(), $1, $2, 'ask', 'completed', 'trial', 'seed', $3, $3 FROM generate_series(1, $4::int)`,
      [s.ws, s.owner.userId, s.now, left - 2],
    )
    const limited = await bulk(s, s.owner, {})
    const end = dataOf(limited.es, 'done').at(-1)!
    assert.deepEqual(
      { status: end.status, filled: end.filled, remaining: end.remaining, stop: (end.stop as { reason: string; limit: string }).reason, limit: (end.stop as { limit: string }).limit },
      { status: 'partial', filled: 2, remaining: 3, stop: 'limit', limit: 'trial' },
    )
    assert.equal((await usageOf(s.ws)).filter((u) => u.feature === 'autofill').length, 2, '예약은 둘뿐')
    assert.equal(end.remainingResponses, 0)
    const run = (await runsOf(s.ws)).at(-1)!
    assert.equal(run.status, 'partial')
    assert.equal((run.error as { reason: string }).reason, 'limit')

    // 동시 둘 — 여섯 행이어도 공급자 요청은 한꺼번에 둘까지
    const c = await setup()
    assert.ok((await turnOn(c)).ok)
    for (let i = 0; i < 6; i += 1) await addRow(c, `동시 ${i}`)
    const tracked = trackingFetch()
    const busy = dataOf((await bulk(c, c.owner, {}, { fetchImpl: tracked.impl })).es, 'done').at(-1)!
    assert.equal(busy.filled, 6)
    assert.equal(tracked.stats.calls, 6)
    assert.equal(tracked.stats.max, AUTOFILL_CONCURRENCY, `동시에 열린 요청 ${tracked.stats.max}`)

    // 멈추기 — 첫 행이 채워지면 끊는다 → 새 예약이 없다(흐르던 것은 stopped)
    const x = await setup()
    assert.ok((await turnOn(x)).ok)
    for (let i = 0; i < 8; i += 1) await addRow(x, `멈춤 ${i}`)
    const stop = new AbortController()
    const cancelled = await bulk(x, x.owner, {}, { signal: stop.signal, fetchImpl: trackingFetch().impl, onEvent: (e) => e.event === 'row' && stop.abort() })
    const last = dataOf(cancelled.es, 'done').at(-1)!
    assert.equal((last.stop as { reason: string }).reason, 'stopped')
    const usage = (await usageOf(x.ws)).filter((u) => u.feature === 'autofill')
    assert.ok(usage.length <= 1 + AUTOFILL_CONCURRENCY, `멈춘 뒤의 예약: ${usage.length}`)
    assert.ok(usage.filter((u) => u.status === 'completed').length >= 1)
    assert.ok(usage.every((u) => u.status === 'completed' || u.status === 'stopped'), JSON.stringify(usage))
    assert.ok((last.remaining as number) >= 8 - usage.length)
  })
})

/** 표를 모두에게서 닫는다 — 소유자도 "모두" 로 보던 것이라 먼저 소유자에게 전체 권한을 준다. */
async function closeToEveryone(s: Setup): Promise<void> {
  okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: s.owner.userId }, 'full_access'))
  okr(await revokeAccess(s.owner.ctx, s.db, { type: 'workspace_everyone', id: null }))
}

function asWs(s: Setup) {
  return s.ws as Parameters<typeof joinAs>[0]
}
