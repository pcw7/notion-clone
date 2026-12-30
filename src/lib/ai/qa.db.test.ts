/**
 * AI Q&A — 범위(팀스페이스 · 페이지 + 하위 · @) · 답하는 순간의 권한 · 피드백 · 입구의 게이트 (QA-1 · F-10-06 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 QA-0] ② ③ ⑤ ⑥ ⑦
 *
 *   ① 팀스페이스 범위 — 범위 밖의 같은 낱말 페이지는 출처가 아니고(더 새것이 여럿이어도) 범위 안의 것은 작은 LIMIT 에 밀려나지 않는다 ·
 *      멤버가 아니면 404 · 요금제가 허락하지 않으면 403 plan_required(둘 다 공급자를 부르지 않고 셈에서 빠진다)
 *   ② 페이지 범위 — 그 페이지가 [1] · 하위(손자까지)만 · 부모 · 형제 · 다른 페이지는 같은 낱말이어도 아니다
 *   ③ 볼 수 없는 페이지 — 범위 안이어도 · @ 로 골라도 출처 · 공급자의 글에 없다(말없이 빠진다) · 볼 수 있는 @ 는 범위 밖이어도 실린다 ·
 *      질문이 @ 를 남기고 다시 열면 못 보는 것은 제목 없이
 *   ④ 같은 대화의 두 질문 사이에 권한을 빼면 — 둘째 답의 출처에서 빠진다(캐시하지 않는다) · 첫 답의 칩은 "볼 수 없음"
 *   ⑤ 피드백 — 한 사람에 하나(👍 → 👎 → 지우기) · 그 사람의 대화의 답만(남의 것 · 질문 · 없는 것은 404) · 모양 · 게스트 403
 *   ⑥ 게스트 · 꺼진 워크스페이스 — 입구(`aiEntryFor`)가 ready 가 아니다(검색 창에 줄이 없다) · API 는 403
 *
 * 반사실(HANDOFF 에 적는다): 범위 필터를 검색에 넘기지 않으면 ①② · 찾은 뒤에 거르면(작은 LIMIT) ② · @ 를 권한 없이 읽으면 ③ 이 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { asBlockId } from '../ids.ts'
import { isFileSource } from './chat-shared.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { addTeamspaceMember, createTeamspace } from '../workspace/teamspace.ts'
import { aiChatResponse } from './chat-http.ts'
import { getChatSession, setChatFeedback } from './chat-store.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
import { aiEntryFor, setAiEnabled } from './usage.ts'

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

const farDay = (): Promise<Date> => freshAiDay()

const call = async (who: Actor, body: unknown) => {
  const now = await farDay()
  return aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })
}

async function events(res: Response): Promise<SseEvent[]> {
  const parser = createSseParser()
  return [...parser.push(await res.text()), ...parser.end()]
}
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
/** 공급자가 마지막으로 받은 글 전부. */
const sentText = () => (fake.requests.at(-1)!.body.messages as { content: string }[]).map((m) => m.content).join('\n')

type Done = { sources: { n: number; pageId: string; title: string; cited: boolean }[] }
/** 한 턴을 묻고 끝까지 읽는다 — 200 이어야 한다. */
async function ask(who: Actor, body: Record<string, unknown>): Promise<{ sessionId: string; done: Done; ids: string[] }> {
  const res = await call(who, body)
  assert.equal(res.status, 200, await res.clone().text())
  const es = await events(res)
  const done = dataOf(es, 'done') as Done | null
  assert.ok(done !== null, JSON.stringify(es))
  return { sessionId: (dataOf(es, 'session') as { sessionId: string }).sessionId, done, ids: done.sources.map((s) => s.pageId) }
}

const b = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

/** 페이지 하나 — 자리(워크스페이스 최상위 · 팀스페이스 · 부모 아래 · 개인) · 본문(검색 색인도 함께 쓴다). */
async function pageWith(who: Actor, title: string, lines: string[], at: { teamspaceId?: string; parentPageId?: string; privateTop?: boolean } = {}): Promise<string> {
  const id = (await createPage(who.ctx, { ...at, parentPageId: at.parentPageId === undefined ? undefined : asBlockId(at.parentPageId), title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks: lines.map(b) })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

/** 그 페이지를 소유자만 보게 한다 — 상속을 끊고(하위 페이지면) 모두의 권한을 뺀다. */
async function ownerOnly(owner: Actor, pageId: string): Promise<void> {
  const stopped = await stopInheriting(owner.ctx, pageId)
  assert.ok(stopped.ok, JSON.stringify(stopped))
  assert.ok((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok)
  const revoked = await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })
  assert.ok(revoked.ok, JSON.stringify(revoked))
}

/** AI 를 켠 Plus 워크스페이스 · 소유자가 만든 팀스페이스(멤버 한 사람이 든다) · 팀스페이스 밖의 멤버 한 사람. */
async function qaWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setWorkspacePlan(fx.workspaceId, 'plus')).ok)
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('Q&A 멤버'), 'member')
  const outsider = await joinAs(fx.workspaceId, await createUser('팀 밖의 멤버'), 'member')
  const made = await createTeamspace(fx.owner.ctx, { name: 'Q&A 팀' })
  assert.ok(made.ok)
  const teamId = made.value.id
  assert.ok((await addTeamspaceMember(fx.owner.ctx, teamId, { type: 'user', id: member.userId })).ok)
  return { ws: fx.workspaceId, owner: fx.owner, member, outsider, teamId }
}

const countedUsage = async (ws: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND status <> 'failed'`, [ws]))[0]!.n

describe('① · ② 범위 — SQL 안에서 거른다', () => {
  test('★ 팀스페이스 범위 — 범위 밖의 같은 낱말은 출처가 아니다(더 새것이 여섯이어도) · 범위 안의 것은 밀려나지 않는다 · 멤버가 아니면 404 · Free 면 403', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, outsider, teamId } = await qaWorkspace()
    const inside = await pageWith(owner, '키위 출시 계획', ['키위 출시는 금요일'], { teamspaceId: teamId })
    // 범위 밖 — 같은 낱말 · 더 새것 · 작은 LIMIT(넷)을 다 채우는 수
    const outside: string[] = []
    for (let i = 0; i < 6; i += 1) outside.push(await pageWith(owner, `키위 출시 메모 ${i}`, [`키위 출시 이야기 ${i}`]))

    const { done, sessionId } = await ask(member, { message: '[1] 키위 출시는 언제?', scope: { kind: 'teamspace', teamspaceId: teamId } })
    assert.deepEqual(done.sources.map((s) => [s.n, s.pageId, s.cited]), [[1, inside, true]], '범위 안의 것 하나만 · 인용됐다')
    for (const id of outside) assert.ok(!sentText().includes(`키위 출시 메모`), `범위 밖(${id})은 공급자의 글에도 없다`)
    const view = await getChatSession(member.ctx, sessionId)
    assert.deepEqual([view?.scope, view?.scopeTitle], [{ kind: 'teamspace', teamspaceId: teamId }, 'Q&A 팀'], '대화가 범위를 남기고 다시 열면 이름')

    // 워크스페이스 범위면 — 같은 질문에 범위 밖의 것이 온다(필터가 하는 일이 있었다)
    const wide = await ask(member, { message: '키위 출시는 언제?' })
    assert.ok(wide.ids.some((id) => outside.includes(id)), JSON.stringify(wide.ids))

    // 멤버가 아니면 — 없는 팀스페이스와 같다(404) · 공급자를 부르지 않는다 · 셈에서 빠진다
    const counted = await countedUsage(ws)
    const calls = fake.requests.length
    const stranger = await call(outsider, { message: '키위 출시는 언제?', scope: { kind: 'teamspace', teamspaceId: teamId } })
    assert.deepEqual([stranger.status, (await stranger.json()).error], [404, 'not_found'])
    // 요금제 — 검색의 팀스페이스 필터와 같은 권리(Free 는 아니다)
    assert.ok((await setWorkspacePlan(ws, 'free')).ok)
    const free = await call(member, { message: '키위 출시는 언제?', scope: { kind: 'teamspace', teamspaceId: teamId } })
    assert.deepEqual([free.status, (await free.json()).error], [403, 'plan_required'])
    assert.equal(fake.requests.length, calls, '공급자를 부르지 않았다')
    assert.equal(await countedUsage(ws), counted, '셈에서 빠진다(예약은 failed)')
  })

  test('★ 페이지 범위 — 그 페이지가 [1] · 하위(손자까지)만 · 부모 · 형제 · 다른 페이지는 같은 낱말이어도 아니다(더 새것이 여섯이어도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await qaWorkspace()
    const parent = await pageWith(owner, '망고 상위', ['망고 출시 상위 문서'])
    const root = await pageWith(owner, '망고 출시', ['이 페이지가 범위다'], { parentPageId: parent })
    const child = await pageWith(owner, '망고 출시 일정', ['망고 출시는 화요일'], { parentPageId: root })
    const grandchild = await pageWith(owner, '망고 출시 담당', ['망고 출시 담당은 김 대리'], { parentPageId: child })
    const sibling = await pageWith(owner, '망고 출시 형제', ['망고 출시 형제 문서'], { parentPageId: parent })
    const others: string[] = []
    for (let i = 0; i < 6; i += 1) others.push(await pageWith(owner, `망고 출시 다른 ${i}`, [`망고 출시 다른 이야기 ${i}`]))

    const { done } = await ask(member, { message: '망고 출시는 언제?', scope: { kind: 'page', pageId: root } })
    assert.equal(done.sources[0]?.pageId, root, '[1] 은 그 페이지')
    assert.deepEqual(new Set(done.sources.map((s) => s.pageId)), new Set([root, child, grandchild]), JSON.stringify(done.sources.map((s) => s.title)))
    for (const id of [parent, sibling, ...others]) assert.ok(!done.sources.some((s) => s.pageId === id), `범위 밖 ${id}`)
    assert.ok(!sentText().includes('망고 출시 다른') && !sentText().includes('형제 문서') && !sentText().includes('상위 문서'), sentText())
  })
})

describe('③ · ④ 권한 — 답하는 순간에 다시 본다', () => {
  test('★ 볼 수 없는 페이지는 범위 안이어도 · @ 로 골라도 출처가 아니다 · 볼 수 있는 @ 는 범위 밖이어도 실린다 · 다시 열면 못 보는 @ 는 제목 없이', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, teamId } = await qaWorkspace()
    const root = await pageWith(owner, '자두 출시', ['자두 출시 범위'])
    const hidden = await pageWith(owner, '자두 출시 비밀', ['자두 출시 비밀 숫자 4242'], { parentPageId: root })
    await ownerOnly(owner, hidden)
    const secret = await pageWith(owner, '자두 비밀 메모', ['자두 비밀 숫자 5353'], { privateTop: true })
    const open = await pageWith(owner, '자두 공개 메모', ['자두 공개 숫자 777'])

    // 범위 안의 못 보는 하위 페이지 · @ 로 고른 못 보는 개인 페이지 · @ 로 고른 범위 밖의 볼 수 있는 페이지
    const { done, sessionId } = await ask(member, { message: '자두 출시 숫자는?', scope: { kind: 'page', pageId: root }, mentions: [secret, open] })
    assert.deepEqual(done.sources.map((s) => [s.n, s.pageId, s.title]), [[1, root, '자두 출시'], [2, open, '자두 공개 메모']], '범위의 페이지 다음에 볼 수 있는 @ 만')
    assert.ok(!sentText().includes('숫자 4242') && !sentText().includes('숫자 5353') && !sentText().includes('자두 비밀') && sentText().includes('자두 공개 숫자 777'), sentText())

    // 질문이 @ 를 남긴다 — 다시 열면 볼 수 있는 것은 제목 · 못 보는 것은 제목 없이
    const view = await getChatSession(member.ctx, sessionId)
    const asked = view?.messages.find((m) => m.role === 'user')
    assert.deepEqual(asked?.mentions, [
      { pageId: secret, title: null, viewable: false },
      { pageId: open, title: '자두 공개 메모', viewable: true },
    ])

    // 팀스페이스 범위에서도 — 범위 밖의 볼 수 있는 @ 는 실린다
    const inTeam = await pageWith(owner, '자두 팀 문서', ['자두 팀 숫자 11'], { teamspaceId: teamId })
    const teamAsk = await ask(member, { message: '자두 숫자?', scope: { kind: 'teamspace', teamspaceId: teamId }, mentions: [open] })
    assert.deepEqual(teamAsk.ids, [open, inTeam], '@ 가 먼저 · 그다음 범위 안의 검색')
  })

  test('★ 같은 대화의 두 질문 사이에 권한을 빼면 둘째 답의 출처에서 빠진다 · 첫 답의 칩은 볼 수 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await qaWorkspace()
    const plan = await pageWith(owner, '복숭아 계획', ['복숭아 출시는 수요일'])
    const first = await ask(member, { message: '복숭아 출시는 언제?' })
    assert.deepEqual(first.ids, [plan])
    await ownerOnly(owner, plan)
    const second = await ask(member, { message: '복숭아 출시는 언제?', sessionId: first.sessionId })
    assert.deepEqual(second.ids, [], '둘째 답의 출처에서 빠졌다')
    assert.ok(!sentText().includes('복숭아 출시는 수요일'), '원문도 싣지 않는다')
    // @ 로 골라도 — 같은 대화에서
    const third = await ask(member, { message: '복숭아?', sessionId: first.sessionId, mentions: [plan] })
    assert.deepEqual(third.ids, [])
    const view = await getChatSession(member.ctx, first.sessionId)
    const answers = view!.messages.filter((m) => m.role === 'assistant')
    assert.deepEqual(answers[0]!.sources.map((s) => [isFileSource(s) ? null : s.pageId, s.viewable]), [[plan, false]], '다시 열면 첫 답의 칩은 볼 수 없음')
  })
})

describe('⑤ 피드백', () => {
  test('★ 한 사람에 하나(👍 → 👎 → 지우기) · 그 사람의 대화의 답만 · 질문 · 남의 것 · 없는 것은 404 · 모양 400 · 게스트 403', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await qaWorkspace()
    await pageWith(owner, '배 계획', ['배 출시는 목요일'])
    const { sessionId } = await ask(member, { message: '배 출시는?' })
    const msgs = (await getChatSession(member.ctx, sessionId))!.messages
    const answer = msgs.find((m) => m.role === 'assistant')!
    const question = msgs.find((m) => m.role === 'user')!
    assert.equal(answer.feedback, null)
    const stored = async () =>
      (await query<{ feedback: string | null; at: boolean }>(`SELECT feedback, feedback_at IS NOT NULL AS at FROM ai_chat_message WHERE id = $1`, [answer.id]))[0]

    assert.deepEqual(await setChatFeedback(member.ctx, answer.id, 'up'), { ok: true, value: 'up' })
    assert.deepEqual(await stored(), { feedback: 'up', at: true })
    assert.deepEqual(await setChatFeedback(member.ctx, answer.id, 'down'), { ok: true, value: 'down' }, '바꾼다')
    assert.equal((await getChatSession(member.ctx, sessionId))!.messages.find((m) => m.id === answer.id)?.feedback, 'down', '다시 열면 보인다')
    assert.deepEqual(await setChatFeedback(member.ctx, answer.id, null), { ok: true, value: null }, '지운다')
    assert.deepEqual(await stored(), { feedback: null, at: false })

    assert.deepEqual(await setChatFeedback(member.ctx, answer.id, 'meh'), { ok: false, reason: 'invalid_input' })
    assert.deepEqual(await setChatFeedback(member.ctx, question.id, 'up'), { ok: false, reason: 'not_found' }, '질문에는 없다')
    assert.deepEqual(await setChatFeedback(owner.ctx, answer.id, 'up'), { ok: false, reason: 'not_found' }, '남의 대화(소유자도)')
    assert.deepEqual(await setChatFeedback(member.ctx, randomUUID(), 'up'), { ok: false, reason: 'not_found' })
    assert.deepEqual(await setChatFeedback(member.ctx, 'x', 'up'), { ok: false, reason: 'not_found' })
    const guest = await joinAs(ws, await createUser('Q&A 게스트'), 'guest')
    assert.deepEqual(await setChatFeedback(guest.ctx, answer.id, 'up'), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await stored(), { feedback: null, at: false }, '거부는 아무것도 바꾸지 않았다')
  })
})

describe('⑥ 게스트 · 꺼진 워크스페이스', () => {
  test('★ 검색 창의 줄은 입구가 ready 일 때만 — 게스트 · 꺼짐 · 공급자 없음은 아니다 · API 는 403(forbidden · ai_disabled)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await qaWorkspace()
    const guest = await joinAs(ws, await createUser('Q&A 게스트'), 'guest')
    assert.equal((await aiEntryFor(member.ctx, config)).state, 'ready', '켠 워크스페이스의 멤버 — 줄이 선다')
    assert.equal((await aiEntryFor(guest.ctx, config)).state, 'forbidden', '게스트 — 줄이 없다')
    assert.equal((await aiEntryFor(member.ctx, null)).state, 'unavailable', '공급자 없음 — 줄이 없다')
    const calls = fake.requests.length
    const asGuest = await call(guest, { message: '아무거나?' })
    assert.deepEqual([asGuest.status, (await asGuest.json()).error], [403, 'forbidden'])
    assert.ok((await setAiEnabled(owner.ctx, false)).ok)
    assert.equal((await aiEntryFor(member.ctx, config)).state, 'disabled', '꺼진 워크스페이스 — 줄이 없다')
    const off = await call(member, { message: '아무거나?' })
    assert.deepEqual([off.status, (await off.json()).error], [403, 'ai_disabled'])
    assert.equal(fake.requests.length, calls, '공급자를 부르지 않았다')
  })
})
