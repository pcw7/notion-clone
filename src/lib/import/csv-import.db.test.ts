/**
 * CSV 가져오기 — CV-1 (F-09-12)
 *
 *   ① 파일 하나 = 데이터베이스 하나 — 이름은 파일에서 · 첫 열이 제목 · 유형 · 행의 순서 · 값(EAV · 캐시) · 검색 색인 · 내 개인 최상위
 *   ② 놓을 곳 — 페이지 밑의 풀페이지 데이터베이스 · 게스트 · 볼 수 없는 페이지
 *   ③ 빈 파일 · 머리만 · CP949 · TSV · 다른 파일과 섞기
 *   ④ 거부 — 상한(한 요청의 합 포함) · 인코딩 · 전부이거나 아무것도
 *   ⑤ 넣다가 실패하면 아무것도 남지 않는다(둘째 묶음의 칸에서)
 *   ⑥ 우리 뷰 CSV 로 내보낸 것을 다시 가져오면 같은 유형 · 값
 *   ⑦ 글로 둔 열을 선택으로 바꾸면 값이 옮겨진다
 *   ⑧ 긴 한글 칸(2,000자)
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { getDatabase } from '../database/database.ts'
import { getSchema } from '../database/property-schema.ts'
import { convertProperty } from '../database/property-convert.ts'
import { queryRows } from '../database/query.ts'
import { query } from '../db/pool.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { exportViewCsv } from '../export/view-csv.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { MAX_CSV_ROWS, planCsv, writeCsvDatabase } from './csv-database.ts'
import { importFiles, type ImportedPage, type ImportFile } from './import.ts'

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

const file = (name: string, text: string): ImportFile => ({ name, bytes: new TextEncoder().encode(text) })

const count = async (sql: string): Promise<number> => Number((await query<{ n: number }>(sql, [fx.workspaceId]))[0]?.n)
/** 워크스페이스에 남는 것들 — 되돌려졌는지 본다. */
const footprint = async () => ({
  blocks: await count(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1`),
  sources: await count(`SELECT count(*)::int AS n FROM data_source d JOIN block b ON b.id = d.owner_database_id WHERE b.workspace_id = $1`),
  cells: await count(`SELECT count(*)::int AS n FROM page_property_value v JOIN block b ON b.id = v.page_id WHERE b.workspace_id = $1`),
  search: await count(`SELECT count(*)::int AS n FROM search_document s JOIN block b ON b.id = s.doc_id WHERE b.workspace_id = $1`),
})

async function imported(files: readonly ImportFile[], parentPageId: string | null = null, actor: Actor = fx.owner): Promise<readonly ImportedPage[]> {
  const result = await importFiles(actor.ctx, files, { parentPageId })
  assert.ok(result.ok, JSON.stringify(result))
  return result.value.pages
}

/** 데이터베이스의 열(이름 · 유형)과 행(열 순서대로의 값 — 뷰 CSV 와 같은 글 대신 캐시의 값). */
async function tableOf(databaseId: string, actor: Actor = fx.owner) {
  const database = await getDatabase(actor.ctx, databaseId)
  assert.ok(database.ok)
  const dataSourceId = database.value.dataSources[0]!.id
  const schema = await getSchema(actor.ctx, dataSourceId)
  assert.ok(schema.ok)
  const properties = schema.value.properties
  const page = await queryRows(actor.ctx, dataSourceId, { limit: 100 })
  assert.ok(page.ok)
  const rows = page.value.rows.map((row) =>
    properties.map((p) => {
      const cell = row.properties[p.id] as Record<string, unknown> | undefined
      if (cell === undefined) return null
      const value = cell[p.type] as unknown
      return p.type === 'title' || p.type === 'rich_text' ? (value as { plain_text: string }[]).map((r) => r.plain_text).join('') : value
    }),
  )
  return { database: database.value, dataSourceId, properties, columns: properties.map((p) => [p.name, p.type]), rows, ids: page.value.rows.map((r) => r.id) }
}

const SAMPLE = [
  '이름,수,완료,날짜,링크,메일,번호,메모',
  '사과,"1,200",Yes,2026-01-02,https://a.example,a@b.co,007,"첫 줄\n둘째, 줄"',
  '배,3.5,No,2026-02-03 → 2026-02-05,,,010,',
  '감,,,,,,,끝',
].join('\r\n')

test('★ ① 파일 하나 = 데이터베이스 하나 — 이름 · 열 · 유형 · 행 순서 · 값 · 검색 색인 · 개인 최상위', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const [made] = await imported([file('과일 목록 0123456789abcdef0123456789abcdef.csv', SAMPLE)])
  assert.equal(made!.title, '과일 목록')
  assert.deepEqual(made!.database, { rows: 3, columns: 8, types: { number: 1, checkbox: 1, date: 1, url: 1, email: 1 } })

  const table = await tableOf(made!.id)
  assert.equal(table.database.name, '과일 목록')
  assert.deepEqual(table.columns, [['이름', 'title'], ['수', 'number'], ['완료', 'checkbox'], ['날짜', 'date'], ['링크', 'url'], ['메일', 'email'], ['번호', 'rich_text'], ['메모', 'rich_text']])
  assert.deepEqual(table.rows, [
    ['사과', 1200, true, { start: '2026-01-02' }, 'https://a.example', 'a@b.co', '007', '첫 줄\n둘째, 줄'],
    ['배', 3.5, null, { start: '2026-02-03', end: '2026-02-05' }, null, null, '010', null],
    ['감', null, null, null, null, null, null, '끝'],
  ])
  const block = await query<{ parent_type: string; owner_user_id: string | null }>(`SELECT parent_type, owner_user_id FROM block WHERE id = $1`, [made!.id])
  assert.deepEqual(block, [{ parent_type: 'workspace', owner_user_id: fx.owner.userId }])
  const rows = await query<{ title: string; prop: string | null; scope: string; path: string[] }>(
    `SELECT s.title_text AS title, s.prop_text AS prop, b.perm_scope_id AS scope, b.ancestor_path AS path
       FROM block b JOIN search_document s ON s.doc_id = b.id WHERE b.id = ANY($1::uuid[]) ORDER BY b.order_key`,
    [table.ids],
  )
  assert.deepEqual(rows.map((r) => r.title), ['사과', '배', '감'])
  assert.ok(rows[0]!.prop!.includes('007'))
  assert.ok(rows.every((r) => r.scope === made!.id && r.path.length === 1 && r.path[0] === made!.id))

  // 남은 볼 수 없다
  const member = await joinAs(fx.workspaceId, await createUser('CSV 의 멤버'), 'member')
  assert.equal((await getDatabase(member.ctx, made!.id)).ok, false)
})

test('★ ② 놓을 곳 — 페이지 밑의 풀페이지 데이터베이스 · 게스트 · 볼 수 없는 페이지', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const parent = await createPage(fx.owner.ctx, { title: titleFromPlainText('표를 둘 곳') })
  const [made] = await imported([file('a.csv', 'n\n1')], parent.id)
  const block = await query<{ parent_id: string; is_inline: boolean }>(
    `SELECT b.parent_id, d.is_inline FROM block b JOIN database d ON d.id = b.id WHERE b.id = $1`,
    [made!.id],
  )
  assert.deepEqual(block, [{ parent_id: parent.id, is_inline: false }])
  const table = await tableOf(made!.id)
  const scope = await query<{ perm_scope_id: string; ancestor_path: string[] }>(`SELECT perm_scope_id, ancestor_path FROM block WHERE id = $1`, [table.ids[0]!])
  const host = await query<{ perm_scope_id: string }>(`SELECT perm_scope_id FROM block WHERE id = $1`, [parent.id])
  assert.equal(scope[0]!.perm_scope_id, host[0]!.perm_scope_id)
  assert.deepEqual(scope[0]!.ancestor_path, [parent.id, made!.id])

  const before = await footprint()
  const guest = await joinAs(fx.workspaceId, await createUser('CSV 의 게스트'), 'guest')
  assert.deepEqual(await importFiles(guest.ctx, [file('g.csv', 'a\n1')]), { ok: false, reason: 'not_found' })
  assert.deepEqual(await importFiles(guest.ctx, [file('g.csv', 'a\n1')], { parentPageId: parent.id }), { ok: false, reason: 'not_found' })
  const secret = await createPage(fx.owner.ctx, { title: titleFromPlainText('남의 비밀'), privateTop: true })
  const member = await joinAs(fx.workspaceId, await createUser('CSV 의 다른 멤버'), 'member')
  assert.deepEqual(await importFiles(member.ctx, [file('m.csv', 'a\n1')], { parentPageId: secret.id }), { ok: false, reason: 'not_found' })
  assert.equal((await footprint()).blocks, before.blocks + 1, '늘어난 것은 비밀 페이지뿐')
})

test('③ 빈 파일 · 머리만 · CP949 · TSV · 다른 파일과 섞기', async (t) => {
  if (skipReason) return t.skip(skipReason)
  // "이름,값\n한글,똠" 의 CP949
  const cp949 = Uint8Array.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb0, 0xaa, 0x0a, 0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x8c, 0x63])
  const made = await imported([file('빈.csv', ''), file('머리만.csv', 'a,b\n'), { name: '엑셀.csv', bytes: cp949 }, file('탭.tsv', 'a\tb\nx,y\t2'), file('글.md', '# 섞은 글')])
  assert.deepEqual(made.map((m) => [m.title, m.database?.rows]), [['빈', 0], ['머리만', 0], ['엑셀', 1], ['탭', 1], ['섞은 글', undefined]])
  assert.deepEqual((await tableOf(made[0]!.id)).columns, [['이름', 'title']])
  assert.deepEqual((await tableOf(made[1]!.id)).columns, [['a', 'title'], ['b', 'rich_text']])
  const excel = await tableOf(made[2]!.id)
  assert.deepEqual([excel.columns, excel.rows], [[['이름', 'title'], ['값', 'rich_text']], [['한글', '똠']]])
  assert.deepEqual((await tableOf(made[3]!.id)).rows, [['x,y', 2]])
  // 다시 가져오면 새 데이터베이스가 하나 더 선다
  const [again] = await imported([file('탭.tsv', 'a\tb\nx,y\t2')])
  assert.notEqual(again!.id, made[3]!.id)
})

test('★ ④ 거부 — 상한(요금제의 크기 · 한 요청의 합) · 인코딩 · 전부이거나 아무것도', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const before = await footprint()
  const good = file('good.csv', 'a,b\n1,2')
  const rows = (n: number) => `a\n${'1\n'.repeat(n)}`
  assert.deepEqual(await importFiles(fx.owner.ctx, [good, file('big.csv', rows(MAX_CSV_ROWS + 1))]), { ok: false, reason: 'too_many_rows', file: 'big.csv', limit: MAX_CSV_ROWS })
  assert.deepEqual(await importFiles(fx.owner.ctx, [file('1.csv', rows(MAX_CSV_ROWS)), file('2.csv', rows(1))]), { ok: false, reason: 'too_many_rows', file: '2.csv', limit: MAX_CSV_ROWS })
  assert.deepEqual(await importFiles(fx.owner.ctx, [good, { name: 'x.csv', bytes: Uint8Array.from([0xff, 0xff]) }]), { ok: false, reason: 'invalid_encoding', file: 'x.csv' })
  assert.deepEqual(await importFiles(fx.owner.ctx, [good, file('q.csv', 'a\n"x')]), { ok: false, reason: 'invalid_csv', file: 'q.csv' })
  await setWorkspacePlan(fx.workspaceId, 'free')
  const limit = 5 * 1024 * 1024
  assert.deepEqual(await importFiles(fx.owner.ctx, [good, file('huge.csv', `a\n${'x'.repeat(limit)}`)]), { ok: false, reason: 'too_large', file: 'huge.csv', limit })
  assert.deepEqual(await footprint(), before)
})

test('★ ⑤ 넣다가 실패하면 아무것도 남지 않는다 — 둘째 묶음의 칸에서', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const plan = (text: string) => {
    const planned = planCsv('a.csv', new TextEncoder().encode(text))
    assert.ok(planned.ok)
    return planned.plan
  }
  const first = plan('a\n1')
  const second = plan(`a,b\n${Array.from({ length: 250 }, (_, i) => `r${i},v`).join('\n')}`)
  const before = await footprint()
  // 칸을 넣는 문장은 파일 · 200행 묶음마다 하나다 — 셋째(둘째 파일의 둘째 묶음)에서 던진다
  let cellInserts = 0
  await assert.rejects(
    withCommandTransaction(async (tx) => {
      const failing = {
        ...tx,
        query: async (sql: string, params?: unknown[]) => {
          if (/INSERT INTO page_property_value/.test(sql) && (cellInserts += 1) === 3) throw new Error('cv1 둘째 묶음')
          return tx.query(sql, params)
        },
      } as Tx
      await writeCsvDatabase(failing, fx.owner.ctx, first, '앞', null)
      await writeCsvDatabase(failing, fx.owner.ctx, second, 'fail', null)
      return { ok: true }
    }),
    /cv1 둘째 묶음/,
  )
  assert.equal(cellInserts, 3)
  assert.deepEqual(await footprint(), before)
})

test('⑧ 긴 한글 칸(2,000자)과 제목이 그대로 가져와진다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  let seed = 1
  const hangul = () => Array.from({ length: 2000 }, () => String.fromCharCode(0xac00 + ((seed = (seed * 48271) % 2147483647) % 11172))).join('')
  const [title, body] = [hangul(), hangul()]
  const [made] = await imported([file('긴글.csv', `이름,본문\n${title},${body}`)])
  assert.deepEqual((await tableOf(made!.id)).rows, [[title, body]])
})

test('★ ⑥ 왕복 — 뷰 CSV 로 내보낸 것을 다시 가져오면 같은 유형 · 값', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const [first] = await imported([file('원본.csv', SAMPLE)])
  const original = await tableOf(first!.id)
  const [view] = await query<{ id: string }>(`SELECT id FROM view WHERE data_source_id = $1`, [original.dataSourceId])
  const exported = await exportViewCsv(fx.owner.ctx, view!.id)
  assert.ok(exported.ok)
  const [second] = await imported([file('왕복.csv', exported.value.csv)])
  const back = await tableOf(second!.id)
  assert.deepEqual(back.columns, original.columns)
  assert.deepEqual(back.rows, original.rows)
})

test('⑦ 글로 둔 열을 선택으로 바꾸면 값이 옮겨진다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const [made] = await imported([file('선택.csv', '이름,분류\n가,과일\n나,채소\n다,과일')])
  const table = await tableOf(made!.id)
  const column = table.properties[1]!
  const converted = await convertProperty(fx.owner.ctx, table.dataSourceId, column.id, { type: 'select' })
  assert.ok(converted.ok, JSON.stringify(converted))
  const after = await query<{ name: string }>(
    `SELECT o.name FROM page_property_value v JOIN block b ON b.id = v.page_id JOIN select_option o ON o.id::text = v.text_value
      WHERE v.property_id = $1 ORDER BY b.order_key`,
    [column.id],
  )
  assert.deepEqual(after.map((r) => r.name), ['과일', '채소', '과일'])
})
