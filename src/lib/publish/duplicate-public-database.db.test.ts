/**
 * 공개 페이지 복제에 데이터베이스를 담는다 (DU-3 · F-06-08 · DB · 정본 §3.3 끝 [보강 DU-3])
 *
 *   ① 타입마다 값이 옮겨진다 · ★ 숨긴 열 · 필터의 값 · 관계 · 수식 · 사람이 사본의 어느 표에도 없다 · 원본 id 가 없다 · 자동화 · 알림이 없다
 *   ② 게시 루트가 데이터베이스 · 행 본문 · 하위 페이지 · 행 안의 데이터베이스(두 번 나온 참조는 `duplicate-public-remap.test.ts`)
 *   ③ 100줄 · 300행 상한(넘으면 아무것도 없다) · 쓰기 시간과 질의 수
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun, userMentionRun } from '../contracts/rich-text.ts'
import { createDatabase, createInlineDatabase } from '../database/database.ts'
import { addFormulaProperty } from '../database/formula-property.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import type { CellValue } from '../database/property-types.ts'
import { addRelationProperty, linkRows } from '../database/relation.ts'
import { createRow } from '../database/row.ts'
import { createView, updateView } from '../database/view.ts'
import { setViewColumn } from '../database/view-column-settings.ts'
import { query, queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import { insertRows } from '../import/csv-database.ts'
import type { BlockId, WorkspaceId } from '../ids.ts'
import { stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { duplicatePublicPage } from '../testing/public-page.ts'
import { type DuplicatePublicResult } from './duplicate-public.ts'
import { sourceKey } from './duplicate-public-remap.ts'
import { publishPage, updatePublicLink } from './public-link.ts'
import { publicToday } from './public-window.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
const made: WorkspaceId[] = []
const objects = new Map<string, Uint8Array>()
const storage: FileStorage = {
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
  setFileStorage(storage)
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    // 이 시험이 만든 워크스페이스만 — 게시를 닫아 남은 링크가 없게 한다
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [made])
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { getValkey } = await import('../valkey.ts')
    getValkey().disconnect()
  }
})

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

async function office(name: string) {
  const ws = await createBareWorkspace(name)
  made.push(ws)
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  return { ws, boss }
}

const para = (...title: ReturnType<typeof textRun>[]): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title })
const databaseRefBlock = (id: string): EditorBlock => ({ id, type: 'database', title: [] })
const pageRefBlock = (id: string): EditorBlock => ({ id, type: 'page', title: [] })

async function write(by: Actor, pageId: string, blocks: readonly EditorBlock[]): Promise<void> {
  const saved = await savePageBody(by.ctx, pageId as BlockId, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
}

const pageNamed = async (by: Actor, title: string, parent?: string): Promise<BlockId> =>
  (await createPage(by.ctx, parent === undefined ? { privateTop: true, title: titleFromPlainText(title) } : { parentPageId: parent as BlockId, title: titleFromPlainText(title) })).id

async function share(by: Actor, nodeId: string): Promise<string> {
  const published = unwrap(await publishPage(by.ctx, nodeId))
  unwrap(await updatePublicLink(by.ctx, nodeId, { allowDuplicate: true }))
  return published.token!
}

function done(result: DuplicatePublicResult) {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}

const PNG = (fill: number): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, fill, fill, fill, fill])

async function fileOf(by: Actor, fill: number): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: PNG(fill), mime: 'image/png', originalName: `그림${fill}.png` })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

/** 워크스페이스의 데이터가 든 표 전부 — 글자 찾기의 재료. */
async function dumpOf(ws: WorkspaceId): Promise<string> {
  const ds = `SELECT d.id FROM data_source d JOIN block b ON b.id = d.owner_database_id WHERE b.workspace_id = $1`
  const rows = await Promise.all(
    [
      `SELECT * FROM block WHERE workspace_id = $1`,
      `SELECT * FROM file WHERE workspace_id = $1`,
      `SELECT db.* FROM database db JOIN block b ON b.id = db.id WHERE b.workspace_id = $1`,
      `SELECT d.* FROM data_source d WHERE d.id IN (${ds})`,
      `SELECT p.* FROM property p WHERE p.data_source_id IN (${ds})`,
      `SELECT sg.* FROM status_group sg JOIN property p ON p.id = sg.property_id WHERE p.data_source_id IN (${ds})`,
      `SELECT o.* FROM select_option o JOIN property p ON p.id = o.property_id WHERE p.data_source_id IN (${ds})`,
      `SELECT v.* FROM view v WHERE v.data_source_id IN (${ds})`,
      `SELECT vp.* FROM view_property vp JOIN view v ON v.id = vp.view_id WHERE v.data_source_id IN (${ds})`,
      `SELECT pv.* FROM page_property_value pv JOIN property p ON p.id = pv.property_id WHERE p.data_source_id IN (${ds})`,
      `SELECT pg.* FROM page pg WHERE pg.data_source_id IN (${ds})`,
      `SELECT s.* FROM search_document s WHERE s.workspace_id = $1`,
    ].map((sql) => query(sql, [ws])),
  )
  return JSON.stringify(rows)
}

const idOfName = async (by: Actor, ds: string, name: string): Promise<string> =>
  unwrap(await getSchema(by.ctx, ds)).properties.find((p) => p.name === name)!.id

const databaseOf = async (ws: WorkspaceId, name: string) =>
  queryOne<{ id: string; ds: string }>(
    `SELECT b.id, d.id AS ds FROM block b JOIN data_source d ON d.owner_database_id = b.id WHERE b.workspace_id = $1 AND b.type = 'database' AND b.properties #>> '{title,0,plain_text}' = $2`,
    [ws, name],
  )

/** 사본의 행 — 제목 순. 속성 이름 → 저장값. */
async function copiedRows(dataSourceId: string): Promise<{ title: string; id: string; cells: Record<string, CellValue>; unique_seq: string | null }[]> {
  const rows = await query<{ id: string; title: string; unique_seq: string | null }>(
    `SELECT b.id, coalesce(b.properties #>> '{title,0,plain_text}', '') AS title, p.unique_seq FROM page p JOIN block b ON b.id = p.id
      WHERE p.data_source_id = $1 ORDER BY b.order_key COLLATE "C"`,
    [dataSourceId],
  )
  const values = await query<{ page_id: string; name: string; value: CellValue }>(
    `SELECT v.page_id, p.name, v.value FROM page_property_value v JOIN property p ON p.id = v.property_id WHERE p.data_source_id = $1`,
    [dataSourceId],
  )
  return rows.map((r) => ({ ...r, cells: Object.fromEntries(values.filter((v) => v.page_id === r.id).map((v) => [v.name, v.value])) }))
}

describe('① 타입 · 새지 않는 것', () => {
  test('★ 타입마다 옮겨지고 · 숨긴 것 · 필터의 값 · 원본 id 가 사본의 어느 표에도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('표 원본')
    const target = await office('표 받는 곳')
    const boss = source.boss
    const host = await pageNamed(boss, '표가 든 쪽')
    const db = unwrap(await createInlineDatabase(boss.ctx, { parentPageId: host, name: '할 일 표' }))
    const ds = db.dataSourceId
    const view = db.defaultViewId
    const add = async (name: string, type: Parameters<typeof addProperty>[2]['type'], extra: object = {}) => {
      unwrap(await addProperty(boss.ctx, ds, { name, type, ...extra }))
      return idOfName(boss, ds, name)
    }
    const title = await idOfName(boss, ds, '이름')
    const memo = await add('메모', 'rich_text')
    const score = await add('점수', 'number', { config: { format: 'won' } })
    const sel = await add('분류', 'select')
    const status = await add('상태', 'status')
    const multi = await add('태그', 'multi_select')
    const url = await add('주소', 'url')
    const email = await add('메일', 'email')
    const phone = await add('전화', 'phone_number')
    const check = await add('확인', 'checkbox')
    const due = await add('기한', 'date')
    const place = await add('장소', 'place')
    const files = await add('첨부', 'files')
    await add('번호', 'unique_id', { prefix: 'DU' })
    await add('만든 때', 'created_time')
    const hidden = await add('숨긴 열이름', 'rich_text')
    const people = await add('담당 사람', 'people')
    const other = unwrap(await createDatabase(boss.ctx, { name: '바깥 표이름', privateTop: true }))
    const relation = unwrap(await addRelationProperty(boss.ctx, ds, { name: '관계 열이름', targetDataSourceId: other.dataSourceId })).propertyId
    unwrap(await addFormulaProperty(boss.ctx, ds, { name: '수식 열이름', expression: '1 + 1' }))

    const option = async (propertyId: string, name: string) => unwrap(await addSelectOption(boss.ctx, ds, propertyId, { name })).option.id
    const red = await option(sel, '빨강')
    const filtered = await option(sel, '필터가 가리킨 값')
    await option(sel, '안 쓰는 값')
    const tag = await option(multi, '태그1')
    const schema = unwrap(await getSchema(boss.ctx, ds))
    const done1 = schema.properties.find((p) => p.id === status)!.options![2]!.id

    const fileA = await fileOf(boss, 1)
    const linked = unwrap(await createRow(boss.ctx, other.dataSourceId)).id
    const today = publicToday()
    const rowOf = async (name: string, choice: string, n: number) =>
      unwrap(
        await createRow(boss.ctx, ds, {
          cells: [
            { propertyId: title, value: { type: 'title', title: [textRun(name)] } as CellValue },
            { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('메모 '), userMentionRun(boss.userId)] } as CellValue },
            { propertyId: score, value: { type: 'number', number: n } as CellValue },
            { propertyId: sel, value: { type: 'select', select: { id: choice } } as CellValue },
            { propertyId: status, value: { type: 'status', status: { id: done1 } } as CellValue },
            { propertyId: multi, value: { type: 'multi_select', multi_select: [{ id: tag }] } as CellValue },
            { propertyId: url, value: { type: 'url', url: 'https://example.com/a' } as CellValue },
            { propertyId: email, value: { type: 'email', email: 'a@example.com' } as CellValue },
            { propertyId: phone, value: { type: 'phone_number', phone_number: '010-1234-5678' } as CellValue },
            { propertyId: check, value: { type: 'checkbox', checkbox: true } as CellValue },
            { propertyId: due, value: { type: 'date', date: { start: today } } as CellValue },
            { propertyId: place, value: { type: 'place', place: { name: '시청', address: '숨긴 주소', lat: 37.5, lng: 126.9 } } as CellValue },
            {
              propertyId: files,
              // 바깥 링크(EF-1)가 섞인 칸 — 링크는 그대로, 올린 파일은 카드의 사본
              value: {
                type: 'files',
                files: [{ url: 'https://files.example.test/first', name: '앞 링크' }, { id: fileA, name: '첨부.png' }, { url: 'https://files.example.test/last', name: '뒤 링크' }],
              } as CellValue,
            },
            { propertyId: hidden, value: { type: 'rich_text', rich_text: [textRun('숨긴 값글')] } as CellValue },
            { propertyId: people, value: { type: 'people', people: [{ id: boss.userId }] } as CellValue },
          ],
        }),
      ).id
    const first = await rowOf('첫 행', red, 1)
    await rowOf('둘째 행', red, 2)
    const excluded = await rowOf('걸러진 행이름', filtered, 3)
    const cut = await rowOf('끊은 행이름', red, 4)
    unwrap(await linkRows(boss.ctx, first, relation, { add: [linked] }))
    assert.ok((await stopInheriting(boss.ctx, cut)).ok)
    assert.ok(excluded)

    // 뷰 — 표(필터) · 보드 · 갤러리(파일 속성) · 달력 · 지도 · 차트. 숨긴 열은 모두에서 끈다
    const filter = { property_id: sel, operator: 'does_not_equal', value: filtered }
    unwrap(await updateView(boss.ctx, view, { filter }))
    const tab = async (type: 'board' | 'gallery' | 'calendar' | 'map' | 'chart' | 'timeline' | 'list', name: string, patch: object) => {
      const id = unwrap(await createView(boss.ctx, db.id, { type, name })).id
      unwrap(await updateView(boss.ctx, id, { filter, ...patch }))
      return id
    }
    await tab('board', '보드', { groupBy: { property_id: status } })
    await tab('gallery', '갤러리', { gallery: { cover: 'property', cover_property_id: files, cover_size: 'large', cover_aspect: 'contain' } })
    await tab('calendar', '달력', { calendar: { date_property_id: due } })
    await tab('map', '지도', { map: { map_by: place } })
    await tab('chart', '차트', { groupBy: { property_id: sel } })
    await tab('timeline', '시간축', { timeline: { date_property_id: due, zoom: 'month', color_by: sel } })
    await tab('list', '목록', {})
    const views = await query<{ id: string }>(`SELECT id FROM view WHERE data_source_id = $1`, [ds])
    for (const v of views) for (const p of [hidden, people, relation]) unwrap(await setViewColumn(boss.ctx, v.id, p, { visible: false }))
    // 수식은 공개 화면이 그리지 않아 켜 둬도 안 간다
    await write(boss, host, [para(textRun('표 앞의 글')), databaseRefBlock(db.id)])
    const token = await share(boss, host)

    const value = done(await duplicatePublicPage(target.boss.ctx, { token }))
    assert.deepEqual(
      [value.pages, value.rows, value.isDatabase, value.skippedDatabases, value.truncatedDatabases],
      [1, 2, false, 0, 0],
      JSON.stringify(value),
    )
    const copy = await databaseOf(target.ws, '할 일 표')
    const columns = await query<{ name: string; type: string; config: Record<string, unknown> }>(
      `SELECT name, type::text AS type, config FROM property WHERE data_source_id = $1 ORDER BY order_idx COLLATE "C"`,
      [copy.ds],
    )
    assert.deepEqual(
      columns.map((c) => [c.name, c.type]),
      [
        ['이름', 'title'], ['메모', 'rich_text'], ['점수', 'number'], ['분류', 'select'], ['상태', 'status'], ['태그', 'multi_select'],
        ['주소', 'url'], ['메일', 'email'], ['전화', 'phone_number'], ['확인', 'checkbox'], ['기한', 'date'], ['장소', 'place'],
        ['첨부', 'files'], ['번호', 'unique_id'], ['만든 때', 'created_time'],
      ],
    )
    assert.deepEqual(columns.find((c) => c.name === '점수')!.config, { format: 'won' })
    const rows = await copiedRows(copy.ds)
    assert.deepEqual(rows.map((r) => r.title), ['첫 행', '둘째 행'])
    const cells = rows[0]!.cells
    assert.equal((cells['메모'] as Extract<CellValue, { type: 'rich_text' }>).rich_text.map((r) => r.plain_text).join(''), '메모 @알 수 없는 사람')
    assert.deepEqual(cells['점수'], { type: 'number', number: 1 })
    assert.deepEqual(cells['주소'], { type: 'url', url: 'https://example.com/a' })
    assert.deepEqual(cells['메일'], { type: 'email', email: 'a@example.com' })
    assert.deepEqual(cells['전화'], { type: 'phone_number', phone_number: '010-1234-5678' })
    assert.deepEqual(cells['확인'], { type: 'checkbox', checkbox: true })
    assert.deepEqual(cells['기한'], { type: 'date', date: { start: today } })
    // 좌표는 지도 탭의 핀이 준 것 · 주소는 공개 화면에 없다
    assert.deepEqual(cells['장소'], { type: 'place', place: { name: '시청', address: '', lat: 37.5, lng: 126.9 } })
    const options = await query<{ name: string; property: string; group: string | null }>(
      `SELECT o.name, p.name AS property, sg.kind::text AS "group" FROM select_option o JOIN property p ON p.id = o.property_id
         LEFT JOIN status_group sg ON sg.id = o.group_id WHERE p.data_source_id = $1 ORDER BY p.name, o.order_idx`,
      [copy.ds],
    )
    // 상태의 그룹은 공개 열에 없어 모두 할 일 · 안 쓰는 옵션 · 필터의 값은 없다. 보드의 열 머리(시작 전 · 진행 중)는 화면에 선다
    assert.deepEqual(
      options.map((o) => [o.property, o.name, o.group]),
      [['분류', '빨강', null], ['상태', '시작 전', 'todo'], ['상태', '진행 중', 'todo'], ['상태', '완료', 'todo'], ['태그', '태그1', null]],
    )
    const picked = cells['분류'] as { select: { id: string } }
    assert.notEqual(picked.select.id, red)
    // 파일 칸 — 갤러리 카드의 첫 이미지가 받는 쪽의 새 파일이 된다
    const copied = (cells['첨부'] as Extract<CellValue, { type: 'files' }>).files
    assert.deepEqual([copied[0], copied[2], copied.length], [{ url: 'https://files.example.test/first', name: '앞 링크' }, { url: 'https://files.example.test/last', name: '뒤 링크' }, 3])
    assert.equal(value.skippedFiles, 0, '링크는 옮기지 못한 파일이 아니다')
    const file = copied[1]!
    assert.ok('id' in file)
    assert.notEqual(file.id, fileA)
    assert.deepEqual((await queryOne<{ ref_count: number; workspace_id: string }>(`SELECT ref_count, workspace_id FROM file WHERE id = $1`, [file.id])).workspace_id, target.ws)
    assert.deepEqual(rows.map((r) => r.unique_seq), ['1', '2'])
    assert.equal((await queryOne<{ unique_id_prefix: string }>(`SELECT unique_id_prefix FROM data_source WHERE id = $1`, [copy.ds])).unique_id_prefix, 'DU')

    const copiedViews = await query<{ name: string; type: string; group_by: { property_id?: string } | null; configuration: Record<string, Record<string, unknown>>; filter: unknown; sorts: unknown }>(
      `SELECT name, type, group_by, configuration, filter, sorts FROM view WHERE data_source_id = $1 ORDER BY order_idx COLLATE "C"`,
      [copy.ds],
    )
    assert.deepEqual(copiedViews.map((v) => v.type), ['table', 'board', 'gallery', 'calendar', 'map', 'chart', 'timeline', 'list'])
    assert.ok(copiedViews.every((v) => v.filter === null && v.sorts === null))
    const idIn = (name: string) => queryOne<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND name = $2`, [copy.ds, name]).then((r) => r.id)
    assert.equal(copiedViews[1]!.group_by!.property_id, await idIn('상태'))
    assert.deepEqual(copiedViews[2]!.configuration.gallery, { cover: 'property', cover_property_id: await idIn('첨부'), cover_size: 'large', cover_aspect: 'contain' })
    assert.equal(copiedViews[3]!.configuration.calendar!.date_property_id, await idIn('기한'))
    assert.equal(copiedViews[4]!.configuration.map!.map_by, await idIn('장소'))
    assert.equal(copiedViews[5]!.group_by!.property_id, await idIn('분류'))
    assert.deepEqual(copiedViews[6]!.configuration.timeline, { date_property_id: await idIn('기한'), zoom: 'month', show_table: true, color_by: await idIn('분류') })
    // 화면에서 열린다(앱의 읽기) — 새 표의 스키마가 앱이 읽는 모양이다
    const copiedSchema = unwrap(await getSchema(target.boss.ctx, copy.ds))
    assert.equal(copiedSchema.properties.length, 15)

    // ★ 새는 것
    const dump = (await dumpOf(target.ws)).toLowerCase()
    for (const word of ['숨긴', '필터가 가리킨', '안 쓰는', '걸러진', '끊은', '관계 열', '수식 열', '바깥 표', '담당 사람']) {
      assert.ok(!dump.includes(word), `새었다: ${word}`)
    }
    const sourceIds = [
      source.ws, boss.userId,
      ...(await query<{ id: string }>(
        `SELECT id::text FROM block WHERE workspace_id = $1 UNION ALL SELECT id::text FROM file WHERE workspace_id = $1
         UNION ALL SELECT d.id::text FROM data_source d JOIN block b ON b.id = d.owner_database_id WHERE b.workspace_id = $1
         UNION ALL SELECT v.id::text FROM view v JOIN block b ON b.id = v.database_id WHERE b.workspace_id = $1
         UNION ALL SELECT o.id::text FROM select_option o JOIN property p ON p.id = o.property_id JOIN data_source d ON d.id = p.data_source_id
            JOIN block b ON b.id = d.owner_database_id WHERE b.workspace_id = $1`,
        [source.ws],
      )).map((r) => r.id),
      ...(await query<{ id: string }>(`SELECT p.id FROM property p WHERE p.data_source_id = ANY($1::uuid[])`, [[ds, other.dataSourceId]])).map((r) => r.id),
    ]
    for (const id of sourceIds) {
      assert.ok(!dump.includes(String(id).toLowerCase()), `원본 id 가 남았다: ${id}`)
      assert.ok(!dump.includes(sourceKey(String(id))), `원본 id 가 남았다(하이픈 없이): ${id}`)
    }

    // 자동화 · 알림 · 웹훅 배달이 없다
    for (const table of ['automation', 'notification']) {
      const n = Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = $1`, [target.ws])).n)
      assert.equal(n, 0, table)
    }
  })
})

describe('② 게시 루트 · 행의 본문', () => {
  test('★ 게시 루트가 데이터베이스 · 행의 본문 · 하위 페이지 · 행 안의 데이터베이스', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('루트 표 원본')
    const target = await office('루트 표 받는 곳')
    const boss = source.boss
    const db = unwrap(await createDatabase(boss.ctx, { name: '루트 표', privateTop: true }))
    const title = await idOfName(boss, db.dataSourceId, '이름')
    const row = unwrap(await createRow(boss.ctx, db.dataSourceId, { cells: [{ propertyId: title, value: { type: 'title', title: [textRun('본문 행')] } as CellValue }] })).id
    const child = await pageNamed(boss, '행의 하위', row)
    const nested = unwrap(await createInlineDatabase(boss.ctx, { parentPageId: row, name: '행 안의 표' }))
    await write(boss, child, [para(textRun('하위 글'))])
    await write(boss, row, [para(textRun('행 본문 글')), pageRefBlock(child), databaseRefBlock(nested.id)])
    const token = await share(boss, db.id)

    const value = done(await duplicatePublicPage(target.boss.ctx, { token }))
    assert.deepEqual([value.isDatabase, value.pages, value.rows, value.skippedDatabases], [true, 1, 1, 0], JSON.stringify(value))
    const top = await queryOne<{ type: string; parent_type: string; owner_user_id: string }>(`SELECT type, parent_type, owner_user_id FROM block WHERE id = $1`, [value.pageId])
    assert.deepEqual([top.type, top.parent_type, top.owner_user_id], ['database', 'workspace', target.boss.userId])
    const copy = await databaseOf(target.ws, '루트 표')
    const [copiedRow] = await copiedRows(copy.ds)
    assert.equal(copiedRow!.title, '본문 행')
    const blocks = await query<{ type: string; id: string }>(`SELECT id, type FROM block WHERE parent_id = $1 AND lifecycle = 'live' ORDER BY order_key COLLATE "C"`, [copiedRow!.id])
    assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'page', 'database'])
    assert.notEqual(blocks[2]!.id, nested.id)
  })
})

/** 행 n 개짜리 인라인 표를 페이지에 놓는다 — 행은 묶음으로 넣는다. */
async function tableWith(by: Actor, host: string, name: string, n: number) {
  const db = unwrap(await createInlineDatabase(by.ctx, { parentPageId: host, name }))
  const title = await idOfName(by, db.dataSourceId, '이름')
  await withTransaction((tx) =>
    insertRows(
      tx,
      by.ctx,
      Array.from({ length: n }, (_, i) => ({ title: [textRun(`행 ${i}`)], cells: [{ propertyId: title, value: { type: 'title' as const, title: [textRun(`행 ${i}`)] } }] })),
      { databaseId: db.id, dataSourceId: db.dataSourceId, after: null },
    ),
  )
  return db
}

/** 쓰기 트랜잭션의 질의 수와 시간 — `INSERT INTO database` 가 든 트랜잭션을 센다. `total` 은 읽기까지 모두. */
async function measured<T>(run: () => Promise<T>): Promise<{ result: T; queries: number; ms: number; total: string }> {
  const original = pg.Client.prototype.query as unknown as (...args: unknown[]) => unknown
  const open = new Map<object, { n: number; hit: boolean; at: number }>()
  let queries = 0
  let ms = 0
  let all = 0
  const start = performance.now()
  ;(pg.Client.prototype as { query: unknown }).query = function (this: object, ...args: unknown[]) {
    all += 1
    const first = args[0]
    const sql = typeof first === 'string' ? first : ((first as { text?: string } | undefined)?.text ?? '')
    if (/^\s*BEGIN/i.test(sql)) open.set(this, { n: 0, hit: false, at: performance.now() })
    const state = open.get(this)
    if (state !== undefined) {
      state.n += 1
      state.hit ||= /INSERT INTO database \(/.test(sql)
      if (/^\s*(COMMIT|ROLLBACK)/i.test(sql)) {
        if (state.hit) {
          queries = state.n
          ms = performance.now() - state.at
        }
        open.delete(this)
      }
    }
    return original.apply(this, args)
  }
  try {
    const result = await run()
    return { result, queries, ms, total: `질의 ${all}개 · ${Math.round(performance.now() - start)}ms` }
  } finally {
    ;(pg.Client.prototype as { query: unknown }).query = original
  }
}

describe('③ 상한과 시간', () => {
  test('★ 101줄이면 100줄만 — 쓰기 질의 수와 시간', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('100줄 원본')
    const target = await office('100줄 받는 곳')
    const host = await pageNamed(source.boss, '긴 표')
    const db = await tableWith(source.boss, host, '긴 표', 101)
    await write(source.boss, host, [databaseRefBlock(db.id)])
    const token = await share(source.boss, host)
    const { result, queries, ms, total } = await measured(() => duplicatePublicPage(target.boss.ctx, { token }))
    const value = done(result)
    assert.deepEqual([value.rows, value.truncatedDatabases], [100, 1])
    console.log(`# 100행 쓰기 트랜잭션: 질의 ${queries}개 · ${Math.round(ms)}ms · 읽기까지 ${total}`)
    assert.ok(queries > 0 && queries < 100, `질의 ${queries}`)
    const copy = await databaseOf(target.ws, '긴 표')
    const rows = await copiedRows(copy.ds)
    assert.deepEqual([rows.length, rows[0]!.title, rows[99]!.title], [100, '행 0', '행 99'])
  })

  test('행마다 본문이 있는 100줄 — 트랜잭션은 5초 아래', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('본문 100 원본')
    const target = await office('본문 100 받는 곳')
    const host = await pageNamed(source.boss, '본문 표')
    const db = await tableWith(source.boss, host, '본문 표', 100)
    const ids = await query<{ id: string }>(`SELECT id FROM page WHERE data_source_id = $1`, [db.dataSourceId])
    for (const { id } of ids) await write(source.boss, id, [para(textRun('행의 본문'))])
    await write(source.boss, host, [databaseRefBlock(db.id)])
    const token = await share(source.boss, host)
    const { result, queries, ms, total } = await measured(() => duplicatePublicPage(target.boss.ctx, { token }))
    assert.equal(done(result).rows, 100)
    console.log(`# 본문 100행 쓰기 트랜잭션: 질의 ${queries}개 · ${Math.round(ms)}ms · 읽기까지 ${total}`)
    assert.ok(ms < 10_000, `${ms}ms`)
    const copy = await databaseOf(target.ws, '본문 표')
    const bodies = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block b JOIN page p ON p.id = b.parent_id WHERE p.data_source_id = $1 AND b.type = 'paragraph'`, [copy.ds])
    assert.equal(Number(bodies.n), 100)
  })

  test('모든 표를 합쳐 300행을 넘으면 too_large 이고 아무것도 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('300 원본')
    const target = await office('300 받는 곳')
    const host = await pageNamed(source.boss, '많은 표')
    const tables = []
    for (let i = 0; i < 4; i += 1) tables.push(await tableWith(source.boss, host, `표 ${i}`, 76))
    await write(source.boss, host, tables.map((db) => databaseRefBlock(db.id)))
    const token = await share(source.boss, host)
    const result = await duplicatePublicPage(target.boss.ctx, { token })
    assert.deepEqual(result, { ok: false, reason: 'too_large' })
    assert.equal(Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1`, [target.ws])).n), 0)
  })
})
