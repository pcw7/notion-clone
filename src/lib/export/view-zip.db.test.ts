/**
 * ZIP 내보내기에서 뷰를 고른다 — F-04-26 · VE-2 (DB)
 *
 * 이 파일이 지키는 것(정본 §3.6 [보강 VE-0] ⑧).
 *
 *   ① ★ 뷰를 고르면 루트 CSV = 그 뷰의 열 · 행이고 **행 Markdown 도 그 행만** 있다(ZIP 항목 목록으로) · "모든 행"(뷰 없음)은 백업 그대로
 *   ② 기본 뷰 = 첫 탭 · 폼 · 차트 · 대시보드는 `not_exportable`
 *   ③ 뷰 id 의 검증 — 다른 데이터베이스의 뷰 · 볼 수 없는 데이터베이스의 뷰 · 빈 id · 워크스페이스 범위는 `not_found`
 *   ④ 중첩 데이터베이스(행 페이지 안의 인라인)는 백업 그대로(모든 행)
 *   ⑤ 요약 = 내려받기 — 같은 준비라 세는 것이 같고, 상한(뷰 행 수)은 `too_large` · 정책이 끄면 멤버는 막힌다 · 감사에 뷰가 남는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { grantAccess } from '../permissions/acl.ts'
import type { CellValue } from '../database/property-types.ts'
import { createDatabase, createInlineDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import { createFormView } from '../database/form.ts'
import { createView, updateView } from '../database/view.ts'
import { listViews } from '../database/view-read.ts'
import { setViewColumn } from '../database/view-column-settings.ts'
import { prepareExport, recordExport, type PrepareResult, type PreparedExport } from './download.ts'
import { exportSummaryJson } from './http.ts'
import type { ExportEntry } from './plan.ts'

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

/** 이름(제목) · 점수 · 메모. 행: 가 10 · 나 20 · 다 30 · 라 5. 소유자 · 멤버(이 표를 보기만). */
async function world() {
  const ws = await createBareWorkspace('뷰 ZIP')
  const owner = await joinAs(ws, await createUser('대표'), 'owner')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  const name = unique('할 일')
  const db = unwrap(await createDatabase(owner.ctx, { name, privateTop: true }))
  const ds = db.dataSourceId
  unwrap(await addProperty(owner.ctx, ds, { name: '점수', type: 'number' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  const schema = unwrap(await getSchema(owner.ctx, ds))
  const id = (n: string) => schema.properties.find((p) => p.name === n)!.id
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  const [score, memo] = [id('점수'), id('메모')]
  const rows: Record<string, string> = {}
  for (const [rowName, n] of [['가', 10], ['나', 20], ['다', 30], ['라', 5]] as const) {
    rows[rowName] = unwrap(
      await createRow(owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: title(rowName) },
          { propertyId: score, value: num(n) },
          { propertyId: memo, value: text(`${rowName}의 메모`) },
        ],
      }),
    ).id
  }
  assert.ok((await grantAccess(owner.ctx, db.id, { type: 'user', id: member.userId }, 'view')).ok)
  // 점수 > 8 · 내림차순 · 메모 숨김 — 라(5)는 걸러진다
  const filtered = unwrap(await createView(owner.ctx, db.id, { name: '높은 점수' }))
  unwrap(
    await updateView(owner.ctx, filtered.id, {
      filter: { property_id: score, operator: 'greater_than', value: 8 },
      sorts: [{ property_id: score, direction: 'desc' }],
    }),
  )
  unwrap(await setViewColumn(owner.ctx, filtered.id, memo, { visible: false }))
  return { ws, owner, member, db, name, ds, defaultViewId: db.defaultViewId, filteredId: filtered.id, titleId, score, memo, rows }
}

function ready(result: PrepareResult): PreparedExport {
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

const pathsOf = (p: PreparedExport): string[] => p.plan.entries.map((e) => e.path)
const textOf = (p: PreparedExport, path: string): string => {
  const entry = p.plan.entries.find((e): e is Extract<ExportEntry, { kind: 'text' }> => e.kind === 'text' && e.path === path)
  assert.ok(entry !== undefined, `항목이 없다: ${path} — ${JSON.stringify(pathsOf(p))}`)
  return entry.text
}
/** `<표>/<행>.md` 만 — 행 Markdown 의 이름들. */
const rowFiles = (p: PreparedExport, name: string): string[] =>
  pathsOf(p).filter((path) => path.startsWith(`${name}/`) && path.endsWith('.md') && path.split('/').length === 2).map((path) => path.slice(name.length + 1, -3)).sort()

const exportRoot = (w: { db: { id: string } }) => ({ kind: 'page', rootId: w.db.id }) as const

// ── ① 뷰를 고르면 ─────────────────────────────────────────────────────

describe('① ★ 뷰를 고르면 루트 CSV · 행 Markdown 이 그 뷰의 것이다', () => {
  test('필터 · 정렬 · 숨긴 열이 CSV 에 · Markdown 은 그 행만(걸러진 행은 파일이 없다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const p = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.filteredId }))

    const csv = textOf(p, `${w.name}.csv`).replace('﻿', '').trim().split('\r\n')
    assert.ok(csv[0].includes('점수'), '보이는 열은 있다')
    assert.ok(!csv[0].includes('메모'), '뷰가 숨긴 열은 CSV 에 없다')
    assert.deepEqual(csv.slice(1).map((l) => l.split(',')[0]), ['다', '나', '가'], '점수 > 8 만 · 점수 내림차순')
    assert.deepEqual(rowFiles(p, w.name), ['가', '나', '다'], '★ 행 Markdown 도 CSV 의 행뿐 — 라는 파일이 없다')
    assert.ok(!textOf(p, `${w.name}/가.md`).includes('메모'), '숨긴 열은 행 Markdown 의 속성 줄에도 없다')
    assert.deepEqual(p.view, { id: w.filteredId, rows: 3 })
    assert.equal(p.plan.report.counts.rows, 3, '요약의 행 수가 뷰를 따른다')
    assert.deepEqual(exportSummaryJson(p).view, { id: w.filteredId, rows: 3 })
  })

  test('"모든 행"(뷰 없음)은 백업 그대로 — 4행 · 모든 열 · 요약에 view 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const p = ready(await prepareExport(w.owner.ctx, exportRoot(w)))
    assert.deepEqual(rowFiles(p, w.name), ['가', '나', '다', '라'])
    assert.ok(textOf(p, `${w.name}.csv`).includes('메모'), '백업은 뷰가 숨긴 열도 담는다')
    assert.equal(p.plan.report.counts.rows, 4)
    assert.equal(p.view, undefined)
    assert.equal(exportSummaryJson(p).view, undefined)
  })

  test('요약 = 내려받기 — 같은 준비라 세는 것이 같다(항목 수 · 행 수)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const a = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.filteredId }))
    const b = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.filteredId }))
    assert.deepEqual(a.plan.report.counts, b.plan.report.counts)
    assert.equal(a.plan.report.counts.rows, rowFiles(a, w.name).length, '센 행 = 실제 행 파일')
    assert.equal(a.estimate.entries, a.plan.entries.length + 1)
  })
})

// ── ② 기본 뷰 · 내보낼 수 없는 뷰 ─────────────────────────────────────

describe('② 기본 뷰 · 내보낼 수 없는 뷰', () => {
  test('기본 뷰 = 첫 탭 — 필터 없는 첫 뷰는 4행 · 둘째 탭(필터)을 고르면 3행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const tabs = unwrap(await listViews(w.owner.ctx, w.db.id))
    assert.equal(tabs[0].id, w.defaultViewId, '첫 탭 = 데이터베이스를 만들 때의 뷰')
    const first = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: tabs[0].id }))
    assert.deepEqual(rowFiles(first, w.name), ['가', '나', '다', '라'])
    assert.ok(textOf(first, `${w.name}.csv`).includes('메모'), '기본 뷰는 메모 열이 보인다')
    const second = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: tabs[1].id }))
    assert.deepEqual(rowFiles(second, w.name), ['가', '나', '다'])
  })

  test('폼 뷰를 기본(첫 탭) · 지금 보는 뷰로 고르면 not_exportable', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(w.owner.ctx, w.db.id))
    const r = await prepareExport(w.owner.ctx, exportRoot(w), { viewId: form.viewId })
    assert.deepEqual(r, { ok: false, reason: 'not_exportable' })
  })
})

// ── ③ 뷰 id 의 검증 ───────────────────────────────────────────────────

describe('③ 뷰 id 는 루트 데이터베이스의 열 수 있는 뷰여야 한다', () => {
  test('다른 데이터베이스의 뷰 · 빈 id · 아닌 id · 워크스페이스 범위는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const other = unwrap(await createDatabase(w.owner.ctx, { name: unique('다른 표'), privateTop: true }))
    assert.deepEqual(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: other.defaultViewId }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: '' }), { ok: false, reason: 'not_found' }, '빈 view 는 백업으로 바뀌지 않는다')
    assert.deepEqual(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: 'abc' }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await prepareExport(w.owner.ctx, { kind: 'workspace' }, { viewId: w.defaultViewId }), { ok: false, reason: 'not_found' })
  })

  test('★ 요청자가 열 수 없는 뷰 — 멤버는 비공개 데이터베이스의 뷰 · 그 데이터베이스를 루트로 하는 요청 모두 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const secret = unwrap(await createDatabase(w.owner.ctx, { name: unique('비공개 표'), privateTop: true }))
    // 멤버가 볼 수 있는 표를 루트로, 볼 수 없는 표의 뷰를
    assert.deepEqual(await prepareExport(w.member.ctx, exportRoot(w), { viewId: secret.defaultViewId }), { ok: false, reason: 'not_found' })
    // 볼 수 없는 표를 루트로
    assert.deepEqual(await prepareExport(w.member.ctx, { kind: 'page', rootId: secret.id }, { viewId: secret.defaultViewId }), { ok: false, reason: 'not_found' })
    // 볼 수 있는 표의 뷰는 멤버도 된다
    assert.equal((await prepareExport(w.member.ctx, exportRoot(w), { viewId: w.filteredId })).ok, true)
  })

  test('보안 정책이 끄면 멤버는 막히고(뷰를 골라도) 소유자는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    await withTransaction((tx) => writeExportPolicyIn(tx, w.ws, false))
    assert.deepEqual(await prepareExport(w.member.ctx, exportRoot(w), { viewId: w.filteredId }), { ok: false, reason: 'policy_disabled' })
    assert.equal((await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.filteredId })).ok, true)
  })
})

// ── ④ 중첩 데이터베이스는 백업 ─────────────────────────────────────────

describe('④ 루트가 아닌 데이터베이스는 백업 그대로', () => {
  test('★ 행 페이지 안의 인라인 데이터베이스는 뷰와 상관없이 모든 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const nested = unwrap(await createInlineDatabase(w.owner.ctx, { parentPageId: w.rows['가'], name: '안쪽' }))
    const innerSchema = unwrap(await getSchema(w.owner.ctx, nested.dataSourceId))
    const innerTitle = innerSchema.properties.find((p) => p.type === 'title')!.id
    for (const n of ['안1', '안2']) unwrap(await createRow(w.owner.ctx, nested.dataSourceId, { cells: [{ propertyId: innerTitle, value: title(n) }] }))
    // 안쪽 표의 행을 걸러내는 뷰가 있어도 — 루트의 뷰만 따른다
    const p = ready(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.filteredId }))
    const innerCsv = pathsOf(p).find((path) => path.endsWith('안쪽.csv'))
    assert.ok(innerCsv !== undefined, JSON.stringify(pathsOf(p)))
    const csv = textOf(p, innerCsv)
    assert.ok(csv.includes('안1') && csv.includes('안2'), '중첩 표의 행은 모두 있다')
    assert.deepEqual(rowFiles(p, w.name), ['가', '나', '다'], '루트는 뷰를 따른다')
    assert.equal(p.view?.rows, 3, 'view.rows 는 루트 CSV 의 행 수(중첩 행을 세지 않는다)')
    assert.equal(p.plan.report.counts.rows, 5, 'counts.rows 는 중첩 표의 행까지 센다 — 루트 3 + 안쪽 2')
  })
})

// ── ⑤ 상한 · 감사 ─────────────────────────────────────────────────────

describe('⑤ 상한 · 감사', () => {
  test('뷰의 행이 상한을 넘으면 too_large · 딱 맞으면 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.deepEqual(await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.defaultViewId, maxViewRows: 3 }), { ok: false, reason: 'too_large' })
    assert.equal((await prepareExport(w.owner.ctx, exportRoot(w), { viewId: w.defaultViewId, maxViewRows: 4 })).ok, true)
  })

  test('감사 로그 — workspace.exported · 대상은 그 데이터베이스 · 뷰 id · 행 수. 뷰를 안 고르면 전과 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const p = ready(await prepareExport(w.member.ctx, exportRoot(w), { viewId: w.filteredId }))
    await recordExport(w.member.ctx, exportRoot(w), p.view)
    await recordExport(w.member.ctx, exportRoot(w))
    const events = await query<{ target_id: string; metadata: { scope: string; viewId?: string; rows?: number } }>(
      `SELECT target_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.exported' ORDER BY occurred_at, id`,
      [w.ws],
    )
    assert.equal(events.length, 2)
    const withView = events.find((e) => e.metadata.viewId !== undefined)
    assert.deepEqual(withView?.metadata, { scope: 'page', viewId: w.filteredId, rows: 3 })
    assert.equal(withView?.target_id, w.db.id)
    assert.deepEqual(events.find((e) => e.metadata.viewId === undefined)?.metadata, { scope: 'page' })
  })
})
