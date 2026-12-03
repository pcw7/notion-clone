/**
 * AI 채팅에 페이지에 있는 파일 넣기 · 보관 정리 (FI-4 · F-10-16 범위 A · DB · 진짜 공급자를 부르지 않는다 — 가짜 공급자만)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4] · [보강 FI-0] · 마이그레이션 0174
 *
 *   ① 붙이기 — 지금 볼 수 있는 페이지가 가리키는 파일이면 출처(페이지 · 파일)를 적은 초안 · 읽은 글 · 목록 · 다른 페이지의 파일 id ·
 *      볼 수 없는 페이지 · 휴지통의 페이지는 모두 404 `not_found` 이고 **저장소를 읽지 않는다**
 *   ② 같은 길 — 초안 스물 · 그림 모델이 없으면 그림 거부(올리기와 같은 상한 · 같은 까닭) · 같은 파일은 초안에 · 그 대화에 한 번(409)
 *   ③ 다시 보기 — 볼 수 없게 되면 다음 턴의 프롬프트에 그 파일의 글 · 이름이 없다 · 열 때 `droppedFiles`(id 만) · 구절(`?at=`) 404 · 썸네일 404 ·
 *      다시 열면 "볼 수 없게 된 파일"(이름 없이) · 올린 파일은 그대로
 *   ④ 정리 작업(`ai_chat_file_gc`) — 하루 지난 초안은 모두의 것을 지운다(하루 안 · 보낸 것은 둔다) · 30일 지난 보낸 그림의 바이트를 비운다
 *      (표지 · 썸네일 410 · 30일 안 · 글 파일은 그대로) · 한 판의 상한과 `more` · 두 번 돌려도 같다
 *
 * 반사실(HANDOFF 에 적는다): 턴마다 다시 보는 조건(`usableSql`)을 빼면 ③ 이 떨어진다 · 붙일 때 "그 페이지가 가리킨다" 조건을 빼면 ① 이 떨어진다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_KEY, FAKE_AI_MODEL, FAKE_AI_VISION_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { pngBytes } from '../testing/image-fixtures.ts'
import { runChatFileGc } from './chat-file-gc.ts'
import { addChatFile, chatImageResponse, listChatFiles, readChatFile } from './chat-files.ts'
import { aiChatResponse } from './chat-http.ts'
import { addChatFileFromPage, listChatPageFiles } from './chat-page-files.ts'
import { getChatSession } from './chat-store.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { createSseParser, type SseEvent } from './sse.ts'
import { setAiEnabled } from './usage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fake: FakeAiProvider
let config: AiConfig
let vision: AiConfig

/** 읽은 횟수를 세는 메모리 저장소 — "판정 전에 저장소를 읽지 않는다"를 센다. */
const store = new Map<string, Uint8Array>()
let reads = 0
const countingStorage: FileStorage = {
  kind: 'memory-counting',
  async put(key, bytes) {
    store.set(key, bytes)
  },
  async read(key) {
    reads += 1
    return store.get(key) ?? null
  },
  async remove(key) {
    store.delete(key)
  },
}

before(async () => {
  fake = await startFakeAiProvider()
  process.env.AI_BASE_URL = fake.baseUrl
  process.env.AI_API_KEY = FAKE_AI_KEY
  process.env.AI_MODEL = FAKE_AI_MODEL
  process.env.AI_DAILY_CAP = '10000000'
  delete process.env.AI_VISION_MODEL
  config = readAiConfig()!
  assert.equal(config.baseUrl, fake.baseUrl, '환경이 가짜 공급자를 가리킨다')
  vision = { ...config, visionModel: FAKE_AI_VISION_MODEL }
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(countingStorage)
})

after(async () => {
  setFileStorage(null)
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
const sentText = () =>
  (fake.requests.at(-1)!.body.messages as { content: unknown }[]).map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n')

type Source = { n: number; attachmentId?: string; title: string; cited: boolean }
async function turn(who: Actor, body: Record<string, unknown>, cfg: AiConfig = config) {
  const now = farDay()
  const res = await aiChatResponse(who.ctx, body, new AbortController().signal, { config: cfg, now: () => now })
  const raw = await res.text()
  if (res.status !== 200) {
    return { status: res.status, error: (JSON.parse(raw) as { error?: string }).error ?? null, sessionId: '', sources: [] as Source[], droppedFiles: undefined }
  }
  const parser = createSseParser()
  const es = [...parser.push(raw), ...parser.end()]
  const opened = dataOf(es, 'session') as { sessionId: string; droppedFiles?: string[] }
  const done = dataOf(es, 'done') as { sources: Source[] } | null
  assert.ok(done !== null, raw)
  return { status: 200, error: null, sessionId: opened.sessionId, sources: done.sources, droppedFiles: opened.droppedFiles }
}

const usageCount = async (ws: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1`, [ws]))[0]!.n
const rowsOf = async (who: Actor) =>
  (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [who.ctx.workspaceId, who.userId]))[0]!.n

async function aiWorkspace() {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const member = await joinAs(fx.workspaceId, await createUser('페이지 파일 멤버'), 'member')
  return { ws: fx.workspaceId, owner: fx.owner, member }
}

/** 워크스페이스에 파일을 올린다(블록의 파일과 같은 길 — `uploadFile`). */
async function putFile(who: Actor, name: string, bytes: Uint8Array, mime: string): Promise<string> {
  const up = await uploadFile(who.ctx, { bytes, mime, originalName: name, kind: 'file' })
  assert.ok(up.ok, JSON.stringify(up))
  return up.file.id
}

const fileBlock = (fileId: string, type: 'file' | 'image' = 'file'): EditorBlock => ({
  id: randomUUID(),
  type,
  title: [],
  properties: { source: { type: 'file', file_id: fileId } },
  format: {},
  children: [],
})
const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

/** 워크스페이스 최상위 페이지(모두가 본다) — 본문에 그 파일 블록들. */
async function pageWithFiles(who: Actor, title: string, blocks: EditorBlock[]): Promise<string> {
  const id = (await createPage(who.ctx, { title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id as BlockId, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

/** 그 페이지를 소유자만 보게 한다 — 상속을 끊고 모두의 권한을 뺀다. */
async function ownerOnly(owner: Actor, pageId: string): Promise<void> {
  assert.ok((await stopInheriting(owner.ctx, pageId)).ok)
  assert.ok((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok)
  const revoked = await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })
  assert.ok(revoked.ok, JSON.stringify(revoked))
}

const MEMO = '망고 납품은 금요일 오전 열 시다. 창고는 동문 쪽.'

describe('① 붙이기 — 볼 수 있는 페이지가 가리키는 파일만', () => {
  test('★ 볼 수 있는 페이지의 파일 → 출처를 적은 초안 · 읽은 글 · 목록 · 공급자를 부르지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await aiWorkspace()
    const fileId = await putFile(owner, '납품 메모.txt', enc.encode(MEMO), 'text/plain')
    const page = await pageWithFiles(owner, '납품 자료', [para('아래 파일'), fileBlock(fileId)])

    const listed = await listChatPageFiles(member.ctx, page)
    assert.ok(listed.ok, JSON.stringify(listed))
    assert.equal(listed.value.page.title, '납품 자료')
    assert.deepEqual(listed.value.files, [{ fileId, name: '납품 메모.txt', bytes: enc.encode(MEMO).byteLength, where: 'body', image: false }])

    const usedBefore = await usageCount(ws)
    const calledBefore = fake.requests.length
    const added = await addChatFileFromPage(member.ctx, { pageId: page, fileId, sessionId: null })
    assert.ok(added.ok, JSON.stringify(added))
    assert.equal(added.value.name, '납품 메모.txt')
    assert.equal(added.value.format, 'text')
    assert.equal(added.value.unavailable, undefined)
    const row = (
      await query<{ source_page_id: string; source_file_id: string; content: string; session_id: string | null }>(
        `SELECT source_page_id, source_file_id, content, session_id FROM ai_chat_attachment WHERE id = $1`,
        [added.value.id],
      )
    )[0]!
    assert.deepEqual([row.source_page_id, row.source_file_id, row.session_id], [page, fileId, null], '★ 출처(페이지 · 파일)를 적은 초안')
    assert.match(row.content, /망고 납품은 금요일/, '★ 올리기와 같은 읽기 — 읽은 글')
    assert.equal((await readChatFile(member.ctx, added.value.id, 0))?.attachment.id, added.value.id, '구절을 읽는다')
    assert.deepEqual((await listChatFiles(member.ctx, null))?.map((f) => f.id), [added.value.id])
    assert.equal(await usageCount(ws), usedBefore, '예약 없음')
    assert.equal(fake.requests.length, calledBefore, '공급자를 부르지 않는다')
  })

  test('★ 다른 페이지의 파일 id · 볼 수 없는 페이지 · 휴지통의 페이지 · 없는 것 → 모두 404 not_found · 저장소를 읽지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const here = await putFile(owner, '여기.txt', enc.encode('여기 파일'), 'text/plain')
    const there = await putFile(owner, '저기.txt', enc.encode('저기 파일 — 다른 페이지'), 'text/plain')
    const loose = await putFile(owner, '어디에도.txt', enc.encode('어느 페이지에도 없다'), 'text/plain')
    const pageA = await pageWithFiles(owner, '가 페이지', [fileBlock(here)])
    const pageB = await pageWithFiles(owner, '나 페이지', [fileBlock(there)])
    const hidden = await pageWithFiles(owner, '숨은 페이지', [fileBlock(loose)])
    await ownerOnly(owner, hidden)
    const trashed = await pageWithFiles(owner, '버린 페이지', [fileBlock(loose)])
    assert.equal((await trashPage(owner.ctx, trashed as BlockId)).pageId, trashed)

    const readsBefore = reads
    const notFound = { ok: false, reason: 'not_found' }
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: pageA, fileId: there, sessionId: null }), notFound, '★ 다른 페이지의 파일 id')
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: pageA, fileId: loose, sessionId: null }), notFound, '어느 페이지에도 없는 파일')
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: hidden, fileId: loose, sessionId: null }), notFound, '★ 볼 수 없는 페이지')
    assert.deepEqual(await addChatFileFromPage(owner.ctx, { pageId: trashed, fileId: loose, sessionId: null }), notFound, '★ 휴지통의 페이지(주인이라도)')
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: randomUUID(), fileId: here, sessionId: null }), notFound, '없는 페이지')
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: 'x', fileId: here, sessionId: null }), notFound, 'id 가 아니다')
    const other = await aiWorkspace()
    assert.deepEqual(await addChatFileFromPage(member.ctx, { pageId: pageA, fileId: here, sessionId: (await turn(other.owner, { message: '안녕' })).sessionId }), notFound, '남의 대화')
    assert.equal(reads, readsBefore, '★ 판정 전에 저장소를 읽지 않는다')
    assert.equal(await rowsOf(member), 0, '줄이 없다')

    assert.deepEqual(await listChatPageFiles(member.ctx, hidden), notFound, '볼 수 없는 페이지의 목록')
    assert.deepEqual(await listChatPageFiles(owner.ctx, trashed), notFound, '휴지통의 페이지의 목록')
    // 다른 워크스페이스의 사람은 그 페이지를 모른다
    assert.deepEqual(await addChatFileFromPage(other.owner.ctx, { pageId: pageB, fileId: there, sessionId: null }), notFound, '다른 워크스페이스')
    // 같은 페이지의 맞는 파일은 붙는다(위 거부가 우연이 아니다)
    assert.ok((await addChatFileFromPage(member.ctx, { pageId: pageB, fileId: there, sessionId: null })).ok)
  })
})

describe('② 같은 길 — 올리기와 같은 상한 · 같은 파일은 한 번', () => {
  test('★ 초안 스물 · 그림 모델이 없으면 그림 거부 · 같은 파일은 초안에 한 번 · 그 대화에 한 번(새 대화는 된다) · 대화에 이미 있으면 턴이 409', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await aiWorkspace()
    const memo = await putFile(owner, '메모.txt', enc.encode(MEMO), 'text/plain')
    const picture = await putFile(owner, '포장.png', pngBytes(), 'image/png')
    const page = await pageWithFiles(owner, '자료', [fileBlock(memo), fileBlock(picture, 'image')])

    assert.deepEqual(await addChatFileFromPage(owner.ctx, { pageId: page, fileId: picture, sessionId: null }, { visionModel: null }), {
      ok: false,
      reason: 'vision_unavailable',
    }, '★ 그림 모델이 없으면 그림을 받지 않는다(올리기와 같은 까닭)')
    const image = await addChatFileFromPage(owner.ctx, { pageId: page, fileId: picture, sessionId: null }, { visionModel: FAKE_AI_VISION_MODEL })
    assert.ok(image.ok && image.value.format === 'png', JSON.stringify(image))

    const first = await addChatFileFromPage(owner.ctx, { pageId: page, fileId: memo, sessionId: null })
    assert.ok(first.ok)
    assert.deepEqual(await addChatFileFromPage(owner.ctx, { pageId: page, fileId: memo, sessionId: null }), { ok: false, reason: 'already_attached' }, '★ 초안에 이미 있다')

    const sent = await turn(owner, { message: '[1] 납품일은?', attachments: [first.value.id] })
    assert.equal(sent.status, 200)
    assert.deepEqual(await addChatFileFromPage(owner.ctx, { pageId: page, fileId: memo, sessionId: sent.sessionId }), { ok: false, reason: 'already_attached' }, '★ 그 대화에 이미 있다')
    // 새 대화의 초안은 된다 — 그것을 이미 그 파일이 있는 대화로 보내면 예약 전에 409
    const again = await addChatFileFromPage(owner.ctx, { pageId: page, fileId: memo, sessionId: null })
    assert.ok(again.ok, JSON.stringify(again))
    const usedBefore = await usageCount(ws)
    const repeated = await turn(owner, { message: '또?', attachments: [again.value.id], sessionId: sent.sessionId })
    assert.deepEqual([repeated.status, repeated.error], [409, 'already_attached'])
    assert.equal(await usageCount(ws), usedBefore, '예약 전에 거부한다')

    // 초안 스물 — 올린 것과 페이지의 것을 함께 센다
    await query(`DELETE FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL`, [ws, owner.userId])
    for (let i = 0; i < 20; i += 1) assert.ok((await addChatFile(owner.ctx, { name: `메모 ${i}.txt`, bytes: enc.encode(`메모 ${i}`) })).ok)
    assert.deepEqual(await addChatFileFromPage(owner.ctx, { pageId: page, fileId: memo, sessionId: null }), { ok: false, reason: 'too_many_files' }, '★ 초안 스물')
  })
})

describe('③ 다시 보기 — 볼 수 없게 되면 빠진다', () => {
  test('★ 권한을 빼면 다음 턴의 프롬프트에 그 파일의 글 · 이름이 없다 · droppedFiles · 구절 404 · 썸네일 404 · 다시 열면 이름 없이 · 올린 파일은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const secret = await putFile(owner, '두리안 계약.txt', enc.encode('두리안 단가는 킬로당 구천 원이다.'), 'text/plain')
    const picture = await putFile(owner, '두리안 사진.png', pngBytes(), 'image/png')
    const page = await pageWithFiles(owner, '계약 자료', [fileBlock(secret), fileBlock(picture, 'image')])

    const fromPage = await addChatFileFromPage(member.ctx, { pageId: page, fileId: secret, sessionId: null })
    assert.ok(fromPage.ok)
    const mine = await addChatFile(member.ctx, { name: '내 메모.txt', bytes: enc.encode('자몽 회의는 화요일이다.') })
    assert.ok(mine.ok)
    const first = await turn(member, { message: '[1] [2] 정리해 줘', attachments: [fromPage.value.id, mine.value.id] })
    assert.equal(first.status, 200)
    assert.match(sentText(), /두리안 단가는 킬로당 구천 원/, '전제 — 볼 수 있을 때는 간다')
    assert.ok(first.sources.some((s) => s.attachmentId === fromPage.value.id && s.cited), '전제 — 파일이 인용됐다')
    const imageDraft = await addChatFileFromPage(member.ctx, { pageId: page, fileId: picture, sessionId: null }, { visionModel: FAKE_AI_VISION_MODEL })
    assert.ok(imageDraft.ok)
    assert.equal((await chatImageResponse(member.ctx, imageDraft.value.id)).status, 200, '전제 — 썸네일')

    await ownerOnly(owner, page)

    const second = await turn(member, { message: '다시 정리', sessionId: first.sessionId })
    assert.equal(second.status, 200)
    const prompt = sentText()
    assert.doesNotMatch(prompt, /두리안/, '★ 볼 수 없게 된 파일의 글 · 이름이 프롬프트에 없다')
    assert.match(prompt, /자몽 회의는 화요일/, '★ 올린 파일은 그대로 간다')
    assert.deepEqual(second.droppedFiles, [fromPage.value.id], '★ 열 때 빠진 파일(id 만)')
    assert.ok(!second.sources.some((s) => s.attachmentId === fromPage.value.id), '출처에도 없다')

    assert.equal(await readChatFile(member.ctx, fromPage.value.id, 0), null, '★ 구절(?at=) 404')
    assert.equal((await readChatFile(member.ctx, mine.value.id, 0))?.attachment.id, mine.value.id, '올린 파일의 구절은 읽는다')
    assert.equal((await chatImageResponse(member.ctx, imageDraft.value.id)).status, 404, '★ 썸네일 404')
    const drafts = (await listChatFiles(member.ctx, null)) ?? []
    assert.deepEqual(drafts.map((d) => [d.id, d.name, d.unavailable]), [[imageDraft.value.id, '', 'unviewable']], '초안 칩 — 이름 없이 "볼 수 없게 된 파일"')

    const reopened = await getChatSession(member.ctx, first.sessionId)
    assert.ok(reopened !== null)
    const chips = reopened.messages[0]!.attachments ?? []
    assert.deepEqual(
      chips.map((c) => [c.id, c.name, c.unavailable ?? null]),
      [
        [fromPage.value.id, '', 'unviewable'],
        [mine.value.id, '내 메모.txt', null],
      ],
      '★ 다시 열면 이름 없이 "볼 수 없게 된 파일" · 올린 파일은 그대로',
    )
    const source = reopened.messages[1]!.sources.find((s) => 'attachmentId' in s && s.attachmentId === fromPage.value.id)
    assert.deepEqual([source?.title, source?.viewable, source?.gone], ['', false, 'unviewable'], '파일 출처도 제목 없이')
    assert.doesNotMatch(JSON.stringify(reopened), /두리안/, '열어 본 대화 어디에도 이름이 없다')

    // 다시 볼 수 있게 되면 돌아온다(줄은 그대로였다)
    assert.ok((await grantAccess(owner.ctx, page, { type: 'user', id: member.userId }, 'view')).ok)
    assert.equal((await readChatFile(member.ctx, fromPage.value.id, 0))?.attachment.name, '두리안 계약.txt')
  })
})

describe('④ 정리 작업 — 하루 지난 초안 · 30일 지난 그림의 바이트', () => {
  const dbNow = async () => (await query<{ now: Date }>(`SELECT now() AS now`))[0]!.now
  const age = (id: string, interval: string) => query(`UPDATE ai_chat_attachment SET created_at = now() - $2::interval WHERE id = $1`, [id, interval])
  /** 남은 것이 없을 때까지 — 다른 시험이 남긴 오래된 줄이 먼저 갈 수 있다. */
  async function sweep(now: Date) {
    let total = { drafts: 0, images: 0 }
    for (let i = 0; i < 50; i += 1) {
      const r = await runChatFileGc(now)
      total = { drafts: total.drafts + r.drafts, images: total.images + r.images }
      if (!r.more) return total
    }
    throw new Error('정리 작업이 끝나지 않는다')
  }
  type Row = { id: string; has_image: boolean; purged: Date | null; content: string | null; name: string }
  const rowOf = async (id: string) =>
    (await query<Row>(`SELECT id, image IS NOT NULL AS has_image, image_purged_at AS purged, content, name FROM ai_chat_attachment WHERE id = $1`, [id]))[0] ?? null

  test('★ 하루 지난 초안은 모두의 것을 지운다 · 하루 안 · 보낸 것은 둔다 · 한 판의 상한과 more', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await aiWorkspace()
    const old1 = await addChatFile(owner.ctx, { name: '옛 초안.txt', bytes: enc.encode('옛') })
    const old2 = await addChatFile(member.ctx, { name: '남의 옛 초안.txt', bytes: enc.encode('옛') })
    const young = await addChatFile(owner.ctx, { name: '새 초안.txt', bytes: enc.encode('새') })
    const bound = await addChatFile(owner.ctx, { name: '보낸 것.txt', bytes: enc.encode('보냄') })
    assert.ok(old1.ok && old2.ok && young.ok && bound.ok)
    assert.equal((await turn(owner, { message: '[1] 봐', attachments: [bound.value.id] })).status, 200)
    await age(old1.value.id, '25 hours')
    await age(old2.value.id, '26 hours')
    await age(young.value.id, '23 hours')
    await age(bound.value.id, '40 days')

    const now = await dbNow()
    const one = await runChatFileGc(now, { batch: 1 })
    assert.equal(one.drafts, 1, '한 판의 상한')
    assert.equal(one.more, true, '★ 상한을 채웠으면 more — 일이 1분 뒤에 다시 돈다')
    await sweep(now)
    assert.equal(await rowOf(old1.value.id), null, '★ 하루 지난 초안')
    assert.equal(await rowOf(old2.value.id), null, '★ 남의 것도(모두의 초안)')
    assert.ok((await rowOf(young.value.id)) !== null, '★ 하루 안의 초안은 둔다')
    assert.ok((await rowOf(bound.value.id)) !== null, '★ 보낸 것은 아무리 오래돼도 둔다(글 파일)')
  })

  test('★ 30일 지난 보낸 그림의 바이트를 비운다 · 표지 · 썸네일 410 · 다시 열면 "보관 기간이 지난 그림" · 30일 안 · 글은 그대로 · 두 번 돌려도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await aiWorkspace()
    const oldImage = await addChatFile(owner.ctx, { name: '옛 그림.png', bytes: pngBytes() }, { visionModel: FAKE_AI_VISION_MODEL })
    const youngImage = await addChatFile(owner.ctx, { name: '새 그림.png', bytes: pngBytes() }, { visionModel: FAKE_AI_VISION_MODEL })
    const text = await addChatFile(owner.ctx, { name: '글.txt', bytes: enc.encode('리치 출하는 수요일') })
    const draftImage = await addChatFile(owner.ctx, { name: '초안 그림.png', bytes: pngBytes() }, { visionModel: FAKE_AI_VISION_MODEL })
    assert.ok(oldImage.ok && youngImage.ok && text.ok && draftImage.ok)
    const sent = await turn(owner, { message: '[1] [2] [3] 봐', attachments: [oldImage.value.id, youngImage.value.id, text.value.id] }, vision)
    assert.equal(sent.status, 200)
    await age(oldImage.value.id, '31 days')
    await age(youngImage.value.id, '29 days')
    await age(text.value.id, '31 days')
    await age(draftImage.value.id, '2 hours')

    const now = await dbNow()
    await sweep(now)
    const purged = await rowOf(oldImage.value.id)
    assert.ok(purged !== null, '줄은 남는다')
    assert.equal(purged.has_image, false, '★ 30일 지난 그림의 바이트를 비웠다')
    assert.equal(purged.purged?.getTime(), now.getTime(), '★ 비운 시각 = 넘겨받은 now')
    assert.equal(purged.name, '옛 그림.png', '이름 · 인용은 남는다')
    assert.equal((await rowOf(youngImage.value.id))?.has_image, true, '★ 30일 안의 그림은 둔다')
    assert.match((await rowOf(text.value.id))?.content ?? '', /리치 출하는 수요일/, '★ 글 파일은 그대로')
    assert.equal((await rowOf(draftImage.value.id))?.has_image, true, '초안 그림은 바이트를 비우지 않는다(초안은 하루면 지운다)')

    const expired = await chatImageResponse(owner.ctx, oldImage.value.id)
    assert.equal(expired.status, 410, '★ 썸네일 410')
    assert.deepEqual(await expired.json(), { ok: false, error: 'expired' })
    assert.equal((await chatImageResponse(owner.ctx, youngImage.value.id)).status, 200)
    const reopened = await getChatSession(owner.ctx, sent.sessionId)
    const chip = reopened?.messages[0]?.attachments?.find((a) => a.id === oldImage.value.id)
    assert.deepEqual([chip?.name, chip?.unavailable], ['옛 그림.png', 'expired'], '★ 다시 열면 "보관 기간이 지난 그림"')

    // 두 번 돌려도 같다 — 표지가 다시 찍히지 않는다 · 나머지도 그대로
    const later = new Date(now.getTime() + 60_000)
    await sweep(later)
    assert.equal((await rowOf(oldImage.value.id))?.purged?.getTime(), now.getTime(), '★ 두 번째 판은 표지를 바꾸지 않는다')
    assert.equal((await rowOf(youngImage.value.id))?.has_image, true)
    assert.ok((await rowOf(text.value.id)) !== null)
    const next = await turn(owner, { message: '그 그림들 다시', sessionId: sent.sessionId }, vision)
    assert.equal(next.status, 200, '비운 그림이 있어도 대화는 이어진다')
  })
})
