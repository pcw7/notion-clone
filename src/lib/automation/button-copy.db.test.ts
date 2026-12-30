/**
 * 버튼 블록의 액션 복사 — 복제 · 붙여넣기 (BB-1 · F-08-06, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BB-1]
 *
 *   ⓐ 서버의 복제(페이지 복제 · 템플릿으로 만들기) — 사본의 버튼 블록에 같은 액션 · 만든 사람은 복제한 사람 · 서명 키 없음 · 원본은 그대로 · 서로 독립
 *      · 액션 안의 페이지 멘션은 사본으로
 *   ⓑ 표시(`copied_from`)가 있는 새 버튼 — 읽을 때 복사 · 다른 워크스페이스는 복사하지 않는다 · 원본 페이지를 볼 수 없는 사람은 복사하지 않는다 ·
 *      대상을 고칠 수 없는 사람도 · 이미 automation 이 있으면 덮지 않는다 · 두 번째에는 복사하지 않는다
 *
 * 반사실(HANDOFF §3.3): 서명 키도 복사하면 "서명 키 없음", 원본을 볼 수 있는지 보지 않으면 "원본 페이지를 볼 수 없는 사람",
 * (단위 시험) 표시를 모든 블록에 달면 `button-copied-from.test.ts` 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { asBlockId } from '../ids.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { duplicatePage } from '../block/duplicate.ts'
import { COPIED_FROM_KEY } from '../block/button.ts'
import { pageMentionRun, textRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { createRowFromTemplate, createTemplate } from '../database/template.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { readButtonBlock, setButtonBlockActions } from './button-block.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let other: Fixture
let editor: Actor
let viewer: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  // 웹훅 액션은 Free 에서 저장되지 않는다(plan_required)
  assert.equal((await setWorkspacePlan(fx.workspaceId, 'plus')).ok, true)
  other = await makeFixture()
  editor = await joinAs(fx.workspaceId, await createUser('복사하는 사람'), 'member')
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

const block = (type: string, properties: Record<string, unknown> = {}, text = ''): EditorBlock => ({
  id: randomUUID(),
  type: type as EditorBlock['type'],
  title: text === '' ? [] : [textRun(text)],
  properties,
  format: {},
  children: [],
})

const URL_A = 'https://hooks.example.com/services/T0/B0/secret-a'

/** 사적인 페이지 — 주인(소유자)만 · `grants` 로 더한다. */
async function privatePage(ctx: Fixture['owner']['ctx'], title: string, blocks: EditorBlock[], grants: Array<[Actor, 'view' | 'edit' | 'full_access']> = []) {
  const pageId = (await createPage(ctx, { title: titleFromPlainText(title) })).id
  assert.ok((await savePageBody(ctx, pageId, { blocks })).ok)
  assert.equal((await stopInheriting(ctx, pageId)).ok, true)
  assert.equal((await grantAccess(ctx, pageId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  await revokeAccess(ctx, pageId, { type: 'workspace_everyone' })
  for (const [actor, level] of grants) assert.equal((await grantAccess(ctx, pageId, { type: 'user', id: actor.userId }, level)).ok, true)
  return pageId
}

/** 액션이 있는 버튼 블록이 선 페이지 — 웹훅(서명 키까지) + 알림 글 + 블록 넣기. */
async function sourceWithActions(extra: EditorBlock[] = [], grants: Array<[Actor, 'view' | 'edit' | 'full_access']> = []) {
  const button = block('button', { label: '원본 버튼' })
  const pageId = await privatePage(fx.owner.ctx, '원본', [block('paragraph', {}, '앞'), button, ...extra], grants)
  unwrap(
    await setButtonBlockActions(fx.owner.ctx, pageId, button.id, [
      { type: 'send_webhook', config: { v: 1, url: URL_A, headers: [{ name: 'X-Token', value: 'tok-1' }], properties: [] } },
      { type: 'insert_blocks', config: { v: 1, position: 'below', blocks: [block('paragraph', {}, '넣을 글')] } },
    ]),
  )
  const [row] = await query<{ id: string }>(`SELECT id FROM automation WHERE host_page_id = $1 AND kind = 'button_block'`, [button.id])
  // 서명 키는 이 시험이 직접 심는다(WH-1 의 봉인 형태만 흉내 — 복사되지 않는 것이 요점이다)
  await query(
    `UPDATE automation_action SET config = config || jsonb_build_object('signSealed', 'c2VhbGVk', 'signedAt', '2026-12-01T00:00:00.000Z') WHERE automation_id = $1 AND type = 'send_webhook'`,
    [row.id],
  )
  return { pageId, blockId: button.id, automationId: row.id }
}

const automationsOf = (blockId: string) =>
  query<{ id: string; created_by: string; name: string | null; enabled: boolean }>(
    `SELECT id, created_by, name, enabled FROM automation WHERE host_page_id = $1 AND kind = 'button_block'`,
    [blockId],
  )
const actionsOf = (automationId: string) =>
  query<{ type: string; order_idx: string; config: Record<string, unknown> }>(
    `SELECT type, order_idx, config FROM automation_action WHERE automation_id = $1 ORDER BY order_idx`,
    [automationId],
  )

const buttonIn = async (ctx: Fixture['owner']['ctx'], pageId: string): Promise<EditorBlock> => {
  const loaded = await loadPageBody(ctx, asBlockId(pageId))
  assert.ok(loaded !== null)
  const found = loaded.doc.blocks.find((b) => b.type === 'button')
  assert.ok(found !== undefined, '사본에 버튼 블록이 있다')
  return found
}

describe('ⓐ 서버의 복제 — 같은 트랜잭션에서', () => {
  test('★ 페이지 복제 — 사본의 버튼에 같은 액션 · 만든 사람은 복제한 사람 · 서명 키 없음 · 원본은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions([], [[editor, 'full_access']])
    const copy = await duplicatePage(editor.ctx, asBlockId(src.pageId))
    const dup = await buttonIn(editor.ctx, copy.page.id)
    assert.notEqual(dup.id, src.blockId)
    assert.equal(dup.properties !== undefined && COPIED_FROM_KEY in dup.properties, false)

    const [made] = await automationsOf(dup.id)
    assert.ok(made !== undefined, '사본의 버튼에 automation 이 있다')
    assert.equal(made.created_by, editor.userId, '만든 사람은 복제한 사람')
    const copied = await actionsOf(made.id)
    const original = await actionsOf(src.automationId)
    assert.deepEqual(copied.map((a) => [a.type, a.order_idx]), original.map((a) => [a.type, a.order_idx]))

    const [hookCopy] = copied
    const [hookOriginal] = original
    assert.equal(hookCopy.config.urlSealed, hookOriginal.config.urlSealed, '받는 주소의 봉인은 복사')
    assert.deepEqual(hookCopy.config.headers, hookOriginal.config.headers)
    assert.equal('signSealed' in hookCopy.config || 'signedAt' in hookCopy.config, false, '서명 키는 복사하지 않는다')
    assert.equal(typeof hookOriginal.config.signSealed, 'string', '원본의 서명 키는 그대로')

    // 원본은 그대로
    assert.equal((await automationsOf(src.blockId)).length, 1)
    assert.equal((await automationsOf(src.blockId))[0].created_by, fx.owner.userId)
  })

  test('★ 원본을 볼 수만 있는 사람이 복제하면 버튼 액션은 따라오지 않는다 — 누를 수 없는 웹훅을 사본으로 얻지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions([], [[viewer, 'view']])
    const copy = await duplicatePage(viewer.ctx, asBlockId(src.pageId))
    const dup = await buttonIn(viewer.ctx, copy.page.id)
    assert.equal((await automationsOf(dup.id)).length, 0, '조용히 설정 없음')
    assert.equal((await automationsOf(src.blockId)).length, 1, '원본은 그대로')
  })

  test('★ 서로 독립 — 사본을 고쳐도 원본이 안 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions()
    const copy = await duplicatePage(fx.owner.ctx, asBlockId(src.pageId))
    const dup = await buttonIn(fx.owner.ctx, copy.page.id)
    unwrap(await setButtonBlockActions(fx.owner.ctx, copy.page.id, dup.id, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [block('quote', {}, '사본만')] } }]))
    assert.deepEqual((await actionsOf(src.automationId)).map((a) => a.type), ['send_webhook', 'insert_blocks'])
    const [made] = await automationsOf(dup.id)
    assert.deepEqual((await actionsOf(made.id)).map((a) => a.type), ['insert_blocks'])
  })

  test('★ 액션 안의 블록 참조 — 복제된 서브트리의 페이지 멘션은 사본을 가리킨다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const child = (await createPage(fx.owner.ctx, { title: titleFromPlainText('자식') })).id
    const button = block('button', { label: '멘션' })
    const parent = (await createPage(fx.owner.ctx, { title: titleFromPlainText('부모') })).id
    const childUnder = (await createPage(fx.owner.ctx, { title: titleFromPlainText('하위'), parentPageId: asBlockId(parent) })).id
    assert.ok((await savePageBody(fx.owner.ctx, parent, { blocks: [button, { id: childUnder, type: 'page', title: [] }] })).ok)
    const mention: EditorBlock = { ...block('paragraph'), title: [pageMentionRun(childUnder), pageMentionRun(child)] }
    unwrap(await setButtonBlockActions(fx.owner.ctx, parent, button.id, [{ type: 'insert_blocks', config: { v: 1, position: 'below', blocks: [mention] } }]))

    const copy = await duplicatePage(fx.owner.ctx, asBlockId(parent))
    const dup = await buttonIn(fx.owner.ctx, copy.page.id)
    const [made] = await automationsOf(dup.id)
    const [action] = await actionsOf(made.id)
    const runs = ((action.config.blocks as Array<{ title: Array<{ mention?: { page?: { id: string } } }> }>)[0]).title
    const [childCopy] = (await query<{ id: string }>(`SELECT id FROM block WHERE parent_id = $1 AND type = 'page'`, [copy.page.id]))
    assert.ok(childCopy !== undefined && childCopy.id !== childUnder)
    assert.equal(runs[0].mention?.page?.id, childCopy.id, '서브트리 안 → 사본')
    assert.equal(runs[1].mention?.page?.id, child, '서브트리 밖 → 원본 그대로')
  })

  test('★ 템플릿 — 템플릿의 버튼이 새 행의 버튼으로 따라온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = unwrap(await createDatabase(fx.owner.ctx, { name: '템플릿 표' }))
    const template = unwrap(await createTemplate(fx.owner.ctx, db.dataSourceId, { title: '버튼 템플릿' }))
    const button = block('button', { label: '템플릿 버튼' })
    assert.ok((await savePageBody(fx.owner.ctx, asBlockId(template.id),{ blocks: [button] })).ok)
    unwrap(await setButtonBlockActions(fx.owner.ctx, template.id, button.id, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [block('paragraph', {}, '행에서')] } }]))

    const made = unwrap(await createRowFromTemplate(editor.ctx, db.dataSourceId, template.id))
    const dup = await buttonIn(editor.ctx, made.row.id)
    const [auto] = await automationsOf(dup.id)
    assert.ok(auto !== undefined, '새 행의 버튼에 automation 이 있다')
    assert.equal(auto.created_by, editor.userId)
    assert.deepEqual((await actionsOf(auto.id)).map((a) => a.type), ['insert_blocks'])
    assert.equal((await automationsOf(button.id)).length, 1, '템플릿의 것은 그대로')
  })
})

describe('ⓑ 표시가 있는 새 버튼 — 읽을 때 복사', () => {
  /** 옛 버튼의 id 를 `copied_from` 으로 든 새 버튼이 선 페이지. */
  async function pasteInto(from: string, grants: Array<[Actor, 'view' | 'edit' | 'full_access']>) {
    const fresh = block('button', { label: '붙여넣은 버튼', [COPIED_FROM_KEY]: from })
    const pageId = await privatePage(fx.owner.ctx, '붙여넣은 페이지', [block('paragraph', {}, '글'), fresh], grants)
    return { pageId, blockId: fresh.id }
  }

  test('★ 읽으면 복사된다 — 만든 사람은 읽은 사람 · 서명 키 없음 · 두 번째에는 복사하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions([], [[editor, 'edit']])
    const dst = await pasteInto(src.blockId, [[editor, 'edit']])
    assert.equal((await automationsOf(dst.blockId)).length, 0, '읽기 전에는 없다')

    const state = unwrap(await readButtonBlock(editor.ctx, dst.pageId, dst.blockId))
    assert.deepEqual(state.actions.map((a) => a.type), ['send_webhook', 'insert_blocks'])
    const [made] = await automationsOf(dst.blockId)
    assert.equal(made.created_by, editor.userId)
    const [hook] = await actionsOf(made.id)
    assert.equal('signSealed' in hook.config || 'signedAt' in hook.config, false)

    // 두 번째 — 사본을 비우고 다시 읽어도 되살아나지 않는다
    unwrap(await setButtonBlockActions(editor.ctx, dst.pageId, dst.blockId, []))
    const again = unwrap(await readButtonBlock(editor.ctx, dst.pageId, dst.blockId))
    assert.deepEqual(again.actions, [])
    assert.equal((await automationsOf(dst.blockId)).length, 1)
  })

  test('★ 다른 워크스페이스의 버튼을 붙여넣으면 복사하지 않는다 — 설정 없음', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const foreignButton = block('button', { label: '남의 것' })
    const foreignPage = (await createPage(other.owner.ctx, { title: titleFromPlainText('다른 워크스페이스') })).id
    assert.ok((await savePageBody(other.owner.ctx, foreignPage, { blocks: [foreignButton] })).ok)
    unwrap(await setButtonBlockActions(other.owner.ctx, foreignPage, foreignButton.id, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [block('paragraph', {}, '남')] } }]))

    const dst = await pasteInto(foreignButton.id, [])
    const state = unwrap(await readButtonBlock(fx.owner.ctx, dst.pageId, dst.blockId))
    assert.equal(state.automationId, null)
    assert.equal((await automationsOf(dst.blockId)).length, 0)
  })

  test('★ 원본 페이지를 볼 수 없는 사람이 읽으면 복사하지 않는다 — 소유자가 읽으면 그때 복사된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions() // 편집자는 원본을 못 본다
    const dst = await pasteInto(src.blockId, [[editor, 'edit']])
    const blind = unwrap(await readButtonBlock(editor.ctx, dst.pageId, dst.blockId))
    assert.equal(blind.automationId, null)
    assert.equal((await automationsOf(dst.blockId)).length, 0, '조용히 설정 없음')

    const seen = unwrap(await readButtonBlock(fx.owner.ctx, dst.pageId, dst.blockId))
    assert.deepEqual(seen.actions.map((a) => a.type), ['send_webhook', 'insert_blocks'])
  })

  test('★ 원본을 볼 수만 있는 사람은 복사하지 않는다 — 누를 수 없는 원본의 웹훅을 제 사본에서 부르게 되면 안 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions([], [[editor, 'view']])
    const dst = await pasteInto(src.blockId, [[editor, 'edit']])
    const state = unwrap(await readButtonBlock(editor.ctx, dst.pageId, dst.blockId))
    assert.equal(state.automationId, null)
    assert.equal((await automationsOf(dst.blockId)).length, 0, '조용히 설정 없음')
    // 누르기 · 고치기 길도 같다 — 고치면 빈 automation 이 서고 원본의 액션은 오지 않는다
    unwrap(await setButtonBlockActions(editor.ctx, dst.pageId, dst.blockId, []))
    const [made] = await automationsOf(dst.blockId)
    assert.deepEqual((await actionsOf(made.id)).map((a) => a.type), [])
  })

  test('대상 페이지를 고칠 수 없는 사람이 읽으면 복사하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions([], [[viewer, 'view']])
    const dst = await pasteInto(src.blockId, [[viewer, 'view']])
    const state = unwrap(await readButtonBlock(viewer.ctx, dst.pageId, dst.blockId))
    assert.equal(state.automationId, null)
    assert.equal((await automationsOf(dst.blockId)).length, 0)
  })

  test('이미 automation 이 있으면 덮지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const src = await sourceWithActions()
    const dst = await pasteInto(src.blockId, [])
    unwrap(await setButtonBlockActions(fx.owner.ctx, dst.pageId, dst.blockId, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [block('quote', {}, '내 것')] } }]))
    const state = unwrap(await readButtonBlock(fx.owner.ctx, dst.pageId, dst.blockId))
    assert.deepEqual(state.actions.map((a) => a.type), ['insert_blocks'])
    assert.equal((await automationsOf(dst.blockId)).length, 1)
  })

  test('옛 블록이 없거나 버튼이 아니면 복사하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const para = block('paragraph', {}, '문단')
    const pageId = await privatePage(fx.owner.ctx, '문단 페이지', [para])
    for (const from of [randomUUID(), para.id]) {
      const dst = await pasteInto(from, [])
      assert.equal(unwrap(await readButtonBlock(fx.owner.ctx, dst.pageId, dst.blockId)).automationId, null)
    }
    assert.ok(pageId)
  })
})
