/**
 * 공개 페이지를 내 워크스페이스로 복제 (DU-1 · F-06-08 · DB · 정본 §3.3 끝 [보강 DU-1])
 *
 *   ① 나무 · 본문 차례 · 파일이 받는 쪽의 새 행(`ref_count`) · 제한된 하위는 빠진다 · ★ 원본 id 가 사본 어디에도 없다 · ★ 원본의 행은 그대로
 *   ② ★ 허용 — 링크 끔 · 정책 끔(같은 워크스페이스면 된다) · 게스트 · 만료 · 해제 · 테이크다운 · 제한된 페이지 · 데이터베이스
 *   ③ 상한 — 페이지 · 블록 · 파일 바이트. 넘으면 아무것도 없다
 *   ④ 실패하면 페이지도 파일 행도 객체도 남지 않는다
 *   ⑤ 라우트의 몸 — 201 · 400 · 403 · 404 · 410 · 429
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, setPageCover, setPageIcon, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { pageMentionRun, textRun, userMentionRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { query, queryOne } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId, WorkspaceId } from '../ids.ts'
import { stopInheriting } from '../permissions/acl.ts'
import { duplicateTargetsOf } from '../../app/p/duplicate-messages.ts'
import { reset } from '../rate-limit.ts'
import { listWorkspacesForUser } from '../workspace/list.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { duplicatePublicResponse } from './duplicate-public-http.ts'
import { duplicatePublicPage, MAX_DUPLICATE_FILE_BYTES, type DuplicatePublicResult } from './duplicate-public.ts'
import { sourceKey } from './duplicate-public-remap.ts'
import { publishPage, unpublishPage, updatePublicLink } from './public-link.ts'
import { readPublicPage } from './public-read.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

/** 메모리 저장소 — `onPut` 으로 실패를 만들고 `huge` 로 큰 파일을 흉내 낸다. */
const objects = new Map<string, Uint8Array>()
const huge = new Set<string>()
let onPut: ((key: string) => Promise<void>) | null = null
const storage: FileStorage = {
  kind: 'memory',
  async put(key, bytes) {
    await onPut?.(key)
    objects.set(key, bytes)
  },
  async read(key) {
    return huge.has(key) ? new Uint8Array(MAX_DUPLICATE_FILE_BYTES + 1) : (objects.get(key) ?? null)
  },
  async remove(key) {
    objects.delete(key)
  },
}

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(storage)
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { getValkey } = await import('../valkey.ts')
    getValkey().disconnect()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

async function office(name: string) {
  const ws = await createBareWorkspace(name)
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  return { ws, boss }
}

const PNG = (fill: number): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, fill, fill, fill, fill])

async function fileOf(by: Actor, fill: number): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: PNG(fill), mime: 'image/png', originalName: `그림${fill}.png` })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

const pageNamed = async (by: Actor, title: string, parent?: BlockId): Promise<BlockId> =>
  (await createPage(by.ctx, parent === undefined ? { privateTop: true, title: titleFromPlainText(title) } : { parentPageId: parent, title: titleFromPlainText(title) })).id

const para = (...title: ReturnType<typeof textRun>[]): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title })
const imageOf = (fileId: string): EditorBlock => ({ id: randomUUID(), type: 'image', title: [], properties: { source: { type: 'file', file_id: fileId } } })
const refOf = (id: string): EditorBlock => ({ id, type: 'page', title: [] })

async function write(by: Actor, pageId: BlockId, blocks: readonly EditorBlock[]): Promise<void> {
  const saved = await savePageBody(by.ctx, pageId, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
}

/** 게시하고 복제를 켠다(켜지 않으려면 `allow: false`). */
async function share(by: Actor, pageId: string, allow = true): Promise<string> {
  const published = await publishPage(by.ctx, pageId)
  assert.ok(published.ok, JSON.stringify(published))
  assert.equal(published.value.allowDuplicate, false, '기본은 꺼짐')
  if (allow) {
    const updated = await updatePublicLink(by.ctx, pageId, { allowDuplicate: true })
    assert.ok(updated.ok && updated.value.allowDuplicate, JSON.stringify(updated))
  }
  return published.value.token!
}

function done(result: DuplicatePublicResult) {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}

const refused = (result: DuplicatePublicResult): string => (result.ok ? '성공' : result.reason)

const count = async (ws: WorkspaceId): Promise<{ blocks: number; files: number }> => ({
  blocks: Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1`, [ws])).n),
  files: Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM file WHERE workspace_id = $1`, [ws])).n),
})

const rowsOf = async (ws: WorkspaceId): Promise<string> =>
  JSON.stringify(
    await Promise.all([
      query(`SELECT * FROM block WHERE workspace_id = $1 ORDER BY id`, [ws]),
      query(`SELECT * FROM file WHERE workspace_id = $1 ORDER BY id`, [ws]),
    ]),
  )

const childrenOf = (pageId: string) =>
  query<{ id: string; type: string; properties: Record<string, unknown>; format: Record<string, unknown> }>(
    `SELECT id, type, properties, format FROM block WHERE parent_id = $1 AND lifecycle = 'live' ORDER BY order_key COLLATE "C"`,
    [pageId],
  )

const titleOf = (row: { properties: Record<string, unknown> }): string => ((row.properties.title ?? []) as { plain_text: string }[]).map((r) => r.plain_text).join('')

// ── ① 복제 ────────────────────────────────────────────────────────────

describe('① 나무 · 본문 · 파일', () => {
  test('★ 볼 수 있는 것만 · 받는 쪽의 새 id · 원본은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('복제 원본')
    const target = await office('복제 받는 곳')
    const boss = source.boss

    const root = await pageNamed(boss, '원본 뿌리')
    const child = await pageNamed(boss, '하위', root)
    const secret = await pageNamed(boss, '닫힌 하위 비밀', root)
    const grand = await pageNamed(boss, '손자', child)
    const image = await fileOf(boss, 1)
    const iconFile = await fileOf(boss, 2)
    const coverFile = await fileOf(boss, 3)
    const secretFile = await fileOf(boss, 4)
    const database = await createDatabase(boss.ctx, { name: '표', privateTop: true })
    assert.ok(database.ok)

    await setPageIcon(boss.ctx, root, { type: 'file', file_id: iconFile })
    await setPageCover(boss.ctx, root, { type: 'file', file_id: coverFile })
    await write(boss, grand, [para(textRun('손자 글'), pageMentionRun(root)), imageOf(image)])
    await write(boss, child, [para(textRun('하위 글')), refOf(grand)])
    await write(boss, secret, [para(textRun('비밀 글')), imageOf(secretFile)])
    await write(boss, root, [
      para(textRun('첫 줄 '), userMentionRun(boss.userId), textRun(' '), pageMentionRun(secret), textRun(' '), pageMentionRun(child)),
      imageOf(image),
      imageOf(image),
      { id: randomUUID(), type: 'toggle', title: [textRun('접기')], children: [refOf(child)] },
      refOf(secret),
      para(textRun('끝 줄')),
    ])
    assert.ok((await stopInheriting(boss.ctx, secret)).ok)
    const token = await share(boss, root)

    const before = await rowsOf(source.ws)
    const value = done(await duplicatePublicPage(target.boss.ctx, { token }))
    assert.deepEqual([value.pages, value.skippedDatabases, value.skippedFiles], [3, 0, 0])
    assert.equal(await rowsOf(source.ws), before, '원본의 행은 하나도 바뀌지 않는다')

    const top = await queryOne<{ workspace_id: string; parent_type: string; owner_user_id: string; properties: Record<string, unknown>; format: Record<string, { file_id: string }> }>(
      `SELECT workspace_id, parent_type, owner_user_id, properties, format FROM block WHERE id = $1`,
      [value.pageId],
    )
    assert.deepEqual([top.workspace_id, top.parent_type, top.owner_user_id], [target.ws, 'workspace', target.boss.userId])
    assert.equal(titleOf(top), '원본 뿌리', '꼬리표를 붙이지 않는다')

    const blocks = await childrenOf(value.pageId)
    assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'image', 'image', 'toggle', 'paragraph'])
    assert.match(titleOf(blocks[0]!), /^첫 줄 @대표 비공개 페이지 /)
    assert.equal(titleOf(blocks[4]!), '끝 줄')
    const [childCopy] = await childrenOf(blocks[3]!.id)
    assert.equal(childCopy!.type, 'page')
    assert.equal(titleOf(childCopy!), '하위')
    const grandCopy = (await childrenOf(childCopy!.id)).find((b) => b.type === 'page')!
    assert.equal(titleOf(grandCopy), '손자')

    // 파일 — 같은 원본은 하나 · 받는 쪽의 새 행 · 참조 수(이미지 블록 셋 · 아이콘 · 커버)
    const files = await query<{ id: string; ref_count: number; storage_key: string; original_name: string }>(
      `SELECT id, ref_count, storage_key, original_name FROM file WHERE workspace_id = $1 ORDER BY original_name`,
      [target.ws],
    )
    assert.deepEqual(files.map((f) => [f.original_name, f.ref_count]), [['그림1.png', 3], ['그림2.png', 1], ['그림3.png', 1]])
    for (const file of files) assert.ok(objects.has(file.storage_key))
    const imageCopy = (blocks[1]!.properties.source as { file_id: string }).file_id
    assert.equal(imageCopy, files[0]!.id)
    assert.equal(top.format.page_icon!.file_id, files[1]!.id)
    assert.equal(top.format.page_cover!.file_id, files[2]!.id)

    // ★ 원본의 어떤 id 도 사본 쪽 행에 없다(하이픈 유무 모두)
    const copied = (await rowsOf(target.ws)).toLowerCase()
    const sourceIds = [
      source.ws, boss.userId, database.value.id,
      ...(await query<{ id: string }>(`SELECT id FROM block WHERE workspace_id = $1 UNION ALL SELECT id FROM file WHERE workspace_id = $1`, [source.ws])).map((r) => r.id),
    ]
    for (const id of sourceIds) {
      assert.ok(!copied.includes(String(id).toLowerCase()), `원본 id 가 남았다: ${id}`)
      assert.ok(!copied.includes(sourceKey(String(id))), `원본 id 가 남았다(하이픈 없이): ${id}`)
    }
    assert.ok(!copied.includes('비밀'), '닫힌 하위의 글 · 제목은 오지 않는다')

    // 원본을 고쳐도 사본은 그대로
    await write(boss, child, [para(textRun('고친 글')), refOf(grand)])
    assert.equal(titleOf((await childrenOf(childCopy!.id))[0]!), '하위 글')
  })

  test('하위 페이지를 뿌리로 · 인라인 데이터베이스는 빼고 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('하위 원본')
    const target = await office('하위 받는 곳')
    const root = await pageNamed(source.boss, '뿌리')
    const child = await pageNamed(source.boss, '가지', root)
    const { createInlineDatabase } = await import('../database/database.ts')
    const inline = await createInlineDatabase(source.boss.ctx, { parentPageId: child })
    assert.ok(inline.ok, JSON.stringify(inline))
    const token = await share(source.boss, root)
    const value = done(await duplicatePublicPage(target.boss.ctx, { token, pageId: child }))
    assert.deepEqual([value.pages, value.skippedDatabases], [1, 1])
    assert.equal(titleOf(await queryOne<{ properties: Record<string, unknown> }>(`SELECT properties FROM block WHERE id = $1`, [value.pageId])), '가지')
    assert.deepEqual((await childrenOf(value.pageId)).filter((b) => b.type === 'database'), [])
  })
})

// ── ② 허용 ────────────────────────────────────────────────────────────

describe('② ★ 누가 · 언제', () => {
  test('링크가 꺼졌으면 not_allowed · 정책이 꺼졌으면 다른 워크스페이스만 막는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('정책 원본')
    const target = await office('정책 받는 곳')
    const root = await pageNamed(source.boss, '정책')
    const token = await share(source.boss, root, false)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'not_allowed')
    assert.equal(refused(await duplicatePublicPage(source.boss.ctx, { token })), 'not_allowed', '같은 워크스페이스도 링크의 허용은 본다')

    assert.ok((await updatePublicLink(source.boss.ctx, root, { allowDuplicate: true })).ok)
    await query(`INSERT INTO security_policy (workspace_id, allow_duplicate_to_other_workspace) VALUES ($1, false)`, [source.ws])
    const view = await readPublicPage(token)
    assert.ok(view.ok && view.value.allowDuplicate === false, '화면이 보는 효과값')
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'not_allowed')
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })
    done(await duplicatePublicPage(source.boss.ctx, { token }))

    await query(`UPDATE security_policy SET allow_duplicate_to_other_workspace = true WHERE workspace_id = $1`, [source.ws])
    done(await duplicatePublicPage(target.boss.ctx, { token }))
  })

  test('게스트 · 해제 · 만료 · 테이크다운 · 제한된 하위 · 게시 루트 밖 · 데이터베이스', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('거절 원본')
    const target = await office('거절 받는 곳')
    const guest = await joinAs(target.ws, await createUser('손님'), 'guest')
    const root = await pageNamed(source.boss, '거절')
    const cut = await pageNamed(source.boss, '닫힘', root)
    const outside = await pageNamed(source.boss, '밖')
    await write(source.boss, root, [refOf(cut)])
    assert.ok((await stopInheriting(source.boss.ctx, cut)).ok)
    const token = await share(source.boss, root)

    assert.equal(refused(await duplicatePublicPage(guest.ctx, { token })), 'forbidden')
    // 복제 화면의 고르기(DU-2) — 게스트만인 워크스페이스는 없다
    assert.deepEqual(duplicateTargetsOf(await listWorkspacesForUser(guest.userId)), [])
    assert.deepEqual(duplicateTargetsOf(await listWorkspacesForUser(target.boss.userId)).map((w) => w.workspaceId), [target.ws])
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token, pageId: cut })), 'not_found')
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token, pageId: outside })), 'not_found')
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token, pageId: 'x' })), 'not_found')
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token: 'x'.repeat(32) })), 'not_found')

    await query(`UPDATE public_link SET expires_at = now() - interval '1 minute' WHERE node_id = $1`, [root])
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'expired')
    await query(`UPDATE public_link SET expires_at = NULL WHERE node_id = $1`, [root])

    await query(`UPDATE block SET moderation_state = 'taken_down'::moderation_state WHERE id = $1`, [root])
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'not_found')
    await query(`UPDATE block SET moderation_state = 'none'::moderation_state WHERE id = $1`, [root])

    assert.ok((await unpublishPage(source.boss.ctx, root)).ok)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'not_found')

    const database = await createDatabase(source.boss.ctx, { name: '표', privateTop: true })
    assert.ok(database.ok)
    const databaseToken = await share(source.boss, database.value.id)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token: databaseToken })), 'unsupported')
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })
  })
})

// ── ③ 상한 ────────────────────────────────────────────────────────────

describe('③ 상한 — 넘으면 아무것도 만들지 않는다', () => {
  test('페이지 50 까지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('페이지 상한')
    const target = await office('페이지 상한 받는 곳')
    const root = await pageNamed(source.boss, '많은')
    for (let i = 0; i < 50; i += 1) await pageNamed(source.boss, `하위 ${i}`, root)
    const token = await share(source.boss, root)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'too_large')
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })
  })

  test('블록 2,000 까지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('블록 상한')
    const target = await office('블록 상한 받는 곳')
    const root = await pageNamed(source.boss, '긴')
    await write(source.boss, root, Array.from({ length: 2001 }, () => para(textRun('줄'))))
    const token = await share(source.boss, root)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'too_large')
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })
  })

  test('파일 바이트의 합 — 써 둔 객체도 지운다 · 읽지 못한 파일은 블록을 빼고 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('파일 상한')
    const target = await office('파일 상한 받는 곳')
    const root = await pageNamed(source.boss, '큰 파일')
    const small = await fileOf(source.boss, 1)
    const big = await fileOf(source.boss, 2)
    await write(source.boss, root, [imageOf(small), imageOf(big)])
    const token = await share(source.boss, root)
    const { storage_key: bigKey } = await queryOne<{ storage_key: string }>(`SELECT storage_key FROM file WHERE id = $1`, [big])

    const objectsBefore = objects.size
    huge.add(bigKey)
    assert.equal(refused(await duplicatePublicPage(target.boss.ctx, { token })), 'too_large')
    huge.delete(bigKey)
    assert.equal(objects.size, objectsBefore)
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })

    const bytes = objects.get(bigKey)!
    objects.delete(bigKey)
    const value = done(await duplicatePublicPage(target.boss.ctx, { token }))
    objects.set(bigKey, bytes)
    assert.equal(value.skippedFiles, 1)
    assert.deepEqual((await childrenOf(value.pageId)).map((b) => b.type), ['image'])
  })
})

// ── ④ 실패 ────────────────────────────────────────────────────────────

describe('④ 실패하면 아무것도 남지 않는다', () => {
  async function scene() {
    const source = await office('실패 원본')
    const target = await office('실패 받는 곳')
    const root = await pageNamed(source.boss, '실패')
    await pageNamed(source.boss, '하위', root)
    const first = await fileOf(source.boss, 1)
    const second = await fileOf(source.boss, 2)
    const child = (await childrenOf(root))[0]!.id
    await write(source.boss, root, [imageOf(first), imageOf(second), refOf(child)])
    return { target, token: await share(source.boss, root) }
  }

  test('둘째 파일 쓰기가 실패 — 첫 객체도 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { target, token } = await scene()
    const objectsBefore = objects.size
    let puts = 0
    onPut = async () => {
      if ((puts += 1) === 2) throw new Error('저장 실패')
    }
    await assert.rejects(() => duplicatePublicPage(target.boss.ctx, { token }), /저장 실패/)
    onPut = null
    assert.equal(objects.size, objectsBefore)
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 0 })
  })

  test('받는 쪽 트랜잭션 안의 실패 — 페이지도 파일 행도 객체도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { target, token } = await scene()
    const objectsBefore = objects.size
    // 둘째 파일의 id 로 행을 미리 심어 트랜잭션 안의 INSERT 가 부딪히게 한다
    const planted: string[] = []
    let puts = 0
    onPut = async (key) => {
      if ((puts += 1) !== 2) return
      const id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=[^/]*$)/.exec(key)![0]
      await query(
        `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, ref_count, uploaded_by, created_at)
         SELECT $1, id, region_id, $3, 'image/png', 1, 0, $4, now() FROM workspace WHERE id = $2`,
        [id, target.ws, `planted/${id}`, target.boss.userId],
      )
      planted.push(id)
    }
    await assert.rejects(() => duplicatePublicPage(target.boss.ctx, { token }), /duplicate key|file_pkey/)
    onPut = null
    assert.equal(planted.length, 1)
    assert.equal(objects.size, objectsBefore)
    assert.deepEqual(await count(target.ws), { blocks: 0, files: 1 })
    await query(`DELETE FROM file WHERE id = $1`, [planted[0]])
  })
})

// ── ⑤ 라우트의 몸 ─────────────────────────────────────────────────────

describe('⑤ 라우트의 몸', () => {
  const request = (body: unknown) => new Request('http://x.invalid', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })

  test('201 · 400 · 403 · 404 · 410 · 429', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const source = await office('라우트 원본')
    const target = await office('라우트 받는 곳')
    const root = await pageNamed(source.boss, '라우트')
    const token = await share(source.boss, root, false)
    const ctx = target.boss.ctx
    const call = async (body: unknown) => {
      const response = await duplicatePublicResponse(ctx, request(body))
      return { status: response.status, body: (await response.json()) as Record<string, unknown>, headers: response.headers }
    }

    for (const bad of ['{', {}, { token: 1 }, { token, pageId: 1 }]) assert.equal((await call(bad)).status, 400)
    assert.deepEqual([(await call({ token })).status, (await call({ token: 'y'.repeat(32) })).status], [403, 404])
    assert.ok((await updatePublicLink(source.boss.ctx, root, { allowDuplicate: true })).ok)
    const made = await call({ token })
    assert.equal(made.status, 201)
    assert.deepEqual(Object.keys(made.body).sort(), ['pageId', 'pages', 'skippedDatabases', 'skippedFiles'])
    await query(`UPDATE public_link SET expires_at = now() - interval '1 minute' WHERE node_id = $1`, [root])
    assert.equal((await call({ token })).status, 410)

    // 스무 번까지 — 위에서 여덟 번을 썼다
    for (let i = 8; i < 20; i += 1) assert.notEqual((await call({})).status, 429)
    const limited = await call({ token })
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers.get('retry-after')) > 0)
    await reset('public-duplicate', ctx.userId)
  })
})
