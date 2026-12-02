/**
 * AI 채팅 — 대화 검색 · 고정 · 답을 페이지로 (QA-3 · F-10-17 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [QA-3] · [보강 AI-1] ⑪ · 마이그레이션 0169
 *
 *   ① 찾기 — 제목으로 · 메시지 안의 한국어 두 글자로 · 대소문자 무시 · `%` 는 글자 · 내 대화만(같은 워크스페이스의 남의 대화 · 다른 워크스페이스의
 *      내 대화는 없다) · 최근 것부터 · 20개까지 · 빈 결과의 알림은 찾지 않는다 · 게스트는 빈 목록
 *   ② 고정 — 고정 칸이 맨 위(나중에 고정한 것이 위) · 다시 고정하면 그대로 · 고친 시각은 그대로 · 풀면 최근 칸 · 남의 대화는 not_found · 10개까지
 *      (11번째는 pin_limit · 다른 사람 · 다른 워크스페이스의 고정은 세지 않는다) · 명령을 건너도 DB 트리거가 막는다
 *   ③ 답을 페이지로 — 기본은 개인 페이지 최상위(나만 본다 · 제목은 대화 제목 · 본문은 답의 블록 · 지금 볼 수 있는 출처의 [n] 은 그 블록 링크 ·
 *      본문 출처 api) · 고른 부모(만들 수 있으면 그 아래 · 볼 수만 있으면 403 cannot_create · 휴지통 · 볼 수 없는 · 없는 부모는 parent_not_found ·
 *      거부면 아무것도 만들지 않는다) · 지금 볼 수 없게 된 출처의 [n] 은 링크가 아니다 · 내 대화의 답만(남의 답 · 질문 · 빈 결과 · 없는 id ·
 *      게스트 · 모양)
 *
 * 반사실(HANDOFF 에 적는다): 찾기의 주인 조건(`s.user_id = $2`)을 빼면 ① 의 "내 대화만" 이 · 저장의 부모 권한 검사(`create_child`)를 빼면 ③ 의
 * 403 이 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, plainTitleOf, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { aiChatResponse } from './chat-http.ts'
import { CHAT_PIN_MAX, CHAT_SEARCH_LIMIT, WORKSPACE_SCOPE, chatSourceHref } from './chat-shared.ts'
import { listChatSessions, saveChatAnswerAsPage, searchChatSessions, setChatPinned, startChatTurn } from './chat-store.ts'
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

/** 겹치지 않는 먼 UTC 날 — 하루 카운터를 이 시험만 쓴다. */
const farDay = (): Date =>
  new Date(Date.UTC(2200 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28), 10))

async function events(res: Response): Promise<SseEvent[]> {
  const parser = createSseParser()
  return [...parser.push(await res.text()), ...parser.end()]
}
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}

type Asked = { sessionId: string; questionId: string; answerId: string; status: string; sources: { n: number; pageId: string; blockId?: string; cited: boolean }[] }
/** 한 턴 — 가짜 공급자의 답은 `가짜 답: <질문>` 이다(질문에 `[1]` 을 넣으면 [1] 을 인용한 답). */
async function ask(who: Actor, body: Record<string, unknown>): Promise<Asked> {
  const now = farDay()
  const res = await aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })
  assert.equal(res.status, 200, await res.clone().text())
  const es = await events(res)
  const session = dataOf(es, 'session') as { sessionId: string; messageId: string } | null
  const done = dataOf(es, 'done') as { status: string; messageId: string; sources: Asked['sources'] } | null
  assert.ok(session !== null && done !== null, JSON.stringify(es))
  return { sessionId: session.sessionId, questionId: session.messageId, answerId: done.messageId, status: done.status, sources: done.sources }
}

const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

async function pageOf(who: Actor, title: string, blocks: EditorBlock[], at: { privateTop?: boolean; parentPageId?: string } = {}): Promise<string> {
  const { parentPageId, ...rest } = at
  const id = (await createPage(who.ctx, { ...rest, ...(parentPageId === undefined ? {} : { parentPageId: asBlockId(parentPageId) }), title: titleFromPlainText(title) })).id
  if (blocks.length > 0) {
    const saved = await savePageBody(who.ctx, id, { blocks })
    assert.ok(saved.ok, JSON.stringify(saved))
  }
  return id
}

/** AI 를 켠 Business 워크스페이스(응답 몫이 넉넉하다) · 소유자 · 멤버. */
async function aiWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setWorkspacePlan(fx.workspaceId, 'business')).ok)
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('QA-3 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

/** 질문만 적힌 대화(공급자 없이) — 찾기 · 고정의 재료. */
async function chatOf(who: Actor, question: string): Promise<string> {
  const opened = await startChatTurn(who.ctx, { sessionId: null, question, scope: WORKSPACE_SCOPE, model: null })
  assert.ok(opened !== null)
  return opened.sessionId
}

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id)

describe('① 대화 찾기', () => {
  test('★ 제목으로 · 메시지 안의 한국어 두 글자로 — 내 대화만(남의 대화 · 다른 워크스페이스의 내 대화는 없다) · 걸린 줄', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const mango = await ask(member, { message: '망고 출시 일정' })
    const second = await ask(member, { message: '첫 질문' })
    await ask(member, { sessionId: second.sessionId, message: '결재 서류는 어디에 두나요' })
    const others = await ask(owner, { message: '결재 비밀 계획' })
    // 다른 워크스페이스 — 같은 사람이 그곳에도 대화가 있다
    const elsewhere = await makeFixture()
    const meThere = await joinAs(elsewhere.workspaceId, { userId: member.userId }, 'member')
    const there = await chatOf(meThere, '결재 다른 워크스페이스')

    assert.deepEqual(ids(await searchChatSessions(member.ctx, '망고')), [mango.sessionId], '제목으로')
    const byWord = await searchChatSessions(member.ctx, '결재')
    assert.deepEqual(ids(byWord), [second.sessionId], '남의 대화 · 다른 워크스페이스의 대화는 없다')
    assert.equal(byWord[0]!.title, '첫 질문', '제목에는 없는 말 — 메시지에서 찾았다')
    assert.ok(byWord[0]!.snippet !== null && byWord[0]!.snippet.includes('결재'), JSON.stringify(byWord[0]))
    assert.equal(byWord[0]!.pinnedAt, null)
    assert.deepEqual(ids(await searchChatSessions(owner.ctx, '결재')), [others.sessionId], '소유자도 자기 것만')
    assert.deepEqual(ids(await searchChatSessions(meThere.ctx, '결재')), [there], '다른 워크스페이스에서는 그곳의 것만')
  })

  test('최근 것부터 · 20개까지 · 대소문자 무시 · % 는 글자 · 빈 결과의 알림은 찾지 않는다 · 빈 검색어 · 게스트는 빈 목록', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, member } = await aiWorkspace()
    const made: string[] = []
    for (let i = 0; i < CHAT_SEARCH_LIMIT + 5; i += 1) made.push(await chatOf(member, `키위 ${i}`))
    const kiwi = await searchChatSessions(member.ctx, '키위')
    assert.equal(kiwi.length, CHAT_SEARCH_LIMIT)
    assert.deepEqual(ids(kiwi), made.slice(-CHAT_SEARCH_LIMIT).reverse(), '최근 것부터')

    const alpha = await chatOf(member, 'Alpha Report')
    assert.deepEqual(ids(await searchChatSessions(member.ctx, 'alpha')), [alpha])
    assert.deepEqual(ids(await searchChatSessions(member.ctx, 'ALPHA rep')), [alpha])
    assert.deepEqual(await searchChatSessions(member.ctx, '%'), [], '% 는 모든 것이 아니라 글자다(likequery)')

    // 검색 창에서 물은 것이 찾은 것이 없으면 "찾은 페이지가 없습니다" 가 남는다 — 그 알림은 그 사람의 글도 모델의 답도 아니다
    const empty = await ask(member, { message: 'zzqx 없는말', fromSearch: true })
    assert.equal(empty.status, 'no_sources')
    assert.deepEqual(await searchChatSessions(member.ctx, '찾은 페이지'), [])
    assert.deepEqual(ids(await searchChatSessions(member.ctx, 'zzqx')), [empty.sessionId], '질문은 찾는다')

    assert.deepEqual(await searchChatSessions(member.ctx, '   '), [])
    const guest = await joinAs(ws, await createUser('QA-3 게스트'), 'guest')
    assert.deepEqual(await searchChatSessions(guest.ctx, '키위'), [])
  })
})

describe('② 고정', () => {
  test('★ 고정 칸이 맨 위(나중에 고정한 것이 위) · 다시 고정하면 그대로 · 고친 시각은 그대로 · 풀면 최근 칸 · 남의 대화는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const c0 = await chatOf(member, '대화 0')
    const c1 = await chatOf(member, '대화 1')
    const c2 = await chatOf(member, '대화 2')
    assert.deepEqual(ids(await listChatSessions(member.ctx)), [c2, c1, c0])
    const before = (await listChatSessions(member.ctx)).find((s) => s.id === c0)!

    const p0 = await setChatPinned(member.ctx, c0, true)
    assert.ok(p0.ok && p0.value.pinnedAt !== null)
    assert.equal(p0.value.updatedAt, before.updatedAt, '고정은 대화의 고친 시각을 바꾸지 않는다')
    assert.deepEqual(ids(await listChatSessions(member.ctx)), [c0, c2, c1])
    const p1 = await setChatPinned(member.ctx, c1, true)
    assert.ok(p1.ok)
    assert.deepEqual(ids(await listChatSessions(member.ctx)), [c1, c0, c2], '나중에 고정한 것이 위')
    const again = await setChatPinned(member.ctx, c0, true)
    assert.ok(again.ok && again.value.pinnedAt === p0.value.pinnedAt, '다시 고정하면 시각 · 자리 그대로')
    assert.deepEqual(ids(await listChatSessions(member.ctx)), [c1, c0, c2])

    assert.deepEqual(await setChatPinned(owner.ctx, c2, true), { ok: false, reason: 'not_found' }, '남의 대화')
    assert.deepEqual(await setChatPinned(owner.ctx, c0, false), { ok: false, reason: 'not_found' }, '남의 대화는 풀지도 못한다')
    assert.equal((await listChatSessions(member.ctx)).find((s) => s.id === c0)?.pinnedAt, p0.value.pinnedAt)

    const off = await setChatPinned(member.ctx, c1, false)
    assert.ok(off.ok && off.value.pinnedAt === null)
    assert.deepEqual(ids(await listChatSessions(member.ctx)), [c0, c2, c1], '풀면 최근 칸(고친 시각 차례)')
    assert.deepEqual(await setChatPinned(member.ctx, randomUUID(), true), { ok: false, reason: 'not_found' })
    assert.equal((await searchChatSessions(member.ctx, '대화 0'))[0]?.pinnedAt, p0.value.pinnedAt, '찾기 결과도 고정을 안다')
  })

  test(`★ ${CHAT_PIN_MAX}개까지 — 넘으면 pin_limit · 하나를 풀면 된다 · 다른 사람 · 다른 워크스페이스의 고정은 세지 않는다 · DB 트리거가 마지막 그물`, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const chats: string[] = []
    for (let i = 0; i <= CHAT_PIN_MAX; i += 1) chats.push(await chatOf(member, `고정 ${i}`))
    for (const id of chats.slice(0, CHAT_PIN_MAX)) assert.ok((await setChatPinned(member.ctx, id, true)).ok)
    // 다른 사람 · 다른 워크스페이스의 고정은 세지 않는다
    const ownerChat = await chatOf(owner, '소유자의 대화')
    assert.ok((await setChatPinned(owner.ctx, ownerChat, true)).ok)
    const elsewhere = await makeFixture()
    const meThere = await joinAs(elsewhere.workspaceId, { userId: member.userId }, 'member')
    assert.ok((await setChatPinned(meThere.ctx, await chatOf(meThere, '저쪽'), true)).ok)

    const last = chats[CHAT_PIN_MAX]!
    assert.deepEqual(await setChatPinned(member.ctx, last, true), { ok: false, reason: 'pin_limit' })
    assert.equal((await listChatSessions(member.ctx)).filter((s) => s.pinnedAt !== null).length, CHAT_PIN_MAX)
    assert.ok((await setChatPinned(member.ctx, chats[0]!, false)).ok)
    assert.ok((await setChatPinned(member.ctx, last, true)).ok, '하나를 풀면 된다')

    // 명령을 건너 11번째를 바로 써도 — 트리거가 막는다
    await assert.rejects(
      query(`UPDATE ai_chat_session SET pinned_at = GREATEST(now(), created_at) WHERE id = $1`, [chats[0]]),
      (e: { constraint?: string }) => e.constraint === 'tg_ai_chat_session_pin_limit',
    )
  })
})

describe('③ 답을 페이지로', () => {
  test('★ 기본은 개인 페이지 최상위 — 나만 본다 · 제목은 대화 제목 · 본문은 답의 블록 · 볼 수 있는 출처의 [1] 은 그 블록 링크 · 본문 출처 api', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const hit = randomUUID()
    const plan = await pageOf(owner, '망고 계획', [para('망고 출시는 금요일', hit)])
    const asked = await ask(member, { message: '[1] 망고 출시는?' })
    assert.equal(asked.status, 'completed')
    assert.deepEqual(asked.sources.map((s) => [s.n, s.pageId, s.blockId, s.cited]), [[1, plan, hit, true]])

    const saved = await saveChatAnswerAsPage(member.ctx, asked.answerId, {})
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.deepEqual([saved.value.linked, saved.value.unlinked], [1, 0])
    const row = (
      await query<{ parent_type: string; owner_user_id: string | null; created_by: string; properties: { title?: unknown } }>(
        `SELECT parent_type, owner_user_id, created_by, properties FROM block WHERE id = $1`,
        [saved.value.pageId],
      )
    )[0]!
    assert.deepEqual([row.parent_type, row.owner_user_id, row.created_by], ['workspace', member.userId, member.userId], '그 사람의 개인 최상위 · 만든 사람')
    assert.equal(plainTitleOf(row.properties), '[1] 망고 출시는?', '제목은 대화 제목')
    const body = (await loadPageBody(member.ctx, asBlockId(saved.value.pageId)))!.doc.blocks
    assert.deepEqual(
      body.map((b) => [b.type, b.title.map((r) => [r.text?.content, r.text?.link?.url ?? null])]),
      [['paragraph', [['가짜 답: ', null], ['[1]', chatSourceHref(ws, { pageId: plan, blockId: hit })], [' 망고 출시는?', null]]]],
    )
    assert.equal(await loadPageBody(owner.ctx, asBlockId(saved.value.pageId)), null, '개인 페이지 — 다른 사람은 못 본다')
    // 로그가 없던 새 페이지의 첫 줄(seq 1)은 행에서 지은 빈 문서(`import` · doc-store 머리말) — 답을 쓴 것은 그 뒤의 `api`
    const origins = await query<{ origin: string; actor_id: string | null }>(`SELECT origin, actor_id FROM doc_update WHERE page_id = $1 AND seq > 1 ORDER BY seq`, [saved.value.pageId])
    assert.ok(origins.length > 0)
    assert.ok(origins.every((o) => o.origin === 'api' && o.actor_id === member.userId), `사람의 명령 — AI 가 쓴 본문(ai)이 아니다: ${JSON.stringify(origins)}`)
  })

  test('★ 고른 부모 — 만들 수 있으면 그 아래 · 볼 수만 있으면 403(cannot_create) · 휴지통 · 볼 수 없는 · 없는 부모는 parent_not_found · 거부면 만들지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const asked = await ask(member, { message: '배 수확 시기' })
    const open = await pageOf(owner, '함께 쓰는 부모', [])
    const viewOnly = await pageOf(owner, '보기만 하는 부모', [], { privateTop: true })
    assert.ok((await grantAccess(owner.ctx, viewOnly, { type: 'user', id: member.userId }, 'view')).ok)
    const trashed = await pageOf(owner, '버린 부모', [])
    await trashPage(owner.ctx, asBlockId(trashed))
    const hidden = await pageOf(owner, '소유자만 보는 부모', [], { privateTop: true })
    const made = async () => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE created_by = $1 AND type = 'page'`, [member.userId]))[0]!.n
    const start = await made()

    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: viewOnly }), { ok: false, reason: 'cannot_create' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: trashed }), { ok: false, reason: 'parent_not_found' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: hidden }), { ok: false, reason: 'parent_not_found' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: randomUUID() }), { ok: false, reason: 'parent_not_found' })
    assert.equal(await made(), start, '거부면 아무것도 만들지 않는다')

    const under = await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: open.toUpperCase() })
    assert.ok(under.ok, JSON.stringify(under))
    const row = (await query<{ parent_id: string }>(`SELECT parent_id FROM block WHERE id = $1`, [under.value.pageId]))[0]!
    assert.equal(row.parent_id, open, '고른 부모 아래(본문의 하위 페이지 참조로)')
    assert.equal(await made(), start + 1)
    assert.ok((await loadPageBody(owner.ctx, asBlockId(under.value.pageId))) !== null, '부모의 권한을 물려받는다 — 부모를 보는 사람이 본다')
  })

  test('★ 지금 볼 수 없게 된 출처의 [1] 은 링크가 아니다 — 저장하는 순간 다시 본다 · 제목을 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const secret = await pageOf(owner, '두리안 비밀 메모', [para('두리안 반입 금지')], { privateTop: true })
    assert.ok((await grantAccess(owner.ctx, secret, { type: 'user', id: member.userId }, 'view')).ok)
    const asked = await ask(member, { message: '[1] 두리안 반입은?' })
    assert.deepEqual(asked.sources.map((s) => [s.n, s.pageId, s.cited]), [[1, secret, true]], '그때는 볼 수 있었다')
    assert.ok((await revokeAccess(owner.ctx, secret, { type: 'user', id: member.userId })).ok)

    const saved = await saveChatAnswerAsPage(member.ctx, asked.answerId, null)
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.deepEqual([saved.value.linked, saved.value.unlinked], [0, 1])
    const body = (await loadPageBody(member.ctx, asBlockId(saved.value.pageId)))!.doc.blocks
    const runs = body.flatMap((b) => b.title)
    assert.ok(runs.every((r) => r.text?.link == null), '링크가 없다')
    assert.equal(runs.map((r) => r.text?.content ?? '').join(''), '가짜 답: [1] 두리안 반입은?', '글은 그대로 — 출처의 제목을 싣지 않는다')
  })

  test('★ 내 대화의 답만 — 남의 답 · 질문 · 빈 결과의 알림 · 없는 id 는 not_found · 게스트는 forbidden · 모양이 틀리면 invalid_input', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const asked = await ask(member, { message: '사과 품종' })
    const empty = await ask(member, { message: 'zzqx 없는말', fromSearch: true })
    assert.equal(empty.status, 'no_sources')
    assert.deepEqual(await saveChatAnswerAsPage(owner.ctx, asked.answerId, {}), { ok: false, reason: 'not_found' }, '남의 답')
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.questionId, {}), { ok: false, reason: 'not_found' }, '질문')
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, empty.answerId, {}), { ok: false, reason: 'not_found' }, '빈 결과의 알림')
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, randomUUID(), {}), { ok: false, reason: 'not_found' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, 'x', {}), { ok: false, reason: 'not_found' })
    const guest = await joinAs(ws, await createUser('QA-3 게스트'), 'guest')
    assert.deepEqual(await saveChatAnswerAsPage(guest.ctx, asked.answerId, {}), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: 'x' }), { ok: false, reason: 'invalid_input' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, { parentPageId: null, extra: 1 }), { ok: false, reason: 'invalid_input' })
    assert.deepEqual(await saveChatAnswerAsPage(member.ctx, asked.answerId, [1]), { ok: false, reason: 'invalid_input' })
    const pages = await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE created_by = ANY($1::uuid[]) AND type = 'page' AND workspace_id = $2`, [
      [member.userId, guest.userId],
      ws,
    ])
    assert.equal(pages[0]!.n, 0, '거부면 아무것도 만들지 않는다')
  })
})
