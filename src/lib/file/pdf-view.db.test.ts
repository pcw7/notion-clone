/**
 * PDF 올리기 · 서빙의 네 경우 · 블록 — PD-1 (F-01-15 · 정본 §3.4 [보강 PD-1]) · DB
 *
 * 라우트들이 부르는 함수를 그대로 부른다: 앱 `/content` · 공개 화면 파일.
 *
 *   ① kind=pdf 는 `%PDF-` 로 가리고 가짜는 거절(415) · 파일 길의 가짜는 octet-stream
 *   ② ★ 서빙의 네 경우 — 질의 없음(내려받기) · ?view=pdf(inline) · 다른 MIME 에 ?view=pdf · ?download=1
 *   ③ ★ 권한 없는 사람은 ?view=pdf 를 붙여도 같은 404 · Range 는 그대로 지난다
 *   ④ 공개 화면 — kind=pdf 만 펼친다 · kind=file 은 질의가 있어도 늘 내려받기 · 게시를 끄면 404
 *   ⑤ S3 드라이버의 302 — 덮어쓰기가 같은 값
 *   ⑥ 참조 수 · 파일 ↔ PDF 바꾸기는 출처가 그대로라 센 수가 변하지 않는다
 *   ⑦ HTML 을 application/pdf 로 적은 옛 행 — application/pdf + nosniff 로만 나간다(브라우저에서 렌더되지 않는 것은 e2e 가 본다)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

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
import { buildPdf } from '../testing/pdf-fixtures.ts'
import { workspaceFileResponse } from './file-response.ts'
import { uploadFile } from './file.ts'
import { setFileStorage, type FileStorage } from './storage.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

function memory(extra: Partial<FileStorage> = {}) {
  const store = new Map<string, Uint8Array>()
  const storage: FileStorage = {
    kind: 'memory',
    async put(key, bytes) {
      store.set(key, bytes)
    },
    async read(key) {
      return store.get(key) ?? null
    },
    async readRange(key, start, end) {
      return store.get(key)?.subarray(start, end + 1) ?? null
    },
    async remove(key) {
      store.delete(key)
    },
    ...extra,
  }
  return { storage, store }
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

const PDF = buildPdf([['첫 쪽'], ['둘째 쪽']])
const HTML = new TextEncoder().encode('<!doctype html><script>document.title="샜다"</script>')

async function office() {
  const ws = await createBareWorkspace('PDF')
  return { ws, boss: await joinAs(ws, await createUser('대표'), 'owner') }
}

async function pdfOf(by: Actor, name = '보고서 최종.pdf'): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: PDF, mime: 'application/pdf', originalName: name, kind: 'pdf' })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

const ask = (path = '/x', range?: string): Request => new Request(`http://localhost${path}`, { headers: range === undefined ? {} : { range } })

async function publishedPdf(by: Actor, fileId: string, type: 'pdf' | 'file' = 'pdf') {
  const page = (await createPage(by.ctx, { privateTop: true, title: titleFromPlainText('공개 PDF') })).id
  const block = crypto.randomUUID()
  const blocks = [{ id: block, type, title: [], properties: { source: { type: 'file', file_id: fileId }, caption: [textRun('보고서')] } } as EditorBlock]
  const saved = await savePageBody(by.ctx, page, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  const published = await publishPage(by.ctx, page)
  assert.ok(published.ok, JSON.stringify(published))
  return { page, block, token: published.value.token! }
}

describe('① 올리기 — kind=pdf', () => {
  test('★ %PDF- 면 application/pdf 로 적는다 · 가짜는 거절 · 파일 길의 가짜는 octet-stream', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const ok = await uploadFile(boss.ctx, { bytes: PDF, mime: 'application/pdf', originalName: '이름.pdf', kind: 'pdf' })
    assert.ok(ok.ok, JSON.stringify(ok))
    assert.equal(ok.file.mime, 'application/pdf')
    const blank = await uploadFile(boss.ctx, { bytes: PDF, mime: '', originalName: 'a.pdf', kind: 'pdf' })
    assert.ok(blank.ok && blank.file.mime === 'application/pdf')
    for (const mime of ['application/pdf', '', 'application/x-pdf']) {
      const fake = await uploadFile(boss.ctx, { bytes: HTML, mime, originalName: 'a.pdf', kind: 'pdf' })
      assert.deepEqual(fake, { ok: false, reason: 'unsupported_type' }, mime)
    }
    assert.deepEqual(await uploadFile(boss.ctx, { bytes: PDF, mime: 'text/html', originalName: 'a.pdf', kind: 'pdf' }), { ok: false, reason: 'unsupported_type' })
    const viaFile = await uploadFile(boss.ctx, { bytes: HTML, mime: 'application/pdf', originalName: 'a.pdf', kind: 'file' })
    assert.ok(viaFile.ok && viaFile.file.mime === 'application/octet-stream', '★ 파일 길로 속여도 octet-stream')
    const realViaFile = await uploadFile(boss.ctx, { bytes: PDF, mime: 'application/pdf', originalName: 'a.pdf', kind: 'file' })
    assert.ok(realViaFile.ok && realViaFile.file.mime === 'application/pdf')
  })
})

describe('② 서빙의 네 경우 — 앱의 /content', () => {
  test('★ 질의 없음 → attachment · ?view=pdf → inline · 둘 다 nosniff · 다른 MIME 에 ?view=pdf → attachment · ?download=1 → attachment', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const id = await pdfOf(boss)
    const open = (path: string) => workspaceFileResponse(boss.ctx, id, ask(path))

    const plain = await open('/x')
    assert.equal(plain.status, 200)
    assert.equal(plain.headers.get('content-type'), 'application/octet-stream')
    assert.match(plain.headers.get('content-disposition') ?? '', /^attachment; /)
    assert.equal(plain.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(plain.headers.get('content-security-policy'), null)

    const view = await open('/x?view=pdf')
    assert.equal(view.status, 200)
    assert.equal(view.headers.get('content-type'), 'application/pdf')
    assert.match(view.headers.get('content-disposition') ?? '', /^inline; filename="[^"]*"; filename\*=UTF-8''%EB%B3%B4%EA%B3%A0%EC%84%9C%20/)
    assert.equal(view.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(view.headers.get('content-security-policy'), "frame-ancestors 'self'")
    assert.deepEqual([...new Uint8Array(await view.arrayBuffer())], [...PDF])

    const download = await open('/x?view=pdf&download=1')
    assert.equal(download.headers.get('content-type'), 'application/octet-stream')
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment; /)
    assert.equal(download.headers.get('content-security-policy'), null)

    // 다른 MIME — PDF 가 아닌 행에 ?view=pdf 는 없는 것과 같다
    const text = await uploadFile(boss.ctx, { bytes: HTML, mime: 'text/html', originalName: '악성.html', kind: 'file' })
    assert.ok(text.ok)
    const other = await workspaceFileResponse(boss.ctx, text.file.id, ask('/x?view=pdf'))
    assert.equal(other.headers.get('content-type'), 'application/octet-stream')
    assert.match(other.headers.get('content-disposition') ?? '', /^attachment; /)
    assert.equal(other.headers.get('content-security-policy'), null)
  })

  test('Range 는 PDF 에도 같다 — 206 · 머리는 200 과 같다(뷰어가 구간으로 읽는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const id = await pdfOf(boss)
    const whole = await workspaceFileResponse(boss.ctx, id, ask('/x?view=pdf'))
    const part = await workspaceFileResponse(boss.ctx, id, ask('/x?view=pdf', 'bytes=0-9'))
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), `bytes 0-9/${PDF.byteLength}`)
    for (const name of ['content-type', 'content-disposition', 'content-security-policy', 'x-content-type-options']) {
      assert.equal(part.headers.get(name), whole.headers.get(name), name)
    }
    assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [...PDF.subarray(0, 10)])
  })

  test('★ 남의 워크스페이스 · 없는 파일은 ?view=pdf 를 붙여도 같은 404', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const other = await office()
    const id = await pdfOf(boss)
    for (const fileId of [id, crypto.randomUUID()]) {
      for (const path of ['/x', '/x?view=pdf']) {
        const res = await workspaceFileResponse(other.boss.ctx, fileId, ask(path))
        assert.equal(res.status, 404)
        assert.deepEqual([res.headers.get('content-type'), res.headers.get('content-disposition'), res.headers.get('content-security-policy')], [null, null, null])
      }
    }
  })
})

describe('③ 공개 화면', () => {
  test('★ kind=pdf 는 ?view=pdf 일 때만 펼친다 · kind=file 은 질의가 있어도 늘 내려받기 · 종류가 어긋나면 404 · 게시를 끄면 404', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const fileId = await pdfOf(boss)
    const { page, block, token } = await publishedPdf(boss, fileId)
    const open = (kind: 'pdf' | 'file' | 'audio' | 'image', path = '/x', range?: string) => publicBlockFileResponse(token, block, kind, undefined, ask(path, range))

    const plain = await open('pdf')
    assert.equal(plain.status, 200)
    assert.equal(plain.headers.get('content-type'), 'application/octet-stream')
    assert.match(plain.headers.get('content-disposition') ?? '', /^attachment; /)

    const view = await open('pdf', '/x?view=pdf')
    assert.equal(view.status, 200)
    assert.equal(view.headers.get('content-type'), 'application/pdf')
    assert.match(view.headers.get('content-disposition') ?? '', /^inline; /)
    assert.equal(view.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(view.headers.get('content-security-policy'), "frame-ancestors 'self'")
    assert.equal(view.headers.get('referrer-policy'), 'no-referrer')
    assert.equal((await open('pdf', '/x?view=pdf', 'bytes=0-9')).status, 206)

    for (const kind of ['file', 'audio', 'image'] as const) assert.equal((await open(kind, '/x?view=pdf')).status, 404, `${kind} — 블록은 pdf 다`)

    const publicView = await readPublicPage(token)
    assert.ok(publicView.ok)
    assert.deepEqual(publicView.value.files.get(fileId), { name: '보고서 최종.pdf', sizeBytes: PDF.byteLength })

    assert.ok((await unpublishPage(boss.ctx, page)).ok)
    const closed = await open('pdf', '/x?view=pdf')
    assert.equal(closed.status, 404)
    assert.equal(closed.headers.get('content-security-policy'), null)
  })

  test('★ 파일 블록의 kind=file 은 PDF 여도 ?view=pdf 를 듣지 않는다(카드의 뜻)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const { block, token } = await publishedPdf(boss, await pdfOf(boss), 'file')
    const res = await publicBlockFileResponse(token, block, 'file', undefined, ask('/x?view=pdf'))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'application/octet-stream')
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment; /)
    assert.equal((await publicBlockFileResponse(token, block, 'pdf', undefined, ask('/x?view=pdf'))).status, 404, '파일 블록은 pdf 종류로 열리지 않는다')
  })
})

describe('④ S3 드라이버', () => {
  test('★ 302 의 덮어쓰기도 같은 값 — ?view=pdf 만 inline · application/pdf', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { storage } = memory({
      kind: 's3',
      signedGetUrl: (key, opts) => `https://storage.invalid/${key}?disposition=${encodeURIComponent(opts.contentDisposition ?? '')}&type=${encodeURIComponent(opts.contentType ?? '')}`,
    })
    setFileStorage(storage)
    const { boss } = await office()
    const id = await pdfOf(boss)
    const at = async (path: string) => {
      const res = await workspaceFileResponse(boss.ctx, id, ask(path))
      assert.equal(res.status, 302)
      const url = new URL(res.headers.get('location')!)
      return [url.searchParams.get('type'), url.searchParams.get('disposition')] as const
    }
    const [plainType, plainDisposition] = await at('/x')
    assert.equal(plainType, 'application/octet-stream')
    assert.match(plainDisposition ?? '', /^attachment; /)
    const [viewType, viewDisposition] = await at('/x?view=pdf')
    assert.equal(viewType, 'application/pdf')
    assert.match(viewDisposition ?? '', /^inline; filename=/)
    const [, downloadDisposition] = await at('/x?view=pdf&download=1')
    assert.match(downloadDisposition ?? '', /^attachment; /)
  })
})

describe('⑤ 블록 — 참조 수 · 페이지 복제 · 바꾸기', () => {
  test('★ PDF 블록이 가리키면 참조 수가 오르고 · 복제하면 하나 더 · 파일 블록으로 바꿔 써도 그대로 · 지우면 내린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const fileId = await pdfOf(boss)
    const refs = async () => (await withTransaction((tx) => tx.queryOne<{ ref_count: number }>(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))).ref_count
    const { page, block } = await publishedPdf(boss, fileId)
    assert.equal(await refs(), 1)
    assert.equal((await duplicatePage(boss.ctx, page)).pages, 1)
    assert.equal(await refs(), 2)
    // 같은 블록 id · 같은 출처를 파일 블록으로(바꾸기) — 참조 수는 그대로다
    const swapped = await savePageBody(boss.ctx, page, {
      blocks: [{ id: block, type: 'file', title: [], properties: { source: { type: 'file', file_id: fileId }, caption: [textRun('보고서')] } } as EditorBlock],
    })
    assert.ok(swapped.ok, JSON.stringify(swapped))
    assert.equal(await refs(), 2)
    const backToPdf = await savePageBody(boss.ctx, page, {
      blocks: [{ id: block, type: 'pdf', title: [], properties: { source: { type: 'file', file_id: fileId }, height: 700 } } as EditorBlock],
    })
    assert.ok(backToPdf.ok, JSON.stringify(backToPdf))
    assert.equal(await refs(), 2)
    assert.ok((await savePageBody(boss.ctx, page, { blocks: [] })).ok)
    assert.equal(await refs(), 1)
  })

  test('높이가 범위 밖이면 저장을 거절한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const page = (await createPage(boss.ctx, { privateTop: true, title: titleFromPlainText('높이') })).id
    for (const height of [50, 5000, 300.5, '400']) {
      const saved = await savePageBody(boss.ctx, page, { blocks: [{ id: crypto.randomUUID(), type: 'pdf', title: [], properties: { height } } as EditorBlock] })
      assert.equal(saved.ok, false, String(height))
    }
  })
})

describe('⑥ 확인 없이 적힌 옛 행', () => {
  test('★ mime 이 application/pdf 이고 바이트가 HTML 인 행 — application/pdf + nosniff 로만 나간다(질의 없으면 내려받기)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    setFileStorage(memory().storage)
    const { boss } = await office()
    const result = await uploadFile(boss.ctx, { bytes: HTML, mime: 'text/plain', originalName: 'a.pdf', kind: 'file' })
    assert.ok(result.ok)
    // PD-1 앞의 파일 길은 말한 MIME 을 그대로 적었다 — 그 행을 만든다
    await withTransaction((tx) => tx.query(`UPDATE file SET mime = 'application/pdf' WHERE id = $1`, [result.file.id]))
    const plain = await workspaceFileResponse(boss.ctx, result.file.id, ask('/x'))
    assert.equal(plain.headers.get('content-type'), 'application/octet-stream')
    const view = await workspaceFileResponse(boss.ctx, result.file.id, ask('/x?view=pdf'))
    assert.equal(view.headers.get('content-type'), 'application/pdf')
    assert.equal(view.headers.get('x-content-type-options'), 'nosniff')
  })
})
