/**
 * AI 채팅 — 출처 여러 개 고르기 (QA-4 · F-10-06 · F-10-17 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [QA-4] · [보강 QA-0] ③ ⑤ · [QA-2] ⑨
 *
 *   ① 고른 페이지 둘 — 각 페이지의 하위에서 찾고(손자까지) 합집합 밖은 같은 낱말이어도 아니다(더 새것이 여섯이어도) · 고른 페이지가 [1] [2]
 *   ② 페이지 + 팀스페이스 — 둘 다의 안에서 찾는다(한 갈래가 다른 갈래를 가리지 않는다) · 팀스페이스가 들면 요금제(Free 403)
 *   ③ 볼 수 없게 된 출처 — 그 턴에서 빠지고(`session` 의 `dropped` · id 만) 나머지는 그대로 답한다 · 그 제목 · 글이 공급자 · 사건 · 다시 열기에
 *      없다 · 대화에는 실제로 쓴 범위(하나 남으면 옛 꼴)
 *   ④ 모두 볼 수 없으면 — 하나짜리 범위처럼 404(대화 · 질문을 쓰지 않는다 · 공급자를 부르지 않는다 · 셈에서 빠진다)
 *   ⑤ 상한 — 요청은 400 · 저장(`startChatTurn`)은 던지고 쓰지 않는다 · DB CHECK 이 열한 개를 거부한다
 *   ⑥ 빈 결과 — 고른 출처 안에서 찾은 것이 없으면 `no_sources`(공급자를 부르지 않는다 · 예약은 failed · 말에 고른 수)
 *
 * 반사실(HANDOFF 에 적는다): 합집합에서 페이지가 있으면 팀스페이스 갈래를 빼면 ② · 턴마다 다시 보지 않고 저장된 출처를 믿으면 ③ 이 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { asBlockId } from '../ids.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { addTeamspaceMember, createTeamspace, removeTeamspaceMember } from '../workspace/teamspace.ts'
import { aiChatResponse } from './chat-http.ts'
import { getChatSession, startChatTurn } from './chat-store.ts'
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

const farDay = (): Promise<Date> => freshAiDay()

const call = async (who: Actor, body: unknown) => {
  const now = await farDay()
  return aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })
}

const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
/** 공급자가 마지막으로 받은 글 전부. */
const sentText = () => (fake.requests.at(-1)!.body.messages as { content: string }[]).map((m) => m.content).join('\n')

type Done = { status: string; sources: { n: number; pageId: string; title: string; cited: boolean }[] }
type Opened = { sessionId: string; dropped?: { pageIds: string[]; teamspaceIds: string[] } }
/** 한 턴을 묻고 끝까지 읽는다 — 200 이어야 한다. 사건의 날 글(`raw`)도 돌려준다(제목이 새는지 본다). */
async function ask(who: Actor, body: Record<string, unknown>): Promise<{ opened: Opened; done: Done; ids: string[]; raw: string; delta: string }> {
  const res = await call(who, body)
  const raw = await res.text()
  assert.equal(res.status, 200, raw)
  const parser = createSseParser()
  const es = [...parser.push(raw), ...parser.end()]
  const done = dataOf(es, 'done') as Done | null
  assert.ok(done !== null, raw)
  const delta = es.filter((e) => e.event === 'delta').map((e) => (JSON.parse(e.data) as { text: string }).text).join('')
  return { opened: dataOf(es, 'session') as Opened, done, ids: done.sources.map((s) => s.pageId), raw, delta }
}

const b = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

/** 페이지 하나 — 자리(워크스페이스 최상위 · 팀스페이스 · 부모 아래) · 본문(검색 색인도 함께 쓴다). */
async function pageWith(who: Actor, title: string, lines: string[], at: { teamspaceId?: string; parentPageId?: string } = {}): Promise<string> {
  const id = (await createPage(who.ctx, { ...at, parentPageId: at.parentPageId === undefined ? undefined : asBlockId(at.parentPageId), title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks: lines.map(b) })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

/** 그 페이지를 소유자만 보게 한다 — 상속을 끊고 모두의 권한을 뺀다(하위도 따라간다). */
async function ownerOnly(owner: Actor, pageId: string): Promise<void> {
  const stopped = await stopInheriting(owner.ctx, pageId)
  assert.ok(stopped.ok, JSON.stringify(stopped))
  assert.ok((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok)
  const revoked = await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })
  assert.ok(revoked.ok, JSON.stringify(revoked))
}

/** AI 를 켠 Plus 워크스페이스 · 소유자가 만든 팀스페이스(멤버 한 사람이 든다). */
async function qaWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setWorkspacePlan(fx.workspaceId, 'plus')).ok)
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('출처 멤버'), 'member')
  const made = await createTeamspace(fx.owner.ctx, { name: '출처 팀' })
  assert.ok(made.ok)
  const teamId = made.value.id
  assert.ok((await addTeamspaceMember(fx.owner.ctx, teamId, { type: 'user', id: member.userId })).ok)
  return { ws: fx.workspaceId, owner: fx.owner, member, teamId }
}

const countedUsage = async (ws: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND status <> 'failed'`, [ws]))[0]!.n
const sessionsOf = async (who: Actor) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2`, [who.ctx.workspaceId, who.userId]))[0]!.n
const storedScope = async (sessionId: string) => (await query<{ scope: unknown }>(`SELECT scope FROM ai_chat_session WHERE id = $1`, [sessionId]))[0]?.scope

describe('① · ② 합집합 — SQL 안에서 거른다', () => {
  test('★ 고른 페이지 둘 — 각 하위(손자까지)에서 찾는다 · 합집합 밖은 같은 낱말이어도(더 새것이 여섯이어도) 아니다 · 고른 페이지가 [1] [2]', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await qaWorkspace()
    const a = await pageWith(owner, '사과 묶음 가', ['가 묶음의 머리 글'])
    const a1 = await pageWith(owner, '사과 일정', ['사과 출시는 월요일'], { parentPageId: a })
    const a2 = await pageWith(owner, '사과 일정 세부', ['사과 출시 리허설은 일요일'], { parentPageId: a1 })
    const bb = await pageWith(owner, '사과 묶음 나', ['나 묶음의 머리 글'])
    const b1 = await pageWith(owner, '사과 담당', ['사과 출시 담당은 박 대리'], { parentPageId: bb })
    const outside: string[] = []
    for (let i = 0; i < 6; i += 1) outside.push(await pageWith(owner, `사과 출시 바깥 ${i}`, [`사과 출시 바깥 이야기 ${i}`]))

    const { done, opened, ids } = await ask(member, { message: '[1][2][3] 사과 출시는 언제?', scope: { kind: 'sources', pageIds: [a, bb], teamspaceIds: [] } })
    assert.deepEqual(done.sources.slice(0, 2).map((s) => [s.n, s.pageId]), [[1, a], [2, bb]], '고른 페이지가 고른 차례로 머리')
    assert.deepEqual(new Set(ids), new Set([a, bb, a1, a2, b1]), JSON.stringify(done.sources.map((s) => s.title)))
    for (const id of outside) assert.ok(!ids.includes(id), `합집합 밖 ${id}`)
    assert.ok(!sentText().includes('바깥 이야기'), '합집합 밖은 공급자의 글에도 없다')
    assert.ok(sentText().includes('The first numbered entries, one per page, are the pages the user selected'), '출처 여러 개의 머리말')
    assert.equal(opened.dropped, undefined, '뺀 것이 없으면 칸이 없다')
    assert.deepEqual(await storedScope(opened.sessionId), { kind: 'sources', pageIds: [a, bb], teamspaceIds: [] }, '대화가 범위를 남긴다')
    const view = await getChatSession(member.ctx, opened.sessionId)
    assert.deepEqual(
      view?.scopeItems,
      [
        { kind: 'page', id: a, title: '사과 묶음 가', viewable: true },
        { kind: 'page', id: bb, title: '사과 묶음 나', viewable: true },
      ],
      '다시 열면 고른 것마다 제목',
    )
  })

  test('★ 페이지 + 팀스페이스 — 둘 다의 안에서 찾는다(한 갈래가 다른 갈래를 가리지 않는다) · 밖은 아니다 · 팀스페이스가 들면 Free 는 403', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, teamId } = await qaWorkspace()
    const a = await pageWith(owner, '포도 묶음', ['포도 묶음의 머리 글'])
    const a1 = await pageWith(owner, '포도 일정', ['포도 출시는 화요일'], { parentPageId: a })
    const inTeam = await pageWith(owner, '포도 팀 메모', ['포도 출시 팀 담당은 이 대리'], { teamspaceId: teamId })
    const outside: string[] = []
    for (let i = 0; i < 6; i += 1) outside.push(await pageWith(owner, `포도 출시 바깥 ${i}`, [`포도 출시 바깥 이야기 ${i}`]))

    const scope = { kind: 'sources', pageIds: [a], teamspaceIds: [teamId] }
    const { ids, opened } = await ask(member, { message: '포도 출시는 언제?', scope })
    assert.ok(ids.includes(a1), `페이지 갈래의 하위: ${JSON.stringify(ids)}`)
    assert.ok(ids.includes(inTeam), `팀스페이스 갈래: ${JSON.stringify(ids)}`)
    for (const id of outside) assert.ok(!ids.includes(id), `합집합 밖 ${id}`)
    assert.deepEqual(await storedScope(opened.sessionId), scope)

    const counted = await countedUsage(ws)
    const calls = fake.requests.length
    assert.ok((await setWorkspacePlan(ws, 'free')).ok)
    const free = await call(member, { message: '포도 출시는 언제?', scope })
    assert.deepEqual([free.status, (await free.json()).error], [403, 'plan_required'], '팀스페이스가 들면 검색의 팀스페이스 필터와 같은 권리')
    // 페이지만 고른 출처 여러 개는 요금제와 상관없다(페이지 범위와 같다)
    const pagesOnly = await ask(member, { message: '포도 출시는 언제?', scope: { kind: 'sources', pageIds: [a, a1], teamspaceIds: [] } })
    assert.ok(pagesOnly.ids.includes(a1))
    assert.equal(fake.requests.length, calls + 1, '403 은 공급자를 부르지 않았다')
    assert.equal(await countedUsage(ws), counted + 1, '403 은 셈에서 빠진다')
  })
})

describe('③ · ④ 턴마다 다시 본다', () => {
  test('★ 볼 수 없게 된 페이지 · 떠난 팀스페이스는 그 턴에서 빠진다(id 만 알린다) · 나머지는 그대로 · 제목 · 글이 새지 않는다 · 대화에는 쓴 범위', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, teamId } = await qaWorkspace()
    const a = await pageWith(owner, '자몽 묶음', ['자몽 묶음의 머리 글'])
    const a1 = await pageWith(owner, '자몽 일정', ['자몽 출시는 금요일'], { parentPageId: a })
    const hidden = await pageWith(owner, '자몽 비밀 계획', ['자몽 비밀 숫자 9191'])
    const hiddenChild = await pageWith(owner, '자몽 비밀 하위', ['자몽 출시 비밀 하위 4747'], { parentPageId: hidden })
    const inTeam = await pageWith(owner, '자몽 팀 메모', ['자몽 출시 팀 숫자 6363'], { teamspaceId: teamId })
    const scope = { kind: 'sources', pageIds: [a, hidden], teamspaceIds: [teamId] }

    const first = await ask(member, { message: '자몽 출시는 언제?', scope })
    assert.ok(first.ids.includes(hidden) && first.ids.includes(hiddenChild) && first.ids.includes(inTeam), JSON.stringify(first.ids))
    const sessionId = first.opened.sessionId

    // 그 페이지를 소유자만 보게 하고(하위도 따라간다) · 멤버를 팀스페이스에서 뺀다
    await ownerOnly(owner, hidden)
    assert.ok((await removeTeamspaceMember(owner.ctx, teamId, { type: 'user', id: member.userId })).ok)

    // 다시 열면 — 못 보는 것은 제목 · 이름 없이
    const reopened = await getChatSession(member.ctx, sessionId)
    assert.deepEqual(reopened?.scopeItems, [
      { kind: 'page', id: a, title: '자몽 묶음', viewable: true },
      { kind: 'page', id: hidden, title: null, viewable: false },
      { kind: 'teamspace', id: teamId, title: null, viewable: false },
    ])

    // 화면이 같은 범위를 다시 보내도 — 그 턴에서 빠진다 · 나머지로 답한다
    const second = await ask(member, { message: '자몽 출시는 언제?', sessionId, scope })
    assert.deepEqual(second.opened.dropped, { pageIds: [hidden], teamspaceIds: [teamId] }, '뺀 것은 보낸 id 뿐')
    assert.deepEqual(new Set(second.ids), new Set([a, a1]), JSON.stringify(second.done.sources.map((s) => s.title)))
    // 숫자는 앞 낱말과 함께 찾는다 — '6363' 같은 16진수 글자만의 표지는 사건 속 UUID 에 우연히 나온다(CI 에서 실제로 떨어졌다)
    for (const leak of ['자몽 비밀', '숫자 9191', '하위 4747', '자몽 팀 메모', '숫자 6363', '출처 팀']) {
      assert.ok(!sentText().includes(leak), `공급자의 글에 ${leak} 가 없다`)
      assert.ok(!second.raw.includes(leak), `사건에 ${leak} 가 없다`)
    }
    assert.equal(second.done.status, 'completed')
    assert.deepEqual(await storedScope(sessionId), { kind: 'page', pageId: a }, '대화에는 실제로 쓴 범위 — 하나 남으면 옛 꼴')
    assert.ok(sentText().includes('[1] is the page the user is asking about'), '하나 남으면 페이지 범위와 같다')
  })

  test('★ 모두 볼 수 없으면 — 하나짜리 범위처럼 404 · 대화 · 질문을 쓰지 않는다 · 공급자를 부르지 않는다 · 셈에서 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, teamId } = await qaWorkspace()
    const hidden = await pageWith(owner, '라임 비밀', ['라임 출시 비밀'])
    await pageWith(owner, '라임 팀 메모', ['라임 출시 팀'], { teamspaceId: teamId })
    await ownerOnly(owner, hidden)
    assert.ok((await removeTeamspaceMember(owner.ctx, teamId, { type: 'user', id: member.userId })).ok)

    const counted = await countedUsage(ws)
    const calls = fake.requests.length
    const sessions = await sessionsOf(member)
    const gone = await call(member, { message: '라임 출시는?', scope: { kind: 'sources', pageIds: [hidden], teamspaceIds: [teamId] } })
    const body = await gone.text()
    assert.deepEqual([gone.status, JSON.parse(body).error], [404, 'not_found'])
    assert.ok(!body.includes('라임'), '거부에 제목이 없다')
    // 하나짜리 범위도 같다
    const single = await call(member, { message: '라임 출시는?', scope: { kind: 'page', pageId: hidden } })
    assert.deepEqual([single.status, (await single.json()).error], [404, 'not_found'])
    assert.equal(await sessionsOf(member), sessions, '대화를 만들지 않았다')
    assert.equal(fake.requests.length, calls, '공급자를 부르지 않았다')
    assert.equal(await countedUsage(ws), counted, '셈에서 빠진다')
  })
})

describe('⑤ · ⑥ 상한 · 빈 결과', () => {
  test('★ 상한 — 열한 개는 요청이 400 · 저장(startChatTurn)은 던지고 쓰지 않는다 · DB CHECK 이 거부한다 · 열 개는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await qaWorkspace()
    const pages: string[] = []
    // 여덟째(고른 것) · 열한째(고르지 않은 것)만 "한라봉" — 머리 넷 밖의 고른 페이지가 찾기로 닿는가 · 합집합 밖은 아닌가
    for (let i = 0; i < 11; i += 1) pages.push(await pageWith(owner, `귤 페이지 ${i}`, [i === 7 || i === 10 ? `한라봉 이야기 ${i}` : `귤 출시 이야기 ${i}`]))
    const sessions = await sessionsOf(member)
    const calls = fake.requests.length

    const over = await call(member, { message: '귤 출시는?', scope: { kind: 'sources', pageIds: pages, teamspaceIds: [] } })
    assert.deepEqual([over.status, (await over.json()).error], [400, 'invalid_input'])
    await assert.rejects(
      startChatTurn(member.ctx, { sessionId: null, question: '귤?', scope: { kind: 'sources', pageIds: pages, teamspaceIds: [] }, model: null }),
      /10개까지/,
    )
    assert.equal(await sessionsOf(member), sessions, '아무것도 쓰지 않았다')
    assert.equal(fake.requests.length, calls)
    await assert.rejects(
      query(`INSERT INTO ai_chat_session (id, workspace_id, user_id, title, scope) VALUES ($1, $2, $3, '귤', $4::jsonb)`, [
        randomUUID(),
        member.ctx.workspaceId,
        member.userId,
        JSON.stringify({ kind: 'sources', pageIds: pages, teamspaceIds: [] }),
      ]),
      (e: { code?: string; constraint?: string }) => e.code === '23514' && e.constraint === 'ck_ai_chat_session_scope',
    )

    // 열 개는 된다 — 머리는 넷(고른 차례) · 나머지는 찾기로 닿는다(그 페이지 자신도 범위다)
    const ten = pages.slice(0, 10)
    const { done, opened } = await ask(member, { message: '한라봉 이야기는?', scope: { kind: 'sources', pageIds: ten, teamspaceIds: [] } })
    assert.deepEqual(done.sources.slice(0, 4).map((s) => s.pageId), ten.slice(0, 4), '머리 넷')
    assert.ok(done.sources.some((s) => s.pageId === ten[7]), `다섯째부터는 찾기로: ${JSON.stringify(done.sources.map((s) => s.title))}`)
    assert.ok(!done.sources.some((s) => s.pageId === pages[10]), '고르지 않은 열한째는 아니다')
    assert.ok(done.sources.length <= 8)
    assert.deepEqual(await storedScope(opened.sessionId), { kind: 'sources', pageIds: ten, teamspaceIds: [] })
  })

  test('★ 빈 결과 — 고른 출처 안에서 찾은 것이 없으면 no_sources · 공급자를 부르지 않는다 · 예약은 failed · 말에 고른 수', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await qaWorkspace()
    const e1 = await pageWith(owner, '빈 묶음 하나', [])
    const e2 = await pageWith(owner, '빈 묶음 둘', [])
    await pageWith(owner, '두리안 일정', ['두리안 출시는 토요일'])
    const counted = await countedUsage(ws)
    const calls = fake.requests.length

    const { done, delta, opened } = await ask(member, { message: '두리안 출시는?', scope: { kind: 'sources', pageIds: [e1, e2], teamspaceIds: [] } })
    assert.equal(done.status, 'no_sources')
    assert.deepEqual(done.sources, [])
    assert.match(delta, /^찾은 페이지가 없습니다\. 고른 출처 2개에서 찾지 못했습니다/)
    assert.equal(fake.requests.length, calls, '공급자를 부르지 않았다')
    assert.equal(await countedUsage(ws), counted, '셈에서 빠진다')
    const ledger = await query<{ status: string }>(
      `SELECT u.status FROM ai_chat_message m JOIN ai_usage u ON u.id = m.usage_id WHERE m.session_id = $1 AND m.role = 'assistant'`,
      [opened.sessionId],
    )
    assert.deepEqual(ledger.map((r) => r.status), ['failed'], '예약은 failed 로 닫혔다')
  })
})
