/**
 * 템플릿의 버전 기록 — VH-3 (F-11-01 · F-11-02 · DB)
 *
 * 템플릿은 `page.is_template` 인 행이고 행은 `block(type='page')` 다 — 버전 · 판정 · 되돌리기는 페이지 id 로 묻는다. 그래서
 * 템플릿 id 로 물어도 같은 답이 나와야 한다(막는 조건이 따로 없어야 한다). 권한은 그 데이터베이스의 것이다.
 *
 *   ① ★ 템플릿 본문도 버전이 쌓인다 — 목록 · 미리보기 · 바뀐 곳 · 되돌리기(본문이 그 버전이 된다)
 *   ② ★ 권한이 페이지와 같다 — 볼 수만 있으면 forbidden · 못 보면 not_found · 단추의 판정(`canViewPageHistory`)이 같은 답
 *   ③ 표의 다른 템플릿 · 다른 페이지의 버전 id 는 not_found
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createUser, joinAs, makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { createTemplate } from '../database/template.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun, toPlainText } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId } from '../ids.ts'
import { canViewPageHistory, listVersions, readVersion, versionChanges } from './version.ts'
import { restoreVersion } from './restore.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
const store = new Map<string, Uint8Array>()

function memoryStorage(): FileStorage {
  return {
    kind: 'memory',
    async put(key, bytes) {
      store.set(key, bytes)
    },
    async read(key) {
      return store.get(key) ?? null
    },
    async remove(key) {
      store.delete(key)
    },
  }
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(memoryStorage())
  fx = await makeFixture()
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

async function newTemplate(): Promise<{ databaseId: string; dataSourceId: string; templateId: string }> {
  const created = await createDatabase(fx.owner.ctx, { name: '표' })
  assert.equal(created.ok, true)
  if (!created.ok) throw new Error('unreachable')
  const template = await createTemplate(fx.owner.ctx, created.value.dataSourceId, { title: '주간 회의' })
  assert.equal(template.ok, true, template.ok ? '' : template.reason)
  if (!template.ok) throw new Error('unreachable')
  return { databaseId: created.value.id, dataSourceId: created.value.dataSourceId, templateId: template.value.id }
}

async function write(pageId: string, texts: readonly string[]): Promise<void> {
  const saved = await savePageBody(fx.owner.ctx, pageId as BlockId, { blocks: texts.map(para) })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

async function age(pageId: string): Promise<void> {
  await query(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [pageId])
}

describe('① 템플릿 본문도 버전이 쌓이고 되돌릴 수 있다', () => {
  test('★ 목록 · 미리보기 · 바뀐 곳 · 되돌리기가 페이지와 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { templateId } = await newTemplate()
    await write(templateId, ['원래 안건'])
    await age(templateId)
    await write(templateId, ['원래 안건', '고친 안건'])

    assert.equal(await canViewPageHistory(fx.owner.ctx, templateId), true)
    const list = await listVersions(fx.owner.ctx, templateId)
    assert.equal(list.ok, true)
    if (!list.ok) throw new Error('unreachable')
    assert.equal(list.value.versions.length, 1, '쉰 뒤의 첫 쓰기가 쓰기 전의 상태를 남긴다')
    assert.equal(list.value.canRestore, true)
    const version = list.value.versions[0]

    const preview = await readVersion(fx.owner.ctx, templateId, version.id)
    assert.equal(preview.ok, true)
    if (preview.ok) assert.deepEqual(preview.value.doc.blocks.map((b) => toPlainText(b.title)), ['원래 안건'])
    assert.equal((await versionChanges(fx.owner.ctx, templateId, version.id)).ok, true)

    const restored = await restoreVersion(fx.owner.ctx, templateId, version.id)
    assert.equal(restored.ok, true, restored.ok ? '' : restored.reason)
    if (restored.ok) assert.equal(restored.value.noop, false)
    const body = await loadPageBody(fx.owner.ctx, templateId as BlockId)
    assert.ok(body !== null)
    assert.deepEqual(body.doc.blocks.map((b) => toPlainText(b.title)), ['원래 안건'], '본문이 그 버전이 된다')
    const after = await listVersions(fx.owner.ctx, templateId)
    assert.equal(after.ok && after.value.versions.length >= 2, true, '되돌리기 전 · 되돌린 뒤의 버전이 남는다')
  })
})

describe('② 권한이 페이지와 같다 — 그 데이터베이스의 것', () => {
  test('★ 볼 수만 있으면 forbidden · 못 보면 not_found · 단추의 판정이 같은 답', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { databaseId, templateId } = await newTemplate()
    await write(templateId, ['비밀'])
    await age(templateId)
    await write(templateId, ['비밀', '더'])
    const [version] = await query<{ id: string }>(`SELECT id FROM page_version WHERE page_id = $1`, [templateId])
    assert.ok(version)

    const viewer = await joinAs(fx.workspaceId, await createUser('보기만'), 'member')
    const editor = await joinAs(fx.workspaceId, await createUser('고치는 사람'), 'member')
    const stranger = await joinAs(fx.workspaceId, await createUser('못 보는 사람'), 'member')
    assert.ok((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok)
    assert.ok((await revokeAccess(fx.owner.ctx, databaseId, { type: 'workspace_everyone', id: null })).ok)
    assert.ok((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: viewer.userId }, 'view')).ok)
    assert.ok((await grantAccess(fx.owner.ctx, databaseId, { type: 'user', id: editor.userId }, 'edit_content')).ok)

    assert.equal(await canViewPageHistory(viewer.ctx, templateId), false)
    assert.deepEqual(await listVersions(viewer.ctx, templateId), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await readVersion(viewer.ctx, templateId, version.id), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await restoreVersion(viewer.ctx, templateId, version.id), { ok: false, reason: 'forbidden' })

    assert.equal(await canViewPageHistory(stranger.ctx, templateId), false)
    assert.deepEqual(await listVersions(stranger.ctx, templateId), { ok: false, reason: 'not_found' })
    assert.deepEqual(await restoreVersion(stranger.ctx, templateId, version.id), { ok: false, reason: 'not_found' })

    assert.equal(await canViewPageHistory(editor.ctx, templateId), true)
    assert.equal((await listVersions(editor.ctx, templateId)).ok, true)
    // 본문은 그대로다 — 거부된 되돌리기는 아무것도 쓰지 않았다.
    const body = await loadPageBody(fx.owner.ctx, templateId as BlockId)
    assert.deepEqual(body?.doc.blocks.map((b) => toPlainText(b.title)), ['비밀', '더'])
  })

  test('③ 다른 템플릿의 버전 id 는 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await newTemplate()
    const b = await newTemplate()
    await write(a.templateId, ['가'])
    await age(a.templateId)
    await write(a.templateId, ['가', '나'])
    const [version] = await query<{ id: string }>(`SELECT id FROM page_version WHERE page_id = $1`, [a.templateId])
    assert.ok(version)
    assert.deepEqual(await readVersion(fx.owner.ctx, b.templateId, version.id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await restoreVersion(fx.owner.ctx, b.templateId, version.id), { ok: false, reason: 'not_found' })
  })
})
