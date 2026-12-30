/**
 * AI Q&A — 블록 단위 근거 · 더 좁은 블록 규칙 · 빈 결과 · 옛 답 (QA-2 · F-10-06 · F-10-12 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 QA-0] [QA-2] · [보강 AI-1] ④ ⑪ · [보강 SB-0] ⑲ (SY10)
 *
 *   ① 한 페이지의 떨어진 두 구절 — 번호가 따로 · 각자 걸린 줄의 블록 · 인용한 번호만 cited · 저장 · 다시 열어도 블록
 *   ② 더 좁은 블록 규칙 — 볼 수 있는 페이지 안의 동기화 사본은 원본 페이지를 볼 수 없으면 구절에 없다(글 · 블록 id 모두 — 검색 · 페이지 범위 ·
 *      @ 모두) · 볼 수 있는 사람의 구절은 사본 블록(이 페이지의 블록)을 가리킨다
 *   ③ 빈 결과 — 검색에서 물은 것 · 페이지 범위 · 팀스페이스 범위 · 볼 수 없는 @ 만: 공급자를 부르지 않는다 · 예약은 failed · 남은 수 · 하루
 *      카운터가 그대로 · "찾은 페이지가 없습니다" 가 no_sources 로 남는다 · 이어 묻기에 싣지 않는다 · 피드백이 없다
 *   ④ 보통의 채팅(워크스페이스 · @ 없음 · 채팅에서 친 것)은 그대로 — 부르고 일반 지식으로 답한다(셈에 든다)
 *   ⑤ 옛 답(QA-2 전 — 출처에 블록이 없다)은 그대로 열린다 · 그사이 지워진 블록을 가리키는 출처도 그대로(화면은 페이지 머리로 간다)
 *
 * 반사실(HANDOFF 에 적는다): 빈 결과에서 예약을 쓰면(completed) 또는 그래도 부르면 ③ · 동기화 사본의 원본 view 검사를 빼면 ② 가 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { asBlockId } from '../ids.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, fakeAnswer, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { addTeamspaceMember, createTeamspace } from '../workspace/teamspace.ts'
import { aiChatResponse } from './chat-http.ts'
import { chatSourceHref, isFileSource, CHAT_NO_SOURCES_ANSWER } from './chat-shared.ts'
import { getChatSession, setChatFeedback } from './chat-store.ts'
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

/** 겹치지 않는 먼 UTC 날 — 하루 카운터를 이 시험만 쓴다. */
const farDay = (): Promise<Date> => freshAiDay()

const callAt = (who: Actor, body: unknown, now: Date) => aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })

async function events(res: Response): Promise<SseEvent[]> {
  const parser = createSseParser()
  return [...parser.push(await res.text()), ...parser.end()]
}
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
const sentText = () => (fake.requests.at(-1)!.body.messages as { content: string }[]).map((m) => m.content).join('\n')

type Source = { n: number; pageId: string; title: string; cited: boolean; blockId?: string }
type Done = { status: string; sources: Source[] }
async function ask(who: Actor, body: Record<string, unknown>, at?: Date) {
  const now = at ?? (await farDay())
  const res = await callAt(who, body, now)
  assert.equal(res.status, 200, await res.clone().text())
  const es = await events(res)
  const done = dataOf(es, 'done') as Done | null
  assert.ok(done !== null, JSON.stringify(es))
  const deltas = es.filter((e) => e.event === 'delta').map((e) => (JSON.parse(e.data) as { text: string }).text).join('')
  return { sessionId: (dataOf(es, 'session') as { sessionId: string }).sessionId, session: dataOf(es, 'session')!, done, deltas, es }
}

const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

/** 페이지 하나 — 블록을 그대로 쓴다(검색 색인도 함께). */
async function pageOf(who: Actor, title: string, blocks: EditorBlock[], at: { teamspaceId?: string; parentPageId?: string; privateTop?: boolean } = {}): Promise<string> {
  const id = (await createPage(who.ctx, { ...at, parentPageId: at.parentPageId === undefined ? undefined : asBlockId(at.parentPageId), title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

/** 채움 줄 셋 — 앞뒤 한 줄의 창이 겹치지 않아 떨어진 구절이 된다. */
const filler = (tag: string) => [para(`${tag} 채움 가`), para(`${tag} 채움 나`), para(`${tag} 채움 다`)]

/** AI 를 켠 Plus 워크스페이스 · 소유자가 만든 팀스페이스(멤버 한 사람이 든다). */
async function qaWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setWorkspacePlan(fx.workspaceId, 'plus')).ok)
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('QA-2 멤버'), 'member')
  const made = await createTeamspace(fx.owner.ctx, { name: 'QA-2 팀' })
  assert.ok(made.ok)
  assert.ok((await addTeamspaceMember(fx.owner.ctx, made.value.id, { type: 'user', id: member.userId })).ok)
  return { ws: fx.workspaceId, owner: fx.owner, member, teamId: made.value.id }
}

const countedUsage = async (ws: string) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND status <> 'failed'`, [ws]))[0]!.n
const dailyOf = async (day: Date) =>
  (await query<{ responses: number }>(`SELECT responses FROM ai_daily_usage WHERE day = ($1::timestamptz AT TIME ZONE 'UTC')::date`, [day]))[0]?.responses ?? 0

describe('① 한 페이지의 떨어진 구절', () => {
  test('★ 두 구절이 번호 · 블록을 따로 싣는다 · 인용한 번호만 cited · 저장 · 다시 열어도 블록 · 주소는 그 블록', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await qaWorkspace()
    const first = para('참외 출시는 금요일')
    const second = para('참외 담당은 김 대리')
    const page = await pageOf(owner, '참외 계획', [first, ...filler('앞'), second, ...filler('뒤')])

    const { done, sessionId } = await ask(member, { message: '[2] 참외 담당은?', fromSearch: true })
    assert.equal(done.status, 'completed')
    assert.deepEqual(
      done.sources.map((s) => [s.n, s.pageId, s.blockId, s.cited]),
      [
        [1, page, first.id, false],
        [2, page, second.id, true],
      ],
      '같은 페이지의 떨어진 두 구절 — 번호 · 블록이 따로 · [2] 만 인용',
    )
    const sent = sentText()
    assert.ok(sent.includes('[1] 참외 계획\n참외 출시는 금요일\n앞 채움 가') && sent.includes('[2] 참외 계획\n앞 채움 다\n참외 담당은 김 대리\n뒤 채움 가'), sent)

    const stored = (await query<{ sources: Source[] }>(`SELECT sources FROM ai_chat_message WHERE session_id = $1 AND role = 'assistant'`, [sessionId]))[0]!.sources
    assert.deepEqual(stored.map((s) => s.blockId), [first.id, second.id], '저장된 출처에 블록')
    const view = await getChatSession(member.ctx, sessionId)
    const answer = view!.messages.find((m) => m.role === 'assistant')!
    assert.deepEqual(answer.sources.map((s) => [isFileSource(s) ? null : s.blockId, s.viewable]), [[first.id, true], [second.id, true]])
    const chip = answer.sources[1]!
    assert.ok(!isFileSource(chip))
    assert.equal(chatSourceHref(ws, chip), `/w/${ws}/${page}#${second.id}`, '칩 · 인용은 그 블록으로')
  })
})

describe('② 더 좁은 블록 규칙 — 동기화 사본(SY10)', () => {
  test('★ 볼 수 있는 페이지 안이어도 원본 페이지를 볼 수 없는 사본은 구절에 없다(글 · 블록 id) — 검색 · 페이지 범위 · @ 모두 · 볼 수 있으면 사본 블록을 가리킨다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await qaWorkspace()
    const x = randomUUID()
    const inner = para('키위비밀 숫자 9191')
    const secretPage = await pageOf(owner, '키위 원본', [{ id: x, type: SYNCED_BLOCK_TYPE, title: [], properties: {}, format: {}, children: [inner] }], { privateTop: true })
    const own = para('키위 공개 문단 — 출시는 금요일')
    const copy = randomUUID()
    const shared = await pageOf(owner, '키위 공유', [
      own,
      ...filler('사이'),
      { id: copy, type: SYNCED_BLOCK_TYPE, title: [], properties: { synced_from: x }, format: {}, children: [] },
      ...filler('끝'),
    ])

    const leaks = (sent: string, sources: Source[]) => [
      sent.includes('숫자 9191') || sent.includes('키위비밀'),
      sources.some((s) => s.blockId === inner.id || s.blockId === copy || s.pageId === secretPage),
    ]
    // 검색(검색 창에서) · 페이지 범위 · @ — 모두 같은 읽기를 지난다
    for (const body of [
      { message: '키위 숫자는?', fromSearch: true },
      { message: '키위 숫자는?', scope: { kind: 'page', pageId: shared } },
      { message: '키위 숫자는?', mentions: [shared] },
    ]) {
      const { done } = await ask(member, body)
      assert.ok(done.sources.some((s) => s.pageId === shared && s.blockId === own.id), `볼 수 있는 페이지의 제 글은 실린다: ${JSON.stringify(done.sources)}`)
      assert.deepEqual(leaks(sentText(), done.sources), [false, false], `못 보는 원본의 글 · 블록이 새지 않는다(${JSON.stringify(body)}): ${sentText().slice(-500)}`)
    }

    // 원본을 볼 수 있는 사람 — 사본 자리에 원본의 글 · 그 구절은 **사본 블록**(이 페이지에 있는 블록)을 가리킨다
    const mine = await ask(owner, { message: '키위 숫자는?', fromSearch: true })
    const onShared = mine.done.sources.filter((s) => s.pageId === shared)
    assert.ok(onShared.some((s) => s.blockId === copy), `사본 블록을 가리킨다: ${JSON.stringify(onShared)}`)
    assert.ok(!onShared.some((s) => s.blockId === inner.id), '원본 페이지의 블록 id 를 이 페이지의 출처로 쓰지 않는다')
    assert.ok(sentText().includes('키위비밀 숫자 9191'))
  })
})

describe('③ 빈 결과 — 부르지 않는다', () => {
  test('★ 검색에서 물은 것 · 페이지 범위(글 없는 페이지 · 걸린 하위 없음) · 팀스페이스 · 볼 수 없는 @ 만 — 공급자 0 · 예약 failed · 남은 수 · 하루 카운터 그대로 · no_sources 로 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, teamId } = await qaWorkspace()
    const empty = await pageOf(owner, '빈 범위', [])
    await pageOf(owner, '빈 범위 아래', [para('전혀 다른 글')], { parentPageId: empty })
    const hidden = await pageOf(owner, '숨은 두더지', [para('두더지비밀 문단')], { privateTop: true })
    await pageOf(owner, '팀 밖 망고', [para('팀밖망고 문단')])

    const cases: [string, Record<string, unknown>, string][] = [
      ['검색에서 물은 것', { message: '존재하지않는낱말쿼크 이야기', fromSearch: true }, `${CHAT_NO_SOURCES_ANSWER} 다른 낱말로 다시 물어 보세요.`],
      ['페이지 범위 — 글 없는 페이지 · 걸린 하위 없음', { message: '요약해 줘', scope: { kind: 'page', pageId: empty } }, `${CHAT_NO_SOURCES_ANSWER} 범위를 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.`],
      ['팀스페이스 범위 — 밖에만 있다', { message: '팀밖망고 문단', scope: { kind: 'teamspace', teamspaceId: teamId } }, `${CHAT_NO_SOURCES_ANSWER} 범위를 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.`],
      ['볼 수 없는 @ 만(없는 페이지와 같다 — 있는지 새지 않는다)', { message: '두더지비밀?', mentions: [hidden] }, `${CHAT_NO_SOURCES_ANSWER} 다른 낱말로 다시 물어 보세요.`],
    ]
    for (const [what, body, text] of cases) {
      const now = await farDay()
      const calls = fake.requests.length
      const counted = await countedUsage(ws)
      const left = (await aiQuotaViewFor(ws, now)).remaining
      const { done, deltas, session, sessionId } = await ask(member, body, now)
      assert.equal(fake.requests.length, calls, `${what} — 공급자를 부르지 않았다`)
      assert.deepEqual([done.status, done.sources, deltas, session.model], ['no_sources', [], text, null], what)
      assert.equal(await countedUsage(ws), counted, `${what} — 셈에 들지 않는다`)
      assert.equal((await aiQuotaViewFor(ws, now)).remaining, left, `${what} — 남은 응답 수가 그대로`)
      assert.equal(await dailyOf(now), 0, `${what} — 앱 전체의 하루 카운터도 돌려놓았다`)
      const rows = await query<{ role: string; status: string | null; content: string; sources: unknown; usage: string | null; input_tokens: number | null }>(
        `SELECT m.role, m.status, m.content, m.sources, u.status AS usage, m.input_tokens FROM ai_chat_message m LEFT JOIN ai_usage u ON u.id = m.usage_id WHERE m.session_id = $1 ORDER BY m.seq`,
        [sessionId],
      )
      assert.deepEqual(
        rows.map((r) => [r.role, r.status, r.role === 'user' ? '' : r.content, r.sources, r.usage, r.input_tokens]),
        [
          ['user', null, '', [], null, null],
          ['assistant', 'no_sources', text, [], 'failed', null],
        ],
        `${what} — 질문과 "찾은 페이지가 없습니다" 가 남고 원장의 응답은 failed`,
      )
    }

    // 이어 묻기 — 빈 결과는 앞선 턴이 아니다 · 그 답에는 피드백이 없다 · 다시 열면 no_sources
    const first = await ask(member, { message: '존재하지않는낱말쿼크 이야기', fromSearch: true })
    await ask(member, { message: '[echo] 그럼 일반적으로는?', sessionId: first.sessionId })
    assert.ok(!sentText().includes(CHAT_NO_SOURCES_ANSWER), '빈 결과의 알림은 공급자에게 가지 않는다')
    const view = await getChatSession(member.ctx, first.sessionId)
    const notice = view!.messages.find((m) => m.status === 'no_sources')!
    assert.ok(notice.content.startsWith(CHAT_NO_SOURCES_ANSWER))
    assert.deepEqual(await setChatFeedback(member.ctx, notice.id, 'up'), { ok: false, reason: 'not_found' }, '빈 결과의 알림은 답이 아니다')
  })
})

describe('④ 보통의 채팅', () => {
  test('★ 워크스페이스 · @ 없음 · 채팅에서 친 것 — 찾은 것이 없어도 부르고 일반 지식으로 답한다(셈에 든다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, member } = await qaWorkspace()
    const calls = fake.requests.length
    const counted = await countedUsage(ws)
    const { done, deltas } = await ask(member, { message: '존재하지않는낱말쿼크 이야기' })
    assert.equal(fake.requests.length, calls + 1, '불렀다')
    assert.deepEqual([done.status, done.sources, deltas], ['completed', [], fakeAnswer('존재하지않는낱말쿼크 이야기')])
    assert.ok(sentText().includes('No related pages were found'), '⑪ 그대로 — 없다고 알리고 답한다')
    assert.equal(await countedUsage(ws), counted + 1)
  })
})

describe('⑤ 옛 답', () => {
  test('★ QA-2 전의 답(출처에 블록 없음)은 그대로 열린다 — 칩은 페이지로 · 지워진 블록을 가리키는 출처도 그대로(화면이 페이지 머리로)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await qaWorkspace()
    const kept = para('자몽 출시는 수요일')
    const page = await pageOf(owner, '자몽 계획', [kept, ...filler('자몽'), para('자몽 담당은 박 대리')])
    const { sessionId } = await ask(member, { message: '자몽 담당은?' })
    // 옛 답처럼 — 블록 없는 출처로 바꾼다 · 그리고 지워질 블록을 가리키는 출처 하나
    const gone = randomUUID()
    const legacy = [
      { n: 1, pageId: page, title: '자몽 계획', cited: true },
      { n: 2, pageId: page, title: '자몽 계획', cited: false, blockId: gone },
    ]
    await query(`UPDATE ai_chat_message SET sources = $2::jsonb WHERE session_id = $1 AND role = 'assistant'`, [sessionId, JSON.stringify(legacy)])
    const view = await getChatSession(member.ctx, sessionId)
    const sources = view!.messages.find((m) => m.role === 'assistant')!.sources
    assert.deepEqual(sources, [
      { n: 1, pageId: page, title: '자몽 계획', cited: true, viewable: true },
      { n: 2, pageId: page, title: '자몽 계획', cited: false, blockId: gone, viewable: true },
    ])
    assert.deepEqual(sources.map((s) => chatSourceHref(ws, s)), [`/w/${ws}/${page}`, `/w/${ws}/${page}#${gone}`])
  })
})
