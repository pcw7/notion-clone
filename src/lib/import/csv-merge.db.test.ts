/**
 * 있는 데이터베이스에 CSV 합치기 — CV-2 (정본 [보강 CV-2] · DB 필요)
 *
 *   ① 값의 유형마다 — 읽고 · 읽을 수 없는 것은 비우고 센다 · 없는 옵션 · 새 속성 · 맨 뒤에 파일 차례대로 · 검색 · 활동 · 원래 행 그대로
 *   ② 고유 ID 가 이어진다 · 되돌리기(고친 행은 둔다) · 되돌릴 수 있는 수를 넘으면 재료가 없다
 *   ③ 권한 — 볼 수만 · 댓글 · 행 편집 · 구조 편집 · 잠금 · 다른 워크스페이스
 *   ④ 그 사이 지운 속성 · 바뀐 유형 · 중간 실패 · 상한 — 아무것도 남지 않는다
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { textRun, toPlainText } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { convertProperty } from '../database/property-convert.ts'
import { addProperty, deleteProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import type { MvpPropertyType } from '../database/property-types.ts'
import { undoPasteCells } from '../database/cell-paste.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query, queryOne } from '../db/pool.ts'
import { grantAccess } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { searchPages } from '../search/search.ts'
import { createBareWorkspace, createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { mergeCsv, previewCsvMerge, type MergeChoice } from './csv-merge.ts'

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

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.equal(r.ok, true, JSON.stringify(r))
  return r as Extract<T, { ok: true }>
}
const reasonOf = (r: { ok: boolean }): string => (r.ok ? 'ok' : (r as unknown as { reason: string }).reason)

const file = (text: string, name = 'm.csv') => ({ name, bytes: new TextEncoder().encode(text) })

async function table(owner: Actor = fx.owner, privateTop = false) {
  const created = unwrap(await createDatabase(owner.ctx, { name: '장부', privateTop }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const prop = async (name: string, type: MvpPropertyType | 'unique_id'): Promise<string> =>
    unwrap(await addProperty(owner.ctx, ds, { name, type })).properties.find((p) => p.name === name)!.id
  const row = async (title: string) =>
    unwrap(await createRow(owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).id
  return { id: created.id, ds, titleId, prop, row }
}

/** 살아 있는 행 — 순서대로 `[제목, 칸(속성 id → 값)]`. */
async function rowsOf(ds: string) {
  const rows = await query<{ id: string; title: { plain_text: string }[] | null; seq: string | null }>(
    `SELECT b.id, b.properties->'title' AS title, p.unique_seq AS seq FROM block b JOIN page p ON p.id = b.id
      WHERE b.parent_id = $1 AND b.lifecycle = 'live' ORDER BY b.order_key COLLATE "C"`,
    [ds],
  )
  const cells = await query<{ page_id: string; property_id: string; value: Record<string, unknown> }>(
    `SELECT v.page_id, v.property_id, v.value FROM page_property_value v JOIN page p ON p.id = v.page_id WHERE p.data_source_id = $1`,
    [ds],
  )
  return rows.map((r) => ({
    id: r.id,
    seq: r.seq === null ? null : Number(r.seq),
    title: toPlainText((r.title ?? []) as never),
    cell: (propertyId: string) => {
      const found = cells.find((c) => c.page_id === r.id && c.property_id === propertyId)
      return found === undefined ? null : (found.value[found.value.type as string] as unknown)
    },
  }))
}

const footprint = async (ds: string) =>
  queryOne<{ rows: number; props: number; options: number }>(
    `SELECT (SELECT count(*)::int FROM block WHERE parent_id = $1) AS rows,
            (SELECT count(*)::int FROM property WHERE data_source_id = $1 AND deleted_at IS NULL) AS props,
            (SELECT count(*)::int FROM select_option o JOIN property p ON p.id = o.property_id WHERE p.data_source_id = $1) AS options`,
    [ds],
  )

/** 맞춰 보고 그 짝 그대로(바꿀 것은 바꿔) 넣는다. */
async function merge(actor: Actor, ds: string, text: string, change: (choices: MergeChoice[]) => void = () => {}) {
  const preview = ok(await previewCsvMerge(actor.ctx, ds, file(text), null))
  const choices = preview.columns.map((c) => c.choice)
  change(choices)
  return { preview, result: await mergeCsv(actor.ctx, ds, file(text), choices) }
}

test('★ ① 유형마다 읽고 · 읽을 수 없는 값은 센다 · 옵션 · 새 속성 · 맨 뒤 · 검색 · 활동', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  const ids = {
    text: await tb.prop('글', 'rich_text'),
    n: await tb.prop('수', 'number'),
    done: await tb.prop('완료', 'checkbox'),
    date: await tb.prop('날짜', 'date'),
    select: await tb.prop('분류', 'select'),
    multi: await tb.prop('태그', 'multi_select'),
    status: await tb.prop('상태', 'status'),
    who: await tb.prop('담당', 'people'),
    url: await tb.prop('링크', 'url'),
    mail: await tb.prop('메일', 'email'),
    phone: await tb.prop('전화', 'phone_number'),
  }
  unwrap(await addSelectOption(fx.owner.ctx, tb.ds, ids.select, { name: '기존' }))
  await tb.row('있던 행')
  const owner = await queryOne<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [fx.owner.userId])
  const long = '가'.repeat(2500)
  const text = [
    '이름,글,수,완료,날짜,분류,태그,상태,담당,링크,메일,전화,비고',
    `합치기고유낱말,${long},"1,200",Yes,2026-01-02,기존,"가, 나",,${owner.name},https://a.example,a@b.co,010-1234-5678,10`,
    '둘,,많음,아마,어제,새것,,없는 상태,모르는 사람,주소 아님,메일 아님,,20',
  ].join('\n')

  const { preview, result } = await merge(fx.owner, tb.ds, text)
  // URL · 이메일은 붙여넣기처럼 글 그대로 받는다
  assert.deepEqual(preview.columns.map((c) => c.unreadable), [0, 0, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0])
  assert.equal(preview.columns.at(-1)!.choice.kind, 'new')
  const done = ok(result)
  assert.equal(done.added, 2)
  assert.equal(done.unreadable, 5)
  assert.equal(done.newProperties, 1)
  assert.equal(done.newOptions, 3, '새것 · 가 · 나')
  assert.equal(done.created?.length, 2)

  const rows = await rowsOf(tb.ds)
  assert.deepEqual(rows.map((r) => r.title), ['있던 행', '합치기고유낱말', '둘'])
  const [old, first, second] = rows
  assert.equal(old!.cell(ids.n), null)
  assert.equal(toPlainText(first!.cell(ids.text) as never).length, 2500)
  assert.equal(first!.cell(ids.n), 1200)
  assert.equal(first!.cell(ids.done), true)
  assert.deepEqual(first!.cell(ids.date), { start: '2026-01-02' })
  assert.ok(first!.cell(ids.select))
  assert.equal((first!.cell(ids.multi) as unknown[]).length, 2)
  assert.deepEqual(first!.cell(ids.who), [{ id: fx.owner.userId }])
  assert.equal(first!.cell(ids.url), 'https://a.example')
  assert.equal(first!.cell(ids.mail), 'a@b.co')
  assert.equal(first!.cell(ids.phone), '010-1234-5678')
  assert.ok(first!.cell(ids.status), '빈 상태는 새로 만들기처럼 기본 옵션')
  assert.equal(second!.cell(ids.n), null)
  assert.equal(second!.cell(ids.date), null)
  assert.ok(second!.cell(ids.status), '읽지 못한 상태도 기본 옵션')
  const added = unwrap(await getSchema(fx.owner.ctx, tb.ds)).properties.find((p) => p.name === '비고')!
  assert.equal(added.type, 'number')
  assert.equal(second!.cell(added.id), 20)

  const cache = await queryOne<{ cache: Record<string, unknown> }>(`SELECT properties_cache AS cache FROM page WHERE id = $1`, [first!.id])
  assert.ok(cache.cache[ids.n])
  const found = await searchPages(fx.owner.ctx, { query: '합치기고유낱말' })
  assert.ok(found.ok && JSON.stringify(found.results).includes(first!.id), '검색에 걸린다')
  const activity = await query<{ payload: { csvRows?: string } }>(`SELECT payload FROM activity_event WHERE page_id = $1 AND type = 'property.updated'`, [tb.id])
  assert.deepEqual(activity.map((a) => a.payload.csvRows), ['2'])
})

test('★ ② 고유 ID 가 이어지고 · 되돌리기는 고친 행을 둔다 · 200행을 넘으면 되돌리기 재료가 없다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  await tb.prop('ID', 'unique_id')
  await tb.row('하나')
  await tb.row('둘')
  const { result } = await merge(fx.owner, tb.ds, '이름\n셋\n넷\n다섯')
  const done = ok(result)
  const rows = await rowsOf(tb.ds)
  assert.deepEqual(rows.map((r) => [r.title, r.seq]), [['하나', 1], ['둘', 2], ['셋', 3], ['넷', 4], ['다섯', 5]])

  unwrap(await updateCells(fx.owner.ctx, rows[3]!.id, { cells: [{ propertyId: tb.titleId, value: { type: 'title', title: [textRun('고침')] } }] }))
  const undone = ok(await undoPasteCells(fx.owner.ctx, tb.ds, { rows: [], created: done.created! }))
  assert.equal(undone.trashed.length, 2)
  assert.equal(undone.keptRows, 1)
  assert.deepEqual((await rowsOf(tb.ds)).map((r) => r.title), ['하나', '둘', '고침'])

  const many = ok((await merge(fx.owner, tb.ds, `이름\n${Array.from({ length: 201 }, (_, i) => `r${i}`).join('\n')}`)).result)
  assert.equal(many.added, 201)
  assert.equal(many.created, null)
  assert.deepEqual((await rowsOf(tb.ds)).slice(3).map((r) => r.seq), Array.from({ length: 201 }, (_, i) => i + 6))
})

test('★ ③ 권한 — 볼 수만 · 댓글 · 행 편집 · 구조 편집 · 잠금 · 다른 워크스페이스', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const ws = await createBareWorkspace('합치기 권한')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const text = '이름,분류,새 열\n가,없던 옵션,x'
  const setup = async (level: 'view' | 'comment' | 'edit_content' | 'full_access') => {
    const tb = await table(boss, true)
    const select = await tb.prop('분류', 'select')
    const mate = await joinAs(ws, await createUser('동료'), 'member')
    ok(await grantAccess(boss.ctx, tb.id, { type: 'user', id: mate.userId }, level))
    return { tb, mate, select }
  }
  const choices = (select: string, titleId: string, third: MergeChoice['kind']): MergeChoice[] => [
    { kind: 'property', propertyId: titleId, type: 'title' },
    { kind: 'property', propertyId: select, type: 'select' },
    { kind: third === 'new' ? 'new' : 'skip' },
  ]

  for (const level of ['view', 'comment'] as const) {
    const { tb, mate, select } = await setup(level)
    const before = await footprint(tb.ds)
    assert.equal(reasonOf(await previewCsvMerge(mate.ctx, tb.ds, file(text), null)), 'forbidden', level)
    assert.equal(reasonOf(await mergeCsv(mate.ctx, tb.ds, file(text), choices(select, tb.titleId, 'skip'))), 'forbidden', level)
    assert.deepEqual(await footprint(tb.ds), before, level)
  }

  // 행 편집 — 행은 더하되 속성 · 옵션은 만들지 못한다
  const editor = await setup('edit_content')
  const preview = ok(await previewCsvMerge(editor.mate.ctx, editor.tb.ds, file(text), null))
  assert.equal(preview.canAddProperty, false)
  assert.deepEqual(preview.columns.map((c) => c.choice.kind), ['property', 'property', 'skip'])
  assert.equal(preview.columns[1]!.unreadable, 1, '옵션을 만들 수 없으면 읽을 수 없는 값')
  assert.equal(reasonOf(await mergeCsv(editor.mate.ctx, editor.tb.ds, file(text), choices(editor.select, editor.tb.titleId, 'new'))), 'forbidden')
  const added = ok(await mergeCsv(editor.mate.ctx, editor.tb.ds, file(text), choices(editor.select, editor.tb.titleId, 'skip')))
  assert.deepEqual([added.added, added.unreadable, added.newOptions], [1, 1, 0])
  assert.equal((await footprint(editor.tb.ds)).options, 0)

  // 구조 편집
  const full = await setup('full_access')
  const all = ok((await merge(full.mate, full.tb.ds, text)).result)
  assert.deepEqual([all.added, all.unreadable, all.newOptions, all.newProperties], [1, 0, 1, 1])

  // 잠금 — 행은 되고 속성 · 옵션은 안 된다
  ok(await setDatabaseLock(boss.ctx, full.tb.id, true))
  const locked = ok((await merge(boss, full.tb.ds, '이름,분류,또 새 열\n나,잠긴 옵션,y')).result)
  assert.deepEqual([locked.added, locked.unreadable, locked.newOptions, locked.newProperties], [1, 1, 0, 0])

  // 다른 워크스페이스의 데이터 소스
  const before = await footprint(full.tb.ds)
  assert.equal(reasonOf(await previewCsvMerge(fx.owner.ctx, full.tb.ds, file(text), null)), 'not_found')
  assert.equal(reasonOf(await mergeCsv(fx.owner.ctx, full.tb.ds, file('a\n1'), [{ kind: 'skip' }])), 'not_found')
  assert.deepEqual(await footprint(full.tb.ds), before)
})

test('★ ④ 그 사이 지운 속성 · 바뀐 유형 · 중간 실패 · 상한 — 아무것도 남지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const tb = await table()
  const memo = await tb.prop('메모', 'rich_text')
  const n = await tb.prop('수', 'number')
  const text = '이름,메모,수,분류\n가,x,1,y'
  const preview = ok(await previewCsvMerge(fx.owner.ctx, tb.ds, file(text), null))
  const choices = preview.columns.map((c) => c.choice)
  assert.deepEqual(choices.map((c) => c.kind), ['property', 'property', 'property', 'new'])

  unwrap(await deleteProperty(fx.owner.ctx, tb.ds, memo))
  let before = await footprint(tb.ds)
  assert.equal(reasonOf(await mergeCsv(fx.owner.ctx, tb.ds, file(text), choices)), 'schema_changed')
  assert.deepEqual(await footprint(tb.ds), before)

  const again = ok(await previewCsvMerge(fx.owner.ctx, tb.ds, file(text), null)).columns.map((c) => c.choice)
  ok(await convertProperty(fx.owner.ctx, tb.ds, n, { type: 'rich_text' }))
  before = await footprint(tb.ds)
  assert.equal(reasonOf(await mergeCsv(fx.owner.ctx, tb.ds, file(text), again)), 'schema_changed')
  assert.deepEqual(await footprint(tb.ds), before)

  // 새 속성 하나를 만든 뒤 둘째에서 상한에 걸린다 — 첫 것도 남지 않는다
  const have = (await footprint(tb.ds)).props
  await query(
    `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
     SELECT substr(md5($1 || i::text), 1, 21), $1::uuid, '채움' || i, 'rich_text', '{}'::jsonb, 'c' || lpad(i::text, 3, '0'), now(), now()
       FROM generate_series(1, $2::int) AS i`,
    [tb.ds, 499 - have],
  )
  before = await footprint(tb.ds)
  const two = '이름,새 하나,새 둘\n가,x,y'
  const failed = (await merge(fx.owner, tb.ds, two)).result
  assert.equal(reasonOf(failed), 'too_many_properties')
  assert.deepEqual(await footprint(tb.ds), before)

  // 상한 — 칸 · 행 · 긴 제목
  const wide = `이름,a,b\n${'r,x,y\n'.repeat(10_001)}`
  assert.equal(reasonOf(await previewCsvMerge(fx.owner.ctx, tb.ds, file(wide), null)), 'too_many_rows')
  const skip: MergeChoice[] = [{ kind: 'property', propertyId: tb.titleId, type: 'title' }]
  assert.equal(reasonOf(await mergeCsv(fx.owner.ctx, tb.ds, file(`이름\n${'가'.repeat(2001)}`), skip)), 'value_too_long')
  assert.deepEqual(await footprint(tb.ds), before)
})
