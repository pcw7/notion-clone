/**
 * 버튼의 "페이지 · 주소 열기" (BO-1 · F-08-07, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.10 [보강 BO-1]).
 *
 *   ① 저장 — 고른 페이지는 저장하는 사람이 볼 수 있는 살아 있는 페이지 · 데이터베이스(볼 수 없음 · 휴지통 · 다른 워크스페이스 · 없는 id 는 같은
 *      `unknown_page`) · DB automation 은 `unsupported_action`
 *   ② 누르기 — 누른 사람이 지금 볼 수 있어야(아니면 그 단계만 건너뛴다) · "방금 만든 페이지"는 앞의 행 추가가 만든 것(건너뛰었으면 `no_created_page`)
 *   ③ 실행 기록에 주소가 남지 않는다 · 같은 키의 두 번째 답에도 없다
 *   ④ 복제 — 함께 복제된 페이지(서브트리 · 데이터베이스의 행)는 사본으로, 바깥은 그대로
 *
 * 반사실: ② 의 다시 묻기를 빼면 "못 보게 된 페이지"가, 기록에서 주소를 빼지 않으면 ③ 이, 지도로 옮기지 않으면 ④ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { trashPage } from '../block/trash.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { duplicatePage } from '../block/duplicate.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { addProperty } from '../database/property.ts'
import { createRow } from '../database/row.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { asBlockId } from '../ids.ts'
import { pressButtonBlock, readButtonBlock, setButtonBlockActions } from './button-block.ts'
import { pressButton, readButtonActions, setButtonActions } from './button-property.ts'
import { createDbAutomation } from './db-automation.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

let skipReason = ''
let fx: Fixture
let editor: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  editor = await joinAs(fx.workspaceId, await createUser('누르는 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${JSON.stringify(r)}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

const URL_OK = 'http://127.0.0.1:65000/go?token=s3cret'
const open = (target: Record<string, unknown>) => ({ type: 'open_page_or_url', config: { v: 1, target } })
const openPage = (pageId: string) => open({ kind: 'page', pageId })
const addRow = (dataSourceId: string) => ({ type: 'add_page_to', config: { v: 1, dataSourceId, cells: [] } })
const button = (): EditorBlock => ({ id: randomUUID(), type: 'button' as EditorBlock['type'], title: [], properties: { label: '열기' }, format: {}, children: [] })

/** 버튼 블록이 든 페이지 — 편집자(`editor`)도 워크스페이스 기본으로 고칠 수 있다. */
async function host() {
  const pageId = (await createPage(fx.owner.ctx, { title: titleFromPlainText('버튼 페이지') })).id
  const b = button()
  assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [b] })).ok)
  return { pageId, blockId: b.id }
}

/** 소유자만 보는 것으로 바꾼다. */
async function hide(nodeId: string) {
  assert.equal((await stopInheriting(fx.owner.ctx, asBlockId(nodeId))).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, asBlockId(nodeId), { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  await revokeAccess(fx.owner.ctx, asBlockId(nodeId), { type: 'workspace_everyone' })
}

const newPage = async (title: string) => (await createPage(fx.owner.ctx, { title: titleFromPlainText(title) })).id
const unknown = { ok: false, reason: 'invalid_action', problem: 'unknown_page', index: 0 }

describe('① 저장', () => {
  test('★ 볼 수 있는 페이지 · 데이터베이스만 — 볼 수 없음 · 휴지통 · 다른 워크스페이스 · 없는 id 는 같은 답', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host()
    const secret = await newPage('비밀')
    await hide(secret)
    const gone = await newPage('버린 것')
    await trashPage(fx.owner.ctx, asBlockId(gone))
    const other = await makeFixture()
    const elsewhere = (await createPage(other.owner.ctx, { title: titleFromPlainText('남의 것') })).id
    for (const target of [secret, gone, elsewhere, randomUUID()]) {
      assert.deepEqual(await setButtonBlockActions(editor.ctx, pageId, blockId, [openPage(target)]), unknown, target)
    }
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '여는 표' }))
    const saved = unwrap(await setButtonBlockActions(editor.ctx, pageId, blockId, [openPage(db.id)]))
    assert.deepEqual(saved.actions, [{ type: 'open_page_or_url', config: { v: 1, target: { kind: 'page', pageId: db.id } } }])
    assert.deepEqual(unwrap(await readButtonBlock(editor.ctx, pageId, blockId)).actions, saved.actions)
  })

  test('★ DB automation 은 받지 않는다 — 여는 화면이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '자동화 표' }))
    const made = await createDbAutomation(fx.owner.ctx, db.dataSourceId, {
      name: '열기',
      triggers: [{ type: 'page_added' }],
      actions: [open({ kind: 'url', url: URL_OK })],
    })
    assert.deepEqual(made, { ok: false, reason: 'invalid_action', problem: 'unsupported_action', index: 0 })
  })

  test('★ 버튼 속성 — "방금 만든 페이지"는 앞에 행 추가가 있어야 · 둘은 안 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '버튼 표' }))
    const prop = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '열기', type: 'button' })).properties.find((p) => p.name === '열기')!.id
    const set = (actions: unknown[]) => setButtonActions(fx.owner.ctx, db.dataSourceId, prop, actions)
    assert.deepEqual(await set([open({ kind: 'created' }), addRow(db.dataSourceId)]), { ok: false, reason: 'invalid_action', problem: 'no_created_page', index: 0 })
    assert.deepEqual(await set([open({ kind: 'url', url: URL_OK }), open({ kind: 'url', url: URL_OK })]), {
      ok: false,
      reason: 'invalid_action',
      problem: 'too_many_opens',
      index: 1,
    })
    assert.ok((await set([addRow(db.dataSourceId), open({ kind: 'created' })])).ok)
    assert.equal(unwrap(await readButtonActions(fx.owner.ctx, db.dataSourceId, prop)).actions.length, 2)
  })
})

describe('② 누르기', () => {
  const stepOf = (r: Awaited<ReturnType<typeof pressButtonBlock>>, index = 0) => unwrap(r).steps[index]

  test('★ 저장한 뒤 누르는 사람이 볼 수 없게 되면 · 휴지통에 가면 그 단계를 건너뛴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host()
    const secret = await newPage('나중에 비밀')
    const gone = await newPage('나중에 버린 것')
    for (const target of [secret, gone]) {
      unwrap(await setButtonBlockActions(editor.ctx, pageId, blockId, [openPage(target)]))
      assert.deepEqual(stepOf(await pressButtonBlock(editor.ctx, pageId, blockId, randomUUID())).open, { kind: 'page', pageId: target })
      if (target === secret) await hide(secret)
      else await trashPage(fx.owner.ctx, asBlockId(gone))
      const after = unwrap(await pressButtonBlock(editor.ctx, pageId, blockId, randomUUID()))
      assert.equal(after.status, 'partial')
      assert.deepEqual(after.steps, [{ index: 0, type: 'open_page_or_url', status: 'skipped', reason: 'not_found' }])
    }
  })

  test('★ "방금 만든 페이지" — 앞의 행 추가가 만든 것 · 건너뛰었으면 no_created_page', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host()
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '회의록' }))
    unwrap(await setButtonBlockActions(editor.ctx, pageId, blockId, [addRow(db.dataSourceId), open({ kind: 'created' })]))
    const made = unwrap(await pressButtonBlock(editor.ctx, pageId, blockId, randomUUID()))
    assert.equal(made.status, 'success')
    assert.deepEqual(made.steps[1].open, { kind: 'page', pageId: made.steps[0].pageId })
    await hide(db.id)
    const skipped = unwrap(await pressButtonBlock(editor.ctx, pageId, blockId, randomUUID()))
    assert.deepEqual(
      skipped.steps.map((s) => [s.status, s.reason]),
      [
        ['skipped', 'not_found'],
        ['skipped', 'no_created_page'],
      ],
    )
  })

  test('★ 데이터베이스를 열면 database 표시 · 주소는 답에만 — 실행 기록과 두 번째 답에는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host()
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '전체 페이지' }))
    unwrap(await setButtonBlockActions(editor.ctx, pageId, blockId, [openPage(db.id)]))
    assert.deepEqual(stepOf(await pressButtonBlock(editor.ctx, pageId, blockId, randomUUID())).open, { kind: 'page', pageId: db.id, database: true })

    unwrap(await setButtonBlockActions(editor.ctx, pageId, blockId, [open({ kind: 'url', url: URL_OK })]))
    const key = randomUUID()
    const first = unwrap(await pressButtonBlock(editor.ctx, pageId, blockId, key))
    assert.deepEqual(first.steps[0].open, { kind: 'url', url: URL_OK })
    const [run] = await query<{ steps: string }>(`SELECT steps::text AS steps FROM automation_run WHERE id = $1`, [first.runId])
    assert.ok(!run.steps.includes('s3cret') && run.steps.includes('"url"'), run.steps)
    const again = unwrap(await pressButtonBlock(editor.ctx, pageId, blockId, key))
    assert.equal(again.duplicate, true)
    assert.deepEqual(again.steps[0].open, { kind: 'url' })
  })
})

describe('④ 복제', () => {
  test('★ 페이지 복제 — 자신 · 하위를 여는 버튼은 사본을, 바깥은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const root = await newPage('원본')
    const outside = await newPage('바깥')
    const own = button()
    const out = button()
    assert.ok((await savePageBody(fx.owner.ctx, root, { blocks: [own, out] })).ok)
    unwrap(await setButtonBlockActions(fx.owner.ctx, root, own.id, [openPage(root)]))
    unwrap(await setButtonBlockActions(fx.owner.ctx, root, out.id, [openPage(outside)]))
    const copy = (await duplicatePage(fx.owner.ctx, asBlockId(root))).page
    const targets = await query<{ target: string }>(
      `SELECT x.config -> 'target' ->> 'pageId' AS target FROM automation_action x
         JOIN automation a ON a.id = x.automation_id JOIN block b ON b.id = a.host_page_id
        WHERE b.parent_id = $1 ORDER BY b.order_key`,
      [copy.id],
    )
    assert.deepEqual(targets.map((r) => r.target), [copy.id, outside])
  })

  test('★ 데이터베이스 복제(내용과 함께) — 그 표의 행을 여는 버튼은 사본의 행을 연다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '원본 표' }))
    const prop = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '열기', type: 'button' })).properties.find((p) => p.name === '열기')!.id
    const row = unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {}))
    unwrap(await setButtonActions(fx.owner.ctx, db.dataSourceId, prop, [openPage(row.id)]))
    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, db.id, { content: true }))
    const [found] = await query<{ target: string; parent: string }>(
      `SELECT x.config -> 'target' ->> 'pageId' AS target, t.parent_id AS parent
         FROM data_source ds JOIN property p ON p.data_source_id = ds.id AND p.type = 'button'
         JOIN automation a ON a.host_property_id = p.id JOIN automation_action x ON x.automation_id = a.id
         JOIN block t ON t.id = (x.config -> 'target' ->> 'pageId')::uuid
        WHERE ds.owner_database_id = $1`,
      [copied.id],
    )
    assert.notEqual(found.target, row.id)
    const [source] = await query<{ id: string }>(`SELECT id FROM data_source WHERE owner_database_id = $1`, [copied.id])
    assert.equal(found.parent, source.id)
    assert.ok((await pressButton(fx.owner.ctx, found.target, (await query<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'button'`, [source.id]))[0].id, randomUUID())).ok)
  })
})
