/**
 * 웹훅 시험 보내기 · 배달 기록 (WH-2 · F-11-19, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.8 [보강 WH-2]).
 *
 *   ① 문 — 전체 권한만(편집만 받았으면 forbidden · 볼 수 없으면 not_found) · 워크스페이스가 웹훅을 껐으면 webhooks_disabled
 *   ② 시험 보내기 — 합성 이벤트(`webhook.test`) 하나를 서명해 보낸다 · 큐에 행이 생기지 않는다 · 멈춘 웹훅도 보낸다 · 결과 네 갈래
 *   ③ 속도 제한 — 웹훅마다 30초에 한 번(둘째는 too_many_tests · 보내지 않는다) · 다른 웹훅은 따로 센다 · 시간이 지나면 다시 된다
 *   ④ 배달 기록 — 최근 순 · 최대 20건 · 진행 중도 포함 · `last_error` 원문이 응답에 없다
 *
 * 보내기는 `Sender` 를 가짜로 바꿔 끼운다(바깥으로 나가지 않는다). DDL 은 쓰지 않는다.
 * 반사실: 문을 빼면 ①, 큐에 넣으면 ②, last_test_at 을 쓰지 않으면 ③, last_error 를 고르면 ④ 가 실패한다.
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { updateSetting } from '../settings/settings.ts'
import type { OutboundResult } from '../net/outbound.ts'
import { verifyWebhookSignature } from '../api/webhook-format.ts'
import { addPageWebhook, createPageWebhookSigningKey, setPageWebhookPaused, webhookFailureStatus } from './page-webhook.ts'
import type { Sender } from './webhook-delivery.ts'
import { classifyOutbound, listWebhookDeliveries, sendPageWebhookTest } from './webhook-test.ts'
import { WEBHOOKS_SETTING_KEY } from './webhook-switch.ts'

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
    await updateSetting(fx.owner.ctx, WEBHOOKS_SETTING_KEY, true)
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const page = async (title: string) => (await createPage(fx.owner.ctx, { parentPageId: null, title: titleFromPlainText(title) })).id
const hookOn = async (pageId: string): Promise<string> => {
  const added = await addPageWebhook(fx.owner.ctx, pageId, `https://hooks.example.com/ok/${randomUUID()}`)
  assert.ok(added.ok, JSON.stringify(added))
  return added.value.id
}
/** 받는 쪽 흉내 — 보낸 것(주소 · 본문 · 머리글)을 모으고 정한 결과를 돌려준다. */
function receiver(result: OutboundResult = { ok: true, status: 200 }) {
  const calls: { url: string; body: string; headers: Readonly<Record<string, string>> }[] = []
  const send: Sender = async (url, _payload, wire) => {
    calls.push({ url, body: wire.body, headers: wire.headers })
    return result
  }
  return { send, calls }
}
const rewind = (webhookId: string) => query(`UPDATE page_webhook SET last_test_at = now() - interval '31 seconds' WHERE id = $1`, [webhookId])
const queued = async (webhookId: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM webhook_delivery WHERE webhook_id = $1`, [webhookId]))[0].n

async function restrict(pageId: string, level: 'edit' | null): Promise<void> {
  assert.equal((await stopInheriting(fx.owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(fx.owner.ctx, pageId, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(fx.owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
  if (level !== null) assert.equal((await grantAccess(fx.owner.ctx, pageId, { type: 'user', id: mate.userId }, level)).ok, true)
}

describe('① 문', () => {
  test('★ 전체 권한만 — 편집만 받았으면 forbidden · 볼 수 없으면 not_found · 없는 웹훅도 not_found (시험도 기록도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const editable = await page('편집만 되는 글')
    const hook = await hookOn(editable)
    await restrict(editable, 'edit')
    const r = receiver()
    assert.deepEqual(await sendPageWebhookTest(mate.ctx, editable, hook, { send: r.send }), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await listWebhookDeliveries(mate.ctx, editable, hook), { ok: false, reason: 'forbidden' })

    const hidden = await page('못 보는 글')
    const hiddenHook = await hookOn(hidden)
    await restrict(hidden, null)
    assert.deepEqual(await sendPageWebhookTest(mate.ctx, hidden, hiddenHook, { send: r.send }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await listWebhookDeliveries(mate.ctx, hidden, hiddenHook), { ok: false, reason: 'not_found' })

    assert.deepEqual(await sendPageWebhookTest(fx.owner.ctx, editable, randomUUID(), { send: r.send }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await sendPageWebhookTest(fx.owner.ctx, editable, '아님', { send: r.send }), { ok: false, reason: 'not_found' })
    // 다른 페이지의 웹훅 id 로는 닿지 않는다
    const other = await page('다른 글')
    assert.deepEqual(await sendPageWebhookTest(fx.owner.ctx, other, hook, { send: r.send }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await listWebhookDeliveries(fx.owner.ctx, other, hook), { ok: false, reason: 'not_found' })
    assert.equal(r.calls.length, 0, '거절된 시험은 아무것도 보내지 않는다')
    assert.equal((await query<{ t: Date | null }>(`SELECT last_test_at AS t FROM page_webhook WHERE id = $1`, [hook]))[0].t, null, '거절은 속도 제한을 쓰지 않는다')
  })

  test('★ 워크스페이스가 웹훅을 껐으면 webhooks_disabled — 보내지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('꺼진 곳')
    const hook = await hookOn(top)
    assert.equal((await updateSetting(fx.owner.ctx, WEBHOOKS_SETTING_KEY, false)).ok, true)
    try {
      const r = receiver()
      assert.deepEqual(await sendPageWebhookTest(fx.owner.ctx, top, hook, { send: r.send }), { ok: false, reason: 'webhooks_disabled' })
      assert.equal(r.calls.length, 0)
    } finally {
      assert.equal((await updateSetting(fx.owner.ctx, WEBHOOKS_SETTING_KEY, true)).ok, true)
    }
  })
})

describe('② 시험 보내기', () => {
  test('★ 합성 이벤트 하나를 서명해 보낸다 · 큐에 행이 생기지 않는다 · 본문 내용은 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('시험할 글')
    const hook = await hookOn(top)
    const made = await createPageWebhookSigningKey(fx.owner.ctx, top, hook)
    assert.ok(made.ok)
    const r = receiver()
    const sent = await sendPageWebhookTest(fx.owner.ctx, top, hook, { send: r.send })
    assert.deepEqual(sent, { ok: true, value: { ok: true, httpStatus: 200, outcome: 'sent' } })
    assert.equal(r.calls.length, 1)
    const [call] = r.calls
    const body = JSON.parse(call.body)
    assert.equal(body.notion_clone.events.length, 1)
    assert.equal(body.notion_clone.events[0].type, 'webhook.test')
    assert.equal(body.notion_clone.events[0].page_id, top)
    assert.equal(body.notion_clone.event_count, 1)
    assert.ok(body.text.includes('시험할 글'))
    const signature = call.headers['X-Notion-Signature'] ?? call.headers['x-notion-signature']
    assert.ok(typeof signature === 'string' && verifyWebhookSignature(call.body, signature, made.value.key), '진짜 배달과 같은 서명이다')
    assert.equal(await queued(hook), 0, '큐(webhook_delivery)에 넣지 않는다')
    assert.ok((await query<{ t: Date | null }>(`SELECT last_test_at AS t FROM page_webhook WHERE id = $1`, [hook]))[0].t !== null)
  })

  test('★ 멈춘 웹훅도 시험된다 — 사람이 누른 것이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('멈춘 글')
    const hook = await hookOn(top)
    assert.ok((await setPageWebhookPaused(fx.owner.ctx, top, hook, true)).ok)
    const r = receiver()
    const sent = await sendPageWebhookTest(fx.owner.ctx, top, hook, { send: r.send })
    assert.ok(sent.ok && sent.value.outcome === 'sent')
    assert.equal(r.calls.length, 1)
  })

  test('★ 결과는 네 갈래 — 상대 오류(코드) · 연결 못 함 · 막힘 · 원문은 말하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('결과 글')
    const hook = await hookOn(top)
    const cases: [OutboundResult, { ok: boolean; httpStatus: number | null; outcome: string }][] = [
      [{ ok: false, reason: 'http_error', status: 500, detail: 'HTTP 500 internal-secret' }, { ok: false, httpStatus: 500, outcome: 'http_error' }],
      [{ ok: false, reason: 'network', status: null, detail: 'ECONNREFUSED 10.0.0.5:443' }, { ok: false, httpStatus: null, outcome: 'unreachable' }],
      [{ ok: false, reason: 'dns', status: null, detail: 'ENOTFOUND' }, { ok: false, httpStatus: null, outcome: 'unreachable' }],
      [{ ok: false, reason: 'timeout', status: null, detail: 'timeout' }, { ok: false, httpStatus: null, outcome: 'unreachable' }],
      [{ ok: false, reason: 'blocked_address', status: null, detail: '10.0.0.5' }, { ok: false, httpStatus: null, outcome: 'blocked' }],
      [{ ok: false, reason: 'blocked_url', status: null, detail: 'x' }, { ok: false, httpStatus: null, outcome: 'blocked' }],
      [{ ok: false, reason: 'redirect', status: 302, detail: 'x' }, { ok: false, httpStatus: 302, outcome: 'http_error' }],
    ]
    for (const [outbound, expected] of cases) {
      await rewind(hook)
      const sent = await sendPageWebhookTest(fx.owner.ctx, top, hook, { send: receiver(outbound).send })
      assert.deepEqual(sent, { ok: true, value: expected })
      assert.ok(!JSON.stringify(sent).includes('secret') && !JSON.stringify(sent).includes('10.0.0.5'), '원문 · 주소를 돌려주지 않는다')
      assert.deepEqual(classifyOutbound(outbound), expected)
    }
  })

  test('실패 상태 코드가 HTTP 로 — 속도 제한 429', () => {
    assert.equal(webhookFailureStatus('too_many_tests'), 429)
    assert.equal(webhookFailureStatus('forbidden'), 403)
  })
})

describe('③ 속도 제한', () => {
  test('★ 웹훅마다 30초에 한 번 — 둘째는 too_many_tests(남은 초) · 보내지 않는다 · 다른 웹훅은 따로 · 시간이 지나면 다시', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('빠른 글')
    const a = await hookOn(top)
    const b = await hookOn(top)
    const r = receiver()
    assert.ok((await sendPageWebhookTest(fx.owner.ctx, top, a, { send: r.send })).ok)
    const second = await sendPageWebhookTest(fx.owner.ctx, top, a, { send: r.send })
    assert.ok(!second.ok && second.reason === 'too_many_tests')
    assert.ok(!second.ok && second.retryAfterSeconds !== undefined && second.retryAfterSeconds >= 1 && second.retryAfterSeconds <= 30, JSON.stringify(second))
    assert.equal(r.calls.length, 1, '막힌 시험은 보내지 않는다')
    assert.ok((await sendPageWebhookTest(fx.owner.ctx, top, b, { send: r.send })).ok, '다른 웹훅은 따로 센다')
    await rewind(a)
    assert.ok((await sendPageWebhookTest(fx.owner.ctx, top, a, { send: r.send })).ok, '30초가 지나면 다시 된다')
    assert.equal(r.calls.length, 3)
  })

  test('★ 실패한 시험도 센다 · 동시에 눌러도 하나만 간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('동시 글')
    const hook = await hookOn(top)
    const r = receiver({ ok: false, reason: 'network', status: null, detail: 'x' })
    const results = await Promise.all([1, 2, 3, 4].map(() => sendPageWebhookTest(fx.owner.ctx, top, hook, { send: r.send })))
    assert.equal(results.filter((x) => x.ok).length, 1, JSON.stringify(results))
    assert.equal(results.filter((x) => !x.ok && x.reason === 'too_many_tests').length, 3)
    assert.equal(r.calls.length, 1)
  })
})

describe('④ 배달 기록', () => {
  test('★ 최근 순 · 최대 20건 · 진행 중도 · last_error 원문은 응답에 없다 · 시험은 섞이지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const top = await page('기록 글')
    const hook = await hookOn(top)
    assert.deepEqual(await listWebhookDeliveries(fx.owner.ctx, top, hook), { ok: true, value: [] })
    // 시험은 기록에 서지 않는다
    assert.ok((await sendPageWebhookTest(fx.owner.ctx, top, hook, { send: receiver().send })).ok)

    // 25건 — i 가 클수록 최근. 마지막 둘은 진행 중(pending · collecting — 한 웹훅에 모으는 중은 하나뿐)
    for (let i = 0; i < 25; i += 1) {
      const status = i === 24 ? 'collecting' : i === 23 ? 'pending' : i % 5 === 0 ? 'failed' : i % 7 === 0 ? 'dropped' : 'sent'
      await query(
        `INSERT INTO webhook_delivery (id, webhook_id, event_ids, window_end, status, attempts, next_attempt_at, last_status, last_error, finished_at, created_at)
         VALUES ($1, $2, $3, now(), $4, $5, $6, $7, $8, $9, now() - make_interval(mins => $10))`,
        [
          randomUUID(),
          hook,
          [randomUUID(), randomUUID()],
          status,
          status === 'collecting' ? 0 : 1,
          status === 'pending' ? new Date(Date.now() + 60_000) : null,
          status === 'failed' ? 500 : status === 'sent' ? 200 : null,
          'Error: connect ECONNREFUSED 10.1.2.3:443 secret-internal',
          status === 'pending' || status === 'collecting' ? null : new Date(),
          25 - i,
        ],
      )
    }
    const listed = await listWebhookDeliveries(fx.owner.ctx, top, hook)
    assert.ok(listed.ok)
    assert.equal(listed.value.length, 20, '최대 20건')
    assert.deepEqual(listed.value.slice(0, 2).map((d) => d.status), ['collecting', 'pending'], '최근 순 — 진행 중이 앞')
    const times = listed.value.map((d) => d.createdAt.getTime())
    assert.deepEqual(times, [...times].sort((x, y) => y - x))
    assert.equal(listed.value[0].eventCount, 2)
    assert.equal(listed.value[1].nextAttemptAt !== null, true)
    assert.equal(listed.value[1].finishedAt, null)
    const failed = listed.value.find((d) => d.status === 'failed')
    assert.deepEqual([failed?.httpStatus, failed?.attempts], [500, 1])
    const json = JSON.stringify(listed)
    assert.ok(!json.includes('secret-internal') && !json.includes('10.1.2.3') && !json.includes('last_error') && !json.includes('lastError'), 'last_error 원문이 없다')

    const few = await listWebhookDeliveries(fx.owner.ctx, top, hook, 3)
    assert.ok(few.ok && few.value.length === 3)
    const clamped = await listWebhookDeliveries(fx.owner.ctx, top, hook, 500)
    assert.ok(clamped.ok && clamped.value.length === 20)
    assert.equal((await listWebhookDeliveries(fx.owner.ctx, asBlockId(top), hook, Number.NaN)).ok, true)
  })
})
