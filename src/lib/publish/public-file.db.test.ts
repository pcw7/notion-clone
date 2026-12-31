/**
 * 공개 화면의 파일 — 게시 · 공유 6a-2b조각 (F-06-08 · DB)
 *
 * 이 파일이 지키는 것(정본 §3.3 끝 [보강] 공개 화면 ⑨).
 *
 *   ① 열린 페이지의 이미지 블록 · 이미지 아이콘은 그 파일을 준다 — 색인 설정과 함께
 *   ② ★ 블록이 든 페이지가 이 토큰으로 열려야 한다 — 상속을 끊은 하위 · 공개 밖의 페이지의 이미지는 없다
 *   ③ ★ 블록이 **지금** 가리키는 파일만 — 종류가 다르면(이미지 주소로 페이지 · 아이콘 주소로 이미지) 없다 · 이모지 아이콘 · 바깥
 *      주소 이미지는 없다 · 블록에 남의 워크스페이스 파일 id 를 박아도 없다
 *   ④ 해제 · 만료 · 모양이 틀린 id 는 없다
 *   ⑤ ★ 인라인 커스텀 이모지(7c-3c) — 블록 id 로 연다: 그 블록의 제목에 지금 있는 이모지만 · 페이지 제목도 · 닫힌 하위는 없다 · 지우면
 *      없다 · 본문에서 빼면 없다 · 공개 읽기가 이름을 싣는다(지운 것도)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { customEmojiMentionRun, textRun } from '../contracts/rich-text.ts'
import { createCustomEmoji, deleteCustomEmoji } from '../emoji/custom-emoji.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import type { BlockId } from '../ids.ts'
import { stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { readPublicBlockFile } from './public-file.ts'
import { publicEmojiFileResponse } from './public-file-response.ts'
import { publishPage, unpublishPage } from './public-link.ts'
import { readPublicPage } from './public-read.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''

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

// ── 도우미 ────────────────────────────────────────────────────────────

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`

async function office() {
  const ws = await createBareWorkspace('공개 파일')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  return { ws, boss }
}

const PNG = (fill: number): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, fill, fill, fill, fill])

async function fileOf(by: Actor, fill: number): Promise<string> {
  const result = await uploadFile(by.ctx, { bytes: PNG(fill), mime: 'image/png', originalName: null })
  assert.ok(result.ok, JSON.stringify(result))
  return result.file.id
}

const pageNamed = async (by: Actor, title: string, parent?: BlockId): Promise<BlockId> =>
  (await createPage(by.ctx, parent === undefined ? { privateTop: true, title: titleFromPlainText(title) } : { parentPageId: parent, title: titleFromPlainText(title) })).id

/** 이미지 블록 하나(+ 이미 있는 하위 참조)를 본문으로 쓴다. 그 블록의 id. */
async function withImage(by: Actor, pageId: BlockId, source: Record<string, unknown>, refs: readonly string[] = []): Promise<string> {
  const id = crypto.randomUUID()
  const blocks: EditorBlock[] = [
    { id: crypto.randomUUID(), type: 'paragraph', title: [textRun('사진')] },
    { id, type: 'image', title: [], properties: { source } } as EditorBlock,
    ...refs.map((ref) => ({ id: ref, type: 'page', title: [] }) as EditorBlock),
  ]
  const saved = await savePageBody(by.ctx, pageId, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

async function tokenOf(by: Actor, pageId: string): Promise<string> {
  const result = await publishPage(by.ctx, pageId)
  assert.ok(result.ok, JSON.stringify(result))
  return result.value.token!
}

const fillOf = async (token: string, blockId: string, kind: 'image' | 'icon') => {
  const file = await readPublicBlockFile(token, blockId, kind)
  return file === null ? null : file.bytes[8]
}

// ── ① 준다 ────────────────────────────────────────────────────────────

describe('① 열린 페이지의 이미지 · 아이콘', () => {
  test('이미지 블록의 파일 · 이미지 아이콘의 파일 — 색인 설정과 함께', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('사진첩'))
    const image = await withImage(boss, doc, { type: 'file', file_id: await fileOf(boss, 7) })
    const iconFile = await fileOf(boss, 9)
    await query(`UPDATE block SET format = jsonb_set(coalesce(format, '{}'::jsonb), '{page_icon}', $2::jsonb) WHERE id = $1`, [
      doc,
      JSON.stringify({ type: 'file', file_id: iconFile }),
    ])
    const token = await tokenOf(boss, doc)

    const file = await readPublicBlockFile(token, image, 'image')
    assert.ok(file)
    assert.equal(file.mime, 'image/png')
    assert.equal(file.bytes[8], 7)
    assert.equal(file.robots, 'noindex')
    assert.equal(file.aiCrawler, 'deny')
    assert.equal(await fillOf(token, doc, 'icon'), 9)
  })
})

// ── ② 블록이 든 페이지가 열려야 ───────────────────────────────────────

describe('② ★ 블록이 든 페이지가 이 토큰으로 열려야', () => {
  test('열린 하위는 준다 · 상속을 끊은 하위 · 공개 밖의 페이지의 이미지는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('루트'))
    const open = await pageNamed(boss, '열린 하위', doc)
    const cut = await pageNamed(boss, '닫힌 하위', doc)
    const elsewhere = await pageNamed(boss, unique('공개 밖'))
    const openImage = await withImage(boss, open, { type: 'file', file_id: await fileOf(boss, 1) })
    const cutImage = await withImage(boss, cut, { type: 'file', file_id: await fileOf(boss, 2) })
    const outsideImage = await withImage(boss, elsewhere, { type: 'file', file_id: await fileOf(boss, 3) })
    assert.ok((await stopInheriting(boss.ctx, cut)).ok)
    const token = await tokenOf(boss, doc)

    assert.equal(await fillOf(token, openImage, 'image'), 1)
    assert.equal(await fillOf(token, cutImage, 'image'), null)
    assert.equal(await fillOf(token, outsideImage, 'image'), null)
  })
})

// ── ③ 지금 가리키는 파일만 ────────────────────────────────────────────

describe('③ ★ 블록이 지금 가리키는 파일만', () => {
  test('종류가 다르면 없다 · 이모지 아이콘 · 바깥 주소 이미지는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('종류'))
    const image = await withImage(boss, doc, { type: 'file', file_id: await fileOf(boss, 4) })
    await query(`UPDATE block SET format = jsonb_set(coalesce(format, '{}'::jsonb), '{page_icon}', $2::jsonb) WHERE id = $1`, [
      doc,
      JSON.stringify({ type: 'emoji', emoji: '📷' }),
    ])
    const token = await tokenOf(boss, doc)

    assert.equal(await fillOf(token, image, 'icon'), null, '아이콘 주소로 이미지 블록')
    assert.equal(await fillOf(token, doc, 'image'), null, '이미지 주소로 페이지')
    assert.equal(await fillOf(token, doc, 'icon'), null, '이모지 아이콘에는 파일이 없다')

    const other = await pageNamed(boss, unique('바깥 주소'))
    const external = await withImage(boss, other, { type: 'external', url: 'https://example.com/a.png' })
    const otherToken = await tokenOf(boss, other)
    assert.equal(await fillOf(otherToken, external, 'image'), null)
  })

  test('블록에 남의 워크스페이스 파일 id 를 박아도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const stranger = await office()
    const theirs = await fileOf(stranger.boss, 5)
    const doc = await pageNamed(boss, unique('남의 파일'))
    const image = await withImage(boss, doc, { type: 'file', file_id: await fileOf(boss, 6) })
    await query(`UPDATE block SET properties = jsonb_set(properties, '{source,file_id}', to_jsonb($2::text)) WHERE id = $1`, [image, theirs])
    const token = await tokenOf(boss, doc)
    assert.equal(await fillOf(token, image, 'image'), null)
  })
})

// ── ④ 해제 · 만료 · 모양 ──────────────────────────────────────────────

describe('④ 해제 · 만료 · 모양', () => {
  test('해제하면 없다 · 만료되면 없다 · 모양이 틀린 id 는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('닫기'))
    const image = await withImage(boss, doc, { type: 'file', file_id: await fileOf(boss, 8) })
    const token = await tokenOf(boss, doc)
    assert.equal(await fillOf(token, image, 'image'), 8)

    assert.ok((await unpublishPage(boss.ctx, doc)).ok)
    assert.equal(await fillOf(token, image, 'image'), null)
    await tokenOf(boss, doc)
    await query(`UPDATE public_link SET expires_at = now() - interval '1 minute' WHERE node_id = $1`, [doc])
    assert.equal(await fillOf(token, image, 'image'), null)
    assert.equal(await readPublicBlockFile(token, 'not-a-uuid', 'image'), null)
  })
})

// ── ⑤ 인라인 커스텀 이모지 ────────────────────────────────────────────

describe('⑤ ★ 인라인 커스텀 이모지(7c-3c)', () => {
  const emojiOf = async (by: Actor, fill: number, name: string): Promise<string> => {
    const made = await createCustomEmoji(by.ctx, { name: `${name}-${(seq += 1)}`, fileId: await fileOf(by, fill) })
    assert.ok(made.ok, JSON.stringify(made))
    return made.value.id
  }
  /** 이모지가 든 문단 하나(+ 하위 참조)를 본문으로 쓴다. 그 문단의 id. */
  const withEmoji = async (by: Actor, pageId: BlockId, emojiIds: readonly string[], refs: readonly string[] = []): Promise<string> => {
    const id = crypto.randomUUID()
    const blocks: EditorBlock[] = [
      { id, type: 'paragraph', title: [textRun('파티 '), ...emojiIds.map((e) => customEmojiMentionRun(e))] },
      ...refs.map((ref) => ({ id: ref, type: 'page', title: [] }) as EditorBlock),
    ]
    const saved = await savePageBody(by.ctx, pageId, { blocks })
    assert.ok(saved.ok, JSON.stringify(saved))
    return id
  }
  const emojiFill = async (token: string, blockId: string, emojiId: string) => {
    const res = await publicEmojiFileResponse(token, blockId, emojiId)
    if (res.status === 404) return null
    assert.equal(res.status, 200)
    return new Uint8Array(await res.arrayBuffer())[8]
  }

  test('그 블록의 제목에 지금 있는 이모지만 · 다른 이모지 · 닫힌 하위 · 모양이 틀린 id 는 없다 · 대문자 id 도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const party = await emojiOf(boss, 21, 'party')
    const other = await emojiOf(boss, 22, 'other')
    const doc = await pageNamed(boss, unique('이모지 루트'))
    const cut = await pageNamed(boss, '닫힌 하위', doc)
    const para = await withEmoji(boss, doc, [party], [cut])
    const cutPara = await withEmoji(boss, cut, [party])
    assert.ok((await stopInheriting(boss.ctx, cut)).ok)
    const token = await tokenOf(boss, doc)

    assert.equal(await emojiFill(token, para, party), 21)
    assert.equal(await emojiFill(token, para, party.toUpperCase()), 21)
    assert.equal(await emojiFill(token, para, other), null, '그 블록에 없는 이모지 — 이모지 id 만으로 열지 않는다')
    assert.equal(await emojiFill(token, cutPara, party), null, '이 토큰으로 열리지 않는 페이지의 블록')
    assert.equal(await emojiFill(token, 'not-a-uuid', party), null)
    assert.equal(await emojiFill(token, para, 'not-a-uuid'), null)
  })

  test('페이지 제목의 이모지 · 지우면 없다 · 본문에서 빼면 없다 · 공개 읽기가 이름을 싣는다(지운 것도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const party = await emojiOf(boss, 31, 'party')
    const titled = await emojiOf(boss, 32, 'titled')
    const doc = await pageNamed(boss, unique('이모지 제목'))
    await query(`UPDATE block SET properties = jsonb_set(properties, '{title}', $2::jsonb) WHERE id = $1`, [
      doc,
      JSON.stringify([textRun('제목 '), customEmojiMentionRun(titled)]),
    ])
    const para = await withEmoji(boss, doc, [party])
    const token = await tokenOf(boss, doc)

    assert.equal(await emojiFill(token, doc, titled), 32, '페이지 제목 — 블록이 그 페이지 자신이다')
    const read = await readPublicPage(token)
    assert.ok(read.ok)
    const names = Object.fromEntries([...read.value.emoji].map(([id, label]) => [id, label]))
    assert.equal(names[party]?.deleted, false)
    assert.equal(names[titled]?.deleted, false)

    assert.ok((await deleteCustomEmoji(boss.ctx, party)).ok)
    assert.equal(await emojiFill(token, para, party), null, '지운 이모지')
    const after = await readPublicPage(token)
    assert.ok(after.ok)
    assert.equal(after.value.emoji.get(party)?.deleted, true, '지운 것도 이름을 싣는다(:이름: 글자로 그린다)')

    await withEmoji(boss, doc, [])
    assert.equal(await emojiFill(token, doc, titled), 32, '본문을 바꿔도 제목의 것은 그대로')
  })

  test('본문에서 빼면 그 블록의 주소가 닫힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const party = await emojiOf(boss, 41, 'party')
    const doc = await pageNamed(boss, unique('이모지 뺌'))
    const para = await withEmoji(boss, doc, [party])
    const token = await tokenOf(boss, doc)
    assert.equal(await emojiFill(token, para, party), 41)
    const saved = await savePageBody(boss.ctx, doc, { blocks: [{ id: para, type: 'paragraph', title: [textRun('이모지 없음')] }] })
    assert.ok(saved.ok)
    assert.equal(await emojiFill(token, para, party), null)
  })
})

// ── 커버(PC-4) ───────────────────────────────────────────────────────

describe('커버 — 페이지의 올린 이미지 커버(PC-4)', () => {
  test('★ 열린 페이지의 올린 이미지 커버는 준다 · 공개 읽기가 커버와 위치를 싣는다 · 내장 · 주소 커버는 파일이 없다 · 닫힌 하위 · 해제하면 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('커버 문서'))
    const coverFile = await fileOf(boss, 5)
    await query(`UPDATE block SET format = coalesce(format, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [
      doc,
      JSON.stringify({ page_cover: { type: 'file', file_id: coverFile }, page_cover_position: 0.25 }),
    ])
    const closed = await pageNamed(boss, unique('닫힌 하위'), doc)
    await query(`UPDATE block SET format = coalesce(format, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [
      closed,
      JSON.stringify({ page_cover: { type: 'file', file_id: await fileOf(boss, 6) } }),
    ])
    assert.ok((await stopInheriting(boss.ctx, closed)).ok)
    const token = await tokenOf(boss, doc)

    const file = await readPublicBlockFile(token, doc, 'cover')
    assert.equal(file?.bytes[8], 5)
    assert.equal(file?.mime, 'image/png')
    const read = await readPublicPage(token)
    assert.ok(read.ok)
    assert.deepEqual([read.value.cover, read.value.coverPosition], [{ type: 'file', file_id: coverFile }, 0.25])
    assert.equal(await readPublicBlockFile(token, closed, 'cover'), null, '상속을 끊은 하위의 커버')
    assert.equal(await readPublicBlockFile(token, doc, 'icon'), null, '종류가 다르면 없다(아이콘이 아니다)')

    await query(`UPDATE block SET format = (format - 'page_cover_position') || $2::jsonb WHERE id = $1`, [
      doc,
      JSON.stringify({ page_cover: { type: 'gallery', gallery: 'gradient_1' } }),
    ])
    assert.equal(await readPublicBlockFile(token, doc, 'cover'), null, '내장 커버는 파일이 없다')
    const galleryRead = await readPublicPage(token)
    assert.ok(galleryRead.ok)
    assert.deepEqual([galleryRead.value.cover, galleryRead.value.coverPosition], [{ type: 'gallery', gallery: 'gradient_1' }, 0.5])

    await query(`UPDATE block SET format = format || $2::jsonb WHERE id = $1`, [doc, JSON.stringify({ page_cover: { type: 'file', file_id: coverFile } })])
    assert.ok((await unpublishPage(boss.ctx, doc)).ok)
    assert.equal(await readPublicBlockFile(token, doc, 'cover'), null, '해제하면 없다')
  })
})

// ── 모습(PL-2) ───────────────────────────────────────────────────────

describe('모습 — 공개 읽기가 페이지의 모습을 싣는다(PL-2)', () => {
  test('★ 서체 · 작은 글씨 · 전체 폭을 싣는다 · 기본이면 기본', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await pageNamed(boss, unique('모습 문서'))
    await query(`UPDATE block SET format = coalesce(format, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [
      doc,
      JSON.stringify({ page_font: 'mono', page_small_text: true, page_full_width: true, page_hide_toc: true }),
    ])
    const plain = await pageNamed(boss, unique('기본 문서'))
    const read = await readPublicPage(await tokenOf(boss, doc))
    assert.ok(read.ok)
    assert.deepEqual(read.value.appearance, { font: 'mono', smallText: true, fullWidth: true, hideToc: true })
    const plainRead = await readPublicPage(await tokenOf(boss, plain))
    assert.ok(plainRead.ok)
    assert.deepEqual(plainRead.value.appearance, { font: 'default', smallText: false, fullWidth: false, hideToc: false })
  })
})
