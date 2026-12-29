/**
 * 열 머리의 끼워 넣기 · 속성 복제 — 명령 (HM-1 · F-03-02, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 HM-1]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ `place` — 그 뷰의 왼쪽 · 오른쪽 · 맨 앞 · 맨 끝 · 다른 뷰는 끝 · 기준이 없거나 남의 뷰면 끝
 *   ② ★ 복제 — 설정 · 설명 · 값 · 사이드카 · 옵션과 상태 그룹은 새 id · 원본 옵션을 고쳐도 사본 값은 그대로 · 모든 뷰에서 바로 오른쪽
 *   ③ 이름 "… (1)" · 겹치면 다음 수 · 거부하는 종류 · 상한 · 권한 · 가운데서 실패하면 아무것도 없다 · 알림 · 자동화 0건
 *
 * ⚠ skip 은 테스트마다 `ctx.skip` 으로 건다(HANDOFF §5).
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { textRun } from '../contracts/rich-text.ts'
import { uploadFile } from '../file/file.ts'
import { createDatabase } from './database.ts'
import { addProperty } from './property.ts'
import { addSelectOption, updateSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { addFormulaProperty, computeFormulaValues } from './formula-property.ts'
import { addRelationProperty, linkRows } from './relation.ts'
import { addRollupProperty, computeRollups } from './rollup.ts'
import { duplicateProperty, duplicatePropertyIn } from './property-duplicate.ts'
import type { CellValue } from './property-types.ts'
import { createRow, updateCells } from './row.ts'
import { queryRows } from './query.ts'
import { createView } from './view.ts'
import { getView } from './view-read.ts'
import { setViewColumn } from './view-column-settings.ts'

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

async function table(name: string, rowCount = 0) {
  const created = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = created.dataSourceId
  const titleId = unwrap(await getSchema(fx.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const rows: string[] = []
  for (let i = 0; i < rowCount; i += 1) {
    rows.push(unwrap(await createRow(fx.owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(`행 ${i}`)] } }] })).id)
  }
  const prop = async (label: string, type: Parameters<typeof addProperty>[2]['type'], extra: Partial<Parameters<typeof addProperty>[2]> = {}) =>
    unwrap(await addProperty(fx.owner.ctx, ds, { name: label, type, ...extra })).properties.find((p) => p.name === label)!
  return { ds, databaseId: created.id, viewId: created.defaultViewId, titleId, rows, prop }
}

const columnsOf = async (viewId: string) => unwrap(await getView(fx.owner.ctx, viewId)).columns
const namesOf = async (viewId: string) => (await columnsOf(viewId)).map((c) => c.name)

async function cellsOf(propertyId: string) {
  const rows = await withReadTransaction((tx) =>
    tx.query<{ page_id: string; value: CellValue; num_value: string | null; text_value: string | null; bool_value: boolean | null }>(
      `SELECT page_id, value, num_value, text_value, bool_value FROM page_property_value WHERE property_id = $1`,
      [propertyId],
    ),
  )
  return new Map(rows.map((r) => [r.page_id, r]))
}

const put = async (rowId: string, propertyId: string, value: CellValue) => {
  unwrap(await updateCells(fx.owner.ctx, rowId, { cells: [{ propertyId, value }] }))
}

const duplicate = async (ds: string, propertyId: string) => unwrap(await duplicateProperty(fx.owner.ctx, ds, propertyId))

describe('① 끼워 넣는 자리', () => {
  test('★ 왼쪽 · 오른쪽 · 맨 앞 · 맨 끝 — 다른 뷰는 끝', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('자리')
    const title = unwrap(await getSchema(fx.owner.ctx, tb.ds)).properties[0]!.name
    const a = await tb.prop('가', 'rich_text')
    const b = await tb.prop('나', 'number')
    const other = unwrap(await createView(fx.owner.ctx, tb.databaseId, { name: '다른', type: 'table' })).id
    const place = (propertyId: string, side: 'left' | 'right') => ({ viewId: tb.viewId, propertyId, side })
    await tb.prop('왼', 'rich_text', { place: place(b.id, 'left') })
    await tb.prop('오', 'rich_text', { place: place(a.id, 'right') })
    await tb.prop('앞', 'rich_text', { place: place(tb.titleId, 'left') })
    await tb.prop('끝', 'rich_text', { place: place(b.id, 'right') })
    assert.deepEqual(await namesOf(tb.viewId), ['앞', title, '가', '오', '왼', '나', '끝'])
    assert.deepEqual(await namesOf(other), [title, '가', '나', '왼', '오', '앞', '끝'])
  })

  test('기준이 없거나 남의 표의 뷰면 맨 끝 — 실패하지 않는다 · 남의 뷰는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('자리 2')
    const foreign = await table('남의 표')
    const a = await tb.prop('가', 'rich_text')
    await tb.prop('나', 'rich_text')
    const before = await namesOf(foreign.viewId)
    await tb.prop('다', 'rich_text', { place: { viewId: tb.viewId, propertyId: 'no-such-property', side: 'left' } })
    await tb.prop('라', 'rich_text', { place: { viewId: foreign.viewId, propertyId: a.id, side: 'left' } })
    assert.deepEqual((await namesOf(tb.viewId)).slice(-2), ['다', '라'])
    const foreignNow = await namesOf(foreign.viewId)
    assert.deepEqual(foreignNow, before)
  })

  test('수식 · 관계 · 롤업도 같은 자리를 받는다 — 관계의 반대쪽은 끝', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('자리 3')
    const a = await tb.prop('가', 'number')
    await tb.prop('나', 'rich_text')
    const at = { viewId: tb.viewId, propertyId: a.id, side: 'left' as const }
    unwrap(await addFormulaProperty(fx.owner.ctx, tb.ds, { name: '식', expression: '1', place: at }))
    const rel = unwrap(await addRelationProperty(fx.owner.ctx, tb.ds, { name: '짝', targetDataSourceId: tb.ds, twoWay: { name: '짝반대' }, place: at }))
    unwrap(await addRollupProperty(fx.owner.ctx, tb.ds, { name: '모음', relationPropertyId: rel.propertyId, targetPropertyId: a.id, function: 'count', place: at }))
    assert.deepEqual((await namesOf(tb.viewId)).slice(1), ['식', '짝', '모음', '가', '나', '짝반대'])
  })
})

describe('② 복제', () => {
  test('★ 선택 · 다중 선택 · 상태 — 옵션과 그룹은 새 id · 원본 옵션을 고쳐도 사본은 그대로 · 상태의 기본 옵션', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('옵션', 2)
    const sel = await tb.prop('태그', 'select', { description: '설명' })
    const multi = await tb.prop('라벨', 'multi_select')
    const status = await tb.prop('상태', 'status')
    const red = unwrap(await addSelectOption(fx.owner.ctx, tb.ds, sel.id, { name: '빨강', color: 'red' })).option
    const x = unwrap(await addSelectOption(fx.owner.ctx, tb.ds, multi.id, { name: '엑스' })).option
    const y = unwrap(await addSelectOption(fx.owner.ctx, tb.ds, multi.id, { name: '와이' })).option
    const todo = status.options![0]!
    await put(tb.rows[0]!, sel.id, { type: 'select', select: { id: red.id } })
    await put(tb.rows[0]!, multi.id, { type: 'multi_select', multi_select: [{ id: y.id }, { id: x.id }] })
    await put(tb.rows[1]!, status.id, { type: 'status', status: { id: todo.id } })

    for (const source of [sel, multi, status]) {
      const made = await duplicate(tb.ds, source.id)
      assert.equal(made.name, `${source.name} (1)`)
      const copy = made.schema.properties.find((p) => p.id === made.propertyId)!
      const origin = made.schema.properties.find((p) => p.id === source.id)!
      assert.equal(copy.description, origin.description)
      assert.deepEqual(copy.options!.map((o) => [o.name, o.color, o.group]), origin.options!.map((o) => [o.name, o.color, o.group]))
      for (const o of copy.options!) assert.ok(!origin.options!.some((p) => p.id === o.id), '옵션 id 가 새것')
      const newId = (old: string) => copy.options![origin.options!.findIndex((o) => o.id === old)]!.id
      const originals = await cellsOf(source.id)
      const copies = await cellsOf(made.propertyId)
      assert.equal(copies.size, originals.size)
      for (const [rowId, cell] of originals) {
        const v = cell.value as Record<string, unknown>
        const ref = (x: { id: string }) => ({ id: newId(x.id) })
        const expected = v.type === 'multi_select' ? (v.multi_select as { id: string }[]).map(ref) : ref(v[v.type as string] as { id: string })
        assert.deepEqual((copies.get(rowId)!.value as Record<string, unknown>)[v.type as string], expected)
        if (v.type === 'select') assert.equal(copies.get(rowId)!.text_value, newId(red.id))
      }
      if (source.type === 'status') {
        const config = await withReadTransaction((tx) => tx.queryOne<{ d: string }>(`SELECT config->>'default_option_id' AS d FROM property WHERE id = $1`, [made.propertyId]))
        assert.ok(copy.options!.some((o) => o.id === config.d), '기본 옵션은 사본의 것')
        const groups = await withReadTransaction((tx) => tx.query<{ property_id: string }>(`SELECT property_id FROM status_group WHERE property_id = ANY($1::text[])`, [[source.id, made.propertyId]]))
        assert.equal(groups.filter((g) => g.property_id === made.propertyId).length, 3)
      }
    }
    // 원본 옵션의 이름을 고쳐도 사본은 그대로
    unwrap(await updateSelectOption(fx.owner.ctx, tb.ds, sel.id, red.id, { name: '자주' }))
    const schema = unwrap(await getSchema(fx.owner.ctx, tb.ds))
    assert.deepEqual(schema.properties.find((p) => p.name === '태그 (1)')!.options!.map((o) => o.name), ['빨강'])
  })

  test('★ 글 · 숫자 · 체크 · 날짜 · 사람 · 파일 — 값과 사이드카 · 설정 · 파일 참조가 는다 · 알림 · 자동화 0건', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('값', 2)
    const upload = await uploadFile(fx.owner.ctx, { bytes: new Uint8Array([1, 2, 3]), mime: 'text/plain', originalName: '메모.txt', kind: 'file' })
    assert.equal(upload.ok, true)
    const fileId = upload.ok ? upload.file.id : ''
    const props = [
      await tb.prop('글', 'rich_text'),
      await tb.prop('수', 'number', { config: { format: 'won' } }),
      await tb.prop('체크', 'checkbox'),
      await tb.prop('날', 'date'),
      await tb.prop('사람', 'people'),
      await tb.prop('첨부', 'files'),
    ]
    const values: CellValue[] = [
      { type: 'rich_text', rich_text: [textRun('안녕')] },
      { type: 'number', number: 12.5 },
      { type: 'checkbox', checkbox: true },
      { type: 'date', date: { start: '2026-12-01', end: '2026-12-03' } },
      { type: 'people', people: [{ id: fx.owner.userId }] },
      { type: 'files', files: [{ id: fileId, name: '메모.txt' }] },
    ] as CellValue[]
    for (const [i, p] of props.entries()) await put(tb.rows[0]!, p.id, values[i]!)
    const counts = async () =>
      withReadTransaction((tx) =>
        tx.queryOne<{ notes: string; runs: string; refs: number }>(
          `SELECT (SELECT count(*) FROM notification WHERE workspace_id = $1) AS notes,
                  (SELECT count(*) FROM automation_run r JOIN automation a ON a.id = r.automation_id WHERE a.workspace_id = $1) AS runs,
                  (SELECT ref_count FROM file WHERE id = $2) AS refs`,
          [fx.workspaceId, fileId],
        ),
      )
    const before = await counts()
    for (const p of props) {
      const made = await duplicate(tb.ds, p.id)
      const copy = made.schema.properties.find((q) => q.id === made.propertyId)!
      assert.deepEqual(copy.config, made.schema.properties.find((q) => q.id === p.id)!.config)
      const a = (await cellsOf(p.id)).get(tb.rows[0]!)!
      const b = (await cellsOf(made.propertyId)).get(tb.rows[0]!)!
      assert.deepEqual([b.value, b.num_value, b.text_value, b.bool_value], [a.value, a.num_value, a.text_value, a.bool_value])
    }
    const after = await counts()
    assert.equal(after.refs, before.refs + 1, '파일 참조가 하나 는다')
    assert.deepEqual([after.notes, after.runs], [before.notes, before.runs])
    const rows = unwrap(await queryRows(fx.owner.ctx, tb.ds, {})).rows
    const copyText = unwrap(await getSchema(fx.owner.ctx, tb.ds)).properties.find((p) => p.name === '글 (1)')!.id
    assert.ok(rows.find((r) => r.id === tb.rows[0])!.properties[copyText], '행의 캐시에도 든다')
  })

  test('★ 수식 · 롤업 — 식 · 설정 그대로 · 값이 같다 · 의존 간선 · 자동 메타', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('계산', 2)
    const n = await tb.prop('수', 'number')
    await put(tb.rows[0]!, n.id, { type: 'number', number: 4 })
    await put(tb.rows[1]!, n.id, { type: 'number', number: 6 })
    const formula = unwrap(await addFormulaProperty(fx.owner.ctx, tb.ds, { name: '두배', expression: 'prop("수") * 2' })).propertyId
    const rel = unwrap(await addRelationProperty(fx.owner.ctx, tb.ds, { name: '관계', targetDataSourceId: tb.ds })).propertyId
    unwrap(await linkRows(fx.owner.ctx, tb.rows[0]!, rel, { add: [tb.rows[1]!] }))
    const rollup = unwrap(await addRollupProperty(fx.owner.ctx, tb.ds, { name: '합', relationPropertyId: rel, targetPropertyId: n.id, function: 'sum' })).propertyId
    const created = await tb.prop('만든', 'created_time')

    const formulaCopy = (await duplicate(tb.ds, formula)).propertyId
    const rollupCopy = (await duplicate(tb.ds, rollup)).propertyId
    await duplicate(tb.ds, created.id)

    const rows = unwrap(await queryRows(fx.owner.ctx, tb.ds, {})).rows
    const computed = await computeFormulaValues(fx.owner.ctx, tb.ds, rows)
    for (const row of rows) {
      assert.ok(computed.values[row.id]?.[formula])
      assert.deepEqual(computed.values[row.id]?.[formulaCopy], computed.values[row.id]?.[formula])
    }
    const pages = await computeRollups(fx.owner.ctx, tb.ds, tb.rows)
    assert.equal(pages.ok, true)
    if (pages.ok) assert.deepEqual(pages.value.values[tb.rows[0]!]?.[rollupCopy], pages.value.values[tb.rows[0]!]?.[rollup])
    const deps = await withReadTransaction((tx) =>
      tx.query<{ dependent_property_id: string; source_property_id: string }>(
        `SELECT dependent_property_id, source_property_id FROM property_dependency WHERE dependent_property_id = ANY($1::text[])`,
        [[formula, formulaCopy, rollup, rollupCopy]],
      ),
    )
    const of = (id: string) => deps.filter((d) => d.dependent_property_id === id).map((d) => d.source_property_id).sort()
    assert.deepEqual(of(formulaCopy), of(formula))
    assert.deepEqual(of(rollupCopy), of(rollup))
    assert.ok(of(formula).length > 0)
  })

  test('★ 모든 뷰에서 바로 오른쪽 · 보임 · 폭 · 줄바꿈 그대로 · 이름은 겹치면 다음 수', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('뷰')
    const a = await tb.prop('가', 'rich_text')
    await tb.prop('나', 'rich_text')
    const other = unwrap(await createView(fx.owner.ctx, tb.databaseId, { name: '다른', type: 'table' })).id
    unwrap(await setViewColumn(fx.owner.ctx, tb.viewId, a.id, { width: 300, wrap: true }))
    unwrap(await setViewColumn(fx.owner.ctx, other, a.id, { visible: false }))
    const first = await duplicate(tb.ds, a.id)
    const second = await duplicate(tb.ds, a.id)
    assert.deepEqual([first.name, second.name], ['가 (1)', '가 (2)'])
    for (const viewId of [tb.viewId, other]) {
      const names = await namesOf(viewId)
      assert.deepEqual(names.slice(names.indexOf('가'), names.indexOf('가') + 3), ['가', '가 (2)', '가 (1)'])
    }
    const mine = (await columnsOf(tb.viewId)).find((c) => c.name === '가 (1)')!
    assert.deepEqual([mine.width, mine.wrap, mine.visible], [300, true, true])
    assert.equal((await columnsOf(other)).find((c) => c.name === '가 (1)')!.visible, false)
  })

  test('거부하는 종류 — 제목 · ID · 관계 · 버튼 · 검증 · 상한 · 아무것도 생기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('거부', 2)
    const uid = await tb.prop('번호', 'unique_id')
    const button = await tb.prop('단추', 'button')
    const rel = unwrap(await addRelationProperty(fx.owner.ctx, tb.ds, { name: '관계', targetDataSourceId: tb.ds })).propertyId
    const text = await tb.prop('글', 'rich_text')
    // 검증은 요금제가 막으므로 행을 직접 만든다(거부는 타입만 본다)
    const verification = 'vf' + text.id.slice(2)
    await withTransaction((tx) =>
      tx.query(
        `INSERT INTO property (id, data_source_id, name, type, config, order_idx) VALUES ($1, $2, '검증', 'verification', $3::jsonb, 'zz')`,
        [verification, tb.ds, JSON.stringify({ owner_property_id: text.id })],
      ),
    )
    for (const rowId of tb.rows) await put(rowId, text.id, { type: 'rich_text', rich_text: [textRun('x')] })
    const made = await withReadTransaction((tx) => tx.query(`SELECT id, type::text AS type, deleted_at, data_source_id FROM property WHERE id = $1`, [verification]))
    assert.deepEqual(made, [{ id: verification, type: 'verification', deleted_at: null, data_source_id: tb.ds }])
    const count = async () => (await withReadTransaction((tx) => tx.queryOne<{ n: string }>(`SELECT count(*) AS n FROM property WHERE data_source_id = $1`, [tb.ds]))).n
    const before = await count()
    for (const id of [tb.titleId, uid.id, button.id, rel, verification]) {
      const r = await duplicateProperty(fx.owner.ctx, tb.ds, id)
      assert.equal(!r.ok && r.reason, 'unsupported_type', id)
    }
    const big = await withCommandTransaction((tx) => duplicatePropertyIn(tx, fx.owner.ctx, tb.ds, text.id, 1))
    assert.equal(!big.ok && big.reason, 'too_large')
    assert.equal(await count(), before)
  })

  test('권한 — 값만 · 볼 수만 있으면 forbidden · 다른 워크스페이스는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('권한')
    const text = await tb.prop('글', 'rich_text')
    const user = await createUser('손님')
    const mate = await joinAs(fx.workspaceId, user, 'member')
    const database = asBlockId(tb.databaseId)
    assert.equal((await stopInheriting(fx.owner.ctx, database)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, database, { type: 'workspace_everyone', id: null })).ok, true)
    for (const level of ['view', 'edit_content'] as const) {
      assert.equal((await grantAccess(fx.owner.ctx, database, { type: 'user', id: mate.userId }, level)).ok, true)
      const r = await duplicateProperty(mate.ctx, tb.ds, text.id)
      assert.equal(!r.ok && r.reason, 'forbidden', level)
    }
    const outsider = await makeFixture()
    const r = await duplicateProperty(outsider.owner.ctx, tb.ds, text.id)
    assert.equal(!r.ok && r.reason, 'not_found')
  })

  test('★ 가운데서 실패하면 아무것도 없다(속성 · 옵션 · 칸)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('롤백', 1)
    const sel = await tb.prop('태그', 'select')
    const red = unwrap(await addSelectOption(fx.owner.ctx, tb.ds, sel.id, { name: '빨강' })).option
    await put(tb.rows[0]!, sel.id, { type: 'select', select: { id: red.id } })
    const shape = async () =>
      withReadTransaction((tx) =>
        tx.queryOne(
          `SELECT (SELECT count(*) FROM property WHERE data_source_id = $1) AS p,
                  (SELECT count(*) FROM select_option o JOIN property q ON q.id = o.property_id WHERE q.data_source_id = $1) AS o,
                  (SELECT count(*) FROM page_property_value v JOIN property q ON q.id = v.property_id WHERE q.data_source_id = $1) AS c,
                  (SELECT schema_version FROM data_source WHERE id = $1) AS v`,
          [tb.ds],
        ),
      )
    const before = await shape()
    await assert.rejects(
      withCommandTransaction((tx) => {
        // 칸까지 쓴 뒤의 뷰 열 단계에서 던진다
        const failing: Tx = {
          ...tx,
          query: ((sql: string, params?: readonly unknown[]) => {
            if (sql.startsWith('DELETE FROM view_property')) throw new Error('중간 실패')
            return tx.query(sql, params)
          }) as Tx['query'],
        }
        return duplicatePropertyIn(failing, fx.owner.ctx, tb.ds, sel.id)
      }),
      /중간 실패/,
    )
    assert.deepEqual(await shape(), before)
  })
})
