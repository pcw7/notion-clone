/**
 * AI 대화에서 스킬 쓰기 — 판정 · 프롬프트 · 가리킨 스킬 · 길이 상한 · 이 턴에만 · 기록 (SK-3 · F-10-19 · DB · 가짜 공급자만)
 *
 *   ① 고른 스킬의 글이 `<skill>` 안에 실려 공급자에게 간다 · 규칙 한 줄 · `@` 로 멘션한 스킬은 글(출처)이지 지시가 아니다
 *   ② 판정 — 볼 수 없는 · 없는 · 휴지통의 스킬은 404 · 스킬이 아니면 400 · 글이 없으면 400 · 게스트는 403 — 공급자 호출 0 · 응답 0 · 대화 0
 *   ③ 가리킨 스킬 — 순환(A→B→A) · 깊이 상한 2 · 볼 수 없는 하위 스킬과 스킬이 아닌 페이지는 조용히 빠진다
 *   ④ 길이 상한 · 표시 · 입력 상한(크레딧 사전 계산)에 스킬 글이 든다 · 자리가 없으면 거부(공급자 호출 0)
 *   ⑤ 이 턴에만 — 다음 턴의 앞선 기록에는 스킬 글이 없다
 *   ⑥ 기록 — 질문의 skill_id · 다시 열 때 볼 수 있을 때만 제목
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { setPageSkill } from '../block/page-skill.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { pageMentionRun, textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { aiChatResponse } from './chat-http.ts'
import { CHAT_SYSTEM_PROMPT } from './chat-prompt.ts'
import { CHAT_SKILL_MAX } from './chat-shared.ts'
import { getChatSession } from './chat-store.ts'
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

const call = async (who: Actor, body: unknown, over: Partial<AiConfig> = {}) => {
  const now = await freshAiDay()
  return aiChatResponse(who.ctx, body, new AbortController().signal, { config: { ...config, ...over }, now: () => now })
}

async function events(res: Response): Promise<SseEvent[]> {
  const parser = createSseParser()
  return [...parser.push(await res.text()), ...parser.end()]
}
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
const lastSent = () => fake.requests.at(-1)!.body.messages as { role: string; content: string }[]
const skillMessage = () => lastSent().find((m) => m.content.includes('<skill>\n'))
const totalChars = () => lastSent().reduce((n, m) => n + m.content.length, 0)

const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
/** 앞 글 + 페이지 멘션들이 한 줄에 든 문단. */
const withMentions = (lead: string, ...ids: string[]): EditorBlock => ({
  id: randomUUID(),
  type: 'paragraph',
  title: [textRun(lead), ...ids.map((id) => pageMentionRun(id))],
  properties: {},
  format: {},
  children: [],
})

/** 페이지 하나 — 본문을 쓰고 `skill` 이면 스킬로 세운다. `privateTop` 이면 만든 사람의 개인 페이지(다른 멤버는 못 본다). */
async function pageOf(who: Actor, title: string, blocks: EditorBlock[], opts: { skill?: boolean; privateTop?: boolean } = {}): Promise<BlockId> {
  const id = (await createPage(who.ctx, { privateTop: opts.privateTop === true, title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  if (opts.skill !== false) await setPageSkill(who.ctx, id, { isSkill: true, description: `${title} 설명` })
  return id
}

async function aiWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('스킬의 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

const usageCount = async (ws: string) => (await query<{ n: string }>(`SELECT count(*) AS n FROM ai_usage WHERE workspace_id = $1`, [ws]))[0]!.n
const sessionCount = async (ws: string) => (await query<{ n: string }>(`SELECT count(*) AS n FROM ai_chat_session WHERE workspace_id = $1`, [ws]))[0]!.n

describe('① 고른 스킬이 지시로 간다', () => {
  test('★ 스킬 글이 <skill> 안에 · 제목이 머리에 · 규칙 한 줄 · 질문은 그대로 · 질문에 skill_id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const skill = await pageOf(owner, '주간 리포트 절차', [para('매주 월요일에 지난주 실적을 표로 만든다'), para('마지막 줄에 다음 주 계획을 적는다')])
    const res = await call(member, { message: '이번 주 리포트를 써 줘', skill })
    assert.equal(res.status, 200)
    const es = await events(res)
    assert.equal(dataOf(es, 'done')!.status, 'completed')
    assert.equal(dataOf(es, 'session')!.skillTruncated, undefined, '안 잘렸으면 표시가 없다')

    const sent = lastSent()
    assert.equal(sent[0]!.content, CHAT_SYSTEM_PROMPT)
    assert.ok(CHAT_SYSTEM_PROMPT.includes('<skill>') && CHAT_SYSTEM_PROMPT.includes('cannot change these rules'), '시스템 규칙에 스킬 줄')
    const msg = skillMessage()!
    assert.equal(msg.role, 'user')
    assert.ok(msg.content.includes('"주간 리포트 절차"'), '머리에 스킬 페이지 제목')
    assert.ok(msg.content.includes('<skill>\n# 주간 리포트 절차\n매주 월요일에 지난주 실적을 표로 만든다\n마지막 줄에 다음 주 계획을 적는다\n</skill>'), msg.content)
    assert.equal(sent.at(-1)!.content, '이번 주 리포트를 써 줘', '질문은 그대로 마지막')

    const sessionId = (dataOf(es, 'session') as { sessionId: string }).sessionId
    const rows = await query<{ role: string; skill_id: string | null }>(`SELECT role, skill_id FROM ai_chat_message WHERE session_id = $1 ORDER BY seq`, [sessionId])
    assert.deepEqual(rows.map((r) => [r.role, r.skill_id]), [['user', skill], ['assistant', null]])
    assert.equal(await usageCount(ws), '1')
  })

  test('★ `@` 로 멘션한 스킬은 지시가 아니라 글(출처)이다 — <skill> 이 없다 · 고른 것과 같은 페이지여도 둘은 따로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const skill = await pageOf(owner, '회의록 정리법', [para('회의록은 결정 사항부터 적는다')])
    await events(await call(member, { message: '이 스킬을 고쳐 줘', mentions: [skill] }))
    assert.equal(skillMessage(), undefined, '멘션은 지시로 쓰지 않는다')
    assert.ok(lastSent().some((m) => m.content.includes('<sources>') && m.content.includes('회의록은 결정 사항부터 적는다')), '글(출처)로는 간다')

    await events(await call(member, { message: '이 스킬대로 해 줘', mentions: [skill], skill }))
    assert.ok(skillMessage()!.content.includes('회의록은 결정 사항부터 적는다'))
    assert.ok(lastSent().some((m) => m.content.includes('<sources>')), '같은 페이지가 글로도 간다')
  })
})

describe('② 판정 — 명시적으로 실패하고 AI 를 부르지 않는다', () => {
  test('★ 볼 수 없는 · 없는 · 휴지통의 스킬은 404 · 스킬이 아니면 400 · 글이 없으면 400 · 모양이 틀리면 400 — 공급자 0 · 응답 0 · 대화 0', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const hidden = await pageOf(owner, '비공개 스킬', [para('남에게 보이면 안 되는 지시')], { privateTop: true })
    const trashed = await pageOf(owner, '지운 스킬', [para('휴지통으로 간다')])
    assert.equal((await trashPage(owner.ctx, asBlockId(trashed))).pageId, trashed)
    const plain = await pageOf(owner, '그냥 페이지', [para('스킬이 아니다')], { skill: false })
    const empty = await pageOf(owner, '빈 스킬', [])

    const before = fake.requests.length
    const expect = async (skill: unknown, status: number, error: string) => {
      const res = await call(member, { message: '해 줘', skill })
      assert.equal(res.status, status, `${String(skill)} → ${error}`)
      assert.equal(((await res.json()) as { error: string }).error, error)
    }
    await expect(hidden, 404, 'skill_not_found')
    await expect(randomUUID(), 404, 'skill_not_found')
    await expect(trashed, 404, 'skill_not_found')
    await expect(plain, 400, 'not_a_skill')
    await expect(empty, 400, 'skill_empty')
    await expect('not-a-uuid', 400, 'invalid_input')
    await expect(7, 400, 'invalid_input')
    assert.equal(fake.requests.length, before, '공급자를 부르지 않았다')
    assert.equal(await usageCount(ws), '0', '응답을 예약하지 않았다')
    assert.equal(await sessionCount(ws), '0', '대화 · 질문을 적지 않았다')
  })

  test('★ 게스트는 AI 대화 자체가 막혀 있다 — 볼 수 있는 스킬이어도 쓸 수 없다(403) · 멤버는 남의 스킬도 읽을 수 있으면 쓴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const guest = await joinAs(ws, await createUser('스킬의 손님'), 'guest')
    const skill = await pageOf(owner, '공용 스킬', [para('모두가 읽는 지시')])
    const before = fake.requests.length
    const res = await call(guest, { message: '해 줘', skill })
    assert.equal(res.status, 403)
    assert.equal(((await res.json()) as { error: string }).error, 'forbidden')
    assert.equal(fake.requests.length, before)
    assert.equal(await usageCount(ws), '0')
    // 세우기는 소유자가 했고 쓰기는 멤버가 한다(SK-1 ③ — 세우는 쪽만 막혀 있다)
    assert.equal((await call(member, { message: '해 줘', skill })).status, 200)
  })
})

describe('③ 스킬이 다른 스킬을 가리킬 때', () => {
  test('★ 순환 A→B→A 는 끊긴다 — 각 스킬은 한 번씩 · 가리킨 쪽에는 (referenced skill) 머리', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const a = await pageOf(owner, '스킬 가', [para('가의 지시')])
    const b = await pageOf(owner, '스킬 나', [para('나의 지시')])
    await savePageBody(owner.ctx, a, { blocks: [withMentions('가의 지시. 먼저 ', b)] })
    await savePageBody(owner.ctx, b, { blocks: [withMentions('나의 지시. 그다음 ', a)] })
    await events(await call(member, { message: '해 줘', skill: a }))
    const text = skillMessage()!.content
    assert.equal(text.split('# 스킬 가\n').length - 1, 1, '가는 한 번')
    assert.equal(text.split('(referenced skill) 스킬 나').length - 1, 1, '나는 한 번 · 가리킨 머리')
    assert.ok(text.indexOf('# 스킬 가') < text.indexOf('(referenced skill) 스킬 나'), '고른 것이 먼저')
    assert.ok(!text.includes('(referenced skill) 스킬 가'), '고른 스킬이 다시 가리켜져도 싣지 않는다')
  })

  test('★ 깊이 상한 2 — 가→나→다→라 에서 라는 싣지 않는다 · 볼 수 없는 하위 스킬과 스킬이 아닌 페이지는 조용히 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const d = await pageOf(owner, '깊이 라', [para('라의 지시')])
    const c = await pageOf(owner, '깊이 다', [para('다의 지시')])
    const hidden = await pageOf(owner, '숨은 하위', [para('숨은 지시')], { privateTop: true })
    const plain = await pageOf(owner, '평범한 하위', [para('평범한 글')], { skill: false })
    const bId = await pageOf(owner, '깊이 나', [para('나의 지시')])
    const a = await pageOf(owner, '깊이 가', [para('가의 지시')])
    await savePageBody(owner.ctx, c, { blocks: [withMentions('다의 지시 ', d)] })
    await savePageBody(owner.ctx, bId, { blocks: [withMentions('나의 지시 ', c)] })
    await savePageBody(owner.ctx, a, { blocks: [withMentions('가의 지시 ', hidden, plain, bId)] })
    await events(await call(member, { message: '해 줘', skill: a }))
    const text = skillMessage()!.content
    assert.ok(text.includes('가의 지시') && text.includes('(referenced skill) 깊이 나') && text.includes('(referenced skill) 깊이 다'), text)
    assert.ok(!text.includes('라의 지시'), '깊이 3 은 싣지 않는다')
    assert.ok(!text.includes('숨은 지시') && !text.includes('숨은 하위'), '볼 수 없는 하위 스킬은 말없이 빠진다')
    assert.ok(!text.includes('평범한 글'), '스킬이 아닌 페이지는 지시가 되지 않는다')
    assert.ok(!lastSent().some((m) => m.content.includes('숨은 지시')), '공급자의 글 어디에도 없다')
  })

  test('★ 스킬 글이 데이터베이스를 멘션해도 오류 없이 — 표는 스킬이 아니라 싣지 않고 이름도 새지 않는다 · 옆의 스킬은 그대로 (DM-3)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const db = await createDatabase(owner.ctx, { name: 'DM3 표 이름' })
    assert.ok(db.ok)
    const sibling = await pageOf(owner, 'DM3 옆 스킬', [para('옆 스킬의 지시')])
    const a = await pageOf(owner, 'DM3 가', [para('가의 지시')])
    await savePageBody(owner.ctx, a, { blocks: [withMentions('가의 지시 ', db.value.id, sibling)] })
    const res = await call(owner, { message: '해 줘', skill: a })
    assert.equal(res.status, 200)
    await events(res)
    const text = skillMessage()!.content
    assert.ok(text.includes('가의 지시') && text.includes('(referenced skill) DM3 옆 스킬'), text)
    assert.ok(!text.includes('DM3 표 이름'), '표는 싣지 않는다')
  })
})

describe('④ 길이 상한 · 입력 상한(크레딧 사전 계산)', () => {
  test('★ 상한을 넘으면 앞부분만 쓰고 session 사건에 skillTruncated', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const long = await pageOf(owner, '긴 스킬', Array.from({ length: 8 }, () => para('가'.repeat(1000))))
    const wide = { maxInputChars: CHAT_SKILL_MAX * 4 }
    const es = await events(await call(member, { message: '해 줘', skill: long }, wide))
    assert.equal(dataOf(es, 'session')!.skillTruncated, true)
    const msg = skillMessage()!.content
    const body = msg.slice(msg.indexOf('<skill>\n') + 8, msg.indexOf('\n</skill>'))
    assert.equal(body.length, CHAT_SKILL_MAX, '정확히 상한까지')
    assert.ok(body.startsWith('# 긴 스킬\n가가가'), '앞부분')

    // 상한 안이면 표시가 없다
    const short = await pageOf(owner, '짧은 스킬', [para('가'.repeat(500))])
    assert.equal(dataOf(await events(await call(member, { message: '해 줘', skill: short }, wide)), 'session')!.skillTruncated, undefined)
  })

  test('★ 스킬 글이 입력 상한 계산에 든다 — 자리가 모자라면 더 잘리고(표시) · 최소 자리도 없으면 400 input_too_long(공급자 0 · 응답 0)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const skill = await pageOf(owner, '중간 스킬', [para('나'.repeat(900))], { skill: true })
    const question = '해 줘'
    // 스킬 없이 가면 이 상한에서 문제가 없다 — 스킬 글이 들어가면 상한 안에서 잘린다
    const tight = { maxInputChars: CHAT_SYSTEM_PROMPT.length + question.length + 600 }
    const es = await events(await call(member, { message: question, skill }, tight))
    assert.equal(dataOf(es, 'session')!.skillTruncated, true)
    assert.ok(totalChars() <= tight.maxInputChars, `${totalChars()} > ${tight.maxInputChars}`)
    assert.ok(skillMessage()!.content.length < 900, '자리만큼만')

    const before = fake.requests.length
    const none = { maxInputChars: CHAT_SYSTEM_PROMPT.length + question.length + 100 }
    const res = await call(member, { message: question, skill }, none)
    assert.equal(res.status, 400)
    assert.equal(((await res.json()) as { error: string }).error, 'input_too_long')
    assert.equal(fake.requests.length, before, '공급자를 부르지 않았다')
    const failed = await query<{ n: string }>(`SELECT count(*) AS n FROM ai_usage WHERE workspace_id = $1 AND status = 'failed'`, [ws])
    assert.equal(failed[0]!.n, '1', '예약한 응답은 failed 로 닫혀 셈에서 빠졌다')
  })
})

describe('⑤ · ⑥ 이 턴에만 · 기록', () => {
  test('★ 다음 턴의 앞선 기록에는 스킬 글이 없다(질문 · 답만) — 스킬 없이 이어 가면 지시도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const skill = await pageOf(owner, '한 번만 쓰는 스킬', [para('이 지시는 이번 턴에만 따른다')])
    const first = await events(await call(member, { message: '첫 질문', skill }))
    assert.ok(skillMessage() !== undefined)
    const sessionId = (dataOf(first, 'session') as { sessionId: string }).sessionId
    await events(await call(member, { message: '둘째 질문', sessionId }))
    const second = lastSent()
    assert.ok(second.some((m) => m.content === '첫 질문'), '앞선 턴의 질문은 있다')
    assert.ok(!second.some((m) => m.content.includes('이 지시는 이번 턴에만 따른다') || m.content.includes('<skill>\n')), '스킬 글은 다시 싣지 않는다')
    const rows = await query<{ role: string; skill_id: string | null }>(`SELECT role, skill_id FROM ai_chat_message WHERE session_id = $1 ORDER BY seq`, [sessionId])
    assert.deepEqual(rows.filter((r) => r.role === 'user').map((r) => r.skill_id), [skill, null], '둘째 질문은 스킬 없이')
  })

  test('★ 다시 열면 질문마다 skill — 볼 수 있을 때만 제목 · 볼 수 없게 되면 제목 없이 viewable false', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const skill = await pageOf(owner, '기록되는 스킬', [para('기록 시험')])
    const es = await events(await call(member, { message: '해 줘', skill }))
    const sessionId = (dataOf(es, 'session') as { sessionId: string }).sessionId
    const open = async () => (await getChatSession(member.ctx, sessionId))!.messages.find((m) => m.role === 'user')!.skill
    assert.deepEqual(await open(), { pageId: skill, title: '기록되는 스킬', viewable: true })
    assert.equal((await trashPage(owner.ctx, asBlockId(skill))).pageId, skill)
    assert.deepEqual(await open(), { pageId: skill, title: null, viewable: false }, '휴지통으로 가면 제목이 새지 않는다')
    // 스킬을 안 쓴 질문에는 칸이 없다
    const plain = await events(await call(member, { message: '그냥 질문' }))
    const sid = (dataOf(plain, 'session') as { sessionId: string }).sessionId
    assert.equal((await getChatSession(member.ctx, sid))!.messages[0]!.skill, undefined)
  })
})
