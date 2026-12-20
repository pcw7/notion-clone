/**
 * 오디오 올리기 · 부분 요청 — AU-1 (F-01-15 · 정본 §3.4 [보강 AU-1]) · DB
 *
 * 라우트들이 부르는 함수를 그대로 부른다: 앱 `/content` · 공개 화면 파일 · 공개 API 서명 주소.
 *
 *   ① kind=audio 는 가린 바이트의 MIME 으로 적고 가짜는 거절
 *   ② ★ 200 · 206 · 416 — 머리는 200 과 206 이 같고 길이 · 범위만 다르다 · 그 구간만 읽는다
 *   ③ ★ 볼 수 없는 파일은 Range 를 붙여도 404 — 416 이나 크기가 새지 않는다
 *   ④ 공개 화면 · 서명 주소도 같은 함수다
 *   ⑤ S3 드라이버는 Range 가 있어도 302(저장소가 받는다) · `?download=1` 은 덮어쓰기로 간다
 *   ⑥ 블록이 가리키면 참조 수가 오르고 페이지 복제도 센다
 *   ⑦ 확인 없이 적힌 옛 `audio/mpeg` 행 — 머리가 오디오 + nosniff 다(브라우저에서 HTML 이 아닌 것은 e2e 가 본다)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { fileUrlKey, signedFileUrl } from '../api/file-url.ts'
import { serveSignedFile } from '../api/signed-file.ts'
import { duplicatePage } from '../block/duplicate.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { publicBlockFileResponse } from '../publish/public-file-response.ts'
import { publishPage, unpublishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { workspaceFileResponse } from './file-response.ts'
import { uploadFile } from './file.ts'
import { setFileStorage, type FileStorage } from './storage.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

/** 메모리 드라이버 — 통째로 읽은 횟수와 읽은 구간을 적는다. */
function memory(extra: Partial<FileStorage> = {}) {
  const store = new Map<string, Uint8Array>()
  const log = { whole: 0, ranges: [] as [number, number][] }
  const storage: FileStorage = {
    kind: 'memory',
    async put(key, bytes) {
      store.set(key, bytes)
    },
    async read(key) {
      log.whole += 1
      return store.get(key) ?? null
    },
    async readRange(key, start, end) {
      log.ranges.push([start, end])
      return store.get(key)?.subarray(start, end + 1) ?? null
    },
    async remove(key) {
      store.delete(key)
    },
    ...extra,
  }
  return { storage, log, store }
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

const WAV = Uint8Array.from([...Buffer.from('RIFF\x58\x00\x00\x00WAVEfmt ', 'latin1'), ...Array.from({ length: 84 }, (_, i) => i + 1)])
const HTML = new TextEncoder().encode('<!doctype html><script>document.title="샜다"</script>')

async function office() {
  const ws = await createBareWorkspace('오디오')
  return { ws, boss: await joinAs(ws, await createUser('대표'), 'owner') }
}

async function audioOf(by: Actor, name = '회의 녹음.wav'): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: WAV, mime: 'audio/x-wav', originalName: name, kind: 'audio' })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

const ask = (range?: string, more: Record<string, string> = {}, path = '/x', method = 'GET'): Request =>
  new Request(`http://localhost${path}`, { method, headers: { ...(range === undefined ? {} : { range }), ...more } })

const bodyOf = async (res: Response): Promise<number[]> => [...new Uint8Array(await res.arrayBuffer())]

/** 200 과 206 에서 달라도 되는 것 — 길이 · 범위 · 본문뿐이다. */
const sameHeaders = (res: Response): Record<string, string> =>
  Object.fromEntries([...res.headers].filter(([name]) => name !== 'content-length' && name !== 'content-range'))

async function publishedAudio(by: Actor, fileId: string) {
  const page = (await createPage(by.ctx, { privateTop: true, title: titleFromPlainText('공개 오디오') })).id
  const audio = crypto.randomUUID()
  const blocks = [{ id: audio, type: 'audio', title: [], properties: { source: { type: 'file', file_id: fileId }, caption: [textRun('녹음')] } } as EditorBlock]
  const saved = await savePageBody(by.ctx, page, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  const published = await publishPage(by.ctx, page)
  assert.ok(published.ok, JSON.stringify(published))
  return { page, audio, token: published.value.token! }
}

describe('① 올리기 — kind=audio', () => {
  test('★ 가린 바이트의 MIME 으로 적고 저장 키는 그 확장자 · 가짜는 거절 · 파일 길의 가짜는 octet-stream', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const ok = await uploadFile(boss.ctx, { bytes: WAV, mime: 'audio/mp3', originalName: '이름만.mp3', kind: 'audio' })
    assert.ok(ok.ok, JSON.stringify(ok))
    assert.equal(ok.file.mime, 'audio/wav')
    assert.ok(ok.file.storageKey.endsWith('.wav'), ok.file.storageKey)
    const blank = await uploadFile(boss.ctx, { bytes: WAV, mime: '', originalName: 'a.wav', kind: 'audio' })
    assert.ok(blank.ok && blank.file.mime === 'audio/wav')
    for (const mime of ['audio/mpeg', '', 'audio/mp3']) {
      const fake = await uploadFile(boss.ctx, { bytes: HTML, mime, originalName: 'a.mp3', kind: 'audio' })
      assert.deepEqual(fake, { ok: false, reason: 'unsupported_type' }, mime)
    }
    const viaFile = await uploadFile(boss.ctx, { bytes: HTML, mime: 'audio/mpeg', originalName: 'a.mp3', kind: 'file' })
    assert.ok(viaFile.ok && viaFile.file.mime === 'application/octet-stream')
  })
})

describe('② ③ 앱의 /content', () => {
  test('★ 206 은 그 구간만 읽고 머리는 200 과 같다 · 416 · 모르는 모양은 200', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { storage, log } = memory()
    setFileStorage(storage)
    const { boss } = await office()
    const id = await audioOf(boss)
    const open = (request?: Request) => workspaceFileResponse(boss.ctx, id, request)

    const whole = await open(ask())
    assert.equal(whole.status, 200)
    assert.equal(whole.headers.get('content-type'), 'audio/wav')
    assert.equal(whole.headers.get('content-disposition'), 'inline')
    assert.equal(whole.headers.get('accept-ranges'), 'bytes')
    assert.equal(whole.headers.get('content-length'), '100')
    assert.equal(whole.headers.get('content-range'), null)
    assert.deepEqual(await bodyOf(whole), [...WAV])
    const etag = whole.headers.get('etag')
    assert.match(etag ?? '', /^"[0-9a-f]{64}"$/)

    const reads = log.whole
    for (const [range, from, to] of [['bytes=10-19', 10, 19], ['bytes=90-', 90, 99], ['bytes=-5', 95, 99], ['bytes=50-9999', 50, 99]] as const) {
      const part = await open(ask(range))
      assert.equal(part.status, 206, range)
      assert.equal(part.headers.get('content-range'), `bytes ${from}-${to}/100`)
      assert.equal(part.headers.get('content-length'), String(to - from + 1))
      assert.deepEqual(await bodyOf(part), [...WAV.subarray(from, to + 1)])
      assert.deepEqual(sameHeaders(part), sameHeaders(whole))
      assert.deepEqual(log.ranges.at(-1), [from, to])
    }
    assert.equal(log.whole, reads, '부분 요청이 파일을 통째로 읽었다')

    const out = await open(ask('bytes=100-'))
    assert.equal(out.status, 416)
    assert.equal(out.headers.get('content-range'), 'bytes */100')
    assert.equal(out.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await bodyOf(out), [])

    for (const odd of ['items=0-5', 'bytes=0-1,5-6', 'bytes=x', 'bytes=9-5']) {
      const res = await open(ask(odd))
      assert.equal(res.status, 200, odd)
      assert.equal((await bodyOf(res)).length, 100)
    }
    // 요청을 넘기지 않은 부름 · HEAD 는 범위를 보지 않는다
    assert.equal((await open()).status, 200)
    assert.equal((await open(ask('bytes=0-1', {}, '/x', 'HEAD'))).status, 200)

    // 같은 파일일 때만 이어 준다
    assert.equal((await open(ask('bytes=0-1', { 'if-range': etag! }))).status, 206)
    assert.equal((await open(ask('bytes=0-1', { 'if-range': '"other"' }))).status, 200)
    assert.equal((await open(ask('bytes=0-1', { 'if-range': 'Sun, 20 Dec 2026 00:00:00 GMT' }))).status, 200)
  })

  test('★ 남의 워크스페이스 · 없는 파일은 Range 를 붙여도 같은 404 — 크기를 새지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { storage, log } = memory()
    setFileStorage(storage)
    const { boss } = await office()
    const other = await office()
    const id = await audioOf(boss)
    for (const fileId of [id, crypto.randomUUID()]) {
      for (const range of [undefined, 'bytes=0-1', 'bytes=9999-']) {
        const res = await workspaceFileResponse(other.boss.ctx, fileId, ask(range))
        assert.equal(res.status, 404)
        assert.deepEqual([res.headers.get('content-range'), res.headers.get('accept-ranges'), res.headers.get('etag')], [null, null, null])
      }
    }
    assert.deepEqual([log.whole, log.ranges], [0, []], '판정보다 먼저 읽었다')
  })

  test('객체가 행보다 짧거나 없으면 404 — 약속한 길이를 거짓으로 채우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { storage, store } = memory()
    setFileStorage(storage)
    const { boss } = await office()
    const id = await audioOf(boss)
    const [key] = [...store.keys()]
    store.set(key, WAV.subarray(0, 50))
    assert.equal((await workspaceFileResponse(boss.ctx, id, ask('bytes=40-60'))).status, 404)
    store.delete(key)
    assert.equal((await workspaceFileResponse(boss.ctx, id, ask('bytes=0-1'))).status, 404)
    assert.equal((await workspaceFileResponse(boss.ctx, id, ask())).status, 404)
  })

  test('?download=1 — inline 목록의 파일도 내려받기 머리로 · 이름 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const res = await workspaceFileResponse(boss.ctx, await audioOf(boss), ask(undefined, {}, '/x?download=1'))
    assert.equal(res.headers.get('content-type'), 'application/octet-stream')
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment; .*filename\*=UTF-8''%ED%9A%8C%EC%9D%98%20/)
  })
})

describe('④ 공개 화면 · 서명 주소', () => {
  test('★ /p/…/audio 도 206 · 416 — 종류가 어긋나거나 게시를 끄면 Range 로도 404', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const fileId = await audioOf(boss)
    const { page, audio, token } = await publishedAudio(boss, fileId)
    const open = (range?: string, kind: 'audio' | 'video' | 'file' | 'image' = 'audio') => publicBlockFileResponse(token, audio, kind, undefined, ask(range))

    const whole = await open()
    assert.equal(whole.status, 200)
    assert.equal(whole.headers.get('content-type'), 'audio/wav')
    const part = await open('bytes=20-29')
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), 'bytes 20-29/100')
    assert.deepEqual(await bodyOf(part), [...WAV.subarray(20, 30)])
    assert.deepEqual(sameHeaders(part), sameHeaders(whole))
    assert.equal(part.headers.get('referrer-policy'), 'no-referrer')
    assert.equal((await open('bytes=100-')).status, 416)
    for (const kind of ['video', 'file', 'image'] as const) assert.equal((await open('bytes=0-1', kind)).status, 404, kind)

    const view = await readPublicPage(token)
    assert.ok(view.ok)
    assert.deepEqual(view.value.files.get(fileId), { name: '회의 녹음.wav', sizeBytes: 100 })

    assert.ok((await unpublishPage(boss.ctx, page)).ok)
    const closed = await open('bytes=0-1')
    assert.equal(closed.status, 404)
    assert.equal(closed.headers.get('content-range'), null)
  })

  test('공개 API 의 서명 주소 — 서명을 먼저 보고 206', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const id = await audioOf(boss)
    const now = new Date()
    const { url } = signedFileUrl('http://localhost', fileUrlKey(), id, now)
    const open = (target: string) => serveSignedFile(new Request(target, { headers: { range: 'bytes=0-3' } }), id, now)
    const part = await open(url)
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), 'bytes 0-3/100')
    const broken = await open(`${url}0`)
    assert.equal(broken.status, 403)
    assert.equal(broken.headers.get('content-range'), null)
  })
})

describe('⑤ S3 드라이버', () => {
  test('★ Range 가 있어도 302 — 서명 주소로 보내면 저장소가 받는다 · ?download=1 은 덮어쓰기로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { storage, log } = memory({
      kind: 's3',
      signedGetUrl: (key, opts) => `https://storage.invalid/${key}?disposition=${encodeURIComponent(opts.contentDisposition ?? '')}&type=${encodeURIComponent(opts.contentType ?? '')}`,
    })
    setFileStorage(storage)
    const { boss } = await office()
    const id = await audioOf(boss)
    const res = await workspaceFileResponse(boss.ctx, id, ask('bytes=0-1'))
    assert.equal(res.status, 302)
    const inline = new URL(res.headers.get('location')!)
    assert.deepEqual([inline.searchParams.get('disposition'), inline.searchParams.get('type')], ['inline', 'audio/wav'])
    const download = await workspaceFileResponse(boss.ctx, id, ask(undefined, {}, '/x?download=1'))
    assert.match(new URL(download.headers.get('location')!).searchParams.get('disposition') ?? '', /^attachment; /)
    assert.deepEqual([log.whole, log.ranges], [0, []])
  })
})

describe('⑥ 블록 — 참조 수 · 페이지 복제', () => {
  test('★ 오디오 블록이 가리키면 참조 수가 오르고 · 페이지를 복제하면 같은 출처로 하나 더 · 블록을 지우면 내린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const fileId = await audioOf(boss)
    const refs = async () => (await withTransaction((tx) => tx.queryOne<{ ref_count: number }>(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))).ref_count
    const { page } = await publishedAudio(boss, fileId)
    assert.equal(await refs(), 1)
    assert.equal((await duplicatePage(boss.ctx, page)).pages, 1)
    assert.equal(await refs(), 2)
    assert.ok((await savePageBody(boss.ctx, page, { blocks: [] })).ok)
    assert.equal(await refs(), 1)
  })
})

describe('⑦ 확인 없이 적힌 옛 행', () => {
  test('★ mime 이 audio/mpeg 이고 바이트가 HTML 인 행 — 오디오 머리 + nosniff 로만 나간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const result = await uploadFile(boss.ctx, { bytes: HTML, mime: 'audio/mpeg', originalName: 'a.mp3', kind: 'file' })
    assert.ok(result.ok)
    // AU-1 앞의 파일 길은 말한 MIME 을 그대로 적었다 — 그 행을 만든다
    await withTransaction((tx) => tx.query(`UPDATE file SET mime = 'audio/mpeg' WHERE id = $1`, [result.file.id]))
    for (const range of [undefined, 'bytes=0-10']) {
      const res = await workspaceFileResponse(boss.ctx, result.file.id, ask(range))
      assert.equal(res.status, range === undefined ? 200 : 206)
      assert.equal(res.headers.get('content-type'), 'audio/mpeg')
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    }
  })
})
