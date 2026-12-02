/**
 * AI 채팅에 그림 넣기 (FI-3 · F-10-16 범위 A · DB · 진짜 공급자를 부르지 않는다 — 가짜 공급자만)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-3] · [보강 FI-0] · 마이그레이션 0173
 *
 *   ① 닫힌 쪽 — 그림을 읽는 모델(`AI_VISION_MODEL`)이 없으면 그림 올리기를 거부한다(줄 없음 · 예약 없음 · 공급자 없음) · SVG 는 모델과
 *      상관없이 거부 · 올린 뒤 설정이 빠지면 턴이 예약 전에 503
 *   ② 올리기 — 그림의 바이트가 그 줄에 그대로(글 없음 · 글자 수 0) · 글 파일은 그대로 글만
 *   ③ 턴 — 그림을 읽는 모델로 `image_url` data URL 이 간다 · 원장의 모델은 그 모델 · 답이 그 그림을 `[n]` 으로 인용(`image: true`) · 대화의 모델은
 *      그대로 · `reasoning_effort` 는 보내지 않는다 · 다음 턴은 대화의 모델로 · 그림은 다시 보내지 않고 이름만 한 줄 · 허용 밖 모델은 여전히 거부 ·
 *      그림 합 2.5 MiB 초과는 예약 전에 413
 *   ④ 썸네일 — 주인만(다른 멤버 · 글 파일 · 없는 것은 404) · 머리(형식의 MIME · private, no-store · nosniff)
 *   ⑤ 대화를 지우면 그림의 바이트도 함께
 *
 * 반사실(HANDOFF 에 적는다): 모델이 없을 때도 그림을 받으면 ① 이 떨어진다 · 썸네일의 주인 조건을 빼면 ④ 가 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { query } from '../db/pool.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, FAKE_AI_VISION_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { pngBytes, SVG_TEXT } from '../testing/image-fixtures.ts'
import { addChatFile, chatImageResponse, readChatFile } from './chat-files.ts'
import { aiChatResponse } from './chat-http.ts'
import { chatEarlierImagesNote } from './chat-prompt.ts'
import { CHAT_IMAGE_MAX_BYTES } from './chat-shared.ts'
import { deleteChatSession, getChatSession } from './chat-store.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
import { setAiEnabled } from './usage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fake: FakeAiProvider
/** 그림을 읽는 모델이 없는 설정(환경 그대로 — `AI_VISION_MODEL` 을 비웠다). */
let plain: AiConfig
/** 그림을 읽는 모델이 있는 설정(추론의 세기도 — 그림 턴에는 보내지 않는지 본다). */
let vision: AiConfig

before(async () => {
  fake = await startFakeAiProvider()
  process.env.AI_BASE_URL = fake.baseUrl
  process.env.AI_API_KEY = FAKE_AI_KEY
  process.env.AI_MODEL = FAKE_AI_MODEL
  process.env.AI_DAILY_CAP = '10000000'
  delete process.env.AI_VISION_MODEL
  plain = readAiConfig()!
  assert.equal(plain.baseUrl, fake.baseUrl, '환경이 가짜 공급자를 가리킨다')
  assert.equal(plain.visionModel, null)
  vision = { ...plain, visionModel: FAKE_AI_VISION_MODEL, reasoningEffort: 'low' }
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

const enc = new TextEncoder()
const farDay = (): Date =>
  new Date(Date.UTC(2200 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28), 10))
const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}

type Source = { n: number; attachmentId?: string; title: string; cited: boolean; at?: number; image?: boolean }
async function turn(who: Actor, body: Record<string, unknown>, config: AiConfig) {
  const now = farDay()
  const res = await aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })
  const raw = await res.text()
  if (res.status !== 200) return { status: res.status, error: (JSON.parse(raw) as { error?: string }).error ?? null, sessionId: '', sources: [] as Source[], messageId: '', model: null }
  const parser = createSseParser()
  const es = [...parser.push(raw), ...parser.end()]
  const opened = dataOf(es, 'session') as { sessionId: string; model: string }
  const done = dataOf(es, 'done') as { sources: Source[]; messageId: string; model: string } | null
  assert.ok(done !== null, raw)
  return { status: 200, error: null, sessionId: opened.sessionId, sources: done.sources, messageId: done.messageId, model: done.model }
}

const usageCount = async (ws: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1`, [ws]))[0]!.n
const rowsOf = async (who: Actor) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [who.ctx.workspaceId, who.userId]))[0]!.n
const ledgerModel = async (messageId: string) =>
  (await query<{ model: string }>(`SELECT u.model FROM ai_chat_message m JOIN ai_usage u ON u.id = m.usage_id WHERE m.id = $1`, [messageId]))[0]?.model ?? null

async function aiWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('그림 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

async function uploadImage(who: Actor, name: string, bytes: Uint8Array) {
  const res = await addChatFile(who.ctx, { name, bytes }, { visionModel: FAKE_AI_VISION_MODEL })
  assert.ok(res.ok, JSON.stringify(res))
  return res.value
}

describe('① 닫힌 쪽 — 그림을 읽는 모델이 없으면 받지 않는다', () => {
  test('★ AI_VISION_MODEL 이 없으면 그림 올리기를 거부한다 — 줄 없음 · 예약 없음 · 공급자 없음(설정을 넘기든 환경에서 읽든)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const usedBefore = await usageCount(ws)
    const calledBefore = fake.requests.length
    assert.deepEqual(await addChatFile(owner.ctx, { name: '포장.png', bytes: pngBytes() }, { visionModel: null }), { ok: false, reason: 'vision_unavailable' })
    assert.deepEqual(await addChatFile(owner.ctx, { name: '포장.png', bytes: pngBytes() }), { ok: false, reason: 'vision_unavailable' }, '환경(AI_VISION_MODEL 없음)에서 읽는다')
    // SVG 는 모델과 상관없이 — 그 까닭이 먼저다
    assert.deepEqual(await addChatFile(owner.ctx, { name: '로고.svg', bytes: enc.encode(SVG_TEXT) }, { visionModel: null }), { ok: false, reason: 'svg_image' })
    assert.deepEqual(await addChatFile(owner.ctx, { name: '로고.svg', bytes: enc.encode(SVG_TEXT) }, { visionModel: FAKE_AI_VISION_MODEL }), { ok: false, reason: 'svg_image' })
    assert.equal(await rowsOf(owner), 0, '★ 줄이 없다')
    assert.equal(await usageCount(ws), usedBefore, '★ 예약 없음')
    assert.equal(fake.requests.length, calledBefore, '★ 공급자를 부르지 않는다')
    // 글 파일은 그대로 받는다(그림만 닫힌다)
    assert.ok((await addChatFile(owner.ctx, { name: '메모.txt', bytes: enc.encode('망고 납품은 금요일') }, { visionModel: null })).ok)
  })

  test('★ 올린 뒤 그림 모델 설정이 빠지면 그 턴은 예약 전에 503 vision_unavailable(아무것도 적지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const image = await uploadImage(owner, '포장.png', pngBytes())
    const usedBefore = await usageCount(ws)
    const refused = await turn(owner, { message: '[1] 이 포장 어때?', attachments: [image.id] }, plain)
    assert.deepEqual([refused.status, refused.error], [503, 'vision_unavailable'])
    assert.equal(await usageCount(ws), usedBefore, '예약 없음')
    assert.equal((await query(`SELECT 1 FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2`, [ws, owner.userId])).length, 0, '대화를 만들지 않았다')
  })
})

describe('② · ③ 올리기 · 턴', () => {
  test('★ 그림의 바이트가 그 줄에 그대로 · 턴은 그림 모델로 data URL 을 보내고 원장 · 인용 · 대화의 모델이 맞다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const png = pngBytes({ width: 3, height: 2 })
    const image = await uploadImage(owner, '포장 시안.png', png)
    assert.deepEqual({ format: image.format, bytes: image.bytes, chars: image.chars, truncated: image.truncated }, { format: 'png', bytes: png.byteLength, chars: 0, truncated: false })
    const stored = (await query<{ image: Buffer; content: string | null }>(`SELECT image, content FROM ai_chat_attachment WHERE id = $1`, [image.id]))[0]!
    assert.ok(Buffer.from(png).equals(stored.image), '★ 바이트가 그대로')
    assert.equal(stored.content, null, '그림에는 글이 없다')
    // 구절 읽기는 빈 글(화면은 그림을 보인다)
    assert.deepEqual((await readChatFile(owner.ctx, image.id, 0))?.excerpt, '')
    // 글 파일도 같은 턴에 — 글 파일은 그대로 글이 간다
    const memo = await addChatFile(owner.ctx, { name: '메모.txt', bytes: enc.encode('포장 색은 빨강이다') }, { visionModel: FAKE_AI_VISION_MODEL })
    assert.ok(memo.ok)

    const asked = await turn(owner, { message: '이 포장 어때?', attachments: [image.id, memo.value.id] }, vision)
    assert.equal(asked.status, 200, String(asked.error))
    const sent = fake.requests.at(-1)!
    assert.equal(sent.body.model, FAKE_AI_VISION_MODEL, '★ 그림 모델로 간다')
    assert.equal('reasoning_effort' in sent.body, false, '그림 턴에는 reasoning_effort 를 보내지 않는다')
    assert.deepEqual(sent.images, [`data:image/png;base64,${Buffer.from(png).toString('base64')}`], '★ image_url 의 data URL')
    const question = (sent.body.messages as { content: unknown }[]).at(-1)!.content as { type: string; text?: string }[]
    assert.deepEqual(question.slice(0, 2), [{ type: 'text', text: '이 포장 어때?' }, { type: 'text', text: '[1] (image) 포장 시안.png' }])
    const contextText = (sent.body.messages as { content: unknown }[]).at(-2)!.content as string
    assert.ok(contextText.includes('포장 색은 빨강이다'), '글 파일의 글도 간다')
    // 답이 그 그림을 [1] 로 인용한다(가짜 답이 표지를 되돌려 준다)
    assert.deepEqual(asked.sources[0], { n: 1, attachmentId: image.id, title: '포장 시안.png', at: 0, image: true, cited: true })
    assert.equal(asked.model, FAKE_AI_VISION_MODEL, 'done 의 모델')
    assert.equal(await ledgerModel(asked.messageId), FAKE_AI_VISION_MODEL, '★ 원장의 모델은 실제로 부른 그림 모델')
    const view = await getChatSession(owner.ctx, asked.sessionId)
    assert.equal(view?.model, null, '대화의 모델은 그대로(자동) — 그림 모델을 남기지 않는다')
    const question0 = view!.messages[0]!
    assert.deepEqual(question0.attachments?.map((a) => [a.name, a.format]), [['포장 시안.png', 'png'], ['메모.txt', 'text']], '질문 밑의 칩')
    assert.deepEqual(view!.messages[1]!.sources[0], { n: 1, attachmentId: image.id, title: '포장 시안.png', at: 0, image: true, cited: true, viewable: true })

    // 다음 턴 — 대화의 모델로 · 그림은 다시 보내지 않고 이름만 한 줄
    const again = await turn(owner, { sessionId: asked.sessionId, message: '빨강이 나아?' }, vision)
    assert.equal(again.status, 200, String(again.error))
    const later = fake.requests.at(-1)!
    assert.equal(later.body.model, FAKE_AI_MODEL)
    assert.deepEqual(later.images, [], '앞 턴의 그림은 보내지 않는다')
    const laterText = (later.body.messages as { content: unknown }[]).map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')
    assert.ok(laterText.includes(chatEarlierImagesNote(['포장 시안.png'])!), '이름만 한 줄')
    assert.equal(await ledgerModel(again.messageId), FAKE_AI_MODEL)
  })

  test('★ 그림 턴에도 고른 모델의 허용은 그대로 본다 · 그림 합 2.5 MiB 초과는 예약 전에 413', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const image = await uploadImage(owner, 'a.png', pngBytes())
    const usedBefore = await usageCount(ws)
    const notAllowed = await turn(owner, { message: '[1] 봐 줘', attachments: [image.id], model: 'not-an-allowed-model' }, vision)
    assert.deepEqual([notAllowed.status, notAllowed.error], [400, 'model_not_allowed'])
    const half = Math.ceil(CHAT_IMAGE_MAX_BYTES * 0.6)
    const big = [await uploadImage(owner, 'b.png', pngBytes({ padTo: half })), await uploadImage(owner, 'c.png', pngBytes({ padTo: half }))]
    const tooBig = await turn(owner, { message: '둘 다 봐 줘', attachments: big.map((b) => b.id) }, vision)
    assert.deepEqual([tooBig.status, tooBig.error], [413, 'images_too_large'])
    assert.equal(await usageCount(ws), usedBefore, '둘 다 예약 없음')
    // 하나씩이면 된다
    const one = await turn(owner, { message: '[1] 하나만', attachments: [big[0]!.id] }, vision)
    assert.equal(one.status, 200, String(one.error))
  })
})

describe('④ · ⑤ 썸네일 — 주인만 · 대화를 지우면 함께', () => {
  test('★ 썸네일은 주인만 받는다(다른 멤버 · 글 파일 · 없는 것은 404) · 머리', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const png = pngBytes()
    const image = await uploadImage(owner, '포장.png', png)
    const res = await chatImageResponse(owner.ctx, image.id)
    assert.equal(res.status, 200)
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(png)))
    assert.equal(res.headers.get('content-type'), 'image/png')
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.match(res.headers.get('content-security-policy') ?? '', /sandbox/)
    assert.equal((await chatImageResponse(member.ctx, image.id)).status, 404, '★ 다른 멤버는 없는 것과 같다')
    assert.equal((await chatImageResponse(member.ctx, image.id.toUpperCase())).status, 404)
    const memo = await addChatFile(owner.ctx, { name: '메모.txt', bytes: enc.encode('글') }, { visionModel: FAKE_AI_VISION_MODEL })
    assert.ok(memo.ok)
    assert.equal((await chatImageResponse(owner.ctx, memo.value.id)).status, 404, '글 파일은 그림이 아니다')
    assert.equal((await chatImageResponse(owner.ctx, '00000000-0000-4000-8000-000000000000')).status, 404)
    assert.equal((await chatImageResponse(owner.ctx, 'not-a-uuid')).status, 404)
  })

  test('★ 대화를 지우면 그림의 바이트도 함께 없어진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const image = await uploadImage(owner, '포장.png', pngBytes())
    const asked = await turn(owner, { message: '[1] 봐 줘', attachments: [image.id] }, vision)
    assert.equal(asked.status, 200, String(asked.error))
    assert.equal((await query(`SELECT 1 FROM ai_chat_attachment WHERE id = $1 AND image IS NOT NULL`, [image.id])).length, 1)
    assert.equal(await deleteChatSession(owner.ctx, asked.sessionId), true)
    assert.equal((await query(`SELECT 1 FROM ai_chat_attachment WHERE id = $1`, [image.id])).length, 0, '★ 줄과 바이트가 함께')
    assert.equal((await chatImageResponse(owner.ctx, image.id)).status, 404)
  })
})
