/**
 * HTML 가져오기 — HI-1 (F-09-12)
 *
 *   ① 낱 HTML 파일(`.html` · `.htm`) → 개인 최상위의 페이지 · 본문 · 잃은 것
 *   ② ZIP 안의 HTML — `X.html` + 폴더 `X` 의 계층 · 상대 링크(참조 · 멘션) · 이미지 · 같은 열쇠의 둘째 파일 · CSV 의 행 본문
 *   ③ ★ 왕복 — 우리 HTML 내보내기 ZIP 을 다시 들이면 페이지 · 하위 · 이미지가 살아난다 · 데이터베이스는 하나다(표 문서는 사본)
 *   ④ 노션 꼴 HTML — 표 문서 · 속성 표
 *   ⑤ 본문의 크기 상한
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { overrideMaxDocBytes } from '../collab/doc-store.ts'
import { mentionTarget, pageMentionRun, textRun, toPlainText } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { exportZipStream, prepareExport } from '../export/download.ts'
import { createZipWriter } from '../export/zip.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import { asBlockId } from '../ids.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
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
const file = (name: string, text: string): ImportFile => ({ name, bytes: new TextEncoder().encode(text) })
const zipOf = (files: readonly [string, string | Uint8Array][]): ImportFile => {
  const zip = createZipWriter()
  const parts: Uint8Array[] = []
  for (const [path, data] of files) parts.push(...zip.add(path, data))
  parts.push(zip.finish())
  return { name: 'export.zip', bytes: Buffer.concat(parts) }
}
const bodyBlocks = async (pageId: string): Promise<readonly EditorBlock[]> => (await loadPageBody(fx.owner.ctx, asBlockId(pageId)))?.doc.blocks ?? []
const shape = async (pageId: string) => (await bodyBlocks(pageId)).map((b) => [b.type, toPlainText(b.title ?? [])])
const parentOf = async (pageId: string) => (await query<{ parent_id: string | null }>(`SELECT parent_id FROM block WHERE id = $1`, [pageId]))[0]?.parent_id

test('★ ① 낱 HTML — 제목 · 본문 · 잃은 것', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const result = await importFiles(fx.owner.ctx, [
    file('a.html', '<title>t</title><body><h1>회의록</h1><ul><li><input type=checkbox checked>끝</li></ul><p><a href="javascript:x">위험</a></p><table><tr><th>열</th></tr><tr><td>값</td></tr></table>'),
    file('둘째.HTM', '<p>본문</p>'),
  ])
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.pages.map((p) => p.title), ['회의록', '둘째'])
  assert.deepEqual(result.value.losses, { html: 0, images: 0, links: 1, formatting: 0 })
  assert.deepEqual(await shape(result.value.pages[0]!.id), [['to_do', '끝'], ['paragraph', '위험'], ['table', '']])
  assert.deepEqual(await shape(result.value.pages[1]!.id), [['paragraph', '본문']])
})

test('★ ② ZIP 안의 HTML — 계층 · 참조 · 멘션 · 이미지 · 겹친 열쇠 · CSV 의 행 본문', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const result = await importZip(fx.owner.ctx, zipOf([
    ['부모.html', '<h1>부모</h1><p><a href="%EB%B6%80%EB%AA%A8/%EC%B2%AB%EC%A7%B8.html">첫째</a></p><p>보기 <a href="부모/둘째.htm#절">둘째</a></p><p><img src="부모/그림.png" alt="그림"></p>'],
    ['부모/첫째.html', '<p><a href="../부모.html">부모로</a></p>'],
    ['부모/둘째.htm', '<p>둘째 본문</p>'],
    ['부모/둘째.md', '겹친 열쇠'],
    ['부모/그림.png', PNG],
    ['표.csv', '이름,수\n가,1'],
    ['표/가.html', '<h1>가</h1><p>행의 본문</p>'],
  ]))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped.map((s) => [s.path, s.reason]), [['부모/둘째.md', 'duplicate']])
  const byTitle = new Map(result.value.pages.map((p) => [p.title, p]))
  const [parent, first, second] = [byTitle.get('부모')!.id, byTitle.get('첫째')!.id, byTitle.get('둘째')!.id]
  assert.equal(await parentOf(first), parent)
  assert.equal(await parentOf(second), parent)
  const blocks = await bodyBlocks(parent)
  assert.deepEqual(blocks.map((b) => b.type), ['page', 'paragraph', 'image', 'page'])
  assert.deepEqual([blocks[0]!.id, blocks[3]!.id], [first, second])
  assert.equal((blocks[2]!.properties?.source as { type: string }).type, 'file')
  const database = byTitle.get('표')!.database!
  assert.deepEqual([database.rows, database.bodies, database.added], [1, 1, 0])
})

async function exportHtmlZip(pageId: string): Promise<ImportFile> {
  const ready = await prepareExport(fx.owner.ctx, { kind: 'page', rootId: pageId }, { format: 'html' })
  assert.ok(ready.ok, JSON.stringify(ready))
  const chunks: Uint8Array[] = []
  for await (const chunk of exportZipStream(fx.owner.ctx, ready.value.plan) as unknown as AsyncIterable<Uint8Array>) chunks.push(chunk)
  return { name: 'backup.zip', bytes: Buffer.concat(chunks) }
}

test('★ ③ 우리 HTML 내보내기 ZIP 의 왕복 — 페이지 · 하위 · 이미지 · 데이터베이스', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const source = await createPage(fx.owner.ctx, { title: titleFromPlainText('HTML 원본') })
  const sub = await createPage(fx.owner.ctx, { parentPageId: source.id, title: titleFromPlainText('하위 쪽') })
  const upload = await uploadFile(fx.owner.ctx, { bytes: PNG, mime: 'image/png', originalName: '그림.png' })
  assert.ok(upload.ok)
  const save = async (pageId: string, blocks: (now: readonly EditorBlock[]) => EditorBlock[]) => {
    const body = (await loadPageBody(fx.owner.ctx, asBlockId(pageId)))!
    const saved = await savePageBody(fx.owner.ctx, asBlockId(pageId), { blocks: blocks(body.doc.blocks) }, { expectedVersion: body.version })
    assert.ok(saved.ok, JSON.stringify(saved))
  }
  const block = (type: EditorBlock['type'], text: string, extra: Partial<EditorBlock> = {}): EditorBlock => ({ id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], ...extra })
  await save(sub.id, () => [block('paragraph', '하위의 글')])
  await save(source.id, (now) => [
    block('heading_1', '큰 제목'),
    block('toggle', '접기', { children: [block('to_do', '할 일', { properties: { checked: true } })] }),
    ...now,
    block('image', '', { properties: { source: { type: 'file', file_id: upload.file.id } } }),
  ])

  const result = await importZip(fx.owner.ctx, await exportHtmlZip(source.id))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped, [])
  assert.deepEqual(result.value.losses, { html: 0, images: 0, links: 0, formatting: 0 })
  const byTitle = new Map(result.value.pages.map((p) => [p.title, p.id]))
  const parent = byTitle.get('HTML 원본')!
  const child = byTitle.get('하위 쪽')!
  assert.equal(await parentOf(child), parent)
  assert.deepEqual(await shape(parent), [['heading_1', '큰 제목'], ['toggle', '접기'], ['page', ''], ['image', '']])
  assert.deepEqual((await bodyBlocks(parent))[1]!.children?.map((b) => [b.type, b.properties?.checked]), [['to_do', true]])
  assert.equal((await bodyBlocks(parent))[2]!.id, child)
  assert.deepEqual(await shape(child), [['paragraph', '하위의 글']])
})

type Row = { readonly id: string; readonly title: string; readonly cells: Record<string, unknown> }
/** 데이터베이스의 살아 있는 행 — 순서대로 · 칸은 속성 이름으로. */
const rowsOf = (databaseId: string): Promise<Row[]> =>
  query<Row>(
    `SELECT b.id,
            coalesce((SELECT string_agg(t.run->>'plain_text', '' ORDER BY t.n) FROM jsonb_array_elements(b.properties->'title') WITH ORDINALITY AS t(run, n)), '') AS title,
            coalesce((SELECT jsonb_object_agg(p.name, v.value) FROM page_property_value v JOIN property p ON p.id = v.property_id
                       WHERE v.page_id = b.id AND p.type <> 'title'), '{}'::jsonb) AS cells
       FROM block b JOIN database_data_source d ON d.data_source_id = b.parent_id
      WHERE d.database_id = $1 AND b.parent_type = 'data_source' AND b.lifecycle = 'live'
      ORDER BY b.order_key COLLATE "C"`,
    [databaseId],
  )
const mentionsOf = (block: EditorBlock) => (block.title ?? []).map(mentionTarget).filter(Boolean)
const countNodesInWorkspace = async () =>
  Number((await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type IN ('page','database')`, [fx.workspaceId]))[0]!.n)

test('★ ③ 데이터베이스가 든 HTML 백업의 왕복 — 데이터베이스 하나 · 칸 · 행 본문 · 데이터베이스와 행을 가리키는 링크', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const source = await createPage(fx.owner.ctx, { title: titleFromPlainText('표를 품은 원본') })
  const made = await importFiles(fx.owner.ctx, [file('할 일.csv', '이름,수,날짜,완료\n회의,3,2026-01-02,Yes\n청소,4,,No')], { parentPageId: source.id })
  assert.ok(made.ok, JSON.stringify(made))
  const originalId = made.value.pages[0]!.id
  const original = await rowsOf(originalId)
  const write = async (pageId: string, blocks: (now: readonly EditorBlock[]) => EditorBlock[]) => {
    const body = (await loadPageBody(fx.owner.ctx, asBlockId(pageId)))!
    const saved = await savePageBody(fx.owner.ctx, asBlockId(pageId), { blocks: blocks(body.doc.blocks) }, { expectedVersion: body.version })
    assert.ok(saved.ok, JSON.stringify(saved))
  }
  const para = (title: EditorBlock['title']): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title })
  await write(original[0]!.id, () => [para([textRun('회의의 본문')])])
  await write(source.id, (now) => [...now, para([textRun('보기 '), pageMentionRun(original[0]!.id), textRun(' 와 '), pageMentionRun(originalId)])])

  const result = await importZip(fx.owner.ctx, await exportHtmlZip(source.id))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped, [])
  assert.deepEqual(result.value.losses, { html: 0, images: 0, links: 0, formatting: 0 })
  assert.deepEqual(result.value.pages.map((p) => p.title), ['표를 품은 원본', '할 일'], '표 페이지는 만들지 않는다')
  const [parent, database] = result.value.pages
  assert.deepEqual(database!.database, { rows: 2, columns: 4, types: { number: 1, date: 1, checkbox: 1 }, bodies: 1, added: 0 })
  const rows = await rowsOf(database!.id)
  assert.deepEqual(rows.map((r) => [r.title, r.cells]), original.map((r) => [r.title, r.cells]))
  assert.deepEqual(await shape(rows[0]!.id), [['paragraph', '회의의 본문']])
  assert.deepEqual(await shape(rows[1]!.id), [])
  const blocks = await bodyBlocks(parent!.id)
  assert.deepEqual(blocks.map((b) => b.type), ['database', 'paragraph'])
  assert.equal(blocks[0]!.id, database!.id)
  assert.deepEqual(mentionsOf(blocks[1]!), [{ kind: 'page', id: rows[0]!.id }, { kind: 'page', id: database!.id }])
})

test('★ ④ 노션 꼴 HTML — `table.collection-content` 는 데이터베이스가 이긴다 · `table.properties` 는 본문에 남지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const hex = '0123456789abcdef0123456789abcdef'
  const encoded = (path: string) => path.split('/').map(encodeURIComponent).join('/')
  const folder = `프로젝트 ${hex}`
  const tasks = `${folder}/할 일 ${hex}`
  const page = (title: string, head: string, body: string) =>
    `<html><head><title>${title}</title></head><body><article class="page sans"><header><h1 class="page-title">${title}</h1><p class="page-description"></p>${head}</header><div class="page-body">${body}</div></article></body></html>`
  const properties = (status: string, score: number) =>
    `<table class="properties"><tbody><tr><th><span class="icon"></span>상태</th><td><span class="selected-value">${status}</span></td></tr><tr><th>점수</th><td>${score}</td></tr></tbody></table>`
  const result = await importZip(fx.owner.ctx, zipOf([
    [`${folder}.html`, page('프로젝트', '', `<p><a href="${encoded(`${tasks}.html`)}">할 일</a></p><p>보기 <a href="${encoded(`${tasks}/작업 하나 ${hex}.html`)}">하나</a></p>`)],
    [`${tasks}.html`, page('할 일', '', `<table class="collection-content"><thead><tr><th>이름</th></tr></thead><tbody><tr><td><a href="x.html">작업 하나</a></td></tr></tbody></table>`)],
    [`${tasks}_all.csv`, '이름,상태,점수\n작업 하나,진행,3\n작업 둘,대기,4\n'],
    [`${tasks}/작업 하나 ${hex}.html`, page('작업 하나', properties('진행', 3), '<p>하나의 본문</p>')],
    [`${tasks}/작업 둘 ${hex}.html`, page('작업 둘', properties('대기', 4), '')],
    // 글이 더 있는 HTML 은 표 문서가 아니다 — 페이지와 데이터베이스가 둘 다 선다
    [`${folder}/설명 ${hex}.html`, page('설명', '', '<p>먼저 읽기</p><table><tr><td>가</td></tr></table>')],
    [`${folder}/설명 ${hex}.csv`, '제목\n가\n'],
  ]))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped, [])
  assert.deepEqual(result.value.pages.map((p) => [p.title, p.database?.rows ?? null]), [['프로젝트', null], ['할 일', 2], ['설명', null], ['설명', 1]])
  const [parent, database] = result.value.pages
  const rows = await rowsOf(database!.id)
  assert.deepEqual(rows.map((r) => r.title), ['작업 하나', '작업 둘'])
  assert.deepEqual(await shape(rows[0]!.id), [['paragraph', '하나의 본문']])
  assert.deepEqual(await shape(rows[1]!.id), [])
  const blocks = await bodyBlocks(parent!.id)
  assert.equal(blocks[0]!.id, database!.id)
  assert.equal(blocks[0]!.type, 'database')
  assert.deepEqual(mentionsOf(blocks[1]!), [{ kind: 'page', id: rows[0]!.id }])
})

test('★ ⑤ 본문이 페이지의 크기 상한을 넘으면 거부 — 파일 이름을 말하고 아무것도 남지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const restore = overrideMaxDocBytes(4_000)
  try {
    const before = await countNodesInWorkspace()
    for (const [name, text] of [['큰.html', '<p>가</p>'.repeat(200)], ['큰.md', '가\n\n'.repeat(200)]] as const) {
      const single = await importFiles(fx.owner.ctx, [file('작은.md', '작다'), file(name, text)])
      assert.deepEqual(single, { ok: false, reason: 'doc_too_large', file: name })
      const zipped = await importZip(fx.owner.ctx, zipOf([['작은.md', '작다'], [`폴더/${name}`, text]]))
      assert.deepEqual(zipped, { ok: false, reason: 'doc_too_large', file: `폴더/${name}` })
    }
    assert.equal(await countNodesInWorkspace(), before)
  } finally {
    restore()
  }
})
