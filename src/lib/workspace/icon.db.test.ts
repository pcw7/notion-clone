/**
 * 워크스페이스 아이콘 (WI-1 · F-17-12)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 받는 모양 — 이모지 · 이 워크스페이스의 그림 · 지우기. 바깥 주소 · 커스텀 이모지 · 남의 파일 · 그림이 아닌 파일은 `invalid_value` 이고
 *      아무것도 쓰지 않는다
 *   ② 누가 — 이름과 같다(소유자만 · 멤버 · 게스트는 forbidden · API 토큰은 이름과 같은 답)
 *   ③ 파일 참조 — 쓰는 동안 1 · 바꾸거나 지우면 내린다
 *   ④ 목록 · 머리가 따라오고 · 감사 로그에 앞뒤 값이 남는다
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createApiToken } from '../api/api-token.ts'
import { accountsForWorkspace, workspacesOfOtherAccounts } from '../auth/deeplink-accounts.ts'
import { resolveSessionContext } from '../auth/session-context.ts'
import { query } from '../db/pool.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { WorkspaceId } from '../ids.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { listWorkspacesForUser, workspaceHeadOf } from './list.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

/** 디스크를 건드리지 않는 드라이버(`icon-reference.db.test.ts` 와 같다). */
const memoryStorage = (): FileStorage => {
  const store = new Map<string, Uint8Array>()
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
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

async function upload(who: Actor): Promise<string> {
  const out = await uploadFile(who.ctx, { bytes: new Uint8Array(16).fill(137), mime: 'image/png', originalName: 'icon.png' })
  assert.equal(out.ok, true)
  if (!out.ok) throw new Error('unreachable')
  return out.file.id
}

const refCount = async (fileId: string): Promise<number> =>
  (await query<{ ref_count: number }>(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0]!.ref_count

const stored = async (ws: string): Promise<unknown> => (await query<{ icon: unknown }>(`SELECT icon FROM workspace WHERE id = $1`, [ws]))[0]!.icon

async function space(name: string): Promise<{ ws: WorkspaceId; owner: Actor }> {
  const ws = await createBareWorkspace(name)
  return { ws, owner: await joinAs(ws, await createUser(`${name}의 주인`), 'owner') }
}

const set = (who: Actor, value: unknown) => updateSetting(who.ctx, 'workspace.icon', value)
const invalid = { ok: false, reason: 'invalid_value' } as const

test('★ ① ④ 이모지 · 그림 · 지우기 — 머리와 목록이 따라오고 감사 로그에 남는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, owner } = await space('아이콘')
  assert.equal((await workspaceHeadOf(owner.ctx)).icon, null)

  assert.deepEqual(await set(owner, ' 🌱 '), { ok: true, value: '🌱' })
  assert.deepEqual(await stored(ws), { type: 'emoji', emoji: '🌱' })
  assert.deepEqual((await listWorkspacesForUser(owner.userId))[0]?.icon, { type: 'emoji', emoji: '🌱' })
  // 계정 고르는 화면 · 처음 화면의 다른 계정
  assert.deepEqual((await accountsForWorkspace([owner.token], ws))?.workspaceIcon, { type: 'emoji', emoji: '🌱' })
  assert.deepEqual((await workspacesOfOtherAccounts([owner.token], null))[0]?.workspaces[0]?.icon, { type: 'emoji', emoji: '🌱' })

  const file = await upload(owner)
  assert.deepEqual(await set(owner, `file:${file}`), { ok: true, value: `file:${file}` })
  assert.deepEqual((await workspaceHeadOf(owner.ctx)).icon, { type: 'file', file_id: file })

  assert.deepEqual(await set(owner, ''), { ok: true, value: '' })
  assert.equal(await stored(ws), null)

  const audit = await query<{ setting_key: string; value_before: unknown; value_after: unknown }>(
    `SELECT setting_key, value_before, value_after FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.setting_changed'`,
    [ws],
  )
  assert.deepEqual(
    audit.map((r) => `${r.setting_key} ${String(r.value_before)}>${String(r.value_after)}`).sort(),
    [`workspace.icon >🌱`, `workspace.icon 🌱>file:${file}`, `workspace.icon file:${file}>`].sort(),
  )
})

test('★ ① 받지 않는 것 — 바깥 주소 · 커스텀 이모지 · 남의 파일 · 그림이 아닌 파일 · 두 글자. 아무것도 쓰지 않는다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, owner } = await space('거부')
  const elsewhere = await space('남의 곳')
  const foreign = await upload(elsewhere.owner)
  const text = await upload(owner)
  await query(`UPDATE file SET mime = 'text/plain' WHERE id = $1`, [text])
  await set(owner, '🌱')

  for (const bad of [
    'https://example.com/icon.png',
    'external:https://example.com/icon.png',
    'custom_emoji:00000000-0000-4000-8000-000000000000',
    `file:${foreign}`,
    `file:${text}`,
    'file:00000000-0000-4000-8000-000000000000',
    'file:아님',
    '🌱🌱',
    'A',
    null,
    { type: 'emoji', emoji: '🌱' },
  ]) {
    assert.deepEqual(await set(owner, bad), invalid, JSON.stringify(bad))
  }
  assert.deepEqual(await stored(ws), { type: 'emoji', emoji: '🌱' })
  assert.equal(await refCount(foreign), 0)
})

test('★ ② 누가 — 멤버 · 게스트는 forbidden · API 토큰은 이름과 같다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, owner } = await space('권한')
  for (const role of ['member', 'guest'] as const) {
    const who = await joinAs(ws, await createUser(`권한 ${role}`), role)
    assert.deepEqual(await set(who, '🌱'), { ok: false, reason: 'forbidden' }, role)
  }
  assert.equal(await stored(ws), null)

  const made = await createApiToken(owner.ctx, { name: '아이콘 스크립트' })
  assert.equal(made.ok, true)
  if (!made.ok) throw new Error('unreachable')
  const session = await resolveSessionContext({ apiToken: made.value.token })
  assert.equal(session.ok, true)
  if (!session.ok) throw new Error('unreachable')
  const name = await updateSetting(session.context, 'workspace.name', '토큰이 바꾼 이름')
  const icon = await updateSetting(session.context, 'workspace.icon', '🌱')
  assert.equal(icon.ok, name.ok)
})

test('★ ③ 올린 그림은 쓰는 동안 참조 1 — 바꾸거나 지우면 내린다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { owner } = await space('참조')
  const [first, second] = [await upload(owner), await upload(owner)]

  await set(owner, `file:${first}`)
  assert.equal(await refCount(first), 1)
  await set(owner, `file:${first}`)
  assert.equal(await refCount(first), 1, '같은 값을 다시 저장하면 늘지 않는다')
  await set(owner, `file:${second}`)
  assert.deepEqual([await refCount(first), await refCount(second)], [0, 1])
  await set(owner, '🌱')
  assert.equal(await refCount(second), 0)
  await set(owner, `file:${second}`)
  await set(owner, '')
  assert.equal(await refCount(second), 0)
})
