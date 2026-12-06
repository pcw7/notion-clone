/**
 * AI 조사(줄인 판) — 응답 둘의 게이트 · 단계 사건 · 근거가 없으면 종합하지 않는다 · 권한 · 확장 실패 · 시간 · 경합 (78번 트랙 RS-1 · F-10-10 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 RS-1] · [보강 AI-1] ③ ⑦ · [보강 QA-0]
 *
 *   ① 정상 — 단계 사건이 session → expand → search → write → delta → done · 공급자 둘(확장 · 종합) · 원장 둘(기능 research · 둘 다 completed) · 답은 종합의 응답에 묶인다
 *   ② ★ 남은 몫 1 — 공급자를 하나도 부르지 않고 한도 오류(429) · 셈에 들지 않는다 · 대화도 만들지 않는다 / 보통의 대화(mode 없음)는 그 한 번을 쓴다(기능 chat)
 *   ③ ★ 근거 0 — 종합을 부르지 않는다(응답 하나만 · 예약도 하나) · `write` 단계가 없다 · Q&A 의 "근거 없음"(no_sources)과 같은 답
 *   ④ ★ 권한 — 볼 수 없는 페이지는 확장 질의로도 걸리지 않는다 · 공급자에 간 어느 글에도 없다
 *   ⑤ 확장 실패 — JSON 이 아니다 · 빈 배열 → 원래 질문 하나로 계속한다 · 다섯만 쓴다 · 시간 상한(10초 — 시험은 줄인다) → 원래 질문으로(부른 것으로 센다)
 *   ⑥ 경합 — 확장 중에 몫이 다 차면 두 번째 예약이 거부된다 → 거기서 멈춘다(error 사건 · 부분 보고서 없음 · 종합은 부르지 않는다)
 *   ⑦ 멈추기 — 확장 중에 끊으면 그 단계의 예약은 stopped · 이어서 부르지 않는다
 *   ⑧ 요청 — mode 가 틀리면 400 · 그림 붙인 조사는 거부 · 이어 묻기
 *
 * 반사실(HANDOFF 에 적는다): 시작 전 몫 확인을 빼면 ② · 근거 0 에서도 종합을 부르면 ③ · 검색의 권한 필터를 빼면 ④ 가 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { aiChatResponse, type ChatHttpOptions } from './chat-http.ts'
import { RESEARCH_SYSTEM_PROMPT } from './chat-prompt.ts'
import { chatNoSourcesAnswer, WORKSPACE_SCOPE } from './chat-shared.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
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
  assert.equal(config.baseUrl, fake.baseUrl, '환경이 가짜 공급자를 가리킨다')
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

const call = async (who: Actor, body: unknown, extra: Partial<ChatHttpOptions> = {}, signal: AbortSignal = new AbortController().signal) => {
  const base = await freshAiDay()
  // 부를 때마다 1초씩 간다 — 한 턴의 두 예약이 다른 시각을 받아 원장의 차례가 호출 차례와 같다(같은 먼 날 안)
  let tick = 0
  return aiChatResponse(who.ctx, body, signal, { config, now: () => new Date(base.getTime() + 1000 * tick++), ...extra })
}

async function events(res: Response): Promise<SseEvent[]> {
  const parser = createSseParser()
  return [...parser.push(await res.text()), ...parser.end()]
}
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
const stagesOf = (es: SseEvent[]) => es.filter((e) => e.event === 'stage').map((e) => JSON.parse(e.data) as { stage: string; queries?: string[]; pages?: number })
const systemOf = (r: { body: Record<string, unknown> }) => (r.body.messages as { role: string; content: string }[])[0]!.content
const sentTextOf = (r: { body: Record<string, unknown> }) => (r.body.messages as { content: string }[]).map((m) => m.content).join('\n')

const b = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

async function pageWith(who: Actor, title: string, lines: string[]): Promise<string> {
  const id = (await createPage(who.ctx, { title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks: lines.map(b) })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

async function ownerOnly(owner: Actor, pageId: string): Promise<void> {
  assert.ok((await stopInheriting(owner.ctx, pageId)).ok)
  assert.ok((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok)
  assert.ok((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok)
}

/** AI 를 켠 워크스페이스 · 소유자 · 멤버 하나. */
async function researchWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('조사 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

/** 체험 몫(20)에서 `n` 개를 이미 쓴 것으로 채운다 — 남은 것은 20 - n. */
async function fillTrial(ws: string, userId: string, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at) VALUES ($1, $2, $3, 'chat', 'completed', 'trial', 'fake-model', now(), now())`,
      [randomUUID(), ws, userId],
    )
  }
}

type UsageRow = { id: string; feature: string; status: string }
const usageOf = (ws: string) => query<UsageRow>(`SELECT id, feature, status FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at, id`, [ws])
const counted = async (ws: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND status <> 'failed'`, [ws]))[0]!.n
const messagesOf = (ws: string) =>
  query<{ role: string; status: string | null; content: string; sources: { pageId?: string; cited: boolean }[]; usage_id: string | null }>(
    `SELECT m.role, m.status, m.content, m.sources, m.usage_id FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id WHERE s.workspace_id = $1 ORDER BY m.seq`,
    [ws],
  )
const sessionCount = async (ws: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_chat_session WHERE workspace_id = $1`, [ws]))[0]!.n

const sleep = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(timer), reject(new DOMException('aborted', 'AbortError'))), { once: true })
  })

/** 확장 요청만 가로챈다 — 먼저 `before` 를 돌리고(경합을 만든다) · 늦추고(시간 상한 · 멈추기를 본다) 나서 진짜로 보낸다. */
const interceptExpand =
  (hook: { delayMs?: number; before?: () => Promise<void> }): NonNullable<ChatHttpOptions['fetchImpl']> =>
  async (input, init) => {
    if (typeof init.body === 'string' && init.body.includes('You expand a research question')) {
      await hook.before?.()
      if (hook.delayMs !== undefined) await sleep(hook.delayMs, init.signal)
    }
    return fetch(input, init)
  }

describe('① 정상 — 세 단계 · 응답 둘', () => {
  test('★ 단계 사건이 답 글보다 먼저(expand → search → write) · 공급자 둘 · 원장 둘(research · completed) · 답은 종합의 응답에 묶인다 · 출처 [n]', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    const alpha = await pageWith(owner, '알파 프로젝트', ['알파 프로젝트의 마감은 금요일입니다', '담당자는 김 대리입니다'])
    await pageWith(owner, '식당 메모', ['점심은 국밥'])
    const before = fake.requests.length
    const res = await call(owner, { message: '알파 프로젝트 마감과 담당자 [1]', mode: 'research' })
    assert.equal(res.status, 200)
    const es = await events(res)
    const names = es.map((e) => e.event)
    const firstDelta = names.indexOf('delta')
    assert.deepEqual(names.slice(0, 4), ['session', 'stage', 'stage', 'stage'], JSON.stringify(names))
    assert.ok(firstDelta > 3 && names.at(-1) === 'done', JSON.stringify(names))
    const stages = stagesOf(es)
    assert.deepEqual(stages.map((s) => s.stage), ['expand', 'search', 'write'])
    assert.equal(stages[1]!.queries![0], '알파 프로젝트 마감과 담당자 [1]', '원래 질문이 맨 앞')
    assert.ok(stages[1]!.queries!.length >= 2 && stages[1]!.queries!.length <= 6)
    assert.ok(stages[1]!.queries!.every((q) => [...q].length <= 100))
    assert.equal(stages[2]!.pages, 1, '찾은 페이지 수')

    const sent = fake.requests.slice(before)
    assert.equal(sent.length, 2, '공급자 둘 — 확장 · 종합')
    assert.match(systemOf(sent[0]!), /^You expand a research question/)
    assert.equal(systemOf(sent[1]!), RESEARCH_SYSTEM_PROMPT)
    assert.match(sentTextOf(sent[1]!), /<sources>/)
    assert.ok(sentTextOf(sent[1]!).includes('마감은 금요일'), '근거 글이 종합에 간다')
    assert.ok(!sentTextOf(sent[1]!).includes('국밥'), '관계없는 페이지는 아니다')

    const done = dataOf(es, 'done') as { status: string; sources: { pageId: string; cited: boolean }[]; messageId: string }
    assert.equal(done.status, 'completed')
    assert.equal(done.sources[0]!.pageId, alpha)
    assert.ok(done.sources.some((s) => s.cited), '답이 [1] 을 인용했다')

    const usage = await usageOf(ws)
    assert.deepEqual(usage.map((u) => [u.feature, u.status]), [['research', 'completed'], ['research', 'completed']])
    const msgs = await messagesOf(ws)
    assert.deepEqual(msgs.map((m) => [m.role, m.status]), [['user', null], ['assistant', 'completed']])
    assert.equal(msgs[1]!.usage_id, usage[1]!.id, '답은 종합(둘째)의 응답에 묶인다')
    assert.equal(msgs[1]!.sources[0]!.pageId, alpha)
    assert.equal(await counted(ws), 2)
  })

  test('★ 출처 페이지가 많으면 16까지 저장된다(보통은 8) · 이어 묻기가 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    const ids: string[] = []
    for (let i = 0; i < 12; i += 1) ids.push(await pageWith(owner, `감마 보고 ${i}`, [`감마 이야기 ${i}번 — 요약은 여기`]))
    const res = await call(owner, { message: '감마 보고 요약 [1]', mode: 'research' })
    const es = await events(res)
    const done = dataOf(es, 'done') as { status: string; sources: { pageId: string }[]; sessionId: string }
    assert.equal(done.status, 'completed')
    assert.ok(done.sources.length > 8 && done.sources.length <= 16, `출처 ${done.sources.length}`)
    const stored = await messagesOf(ws)
    assert.equal(stored[1]!.sources.length, done.sources.length)
    // 같은 대화에 이어 묻는다 — 조사도 보통의 대화도
    const next = await call(owner, { message: '감마 보고 한 줄 더', mode: 'research', sessionId: done.sessionId })
    assert.equal(dataOf(await events(next), 'done')!.status, 'completed')
    const chat = await call(owner, { message: '고마워', sessionId: done.sessionId })
    assert.equal(dataOf(await events(chat), 'done')!.status, 'completed')
    // 호출마다 다른 먼 날을 써서 시각 순서는 호출 순서가 아니다 — 기능별 수만 본다
    const features = (await usageOf(ws)).map((u) => u.feature).sort()
    assert.deepEqual(features, ['chat', 'research', 'research', 'research', 'research'])
  })
})

describe('② 시작 전에 막는다 — 응답 둘이 안 되면 공급자를 부르지 않는다', () => {
  test('★ 남은 몫 1 — 한도 오류(429) · 공급자 0 · 셈에 들지 않는다 · 대화도 만들지 않는다 / mode 없는 대화는 그 한 번을 쓴다(기능 chat)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '알파 프로젝트', ['알파 프로젝트의 마감은 금요일입니다'])
    await fillTrial(ws, owner.userId, 19)
    const before = fake.requests.length
    const res = await call(owner, { message: '알파 마감 [1]', mode: 'research' })
    assert.equal(res.status, 429)
    const body = (await res.json()) as { error: string; limit: string }
    assert.equal(body.error, 'ai_limit_reached')
    assert.equal(body.limit, 'trial')
    assert.equal(fake.requests.length, before, '공급자를 하나도 부르지 않았다')
    assert.equal(await counted(ws), 19, '셈에 들지 않는다')
    assert.equal(await sessionCount(ws), 0, '대화 · 질문도 적지 않았다')
    const failed = (await usageOf(ws)).filter((u) => u.feature === 'research')
    assert.deepEqual(failed.map((u) => u.status), ['failed'], '첫 예약은 failed 로 닫혔다')

    // 보통의 대화는 남은 한 번을 쓴다
    const chat = await call(owner, { message: '알파 마감 [1]' })
    assert.equal(chat.status, 200)
    assert.equal(dataOf(await events(chat), 'done')!.status, 'completed')
    assert.equal(fake.requests.length, before + 1)
    assert.equal(await counted(ws), 20)
    const rows = await usageOf(ws)
    assert.equal(rows.filter((u) => u.feature === 'chat').length, 20, '채워 둔 19 + 이 대화 하나(기능 chat)')
    assert.deepEqual(rows.filter((u) => u.feature === 'research').map((u) => u.status), ['failed'], '조사는 failed 한 줄뿐')
    // 이제 0 — 조사도 대화도 거부
    assert.equal((await call(owner, { message: '또 [1]', mode: 'research' })).status, 429)
  })

  test('남은 몫이 둘이면 된다(경계) · 몫이 없으면(0) 처음부터 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '알파 프로젝트', ['알파 프로젝트의 마감은 금요일입니다'])
    await fillTrial(ws, owner.userId, 18)
    const res = await call(owner, { message: '알파 마감 [1]', mode: 'research' })
    assert.equal(res.status, 200)
    assert.equal(dataOf(await events(res), 'done')!.status, 'completed')
    assert.equal(await counted(ws), 20)
    const refused = await call(owner, { message: '알파 마감 [1]', mode: 'research' })
    assert.equal(refused.status, 429)
  })
})

describe('③ 근거가 없으면 종합하지 않는다', () => {
  test('★ 근거 0 — 종합을 부르지 않는다(공급자 하나 · 셈 하나) · write 단계 없음 · Q&A 의 "근거 없음"과 같은 답', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '식당 메모', ['점심은 국밥'])
    const before = fake.requests.length
    const res = await call(owner, { message: '쿼카쿼카 제로제로', mode: 'research' })
    assert.equal(res.status, 200)
    const es = await events(res)
    assert.deepEqual(stagesOf(es).map((s) => s.stage), ['expand', 'search'], 'write 가 없다')
    const sent = fake.requests.slice(before)
    assert.equal(sent.length, 1, '확장 하나뿐 — 종합을 부르지 않았다')
    assert.match(systemOf(sent[0]!), /^You expand a research question/)
    const done = dataOf(es, 'done') as { status: string; sources: unknown[]; model: string | null }
    assert.equal(done.status, 'no_sources')
    assert.deepEqual(done.sources, [])
    assert.equal(done.model, null)
    assert.equal(dataOf(es, 'delta')!.text, chatNoSourcesAnswer(WORKSPACE_SCOPE), '워크스페이스 범위의 Q&A 와 같은 글')
    assert.equal(await counted(ws), 1, '응답 하나만 썼다')
    const usage = await usageOf(ws)
    assert.deepEqual(usage.map((u) => [u.feature, u.status]), [['research', 'completed']], '예약도 하나')
    const msgs = await messagesOf(ws)
    assert.deepEqual(msgs.map((m) => [m.role, m.status]), [['user', null], ['assistant', 'no_sources']])
    assert.equal(msgs[1]!.usage_id, usage[0]!.id, '답은 확장의 응답에 묶인다')
    assert.deepEqual(msgs[1]!.sources, [])
  })
})

describe('④ 권한 — 같은 권한 · 같은 범위', () => {
  test('★ 볼 수 없는 페이지는 확장 질의로도 걸리지 않는다 · 공급자에 간 글 어디에도 없다 · 볼 수 있는 것은 걸린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await researchWorkspace()
    const open = await pageWith(owner, '델타 공개 계획', ['델타 공개 일정은 다음 달입니다'])
    const secret = await pageWith(owner, '델타 비밀 인사', ['델타 인사 비밀 보너스 SECRET-DELTA-9'])
    await ownerOnly(owner, secret)
    const before = fake.requests.length
    // 멤버가 묻는다 — 낱말 하나 하나가 확장 질의(가짜 서버)로 간다
    const res = await call(member, { message: '델타 인사 비밀 보너스 공개 일정 [1]', mode: 'research' })
    assert.equal(res.status, 200)
    const es = await events(res)
    const done = dataOf(es, 'done') as { status: string; sources: { pageId: string }[] }
    assert.equal(done.status, 'completed')
    assert.deepEqual([...new Set(done.sources.map((s) => s.pageId))], [open])
    for (const r of fake.requests.slice(before)) {
      assert.ok(!sentTextOf(r).includes('SECRET-DELTA-9'), '비밀 글이 공급자에 가지 않았다')
    }
    assert.ok(stagesOf(es)[1]!.queries!.some((q) => q === '비밀' || q === '인사'), '확장 질의에 비밀 페이지의 낱말이 있었다')
    // 소유자는 둘 다 본다
    const ownerRes = await call(owner, { message: '델타 인사 비밀 보너스 공개 일정 [1]', mode: 'research' })
    const ownerDone = dataOf(await events(ownerRes), 'done') as { sources: { pageId: string }[] }
    assert.deepEqual([...new Set(ownerDone.sources.map((s) => s.pageId))].sort(), [open, secret].sort())
    assert.equal(await counted(ws), 4)
  })
})

describe('⑤ 확장이 실패해도 조사는 이어진다', () => {
  test('★ JSON 이 아니다([bad]) · 빈 배열([none]) → 원래 질문 하나로 계속한다(종합까지 간다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '엡실론 계획', ['엡실론 계획의 목표는 성장입니다'])
    for (const mark of ['[bad]', '[none]']) {
      const res = await call(owner, { message: `엡실론 계획 목표 ${mark} [1]`, mode: 'research' })
      assert.equal(res.status, 200)
      const es = await events(res)
      const stages = stagesOf(es)
      assert.deepEqual(stages.map((s) => s.stage), ['expand', 'search', 'write'], mark)
      assert.equal(stages[1]!.queries!.length, 1, `${mark} — 원래 질문 하나`)
      assert.equal(dataOf(es, 'done')!.status, 'completed', mark)
    }
    assert.deepEqual((await usageOf(ws)).map((u) => u.status), ['completed', 'completed', 'completed', 'completed'])
  })

  test('확장 질의는 다섯까지만([many]) · 울타리 · 앞뒤 글([fence])도 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await researchWorkspace()
    await pageWith(owner, '제타 계획', ['제타 계획의 목표는 안정입니다'])
    const many = stagesOf(await events(await call(owner, { message: '제타 계획 목표 [many] [1]', mode: 'research' })))
    assert.equal(many[1]!.queries!.length, 6, '원래 질문 + 다섯')
    const fence = stagesOf(await events(await call(owner, { message: '제타 계획 목표 [fence] [1]', mode: 'research' })))
    assert.ok(fence[1]!.queries!.length >= 3, '울타리 안의 JSON')
  })

  test('★ 확장이 시간 상한을 넘기면 원래 질문 하나로 계속한다 — 부른 것으로 센다(stopped)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '에타 계획', ['에타 계획의 목표는 확장입니다'])
    const started = Date.now()
    const res = await call(owner, { message: '에타 계획 목표 [1]', mode: 'research' }, { research: { expandMs: 150 }, fetchImpl: interceptExpand({ delayMs: 3000 }) })
    assert.equal(res.status, 200)
    const es = await events(res)
    assert.ok(Date.now() - started < 2500, '10초를 기다리지 않았다')
    const stages = stagesOf(es)
    assert.deepEqual(stages.map((s) => s.stage), ['expand', 'search', 'write'])
    assert.equal(stages[1]!.queries!.length, 1)
    assert.equal(dataOf(es, 'done')!.status, 'completed')
    assert.deepEqual((await usageOf(ws)).map((u) => u.status), ['stopped', 'completed'])
  })

  test('전체 시간 상한(30초 — 시험은 0)을 넘기면 그때까지 모은 구절로 간다 · 끝까지 닫힌다(걸려 있지 않다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '세타 계획', ['세타 계획의 목표는 속도입니다'])
    const res = await call(owner, { message: '세타 계획 목표 [1]', mode: 'research' }, { research: { totalMs: 0 } })
    assert.equal(res.status, 200)
    const es = await events(res)
    const status = dataOf(es, 'done')!.status
    assert.ok(status === 'completed' || status === 'no_sources', String(status))
    assert.ok((await usageOf(ws)).every((u) => u.status !== 'reserved'), '열린 예약이 없다')
  })
})

describe('⑥ 경합 · ⑦ 멈추기', () => {
  test('★ 확장 중에 몫이 다 차면 두 번째 예약이 거부된다 — 거기서 멈춘다(error 사건 · 종합 없음 · 부분 보고서 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await researchWorkspace()
    await pageWith(owner, '이오타 계획', ['이오타 계획의 목표는 경합입니다'])
    await fillTrial(ws, owner.userId, 18)
    const before = fake.requests.length
    const res = await call(owner, { message: '이오타 계획 목표 [1]', mode: 'research' }, { fetchImpl: interceptExpand({ before: () => fillTrial(ws, member.userId, 1) }) })
    assert.equal(res.status, 200, '시작 전에는 둘이 되었다')
    const es = await events(res)
    const error = dataOf(es, 'error') as { error: string; limit: string } | null
    assert.ok(error !== null, JSON.stringify(es.map((e) => e.event)))
    assert.equal(error.error, 'ai_limit_reached')
    assert.equal(error.limit, 'trial')
    assert.ok(!es.some((e) => e.event === 'delta' || e.event === 'done'), '글 없음')
    assert.deepEqual(stagesOf(es).map((s) => s.stage), ['expand', 'search'], 'write 에 닿지 않았다')
    assert.equal(fake.requests.length - before, 1, '확장 하나뿐 — 종합을 부르지 않았다')
    const msgs = await messagesOf(ws)
    assert.deepEqual(msgs.map((m) => [m.role, m.status, m.content === '' || m.role === 'user']), [['user', null, true], ['assistant', 'failed', true]])
    assert.equal(await counted(ws), 20, '확장 하나 + 먼저 찬 것 — 이후 청구는 없다')
  })

  test('★ 확장 중에 끊으면 그 단계는 stopped · 이어서 부르지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    await pageWith(owner, '카파 계획', ['카파 계획의 목표는 중단입니다'])
    const before = fake.requests.length
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 200)
    const res = await call(owner, { message: '카파 계획 목표 [1]', mode: 'research' }, { fetchImpl: interceptExpand({ delayMs: 3000 }) }, stop.signal)
    const es = await events(res)
    assert.ok(!es.some((e) => e.event === 'done'))
    assert.equal(fake.requests.length, before, '확장 요청도 보내지 않았다(끊긴 채로)')
    await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual((await usageOf(ws)).map((u) => u.status), ['stopped'])
    const msgs = await messagesOf(ws)
    assert.deepEqual(msgs.map((m) => [m.role, m.status]), [['user', null], ['assistant', 'stopped']])
  })
})

describe('⑧ 요청', () => {
  test('mode 가 틀리면 400 invalid_input(공급자 · 셈 없음) · 범위 밖의 페이지는 404(첫 예약은 failed)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await researchWorkspace()
    const before = fake.requests.length
    const bad = await call(owner, { message: '질문', mode: 'deep' })
    assert.equal(bad.status, 400)
    assert.equal(fake.requests.length, before)
    const gone = await call(owner, { message: '질문', mode: 'research', scope: { kind: 'page', pageId: randomUUID() } })
    assert.equal(gone.status, 404)
    assert.equal(fake.requests.length, before)
    assert.equal(await counted(ws), 0)
    assert.equal(await sessionCount(ws), 0)
  })

  test('페이지 범위 조사 — 그 페이지가 [1] · 볼 수 없는 페이지는 404', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await researchWorkspace()
    const page = await pageWith(owner, '람다 계획', ['람다 계획의 목표는 범위입니다'])
    const res = await call(owner, { message: '람다 목표 [1]', mode: 'research', scope: { kind: 'page', pageId: page } })
    assert.equal(res.status, 200)
    const done = dataOf(await events(res), 'done') as { status: string; sources: { pageId: string }[] }
    assert.equal(done.status, 'completed')
    assert.equal(done.sources[0]!.pageId, page)
    await ownerOnly(owner, page)
    const hidden = await call(member, { message: '람다 목표 [1]', mode: 'research', scope: { kind: 'page', pageId: page } })
    assert.equal(hidden.status, 404)
    assert.equal(await counted(ws), 2, '숨겨진 쪽은 셈에서 빠진다')
  })
})
