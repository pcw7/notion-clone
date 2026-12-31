/**
 * 버튼의 "실행 전에 묻기" (CQ-1 · F-08-07, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.10 [보강 CQ-1]).
 *
 *   ① 묻기 — 확인 없이 누르면 실행하지 않는다(행도 · 실행 기록도 없다) · token 을 실으면 실행하고 확인 단계는 성공
 *   ② 물음이 바뀌면 옛 token 은 새 물음을 받는다 · 같은 멱등 키로 실행했으면 묻지 않고 처음 결과
 *   ③ 꺼진 버튼 · 권한 없음 · 잠김은 묻기 전에 답한다
 *   ④ 저장 — DB automation 은 받지 않는다 · 둘 · 맨 앞 아님
 *   ⑤ 복제 — 설정이 그대로 옮겨진다(사본도 묻는다)
 *
 * 반사실: `confirmationAsk` 를 빼면 ① 이, 같은 키를 보지 않으면 ② 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { duplicatePage } from '../block/duplicate.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { addProperty } from '../database/property.ts'
import { createRow } from '../database/row.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { asBlockId } from '../ids.ts'
import { pressButtonBlock, readButtonBlock, setButtonBlockActions, setButtonBlockEnabled } from './button-block.ts'
import { pressButton, readButtonActions, setButtonActions, setButtonEnabled } from './button-property.ts'
import { createDbAutomation } from './db-automation.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

let skipReason = ''
let fx: Fixture
let viewer: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  viewer = await joinAs(fx.workspaceId, await createUser('보기만 하는 사람'), 'member')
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

/** 눌렀을 때 받은 물음 — 실행하지 않았다는 답이어야 한다. */
const askOf = (r: Awaited<ReturnType<typeof pressButtonBlock>>) => {
  assert.equal(r.ok, false, `실행됐다: ${JSON.stringify(r)}`)
  if (r.ok) throw new Error('unreachable')
  assert.equal(r.reason, 'needs_confirmation')
  return r.confirm!
}

const confirm = (text: string, labels: Record<string, unknown> = {}) => ({ type: 'show_confirmation', config: { v: 1, text, ...labels } })
const addRow = (dataSourceId: string) => ({ type: 'add_page_to', config: { v: 1, dataSourceId, cells: [] } })
const button = (): EditorBlock => ({ id: randomUUID(), type: 'button' as EditorBlock['type'], title: [], properties: { label: '보내기' }, format: {}, children: [] })

const count = async (table: 'rows' | 'runs', id: string) => {
  const sql = table === 'rows' ? `SELECT count(*)::int AS n FROM page WHERE data_source_id = $1` : `SELECT count(*)::int AS n FROM automation_run WHERE trigger_page_id = $1`
  return (await query<{ n: number }>(sql, [id]))[0].n
}

/** 버튼 블록이 든 페이지와, 그 버튼이 행을 더하는 표. */
async function host(text = '정말 보낼까요?') {
  const pageId = (await createPage(fx.owner.ctx, { title: titleFromPlainText('묻는 버튼') })).id
  const b = button()
  assert.ok((await savePageBody(fx.owner.ctx, pageId, { blocks: [b] })).ok)
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: '받는 표' }))
  unwrap(await setButtonBlockActions(fx.owner.ctx, pageId, b.id, [confirm(text), addRow(db.dataSourceId)]))
  return { pageId, blockId: b.id, db }
}

describe('① 묻기', () => {
  test('★ 확인 없이 누르면 행도 실행 기록도 없다 · token 으로 실행하고 확인 단계는 성공', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId, db } = await host('정말\n보낼까요?')
    const key = randomUUID()
    const asked = askOf(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key))
    assert.deepEqual({ ...asked, token: '' }, { text: '정말\n보낼까요?', confirmLabel: '계속', cancelLabel: '취소', token: '' })
    assert.ok(asked.token.length > 20)
    assert.equal(await count('rows', db.dataSourceId), 0)
    assert.equal(await count('runs', pageId), 0)
    assert.deepEqual(askOf(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key, 'wrong')), asked)
    const run = unwrap(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key, asked.token))
    assert.equal(run.status, 'success')
    assert.deepEqual(run.steps.map((s) => [s.index, s.type, s.status]), [
      [0, 'show_confirmation', 'done'],
      [1, 'add_page_to', 'done'],
    ])
    assert.equal(await count('rows', db.dataSourceId), 1)
  })

  test('★ 버튼 속성도 같은 문 — 물은 뒤 확인하면 실행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '버튼 표' }))
    const prop = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '보내기', type: 'button' })).properties.find((p) => p.name === '보내기')!.id
    const row = unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {}))
    const saved = unwrap(await setButtonActions(fx.owner.ctx, db.dataSourceId, prop, [confirm('보낼까요?', { confirmLabel: '보낸다', cancelLabel: ' ' }), addRow(db.dataSourceId)]))
    assert.deepEqual(saved.actions[0], { type: 'show_confirmation', config: { v: 1, text: '보낼까요?', confirmLabel: '보낸다', cancelLabel: '취소' } })
    const key = randomUUID()
    const asked = askOf(await pressButton(fx.owner.ctx, row.id, prop, key))
    assert.equal(asked.confirmLabel, '보낸다')
    assert.equal(await count('rows', db.dataSourceId), 1)
    assert.equal(await count('runs', row.id), 0)
    assert.equal(unwrap(await pressButton(fx.owner.ctx, row.id, prop, key, asked.token)).status, 'success')
    assert.equal(await count('rows', db.dataSourceId), 2)
  })
})

describe('② 바뀐 물음 · 같은 키', () => {
  test('★ 그사이 물음이 바뀌면 옛 token 은 새 물음을 받는다 · 실행한 키는 묻지 않고 처음 결과', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId, db } = await host()
    const key = randomUUID()
    const old = askOf(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key))
    unwrap(await setButtonBlockActions(fx.owner.ctx, pageId, blockId, [confirm('전부 지웁니다. 계속?'), addRow(db.dataSourceId)]))
    const next = askOf(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key, old.token))
    assert.equal(next.text, '전부 지웁니다. 계속?')
    assert.notEqual(next.token, old.token)
    assert.equal(await count('rows', db.dataSourceId), 0)
    const first = unwrap(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key, next.token))
    const again = unwrap(await pressButtonBlock(fx.owner.ctx, pageId, blockId, key))
    assert.deepEqual([again.duplicate, again.runId], [true, first.runId])
    assert.equal(await count('rows', db.dataSourceId), 1)
  })
})

describe('③ 묻기 전의 거절', () => {
  test('★ 꺼진 버튼 · 볼 수만 있는 사람 · 잠긴 페이지는 묻지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host()
    assert.equal((await stopInheriting(fx.owner.ctx, asBlockId(pageId))).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, asBlockId(pageId), { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, asBlockId(pageId), { type: 'user', id: viewer.userId }, 'view')).ok, true)
    await revokeAccess(fx.owner.ctx, asBlockId(pageId), { type: 'workspace_everyone' })
    assert.deepEqual(await pressButtonBlock(viewer.ctx, pageId, blockId, randomUUID()), { ok: false, reason: 'forbidden' })
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(pageId), true)).ok, true)
    assert.deepEqual(await pressButtonBlock(fx.owner.ctx, pageId, blockId, randomUUID()), { ok: false, reason: 'locked' })
    assert.equal((await setPageLock(fx.owner.ctx, asBlockId(pageId), false)).ok, true)
    unwrap(await setButtonBlockEnabled(fx.owner.ctx, pageId, blockId, false))
    assert.deepEqual(await pressButtonBlock(fx.owner.ctx, pageId, blockId, randomUUID()), { ok: false, reason: 'disabled' })

    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '끈 버튼 표' }))
    const prop = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '끔', type: 'button' })).properties.find((p) => p.name === '끔')!.id
    const row = unwrap(await createRow(fx.owner.ctx, db.dataSourceId, {}))
    unwrap(await setButtonActions(fx.owner.ctx, db.dataSourceId, prop, [confirm('?')]))
    unwrap(await setButtonEnabled(fx.owner.ctx, db.dataSourceId, prop, false))
    assert.deepEqual(await pressButton(fx.owner.ctx, row.id, prop, randomUUID()), { ok: false, reason: 'disabled' })
  })
})

describe('④ 저장', () => {
  test('★ DB automation 은 받지 않는다 — 답할 사람이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '자동화 표' }))
    const made = await createDbAutomation(fx.owner.ctx, db.dataSourceId, { name: '묻기', triggers: [{ type: 'page_added' }], actions: [confirm('?')] })
    assert.deepEqual(made, { ok: false, reason: 'invalid_action', problem: 'unsupported_action', index: 0 })
  })

  test('★ 둘 · 맨 앞 아님은 저장하지 않는다 — 앞의 정의가 그대로다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId, db } = await host('원래 물음')
    const set = (actions: unknown[]) => setButtonBlockActions(fx.owner.ctx, pageId, blockId, actions)
    assert.deepEqual(await set([confirm('하나'), confirm('둘')]), { ok: false, reason: 'invalid_action', problem: 'too_many_confirmations', index: 1 })
    assert.deepEqual(await set([addRow(db.dataSourceId), confirm('뒤')]), { ok: false, reason: 'invalid_action', problem: 'confirmation_not_first', index: 1 })
    assert.equal(unwrap(await readButtonBlock(fx.owner.ctx, pageId, blockId)).actions[0].config.text, '원래 물음')
  })
})

describe('⑤ 복제', () => {
  test('★ 페이지 복제 — 사본의 버튼도 같은 물음을 묻는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { pageId, blockId } = await host('사본에도 묻나요?')
    const copy = (await duplicatePage(fx.owner.ctx, asBlockId(pageId))).page
    const [found] = await query<{ id: string }>(`SELECT id FROM block WHERE parent_id = $1 AND type = 'button'`, [copy.id])
    assert.notEqual(found.id, blockId)
    assert.equal(askOf(await pressButtonBlock(fx.owner.ctx, copy.id, found.id, randomUUID())).text, '사본에도 묻나요?')
  })

  test('★ 데이터베이스 복제 — 설정이 그대로 옮겨진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '원본 표' }))
    const prop = unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '보내기', type: 'button' })).properties.find((p) => p.name === '보내기')!.id
    unwrap(await setButtonActions(fx.owner.ctx, db.dataSourceId, prop, [confirm('복제?', { confirmLabel: '네' })]))
    const copied = unwrap(await duplicateDatabase(fx.owner.ctx, db.id, { content: true }))
    const [target] = await query<{ ds: string; prop: string }>(
      `SELECT ds.id AS ds, p.id AS prop FROM data_source ds JOIN property p ON p.data_source_id = ds.id AND p.type = 'button' WHERE ds.owner_database_id = $1`,
      [copied.id],
    )
    assert.deepEqual(unwrap(await readButtonActions(fx.owner.ctx, target.ds, target.prop)).actions, [
      { type: 'show_confirmation', config: { v: 1, text: '복제?', confirmLabel: '네', cancelLabel: '취소' } },
    ])
  })
})
