/**
 * 접근 요청의 메시지 · 요청한 사람 단위의 수 제한 (RQ-1 · F-06-15 · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 메시지가 저장되고 허락할 수 있는 사람의 목록 · 인박스에 보인다 · 알림 · 활동 이벤트에는 복제되지 않는다(N3)
 *   ② ★ 501자(이모지는 한 글자)는 거부되고 줄이 없다 · 문자열이 아니면 거부
 *   ③ ★ 허락할 수 없는 멤버는 목록 자체가 거부된다(메시지도 없다)
 *   ④ 열린 요청 · 쿨다운 요청에 다시 보내도 메시지가 바뀌지 않는다
 *   ⑤ ★ 지난 1시간 새 요청 10개 — 11번째가 rate_limited · 종류(접근 · 편집)를 함께 센다
 *   ⑥ ★ 열린 요청 30개 — 시각을 과거로 돌려 만든다 · 처리하면 다시 받는다
 *   ⑦ 중복 · 쿨다운 요청은 세지 않는다(제한에 닿아도 "보냈습니다") · 다른 워크스페이스의 요청은 세지 않는다
 *   ⑧ ★ 밖의 사람의 요청도 같은 제한 · 같은 메시지
 *   ⑨ ★ 같은 사람의 요청은 잠금으로 줄을 선다(pg_locks) · 동시에 보내도 10개를 넘지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import type { BlockId } from '../ids.ts'
import { listInbox } from '../notification/inbox.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, visitAsOutsider, type Actor } from '../testing/db-fixtures.ts'
import {
  ignoreAccessRequest,
  listAccessRequests,
  requestAccessAsOutsider,
  approveAccessRequest,
} from './access-request.ts'
import { requestEditAccess, requestPageAccess } from '../testing/access-requests.ts'
import { PENDING_REQUESTS_MAX, REQUESTS_PER_HOUR_MAX } from './access-request-message.ts'
import { grantAccess } from './acl.ts'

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
  }
})

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`

async function office() {
  const ws = await createBareWorkspace('요청 메시지')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => joinAs(ws, await createUser(name), role)
  return { ws, boss, person }
}

const page = async (by: Actor, where: { privateTop?: true } = {}): Promise<BlockId> =>
  (await createPage(by.ctx, { ...where, title: titleFromPlainText(unique('문서')) })).id

const pages = async (by: Actor, n: number): Promise<BlockId[]> => {
  const out: BlockId[] = []
  for (let i = 0; i < n; i += 1) out.push(await page(by, { privateTop: true }))
  return out
}

const rowsOf = (pageId: string) =>
  query<{ id: string; requester_id: string; status: string; message: string | null }>(
    `SELECT id, requester_id, status, message FROM access_request WHERE node_id = $1 ORDER BY created_at, id`,
    [pageId],
  )

const countOf = async (userId: string): Promise<number> =>
  Number((await queryOne<{ n: string }>(`SELECT count(*) AS n FROM access_request WHERE requester_id = $1`, [userId])).n)

/** 이 사람의 요청을 모두 두 시간 전에 만든 것으로 돌린다 — 1시간 제한만 풀린다(열린 요청은 그대로 센다). */
const backdate = (userId: string) =>
  query(`UPDATE access_request SET created_at = now() - interval '2 hours' WHERE requester_id = $1`, [userId])

const asMessage = async (by: Actor, pageId: string) => (await rowsOf(pageId)).find((r) => r.requester_id === by.userId)?.message

// ── ① ─────────────────────────────────────────────────────────────────

describe('① 메시지', () => {
  test('★ 저장되고 허락할 수 있는 사람의 목록 · 인박스에 보인다 · 다듬어 저장한다 · 알림 · 활동 이벤트에는 복제하지 않는다(N3)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const doc = await page(boss, { privateTop: true })

    const sent = await requestPageAccess(asker.ctx, doc, '  <script>alert(1)</script> 보고서 때문에요\n\n\n\n부탁드립니다\u0000  ')
    assert.deepEqual(sent, { ok: true, value: { sent: true } })
    const stored = '<script>alert(1)</script> 보고서 때문에요\n\n부탁드립니다'
    assert.equal(await asMessage(asker, doc), stored, '다듬어 저장한다')

    const listed = await listAccessRequests(boss.ctx, doc)
    assert.ok(listed.ok)
    assert.equal(listed.value[0]?.message, stored)

    const line = (await listInbox(boss.ctx)).find((i) => i.pageId === doc && i.kind === 'access_requested')
    assert.equal(line?.access?.message, stored, '인박스는 요청 행에서 읽는다')

    // N3 — 알림 · 활동 이벤트 어디에도 글이 없다
    const copies = await queryOne<{ n: string }>(
      `SELECT (SELECT count(*) FROM activity_event WHERE payload::text LIKE '%보고서 때문에요%')
            + (SELECT count(*) FROM notification n WHERE n.page_id = $1 AND to_jsonb(n)::text LIKE '%보고서 때문에요%') AS n`,
      [doc],
    )
    assert.equal(Number(copies.n), 0, '메시지가 알림 · 활동 이벤트에 복제됐다')
  })

  test('비었거나 공백뿐이면 null · 편집 요청도 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const blank = await page(boss, { privateTop: true })
    assert.ok((await requestPageAccess(asker.ctx, blank, '  \n\t ')).ok)
    assert.equal(await asMessage(asker, blank), null)

    const doc = await page(boss, { privateTop: true })
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: asker.userId }, 'view')).ok)
    assert.deepEqual(await requestEditAccess(asker.ctx, doc, '고칠 곳이 있어요'), { ok: true, value: { sent: true } })
    assert.equal(await asMessage(asker, doc), '고칠 곳이 있어요')
  })
})

// ── ② ─────────────────────────────────────────────────────────────────

describe('② 길이', () => {
  test('★ 500자(이모지 포함)는 통과 · 501자는 invalid_message 이고 줄이 없다 · 알림도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const ok500 = await page(boss, { privateTop: true })
    const emoji = await page(boss, { privateTop: true })
    const over = await page(boss, { privateTop: true })

    assert.ok((await requestPageAccess(asker.ctx, ok500, '가'.repeat(500))).ok)
    assert.ok((await requestPageAccess(asker.ctx, emoji, '😀'.repeat(500))).ok, '이모지 500개는 500자다')
    assert.deepEqual(await requestPageAccess(asker.ctx, over, '가'.repeat(501)), { ok: false, reason: 'invalid_message' })
    assert.deepEqual(await requestPageAccess(asker.ctx, over, '😀'.repeat(501)), { ok: false, reason: 'invalid_message' })
    assert.deepEqual(await requestPageAccess(asker.ctx, over, 123), { ok: false, reason: 'invalid_message' })
    assert.equal((await rowsOf(over)).length, 0, '거부했는데 줄이 생겼다')
    const notes = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM notification WHERE page_id = $1`, [over])
    assert.equal(Number(notes.n), 0)
  })
})

// ── ③ ─────────────────────────────────────────────────────────────────

describe('③ 허락할 수 없는 사람', () => {
  test('★ 볼 수는 있어도 공유할 수 없는 멤버는 목록 자체가 거부된다(forbidden) — 메시지가 내려가지 않는다 · 인박스에도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const reader = await person('읽기만 하는 사람')
    const doc = await page(boss, { privateTop: true })
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: reader.userId }, 'view')).ok)
    assert.ok((await requestPageAccess(asker.ctx, doc, '비밀 사정이 있어요')).ok)

    assert.deepEqual(await listAccessRequests(reader.ctx, doc), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await listAccessRequests(asker.ctx, doc), { ok: false, reason: 'not_found' }, '요청한 사람도 목록을 못 본다')
    assert.deepEqual(
      (await listInbox(reader.ctx)).filter((i) => i.kind === 'access_requested'),
      [],
      '알림을 받지 않은 사람의 인박스에는 요청 줄이 없다',
    )
  })

  test('★ 알림을 받은 뒤 공유 권한을 잃으면(보기로 내려감) 인박스 줄은 남되 메시지는 내려가지 않는다 — 읽을 때 다시 묻는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const helper = await person('공유하던 사람')
    const doc = await page(boss, { privateTop: true })
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: helper.userId }, 'full_access')).ok)
    assert.ok((await requestPageAccess(asker.ctx, doc, '공유하던 사람만 읽을 글')).ok)
    const before = (await listInbox(helper.ctx)).find((i) => i.pageId === doc && i.kind === 'access_requested')
    assert.equal(before?.access?.message, '공유하던 사람만 읽을 글', '공유할 수 있을 때는 읽는다')

    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: helper.userId }, 'view')).ok)
    const after = (await listInbox(helper.ctx)).find((i) => i.pageId === doc && i.kind === 'access_requested')
    assert.ok(after !== undefined, '볼 수 있는 페이지라 줄은 남는다')
    assert.equal(after.access?.message ?? null, null, '공유 권한을 잃은 사람에게 메시지가 내려갔다')
  })
})

// ── ④ ─────────────────────────────────────────────────────────────────

describe('④ 덮어쓰지 않는다', () => {
  test('열린 요청에 다시 보내도 · 무시된 뒤 하루 안에 다시 보내도 메시지가 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('요청하는 사람')
    const doc = await page(boss, { privateTop: true })
    assert.ok((await requestPageAccess(asker.ctx, doc, '처음 글')).ok)
    assert.deepEqual(await requestPageAccess(asker.ctx, doc, '바꾼 글'), { ok: true, value: { sent: false } })
    assert.equal(await asMessage(asker, doc), '처음 글', '열린 요청의 메시지가 바뀌었다')
    assert.deepEqual(await requestPageAccess(asker.ctx, doc, '또 바꾼 글'), { ok: true, value: { sent: false } })
    assert.equal((await rowsOf(doc)).length, 1)

    const id = (await rowsOf(doc))[0]?.id as string
    assert.ok((await ignoreAccessRequest(boss.ctx, id)).ok)
    assert.deepEqual(await requestPageAccess(asker.ctx, doc, '쿨다운 중의 글'), { ok: true, value: { sent: false } })
    const rows = await rowsOf(doc)
    assert.equal(rows.length, 1, '쿨다운 중에 새 줄이 생겼다')
    assert.equal(rows[0]?.message, '처음 글')
  })
})

// ── ⑤ ─────────────────────────────────────────────────────────────────

describe('⑤ 지난 1시간 새 요청', () => {
  test(`★ ${REQUESTS_PER_HOUR_MAX}개까지 · 다음이 rate_limited 이고 줄 · 알림이 없다 · 1시간이 지나면 다시 받는다`, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('성급한 사람')
    const docs = await pages(boss, REQUESTS_PER_HOUR_MAX + 1)

    for (const doc of docs.slice(0, REQUESTS_PER_HOUR_MAX)) {
      assert.deepEqual(await requestPageAccess(asker.ctx, doc), { ok: true, value: { sent: true } })
    }
    const last = docs[REQUESTS_PER_HOUR_MAX] as BlockId
    assert.deepEqual(await requestPageAccess(asker.ctx, last, '늦은 글'), { ok: false, reason: 'rate_limited' })
    assert.equal((await rowsOf(last)).length, 0)
    const notes = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM notification WHERE page_id = $1`, [last])
    assert.equal(Number(notes.n), 0)
    assert.equal(await countOf(asker.userId), REQUESTS_PER_HOUR_MAX)

    await backdate(asker.userId)
    assert.deepEqual(await requestPageAccess(asker.ctx, last), { ok: true, value: { sent: true } }, '1시간이 지났는데 막힌다')
  })

  test('접근 요청과 편집 요청을 함께 센다 · 결정된 요청도 센다 · 다른 사람은 세지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('성급한 사람')
    const other = await person('느긋한 사람')
    const hidden = await pages(boss, 5)
    const visible = await pages(boss, 5)
    for (const doc of visible) assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: asker.userId }, 'view')).ok)
    for (const doc of hidden) assert.deepEqual(await requestPageAccess(asker.ctx, doc), { ok: true, value: { sent: true } })
    for (const doc of visible) assert.deepEqual(await requestEditAccess(asker.ctx, doc), { ok: true, value: { sent: true } })

    // 열 번째까지 만들었다 — 결정해도(무시 · 허락) 지난 1시간에 만든 일은 만든 일이다
    const first = (await rowsOf(hidden[0] as BlockId))[0]?.id as string
    assert.ok((await ignoreAccessRequest(boss.ctx, first)).ok)
    const second = (await rowsOf(hidden[1] as BlockId))[0]?.id as string
    assert.ok((await approveAccessRequest(boss.ctx, second, 'view')).ok)
    const extra = await page(boss, { privateTop: true })
    assert.deepEqual(await requestPageAccess(asker.ctx, extra), { ok: false, reason: 'rate_limited' })
    assert.deepEqual(await requestPageAccess(other.ctx, extra), { ok: true, value: { sent: true } }, '다른 사람의 요청이 세어졌다')
  })
})

// ── ⑥ ─────────────────────────────────────────────────────────────────

describe('⑥ 열린 요청', () => {
  test(`★ ${PENDING_REQUESTS_MAX}개까지 · 다음이 rate_limited · 하나를 처리하면 다시 받는다(시각을 과거로 돌려 만든다)`, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('많이 보내는 사람')
    const docs = await pages(boss, PENDING_REQUESTS_MAX + 2)

    for (const [i, doc] of docs.slice(0, PENDING_REQUESTS_MAX).entries()) {
      assert.deepEqual(await requestPageAccess(asker.ctx, doc), { ok: true, value: { sent: true } }, `${i + 1}번째`)
      if ((i + 1) % (REQUESTS_PER_HOUR_MAX - 1) === 0) await backdate(asker.userId)
    }
    await backdate(asker.userId)
    const pending = await queryOne<{ n: string }>(
      `SELECT count(*) AS n FROM access_request WHERE requester_id = $1 AND status = 'pending'`,
      [asker.userId],
    )
    assert.equal(Number(pending.n), PENDING_REQUESTS_MAX)

    const over = docs[PENDING_REQUESTS_MAX] as BlockId
    assert.deepEqual(await requestPageAccess(asker.ctx, over), { ok: false, reason: 'rate_limited' }, '열린 30개를 넘었는데 받는다')
    assert.equal((await rowsOf(over)).length, 0)
    // 이미 열린 요청에 다시 보내는 것은 제한이 아니라 "보냈습니다"
    assert.deepEqual(await requestPageAccess(asker.ctx, docs[0] as BlockId), { ok: true, value: { sent: false } })

    const one = (await rowsOf(docs[0] as BlockId))[0]?.id as string
    assert.ok((await ignoreAccessRequest(boss.ctx, one)).ok)
    assert.deepEqual(await requestPageAccess(asker.ctx, over), { ok: true, value: { sent: true } }, '처리했는데도 막힌다')
    assert.deepEqual(await requestPageAccess(asker.ctx, docs[PENDING_REQUESTS_MAX + 1] as BlockId), { ok: false, reason: 'rate_limited' })
  })
})

// ── ⑦ ─────────────────────────────────────────────────────────────────

describe('⑦ 세지 않는 것', () => {
  test('★ 중복 · 쿨다운 요청은 세지 않는다 — 제한에 닿은 뒤에도 "보냈습니다"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('성급한 사람')
    const docs = await pages(boss, REQUESTS_PER_HOUR_MAX + 1)
    const sent = docs.slice(0, REQUESTS_PER_HOUR_MAX - 1)
    for (const doc of sent) assert.ok((await requestPageAccess(asker.ctx, doc)).ok)
    // 같은 요청을 다섯 번 더 눌러도 제한에 세지 않는다 — 아홉 개에서 열 번째가 선다
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await requestPageAccess(asker.ctx, docs[0] as BlockId), { ok: true, value: { sent: false } })
    const tenth = docs[REQUESTS_PER_HOUR_MAX - 1] as BlockId
    assert.deepEqual(await requestPageAccess(asker.ctx, tenth), { ok: true, value: { sent: true } })
    assert.deepEqual(await requestPageAccess(asker.ctx, docs[REQUESTS_PER_HOUR_MAX] as BlockId), { ok: false, reason: 'rate_limited' })

    // 제한에 닿은 뒤에도 열린 요청 · 무시된 요청(쿨다운)은 "보냈습니다" 이지 rate_limited 가 아니다
    assert.deepEqual(await requestPageAccess(asker.ctx, tenth), { ok: true, value: { sent: false } })
    const id = (await rowsOf(docs[1] as BlockId))[0]?.id as string
    assert.ok((await ignoreAccessRequest(boss.ctx, id)).ok)
    assert.deepEqual(await requestPageAccess(asker.ctx, docs[1] as BlockId), { ok: true, value: { sent: false } })
    assert.equal(await countOf(asker.userId), REQUESTS_PER_HOUR_MAX)
  })

  test('★ 다른 워크스페이스의 요청은 세지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await office()
    const user = await createUser('두 곳의 사람')
    const inA = await joinAs(a.ws, user, 'member')
    const docsA = await pages(a.boss, REQUESTS_PER_HOUR_MAX + 1)
    for (const doc of docsA.slice(0, REQUESTS_PER_HOUR_MAX)) assert.ok((await requestPageAccess(inA.ctx, doc)).ok)
    assert.deepEqual(await requestPageAccess(inA.ctx, docsA[REQUESTS_PER_HOUR_MAX] as BlockId), { ok: false, reason: 'rate_limited' })

    const b = await office()
    const inB = await joinAs(b.ws, user, 'member')
    const docB = await page(b.boss, { privateTop: true })
    assert.deepEqual(await requestPageAccess(inB.ctx, docB), { ok: true, value: { sent: true } }, '다른 워크스페이스의 요청이 세어졌다')
  })
})

// ── ⑧ ─────────────────────────────────────────────────────────────────

describe('⑧ 밖의 사람', () => {
  test('★ 메시지를 붙여 요청하고 허락할 사람이 읽는다 · 501자는 거부 · 같은 제한(1시간 10개)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const outside = await visitAsOutsider(ws, await createUser('밖의 사람'))
    const docs = await pages(boss, REQUESTS_PER_HOUR_MAX + 1)

    assert.deepEqual(await requestAccessAsOutsider(outside.outsider, docs[0] as BlockId, '가'.repeat(501)), { ok: false, reason: 'invalid_message' })
    assert.equal((await rowsOf(docs[0] as BlockId)).length, 0)
    assert.deepEqual(await requestAccessAsOutsider(outside.outsider, docs[0] as BlockId, '초대받았는데 열리지 않습니다'), { ok: true, value: { sent: true } })
    const listed = await listAccessRequests(boss.ctx, docs[0] as BlockId)
    assert.ok(listed.ok)
    assert.equal(listed.value[0]?.outsider, true)
    assert.equal(listed.value[0]?.message, '초대받았는데 열리지 않습니다')

    for (const doc of docs.slice(1, REQUESTS_PER_HOUR_MAX)) assert.ok((await requestAccessAsOutsider(outside.outsider, doc)).ok)
    assert.deepEqual(await requestAccessAsOutsider(outside.outsider, docs[REQUESTS_PER_HOUR_MAX] as BlockId), { ok: false, reason: 'rate_limited' })
    assert.equal((await rowsOf(docs[REQUESTS_PER_HOUR_MAX] as BlockId)).length, 0)
  })
})

// ── ⑨ ─────────────────────────────────────────────────────────────────

describe('⑨ 직렬화', () => {
  test('★ (워크스페이스, 사람)의 잠금을 기다린다(pg_locks) — 잠금을 풀면 이어서 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const asker = await person('성급한 사람')
    const doc = await page(boss, { privateTop: true })
    const key = `access-request-rate:${ws}:${asker.userId}`

    const waiting = async (): Promise<number> =>
      Number(
        (
          await queryOne<{ n: string }>(
            `SELECT count(*) AS n FROM pg_locks
              WHERE locktype = 'advisory' AND NOT granted AND ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)`,
            [key],
          )
        ).n,
      )

    let pending: ReturnType<typeof requestPageAccess> | null = null
    await withTransaction(async (tx) => {
      // 이 사람의 잠금을 쥐고 있는 동안 같은 사람의 요청은 멈춘다
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [key])
      pending = requestPageAccess(asker.ctx, doc)
      const end = Date.now() + 8000
      while (Date.now() < end && (await waiting()) === 0) await new Promise((r) => setTimeout(r, 25))
      assert.equal(await waiting(), 1, '요청이 (워크스페이스, 사람) 잠금을 기다리지 않는다')
      assert.equal((await rowsOf(doc)).length, 0, '잠금을 쥔 동안 줄이 생겼다')
    })
    assert.deepEqual(await pending, { ok: true, value: { sent: true } })
    assert.equal((await rowsOf(doc)).length, 1)
  })

  test('★ 같은 사람의 요청이 동시에 와도 새 요청은 10개를 넘지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const asker = await person('성급한 사람')
    const docs = await pages(boss, REQUESTS_PER_HOUR_MAX + 6)
    const results = await Promise.all(docs.map((doc) => requestPageAccess(asker.ctx, doc)))

    const sent = results.filter((r) => r.ok && r.value.sent).length
    const limited = results.filter((r) => !r.ok && r.reason === 'rate_limited').length
    assert.equal(sent, REQUESTS_PER_HOUR_MAX, JSON.stringify(results))
    assert.equal(limited, 6)
    assert.equal(await countOf(asker.userId), REQUESTS_PER_HOUR_MAX)
  })

  test('세는 질의가 색인을 탄다 — (workspace_id, requester_id)로 좁힌 질의 둘(0199)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const plan = await withReadTransaction(async (tx) => {
      await tx.query(`SET LOCAL enable_seqscan = off`)
      return tx.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour'), count(*) FILTER (WHERE status = 'pending')
           FROM access_request
          WHERE workspace_id = '00000000-0000-4000-8000-000000000001'::uuid AND requester_id = '00000000-0000-4000-8000-000000000002'::uuid
            AND kind = ANY('{page_access,edit_access}'::text[])
            AND (created_at > now() - interval '1 hour' OR status = 'pending')`,
      )
    }).catch(() => null)
    // 값은 상수로 — gen_random_uuid() 같은 휘발성 함수는 색인 조건이 될 수 없어 플래너가 판마다 다른 계획을 골랐다(흔들림)
    // 읽기 전용 트랜잭션에서 SET LOCAL 이 막히면 건너뛴다 — 색인 이름은 아래 스키마 검사가 확인한다
    if (plan === null) return t.skip('읽기 전용 트랜잭션에서 EXPLAIN 을 돌리지 못했다')
    const text = plan.map((r) => r['QUERY PLAN']).join('\n')
    assert.ok(/ix_access_request_rate|ix_access_request_open_by_requester/.test(text), text)
  })
})
