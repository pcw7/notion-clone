/**
 * 게시한 페이지의 암호 (UL-1 · F-06-07 · F-06-08 · DB · 정본 §3.3 끝 [보강 UL-1])
 *
 *   ① 설정 — `manage_perm` 만 · 상태에는 `hasPassword` 만(바꿀 수 있는 사람에게만) · 감사에 암호가 없다 · 껐다 켜도 남는다
 *   ② ★ 모든 공개 길이 연 표시 없이 닫히고 있으면 열린다 — 화면 · 하위 · 사이트 주소 · 파일 · 이모지 · 표의 재료 · 복제 · 신고
 *   ③ ★ 다른 게시가 펼치는 동기화 블록 — 암호가 있는 원본은 연 사람에게만
 *   ④ 여는 시도 — 맞음 · 틀림 · 지나감 · 방문자 10번 · 링크 200번 · 제한에 걸려도 이미 연 사람은 본다 · 암호를 바꾸면 죽는다
 *   ⑤ 색인 · 만료 · 하루 지난 실패 줄
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { customEmojiMentionRun, textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { query, queryOne } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createCustomEmoji } from '../emoji/custom-emoji.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId, WorkspaceId } from '../ids.ts'
import { submitReport } from '../moderation/report.ts'
import { runDataRetention } from '../notification/retention.ts'
import { grantAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { resolvePublicPage } from '../testing/public-page.ts'
import { duplicatePublicPage } from './duplicate-public.ts'
import { readPublicDatabaseCopy } from './public-database-copy.ts'
import { readPublicBlockFile, findPublicEmojiFile } from './public-file.ts'
import { publishPage, readPublishState, unpublishPage, updatePublicLink } from './public-link.ts'
import { readPublicPage, readSitePage } from './public-read.ts'
import { issueUnlock, NO_UNLOCK, unlockCookieName, type Unlocks } from './public-unlock.ts'
import { UNLOCK_LINK_LIMIT, UNLOCK_VISITOR_LIMIT, unlockPublicLink } from './public-unlock-attempt.ts'
import { setSiteDomain } from './site.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
process.env.AUTH_SECRET ??= 'db-test-secret-0123456789abcdef'
let skipReason = ''
const made: WorkspaceId[] = []
const objects = new Map<string, Uint8Array>()
const storage: FileStorage = {
  kind: 'memory',
  async put(key, bytes) {
    objects.set(key, bytes)
  },
  async read(key) {
    return objects.get(key) ?? null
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
    // 이 시험이 만든 워크스페이스만 닫는다
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [made])
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { getValkey } = await import('../valkey.ts')
    getValkey().disconnect()
  }
})

function value<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}
const reasonOf = (r: { ok: boolean; reason?: string }) => (r.ok ? 'ok' : r.reason)

const PASSWORD = '열려라 참깨'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7, 7])
const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)] })
const visitor = (label: string = randomUUID()) => ({ ip: null, userAgent: label })

async function office() {
  const ws = await createBareWorkspace(`암호 ${randomUUID().slice(0, 6)}`)
  made.push(ws)
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  return { ws, boss, member }
}

const pageNamed = async (by: Actor, title: string, parent?: BlockId): Promise<BlockId> =>
  (await createPage(by.ctx, parent === undefined ? { privateTop: true, title: titleFromPlainText(title) } : { parentPageId: parent, title: titleFromPlainText(title) })).id

async function write(by: Actor, pageId: BlockId, blocks: EditorBlock[]): Promise<void> {
  const saved = await savePageBody(by.ctx, pageId, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
}

/** 이 토큰에 연 표시를 가진 방문자 — 지금 DB 의 해시로 만든다. */
async function unlockedOf(token: string): Promise<Unlocks> {
  const { password_hash } = await queryOne<{ password_hash: string }>(`SELECT password_hash FROM public_link WHERE token = $1`, [token])
  const cookie = issueUnlock(token, password_hash)
  return { get: (name) => (name === unlockCookieName(token) ? cookie : undefined) }
}

async function publishWithPassword(by: Actor, nodeId: string, password = PASSWORD): Promise<string> {
  const token = value(await publishPage(by.ctx, nodeId)).token!
  value(await updatePublicLink(by.ctx, nodeId, { password }))
  return token
}

describe('① 설정 (UL-1)', () => {
  test('★ manage_perm 만 바꾼다 · hasPassword 는 그 사람에게만 · 해시는 argon2id · 감사에 암호가 없다 · 껐다 켜도 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, member } = await office()
    const doc = await pageNamed(boss, '설정 문서')
    assert.equal(value(await publishPage(boss.ctx, doc)).hasPassword, false)
    for (const bad of ['abc', 'a'.repeat(129), 42, '']) {
      assert.equal(reasonOf(await updatePublicLink(boss.ctx, doc, { password: bad })), 'invalid_input', String(bad).slice(0, 10))
    }
    assert.equal(reasonOf(await updatePublicLink(member.ctx, doc, { password: PASSWORD })), 'not_found')
    const state = value(await updatePublicLink(boss.ctx, doc, { password: PASSWORD }))
    assert.equal(state.hasPassword, true)
    assert.ok(!JSON.stringify(state).includes('argon2'), '해시를 내보내지 않는다')

    const { password_hash } = await queryOne<{ password_hash: string }>(`SELECT password_hash FROM public_link WHERE node_id = $1`, [doc])
    assert.ok(password_hash.startsWith('$argon2id$v=19$'))

    value(await unpublishPage(boss.ctx, doc))
    assert.equal(value(await publishPage(boss.ctx, doc)).hasPassword, true, '껐다 켜도 남는다')
    assert.equal(value(await updatePublicLink(boss.ctx, doc, { password: null })).hasPassword, false)

    const audits = await query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM audit_event WHERE workspace_id = $1 AND event_type = 'page.publish_changed' AND metadata ->> 'change' = 'password' ORDER BY occurred_at`,
      [ws],
    )
    assert.deepEqual(audits.map((a) => a.metadata.set), [true, false])
    const all = JSON.stringify(await query(`SELECT metadata FROM audit_event WHERE workspace_id = $1`, [ws]))
    assert.ok(!all.includes(PASSWORD) && !all.includes('argon2'), '감사 어디에도 암호 · 해시가 없다')
  })

  test('★ manage_perm 이 없는 사람의 상태에는 hasPassword 칸이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, member } = await office()
    const shared = await pageNamed(boss, '보기만 주는 문서')
    assert.equal((await stopInheriting(boss.ctx, shared)).ok, true)
    assert.equal((await grantAccess(boss.ctx, shared, { type: 'user', id: boss.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(boss.ctx, shared, { type: 'user', id: member.userId }, 'view')).ok, true)
    await publishWithPassword(boss, shared)
    const state = value(await readPublishState(member.ctx, shared))
    assert.equal(state.canManage, false, '준비 — 멤버는 게시를 바꿀 수 없다')
    assert.ok(!('hasPassword' in state))
  })
})

describe('② ★ 모든 공개 길이 연 표시 없이 닫힌다', () => {
  test('화면 · 하위 · 사이트 주소 · 파일 · 이모지 · 표 · 복제 · 신고', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const title = `비밀제목${randomUUID().slice(0, 6)}`
    const root = await pageNamed(boss, title)
    const child = await pageNamed(boss, '비밀 하위', root)
    const uploaded = await uploadFile(boss.ctx, { bytes: PNG, mime: 'image/png', originalName: null })
    assert.ok(uploaded.ok, JSON.stringify(uploaded))
    const emojiFile = await uploadFile(boss.ctx, { bytes: PNG, mime: 'image/png', originalName: null })
    assert.ok(emojiFile.ok)
    const emoji = await createCustomEmoji(boss.ctx, { name: `lock_${randomUUID().slice(0, 6)}`, fileId: emojiFile.file.id })
    assert.ok(emoji.ok, JSON.stringify(emoji))
    const [image, withEmoji] = [randomUUID(), randomUUID()]
    await write(boss, root, [
      { id: image, type: 'image', title: [], properties: { source: { type: 'file', file_id: uploaded.file.id } } } as EditorBlock,
      { id: withEmoji, type: 'paragraph', title: [customEmojiMentionRun(emoji.value.id)] },
      { id: child, type: 'page', title: [] },
    ])
    const db = value(await createDatabase(boss.ctx, { name: '비밀 표', privateTop: true }))
    const token = await publishWithPassword(boss, root)
    const dbToken = await publishWithPassword(boss, db.id)
    value(await updatePublicLink(boss.ctx, root, { allowDuplicate: true, slug: `s${randomUUID().slice(0, 8)}` }))
    const domain = `d${randomUUID().slice(0, 8)}`
    value(await setSiteDomain(boss.ctx, domain))
    const { slug } = await queryOne<{ slug: string }>(`SELECT slug FROM public_link WHERE node_id = $1`, [root])

    const open = await unlockedOf(token)
    const dbOpen = await unlockedOf(dbToken)
    const locked = { ok: false, reason: 'locked', token } as const

    assert.deepEqual(await resolvePublicPage(token), { ok: false, reason: 'locked' })
    // 잠긴 응답에는 토큰 말고 아무것도 없다
    assert.deepEqual(await readPublicPage(token, NO_UNLOCK), locked)
    assert.deepEqual(await readPublicPage(token, NO_UNLOCK, child), locked)
    assert.deepEqual(await readPublicPage(token, NO_UNLOCK, undefined, { window: { m: '2027-01', v: [] } }), locked)
    assert.deepEqual(await readSitePage(domain, slug, NO_UNLOCK), locked)
    assert.deepEqual(await readSitePage(domain, slug, NO_UNLOCK, child), locked)
    // 다른 링크의 연 표시로는 열리지 않는다
    assert.deepEqual(await readPublicPage(token, dbOpen), locked)
    assert.equal(await readPublicBlockFile(token, NO_UNLOCK, image, 'image'), null)
    assert.equal(await findPublicEmojiFile(token, NO_UNLOCK, withEmoji, emoji.value.id), null)
    assert.equal(await readPublicDatabaseCopy(dbToken, NO_UNLOCK, db.id), null)

    const other = await office()
    assert.deepEqual(await duplicatePublicPage(other.boss.ctx, { token, unlocks: NO_UNLOCK }), { ok: false, reason: 'not_found' })
    const report = (unlocks: Unlocks) =>
      submitReport({ token, reason: 'other', detail: '', reporter: visitor(), unlocks })
    assert.deepEqual(await report(NO_UNLOCK), { ok: false, reason: 'not_found' })

    // 연 표시가 있으면 모두 열린다 — 워크스페이스 사람이라는 예외는 없다(위는 모두 연 표시만 본다)
    for (const read of [await readPublicPage(token, open), await readPublicPage(token, open, child), await readSitePage(domain, slug, open), await readSitePage(domain, slug, open, child)]) {
      assert.ok(read.ok, JSON.stringify(read))
    }
    assert.ok((await readPublicBlockFile(token, open, image, 'image')) !== null)
    assert.ok((await findPublicEmojiFile(token, open, withEmoji, emoji.value.id)) !== null)
    assert.ok((await readPublicDatabaseCopy(dbToken, dbOpen, db.id)) !== null)
    assert.equal((await duplicatePublicPage(other.boss.ctx, { token, unlocks: open })).ok, true)
    assert.equal((await report(open)).ok, true)
    assert.ok(ws)
  })

  test('따로 게시한 하위 페이지는 제 링크의 설정을 따른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const root = await pageNamed(boss, '잠긴 루트')
    const child = await pageNamed(boss, '따로 게시한 하위', root)
    await publishWithPassword(boss, root)
    const childToken = value(await publishPage(boss.ctx, child)).token!
    assert.equal((await readPublicPage(childToken, NO_UNLOCK)).ok, true)
  })
})

describe('③ ★ 다른 게시가 펼치는 동기화 블록', () => {
  test('암호가 있는 원본의 글 · 이미지는 그 링크를 연 사람에게만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const mark = `잠긴원본${randomUUID().slice(0, 6)}`
    const png = await uploadFile(boss.ctx, { bytes: PNG, mime: 'image/png', originalName: null })
    assert.ok(png.ok)
    const [original, line, image, copy] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const source = await pageNamed(boss, '원본')
    await write(boss, source, [
      {
        id: original, type: SYNCED_BLOCK_TYPE, title: [], properties: {}, format: {},
        children: [
          { id: line, type: 'paragraph', title: [textRun(mark)] },
          { id: image, type: 'image', title: [], properties: { source: { type: 'file', file_id: png.file.id } } } as EditorBlock,
        ],
      } as EditorBlock,
    ])
    const page = await pageNamed(boss, '사본')
    await write(boss, page, [para('앞'), { id: copy, type: SYNCED_BLOCK_TYPE, title: [], properties: { synced_from: original }, format: {}, children: [] } as EditorBlock])
    const sourceToken = await publishWithPassword(boss, source)
    const pageToken = value(await publishPage(boss.ctx, page)).token!

    const read = await readPublicPage(pageToken, NO_UNLOCK)
    assert.ok(read.ok)
    if (!read.ok) return
    assert.ok(!JSON.stringify(read.value.doc).includes(mark), '잠긴 원본은 펴지 않는다')
    assert.equal(await readPublicBlockFile(pageToken, NO_UNLOCK, image, 'image'), null)

    const held = await unlockedOf(sourceToken)
    const opened = await readPublicPage(pageToken, held)
    assert.ok(opened.ok)
    if (!opened.ok) return
    assert.ok(JSON.stringify(opened.value.doc).includes(mark))
    assert.ok((await readPublicBlockFile(pageToken, held, image, 'image')) !== null)
  })
})

describe('④ 여는 시도', () => {
  test('★ 맞음 · 틀림 · 지나감 · 암호를 바꾸면 연 표시가 죽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, '시도')
    const token = await publishWithPassword(boss, doc)
    const who = visitor()
    assert.deepEqual(await unlockPublicLink(token, '틀린 암호', who), { result: 'wrong' })
    assert.deepEqual(await unlockPublicLink(token, 'ab', who), { result: 'wrong' })
    const opened = await unlockPublicLink(token, PASSWORD, who)
    assert.equal(opened.result, 'opened')
    if (opened.result !== 'opened') return
    const held: Unlocks = { get: (name) => (name === unlockCookieName(token) ? opened.value : undefined) }
    assert.equal((await readPublicPage(token, held)).ok, true)
    const left = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM public_unlock_failure WHERE node_id = $1`, [doc])
    assert.equal(left.n, 2, '맞은 시도는 세지 않는다')

    assert.deepEqual(await unlockPublicLink('AAAAAAAAAAAAAAAAAAAAAA', PASSWORD, who), { result: 'pass' })
    value(await updatePublicLink(boss.ctx, doc, { password: PASSWORD }))
    assert.equal((await readPublicPage(token, held)).ok, false, '같은 암호를 다시 걸어도 죽는다')
    value(await updatePublicLink(boss.ctx, doc, { password: null }))
    assert.deepEqual(await unlockPublicLink(token, PASSWORD, who), { result: 'pass' })
    value(await updatePublicLink(boss.ctx, doc, { password: PASSWORD }))
    value(await unpublishPage(boss.ctx, doc))
    assert.deepEqual(await unlockPublicLink(token, PASSWORD, who), { result: 'pass' }, '해제한 링크')
  })

  test('★ 같은 방문자 10번 틀리면 맞아도 열지 않는다 · 다른 방문자는 된다 · 이미 연 사람은 본다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, '제한')
    const token = await publishWithPassword(boss, doc)
    const held = await unlockedOf(token)
    const who = visitor()
    // 한꺼번에 30번 퍼부어도 상한만큼만 계산한다 — 'wrong' 만이 해시를 계산한 답이다('wait' 는 계산 전에 돌아간다)
    const results = await Promise.all(Array.from({ length: 30 }, () => unlockPublicLink(token, '틀린 암호', who)))
    assert.equal(results.filter((r) => r.result === 'wrong').length, UNLOCK_VISITOR_LIMIT)
    assert.equal(results.filter((r) => r.result === 'wait').length, 30 - UNLOCK_VISITOR_LIMIT)
    const rows = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM public_unlock_failure WHERE node_id = $1`, [doc])
    assert.equal(rows.n, UNLOCK_VISITOR_LIMIT, '넘친 시도는 줄도 남기지 않는다')
    assert.deepEqual(await unlockPublicLink(token, PASSWORD, who), { result: 'wait' })
    assert.equal((await unlockPublicLink(token, PASSWORD, visitor())).result, 'opened')
    assert.equal((await readPublicPage(token, held)).ok, true)
  })

  test('★ 한 링크 200번 — 새 방문자도 맞는 암호로 열지 못한다 · 창 밖의 줄은 세지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, '링크 제한')
    const token = await publishWithPassword(boss, doc)
    await query(
      `INSERT INTO public_unlock_failure (node_id, visitor, at) SELECT $1, md5(i::text) || md5(i::text), now() - interval '16 minutes' FROM generate_series(1, $2::int) AS i`,
      [doc, UNLOCK_LINK_LIMIT],
    )
    assert.equal((await unlockPublicLink(token, PASSWORD, visitor())).result, 'opened', '15분 밖은 세지 않는다')
    await query(`UPDATE public_unlock_failure SET at = now() WHERE node_id = $1`, [doc])
    assert.deepEqual(await unlockPublicLink(token, PASSWORD, visitor()), { result: 'wait' })
  })
})

describe('⑤ 색인 · 만료 · 수명', () => {
  test('암호가 있으면 색인 설정과 무관하게 noindex · 만료가 잠김보다 먼저 · 하루 지난 실패 줄을 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const doc = await pageNamed(boss, '색인')
    const token = value(await publishPage(boss.ctx, doc)).token!
    value(await updatePublicLink(boss.ctx, doc, { robots: 'index' }))
    value(await updatePublicLink(boss.ctx, doc, { password: PASSWORD }))
    const read = await readPublicPage(token, await unlockedOf(token))
    assert.ok(read.ok)
    if (!read.ok) return
    assert.equal(read.value.target.robots, 'noindex')

    await query(`UPDATE public_link SET expires_at = now() - interval '1 minute' WHERE node_id = $1`, [doc])
    assert.deepEqual(await readPublicPage(token, NO_UNLOCK), { ok: false, reason: 'expired' })

    await query(
      `INSERT INTO public_unlock_failure (node_id, visitor, at) VALUES ($1, $2, now() - interval '25 hours'), ($1, $2, now())`,
      [doc, 'a'.repeat(64)],
    )
    const swept = await runDataRetention(new Date(), { workspaces: [ws], partitions: false })
    assert.equal(swept.unlockFailures, 1)
    assert.equal((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM public_unlock_failure WHERE node_id = $1`, [doc])).n, 1)
  })
})
