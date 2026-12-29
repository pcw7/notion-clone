/**
 * 행의 속성 값 색인 — PS-1 (F-07-01 · 마이그레이션 0207)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 PS-1 · 마이그레이션 0207] 행의 속성 값 색인
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 텍스트 속성 값으로 행을 찾는다 — 한국어(pg_bigm) · 라틴(tsvector) · 스니펫이 그 자리를 보인다
 *   ② ★ 값을 고치면 새 값으로 찾고 옛 값으로는 안 찾는다 · 비우면 안 찾는다
 *   ③ ★ 템플릿 행은 속성 값으로도 안 나온다
 *   ④ ★ 볼 수 없는 데이터베이스의 행은 속성 값으로도 안 나온다
 *   ⑤ ★ 지운 속성(soft delete)의 값으로는 안 찾고 되살리면 다시 찾는다 · 휴지통의 행은 안 나온다
 *   ⑥ ★ 선택 속성은 옵션 id 문자열로 안 걸린다
 *   ⑦ 제목에 걸린 행이 속성에만 걸린 행보다 앞선다
 *   ⑧ ★ 여러 행을 한 문장으로 쓰는 길(데이터베이스 복제 · 한 문장 UPDATE)도 색인된다 · 행 복제
 *   ⑨ ★ 백필(집계) · `search:reindex` 가 `prop_text` 를 채운다
 *   ⑩ ★ 집계가 셀 표를 통째로 훑지 않는다(셀을 쓸 때마다 도는 길 — 일반 계획에서도 인덱스)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { type Actor, type Fixture, createUser, joinAs, makeFixture, probeDatabase } from '../testing/db-fixtures.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty, deleteProperty, restoreProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, trashRow, updateCells } from '../database/row.ts'
import { duplicateRow } from '../database/row-duplicate.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { createTemplate } from '../database/template.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { textRun } from '../contracts/rich-text.ts'
import { searchPages } from './search.ts'
import { reindexPages } from './reindex.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  other = await joinAs(fx.workspaceId, await createUser('다른 멤버'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

type Table = { databaseId: string; dataSourceId: string; titleId: string; memoId: string }

const newTable = async (name: string): Promise<Table> => {
  const created = await createDatabase(fx.owner.ctx, { name })
  assert.equal(created.ok, true)
  if (!created.ok) throw new Error('unreachable')
  const schema = await getSchema(fx.owner.ctx, created.value.dataSourceId)
  assert.equal(schema.ok, true)
  if (!schema.ok) throw new Error('unreachable')
  const memo = await addProperty(fx.owner.ctx, created.value.dataSourceId, { name: '메모', type: 'rich_text' })
  assert.equal(memo.ok, true, `속성 만들기 실패: ${memo.ok === false ? memo.reason : ''}`)
  if (!memo.ok) throw new Error('unreachable')
  return {
    databaseId: created.value.id,
    dataSourceId: created.value.dataSourceId,
    titleId: schema.value.properties.find((p) => p.type === 'title')!.id,
    memoId: memo.value.properties.find((p) => p.name === '메모')!.id,
  }
}

const titleCell = (propertyId: string, text: string) => ({ propertyId, value: { type: 'title' as const, title: [textRun(text)] } })
const memoCell = (propertyId: string, text: string) => ({ propertyId, value: { type: 'rich_text' as const, rich_text: text === '' ? [] : [textRun(text)] } })

const newRow = async (table: Table, title: string, memo?: string): Promise<string> => {
  const cells = [titleCell(table.titleId, title), ...(memo === undefined ? [] : [memoCell(table.memoId, memo)])]
  const made = await createRow(fx.owner.ctx, table.dataSourceId, { cells })
  assert.equal(made.ok, true, `행 만들기 실패: ${made.ok === false ? made.reason : ''}`)
  if (!made.ok) throw new Error('unreachable')
  return made.value.id
}

const setMemo = async (table: Table, row: string, memo: string): Promise<void> => {
  const done = await updateCells(fx.owner.ctx, row, { cells: [memoCell(table.memoId, memo)] })
  assert.equal(done.ok, true, `셀 고치기 실패: ${done.ok === false ? done.reason : ''}`)
}

const hitsOf = async (actor: Actor, q: string) => {
  const out = await searchPages(actor.ctx, { query: q })
  assert.equal(out.ok, true, `검색이 거부됐다: ${out.ok === false ? out.reason : ''}`)
  return out.ok && !out.fuzzy ? out.results.results : []
}
const idsOf = async (actor: Actor, q: string) => (await hitsOf(actor, q)).map((h) => h.pageId)

const propTextOf = async (docId: string): Promise<string | null> =>
  (await query<{ prop_text: string | null }>(`SELECT prop_text FROM search_document WHERE doc_id = $1`, [docId]))[0]?.prop_text ?? null

const makePrivate = async (nodeId: string): Promise<void> => {
  const cut = await stopInheriting(fx.owner.ctx, nodeId)
  assert.equal(cut.ok, true, `stopInheriting 실패`)
  const granted = await grantAccess(fx.owner.ctx, nodeId, { type: 'user', id: fx.owner.userId }, 'full_access')
  assert.equal(granted.ok, true, `grantAccess 실패`)
  const revoked = await revokeAccess(fx.owner.ctx, nodeId, { type: 'workspace_everyone', id: null })
  assert.equal(revoked.ok, true, `revokeAccess 실패`)
}

describe('행의 속성 값 색인 (PS-1)', () => {
  test('★ ① 텍스트 속성 값으로 행을 찾는다 — 한국어 · 라틴 · 스니펫이 그 자리를 보인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`속성 표 ${stamp}`)
    const korean = await newRow(table, `행가 ${stamp}`, `거래처는 한강물류 ${stamp} 이고 담당자가 바뀌었다`)
    const latin = await newRow(table, `행나 ${stamp}`, `ref code zebracrossing${stamp} pending`)

    const k = await hitsOf(fx.owner, `한강물류 ${stamp}`)
    assert.deepEqual(k.map((h) => h.pageId), [korean], '한국어 축(pg_bigm — 조사가 붙어도)')
    assert.ok(k[0]!.snippet.includes('한강물류'), `스니펫이 속성 값의 그 자리를 보인다: ${k[0]!.snippet}`)
    assert.deepEqual(await idsOf(fx.owner, `한강물류가`), [], '(전제) 다른 말은 안 걸린다')

    const l = await hitsOf(fx.owner, `zebracrossing${stamp}`)
    assert.deepEqual(l.map((h) => h.pageId), [latin], '라틴 축(tsvector)')
    assert.deepEqual(await idsOf(other, `한강물류 ${stamp}`), [korean], '데이터베이스를 볼 수 있는 다른 멤버도')
  })

  test('★ ② 값을 고치면 새 값으로 찾고 옛 값으로는 안 찾는다 · 비우면 안 찾는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`고침 표 ${stamp}`)
    const row = await newRow(table, `고침행 ${stamp}`, `옛메모말 ${stamp}`)
    assert.deepEqual(await idsOf(fx.owner, `옛메모말 ${stamp}`), [row])

    await setMemo(table, row, `새메모말 ${stamp}`)
    assert.deepEqual(await idsOf(fx.owner, `새메모말 ${stamp}`), [row])
    assert.deepEqual(await idsOf(fx.owner, `옛메모말 ${stamp}`), [], '옛 값은 색인에 남지 않는다')

    await setMemo(table, row, '')
    assert.deepEqual(await idsOf(fx.owner, `새메모말 ${stamp}`), [], '비우면 안 찾는다')
    assert.equal(await propTextOf(row), null)
  })

  test('★ ③ 템플릿 행은 속성 값으로도 안 나온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`틀 표 ${stamp}`)
    const template = await createTemplate(fx.owner.ctx, table.dataSourceId, { title: `틀이름 ${stamp}` })
    assert.equal(template.ok, true)
    if (!template.ok) throw new Error('unreachable')
    await setMemo(table, template.value.id, `틀속말 ${stamp}`)
    assert.ok((await propTextOf(template.value.id))?.includes('틀속말'), '(전제) 템플릿의 prop_text 는 채워진다 — 빼는 것은 읽는 질의다')
    assert.deepEqual(await idsOf(fx.owner, `틀속말 ${stamp}`), [], '템플릿은 속성 값으로도 안 나온다')
    const row = await newRow(table, `보통행 ${stamp}`, `틀속말 ${stamp}`)
    assert.deepEqual(await idsOf(fx.owner, `틀속말 ${stamp}`), [row], '같은 말을 가진 보통 행은 나온다')
  })

  test('★ ④ 볼 수 없는 데이터베이스의 행은 속성 값으로도 안 나온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const secret = await newTable(`비밀 속성 표 ${stamp}`)
    const hidden = await newRow(secret, `비밀행 ${stamp}`, `연봉인상률 ${stamp}`)
    await makePrivate(secret.databaseId)
    assert.deepEqual(await idsOf(fx.owner, `연봉인상률 ${stamp}`), [hidden], '소유자는 찾는다')
    assert.deepEqual(await idsOf(other, `연봉인상률 ${stamp}`), [], '볼 수 없는 데이터베이스의 행은 없다')
  })

  test('★ ⑤ 지운 속성의 값으로는 안 찾고 되살리면 찾는다 · 휴지통의 행은 안 나온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`속성삭제 표 ${stamp}`)
    const row = await newRow(table, `삭제행 ${stamp}`, `지울속성말 ${stamp}`)
    assert.deepEqual(await idsOf(fx.owner, `지울속성말 ${stamp}`), [row])

    const removed = await deleteProperty(fx.owner.ctx, table.dataSourceId, table.memoId)
    assert.equal(removed.ok, true, `속성 지우기 실패: ${removed.ok === false ? removed.reason : ''}`)
    assert.deepEqual(await idsOf(fx.owner, `지울속성말 ${stamp}`), [], '지운 속성의 값으로는 안 찾는다')
    const back = await restoreProperty(fx.owner.ctx, table.dataSourceId, table.memoId)
    assert.equal(back.ok, true, `속성 되살리기 실패: ${back.ok === false ? back.reason : ''}`)
    assert.deepEqual(await idsOf(fx.owner, `지울속성말 ${stamp}`), [row], '되살리면 다시 찾는다')

    const trashed = await trashRow(fx.owner.ctx, row)
    assert.equal(trashed.ok, true)
    assert.deepEqual(await idsOf(fx.owner, `지울속성말 ${stamp}`), [], '휴지통의 행은 안 나온다')
  })

  test('★ ⑥ 선택 속성은 옵션 id 문자열로 안 걸린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`선택 표 ${stamp}`)
    const sel = await addProperty(fx.owner.ctx, table.dataSourceId, { name: '단계', type: 'select' })
    assert.equal(sel.ok, true)
    if (!sel.ok) throw new Error('unreachable')
    const selId = sel.value.properties.find((p) => p.name === '단계')!.id
    const opt = await addSelectOption(fx.owner.ctx, table.dataSourceId, selId, { name: `진행중${stamp}` })
    assert.equal(opt.ok, true)
    if (!opt.ok) throw new Error('unreachable')
    const optionId = opt.value.option.id
    const made = await createRow(fx.owner.ctx, table.dataSourceId, {
      cells: [titleCell(table.titleId, `선택행 ${stamp}`), { propertyId: selId, value: { type: 'select', select: { id: optionId } } }],
    })
    assert.equal(made.ok, true)
    if (!made.ok) throw new Error('unreachable')
    const stored = await query<{ text_value: string }>(`SELECT text_value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [made.value.id, selId])
    assert.equal(stored[0]?.text_value, optionId, '(전제) 사이드카는 옵션 id 다')
    assert.equal(await propTextOf(made.value.id), null)
    assert.deepEqual(await idsOf(fx.owner, optionId), [], '옵션 id 로는 안 걸린다')
  })

  test('⑦ 제목에 걸린 행이 속성에만 걸린 행보다 앞선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`순서 표 ${stamp}`)
    const propOnly = await newRow(table, `딴이름 ${stamp}`, `고래상어${stamp} 관련`)
    const titled = await newRow(table, `고래상어${stamp} 보고`)
    // 라틴 축도 같다
    const propOnlyLatin = await newRow(table, `딴이름2 ${stamp}`, `narwhal${stamp} 관련`)
    const titledLatin = await newRow(table, `narwhal${stamp} report`)
    assert.deepEqual(await idsOf(fx.owner, `고래상어${stamp}`), [titled, propOnly])
    assert.deepEqual(await idsOf(fx.owner, `narwhal${stamp}`), [titledLatin, propOnlyLatin])
  })

  test('★ ⑧ 여러 행을 한 문장으로 쓰는 길도 색인된다 — 데이터베이스 복제 · 행 복제 · 한 문장 UPDATE', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`복제 표 ${stamp}`)
    const a = await newRow(table, `원본가 ${stamp}`, `복제대상말A${stamp}`)
    const b = await newRow(table, `원본나 ${stamp}`, `복제대상말B${stamp}`)

    const copy = await duplicateRow(fx.owner.ctx, a)
    assert.equal(copy.ok, true, `행 복제 실패: ${copy.ok === false ? copy.reason : ''}`)
    assert.equal((await idsOf(fx.owner, `복제대상말A${stamp}`)).length, 2, '행 복제본도 찾는다')

    const dup = await duplicateDatabase(fx.owner.ctx, table.databaseId, { content: true })
    assert.equal(dup.ok, true, `데이터베이스 복제 실패: ${dup.ok === false ? dup.reason : ''}`)
    assert.equal((await idsOf(fx.owner, `복제대상말B${stamp}`)).length, 2, '데이터베이스 복제의 행도 찾는다(한 문장 INSERT … SELECT)')

    // 한 문장으로 여러 행의 값을 바꾼다 — 전이 테이블이 바뀐 행을 모두 본다
    await query(
      `UPDATE page_property_value SET text_value = 'x' || text_value, value = jsonb_set(value, '{rich_text,0,text,content}', to_jsonb('x' || text_value), false)
        WHERE property_id = $1 AND page_id = ANY($2::uuid[])`,
      [table.memoId, [a, b]],
    )
    assert.equal((await propTextOf(a)), `x복제대상말A${stamp}`)
    assert.equal((await propTextOf(b)), `x복제대상말B${stamp}`)
    // 한 문장 DELETE
    await query(`DELETE FROM page_property_value WHERE property_id = $1 AND page_id = ANY($2::uuid[])`, [table.memoId, [a, b]])
    assert.equal(await propTextOf(a), null)
    assert.equal(await propTextOf(b), null)
  })

  test('★ ⑨ 집계(백필)와 search:reindex 가 prop_text 를 채운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stamp = Date.now().toString(36)
    const table = await newTable(`재색인 표 ${stamp}`)
    const url = await addProperty(fx.owner.ctx, table.dataSourceId, { name: '링크', type: 'url' })
    assert.equal(url.ok, true)
    if (!url.ok) throw new Error('unreachable')
    const urlId = url.value.properties.find((p) => p.name === '링크')!.id
    const row = await newRow(table, `재색인행 ${stamp}`, `재색인말 ${stamp}`)
    const urlCell = await updateCells(fx.owner.ctx, row, { cells: [{ propertyId: urlId, value: { type: 'url', url: `https://example.com/${stamp}` } }] })
    assert.equal(urlCell.ok, true)
    const expected = `재색인말 ${stamp} · https://example.com/${stamp}`
    assert.equal(await propTextOf(row), expected, '속성 순서대로 · 로 잇는다(제목 속성은 안 담는다)')

    // 0207 전의 모양 — 비어 있다
    await query(`UPDATE search_document SET prop_text = NULL WHERE doc_id = $1`, [row])
    assert.deepEqual(await idsOf(fx.owner, `재색인말 ${stamp}`), [], '(전제) 비우면 안 찾는다')
    const done = await reindexPages([row])
    assert.deepEqual(done, { indexed: 1, missing: 0, failed: [] })
    assert.equal(await propTextOf(row), expected, 'reindex 가 다시 채운다')
    assert.deepEqual(await idsOf(fx.owner, `재색인말 ${stamp}`), [row])

    // 백필의 한 문장(집계 함수) — 비운 뒤 한 문장으로 채운다
    await query(`UPDATE search_document SET prop_text = NULL WHERE doc_id = $1`, [row])
    await query(`UPDATE search_document s SET prop_text = a.prop_text FROM search_prop_text_of(ARRAY[$1::uuid]) a WHERE s.doc_id = a.page_id`, [row])
    assert.equal(await propTextOf(row), expected)
  })

  test('★ ⑩ 집계가 셀 표를 통째로 훑지 않는다 — 셀을 쓸 때마다 도는 길이다(일반 계획에서도 인덱스)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // 트리거 안의 SQL 함수는 일반 계획으로 돈다. `page_ids IS NULL OR …` 같은 술어는 거기서 인덱스를 못 써서 셀 하나에 표 전체를 읽었다(55ms → 0.7ms).
    // 작은 표(CI)에서도 갈리게 순차 훑기를 막고 본다 — 인덱스를 쓸 수 없는 술어면 막아도 Seq Scan 이 남는다.
    const plan = await withTransaction(async (tx) => {
      await tx.query(`SET LOCAL plan_cache_mode = force_generic_plan`)
      await tx.query(`SET LOCAL enable_seqscan = off`)
      await tx.query(`PREPARE ps1_prop_text(uuid[]) AS SELECT * FROM search_prop_text_of($1)`)
      try {
        const rows = await tx.query<{ 'QUERY PLAN': string }>(`EXPLAIN EXECUTE ps1_prop_text(ARRAY['00000000-0000-0000-0000-000000000000'::uuid])`)
        return rows.map((r) => r['QUERY PLAN']).join('\n')
      } finally {
        await tx.query(`DEALLOCATE ps1_prop_text`)
      }
    })
    // 순차 훑기를 막으면 다른 인덱스를 통째로 읽는 길이 남으므로, "행 id 로 찾는다" 를 직접 본다.
    assert.match(plan, /Index Cond: \(page_id = ANY/, plan)
  })
})
