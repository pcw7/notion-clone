/**
 * ZIP 안의 데이터베이스 가져오기 — ZC-1 (F-09-12)
 *
 *   ① ★ 왕복 — 페이지 밑의 데이터베이스(숫자 · 날짜 · 체크박스 · 여러 줄 글 · 같은 제목 · 수식 모양 · 빈 제목 · 행 본문 · 행의 하위 · 이미지)를
 *     실제 내보내기 코드로 ZIP 으로 만들고 다시 가져오면 값 · 본문 · 하위 · 참조가 같다
 *   ② 노션 꼴 — 32hex 이름 · `_all` 짝 · 노션의 속성 줄 · 데이터베이스 링크
 *   ③ 읽을 수 없는 CSV 는 그것만 건너뛰고 폴더는 페이지로 · 그것뿐이면 그 까닭으로 거부
 *   ④ 행 · 칸의 합의 상한은 전체 거부 — 아무것도 남지 않는다
 *   ⑤ 페이지 수의 상한은 본문이 남는 행만 센다 · CSV 만 든 ZIP
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { mentionTarget, pageMentionRun, textRun, toPlainText } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { exportZipStream, prepareExport } from '../export/download.ts'
import { createZipWriter } from '../export/zip.ts'
import { readFile, uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import { asBlockId } from '../ids.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { importFiles, importZip, MAX_ZIP_PAGES, type ImportFile } from './import.ts'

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
const shape = async (pageId: string) => (await bodyBlocks(pageId)).map((b) => [b.type, toPlainText(b.title)])
const liveCount = async () =>
  Number((await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type IN ('page','database')`, [fx.workspaceId]))[0]?.n)

type Row = { readonly id: string; readonly title: string; readonly cells: Record<string, unknown> }
/** 데이터베이스의 살아 있는 행 — 순서대로 · 칸은 속성 이름으로. */
async function rowsOf(databaseId: string): Promise<Row[]> {
  return query<Row>(
    `SELECT b.id,
            coalesce((SELECT string_agg(t.run->>'plain_text', '' ORDER BY t.n) FROM jsonb_array_elements(b.properties->'title') WITH ORDINALITY AS t(run, n)), '') AS title,
            coalesce((SELECT jsonb_object_agg(p.name, v.value) FROM page_property_value v JOIN property p ON p.id = v.property_id
                       WHERE v.page_id = b.id AND p.type <> 'title'), '{}'::jsonb) AS cells
       FROM block b JOIN database_data_source d ON d.data_source_id = b.parent_id
      WHERE d.database_id = $1 AND b.parent_type = 'data_source' AND b.lifecycle = 'live'
      ORDER BY b.order_key COLLATE "C"`,
    [databaseId],
  )
}
const nodeOf = async (id: string) =>
  (await query<{ type: string; parent_id: string; lifecycle: string | null }>(`SELECT type, parent_id, lifecycle FROM block WHERE id = $1`, [id]))[0]

async function save(pageId: string, blocks: (now: readonly EditorBlock[]) => readonly EditorBlock[]): Promise<void> {
  const body = await loadPageBody(fx.owner.ctx, asBlockId(pageId))
  assert.ok(body !== null)
  const saved = await savePageBody(fx.owner.ctx, asBlockId(pageId), { blocks: [...blocks(body.doc.blocks)] }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}
const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)] })

async function exportZip(pageId: string): Promise<ImportFile> {
  const ready = await prepareExport(fx.owner.ctx, { kind: 'page', rootId: pageId })
  assert.ok(ready.ok, JSON.stringify(ready))
  const chunks: Uint8Array[] = []
  for await (const chunk of exportZipStream(fx.owner.ctx, ready.value.plan) as unknown as AsyncIterable<Uint8Array>) chunks.push(chunk)
  return { name: 'backup.zip', bytes: Buffer.concat(chunks) }
}

test('★ ① 왕복 — 값 · 행 본문 · 행의 하위 · 이미지 · 멘션 · 참조가 그대로다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const source = await createPage(fx.owner.ctx, { title: titleFromPlainText('왕복 원본') })
  const csv = [
    '이름,수,날짜,완료,메모',
    '회의,3,2026-01-02,Yes,"첫 줄\n둘째 줄\n\n넷째 줄"',
    '=1+1,4,,No,-보류',
    '회의,5,,Yes,',
    ',,,,빈 제목의 행',
  ].join('\n')
  const made = await importFiles(fx.owner.ctx, [file('할 일.csv', csv)], { parentPageId: source.id })
  assert.ok(made.ok, JSON.stringify(made))
  const original = await rowsOf(made.value.pages[0]!.id)
  const [first, formula, second] = original
  const upload = await uploadFile(fx.owner.ctx, { bytes: PNG, mime: 'image/png', originalName: '그림.png' })
  assert.ok(upload.ok)
  await save(first!.id, () => [
    para('첫 회의의 본문'),
    { id: randomUUID(), type: 'image', title: [], properties: { source: { type: 'file', file_id: upload.file.id } } },
  ])
  await save(formula!.id, () => [para('식 행의 본문')])
  await save(second!.id, () => [para('둘째 회의의 본문')])
  const sub = await createPage(fx.owner.ctx, { parentPageId: asBlockId(first!.id), title: titleFromPlainText('행의 하위') })
  await save(sub.id, (now) => [...now, para('하위의 글')])
  await save(source.id, (now) => [para('부모의 글'), ...now, { id: randomUUID(), type: 'paragraph', title: [textRun('보기 '), pageMentionRun(first!.id)] }])

  const result = await importZip(fx.owner.ctx, await exportZip(source.id))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped, [], '우리 보고서(`_export_report.json`)는 건너뛴 것으로 적지 않는다')
  const parent = result.value.pages.find((p) => p.title === '왕복 원본')!
  const database = result.value.pages.find((p) => p.database)!
  const child = result.value.pages.find((p) => p.title === '행의 하위')!
  assert.equal(result.value.pages.length, 3, '행은 목록에 하나씩 넣지 않는다')
  assert.equal(database.title, '할 일')
  assert.deepEqual(database.database, { rows: 4, columns: 5, types: { number: 1, date: 1, checkbox: 1 }, bodies: 3, added: 0 })
  assert.deepEqual(result.value.losses, { html: 0, images: 0, links: 0, formatting: 0 })

  // 값 — 제목 · 칸이 원본과 같다(수식 막기의 ' 도 없다)
  const rows = await rowsOf(database.id)
  assert.deepEqual(rows.map((r) => [r.title, r.cells]), original.map((r) => [r.title, r.cells]))

  // 본문 — 속성 줄은 겹치지 않는다
  assert.deepEqual(await shape(rows[0]!.id), [['paragraph', '첫 회의의 본문'], ['image', ''], ['page', '']])
  assert.deepEqual(await shape(rows[1]!.id), [['paragraph', '식 행의 본문']])
  assert.deepEqual(await shape(rows[2]!.id), [['paragraph', '둘째 회의의 본문']])
  assert.deepEqual(await shape(rows[3]!.id), [])
  assert.equal((await bodyBlocks(rows[0]!.id))[2]!.id, child.id)
  assert.deepEqual(await nodeOf(child.id), { type: 'page', parent_id: rows[0]!.id, lifecycle: 'live' })
  assert.deepEqual(await shape(child.id), [['paragraph', '하위의 글']])
  const image = (await bodyBlocks(rows[0]!.id))[1]!.properties?.source as { file_id: string }
  assert.notEqual(image.file_id, upload.file.id)
  assert.deepEqual(Buffer.from((await readFile(fx.owner.ctx, image.file_id))!.bytes), Buffer.from(PNG))

  // 부모 — 데이터베이스 참조 블록이 그 자리에 하나 · 멘션은 새 행을 가리킨다
  const blocks = await bodyBlocks(parent.id)
  assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'database', 'paragraph'])
  assert.equal(blocks[1]!.id, database.id)
  assert.deepEqual(blocks[2]!.title.map(mentionTarget).filter(Boolean), [{ kind: 'page', id: rows[0]!.id }])
  assert.deepEqual(await nodeOf(database.id), { type: 'database', parent_id: parent.id, lifecycle: 'live' })
})

test('★ ② 노션 꼴 — 32hex 이름 · _all 짝 · 노션의 속성 줄 · 데이터베이스 링크 · 언급 안 된 표는 끝에', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const hex = '0123456789abcdef0123456789abcdef'
  const encoded = (path: string) => path.split('/').map(encodeURIComponent).join('/')
  const folder = `프로젝트 ${hex}`
  const tasks = `${folder}/할 일 ${hex}`
  const result = await importZip(fx.owner.ctx, zipOf([
    [`${folder}.md`, `# 프로젝트\n\n앞\n\n[할 일](${encoded(`${tasks}.csv`)})\n\n뒤`],
    [`${tasks}.csv`, '이름,상태,점수\n작업 하나,진행,3\n'],
    [`${tasks}_all.csv`, '이름,상태,점수\n작업 하나,진행,3\n작업 둘,대기,4\n'],
    [`${tasks}/작업 하나 ${hex}.md`, `# 작업 하나\n\n상태: 진행\n점수: 3\n\n표는 [여기](../${encodeURIComponent(`할 일 ${hex}`)}.csv) 참고`],
    [`${tasks}/작업 둘 ${hex}.md`, '# 작업 둘\n\n상태: 다름\n점수: 4'],
    [`${tasks}/새 작업 ${hex}.md`, '# 새 작업\n\n짝이 없다'],
    [`${folder}/메모 ${hex}.csv`, '제목\n하나\n'],
  ]))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped.map((s) => [s.path, s.reason]), [[`${tasks}.csv`, 'duplicate']])
  const parent = result.value.pages.find((p) => p.title === '프로젝트')!
  const [database, memo] = result.value.pages.filter((p) => p.database)
  assert.equal(database!.title, '할 일')
  assert.deepEqual(database!.database, { rows: 3, columns: 3, types: { number: 1 }, bodies: 3, added: 1 })
  const rows = await rowsOf(database!.id)
  assert.deepEqual(rows.map((r) => r.title), ['작업 하나', '작업 둘', '새 작업'])
  assert.deepEqual(await shape(rows[0]!.id), [['paragraph', '표는  참고']])
  assert.deepEqual((await bodyBlocks(rows[0]!.id))[0]!.title.map(mentionTarget).filter(Boolean), [{ kind: 'page', id: database!.id }])
  // 값이 다른 줄은 본문에 남는다
  assert.deepEqual(await shape(rows[1]!.id), [['paragraph', '상태: 다름']])
  assert.deepEqual(await shape(rows[2]!.id), [['paragraph', '짝이 없다']])
  const blocks = await bodyBlocks(parent.id)
  assert.deepEqual(blocks.map((b) => (b.type === 'database' ? ['database', b.id] : [b.type, toPlainText(b.title)])), [
    ['paragraph', '앞'],
    ['database', database!.id],
    ['paragraph', '뒤'],
    ['database', memo!.id],
  ])
  assert.equal((await nodeOf(memo!.id))?.parent_id, parent.id)
})

test('★ ③ 읽을 수 없는 CSV — 그것만 건너뛰고 폴더의 파일은 페이지로 · 그것뿐이면 그 까닭으로 거부', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const result = await importZip(fx.owner.ctx, zipOf([['깨.csv', 'a\n"x'], ['깨/안.md', '# 안\n\n본문']]))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.skipped, [{ path: '깨.csv', reason: 'invalid_csv' }])
  assert.deepEqual(result.value.pages.map((p) => [p.title, p.database]), [['깨', undefined], ['안', undefined]])
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf([['깨.csv', 'a\n"x']])), { ok: false, reason: 'invalid_csv', file: '깨.csv' })
})

test('★ ④ 행 · 칸의 합의 상한 — 더한 행까지 세고 · 전체를 거부하며 아무것도 남지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const before = await liveCount()
  const rows = (n: number) => `a\n${'x\n'.repeat(n)}`
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf([['글.md', '# 남으면 안 된다'], ['one.csv', rows(5000)], ['two.csv', rows(5001)]])), {
    ok: false,
    reason: 'too_many_rows',
    file: 'two.csv',
    limit: 10_000,
  })
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf([['d.csv', rows(10_000)], ['d/더.md', '# 더']])), {
    ok: false,
    reason: 'too_many_rows',
    file: 'd.csv',
    limit: 10_000,
  })
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf([['c.csv', `a,b,c,d,e\n${'v,w,x,y,z\n'.repeat(6_000)}`], ['c/더.md', '# 더']])), {
    ok: false,
    reason: 'too_many_cells',
    file: 'c.csv',
    limit: 30_000,
  })
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf([['큰.csv', rows(10_001)]])), { ok: false, reason: 'too_many_rows', file: '큰.csv', limit: 10_000 })
  assert.equal(await liveCount(), before)
})

test('⑤ 페이지 수의 상한은 본문이 남는 행만 센다 · CSV 만 든 ZIP', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const n = MAX_ZIP_PAGES
  const csv = `이름,수\n${Array.from({ length: n }, (_, i) => `행 ${i},${i}`).join('\n')}\n`
  const files = (body: string): [string, string][] => [['t.csv', csv], ...Array.from({ length: n }, (_, i): [string, string] => [`t/행 ${i}.md`, `# 행 ${i}\n\n**수**: ${i}${body}`])]
  const before = await liveCount()
  // 데이터베이스 하나 + 본문 있는 행 500 = 501
  assert.deepEqual(await importZip(fx.owner.ctx, zipOf(files('\n\n본문'))), { ok: false, reason: 'too_many_files', file: 'export.zip', limit: n })
  assert.equal(await liveCount(), before)
  const result = await importZip(fx.owner.ctx, zipOf(files('')))
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value.pages[0]?.database, { rows: n, columns: 2, types: { number: 1 }, bodies: 0, added: 0 })
  assert.equal((await rowsOf(result.value.pages[0]!.id)).length, n)
})
