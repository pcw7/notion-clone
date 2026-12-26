/**
 * 표의 행 · 열 옮기기가 저장된 뒤 — TB-1 (F-01-18 · DB)
 *
 * 이 파일이 지키는 것. 편집기의 명령(`applyTableEdit`)을 참여자의 Y.Doc 에 걸고 저장 길(`appendDocUpdate`)로 보낸 뒤
 *   ① ★ 행 블록의 차례(`order_key`) · 행 id · 셀의 글 · 서식 · 멘션이 옮긴 대로
 *   ② ★ 백링크(`link_edge`)는 그 행 블록을 그대로 가리키고 · 검색 색인에 셀의 글이 남는다
 *   ③ ★ 코멘트 스레드는 남는다(표 블록에 달린다) — 글자 범위는 행을 따라가지 않는다(정본 [보강 TB-1] ⑨)
 *   ④ 열 옮기기 뒤 셀의 차례 · 열 폭
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Transaction } from '@tiptap/pm/state'

import { loadDocState } from '../collab/doc-store.ts'
import { textRangeAnchor } from '../comment/anchor.ts'
import { createDiscussion, listDiscussions } from '../comment/discussion.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { applyTableStructureEdit as applyTableEdit } from '../editor/table-structure.ts'
import type { AnyTableEdit as TableEdit } from '../editor/table.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { changesSince, edit, peer } from '../testing/collab-peers.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { appendDocUpdate } from './body-write.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { savePageBody } from './save-page-body.ts'
import { COLUMN_WIDTHS_KEY, TABLE_CELLS_KEY } from './table.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const block = (type: string, properties: Record<string, unknown> = {}, children: EditorBlock[] = []): EditorBlock => ({
  id: randomUUID(),
  type: type as EditorBlock['type'],
  title: [],
  properties,
  format: {},
  children,
})

type Row = { id: string; properties: Record<string, unknown> }
const rowsOf = (tableId: string) => query<Row>(`SELECT id, properties FROM block WHERE parent_id = $1 ORDER BY order_key, id`, [tableId])
const textsOf = (row: Row) => (row.properties[TABLE_CELLS_KEY] as RichTextRun[][]).map((cell) => toPlainText(cell))

/** 참여자가 표를 고쳐 보낸다 — 화면의 명령과 같은 `applyTableEdit`. */
async function send(pageId: string, tableId: string, change: TableEdit): Promise<void> {
  const state = await loadDocState(fx.owner.ctx, pageId)
  assert.ok(state.ok)
  const client = peer(state.value.ydoc, 5151)
  edit(client, (tr: Transaction) => {
    assert.equal(applyTableEdit(tr, tableId, change), true)
  })
  const sent = await appendDocUpdate(fx.owner.ctx, pageId, changesSince(client, state.value.ydoc), { origin: 'editor' })
  assert.ok(sent.ok, JSON.stringify(sent))
}

/** 투영이 따라올 때까지. */
async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  let value = await read()
  for (let i = 0; i < 80 && !done(value); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    value = await read()
  }
  return value
}

test('★ 옮긴 뒤 저장 — 행 차례 · 행 id · 셀 · 백링크 · 검색 색인 · 코멘트 · 열 옮기기', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const pageId = (await createPage(fx.owner.ctx, { title: titleFromPlainText('표 옮기기') })).id
  const plain = textRun('').annotations
  const bold: RichTextRun = { ...textRun('굵은셀'), annotations: { ...plain, bold: true } }
  const mention: RichTextRun = { type: 'mention', mention: { type: 'user', user: { id: fx.owner.userId } }, annotations: plain, plain_text: '사람', href: null }
  const row = (...cells: RichTextRun[][]) => block('table_row', { [TABLE_CELLS_KEY]: cells })
  const rows = [row([textRun('첫째행낱말')], [mention]), row([textRun('둘째행낱말')], [bold]), row([textRun('셋째행낱말')], [])]
  const table = block('table', { [COLUMN_WIDTHS_KEY]: [100, 300] }, rows)
  assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [table] })).ok)
  const before = await rowsOf(table.id)
  assert.deepEqual(before.map((r) => r.id), rows.map((r) => r.id))

  // 첫 행 첫 칸의 글자 범위에 코멘트.
  const state = await loadDocState(fx.owner.ctx, pageId)
  assert.ok(state.ok)
  // 표 내용의 첫 칸부터: 행 · 셀 여는 자리 2.
  const anchor = textRangeAnchor(state.value.ydoc, table.id, 2, 7)
  assert.equal(anchor?.quotedText, '첫째행낱말')
  const made = await createDiscussion(fx.owner.ctx, { pageId, blockId: table.id, anchor, richText: [textRun('이 칸')] })
  assert.ok(made.ok, JSON.stringify(made))

  await send(pageId, table.id, { kind: 'move_row', from: 0, to: 2 })
  const want = [rows[1]!.id, rows[2]!.id, rows[0]!.id]
  const after = await waitFor(() => rowsOf(table.id), (now) => now.map((r) => r.id).join() === want.join())
  assert.deepEqual(after.map((r) => r.id), want, '행 차례(order_key) · 행 id')
  for (const moved of after) assert.deepEqual(moved.properties, before.find((r) => r.id === moved.id)!.properties)
  await assertBodyMatchesYDoc(fx.owner.ctx, pageId)

  const edges = await query<{ source_block_id: string; target_id: string }>(`SELECT source_block_id, target_id FROM link_edge WHERE source_page_id = $1`, [pageId])
  assert.deepEqual(edges, [{ source_block_id: rows[0]!.id, target_id: fx.owner.userId }], '백링크는 옮긴 행 블록 그대로')
  const indexed = await waitFor(
    () => query<{ body_text: string | null }>(`SELECT body_text FROM search_document WHERE doc_id = $1`, [pageId]),
    (now) => (now[0]?.body_text ?? '').indexOf('둘째행낱말') < (now[0]?.body_text ?? '').indexOf('첫째행낱말'),
  )
  const body = indexed[0]?.body_text ?? ''
  for (const word of ['첫째행낱말', '둘째행낱말', '셋째행낱말', '굵은셀']) assert.ok(body.includes(word), `${word} — ${body}`)

  const listed = await listDiscussions(fx.owner.ctx, pageId)
  assert.ok(listed.ok)
  assert.equal(listed.discussions.length, 1, '스레드는 남는다')
  assert.equal(listed.discussions[0]!.blockId, table.id)
  assert.equal(listed.discussions[0]!.anchor?.quotedText, '첫째행낱말', '원문 인용은 남는다')
  const range = listed.discussions[0]!.anchor?.range ?? null
  assert.notEqual(range === null ? null : toPlainText([textRun(range.text)]), '첫째행낱말', '글자 범위는 옮긴 글을 따라가지 않는다')

  await send(pageId, table.id, { kind: 'move_column', from: 0, to: 1 })
  const swapped = await waitFor(() => rowsOf(table.id), (now) => textsOf(now[2]!)[1] === '첫째행낱말')
  assert.deepEqual(swapped.map(textsOf), [['굵은셀', '둘째행낱말'], ['', '셋째행낱말'], ['사람', '첫째행낱말']])
  const widths = await query<{ properties: Record<string, unknown> }>(`SELECT properties FROM block WHERE id = $1`, [table.id])
  assert.deepEqual(widths[0]!.properties[COLUMN_WIDTHS_KEY], [300, 100])
  await assertBodyMatchesYDoc(fx.owner.ctx, pageId)
})
