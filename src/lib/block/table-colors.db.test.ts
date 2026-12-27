/**
 * 표의 행 · 열 색 — 저장 · 복제 · 버전 되돌리기 (TB-2 · F-01-18 · DB)
 *
 * 색은 `properties`(표의 `column_colors` · 행의 `row_color`) 안이라 마이그레이션이 없다 — 행과 Y.Doc 을 지나 그대로인지 본다.
 * 만든 페이지는 끝에 휴지통으로 보내 비운다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { query } from '../db/pool.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { restoreVersion } from '../history/restore.ts'
import type { BlockId } from '../ids.ts'
import { COLUMN_COLORS_KEY, ROW_COLOR_KEY, TABLE_CELLS_KEY } from './table.ts'
import { duplicatePage } from './duplicate.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { trashPage } from './trash.ts'
import { runTrashPurge } from './trash-purge.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
const made: string[] = []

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
  if (skipReason) return
  for (const id of made) await trashPage(fx.owner.ctx, id as BlockId)
  await runTrashPurge(new Date(Date.now() + 400 * 86_400_000), { workspaces: [fx.workspaceId] })
  const { closePool } = await import('../db/pool.ts')
  await closePool()
})

const table = (rowColor: string | undefined, columnColors: (string | null)[] | undefined): EditorBlock => ({
  id: randomUUID(),
  type: 'table',
  title: [],
  properties: columnColors === undefined ? {} : { [COLUMN_COLORS_KEY]: columnColors },
  format: {},
  children: [0, 1].map((r) => ({
    id: randomUUID(),
    type: 'table_row',
    title: [],
    properties: { [TABLE_CELLS_KEY]: [[textRun(`a${r}`)], [textRun(`b${r}`)]], ...(r === 0 && rowColor !== undefined ? { [ROW_COLOR_KEY]: rowColor } : {}) },
    format: {},
    children: [],
  })),
})

async function colorsOf(pageId: string): Promise<[unknown, unknown[]]> {
  const body = await loadPageBody(fx.owner.ctx, pageId as BlockId)
  const found = body!.doc.blocks.find((b) => b.type === 'table')!
  return [found.properties?.[COLUMN_COLORS_KEY] ?? null, (found.children ?? []).map((r) => r.properties?.[ROW_COLOR_KEY] ?? null)]
}

async function newPage(): Promise<string> {
  const id = (await createPage(fx.owner.ctx, { title: titleFromPlainText('표 색') })).id
  made.push(id)
  return id
}

const save = async (pageId: string, block: EditorBlock): Promise<void> => {
  const saved = await savePageBody(fx.owner.ctx, pageId as BlockId, { blocks: [block] })
  assert.ok(saved.ok, JSON.stringify(saved))
}

describe('표의 행 · 열 색', () => {
  test('★ 저장 → 다시 읽기 · 행 · Y.Doc 이 같다 · 페이지 복제', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    await save(pageId, table('red_background', [null, 'blue']))
    assert.deepEqual(await colorsOf(pageId), [[null, 'blue'], ['red_background', null]])
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId as BlockId)

    const copy = await duplicatePage(fx.owner.ctx, pageId as BlockId)
    assert.ok('page' in copy, JSON.stringify(copy))
    made.push(copy.page.id)
    assert.deepEqual(await colorsOf(copy.page.id), [[null, 'blue'], ['red_background', null]])
  })

  test('★ 버전 되돌리기가 그때의 색을 돌려준다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await newPage()
    const first = table('gray', ['green_background', null])
    await save(pageId, first)
    await query(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [pageId])
    await save(pageId, { ...first, properties: {}, children: first.children!.map((r) => ({ ...r, properties: { [TABLE_CELLS_KEY]: r.properties![TABLE_CELLS_KEY] } })) })
    assert.deepEqual(await colorsOf(pageId), [null, [null, null]])

    const [version] = await query<{ id: string }>(`SELECT id FROM page_version WHERE page_id = $1 ORDER BY through_seq LIMIT 1`, [pageId])
    assert.ok(version, '쉼 버전')
    const restored = await restoreVersion(fx.owner.ctx, pageId, version.id)
    assert.ok(restored.ok, JSON.stringify(restored))
    assert.deepEqual(await colorsOf(pageId), [['green_background', null], ['gray', null]])
    await assertBodyMatchesYDoc(fx.owner.ctx, pageId as BlockId)
  })
})
