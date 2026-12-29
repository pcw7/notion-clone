/**
 * 뷰 단위 CSV 내보내기 — F-04-26 · VE-1 (DB)
 *
 * 이 파일이 지키는 것(정본 §3.6 [보강 VE-0]).
 *
 *   ① **뷰가 파일의 스키마다** — 필터 · 정렬 · 보이는 열(숨긴 것은 빠진다) · 제목은 첫째 · 개인 필터는 보는 사람의 것 · 수동 순서 · 빈 결과는 머리만
 *   ② ★ **요청자의 권한으로만** — 끊긴 행은 오지 않는다 · 볼 수 없는 relation 대상은 이름이 없다(개수만) · 만들기만은 행이 없다
 *   ③ 정책(`allow_export`) 이 끄면 멤버는 막히고 소유자는 된다 · 폼 · 차트 · 대시보드는 `not_exportable`
 *   ④ 상한 — 넘으면 `too_large`(잘린 파일을 보내지 않는다) · 상한에 딱 맞으면 된다
 *   ⑤ 하위 항목 뷰도 모든 행을 한 번씩 · 표시 범위(부모만 · 하위만 · 카드 뷰는 최상위만)는 화면을 따른다 · 캘린더는 달 밖의 행도 · 감사 로그가 쌓인다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import type { CellValue } from '../database/property-types.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import { createFormView } from '../database/form.ts'
import { addRelationProperty, linkRows } from '../database/relation.ts'
import { moveViewRow } from '../database/row-order.ts'
import { createSubItem } from '../database/sub-item-rows.ts'
import { enableSubItems } from '../database/sub-items.ts'
import { createView, updateView } from '../database/view.ts'
import { setPersonalView } from '../database/view-personal.ts'
import { setViewColumn } from '../database/view-column-settings.ts'
import { exportViewCsv, MAX_VIEW_EXPORT_ROWS } from './view-csv.ts'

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

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`
const title = (t: string): CellValue => ({ type: 'title', title: [textRun(t)] })
const num = (n: number): CellValue => ({ type: 'number', number: n })
const text = (t: string): CellValue => ({ type: 'rich_text', rich_text: [textRun(t)] })
const day = (d: string): CellValue => ({ type: 'date', date: { start: d } })

const BOM = '﻿'
/** BOM 을 떼고 줄로 — 시험의 칸에는 쉼표 · 줄바꿈이 없다. */
const linesOf = (csv: string): string[] => {
  assert.ok(csv.startsWith(BOM), 'BOM 으로 시작한다(백업 CSV 와 같다)')
  assert.ok(csv.endsWith('\r\n'), 'CRLF 로 끝난다')
  return csv.slice(BOM.length, -2).split('\r\n')
}

/** 이름(제목) · 점수 · 단계 · 메모. 행: 가 10 · 나 20 · 다 30 · 라 5 (만든 차례). 소유자 · 멤버(이 표를 보기만). */
async function world() {
  const ws = await createBareWorkspace('뷰 내보내기')
  const owner = await joinAs(ws, await createUser('대표'), 'owner')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  const db = unwrap(await createDatabase(owner.ctx, { name: unique('할 일'), privateTop: true }))
  const ds = db.dataSourceId
  unwrap(await addProperty(owner.ctx, ds, { name: '점수', type: 'number' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '단계', type: 'select' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '마감', type: 'date' }))
  const schema = unwrap(await getSchema(owner.ctx, ds))
  const id = (name: string) => schema.properties.find((p) => p.name === name)!.id
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  const [score, stage, memo, due] = [id('점수'), id('단계'), id('메모'), id('마감')]
  const todo = unwrap(await addSelectOption(owner.ctx, ds, stage, { name: '할 일' })).option.id
  const rows: Record<string, string> = {}
  for (const [name, n] of [['가', 10], ['나', 20], ['다', 30], ['라', 5]] as const) {
    rows[name] = unwrap(
      await createRow(owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: title(name) },
          { propertyId: score, value: num(n) },
          { propertyId: stage, value: { type: 'select', select: { id: todo } } as CellValue },
          { propertyId: memo, value: text(`${name}의 메모`) },
          { propertyId: due, value: day('2026-03-1' + n.toString().slice(-1)) },
        ],
      }),
    ).id
  }
  assert.ok((await grantAccess(owner.ctx, db.id, { type: 'user', id: member.userId }, 'view')).ok)
  return { ws, owner, member, db, ds, viewId: db.defaultViewId, titleId, score, stage, memo, due, rows }
}

async function csvOf(who: Actor, viewId: string, options: { maxRows?: number } = {}): Promise<string[]> {
  const r = await exportViewCsv(who.ctx, viewId, options)
  assert.equal(r.ok, true, r.ok ? '' : r.reason)
  if (!r.ok) throw new Error('unreachable')
  return linesOf(r.value.csv)
}

// ── ① 뷰가 파일의 스키마다 ────────────────────────────────────────────

describe('① 뷰가 파일의 스키마다', () => {
  test('★ 필터 · 정렬 · 숨긴 속성 — 필터를 통과한 행만 정렬 순서로 · 숨긴 열은 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await updateView(w.owner.ctx, w.viewId, {
      filter: { property_id: w.score, operator: 'greater_than', value: 8 },
      sorts: [{ property_id: w.score, direction: 'desc' }],
    }))
    unwrap(await setViewColumn(w.owner.ctx, w.viewId, w.memo, { visible: false }))

    const lines = await csvOf(w.owner, w.viewId)
    const header = lines[0].split(',')
    assert.ok(!header.includes('메모'), '숨긴 속성은 열이 아니다')
    assert.deepEqual(header.slice(0, 1), [header[0]])
    assert.ok(header.includes('점수') && header.includes('단계') && header.includes('마감'))
    assert.deepEqual(lines.slice(1).map((l) => l.split(',')[0]), ['다', '나', '가'], '점수 > 8 만 · 점수 내림차순(라 5 는 빠진다)')
    assert.ok(!lines.join('\n').includes('의 메모'), '숨긴 속성의 값이 새지 않는다')
    const scoreAt = header.indexOf('점수')
    assert.deepEqual(lines.slice(1).map((l) => l.split(',')[scoreAt]), ['30', '20', '10'])
    assert.ok(lines[1].split(',')[header.indexOf('단계')] === '할 일', '선택은 옵션 이름')
  })

  test('열은 뷰의 차례 — 제목은 뷰가 숨겨도 첫째', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    // 화면은 제목을 숨기지 못하게 막는다(`title_required`) — 숨긴 옛 데이터의 경우는 단위 시험이 지킨다
    assert.deepEqual(await setViewColumn(w.owner.ctx, w.viewId, w.titleId, { visible: false }), { ok: false, reason: 'title_required' })
    const lines = await csvOf(w.owner, w.viewId)
    assert.equal(lines[0].split(',')[0], unwrap(await getSchema(w.owner.ctx, w.ds)).properties.find((p) => p.type === 'title')!.name)
    assert.equal(lines[1].split(',')[0], '가')
  })

  test('개인 필터는 그 사람이 보는 것이다 — 보는 사람의 파일만 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await setPersonalView(w.member.ctx, w.viewId, { filter: { property_id: w.score, operator: 'greater_than', value: 25 } }))
    assert.deepEqual((await csvOf(w.member, w.viewId)).slice(1).map((l) => l.split(',')[0]), ['다'])
    assert.equal((await csvOf(w.owner, w.viewId)).length, 5, '소유자의 파일은 그대로 — 헤더 + 4행')
  })

  test('수동 순서(정렬이 없을 때) — 끌어 옮긴 차례가 파일의 차례다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.deepEqual((await csvOf(w.owner, w.viewId)).slice(1).map((l) => l.split(',')[0]), ['가', '나', '다', '라'], '전제 — 트리 순서')
    unwrap(await moveViewRow(w.owner.ctx, w.viewId, { rowId: w.rows['다'], beforeRowId: w.rows['가'] }))
    assert.deepEqual((await csvOf(w.owner, w.viewId)).slice(1).map((l) => l.split(',')[0]), ['다', '가', '나', '라'])
  })

  test('빈 결과 — 오류가 아니라 머리만 있는 파일', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await updateView(w.owner.ctx, w.viewId, { filter: { property_id: w.score, operator: 'greater_than', value: 1000 } }))
    const r = await exportViewCsv(w.owner.ctx, w.viewId)
    assert.ok(r.ok)
    if (!r.ok) return
    assert.equal(r.value.rowCount, 0)
    assert.equal(linesOf(r.value.csv).length, 1, '머리 한 줄')
  })

  test('빈 칸은 빈 필드이고 "null" 이 아니다 · 파일 이름은 `<데이터베이스> — <뷰>.csv`', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await createRow(w.owner.ctx, w.ds, { cells: [{ propertyId: w.titleId, value: title('빈 행') }] }))
    const r = await exportViewCsv(w.owner.ctx, w.viewId)
    assert.ok(r.ok)
    if (!r.ok) return
    assert.ok(!r.value.csv.includes('null'))
    assert.match(r.value.fileName, / — .+\.csv$/)
    assert.ok(r.value.fileName.startsWith('할 일'))
  })
})

// ── ② 요청자의 권한으로만 ─────────────────────────────────────────────

describe('② ★ 요청자의 권한으로만 읽는다', () => {
  test('끊겨 빠진 행은 파일에 없다 — 소유자는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.ok((await stopInheriting(w.owner.ctx, w.rows['나'])).ok)
    assert.ok((await revokeAccess(w.owner.ctx, w.rows['나'], { type: 'user', id: w.member.userId })).ok)
    assert.deepEqual((await csvOf(w.member, w.viewId)).slice(1).map((l) => l.split(',')[0]), ['가', '다', '라'])
    assert.deepEqual((await csvOf(w.owner, w.viewId)).slice(1).map((l) => l.split(',')[0]), ['가', '나', '다', '라'])
  })

  test('"만들기만" 은 행을 하나도 받지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const maker = await joinAs(w.ws, await createUser('제출자'), 'member')
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: maker.userId }, 'create')).ok)
    const r = await exportViewCsv(maker.ctx, w.viewId)
    if (r.ok) assert.equal(r.value.rowCount, 0, '열렸더라도 행은 없다')
    assert.ok(!(r.ok && r.value.csv.includes('가')), '남의 행이 새지 않는다')
  })

  test('볼 수 없는 relation 대상은 이름이 아니라 개수만 — 볼 수 있는 것은 이름', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const open = unwrap(await createDatabase(w.owner.ctx, { name: unique('열린 표'), privateTop: true }))
    const secret = unwrap(await createDatabase(w.owner.ctx, { name: unique('비밀 표'), privateTop: true }))
    assert.ok((await grantAccess(w.owner.ctx, open.id, { type: 'user', id: w.member.userId }, 'view')).ok)
    const titleOf = async (ds: string) => unwrap(await getSchema(w.owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
    const openRow = unwrap(await createRow(w.owner.ctx, open.dataSourceId, { cells: [{ propertyId: await titleOf(open.dataSourceId), value: title('열린 행') }] })).id
    const secretRow = unwrap(await createRow(w.owner.ctx, secret.dataSourceId, { cells: [{ propertyId: await titleOf(secret.dataSourceId), value: title('비밀 행') }] })).id
    const openRel = unwrap(await addRelationProperty(w.owner.ctx, w.ds, { name: '열린 연결', targetDataSourceId: open.dataSourceId })).propertyId
    const secretRel = unwrap(await addRelationProperty(w.owner.ctx, w.ds, { name: '비밀 연결', targetDataSourceId: secret.dataSourceId })).propertyId
    unwrap(await linkRows(w.owner.ctx, w.rows['가'], openRel, { add: [openRow] }))
    unwrap(await linkRows(w.owner.ctx, w.rows['가'], secretRel, { add: [secretRow] }))

    const member = (await csvOf(w.member, w.viewId)).join('\n')
    assert.ok(member.includes('열린 행'), '볼 수 있는 대상은 이름이다')
    assert.ok(!member.includes('비밀 행'), '★ 볼 수 없는 대상의 이름은 파일에 없다')
    assert.ok(member.includes('(볼 수 없는 항목 1개)'))
    assert.ok((await csvOf(w.owner, w.viewId)).join('\n').includes('비밀 행'), '소유자는 이름을 본다')
  })
})

// ── ③ 정책 · 종류 ────────────────────────────────────────────────────

describe('③ 정책 · 내보낼 수 없는 뷰', () => {
  test('allow_export 를 끄면 멤버는 export_disabled · 소유자는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await withTransaction((tx) => writeExportPolicyIn(tx, w.ws, false))
    assert.deepEqual(await exportViewCsv(w.member.ctx, w.viewId), { ok: false, reason: 'export_disabled' })
    assert.ok((await exportViewCsv(w.owner.ctx, w.viewId)).ok)
    await withTransaction((tx) => writeExportPolicyIn(tx, w.ws, true))
    assert.ok((await exportViewCsv(w.member.ctx, w.viewId)).ok, '다시 켜면 돌아온다')
  })

  test('폼 · 차트 · 대시보드는 not_exportable · 없는 뷰는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(w.owner.ctx, w.db.id)).viewId
    const chart = unwrap(await createView(w.owner.ctx, w.db.id, { type: 'chart' })).id
    const dashboard = unwrap(await createView(w.owner.ctx, w.db.id, { type: 'dashboard' })).id
    for (const viewId of [form, chart, dashboard]) {
      assert.deepEqual(await exportViewCsv(w.owner.ctx, viewId), { ok: false, reason: 'not_exportable' }, viewId)
    }
    assert.deepEqual(await exportViewCsv(w.owner.ctx, '00000000-0000-4000-8000-000000000000'), { ok: false, reason: 'not_found' })
  })
})

// ── ④ 상한 ───────────────────────────────────────────────────────────

describe('④ 상한', () => {
  test('넘으면 too_large(잘린 파일은 없다) · 딱 맞으면 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.deepEqual(await exportViewCsv(w.owner.ctx, w.viewId, { maxRows: 3 }), { ok: false, reason: 'too_large' })
    const exact = await exportViewCsv(w.owner.ctx, w.viewId, { maxRows: 4 })
    assert.ok(exact.ok && exact.value.rowCount === 4)
    assert.equal(MAX_VIEW_EXPORT_ROWS, 10_000)
  })

  test('페이지(100행)를 넘겨도 한 번씩 · 빠짐없이 — keyset 커서를 돈다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (let i = 0; i < 120; i += 1) {
      unwrap(await createRow(w.owner.ctx, w.ds, { cells: [{ propertyId: w.titleId, value: title(`행${i}`) }, { propertyId: w.score, value: num(100 + i) }] }))
    }
    unwrap(await updateView(w.owner.ctx, w.viewId, { sorts: [{ property_id: w.score, direction: 'asc' }] }))
    const lines = await csvOf(w.owner, w.viewId)
    const names = lines.slice(1).map((l) => l.split(',')[0])
    assert.equal(names.length, 124)
    assert.equal(new Set(names).size, 124, '중복이 없다')
    assert.deepEqual(names.slice(0, 4), ['라', '가', '나', '다'])
    assert.equal(names[123], '행119')
  })
})

// ── ⑤ 하위 항목 · 캘린더 · 감사 ───────────────────────────────────────

describe('⑤ 하위 항목 · 캘린더 · 감사', () => {
  test('하위 항목 뷰 — 부모와 자식을 모두 한 번씩 · 상위 항목 열은 보이는 속성이면 담긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const pair = unwrap(await enableSubItems(w.owner.ctx, w.ds))
    const parent = w.rows['가']
    await createSubItem(w.owner.ctx, w.ds, parent, {})
    await createSubItem(w.owner.ctx, w.ds, parent, {})
    const lines = await csvOf(w.owner, w.viewId)
    assert.equal(lines.length, 1 + 4 + 2, '원래 4행 + 하위 2행 — 모두 한 번씩')
    const header = lines[0].split(',')
    const parentName = unwrap(await getSchema(w.owner.ctx, w.ds)).properties.find((p) => p.id === pair.parentPropertyId)!.name
    assert.ok(header.includes(parentName), '상위 항목 열이 보이는 속성이라 담긴다')
    const at = header.indexOf(parentName)
    assert.equal(lines.slice(1).filter((l) => l.split(',')[at] === '가').length, 2, '자식의 상위 항목 칸이 부모의 이름이다')
  })

  test('하위 항목의 표시 범위는 화면을 따른다 — 부모만 · 하위만 · 부모만 그리는 갤러리는 최상위만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await enableSubItems(w.owner.ctx, w.ds))
    const parent = w.rows['가']
    await createSubItem(w.owner.ctx, w.ds, parent, {})
    await createSubItem(w.owner.ctx, w.ds, parent, {})
    unwrap(await updateView(w.owner.ctx, w.viewId, { subItemFilterScope: 'parents' }))
    assert.equal((await csvOf(w.owner, w.viewId)).length, 1 + 4, '부모만 — 최상위 4행')
    unwrap(await updateView(w.owner.ctx, w.viewId, { subItemFilterScope: 'sub_items' }))
    assert.equal((await csvOf(w.owner, w.viewId)).length, 1 + 2, '하위만 — 하위 2행')
    const gallery = unwrap(await createView(w.owner.ctx, w.db.id, { type: 'gallery' })).id
    assert.equal((await csvOf(w.owner, gallery)).length, 1 + 4, '갤러리는 부모만 그린다 — 최상위 4행')
  })

  test('캘린더 뷰 — 달 · 구간 밖의 행도 필터만 통과하면 담긴다(날짜 없는 행도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (const [name, d] of [['옛날', '2001-01-05'], ['먼 미래', '2099-12-31']] as const) {
      unwrap(await createRow(w.owner.ctx, w.ds, { cells: [{ propertyId: w.titleId, value: title(name) }, { propertyId: w.due, value: day(d) }] }))
    }
    unwrap(await createRow(w.owner.ctx, w.ds, { cells: [{ propertyId: w.titleId, value: title('날짜 없음') }] }))
    const calendar = unwrap(await createView(w.owner.ctx, w.db.id, { type: 'calendar' })).id
    const names = (await csvOf(w.owner, calendar)).slice(1).map((l) => l.split(',')[0])
    for (const name of ['가', '나', '다', '라', '옛날', '먼 미래', '날짜 없음']) assert.ok(names.includes(name), name)
    assert.equal(names.length, 7)
  })

  test('감사 로그 — workspace.exported · 범위 view', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.ok((await exportViewCsv(w.member.ctx, w.viewId)).ok)
    const events = await query<{ target_type: string; target_id: string; metadata: { scope: string; viewId: string; rows: number } }>(
      `SELECT target_type, target_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported'`,
      [w.ws],
    )
    assert.equal(events.length, 1)
    assert.equal(events[0].metadata.scope, 'view')
    assert.equal(events[0].metadata.viewId, w.viewId)
    assert.equal(events[0].metadata.rows, 4)
    assert.equal(events[0].target_id, w.db.id)
  })

  test('거부된 내보내기는 감사 로그를 남기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await withTransaction((tx) => writeExportPolicyIn(tx, w.ws, false))
    assert.equal((await exportViewCsv(w.member.ctx, w.viewId)).ok, false)
    const events = await query<{ id: string }>(`SELECT id FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported'`, [w.ws])
    assert.equal(events.length, 0)
  })
})
