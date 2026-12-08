/**
 * 파일 내려주기를 서명 URL 로 302 — R2-2 (F-12-09 · 정본 [보강 R2-2]) · DB
 *
 * `signedGetUrl` 이 있는 가짜 드라이버(진짜 R2 · S3 로는 요청하지 않는다)를 끼우고 라우트들이 부르는 함수를 그대로 부른다:
 *   앱 `/content` · 이모지 그림 · 공개 화면 파일 · 공개 화면 이모지 · 공개 API 서명 주소.
 *
 *   ① 302 — `Location` 에 덮어쓰기(형식 · 이름이 `fileResponseHeaders` 와 같다)
 *   ② 302 의 `cache-control` 은 서명 만료보다 짧고 `immutable` 이 아니다
 *   ③ ★ 권한이 없으면 302 가 아니라 지금과 같은 404 / 403 — 서명 URL 을 만들지도 않는다
 *   ④ 드라이버에 `signedGetUrl` 이 없으면(로컬) 지금과 같은 바이트 응답
 *   ⑤ RG1 — 드라이버 이름과 `region.endpoints.blob` 이 다르면 경고 한 번
 */

import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { customEmojiMentionRun, textRun } from '../contracts/rich-text.ts'
import { signedFileUrl, fileUrlKey } from '../api/file-url.ts'
import { serveSignedFile } from '../api/signed-file.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createCustomEmoji, customEmojiImageResponse, deleteCustomEmoji } from '../emoji/custom-emoji.ts'
import { publicBlockFileResponse, publicEmojiFileResponse } from '../publish/public-file-response.ts'
import { publishPage, unpublishPage } from '../publish/public-link.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { workspaceFileResponse } from './file-response.ts'
import { uploadFile } from './file.ts'
import { FILE_URL_EXPIRES_SEC } from './redirect.ts'
import { checkRegionBlob, resetRegionBlobCheck } from './region-blob.ts'
import { setFileStorage, type FileStorage } from './storage.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

/** 가짜 S3 드라이버 — 바이트는 메모리 · `signedGetUrl` 은 부른 횟수를 센다. */
function fakeS3(): FileStorage & { signed: number; reads: number } {
  const store = new Map<string, Uint8Array>()
  const self = {
    kind: 's3',
    signed: 0,
    reads: 0,
    async put(key: string, bytes: Uint8Array) {
      store.set(key, bytes)
    },
    async read(key: string) {
      self.reads += 1
      return store.get(key) ?? null
    },
    async remove(key: string) {
      store.delete(key)
    },
    signedGetUrl(key: string, opts: { expiresSec: number; contentType?: string; contentDisposition?: string }) {
      self.signed += 1
      const url = new URL(`https://storage.invalid/bkt/${key}`)
      url.searchParams.set('X-Amz-Expires', String(opts.expiresSec))
      if (opts.contentType) url.searchParams.set('response-content-type', opts.contentType)
      if (opts.contentDisposition) url.searchParams.set('response-content-disposition', opts.contentDisposition)
      return url.toString()
    },
  }
  return self
}

/** 로컬 같은 드라이버 — `signedGetUrl` 이 없다. */
function bytesOnly(): FileStorage & { reads: number } {
  const store = new Map<string, Uint8Array>()
  const self = {
    kind: 'local',
    reads: 0,
    async put(key: string, bytes: Uint8Array) {
      store.set(key, bytes)
    },
    async read(key: string) {
      self.reads += 1
      return store.get(key) ?? null
    },
    async remove(key: string) {
      store.delete(key)
    },
  }
  return self
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

beforeEach(() => resetRegionBlobCheck())

// ── 도우미 ────────────────────────────────────────────────────────────

const PNG = (fill: number): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, fill, fill, fill, fill])
let seq = 0

async function office() {
  const ws = await createBareWorkspace(`R2-2 ${(seq += 1)}`)
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  return { ws, boss }
}

async function imageOf(by: Actor, fill: number): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: PNG(fill), mime: 'image/png', originalName: null })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

async function pdfOf(by: Actor): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: new TextEncoder().encode('%PDF-1.4 가짜'), mime: 'application/pdf', originalName: '회의록.pdf', kind: 'file' })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

const locationOf = (res: Response): URL => new URL(res.headers.get('location')!)

/** 덮어쓰기와 캐시가 규칙대로인가 — 302 · 만료보다 짧음 · immutable 아님. */
function assertRedirect(res: Response, expectType: string, expectDisposition: RegExp | string) {
  assert.equal(res.status, 302)
  const url = locationOf(res)
  assert.equal(url.searchParams.get('X-Amz-Expires'), String(FILE_URL_EXPIRES_SEC))
  assert.equal(url.searchParams.get('response-content-type'), expectType)
  const disposition = url.searchParams.get('response-content-disposition')!
  if (typeof expectDisposition === 'string') assert.equal(disposition, expectDisposition)
  else assert.match(disposition, expectDisposition)
  const cache = res.headers.get('cache-control')!
  assert.ok(!/immutable/.test(cache), cache)
  const age = Number(/max-age=(\d+)/.exec(cache)![1])
  assert.ok(age < FILE_URL_EXPIRES_SEC, `캐시 ${age}초는 만료 ${FILE_URL_EXPIRES_SEC}초보다 짧아야 한다`)
  assert.ok(/private/.test(cache), cache)
}

// ── 앱의 /content ─────────────────────────────────────────────────────

describe('앱 /content', () => {
  test('① ② S3 드라이버 — 이미지는 inline · 그 밖은 octet-stream + attachment(이름) · 캐시가 만료보다 짧다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const image = await imageOf(boss, 1)
    const pdf = await pdfOf(boss)

    const a = await workspaceFileResponse(boss.ctx, image)
    assertRedirect(a, 'image/png', 'inline')
    const b = await workspaceFileResponse(boss.ctx, pdf)
    assertRedirect(b, 'application/octet-stream', /^attachment; filename="[^"]*"; filename\*=UTF-8''%ED%9A%8C%EC%9D%98%EB%A1%9D\.pdf$/)
    assert.equal(storage.reads, 0, '바이트를 중계하지 않는다')
  })

  test('③ ★ 다른 워크스페이스의 파일 · 없는 파일은 404 — 서명 URL 을 만들지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mine = await office()
    const other = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const theirs = await imageOf(other.boss, 2)

    const res = await workspaceFileResponse(mine.boss.ctx, theirs)
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('location'), null)
    assert.equal((await workspaceFileResponse(mine.boss.ctx, crypto.randomUUID())).status, 404)
    assert.equal(storage.signed, 0)
  })

  test('④ 로컬 드라이버 — 지금과 같은 바이트 응답(immutable 1년)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    setFileStorage(bytesOnly())
    const image = await imageOf(boss, 3)
    const res = await workspaceFileResponse(boss.ctx, image)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'image/png')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000, immutable')
    assert.equal(new Uint8Array(await res.arrayBuffer())[8], 3)
  })
})

// ── RG1 ───────────────────────────────────────────────────────────────

describe('⑤ RG1 — 드라이버와 region.endpoints.blob', () => {
  test('다르면 경고 한 번 · 같으면 조용 · 요청은 막지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws } = await office() // 시험 리전의 blob 은 'local'
    const messages: string[] = []
    assert.equal(await checkRegionBlob(ws, 'local', (m) => messages.push(m)), false)
    resetRegionBlobCheck()
    assert.equal(await checkRegionBlob(ws, 's3', (m) => messages.push(m)), true)
    assert.equal(messages.length, 1)
    assert.match(messages[0]!, /RG1/)
    assert.equal(await checkRegionBlob(ws, 's3', (m) => messages.push(m)), false)
    assert.equal(messages.length, 1, '처음 한 번만')
  })
})

// ── 이모지 (앱) ───────────────────────────────────────────────────────

describe('앱 이모지 그림', () => {
  test('① ② 302 · 살아 있는 것만 · ③ 지운 · 남의 이모지는 404(서명 없음) · ④ 로컬은 바이트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mine = await office()
    const other = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const made = await createCustomEmoji(mine.boss.ctx, { name: `r22-${(seq += 1)}`, fileId: await imageOf(mine.boss, 4) })
    assert.ok(made.ok, JSON.stringify(made))
    const id = made.value.id

    const res = await customEmojiImageResponse(mine.boss.ctx, id)
    assertRedirect(res, 'image/png', 'inline')
    assert.equal(res.headers.get('cache-control'), 'private, max-age=300')

    storage.signed = 0
    assert.equal((await customEmojiImageResponse(other.boss.ctx, id)).status, 404)
    assert.equal((await customEmojiImageResponse(mine.boss.ctx, crypto.randomUUID())).status, 404)
    assert.ok((await deleteCustomEmoji(mine.boss.ctx, id)).ok)
    const gone = await customEmojiImageResponse(mine.boss.ctx, id)
    assert.equal(gone.status, 404)
    assert.equal(gone.headers.get('location'), null)
    assert.equal(storage.signed, 0)

    setFileStorage(bytesOnly())
    const again = await createCustomEmoji(mine.boss.ctx, { name: `r22-${(seq += 1)}`, fileId: await imageOf(mine.boss, 5) })
    assert.ok(again.ok)
    const bytes = await customEmojiImageResponse(mine.boss.ctx, again.value.id)
    assert.equal(bytes.status, 200)
    assert.equal(bytes.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(new Uint8Array(await bytes.arrayBuffer())[8], 5)
  })
})

// ── 공개 화면 ─────────────────────────────────────────────────────────

describe('공개 화면 파일', () => {
  async function published(by: Actor, source: Record<string, unknown>, type: 'image' | 'file') {
    const page = (await createPage(by.ctx, { privateTop: true, title: titleFromPlainText(`공개 ${(seq += 1)}`) })).id
    const blockId = crypto.randomUUID()
    const blocks: EditorBlock[] = [
      { id: crypto.randomUUID(), type: 'paragraph', title: [textRun('본문')] },
      { id: blockId, type, title: [], properties: { source } } as EditorBlock,
    ]
    const saved = await savePageBody(by.ctx, page, { blocks })
    assert.ok(saved.ok, JSON.stringify(saved))
    const link = await publishPage(by.ctx, page)
    assert.ok(link.ok, JSON.stringify(link))
    return { page, token: link.value.token!, blockId }
  }

  test('① ② 302 — 이미지 inline · 파일 블록은 attachment · 캐시 60초 private · 색인 머리 · ④ 로컬은 바이트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const img = await published(boss, { type: 'file', file_id: await imageOf(boss, 6) }, 'image')
    const doc = await published(boss, { type: 'file', file_id: await pdfOf(boss) }, 'file')

    const a = await publicBlockFileResponse(img.token, img.blockId, 'image')
    assertRedirect(a, 'image/png', 'inline')
    assert.equal(a.headers.get('cache-control'), 'private, max-age=60')
    assert.equal(a.headers.get('referrer-policy'), 'no-referrer')
    assert.match(a.headers.get('x-robots-tag')!, /noindex/)
    const b = await publicBlockFileResponse(doc.token, doc.blockId, 'file')
    assertRedirect(b, 'application/octet-stream', /^attachment; /)
    assert.equal(storage.reads, 0)

    setFileStorage(bytesOnly())
    const local = await published(boss, { type: 'file', file_id: await imageOf(boss, 8) }, 'image')
    const bytes = await publicBlockFileResponse(local.token, local.blockId, 'image')
    assert.equal(bytes.status, 200)
    assert.equal(bytes.headers.get('cache-control'), 'private, max-age=60')
    assert.equal(new Uint8Array(await bytes.arrayBuffer())[8], 8)
  })

  test('③ ★ 해제 · 틀린 종류 · 없는 블록은 404 — 서명 URL 을 만들지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const img = await published(boss, { type: 'file', file_id: await imageOf(boss, 9) }, 'image')
    assert.equal((await publicBlockFileResponse(img.token, img.blockId, 'file')).status, 404)
    assert.equal((await publicBlockFileResponse(img.token, crypto.randomUUID(), 'image')).status, 404)
    assert.equal((await publicBlockFileResponse('x'.repeat(22), img.blockId, 'image')).status, 404)
    assert.ok((await unpublishPage(boss.ctx, img.page)).ok)
    const closed = await publicBlockFileResponse(img.token, img.blockId, 'image')
    assert.equal(closed.status, 404)
    assert.equal(closed.headers.get('location'), null)
    assert.equal(storage.signed, 0)
  })

  test('이모지 — 302 · 지우면 404(서명 없음) · 로컬은 바이트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const made = await createCustomEmoji(boss.ctx, { name: `r22-${(seq += 1)}`, fileId: await imageOf(boss, 10) })
    assert.ok(made.ok)
    const emojiId = made.value.id
    const page = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText(`이모지 ${(seq += 1)}`) })).id
    const paragraph = crypto.randomUUID()
    const saved = await savePageBody(boss.ctx, page, { blocks: [{ id: paragraph, type: 'paragraph', title: [customEmojiMentionRun(emojiId)] } as EditorBlock] })
    assert.ok(saved.ok, JSON.stringify(saved))
    const link = await publishPage(boss.ctx, page)
    assert.ok(link.ok)
    const token = link.value.token!

    const res = await publicEmojiFileResponse(token, paragraph, emojiId)
    assertRedirect(res, 'image/png', 'inline')
    assert.equal(res.headers.get('cache-control'), 'private, max-age=60')
    assert.equal((await publicEmojiFileResponse(token, paragraph, crypto.randomUUID())).status, 404)

    storage.signed = 0
    assert.ok((await deleteCustomEmoji(boss.ctx, emojiId)).ok)
    const gone = await publicEmojiFileResponse(token, paragraph, emojiId)
    assert.equal(gone.status, 404)
    assert.equal(storage.signed, 0)
  })
})

// ── 공개 API 서명 주소 ────────────────────────────────────────────────

describe('공개 API 서명 주소', () => {
  test('① ② 302 · 캐시는 남은 시간과 상한 중 짧은 쪽 · ③ 서명 틀림 · 만료는 403 · 없는 파일 404(서명 없음) · ④ 로컬은 바이트', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const storage = fakeS3()
    setFileStorage(storage)
    const id = await pdfOf(boss)
    const now = new Date()
    const open = (url: string, at?: Date) => serveSignedFile(new Request(url), new URL(url).pathname.split('/').pop()!, at)

    const signed = signedFileUrl('http://localhost', fileUrlKey(), id, now).url
    const res = await open(signed, now)
    assertRedirect(res, 'application/octet-stream', /^attachment; /)
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer')

    storage.signed = 0
    // 첫 글자를 **다른** 글자로 — 원래 'A' 였으면 'A' 로 바꿔도 그대로라 64분의 1 로 302 가 났다(FX-2 · `file-uploads.db.test.ts` 와 같은 모양)
    const tampered = signed.replace(/signature=(.)/, (_m, c: string) => `signature=${c === 'A' ? 'B' : 'A'}`)
    assert.notEqual(tampered, signed)
    assert.equal((await open(tampered, now)).status, 403)
    assert.equal((await open(signed, new Date(now.getTime() + 2 * 3600_000))).status, 403)
    const ghost = signedFileUrl('http://localhost', fileUrlKey(), crypto.randomUUID(), now).url
    assert.equal((await open(ghost, now)).status, 404)
    assert.equal(storage.signed, 0)

    // 남은 시간이 상한보다 짧으면 그 시간만큼만
    const nearEnd = await open(signed, new Date(now.getTime() + 3600_000 - 30_000))
    assert.match(nearEnd.headers.get('cache-control')!, /max-age=30$/)
    // 저장소 URL 의 만료도 남은 시간을 넘지 않는다 — 만료된 API 링크가 302 로 받은 URL 로 더 살지 않는다
    assert.equal(new URL(nearEnd.headers.get('location')!).searchParams.get('X-Amz-Expires'), '30', '저장소 URL 만료 = 남은 시간')

    setFileStorage(bytesOnly())
    const local = await pdfOf(boss)
    const bytes = await open(signedFileUrl('http://localhost', fileUrlKey(), local, now).url, now)
    assert.equal(bytes.status, 200)
    assert.equal(bytes.headers.get('x-content-type-options'), 'nosniff')
  })
})
