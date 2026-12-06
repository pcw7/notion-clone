/**
 * 페이지 웹훅의 서명 키 (80번 트랙 WH-1 · F-11-19, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.10 [보강 WH-1]).
 *
 *   ① 키는 봉인되어 저장된다 — DB 어디에도 평문이 없다 · 만든 뒤 목록 · 읽기는 키를 돌려주지 않는다(만든 날만)
 *   ② 키가 있는 웹훅의 배달에 `X-Notion-Signature` 가 실리고, 가짜 받는 쪽이 **받은 바이트 그대로** 검증해 맞는다(진짜 바깥 요청의 길)
 *   ③ 키가 없으면 머리글이 없다 — 지금까지와 같다
 *   ④ 다시 만들면 바로 바뀐다 — 옛 키로는 맞지 않는다
 *   ⑤ 전체 권한이 없으면 만들 수 없다(403) · 볼 수 없으면 404
 *   ⑥ 감사 한 줄(만들기 · 다시 만들기)에 키 값이 없다
 *
 * 반사실(HANDOFF §3.3): 서명한 뒤 몸을 다시 직렬화해 보내면 ②, 목록이 키를 돌려주면 ①, 평문으로 저장하면 ① 이 실패한다.
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { SIGNATURE_HEADER, signWebhookBody, verifyWebhookSignature } from '../api/webhook-format.ts'
import { unsealWebhookSecret } from '../net/url-seal.ts'
import { recordActivity } from './activity.ts'
import { addPageWebhook, createPageWebhookSigningKey, listPageWebhooks } from './page-webhook.ts'
import { runWebhookDelivery } from './webhook-delivery.ts'
import { signatureHeaders, withSignature } from './webhook-signing.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('편집만 받은 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const page = async (title: string) => (await createPage(fx.owner.ctx, { parentPageId: null, title: titleFromPlainText(title) })).id
const record = (pageId: string) => withTransaction((tx) => recordActivity(tx, fx.owner.ctx, { pageId, type: 'block.updated' }))
const minutes = (n: number) => new Date(Date.now() + n * 60_000)

type Got = { body: string; headers: IncomingHttpHeaders }

/** 진짜 받는 서버 — 받은 바이트를 그대로 모은다. 앱이 이 host:port 로만 바깥 요청의 검사를 비켜 간다. */
async function withReceiver(body: (url: string, got: Got[]) => Promise<void>): Promise<void> {
  const got: Got[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      got.push({ body: Buffer.concat(chunks).toString('utf8'), headers: req.headers })
      res.writeHead(200).end('ok')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const saved = process.env.OUTBOUND_ALLOW_HOSTS
  process.env.OUTBOUND_ALLOW_HOSTS = `127.0.0.1:${port}`
  try {
    await body(`http://127.0.0.1:${port}/hook`, got)
  } finally {
    if (saved === undefined) delete process.env.OUTBOUND_ALLOW_HOSTS
    else process.env.OUTBOUND_ALLOW_HOSTS = saved
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
}

/** 웹훅을 걸고 사건 하나를 일으켜 한 판 보낸다 — 받은 것을 돌려준다. */
async function deliverOnce(webhookPage: string, got: Got[]): Promise<Got> {
  await record(webhookPage)
  const before = got.length
  const outcome = await runWebhookDelivery(minutes(6), { workspaces: [fx.workspaceId] })
  assert.ok(outcome.sent >= 1, JSON.stringify(outcome))
  assert.equal(got.length, before + 1)
  return got[got.length - 1]
}

describe('① 봉인 · 읽기는 키를 돌려주지 않는다', () => {
  test('★ 키는 봉인되어 저장된다 — 평문이 DB 에 없다 · 목록은 만든 날만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const target = await page('봉인')
    const hook = await addPageWebhook(fx.owner.ctx, target, 'https://hooks.example.com/seal/abc')
    assert.ok(hook.ok)
    assert.equal(hook.value.signedAt, null, '만들기 전에는 없다')

    const made = await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)
    assert.ok(made.ok, JSON.stringify(made))
    const { key } = made.value
    assert.match(key, /^whsec_[A-Za-z0-9_-]{43}$/, '무작위 32바이트(base64url) · whsec_')
    assert.ok(made.value.webhook.signedAt instanceof Date)

    // ★ 평문 저장이 아니다 — 칸의 바이트에도, 그 행 전체에도 키가 없다. 봉인을 풀면 그 키다
    const [row] = await query<{ sign_sealed: Buffer; whole: string }>(
      `SELECT sign_sealed, w::text AS whole FROM page_webhook w WHERE id = $1`,
      [hook.value.id],
    )
    assert.equal(row.sign_sealed.includes(Buffer.from(key)), false, '봉인된 칸에 평문이 없다')
    assert.equal(row.whole.includes(key), false, '행 어디에도 평문이 없다')
    assert.equal(unsealWebhookSecret(row.sign_sealed), key)

    // ★ 만든 뒤 목록 · 읽기는 키를 돌려주지 않는다 — 만든 날만
    const listed = await listPageWebhooks(fx.owner.ctx, target)
    assert.ok(listed.ok)
    assert.equal(JSON.stringify(listed.value).includes(key), false)
    assert.equal(JSON.stringify(listed.value).includes('sign_sealed'), false)
    assert.ok(listed.value[0].signedAt instanceof Date)
  })
})

describe('② ③ ④ 보낼 때의 서명', () => {
  test('★ 키가 있으면 받은 바이트 그대로 검증이 맞는다 · 키가 없으면 머리글이 없다 · 다시 만들면 옛 키로는 안 맞는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await withReceiver(async (url, got) => {
      // ③ 키가 없다 — 지금과 같다
      const plain = await page('서명 없음')
      const plainHook = await addPageWebhook(fx.owner.ctx, plain, url)
      assert.ok(plainHook.ok, JSON.stringify(plainHook))
      const unsigned = await deliverOnce(plain, got)
      assert.equal(unsigned.headers[SIGNATURE_HEADER.toLowerCase()], undefined, '키가 없으면 머리글이 없다')

      // ② 키가 있다 — 받은 바이트로 검증한다
      const target = await page('서명 있음')
      const hook = await addPageWebhook(fx.owner.ctx, target, url)
      assert.ok(hook.ok, JSON.stringify(hook))
      const first = await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)
      assert.ok(first.ok)
      const signed = await deliverOnce(target, got)
      const header = signed.headers[SIGNATURE_HEADER.toLowerCase()]
      assert.equal(typeof header, 'string')
      assert.match(header as string, /^sha256=[0-9a-f]{64}$/)
      assert.equal(verifyWebhookSignature(signed.body, header, first.value.key), true, '받은 바이트 그대로 맞는다')
      // 서명은 바이트에 걸린다 — 한 글자만 달라도 맞지 않는다
      assert.equal(verifyWebhookSignature(`${signed.body} `, header, first.value.key), false)
      // API-8 과 같은 도우미 — 같은 입력 → 같은 값
      assert.equal(header, signWebhookBody(signed.body, first.value.key))

      // ④ 다시 만들면 바로 바뀐다 — 옛 키로는 맞지 않고 새 키로 맞는다
      const second = await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)
      assert.ok(second.ok)
      assert.notEqual(second.value.key, first.value.key)
      const again = await deliverOnce(target, got)
      const header2 = again.headers[SIGNATURE_HEADER.toLowerCase()]
      assert.equal(verifyWebhookSignature(again.body, header2, first.value.key), false, '옛 키로는 안 맞는다')
      assert.equal(verifyWebhookSignature(again.body, header2, second.value.key), true)
    })
  })

  test('봉인을 풀지 못하면 보내지 않는다(unseal_failed)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const target = await page('깨진 봉인')
    const hook = await addPageWebhook(fx.owner.ctx, target, 'https://hooks.example.com/broken/abc')
    assert.ok(hook.ok)
    assert.ok((await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)).ok)
    await query(`UPDATE page_webhook SET sign_sealed = '\\x0101010101010101010101010101010101010101010101010101010101010101'::bytea WHERE id = $1`, [hook.value.id])
    await record(target)
    let called = 0
    const outcome = await runWebhookDelivery(minutes(6), {
      workspaces: [fx.workspaceId],
      send: async () => {
        called += 1
        return { ok: true, status: 200 }
      },
    })
    assert.equal(called, 0)
    assert.ok(outcome.dropped >= 1)
    const [d] = await query<{ status: string; last_error: string | null }>(`SELECT status, last_error FROM webhook_delivery WHERE webhook_id = $1`, [hook.value.id])
    assert.deepEqual([d.status, d.last_error], ['dropped', 'unseal_failed'])
  })
})

describe('⑤ 권한', () => {
  test('★ 전체 권한이 없으면 만들 수 없다 — 편집만 403 · 볼 수 없으면 404 · 키는 만들어지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const target = await page('권한')
    const hook = await addPageWebhook(fx.owner.ctx, target, 'https://hooks.example.com/perm/abc')
    assert.ok(hook.ok)
    assert.equal((await stopInheriting(fx.owner.ctx, target)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, target, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(fx.owner.ctx, target, { type: 'workspace_everyone' })).ok, true)
    assert.deepEqual(await createPageWebhookSigningKey(mate.ctx, target, hook.value.id), { ok: false, reason: 'not_found' }, '볼 수 없다')
    assert.equal((await grantAccess(fx.owner.ctx, target, { type: 'user', id: mate.userId }, 'edit')).ok, true)
    assert.deepEqual(await createPageWebhookSigningKey(mate.ctx, target, hook.value.id), { ok: false, reason: 'forbidden' }, '편집만')
    const [row] = await query<{ sign_sealed: Buffer | null }>(`SELECT sign_sealed FROM page_webhook WHERE id = $1`, [hook.value.id])
    assert.equal(row.sign_sealed, null)
  })
})

describe('⑥ 감사', () => {
  test('★ 만들기 · 다시 만들기가 한 줄씩 — 키 값은 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const target = await page('감사')
    const hook = await addPageWebhook(fx.owner.ctx, target, 'https://hooks.example.com/audit/abc')
    assert.ok(hook.ok)
    const a = await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)
    const b = await createPageWebhookSigningKey(fx.owner.ctx, target, hook.value.id)
    assert.ok(a.ok && b.ok)
    const rows = await query<{ metadata: Record<string, unknown>; whole: string }>(
      `SELECT metadata, e::text AS whole FROM audit_event e
        WHERE workspace_id = $1 AND metadata->>'webhookId' = $2 ORDER BY occurred_at, id`,
      [fx.workspaceId, hook.value.id],
    )
    assert.deepEqual(rows.map((r) => r.metadata.change), ['webhook_signing_key_created', 'webhook_signing_key_rotated'])
    for (const row of rows) {
      assert.equal(row.whole.includes(a.value.key) || row.whole.includes(b.value.key), false, '감사 줄에 키가 없다')
      assert.equal(row.metadata.webhook, 'page')
    }
  })
})

describe('도우미 — 사용자 머리글과의 충돌 · 같은 서명', () => {
  test('같은 이름(대소문자 무시)의 사용자 값은 버리고 서명이 이긴다 · 키가 없으면 그대로', () => {
    const sig = { [SIGNATURE_HEADER]: 'sha256=aaa' }
    assert.deepEqual(withSignature({ 'x-notion-signature': 'mine', 'x-token': 't' }, sig), { 'x-token': 't', [SIGNATURE_HEADER]: 'sha256=aaa' })
    assert.deepEqual(withSignature({ 'X-NOTION-SIGNATURE': 'mine' }, sig), sig)
    assert.deepEqual(withSignature({ 'x-token': 't' }, {}), { 'x-token': 't' }, '키가 없으면 사용자 머리글 그대로')
    assert.deepEqual(signatureHeaders('{}', null), {}, '키 없음 → 머리글 없음')
    assert.equal(signatureHeaders('{}', Buffer.from('깨진 봉인 깨진 봉인 깨진 봉인 깨진 봉인 깨진 봉인 깨진 봉인')), null, '못 풀면 null')
  })
})
