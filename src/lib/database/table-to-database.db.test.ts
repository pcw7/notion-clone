/**
 * 표를 데이터베이스로 바꾸기 — TD-1 (F-01-18 · F-04-01, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 심플 테이블 · §3.5 [보강 I-1]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 머리 있는 표 → 속성 이름(머리 글) · 행 수(머리 행은 행이 아니다) · 값(RichText 그대로 — 굵게 · 링크) · 순서
 *   ② ★ 머리 없는 표 → `열 N` · 모든 행이 행이다
 *   ③ ★ 표 자리에 database_ref 가 서고 표 블록은 본문에 없다(Y.Doc · block 행 둘 다) · 앞뒤 블록은 그대로 · 토글 안의 표도 된다
 *   ④ ★ 보기만 되는 사람 · 잠긴 페이지 · 다른 페이지의 표 — 거부되고 아무것도 바뀌지 않는다
 *   ⑤ 같은 머리 이름 → 번호 · 빈 머리 → `열 N` · 빈 셀은 값 없음
 *   ⑥ ★ 상한 초과(행 · 열) 거부 — 아무것도 바뀌지 않는다
 *   ⑦ 속성 값 계약이 받지 않는 run 은 글로 바뀐다(순수 함수)
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { loadDocState } from '../collab/doc-store.ts'
import { textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { queryOne } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { stopInheriting, grantAccess, revokeAccess } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { readBodyPm } from '../collab/ydoc.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { MAX_PROPERTIES_PER_DATA_SOURCE } from './property.ts'
import { getSchema } from './property-schema.ts'
import { listRows } from './row.ts'
import { cellRuns, columnNames, convertTableToDatabase, MAX_TABLE_DATABASE_ROWS } from './table-to-database.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const t = (text: string): RichTextRun[] => [textRun(text)]
const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)] })

function tableBlock(cells: RichTextRun[][][], options: { header?: boolean; rowHeader?: boolean; id?: string } = {}): EditorBlock {
  return {
    id: options.id ?? randomUUID(),
    type: 'table',
    title: [],
    properties: { ...(options.header ? { has_column_header: true } : {}), ...(options.rowHeader ? { has_row_header: true } : {}) },
    children: cells.map((row) => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: row } })),
  } as EditorBlock
}

async function owner(): Promise<Actor> {
  const workspaceId = await createBareWorkspace('표를 데이터베이스로')
  return joinAs(workspaceId, await createUser('소유자'), 'owner')
}

/** 본문이 [앞 · 표 · 뒤] 인 페이지. */
async function pageWithTable(actor: Actor, table: EditorBlock): Promise<{ pageId: string; front: string; back: string }> {
  const pageId = (await createPage(actor.ctx, { title: titleFromPlainText('페이지') })).id as string
  const front = randomUUID()
  const back = randomUUID()
  const saved = await savePageBody(actor.ctx, pageId as never, { blocks: [para('앞', front), table, para('뒤', back)] })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  return { pageId, front, back }
}

const plain = (runs: readonly RichTextRun[]): string => runs.map((r) => r.plain_text ?? r.text?.content ?? '').join('')

async function topLevelIds(actor: Actor, pageId: string): Promise<{ id: string; type: string }[]> {
  const loaded = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(loaded)
  return loaded.doc.blocks.map((b) => ({ id: b.id, type: b.type }))
}

async function allRows(actor: Actor, dataSourceId: string) {
  const listed = await listRows(actor.ctx, dataSourceId, { limit: 200 })
  assert.equal(listed.ok, true, JSON.stringify(listed))
  if (!listed.ok) throw new Error('unreachable')
  return listed.value.rows
}

const cellOf = (properties: Readonly<Record<string, unknown>>, propertyId: string): RichTextRun[] => {
  const value = properties[propertyId] as { title?: RichTextRun[]; rich_text?: RichTextRun[] } | undefined
  return value?.title ?? value?.rich_text ?? []
}

// ── ① · ② · ③ ──────────────────────────────────────────────────────────

describe('① 머리 있는 표', () => {
  test('★ 속성 이름은 머리 글 · 머리 행은 행이 아니다 · 값은 RichText 그대로 · 순서를 지킨다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const bold = textRun('굵게', { bold: true })
    const link: RichTextRun = { ...textRun('링크'), text: { content: '링크', link: { url: 'https://example.com/a' } }, href: 'https://example.com/a' }
    const table = tableBlock(
      [
        [t('  제목 '), t('분류'), t('메모')],
        [[bold, textRun(' 뒤')], t('A'), [link]],
        [t('둘째'), t('B'), t('')],
        [t('셋째'), [], t('마지막')],
      ],
      { header: true, rowHeader: true },
    )
    const { pageId } = await pageWithTable(actor, table)

    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (!done.ok) return
    assert.deepEqual([done.value.propertyCount, done.value.rowCount], [3, 3])

    const schema = await getSchema(actor.ctx, done.value.dataSourceId)
    assert.equal(schema.ok, true)
    if (!schema.ok) return
    assert.deepEqual(schema.value.properties.map((p) => [p.name, p.type]), [['제목', 'title'], ['분류', 'rich_text'], ['메모', 'rich_text']])
    const [titleId, kindId, memoId] = schema.value.properties.map((p) => p.id) as [string, string, string]

    const rows = await allRows(actor, done.value.dataSourceId)
    assert.equal(rows.length, 3)
    assert.deepEqual(rows.map((r) => plain(cellOf(r.properties, titleId))), ['굵게 뒤', '둘째', '셋째'])
    // RichText 그대로 — 굵게 · 링크
    assert.deepEqual(cellOf(rows[0]!.properties, titleId).map((r) => [r.text?.content, r.annotations.bold]), [['굵게', true], [' 뒤', false]])
    assert.equal(cellOf(rows[0]!.properties, memoId)[0]!.text?.link?.url, 'https://example.com/a')
    // 빈 셀은 값 없음
    assert.deepEqual(rows.map((r) => plain(cellOf(r.properties, kindId))), ['A', 'B', ''])
    assert.deepEqual(rows.map((r) => plain(cellOf(r.properties, memoId))), ['링크', '', '마지막'])
    assert.equal(rows[1]!.properties[memoId] === undefined || plain(cellOf(rows[1]!.properties, memoId)) === '', true)
  })
})

describe('② 머리 없는 표', () => {
  test('★ 속성 이름은 `열 N` · 모든 행이 행이다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('가'), t('나')], [t('다'), t('라')]])
    const { pageId } = await pageWithTable(actor, table)
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (!done.ok) return
    const schema = await getSchema(actor.ctx, done.value.dataSourceId)
    if (!schema.ok) throw new Error('unreachable')
    assert.deepEqual(schema.value.properties.map((p) => p.name), ['열 1', '열 2'])
    const rows = await allRows(actor, done.value.dataSourceId)
    assert.deepEqual(rows.map((r) => plain(cellOf(r.properties, schema.value.properties[0]!.id))), ['가', '다'])
  })
})

describe('③ 본문', () => {
  test('★ 표 자리에 database_ref · 표 블록은 본문에 없다(Y.Doc · block 행) · 앞뒤는 그대로', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('머리')], [t('값')]], { header: true })
    const { pageId, front, back } = await pageWithTable(actor, table)
    const tableRowIds = (table.children ?? []).map((r) => r.id)

    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (!done.ok) return

    // 본문(투영된 행을 읽는 길) — [앞 · 데이터베이스 · 뒤]
    const top = await topLevelIds(actor, pageId)
    assert.deepEqual(top.map((b) => b.type), ['paragraph', 'database', 'paragraph'])
    assert.deepEqual([top[0]!.id, top[1]!.id, top[2]!.id], [front, done.value.databaseId, back])

    // Y.Doc — 표 컨테이너가 없고 참조가 있다
    const state = await loadDocState(actor.ctx, pageId)
    assert.equal(state.ok, true)
    if (!state.ok) return
    const json = JSON.stringify(readBodyPm(state.value.ydoc).toJSON())
    assert.equal(json.includes(table.id), false, '표 블록이 Y.Doc 에 남았다')
    assert.equal(json.includes(done.value.databaseId), true)
    assert.equal(json.includes('"table_row"'), false)

    // block 행 — 표 · 행은 없다(투영이 치웠다) · 데이터베이스는 이 페이지 밑 · 인라인
    const left = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE id = ANY($1::uuid[]) AND lifecycle = 'live'`, [[table.id, ...tableRowIds]])
    assert.equal(Number(left.n), 0)
    const db = await queryOne<{ parent_id: string; is_inline: boolean }>(
      `SELECT b.parent_id, d.is_inline FROM block b JOIN database d ON d.id = b.id WHERE b.id = $1`,
      [done.value.databaseId],
    )
    assert.deepEqual([db.parent_id, db.is_inline], [pageId, true])
  })

  test('토글 안의 표도 그 페이지 본문이면 된다 — 그 자리에 선다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('a'), t('b')]])
    const toggle: EditorBlock = { id: randomUUID(), type: 'toggle', title: t('토글'), children: [table] }
    const pageId = (await createPage(actor.ctx, { title: titleFromPlainText('토글') })).id as string
    const saved = await savePageBody(actor.ctx, pageId as never, { blocks: [toggle] })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (!done.ok) return
    const loaded = await loadPageBody(actor.ctx, pageId as never)
    const inner = loaded?.doc.blocks[0]?.children ?? []
    assert.deepEqual(inner.map((b) => [b.type, b.id]), [['database', done.value.databaseId]])
  })
})

// ── ④ 거부 ────────────────────────────────────────────────────────────

async function untouched(actor: Actor, pageId: string, tableId: string): Promise<void> {
  const top = await topLevelIds(actor, pageId)
  assert.deepEqual(top.map((b) => b.type), ['paragraph', 'table', 'paragraph'])
  assert.equal(top[1]!.id, tableId)
  const dbs = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE type = 'database' AND parent_id = $1`, [pageId])
  assert.equal(Number(dbs.n), 0)
}

describe('④ 거부 — 아무것도 바뀌지 않는다', () => {
  test('★ 보기만 되는 사람 · 못 보는 사람', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('a')], [t('b')]])
    const { pageId } = await pageWithTable(actor, table)
    const viewer = await joinAs(actor.ctx.workspaceId, await createUser('보는 사람'), 'member')
    const stranger = await joinAs(actor.ctx.workspaceId, await createUser('못 보는 사람'), 'member')
    assert.equal((await stopInheriting(actor.ctx, pageId)).ok, true)
    assert.equal((await grantAccess(actor.ctx, pageId, { type: 'user', id: actor.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(actor.ctx, pageId, { type: 'user', id: viewer.userId }, 'view')).ok, true)
    assert.equal((await revokeAccess(actor.ctx, pageId, { type: 'workspace_everyone' })).ok, true)

    const asViewer = await convertTableToDatabase(viewer.ctx, { pageId, tableBlockId: table.id })
    assert.deepEqual([asViewer.ok, asViewer.ok ? null : asViewer.reason], [false, 'forbidden'])
    const asStranger = await convertTableToDatabase(stranger.ctx, { pageId, tableBlockId: table.id })
    assert.deepEqual([asStranger.ok, asStranger.ok ? null : asStranger.reason], [false, 'not_found'])
    await untouched(actor, pageId, table.id)
  })

  test('★ 잠긴 페이지', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('a')], [t('b')]])
    const { pageId } = await pageWithTable(actor, table)
    assert.equal((await setPageLock(actor.ctx, pageId as never, true)).ok, true)
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.deepEqual([done.ok, done.ok ? null : done.reason], [false, 'locked'])
    await untouched(actor, pageId, table.id)
  })

  test('★ 다른 페이지의 표 · 표가 아닌 블록 · 없는 블록 · uuid 가 아닌 값', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('a')], [t('b')]])
    const { pageId, front } = await pageWithTable(actor, table)
    const otherTable = tableBlock([[t('x')]])
    const other = await pageWithTable(actor, otherTable)

    for (const [page, block] of [[pageId, otherTable.id], [other.pageId, table.id], [pageId, front], [pageId, randomUUID()], [pageId, 'x'], ['x', table.id]] as const) {
      const done = await convertTableToDatabase(actor.ctx, { pageId: page, tableBlockId: block })
      assert.deepEqual([done.ok, done.ok ? null : done.reason], [false, 'not_found'], `${page} / ${block}`)
    }
    await untouched(actor, pageId, table.id)
    await untouched(actor, other.pageId, otherTable.id)
  })
})

// ── ⑤ 이름 · 빈 셀 ────────────────────────────────────────────────────

describe('⑤ 이름', () => {
  test('★ 같은 머리 이름은 번호 · 빈 머리는 `열 N` · 열 번호와 겹치면 다시 번호', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([[t('이름'), t('이름'), t(''), t('열 2'), t('이름')], [t('a'), t('b'), t('c'), t('d'), t('e')]], { header: true })
    const { pageId } = await pageWithTable(actor, table)
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (!done.ok) return
    const schema = await getSchema(actor.ctx, done.value.dataSourceId)
    if (!schema.ok) throw new Error('unreachable')
    assert.deepEqual(schema.value.properties.map((p) => p.name), ['이름', '이름 2', '열 3', '열 2', '이름 3'])
  })

  test('순수 — 머리가 없으면 `열 N` · 번호를 붙여도 상한을 넘지 않는다', () => {
    assert.deepEqual(columnNames(3, null), ['열 1', '열 2', '열 3'])
    const long = 'ㄱ'.repeat(200)
    const names = columnNames(2, [t(long), t(long)])
    assert.equal(names[0]!.length, 200)
    assert.equal(names[1]!.length, 200)
    assert.notEqual(names[0], names[1])
  })
})

// ── ⑥ 상한 ────────────────────────────────────────────────────────────

describe('⑥ 상한', () => {
  test('★ 행이 상한을 넘으면 `too_large` — 아무것도 바뀌지 않는다', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const rows = Array.from({ length: MAX_TABLE_DATABASE_ROWS + 1 }, (_, i) => [t(`r${i}`)])
    const table = tableBlock(rows)
    const { pageId } = await pageWithTable(actor, table)
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.deepEqual([done.ok, done.ok ? null : done.reason], [false, 'too_large'])
    assert.match(done.ok ? '' : (done.message ?? ''), /행이 너무 많아/)
    await untouched(actor, pageId, table.id)
  })

  test('★ 열이 속성 상한을 넘으면 `too_large`', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const table = tableBlock([Array.from({ length: MAX_PROPERTIES_PER_DATA_SOURCE + 1 }, (_, i) => t(`c${i}`))])
    const { pageId } = await pageWithTable(actor, table)
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: table.id })
    assert.deepEqual([done.ok, done.ok ? null : done.reason], [false, 'too_large'])
    assert.match(done.ok ? '' : (done.message ?? ''), /열이 너무 많아/)
    await untouched(actor, pageId, table.id)
  })

  test('머리 행은 세지 않는다 — 머리 + 30행이면 행 30개(상한까지 다 만드는 시험은 느려 두지 않는다)', async (ctx) => {
    if (skipReason) return ctx.skip(skipReason)
    const actor = await owner()
    const rows = [[t('머리')], ...Array.from({ length: 30 }, (_, i) => [t(`r${i}`)])]
    const { pageId } = await pageWithTable(actor, tableBlock(rows, { header: true }))
    const loaded = await loadPageBody(actor.ctx, pageId as never)
    const tableId = loaded!.doc.blocks[1]!.id
    const done = await convertTableToDatabase(actor.ctx, { pageId, tableBlockId: tableId })
    assert.equal(done.ok, true, JSON.stringify(done))
    if (done.ok) assert.equal(done.value.rowCount, 30)
  })
})

// ── ⑦ 받지 않는 run ───────────────────────────────────────────────────

describe('⑦ 속성 값 계약이 받지 않는 run', () => {
  test('깨진 멘션은 그 run 의 글로 · 받는 run 은 그대로 · 글이 없으면 빈 셀', () => {
    const bold = textRun('굵게', { bold: true })
    const broken = { ...textRun('@누구'), type: 'mention', text: undefined, mention: { type: 'user', user: { id: 'not-a-uuid' } } } as unknown as RichTextRun
    const runs = cellRuns([bold, broken])
    assert.deepEqual(runs.map((r) => [r.type, r.plain_text]), [['text', '굵게'], ['text', '@누구']])
    assert.equal(runs[0]!.annotations.bold, true)
    assert.deepEqual(cellRuns([textRun('')]), [])
    assert.deepEqual(cellRuns(undefined), [])
    assert.deepEqual(cellRuns([{ ...broken, plain_text: '' }]), [])
  })
})
