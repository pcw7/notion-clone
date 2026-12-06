/**
 * 아무도 가리키지 않는 파일의 정리 작업 (GC-1 · F-09-08 · 불변식 FS1 · DB · 로컬 저장소 대신 메모리 저장소)
 *
 * 정본: 00-canonical-data-model.md §3.10 `file` · [보강 GC-1] · 마이그레이션 0189
 *
 *   ① 시계 트리거 — 0 → 1 → 0 이면 `unreferenced_at` 이 새로 · 0 보다 크면 NULL · 넣을 때 0 이면 지금 · 0 → 0 은 그대로
 *   ② 유예 — 7일 안은 남기고 넘으면 줄 · 바이트 둘 다 지운다 · 참조가 있으면 오래돼도 남는다
 *   ③ 오래전에 만들었지만 방금 0 이 된 파일은 남는다(시계는 created_at 이 아니다)
 *   ④ ref_count 밖의 참조 — 커스텀 이모지(지운 것도) · AI 대화 첨부의 출처는 남기고(CASCADE 로 줄이 사라지지 않는다)
 *      공개 API 올리기 세션은 파일과 함께 간다
 *   ⑤ 잠근 뒤 다시 보기 · 남이 잡은 줄은 건너뜀 · 두 번 돌면 둘째는 0 · 바이트 지우기가 실패해도 판은 끝난다 · 한 판의 상한과 `more`
 *
 * 반사실(HANDOFF 에 적는다): 시계를 `created_at` 으로 → ③ · AI 대화 첨부 빼기를 지우면 → ④ · 잠근 뒤 다시 보기를 빼면 → ⑤ 의 다시 보기.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { makeFixture, probeDatabase } from '../testing/db-fixtures.ts'
import { runFileGc, FILE_GC_GRACE_DAYS } from './file-gc.ts'
import { setFileStorage, type FileStorage } from './storage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

const bytes = new Map<string, Uint8Array>()
const failing = new Set<string>()
const memory: FileStorage = {
  kind: 'memory-gc',
  async put(key, b) {
    bytes.set(key, b)
  },
  async read(key) {
    return bytes.get(key) ?? null
  },
  async remove(key) {
    if (failing.has(key)) throw new Error('저장소가 지우지 못한다')
    bytes.delete(key)
  },
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(memory)
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const DAY = 24 * 60 * 60_000
const ago = (days: number): Date => new Date(Date.now() - days * DAY)

type Made = { id: string; key: string; workspaceId: string }

/** 파일 줄 + 바이트. `refs` 가 0 이면 `unreferencedDaysAgo` 로 시계를 맞춘다. */
async function makeFile(workspaceId: string, opts: { refs?: number; unreferencedDaysAgo?: number; createdDaysAgo?: number } = {}): Promise<Made> {
  const id = randomUUID()
  const key = `gc-test/${id}.png`
  const refs = opts.refs ?? 0
  await query(
    `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, ref_count, created_at)
     VALUES ($1, $2, (SELECT region_id FROM workspace WHERE id = $2), $3, 'image/png', 3, $4, $5)`,
    [id, workspaceId, key, refs, ago(opts.createdDaysAgo ?? 0)],
  )
  if (refs === 0 && opts.unreferencedDaysAgo !== undefined) {
    await query(`UPDATE file SET unreferenced_at = $2 WHERE id = $1`, [id, ago(opts.unreferencedDaysAgo)])
  }
  await memory.put(key, new Uint8Array([1, 2, 3]))
  return { id, key, workspaceId }
}

/** 끝까지 돈다 — 개발 DB 에 예전 시험이 남긴 줄이 많으면 한 판(200)에 내 줄이 안 닿을 수 있다. */
async function drain(options: Parameters<typeof runFileGc>[1] = {}): Promise<{ deleted: number; leaked: number; blocked: number }> {
  let deleted = 0
  let leaked = 0
  let blocked = 0
  for (let i = 0; i < 200; i++) {
    const r = await runFileGc(new Date(), options)
    deleted += r.deleted
    leaked += r.leaked
    blocked += r.blocked
    if (!r.more) return { deleted, leaked, blocked }
  }
  throw new Error('판이 끝나지 않는다')
}

const exists = async (id: string): Promise<boolean> => (await query(`SELECT 1 FROM file WHERE id = $1`, [id])).length === 1
const staleDays = FILE_GC_GRACE_DAYS + 1

describe('file GC (GC-1)', () => {
  test('① 시계 트리거 — 0 → 1 → 0 이면 새로 · 0 보다 크면 NULL · 넣을 때 0 이면 지금 · 0 → 0 은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const at = async (id: string) => (await query<{ u: Date | null }>(`SELECT unreferenced_at AS u FROM file WHERE id = $1`, [id]))[0]!.u

    const born = await makeFile(workspaceId)
    const first = await at(born.id)
    assert.ok(first !== null && Math.abs(first.getTime() - Date.now()) < 60_000, '0 으로 넣으면 지금')
    const held = await makeFile(workspaceId, { refs: 2 })
    assert.equal(await at(held.id), null, '0 보다 크게 넣으면 NULL')

    await query(`UPDATE file SET unreferenced_at = $2 WHERE id = $1`, [born.id, ago(30)])
    await query(`UPDATE file SET ref_count = 0 WHERE id = $1`, [born.id])
    assert.ok(Math.abs((await at(born.id))!.getTime() - ago(30).getTime()) < 60_000, '0 → 0 은 시계를 밀지 않는다')

    await query(`UPDATE file SET ref_count = 1 WHERE id = $1`, [born.id])
    assert.equal(await at(born.id), null, '0 → 1 이면 NULL')
    await query(`UPDATE file SET ref_count = 0 WHERE id = $1`, [born.id])
    assert.ok(Math.abs((await at(born.id))!.getTime() - Date.now()) < 60_000, '1 → 0 이면 새로 지금')
  })

  test('② 유예 안은 남기고 넘으면 줄 · 바이트 둘 다 지운다 · 참조가 있으면 오래돼도 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const inside = await makeFile(workspaceId, { unreferencedDaysAgo: FILE_GC_GRACE_DAYS - 1 })
    const over = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    const held = await makeFile(workspaceId, { refs: 1, createdDaysAgo: 90 })
    const result = await drain()
    assert.ok(result.deleted >= 1)
    assert.equal(await exists(over.id), false, '유예를 넘은 줄은 지워진다')
    assert.equal(bytes.has(over.key), false, '바이트도')
    assert.equal(await exists(inside.id), true, '유예 안은 남는다')
    assert.equal(bytes.has(inside.key), true)
    assert.equal(await exists(held.id), true, '참조가 있으면 남는다(FS1)')
    assert.equal(bytes.has(held.key), true)
  })

  test('③ ★ 오래전에 만들었지만 방금 0 이 된 파일은 남는다(시계는 created_at 이 아니다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const old = await makeFile(workspaceId, { refs: 1, createdDaysAgo: 60 })
    await query(`UPDATE file SET ref_count = 0 WHERE id = $1`, [old.id])
    await drain()
    assert.equal(await exists(old.id), true, '마지막 참조를 방금 뗀 오래된 파일은 지우지 않는다')
    assert.equal(bytes.has(old.key), true)
    // 유예가 지나면 지워진다
    await query(`UPDATE file SET unreferenced_at = $2 WHERE id = $1`, [old.id, ago(staleDays)])
    await drain()
    assert.equal(await exists(old.id), false)
  })

  test('④ ★ ref_count 밖의 참조 — 커스텀 이모지(지운 것도) · AI 대화 첨부의 출처는 남는다 · API 올리기 세션은 함께 간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner } = await makeFixture()
    const emoji = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    const deletedEmoji = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    for (const [file, name, deletedAt] of [[emoji, 'gc_a', null], [deletedEmoji, 'gc_b', new Date()]] as const) {
      await query(`INSERT INTO custom_emoji (id, workspace_id, name, file_id, created_by, deleted_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
        randomUUID(), workspaceId, name, file.id, owner.userId, deletedAt,
      ])
    }

    const source = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    const page = randomUUID()
    await query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'f4', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [page, workspaceId],
    )
    const attachment = randomUUID()
    await query(
      `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, session_id, message_id, name, format, bytes, content, source_page_id, source_file_id)
       VALUES ($1, $2, $3, NULL, NULL, '메모.txt', 'text', 16, '망고', $4, $5)`,
      [attachment, workspaceId, owner.userId, page, source.id],
    )

    const upload = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    await query(
      `INSERT INTO api_file_upload (id, workspace_id, user_id, status, filename, content_type, content_length, file_id, created_at, last_edited_at, expires_at)
       VALUES ($1, $2, $3, 'uploaded', 'a.png', 'image/png', 3, $1, now() - interval '2 days', now() - interval '2 days', now() - interval '1 day')`,
      [upload.id, workspaceId, owner.userId],
    )

    await drain()
    for (const kept of [emoji, deletedEmoji, source]) {
      assert.equal(await exists(kept.id), true, '다른 곳이 가리키는 파일은 남는다')
      assert.equal(bytes.has(kept.key), true)
    }
    assert.equal((await query(`SELECT 1 FROM ai_chat_attachment WHERE id = $1`, [attachment])).length, 1, 'CASCADE 로 대화 첨부 줄이 사라지지 않는다')
    assert.equal(await exists(upload.id), false, 'API 올리기 세션의 파일은 지워진다')
    assert.equal((await query(`SELECT 1 FROM api_file_upload WHERE id = $1`, [upload.id])).length, 0, '세션 줄도 함께')
    assert.equal(bytes.has(upload.key), false)

    // 대화 첨부 줄이 자기 정리 잡으로 사라지면 그 뒤 이 잡이 줍는다
    await query(`DELETE FROM ai_chat_attachment WHERE id = $1`, [attachment])
    await drain()
    assert.equal(await exists(source.id), false)
  })

  test('⑤ ★ 잠근 뒤 다시 보기 — 고른 뒤 참조가 생기면 지우지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const file = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    let picked = false
    await drain({
      afterPick: async (tx, ids) => {
        if (!ids.includes(file.id)) return
        picked = true
        await tx.query(`UPDATE file SET ref_count = 1 WHERE id = $1`, [file.id])
      },
    })
    assert.equal(picked, true, '내 줄이 골라졌다')
    assert.equal(await exists(file.id), true, '그사이 참조가 생겼으면 남는다')
    assert.equal(bytes.has(file.key), true)
  })

  test('⑤ 남이 잡은 줄은 건너뛴다 · 놓으면 다음 판이 지운다 · 두 번 돌면 둘째는 0', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const file = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    let release!: () => void
    let locked!: () => void
    const hold = new Promise<void>((r) => (release = r))
    const lockedP = new Promise<void>((r) => (locked = r))
    const other = withTransaction(async (tx) => {
      await tx.query(`SELECT id FROM file WHERE id = $1 FOR UPDATE`, [file.id])
      locked()
      await hold
    })
    try {
      await lockedP
      await drain()
      assert.equal(await exists(file.id), true, '잡힌 줄은 건너뛴다')
    } finally {
      // 시험이 실패해도 잠금을 놓는다 — 아니면 두 번째 트랜잭션이 쥔 채 node 가 끝나지 않는다
      release()
      await other
    }
    const run = await drain()
    assert.ok(run.deleted >= 1)
    assert.equal(await exists(file.id), false)
    assert.equal((await drain()).deleted, 0, '둘째 판은 할 것이 없다')
  })

  test('⑤ ★ 목록에 없던 FK 참조가 있는 파일은 남고(blocked) 같은 판의 다른 파일은 지워진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner } = await makeFixture()
    const guarded = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    const free = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    // DDL 없이 — 다시 확인한 뒤 지우기 직전에 같은 트랜잭션에서 FK 참조(커스텀 이모지 줄)가 생긴 것을 흉내 낸다
    const result = await drain({
      beforeDelete: async (tx, ids) => {
        if (!ids.includes(guarded.id)) return
        await tx.query(`INSERT INTO custom_emoji (id, workspace_id, name, file_id, created_by) VALUES ($1, $2, 'gc_fk', $3, $4)`, [
          randomUUID(), workspaceId, guarded.id, owner.userId,
        ])
      },
    })
    assert.equal(result.blocked, 1, 'blocked 가 센다')
    assert.equal(await exists(guarded.id), true, 'FK 로 막힌 파일은 남는다')
    assert.equal(bytes.has(guarded.key), true)
    assert.equal((await query(`SELECT 1 FROM custom_emoji WHERE file_id = $1`, [guarded.id])).length, 1, '이모지 줄은 함께 커밋된다')
    assert.equal(await exists(free.id), false, '같은 판의 다른 파일은 지워진다')
    assert.equal(bytes.has(free.key), false)
  })

  test('⑤ 바이트 지우기가 실패해도 판은 끝난다(줄은 지워지고 새는 것으로 센다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    const file = await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    failing.add(file.key)
    try {
      const result = await drain()
      assert.ok(result.leaked >= 1)
      assert.equal(await exists(file.id), false)
    } finally {
      failing.delete(file.key)
    }
  })

  test('⑤ 한 판의 상한과 more', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId } = await makeFixture()
    await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    await makeFile(workspaceId, { unreferencedDaysAgo: staleDays })
    const first = await runFileGc(new Date(), { batch: 1 })
    assert.equal(first.deleted, 1)
    assert.equal(first.more, true)
    await drain()
  })
})
