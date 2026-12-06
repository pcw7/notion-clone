/**
 * 자동화 "웹훅 보내기"의 서명 키 (80번 트랙 WH-1 · F-08-13, DB 필요)
 *
 * 이 파일이 지키는 것(정본 §3.10 [보강 WH-1]).
 *
 *   ① 키는 봉인되어 저장된다(액션 설정 · 쌓인 배달 모두 평문이 없다) · 만든 뒤 목록 · 읽기는 키를 돌려주지 않는다(만든 날만)
 *   ② 키가 있으면 배달에 `X-Notion-Signature` 가 실리고 가짜 받는 쪽이 **받은 바이트 그대로** 검증해 맞는다(진짜 바깥 요청의 길)
 *      · 키가 없으면 머리글이 없다 · 사용자 머리글에 같은 이름이 있으면 서명이 이긴다(사용자 값은 버린다)
 *   ③ 액션을 고쳐 저장해도(`keep`) 키는 그대로다 · 다시 만들면 바로 바뀐다 — 옛 키로는 맞지 않는다
 *   ④ 전체 권한이 없으면 만들 수 없다
 *   ⑤ 감사 한 줄(만들기 · 다시 만들기)에 키 값이 없다
 *
 * 반사실(HANDOFF §3.3): 서명한 뒤 몸을 다시 직렬화해 보내면 ②, 목록이 키를 돌려주면 ①, 평문으로 저장하면 ① 이 실패한다.
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'

import { probeDatabase, makeFixture, createUser, joinAs, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { createRow, updateCells } from '../database/row.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { SIGNATURE_HEADER, verifyWebhookSignature } from '../api/webhook-format.ts'
import { unsealWebhookSecret } from '../net/url-seal.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createDbAutomation, createDbAutomationWebhookKey, listDbAutomations, updateDbAutomation } from './db-automation.ts'
import { runAutomationDispatch } from './dispatch.ts'
import { runAutomationWebhooks } from './webhook-send.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  assert.equal((await setWorkspacePlan(fx.workspaceId, 'plus')).ok, true)
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${JSON.stringify(r)}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

type Got = { body: string; headers: IncomingHttpHeaders }

/** 진짜 받는 서버 — 받은 바이트를 그대로 모은다. */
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

type Table = { db: string; ds: string; qty: string; row: string }
async function table(name: string): Promise<Table> {
  const db = unwrap(await createDatabase(fx.owner.ctx, { name }))
  const ds = db.dataSourceId
  const qty = unwrap(await addProperty(fx.owner.ctx, ds, { name: '수량', type: 'number' })).properties.find((p) => p.name === '수량')!.id
  const row = unwrap(await createRow(fx.owner.ctx, ds)).id
  return { db: db.id, ds, qty, row }
}

const hook = (tb: Table, extra: Record<string, unknown>) => ({
  type: 'send_webhook',
  config: { v: 1, headers: [], properties: [tb.qty], ...extra },
})
const refOf = async (tb: Table, automationId: string): Promise<string> => {
  const listed = unwrap(await listDbAutomations(fx.owner.ctx, tb.ds))
  const action = listed.find((a) => a.id === automationId)!.actions[0]
  return (action.config as { ref: string }).ref
}

let counter = 0
/** 셀을 바꿔 트리거하고 쌓인 배달을 한 판 보낸다 — 받은 것을 돌려준다. */
async function fire(tb: Table, got: Got[]): Promise<Got> {
  counter += 1
  unwrap(await updateCells(fx.owner.ctx, tb.row, { cells: [{ propertyId: tb.qty, value: { type: 'number', number: 100 + counter } }] }))
  await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [fx.workspaceId] })
  const before = got.length
  const outcome = await runAutomationWebhooks(new Date(Date.now() + 20_000), { workspaces: [fx.workspaceId] })
  assert.ok(outcome.sent >= 1, JSON.stringify(outcome))
  assert.equal(got.length, before + 1)
  return got[got.length - 1]
}

describe('① 봉인 · 읽기는 키를 돌려주지 않는다', () => {
  test('★ 키는 봉인되어 저장된다 — 액션 설정에 평문이 없다 · 목록은 만든 날만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('봉인 표')
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '봉인',
        triggers: [{ type: 'property_edited', propertyId: tb.qty }],
        actions: [hook(tb, { url: 'https://hooks.example.com/seal/abc' })],
      }),
    )
    const before = unwrap(await listDbAutomations(fx.owner.ctx, tb.ds))
    assert.equal((before[0].actions[0].config as { signedAt: unknown }).signedAt, null, '만들기 전에는 없다')

    const ref = await refOf(tb, auto.id)
    const made = unwrap(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, ref))
    assert.match(made.key, /^whsec_[A-Za-z0-9_-]{43}$/)

    const [row] = await query<{ config: { signSealed: string }; whole: string }>(`SELECT config, a::text AS whole FROM automation_action a WHERE id = $1`, [ref])
    assert.equal(row.whole.includes(made.key), false, '액션 행 어디에도 평문이 없다')
    assert.equal(unsealWebhookSecret(Buffer.from(row.config.signSealed, 'base64')), made.key, '봉인을 풀면 그 키')

    const listed = JSON.stringify(unwrap(await listDbAutomations(fx.owner.ctx, tb.ds)))
    assert.equal(listed.includes(made.key), false)
    assert.equal(listed.includes('signSealed'), false)
    assert.ok(listed.includes(made.signedAt), '만든 날은 보인다')
  })
})

describe('② ③ 보낼 때의 서명 · 고쳐도 · 다시 만들면', () => {
  test('★ 받은 바이트 그대로 검증이 맞는다 · 키가 없으면 머리글이 없다 · 사용자 머리글은 서명에 진다 · keep 이 키를 옮긴다 · 다시 만들면 옛 키는 안 맞는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await withReceiver(async (url, got) => {
      // 키가 없다 — 머리글이 없다(사용자 머리글은 그대로)
      const plainTb = await table('서명 없음 표')
      unwrap(
        await createDbAutomation(fx.owner.ctx, plainTb.ds, {
          name: '서명 없음',
          triggers: [{ type: 'property_edited', propertyId: plainTb.qty }],
          actions: [hook(plainTb, { url, headers: [{ name: 'X-Token', value: 'tok' }] })],
        }),
      )
      const unsigned = await fire(plainTb, got)
      assert.equal(unsigned.headers[SIGNATURE_HEADER.toLowerCase()], undefined)
      assert.equal(unsigned.headers['x-token'], 'tok')

      // 키가 있다 — 사용자 머리글에 같은 이름이 있어도 서명이 이긴다
      const tb = await table('서명 있음 표')
      const auto = unwrap(
        await createDbAutomation(fx.owner.ctx, tb.ds, {
          name: '서명 있음',
          triggers: [{ type: 'property_edited', propertyId: tb.qty }],
          actions: [hook(tb, { url, headers: [{ name: 'X-Notion-Signature', value: 'forged' }, { name: 'X-Token', value: 'tok' }] })],
        }),
      )
      const first = unwrap(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, await refOf(tb, auto.id)))
      const signed = await fire(tb, got)
      const header = signed.headers[SIGNATURE_HEADER.toLowerCase()]
      assert.match(header as string, /^sha256=[0-9a-f]{64}$/)
      assert.notEqual(header, 'forged', '사용자 값은 버린다')
      assert.equal(verifyWebhookSignature(signed.body, header, first.key), true, '받은 바이트 그대로 맞는다')
      assert.equal(verifyWebhookSignature(`${signed.body} `, header, first.key), false)
      assert.equal(signed.headers['x-token'], 'tok', '다른 사용자 머리글은 그대로')
      const [delivery] = await query<{ sign_sealed: Buffer; whole: string }>(
        `SELECT sign_sealed, d::text AS whole FROM automation_delivery d WHERE automation_id = $1`,
        [auto.id],
      )
      assert.equal(unsealWebhookSecret(delivery.sign_sealed), first.key, '쌓을 때 봉인을 옮겨 싣는다')
      assert.equal(delivery.whole.includes(first.key), false, '배달 행에도 평문이 없다')

      // ③ 액션을 고쳐 저장해도(keep) 키는 그대로 — 같은 키로 검증된다
      const ref = await refOf(tb, auto.id)
      unwrap(await updateDbAutomation(fx.owner.ctx, tb.ds, auto.id, { actions: [{ type: 'send_webhook', config: { v: 1, keep: ref, headers: [], properties: [] } }] }))
      const kept = await fire(tb, got)
      assert.equal(verifyWebhookSignature(kept.body, kept.headers[SIGNATURE_HEADER.toLowerCase()], first.key), true, 'keep 이 키를 옮겼다')

      // 다시 만들면 바로 바뀐다
      const second = unwrap(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, await refOf(tb, auto.id)))
      assert.notEqual(second.key, first.key)
      const again = await fire(tb, got)
      const header2 = again.headers[SIGNATURE_HEADER.toLowerCase()]
      assert.equal(verifyWebhookSignature(again.body, header2, first.key), false, '옛 키로는 안 맞는다')
      assert.equal(verifyWebhookSignature(again.body, header2, second.key), true)
    })
  })
})

describe('④ 권한', () => {
  test('★ 전체 권한이 없으면 만들 수 없다 — 키는 만들어지지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mate = await joinAs(fx.workspaceId, await createUser('권한 없는 사람'), 'member')
    const tb = await table('권한 표')
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '권한',
        triggers: [{ type: 'property_edited', propertyId: tb.qty }],
        actions: [hook(tb, { url: 'https://hooks.example.com/perm/abc' })],
      }),
    )
    const ref = await refOf(tb, auto.id)
    // 표에서 소유자만 전체 권한 · 동료는 고치기(edit)만
    assert.equal((await stopInheriting(fx.owner.ctx, tb.db)).ok, true)
    assert.equal((await grantAccess(fx.owner.ctx, tb.db, { type: 'user', id: fx.owner.userId }, 'full_access')).ok, true)
    await revokeAccess(fx.owner.ctx, tb.db, { type: 'workspace_everyone' })
    assert.equal((await grantAccess(fx.owner.ctx, tb.db, { type: 'user', id: mate.userId }, 'edit')).ok, true)
    assert.deepEqual(await createDbAutomationWebhookKey(mate.ctx, tb.ds, auto.id, ref), { ok: false, reason: 'forbidden' })
    const [row] = await query<{ config: { signSealed?: string } }>(`SELECT config FROM automation_action WHERE id = $1`, [ref])
    assert.equal(row.config.signSealed, undefined)
    assert.deepEqual(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, 'not-a-uuid'), { ok: false, reason: 'not_found' })
  })
})

describe('⑤ 감사', () => {
  test('★ 만들기 · 다시 만들기가 한 줄씩 — 키 값은 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const tb = await table('감사 표')
    const auto = unwrap(
      await createDbAutomation(fx.owner.ctx, tb.ds, {
        name: '감사',
        triggers: [{ type: 'property_edited', propertyId: tb.qty }],
        actions: [hook(tb, { url: 'https://hooks.example.com/audit/abc' })],
      }),
    )
    const ref = await refOf(tb, auto.id)
    const a = unwrap(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, ref))
    const b = unwrap(await createDbAutomationWebhookKey(fx.owner.ctx, tb.ds, auto.id, ref))
    const rows = await query<{ metadata: Record<string, unknown>; whole: string }>(
      `SELECT metadata, e::text AS whole FROM audit_event e WHERE workspace_id = $1 AND metadata->>'webhookId' = $2 ORDER BY occurred_at, id`,
      [fx.workspaceId, ref],
    )
    assert.deepEqual(rows.map((r) => r.metadata.change), ['webhook_signing_key_created', 'webhook_signing_key_rotated'])
    for (const row of rows) {
      assert.equal(row.whole.includes(a.key) || row.whole.includes(b.key), false, '감사 줄에 키가 없다')
      assert.equal(row.metadata.webhook, 'automation')
    }
  })
})
