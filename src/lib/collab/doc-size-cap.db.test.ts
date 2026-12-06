/**
 * 문서 전체 크기 상한 — DS-1 (F-12-16 · F-05-01 · DB)
 *
 * 정본: 00-canonical-data-model.md [보강 DS-1] · `collab/doc-store.ts` 의 `MAX_DOC_BYTES` · `judgeDocSize`
 *
 * 상한은 `overrideMaxDocBytes` 로 작게 바꿔 건다 — 실제 16 MiB 를 만들지 않는다.
 *
 *   ① **참여자 update 가 문서를 상한 너머로 키우면 거부한다** — 세션 · 로그 · 행이 그대로이고 다음 update 는 정상으로 받는다
 *   ② **키우지 않는 쓰기는 이미 상한을 넘은 문서에서도 받는다** — 지우기(가운데를 갈라 인코딩이 커져도) · 짧게 바꾸기. 읽기도 된다
 *   ③ **모든 쓰기가 같은 문을 지난다** — 공개 API · 본문 저장 · 서버 명령(`commit` 이 마지막으로 막는다)
 *   ④ **어림은 실제 이상이다** — 스냅샷과 update 를 쌓아 가며 견준다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import * as Y from 'yjs'
import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'

import { createApiToken } from '../api/api-token.ts'
import { appendBlockChildren } from '../api/blocks.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import { appendDocUpdate, openPageBody } from '../block/body-write.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { reset } from '../rate-limit.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import {
  currentMaxDocBytes,
  DocTooLargeError,
  estimateDocBytes,
  loadDocState,
  MAX_DOC_BYTES,
  openBodyDoc,
  overrideMaxDocBytes,
  UPDATE_GROWTH_FACTOR,
  type DocState,
} from './doc-store.ts'
import { BODY_FRAGMENT, readBodyYDoc } from './ydoc.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const SEED = randomUUID()

const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)] })

async function pageWith(text: string): Promise<{ owner: Actor; pageId: string; blockId: string; state: DocState }> {
  const workspaceId = await createBareWorkspace('문서 크기')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const page = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('페이지') })
  const blockId = randomUUID()
  const saved = await savePageBody(owner.ctx, page.id as never, { blocks: [para(text, blockId)] })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  return { owner, pageId: page.id, blockId, state: await load(owner, page.id) }
}

async function load(actor: Actor, pageId: string): Promise<DocState> {
  const result = await loadDocState(actor.ctx, pageId)
  assert.equal(result.ok, true)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

const sizeOf = (state: DocState): number => Y.encodeStateAsUpdate(state.ydoc).byteLength
const logLength = async (pageId: string): Promise<number> => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [pageId]))[0].n)
/** 맨 위 블록들의 글을 이어 붙인다(이 파일의 페이지는 문단 하나 — 상한 시험이 덧붙이는 것도 같은 문단 안이다). */
const textOf = (state: DocState): string =>
  readBodyYDoc(state.ydoc, SEED).doc.blocks.map((b) => b.title.map((r) => r.plain_text).join('')).join('')

const insertAt = (blockId: string, offset: number, text: string) => (tr: Transaction, doc: PmNode) => {
  tr.insertText(text, findBlock(doc, blockId).pos + 2 + offset)
}
const deleteAt = (blockId: string, offset: number, length: number) => (tr: Transaction, doc: PmNode) => {
  const at = findBlock(doc, blockId).pos + 2 + offset
  tr.delete(at, at + length)
}

/** `state` 에서 시작한 참여자가 `change` 를 쓴 update. */
function updateFrom(state: DocState, clientId: number, change: (tr: Transaction, doc: PmNode) => void): Uint8Array {
  const client = peer(state.ydoc, clientId)
  edit(client, change)
  return changesSince(client, state.ydoc)
}

// ── ① 거부 ────────────────────────────────────────────────────────────

describe('① 참여자 update 가 문서를 상한 너머로 키우면 거부한다', () => {
  test('★ 거부하면 로그 · 본문이 그대로이고, 다음 update 는 정상으로 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, state } = await pageWith('원문')
    t.after(overrideMaxDocBytes(sizeOf(state) + 400))

    const logBefore = await logLength(pageId)
    const big = updateFrom(state, 21, insertAt(blockId, 0, 'x'.repeat(3000)))
    assert.ok(big.byteLength < 1024 * 1024, '전제: update 한 개의 상한(1 MiB)은 넘지 않는다')
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, big, { origin: 'editor' }), { ok: false, reason: 'doc_too_large' })
    assert.equal(await logLength(pageId), logBefore, '거부된 update 가 쌓였다')
    assert.equal(textOf(await load(owner, pageId)), '원문')

    // 세션은 다음 update 에서 새로 읽는다 — 거부된 것이 남아 있으면 이 작은 편집도 같이 거부된다
    const small = updateFrom(await load(owner, pageId), 22, insertAt(blockId, 0, '앞 '))
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, small, { origin: 'editor' }), { ok: true, seq: String(logBefore + 1), appended: true, repair: null })
    assert.equal(textOf(await load(owner, pageId)), '앞 원문')
  })

  test('상한 안의 쓰기는 받는다 — 상한은 쓰기 뒤의 인코딩 크기에 건다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, state } = await pageWith('원문')
    t.after(overrideMaxDocBytes(sizeOf(state) + 2000))
    const fits = updateFrom(state, 23, insertAt(blockId, 0, 'x'.repeat(500)))
    assert.equal((await appendDocUpdate(owner.ctx, pageId, fits, { origin: 'editor' })).ok, true)
    const next = updateFrom(await load(owner, pageId), 24, insertAt(blockId, 0, 'y'.repeat(3000)))
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, next, { origin: 'editor' }), { ok: false, reason: 'doc_too_large' })
  })
})

// ── ② 키우지 않는 쓰기 ────────────────────────────────────────────────

describe('② 이미 상한을 넘은 문서', () => {
  /** 커진 문서 — 상한을 크게 둔 채 큰 글을 쌓은 뒤 상한을 그 아래로 내린다. */
  async function overLimit(t: { after(fn: () => void): void }) {
    const made = await pageWith('원문')
    const restoreWide = overrideMaxDocBytes(MAX_DOC_BYTES)
    const grown = updateFrom(made.state, 31, insertAt(made.blockId, 0, 'x'.repeat(4000)))
    assert.equal((await appendDocUpdate(made.owner.ctx, made.pageId, grown, { origin: 'editor' })).ok, true)
    restoreWide()
    const base = await load(made.owner, made.pageId)
    t.after(overrideMaxDocBytes(1000))
    assert.ok(sizeOf(base) > 1000, '전제: 문서가 상한을 넘었다')
    return { ...made, base }
  }

  test('★ 읽을 수 있다 — 상한은 쓰기에만 건다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, base } = await overLimit(t)
    assert.equal(textOf(await load(owner, pageId)).length, 4002)
    assert.equal(textOf(base).length, 4002)
    const body = await loadPageBody(owner.ctx, pageId as never)
    assert.ok(body !== null)
  })

  test('★ 키우는 쓰기는 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, base } = await overLimit(t)
    const grow = updateFrom(base, 32, insertAt(blockId, 0, '더'))
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, grow, { origin: 'editor' }), { ok: false, reason: 'doc_too_large' })
  })

  test('★ 지우기는 받는다 — 글자 하나를 가운데서 지워 인코딩이 몇 바이트 늘어도(구조체가 갈라진다 · 상한의 두 배 안)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, base } = await overLimit(t)
    // 상한을 문서의 3/4 로 — 문서는 상한을 넘었지만 두 배(천장) 안이다. 되돌리기는 이 시험 안에서(t.after 의 되돌리기와 순서가 꼬이지 않게)
    const restore = overrideMaxDocBytes(Math.ceil(sizeOf(base) * 0.75))
    try {
      const cut = updateFrom(base, 33, deleteAt(blockId, 2000, 1))
      const cutDoc = peer(base.ydoc, 34)
      edit(cutDoc, deleteAt(blockId, 2000, 1))
      assert.ok(Y.encodeStateAsUpdate(cutDoc).byteLength > sizeOf(base), '전제: 이 지우기는 인코딩을 키운다(갈라진 구조체의 머리)')
      const logBefore = await logLength(pageId)
      assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, cut, { origin: 'editor' }), { ok: true, seq: String(logBefore + 1), appended: true, repair: null })
      assert.equal(textOf(await load(owner, pageId)).length, 4001)

      const wide = updateFrom(await load(owner, pageId), 35, deleteAt(blockId, 100, 3000))
      assert.equal((await appendDocUpdate(owner.ctx, pageId, wide, { origin: 'editor' })).ok, true)
      assert.equal(textOf(await load(owner, pageId)).length, 1001)
    } finally {
      restore()
    }
  })

  test('★ 지우기만 해도 상한의 두 배를 넘겨 키우면 거부한다 — 건너뛰며 지워 구조체를 잘게 가르는 길을 막는다 · 줄이는 지우기는 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, base } = await overLimit(t) // 상한 1000 · 문서는 그 네 배 남짓 — 천장(2000) 위
    assert.ok(sizeOf(base) > 2 * 1000, '전제: 문서가 천장(상한의 두 배) 위다')
    // 한 글자씩 건너뛰며 지운다 — 남은 글자가 낱낱의 구조체가 되어 인코딩이 커진다. ProseMirror 를 거치면 y-prosemirror 가 "한 구간 지우고
    // 다시 넣기"로 바꾸므로(새 구조체 — 지우기만이 아니다) 악의적인 참여자처럼 Y 의 글을 직접 지운다
    const combDoc = peer(base.ydoc, 36)
    const texts: Y.XmlText[] = []
    const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
      for (const child of node.toArray()) {
        if (child instanceof Y.XmlText) texts.push(child)
        else if (child instanceof Y.XmlElement) walk(child)
      }
    }
    walk(combDoc.getXmlFragment(BODY_FRAGMENT))
    const longest = texts.reduce((a, b) => (b.length > a.length ? b : a))
    assert.ok(longest.length >= 4000, '전제: 4000 글자 글을 찾았다')
    combDoc.transact(() => {
      for (let offset = 3000; offset > 1000; offset -= 2) longest.delete(offset, 1)
    })
    const comb = changesSince(combDoc, base.ydoc)
    assert.ok(Y.encodeStateAsUpdate(combDoc).byteLength > sizeOf(base), '전제: 건너뛰며 지우기가 인코딩을 키운다')
    assert.deepEqual(Y.encodeStateVector(combDoc), Y.encodeStateVector(base.ydoc), '전제: 지우기만 했다(새 구조체가 없다)')
    const logBefore = await logLength(pageId)
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, comb, { origin: 'editor' }), { ok: false, reason: 'doc_too_large' })
    assert.equal(await logLength(pageId), logBefore, '거부된 지우기가 쌓였다')

    const wide = updateFrom(await load(owner, pageId), 38, deleteAt(blockId, 100, 3000))
    assert.equal((await appendDocUpdate(owner.ctx, pageId, wide, { origin: 'editor' })).ok, true, '줄이는 지우기는 천장 위에서도 받는다')
  })

  test('★ 짧게 바꾸기는 받는다 — 새 글을 넣어도 인코딩이 줄어든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, base } = await overLimit(t)
    const shorter = updateFrom(base, 36, (tr, doc) => {
      const at = findBlock(doc, blockId).pos + 2
      tr.replaceWith(at, at + 4002, tr.doc.type.schema.text('z'.repeat(2000)))
    })
    const probe = peer(base.ydoc, 37)
    Y.applyUpdate(probe, shorter)
    const after = Y.encodeStateAsUpdate(probe).byteLength
    assert.ok(!Buffer.from(Y.encodeStateVector(probe)).equals(Buffer.from(Y.encodeStateVector(base.ydoc))), '전제: 새 글을 넣었다(지우기만이 아니다)')
    assert.ok(after < sizeOf(base), '전제: 그래도 인코딩은 줄어든다')
    assert.ok(after > currentMaxDocBytes(), '전제: 줄어도 상한은 여전히 넘는다 — 그래서 "키우지 않는다" 규칙만이 받는다')
    const logBefore = await logLength(pageId)
    assert.deepEqual(await appendDocUpdate(owner.ctx, pageId, shorter, { origin: 'editor' }), { ok: true, seq: String(logBefore + 1), appended: true, repair: null })
    assert.equal(textOf(await load(owner, pageId)), 'z'.repeat(2000))
  })
})

// ── ③ 모든 쓰기가 같은 문을 지난다 ─────────────────────────────────────

describe('③ 모든 쓰기가 같은 문을 지난다', () => {
  test('★ 공개 API — 400 validation_error · 메시지에 상한 · 페이지는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, state } = await pageWith('원문')
    const made = await createApiToken(owner.ctx, { name: 'DS-1 시험' })
    if (!made.ok) throw new Error(made.reason)
    const route = v1Route(appendBlockChildren)
    const append = async (text: string, copies = 1) => {
      await reset(API_RATE_NAMESPACE, made.value.summary.id)
      const child = { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: text } }] } }
      const res = await route(
        new Request(`http://localhost/v1/blocks/${pageId}/children`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${made.value.token}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
          body: JSON.stringify({ children: Array.from({ length: copies }, () => child) }),
        }),
        { params: Promise.resolve({ block_id: pageId }) },
      )
      return { status: res.status, body: (await res.json()) as { code?: string; message?: string } }
    }
    const limit = sizeOf(state) + 1500
    t.after(overrideMaxDocBytes(limit))

    const logBefore = await logLength(pageId)
    const rejected = await append('x'.repeat(1500), 4)
    assert.equal(rejected.status, 400, JSON.stringify(rejected.body))
    assert.equal(rejected.body.code, 'validation_error')
    assert.ok(rejected.body.message?.includes(String(limit)), `메시지에 상한이 없다: ${rejected.body.message}`)
    assert.equal(await logLength(pageId), logBefore, '거부된 쓰기가 쌓였다')
    assert.equal(textOf(await load(owner, pageId)), '원문')

    const accepted = await append('작은 단락')
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
    assert.equal(await logLength(pageId), logBefore + 1)
  })

  test('★ 본문 저장(PUT)과 서버 명령 — doc_too_large 로 거부하고 행도 로그도 그대로다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, state } = await pageWith('원문')
    t.after(overrideMaxDocBytes(sizeOf(state) + 400))
    const before = await loadPageBody(owner.ctx, pageId as never)
    assert.ok(before !== null)

    const logBefore = await logLength(pageId)
    const blocks = [para('y'.repeat(1500), blockId), ...Array.from({ length: 3 }, () => para('y'.repeat(1500)))]
    const saved = await savePageBody(owner.ctx, pageId as never, { blocks }, { expectedVersion: before.version })
    assert.equal(saved.ok, false)
    assert.equal(saved.ok === false ? saved.reason : '', 'doc_too_large')

    const command = await withTransaction(async (tx) => {
      await tx.query(`SELECT id FROM block WHERE id = $1 FOR UPDATE`, [pageId])
      const body = await openPageBody(tx, owner.ctx, pageId, 'api')
      body.change(insertAt(blockId, 0, 'z'.repeat(4000)))
      return body.finish({ origin: 'api' })
    })
    assert.equal(command.ok, false)
    assert.equal(command.ok === false ? command.reason : '', 'doc_too_large')

    assert.equal(await logLength(pageId), logBefore)
    const after = await loadPageBody(owner.ctx, pageId as never)
    assert.deepEqual(after?.doc.blocks.map((b) => b.title.map((r) => r.plain_text).join('')), ['원문'])
    assert.equal(after?.version, before.version, '행이 바뀌었다')
  })

  test('★ 문(commit)이 마지막으로 막는다 — 미리 거르지 않은 길도 · 어떤 출처도 · 트랜잭션이 되돌아간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId, state } = await pageWith('원문')
    t.after(overrideMaxDocBytes(sizeOf(state) + 400))
    const logBefore = await logLength(pageId)
    for (const origin of ['api', 'restore', 'import', 'automation', 'ai', 'external_sync', 'editor'] as const) {
      await assert.rejects(
        withTransaction(async (tx) => {
          const session = await openBodyDoc(tx, owner.ctx, pageId)
          session.change(insertAt(blockId, 0, 'x'.repeat(3000)))
          return session.commit({ actorId: owner.userId, origin })
        }),
        (error: unknown) => error instanceof DocTooLargeError && error.limit === sizeOf(state) + 400,
        origin,
      )
    }
    assert.equal(await logLength(pageId), logBefore)

    // 키우지 않는 서버 쓰기는 지난다
    const written = await withTransaction(async (tx) => {
      const session = await openBodyDoc(tx, owner.ctx, pageId)
      session.change(deleteAt(blockId, 0, 1))
      return session.commit({ actorId: owner.userId, origin: 'api' })
    })
    assert.equal(written.appended, true)
  })
})

// ── ④ 어림 ────────────────────────────────────────────────────────────

describe('④ 어림은 실제 이상이다', () => {
  test('어림 함수 — 스냅샷은 그대로 · 꼬리(update · 변경)는 배수로 더한다', () => {
    assert.equal(estimateDocBytes(new Uint8Array(0), []), 0)
    assert.equal(estimateDocBytes(new Uint8Array(100), []), 100)
    assert.equal(estimateDocBytes(new Uint8Array(100), [Buffer.alloc(5), new Uint8Array(0), new Uint8Array(3)]), 100 + 8 * UPDATE_GROWTH_FACTOR)
    assert.ok(UPDATE_GROWTH_FACTOR >= 26, '갈라진 구조체의 머리(최대 26바이트)를 update 의 가장 짧은 지움 범위(2바이트)마다 둘 가를 수 있다 — 머리말')
  })

  test('★ 앞선 구조체를 잘게 가르는 편집에서도 어림이 실제 이상이다 — 한 글자씩 가운데에 끼운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId } = await pageWith('가'.repeat(400))
    // 같은 글 한가운데에 서로 다른 참여자가 한 글자씩 끼운다 — update 마다 앞선 구조체가 갈라지고 머리가 붙는다
    for (let step = 0; step < 30; step += 1) {
      const current = await load(owner, pageId)
      const update = updateFrom(current, 1000 + step, step % 3 === 0 ? deleteAt(blockId, 10 + step * 7, 2) : insertAt(blockId, 5 + step * 11, 'b'))
      assert.equal((await appendDocUpdate(owner.ctx, pageId, update, { origin: 'editor' })).ok, true, `${step}`)
    }
    await withTransaction(async (tx) => {
      const session = await openBodyDoc(tx, owner.ctx, pageId)
      const actual = Y.encodeStateAsUpdate(session.ydoc).byteLength
      assert.ok(session.docSizeEstimate() >= actual, `어림 ${session.docSizeEstimate()} < 실제 ${actual}`)
      // 조각을 그대로 더한 값(꼬리에 배수를 곱하지 않은)은 실제보다 작다 — 배수가 필요한 까닭
      const rows = await tx.query<{ state: Buffer }>(`SELECT state FROM doc_snapshot WHERE page_id = $1`, [pageId])
      const tail = await tx.query<{ payload: Buffer }>(
        `SELECT payload FROM doc_update WHERE page_id = $1 AND seq > (SELECT merged_seq FROM doc_snapshot WHERE page_id = $1)`,
        [pageId],
      )
      const plain = rows[0].state.byteLength + tail.reduce((sum, row) => sum + row.payload.byteLength, 0)
      assert.ok(plain < actual, `전제: 조각을 그대로 더하면(${plain}) 실제(${actual})보다 작아진다`)
    })
  })

  test('★ 스냅샷과 update 를 쌓아 가며 견준다 — 늘 실제 인코딩 이상이다(작게 어리면 상한을 지나친다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, pageId, blockId } = await pageWith('가나다라마바사')
    let observed = 0
    const check = async (label: string): Promise<void> => {
      await withTransaction(async (tx) => {
        const session = await openBodyDoc(tx, owner.ctx, pageId)
        const actual = Y.encodeStateAsUpdate(session.ydoc).byteLength
        const estimate = session.docSizeEstimate()
        assert.ok(estimate >= actual, `${label}: 어림 ${estimate} < 실제 ${actual}`)
        observed = Math.max(observed, estimate - actual)
        // 이 세션이 쓰는 변경도 어림에 든다
        session.change(insertAt(blockId, 0, 'Q'))
        const afterChange = Y.encodeStateAsUpdate(session.ydoc).byteLength
        assert.ok(session.docSizeEstimate() >= afterChange, `${label}(세션 변경): 어림 ${session.docSizeEstimate()} < 실제 ${afterChange}`)
      })
    }

    await check('옮긴 직후')
    // 글자 하나씩 · 가운데 지우기 · 이어 쓰기 — 조각마다 머리가 붙고 지운 내용은 합쳐 인코딩하면 줄어든다
    for (let step = 0; step < 14; step += 1) {
      const current = await load(owner, pageId)
      const change =
        step % 4 === 3 ? deleteAt(blockId, 1, 2) : insertAt(blockId, step % 3, `글${step}`.repeat(step % 2 === 0 ? 1 : 30))
      const update = updateFrom(current, 40 + step, change)
      const result = await appendDocUpdate(owner.ctx, pageId, update, { origin: 'editor', compactEvery: step < 7 ? 100 : 3 })
      assert.equal(result.ok, true, `${step}: ${JSON.stringify(result)}`)
      await check(`${step} 단계 뒤`)
    }
    const [{ n }] = await query<{ n: string }>(`SELECT count(*) AS n FROM doc_update WHERE page_id = $1`, [pageId])
    assert.ok(Number(n) > 10, '전제: update 가 여럿 쌓였다')
    assert.ok(observed > 0, '전제: 어림이 실제보다 큰 때가 있다(조각의 머리) — 같은 값만 보면 이 검사는 아무것도 가르지 못한다')
  })
})
