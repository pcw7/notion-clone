/**
 * Word 문서 가져오기 — WD-1 (F-09-12 · [보강 WD-1] · 실제 DB)
 *
 *   ① 낱 파일 — 페이지 · 그림이 파일로 서고 참조가 세어진다
 *   ② ZIP 안 — `.md` 와 같은 자리 · 읽을 수 없는 docx 는 빈 페이지로 남고 적는다
 *   ③ 거부 · 전부이거나 아무것도(저장한 객체도 남지 않는다)
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { loadPageBody } from '../block/save-page-body.ts'
import { query } from '../db/pool.ts'
import { createZipWriter } from '../export/zip.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import { asBlockId } from '../ids.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { docxBytes, picture, styled, wp, wr } from '../testing/docx-fixtures.ts'
import { importFiles, importZip, type ImportFile } from './import.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fx: Fixture

const objects = new Map<string, Uint8Array>()
const memoryStorage: FileStorage = {
  kind: 'memory',
  async put(key, bytes) {
    objects.set(key, bytes)
  },
  async read(key) {
    return objects.get(key) ?? null
  },
  async remove(key) {
    objects.delete(key)
  },
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  setFileStorage(memoryStorage)
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 1, 2, 3])
const withPicture = (title: string): Uint8Array =>
  docxBytes({
    body: styled('Title', title) + wp(wr('본문')) + wp(picture('i') + picture('e')) + wp(picture('i')),
    rels: [{ id: 'i', target: 'media/사진.png' }, { id: 'e', target: 'media/벡터.emf' }],
    parts: [['word/media/사진.png', PNG], ['word/media/벡터.emf', new Uint8Array([1, 0, 0, 0])]],
  })
const docx = (name: string, bytes: Uint8Array): ImportFile => ({ name, bytes })
const pagesNow = async () => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type = 'page'`, [fx.workspaceId]))[0]!.n
const bodyBlocks = async (id: string) => (await loadPageBody(fx.owner.ctx, asBlockId(id)))!.doc.blocks
const fileRow = async (id: string) =>
  (await query<{ ref_count: number; mime: string; original_name: string }>(`SELECT ref_count, mime, original_name FROM file WHERE id = $1`, [id]))[0]
const fileIdOf = (block: { properties?: Record<string, unknown> }) => (block.properties?.source as { file_id: string }).file_id

test('★ ① 낱 파일 — "제목" 이 페이지 제목 · 없으면 파일 이름 · 그림은 올린 파일이고 참조가 세어진다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const before = objects.size
  const result = await importFiles(fx.owner.ctx, [docx('보고.docx', withPicture('분기 보고')), docx('메모 둘.DOCX', docxBytes({ body: wp(wr('글만')) }))])
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.pages.map((p) => p.title), ['분기 보고', '메모 둘'])
  const blocks = await bodyBlocks(result.value.pages[0]!.id)
  assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'image', 'image'])
  assert.equal(fileIdOf(blocks[1]!), fileIdOf(blocks[2]!))
  assert.deepEqual(await fileRow(fileIdOf(blocks[1]!)), { ref_count: 2, mime: 'image/png', original_name: '사진.png' })
  assert.equal(objects.size, before + 1)
  // 받지 않는 형식(EMF)은 잃은 이미지다
  assert.equal(result.value.losses.images, 1)
})

test('★ ② ZIP 안 — .md 와 같은 자리의 페이지 · 하위 · 읽을 수 없는 docx 는 빈 페이지로 남고 적는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const zip = createZipWriter()
  const parts: Uint8Array[] = []
  const add = (path: string, data: Uint8Array | string) => parts.push(...zip.add(path, data))
  add('부모.docx', withPicture('워드 부모'))
  add('부모/아이.md', '아이의 글')
  add('깨진.docx', '글자일 뿐')
  add('잠긴.docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  add('링크.md', '[워드](부모.docx) 로 가는 글')
  parts.push(zip.finish())
  const result = await importZip(fx.owner.ctx, { name: '묶음.zip', bytes: Buffer.concat(parts) })
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped.map((s) => [s.path, s.reason]), [['깨진.docx', 'invalid_docx'], ['잠긴.docx', 'docx_protected']])
  const byTitle = new Map(result.value.pages.map((p) => [p.title, p.id]))
  assert.deepEqual([...byTitle.keys()].sort(), ['깨진', '링크', '아이', '워드 부모', '잠긴'])
  const parent = await bodyBlocks(byTitle.get('워드 부모')!)
  assert.deepEqual(parent.map((b) => b.type), ['paragraph', 'image', 'image', 'page'])
  assert.equal(parent[3]!.id, byTitle.get('아이'))
  assert.equal((await fileRow(fileIdOf(parent[1]!)))!.ref_count, 2)
  assert.deepEqual(await bodyBlocks(byTitle.get('깨진')!), [])
  const mention = (await bodyBlocks(byTitle.get('링크')!))[0]!.title!.find((r) => r.type === 'mention')
  assert.ok(JSON.stringify(mention).includes(byTitle.get('워드 부모')!))
})

test('★ ③ 거부 — 까닭 · 파일 이름 · 앞의 파일까지 아무것도 남지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const good = docx('좋은.docx', withPicture('좋은'))
  const empty = createZipWriter()
  const notDocx = Buffer.concat([...empty.add('a.txt', 'a'), empty.finish()])
  const bomb = docxBytes({ body: '', parts: [['word/styles.xml', '<!DOCTYPE x [<!ENTITY a "b">]><x/>']] })
  const huge = docxBytes({ body: wp(wr('x'.repeat(17 * 1024 * 1024))) })
  const cases: [string, Uint8Array, string][] = [
    ['zip.docx', notDocx, 'invalid_docx'],
    ['선언.docx', bomb, 'invalid_docx'],
    ['잠김.docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'docx_protected'],
    ['큰.docx', huge, 'doc_too_large'],
    ['옛.doc', new Uint8Array([0xd0, 0xcf]), 'unsupported_type'],
  ]
  const pages = await pagesNow()
  const stored = objects.size
  for (const [name, bytes, reason] of cases) {
    const result = await importFiles(fx.owner.ctx, [good, docx(name, bytes)])
    assert.ok(!result.ok, name)
    assert.deepEqual([result.reason, result.file], [reason, name])
  }
  assert.equal(await pagesNow(), pages)
  assert.equal(objects.size, stored)
})

test('★ ③ 쓰는 중의 거부 — 먼저 저장한 그림의 객체를 지운다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const pages = await pagesNow()
  const stored = objects.size
  const { overrideMaxDocBytes } = await import('../collab/doc-store.ts')
  const restore = overrideMaxDocBytes(2000)
  try {
    const result = await importFiles(fx.owner.ctx, [docx('하나.docx', withPicture('하나')), { name: '긴.md', bytes: new TextEncoder().encode('글 '.repeat(5000)) }])
    assert.ok(!result.ok)
    assert.equal(result.reason, 'doc_too_large')
  } finally {
    restore()
  }
  assert.equal(await pagesNow(), pages)
  assert.equal(objects.size, stored)
})
