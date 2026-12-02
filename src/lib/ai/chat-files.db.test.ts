/**
 * AI 채팅에 파일 넣기 (FI-1 · F-10-16 범위 A · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · 마이그레이션 0171
 *
 *   ① 올리기 — 읽은 글만 적는다(원본 바이트 없음) · 초안 목록 · 구절 읽기 · 지우기 · **공급자를 부르지 않고 응답을 쓰지 않는다**
 *   ② 읽지 못하면 줄이 없다 — 내용이 확장자와 다르다(PDF 를 .txt 로) · 암호 · 빈 글 · 20 MiB 초과 · 게스트
 *   ③ 주인만 — 남의 파일을 읽지 · 지우지 · 남의 대화의 목록을 보지 · 남의 초안을 턴에 싣지 못한다(모두 없는 것과 같다)
 *   ④ 상한 — 한 질문 넷(요청 400 · 저장은 던진다) · 대화 스물(409 · 예약 전) · 초안 스물(하루 지난 것은 올릴 때 지운다)
 *   ⑤ 턴 — 파일의 글이 공급자에게 가고 답의 출처에 파일이 `[n]` 으로(인용) · 질문에 묶인다 · 다시 열면 질문 밑의 칩 · 파일 출처 · 긴 파일은 머리 +
 *      걸린 곳 · 페이지로 저장하면 파일의 `[n]` 은 글 그대로
 *   ⑥ 대화를 지우면 파일도 함께
 *   ⑦ PDF(FI-2 · 0172) — 올리면 쪽 머리 줄과 함께 읽은 글 · 주인만 · 턴에서 공급자에게 가고 답이 그 쪽(`p. 2`)과 함께 파일을 인용한다(다시
 *      열어도) · 스캔한 PDF · 암호 PDF 는 줄 없이 거부
 *
 * 반사실(HANDOFF 에 적는다): `readChatFile` 의 주인 조건을 빼면 ③ 이 떨어진다 · 내용 확인을 빼고 확장자를 믿으면 ② 와 단위 시험이 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { query } from '../db/pool.ts'
import { createZipWriter } from '../export/zip.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { buildPdf, SCANNED_PAGE } from '../testing/pdf-fixtures.ts'
import { addChatFile, bindChatFiles, deleteChatFile, listChatFiles, readChatFile } from './chat-files.ts'
import { aiChatResponse } from './chat-http.ts'
import { deleteChatSession, getChatSession, saveChatAnswerAsPage } from './chat-store.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
import { setAiEnabled } from './usage.ts'
import { withTransaction } from '../db/tx.ts'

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

const enc = new TextEncoder()
const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 최소의 DOCX — 문단마다 `w:p`. */
function docx(paragraphs: readonly string[]): Uint8Array {
  const zip = createZipWriter()
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(p)}</w:t></w:r></w:p>`).join('')
  const parts = [
    ...zip.add('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    ...zip.add(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ),
    zip.finish(),
  ]
  return Buffer.concat(parts)
}

const farDay = (): Date =>
  new Date(Date.UTC(2200 + Math.floor(Math.random() * 700), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28), 10))

const dataOf = (es: SseEvent[], name: string) => {
  const e = es.find((x) => x.event === name)
  return e === undefined ? null : (JSON.parse(e.data) as Record<string, unknown>)
}
const sentText = () => (fake.requests.at(-1)!.body.messages as { content: string }[]).map((m) => m.content).join('\n')

type FileSource = { n: number; attachmentId?: string; pageId?: string; title: string; cited: boolean; at?: number; page?: number }
/** 한 턴 — 200 이면 사건을 읽고 · 아니면 상태와 본문. */
async function turn(who: Actor, body: Record<string, unknown>) {
  const now = farDay()
  const res = await aiChatResponse(who.ctx, body, new AbortController().signal, { config, now: () => now })
  const raw = await res.text()
  if (res.status !== 200) return { status: res.status, error: (JSON.parse(raw) as { error?: string }).error ?? null, sessionId: '', sources: [] as FileSource[], messageId: '' }
  const parser = createSseParser()
  const es = [...parser.push(raw), ...parser.end()]
  const opened = dataOf(es, 'session') as { sessionId: string }
  const done = dataOf(es, 'done') as { sources: FileSource[]; messageId: string } | null
  assert.ok(done !== null, raw)
  return { status: 200, error: null, sessionId: opened.sessionId, sources: done.sources, messageId: done.messageId }
}

const usageCount = async (ws: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1`, [ws]))[0]!.n
const filesOf = async (who: Actor) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [who.ctx.workspaceId, who.userId]))[0]!.n

async function aiWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('파일 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

async function upload(who: Actor, name: string, bytes: Uint8Array) {
  const res = await addChatFile(who.ctx, { name, bytes })
  assert.ok(res.ok, JSON.stringify(res))
  return res.value
}

describe('① · ② 올리기 — 읽은 글만 · 공급자 없이 · 읽지 못하면 줄이 없다', () => {
  test('★ DOCX 를 올리면 읽은 글이 초안으로 남는다(원본 바이트 없음) · 목록 · 구절 · 지우기 · 응답을 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const usedBefore = await usageCount(ws)
    const calledBefore = fake.requests.length
    const bytes = docx(['3분기 매출 보고서', '매출은 12% 늘었다'])
    const file = await upload(owner, '보고서.docx', bytes)
    assert.equal(file.format, 'docx')
    assert.equal(file.bytes, bytes.byteLength)
    assert.equal(file.truncated, false)
    const stored = await query<{ content: string; session_id: string | null; image: Buffer | null }>(
      `SELECT content, session_id, image FROM ai_chat_attachment WHERE id = $1`,
      [file.id],
    )
    assert.equal(stored[0]!.content, '3분기 매출 보고서\n매출은 12% 늘었다')
    assert.equal(stored[0]!.session_id, null, '보내기 전에는 초안')
    // 원본 바이트 칸은 그림(FI-3 · 0173)만의 것 — 글 파일의 줄에는 비어 있다(CHECK ck_ai_chat_attachment_kind 가 막는다)
    assert.equal(stored[0]!.image, null, '글 파일은 원본 바이트를 두지 않는다')
    assert.equal(await usageCount(ws), usedBefore, '★ 읽기는 응답을 쓰지 않는다(예약 없음)')
    assert.equal(fake.requests.length, calledBefore, '★ 공급자를 부르지 않는다')

    assert.deepEqual((await listChatFiles(owner.ctx, null))!.map((f) => f.id), [file.id])
    const excerpt = await readChatFile(owner.ctx, file.id, 11)
    assert.equal(excerpt?.excerpt, '매출은 12% 늘었다')
    assert.equal(excerpt?.more, false)
    assert.equal(await deleteChatFile(owner.ctx, file.id), true)
    assert.deepEqual(await listChatFiles(owner.ctx, null), [])
  })

  test('★ 읽지 못하면 까닭과 함께 거부하고 줄을 남기지 않는다 — PDF 를 .txt 로 · 암호 DOCX · 빈 DOCX · 20 MiB 초과 · 모르는 형식 · 게스트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const reasons = []
    for (const [name, bytes] of [
      ['notes.txt', enc.encode('%PDF-1.7\n1 0 obj\n<< >>\nendobj\n')],
      ['secret.docx', Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])],
      ['blank.docx', docx(['', '   '])],
      ['big.txt', new Uint8Array(20 * 1024 * 1024 + 1).fill(0x61)],
      // 모르는 형식 — 그림은 FI-3 의 길이라(`chat-images.db.test.ts`) ZIP 으로 본다(ZIP 은 아직 — FI-0 ⑧)
      ['bundle.zip', Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])],
      ['old.doc', enc.encode('x')],
      ['empty.txt', new Uint8Array(0)],
    ] as const) {
      const res = await addChatFile(owner.ctx, { name, bytes })
      reasons.push(res.ok ? 'ok' : res.reason)
    }
    assert.deepEqual(reasons, ['content_mismatch', 'encrypted', 'empty', 'too_large', 'unsupported_type', 'legacy_office', 'empty_file'])
    assert.equal(await filesOf(owner), 0, '읽지 못한 파일은 줄이 없다')
    const guest = await joinAs(ws, await createUser('파일 손님'), 'guest')
    const byGuest = await addChatFile(guest.ctx, { name: 'a.txt', bytes: enc.encode('안녕') })
    assert.deepEqual(byGuest, { ok: false, reason: 'forbidden' })
    assert.deepEqual(await listChatFiles(guest.ctx, null), [])
  })
})

describe('③ 주인만 — 남의 파일은 없는 것과 같다', () => {
  test('★ 다른 멤버는 남의 파일을 읽지 · 지우지 못하고 남의 대화의 파일 목록을 보지 못한다 · 남의 초안을 턴에 실으면 404(예약 전)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const mine = await upload(owner, '비밀 계획.md', enc.encode('# 비밀\n파인애플 작전은 금요일'))
    assert.equal(await readChatFile(member.ctx, mine.id, 0), null, '★ 남의 파일의 구절을 읽지 못한다')
    assert.equal(await deleteChatFile(member.ctx, mine.id), false)
    assert.deepEqual(await listChatFiles(member.ctx, null), [], '남의 초안은 목록에 없다')
    const usedBefore = await usageCount(ws)
    const stolen = await turn(member, { message: '이 파일 요약', attachments: [mine.id] })
    assert.equal(stolen.status, 404)
    assert.equal(stolen.error, 'attachment_not_found')
    assert.equal(await usageCount(ws), usedBefore, '예약 전에 거부한다')
    // 주인의 대화 — 남은 그 목록을 보지 못한다
    const asked = await turn(owner, { message: '[1] 파인애플 작전 언제?', attachments: [mine.id] })
    assert.equal(asked.status, 200)
    assert.equal(await listChatFiles(member.ctx, asked.sessionId), null, '★ 남의 대화의 파일 목록은 404')
    assert.deepEqual((await listChatFiles(owner.ctx, asked.sessionId))!.map((f) => f.id), [mine.id])
    assert.equal((await readChatFile(owner.ctx, mine.id, 0))?.attachment.id, mine.id, '주인은 읽는다')
  })
})

describe('④ 상한', () => {
  test('★ 한 질문에 넷 — 다섯이면 400 · 저장은 던진다 · 대화 스물 — 스물한째는 409(예약 전)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const ids = async (n: number, tag: string) => {
      const out: string[] = []
      for (let i = 0; i < n; i += 1) out.push((await upload(owner, `${tag}-${i}.csv`, enc.encode(`칸,값\n${tag},${i}`))).id)
      return out
    }
    const five = await ids(5, '다섯')
    const tooMany = await turn(owner, { message: '다섯 개', attachments: five })
    assert.equal(tooMany.status, 400)
    assert.equal(tooMany.error, 'invalid_input')
    await assert.rejects(withTransaction((tx) => bindChatFiles(tx, owner.ctx, '00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000', five)))
    for (const id of five) await deleteChatFile(owner.ctx, id)

    const first = await turn(owner, { message: '첫 묶음', attachments: await ids(4, '가') })
    assert.equal(first.status, 200)
    for (const tag of ['나', '다', '라', '마']) {
      const more = await turn(owner, { sessionId: first.sessionId, message: `${tag} 묶음`, attachments: await ids(4, tag) })
      assert.equal(more.status, 200)
    }
    assert.equal((await listChatFiles(owner.ctx, first.sessionId))!.length, 20)
    const usedBefore = await usageCount(ws)
    const over = await turn(owner, { sessionId: first.sessionId, message: '하나 더', attachments: await ids(1, '바') })
    assert.equal(over.status, 409)
    assert.equal(over.error, 'chat_files_full')
    assert.equal(await usageCount(ws), usedBefore, '예약 전에 거부한다')
  })

  test('★ 초안 스물 — 스물한째는 too_many_files · 하루 지난 초안은 올릴 때 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    for (let i = 0; i < 20; i += 1) await upload(owner, `메모 ${i}.txt`, enc.encode(`메모 ${i}`))
    assert.deepEqual(await addChatFile(owner.ctx, { name: '하나 더.txt', bytes: enc.encode('더') }), { ok: false, reason: 'too_many_files' })
    await query(`UPDATE ai_chat_attachment SET created_at = now() - interval '25 hours' WHERE workspace_id = $1 AND user_id = $2`, [owner.ctx.workspaceId, owner.userId])
    assert.deepEqual(await listChatFiles(owner.ctx, null), [], '하루 지난 초안은 목록에 없다')
    await upload(owner, '새것.txt', enc.encode('새것'))
    assert.equal(await filesOf(owner), 1, '올릴 때 하루 지난 초안을 지웠다')
  })
})

describe('⑤ 턴 — 파일이 출처가 된다', () => {
  test('★ 붙인 파일의 글이 공급자에게 가고 답의 출처에 파일이 [1] 로(인용) · 질문에 묶인다 · 다시 열면 칩과 파일 출처 · 지우면 "지운 파일"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const file = await upload(owner, '분기 보고서.docx', docx(['분기 보고서', '두리안 매출은 3억이다']))
    const asked = await turn(owner, { message: '[1] 두리안 매출 알려줘', attachments: [file.id] })
    assert.equal(asked.status, 200)
    const sent = sentText()
    assert.match(sent, /\(file\) 분기 보고서\.docx/, '파일의 머리 줄')
    assert.match(sent, /두리안 매출은 3억이다/, '★ 파일의 글이 공급자에게 갔다')
    const cited = asked.sources.find((s) => s.attachmentId === file.id)
    assert.ok(cited !== undefined, JSON.stringify(asked.sources))
    assert.equal(cited.n, 1)
    assert.equal(cited.cited, true, '★ 답의 [1] 이 파일을 인용했다')
    assert.equal(cited.title, '분기 보고서.docx')
    const bound = await query<{ session_id: string; role: string }>(
      `SELECT a.session_id, m.role FROM ai_chat_attachment a JOIN ai_chat_message m ON m.id = a.message_id WHERE a.id = $1`,
      [file.id],
    )
    assert.equal(bound[0]?.session_id, asked.sessionId)
    assert.equal(bound[0]?.role, 'user', '질문에 묶인다')

    // 이어 묻기 — 붙이지 않아도 그 대화의 파일이 출처다
    const again = await turn(owner, { sessionId: asked.sessionId, message: '[1] 두리안 다시' })
    assert.ok(again.sources.some((s) => s.attachmentId === file.id && s.cited), JSON.stringify(again.sources))

    const view = await getChatSession(owner.ctx, asked.sessionId)
    const question = view!.messages.find((m) => m.role === 'user')!
    assert.deepEqual(question.attachments?.map((a) => a.name), ['분기 보고서.docx'])
    const answer = view!.messages.find((m) => m.role === 'assistant')!
    assert.deepEqual(answer.sources.filter((s) => 'attachmentId' in s).map((s) => s.viewable), [true])
    // 페이지로 저장 — 파일의 [n] 은 글 그대로(링크 없음)
    const saved = await saveChatAnswerAsPage(owner.ctx, answer.id, {})
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.equal(saved.value.linked, 0)

    assert.equal(await deleteChatFile(owner.ctx, file.id), true)
    const after = await getChatSession(owner.ctx, asked.sessionId)
    assert.deepEqual(after!.messages.find((m) => m.role === 'assistant')!.sources.filter((s) => 'attachmentId' in s).map((s) => s.viewable), [false])
  })

  test('★ 긴 파일은 머리 + 질문의 낱말이 걸린 곳 — 걸린 구절의 `at` 으로 그 자리를 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const lines = Array.from({ length: 400 }, (_, i) => (i === 300 ? '람부탄 출하는 화요일이다' : `채움 줄 ${i} 은 아무 뜻이 없는 글이다`))
    const file = await upload(owner, '긴 기록.txt', enc.encode(lines.join('\n')))
    const asked = await turn(owner, { message: '[1][2] 람부탄 출하 언제?', attachments: [file.id] })
    assert.equal(asked.status, 200)
    const fileSources = asked.sources.filter((s) => s.attachmentId === file.id)
    assert.ok(fileSources.length >= 2, JSON.stringify(asked.sources))
    assert.equal(fileSources[0]!.at, 0, '머리는 늘 싣는다')
    const hit = fileSources.find((s) => (s.at ?? 0) > 0)!
    assert.ok(hit !== undefined)
    const excerpt = await readChatFile(owner.ctx, file.id, hit.at!)
    assert.ok(excerpt!.excerpt.includes('람부탄 출하는 화요일이다'), excerpt!.excerpt.slice(0, 200))
    assert.match(sentText(), /람부탄 출하는 화요일이다/)
    assert.doesNotMatch(sentText(), /채움 줄 200 /, '파일 전체를 싣지 않는다')
  })
})

describe('⑦ PDF(FI-2)', () => {
  test('★ PDF 를 올리면 쪽 머리 줄과 함께 읽은 글이 초안으로 남는다(원본 없음) · 주인만 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const bytes = buildPdf([['3분기 매출 보고서', '매출은 12% 늘었다'], SCANNED_PAGE, ['셋째 쪽: 망고 단가는 1,200원']])
    const file = await upload(owner, '분기 보고서.pdf', bytes)
    assert.equal(file.format, 'pdf')
    assert.equal(file.bytes, bytes.byteLength, '올린 바이트 수(파서가 버퍼를 떼어 가지 않았다)')
    assert.equal(file.truncated, false)
    const stored = await query<{ content: string }>(`SELECT content FROM ai_chat_attachment WHERE id = $1`, [file.id])
    assert.equal(stored[0]!.content, '[페이지 1]\n3분기 매출 보고서\n매출은 12% 늘었다\n\n[페이지 2: 글 없음]\n\n[페이지 3]\n셋째 쪽: 망고 단가는 1,200원')
    assert.equal(await readChatFile(member.ctx, file.id, 0), null, '★ 남의 PDF 는 읽지 못한다')
    assert.equal((await readChatFile(owner.ctx, file.id, stored[0]!.content.indexOf('[페이지 3]')))?.excerpt, '[페이지 3]\n셋째 쪽: 망고 단가는 1,200원')
  })

  test('★ 턴 — PDF 의 글이 공급자에게 가고 답이 그 파일을 쪽(p. 2)과 함께 인용한다 · 다시 열어도 쪽이 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    // 1쪽이 몫(6,000자)보다 길다 — 머리(1쪽) + 낱말이 걸린 곳(2쪽)으로 나뉜다
    const filler = Array.from({ length: 300 }, (_, i) => `채움 ${i} 줄의 아무 뜻 없는 글`)
    const file = await upload(owner, '출하 계획.pdf', buildPdf([filler, ['람부탄 출하는 화요일이다', '담당은 김 대리']]))
    const asked = await turn(owner, { message: '[2] 람부탄 출하 언제?', attachments: [file.id] })
    assert.equal(asked.status, 200)
    const sent = sentText()
    assert.match(sent, /\[2\] \(file\) 출하 계획\.pdf · p\. 2\n\[페이지 2\]\n람부탄 출하는 화요일이다/, '★ PDF 의 글이 쪽과 함께 공급자에게 갔다')
    const fileSources = asked.sources.filter((s) => s.attachmentId === file.id)
    assert.deepEqual(fileSources.map((s) => [s.n, s.page, s.cited]), [[1, 1, false], [2, 2, true]], JSON.stringify(asked.sources))
    const view = await getChatSession(owner.ctx, asked.sessionId)
    const answer = view!.messages.find((m) => m.role === 'assistant')!
    const reopened = answer.sources.find((s) => s.n === 2)
    assert.ok(reopened !== undefined && 'attachmentId' in reopened && reopened.page === 2 && reopened.viewable, JSON.stringify(answer.sources))
    const excerpt = await readChatFile(owner.ctx, file.id, (reopened as { at: number }).at)
    assert.ok(excerpt!.excerpt.startsWith('람부탄 출하는 화요일이다'), excerpt!.excerpt.slice(0, 80))
  })

  test('★ 스캔한 PDF(글 층 없음) · 암호 PDF 는 까닭과 함께 거부하고 줄을 남기지 않는다(응답도 쓰지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const usedBefore = await usageCount(ws)
    assert.deepEqual(await addChatFile(owner.ctx, { name: '스캔.pdf', bytes: buildPdf([SCANNED_PAGE, SCANNED_PAGE]) }), { ok: false, reason: 'no_text_layer' })
    assert.deepEqual(await addChatFile(owner.ctx, { name: '잠김.pdf', bytes: buildPdf([['비밀']], { encrypted: true }) }), { ok: false, reason: 'encrypted' })
    assert.deepEqual(await addChatFile(owner.ctx, { name: '가짜.pdf', bytes: enc.encode('그냥 글') }), { ok: false, reason: 'content_mismatch' })
    assert.equal(await filesOf(owner), 0, '★ 읽지 못한 PDF 는 줄이 없다')
    assert.equal(await usageCount(ws), usedBefore)
  })
})

describe('⑥ 지우면 함께', () => {
  test('★ 대화를 지우면 붙인 파일도 없어진다(초안은 남는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const sent = await upload(owner, '보낸 것.json', enc.encode('{"과일":"망고"}'))
    const draft = await upload(owner, '초안.tsv', enc.encode('가\t나'))
    const asked = await turn(owner, { message: '망고?', attachments: [sent.id] })
    assert.equal(asked.status, 200)
    assert.equal(await deleteChatSession(owner.ctx, asked.sessionId), true)
    assert.equal(await readChatFile(owner.ctx, sent.id, 0), null)
    assert.deepEqual((await listChatFiles(owner.ctx, null))!.map((f) => f.id), [draft.id])
  })
})
