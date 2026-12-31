/**
 * TR-2 — 행을 버려도 그 행의 하위 페이지는 살아 있었다 (DB 필요)
 *
 * 결함: `trashRow` 는 행 하나만 `trashed` 로 바꿨다("DB 행에는 자손이 없다"는 옛 전제). 그런데 행은 `type='page'` 블록이라 본문에
 * 하위 페이지(그 아래 데이터베이스 · 그 행들까지)를 가질 수 있다. 하위 페이지는 `live` 로 남아 검색 · 링크로 열렸고, 행이 영구 삭제되면 고아였다.
 *
 * 이 파일이 지키는 것.
 *
 *   ⓐ 행 R 을 버리면 하위 페이지 C · C 의 자식 · C 안 인라인 데이터베이스의 행이 `trashed`(`trash_root_id = R`) · 휴지통 목록에는 R 한 줄
 *   ⓑ C 를 먼저 따로 버린 뒤 R 을 버리면 C 는 제 루트 그대로(B3)
 *   ⓒ R 을 되살리면 C 가 돌아온다 · ⓑ 의 C 는 돌아오지 않는다
 *   ⓓ R 을 버리고 소스를 버린 뒤 소스를 비우면 R · C 모두 `purged` (TR-1)
 *
 * 반사실: `trashRow` 를 옛 한 줄 UPDATE 로 되돌리면 ⓐ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { restorePage, trashPage } from './trash.ts'
import { listTrash } from '../testing/list-trash.ts'
import { createDatabase, createInlineDatabase } from '../database/database.ts'
import { createRow, trashRow } from '../database/row.ts'
import { addDataSource, purgeDataSource, trashDataSource } from '../database/data-source.ts'
import { createTemplate, deleteTemplate } from '../database/template.ts'
import { asBlockId } from '../ids.ts'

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

const states = async (ids: readonly string[]) => {
  const rows = await query<{ id: string; lifecycle: string }>(
    `SELECT id, lifecycle::text AS lifecycle FROM block WHERE id = ANY($1::uuid[])`,
    [ids],
  )
  return ids.map((id) => rows.find((r) => r.id === id)?.lifecycle)
}

const rootsOf = async (ids: readonly string[]) => {
  const rows = await query<{ id: string; trash_root_id: string | null }>(
    `SELECT id, trash_root_id FROM block WHERE id = ANY($1::uuid[])`,
    [ids],
  )
  return ids.map((id) => rows.find((r) => r.id === id)?.trash_root_id ?? null)
}

/** 소스 하나인 표의 행 R — 그 본문 아래 하위 페이지 C · C 의 자식 G · C 안 인라인 데이터베이스와 그 행 IR. */
const seeded = async (name: string) => {
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const row = unwrap(await createRow(fx.owner.ctx, db.dataSourceId)).id
  const child = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(row), title: titleFromPlainText('C') })).id
  const grand = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(child), title: titleFromPlainText('G') })).id
  const inline = unwrap(await createInlineDatabase(fx.owner.ctx, { parentPageId: child, name: '안쪽' }))
  const innerRow = unwrap(await createRow(fx.owner.ctx, inline.dataSourceId)).id
  return { db, row, child, grand, inlineDb: inline.id, innerRow }
}

describe('TR-2 행을 버리면 그 행의 하위 페이지도 함께', () => {
  test('★ ⓐ R 을 버리면 C · G · 안쪽 행이 trashed(trash_root_id = R) · 휴지통 목록에는 R 한 줄', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-2 ⓐ')
    unwrap(await trashRow(fx.owner.ctx, s.row))
    assert.deepEqual(await states([s.row, s.child, s.grand, s.innerRow]), ['trashed', 'trashed', 'trashed', 'trashed'])
    assert.deepEqual(await rootsOf([s.row, s.child, s.grand, s.innerRow]), [s.row, s.row, s.row, s.row])

    const listed = (await listTrash(fx.owner.ctx)).map((e) => e.id)
    assert.ok(listed.includes(s.row), '루트 R 은 목록에 있다')
    for (const id of [s.child, s.grand, s.innerRow]) assert.ok(!listed.includes(id), `하위(${id})는 목록에 없다`)
  })

  test('★ ⓑ C 를 먼저 따로 버린 뒤 R 을 버리면 C 는 제 루트 그대로(B3) · ⓒ R 을 되살리면 C 가 돌아오고 ⓑ 의 C 는 안 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-2 ⓑⓒ')
    const other = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(s.row), title: titleFromPlainText('따로') })).id
    await trashPage(fx.owner.ctx, asBlockId(other))
    unwrap(await trashRow(fx.owner.ctx, s.row))
    assert.deepEqual(await rootsOf([other]), [other], '먼저 따로 버린 자손은 제 루트')
    assert.deepEqual(await rootsOf([s.child, s.grand]), [s.row, s.row])

    await restorePage(fx.owner.ctx, asBlockId(s.row))
    assert.deepEqual(await states([s.row, s.child, s.grand, s.innerRow]), ['live', 'live', 'live', 'live'])
    assert.deepEqual(await states([other]), ['trashed'], 'ⓑ 의 C 는 돌아오지 않는다')
  })

  test('★ ⓔ 템플릿 행을 지워도 그 하위 페이지가 함께 trashed(deleteTemplate 도 같은 길)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-2 ⓔ')
    const tpl = unwrap(await createTemplate(fx.owner.ctx, s.db.dataSourceId, { title: '틀' })).id
    const child = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(tpl), title: titleFromPlainText('틀 하위') })).id
    unwrap(await deleteTemplate(fx.owner.ctx, tpl))
    assert.deepEqual(await states([tpl, child]), ['trashed', 'trashed'])
    assert.deepEqual(await rootsOf([tpl, child]), [tpl, tpl])
  })

  test('★ ⓓ R 을 버리고 소스를 버린 뒤 소스를 비우면 R · C 모두 purged', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await seeded('TR-2 ⓓ')
    // 마지막 소스는 못 버린다 — 둘째 소스에 행을 둔다
    const source = unwrap(await addDataSource(fx.owner.ctx, s.db.id, { name: '둘째' })).dataSource.id
    const row = unwrap(await createRow(fx.owner.ctx, source)).id
    const child = (await createPage(fx.owner.ctx, { parentPageId: asBlockId(row), title: titleFromPlainText('C') })).id
    unwrap(await trashRow(fx.owner.ctx, row))
    unwrap(await trashDataSource(fx.owner.ctx, source))
    unwrap(await purgeDataSource(fx.owner.ctx, source))
    assert.deepEqual(await states([row, child]), ['purged', 'purged'])
    assert.deepEqual(await states([s.row, s.child]), ['live', 'live'], '다른 소스는 그대로')
  })
})
