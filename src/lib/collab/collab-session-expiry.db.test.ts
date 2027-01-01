/**
 * 협업 서버 — 세션이 시간이 지나 만료되면 연결을 닫는다 · 다시 판정 실패는 닫는다 (CR-1 · F-05-19)
 *
 * 실제 Postgres · 실제 WebSocket. 만료 시각을 DML 로 바로 앞에 당겨 놓고(붙기 **전에** — 0016 트리거가 신호를 낸다) 쓰기 · 신호 없이
 * 시간이 지나가기만 하는 장면을 만든다. 시간에 기대는 검사는 넉넉한 상한 안에서 "닫힘 이벤트" 를 기다린다.
 */
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { hashSessionToken } from '../auth/session-context.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { cookieOf, join, ready, startServer, waitFor, waitUntil } from '../testing/collab-server-harness.ts'
import { collabDocumentName } from './collab-server.ts'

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

/** 워크스페이스 · 소유자 · 페이지 하나 — 멤버는 `member()` 로 사람마다 따로 만든다(세션을 사람마다 따로 만지려고). */
async function fixture() {
  const workspaceId = await createBareWorkspace('세션 만료')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const page = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('페이지') })
  const saved = await savePageBody(owner.ctx, page.id as never, {
    blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('원문')] }],
  })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  const pageId: string = page.id
  const member = async (): Promise<Actor> => joinAs(workspaceId, await createUser('멤버'), 'member')
  return { owner, member, pageId, name: collabDocumentName(workspaceId, pageId) }
}

const expireIn = (actor: Actor, interval: string) =>
  query(`UPDATE user_session SET expires_at = now() + $2::interval WHERE token_hash = $1`, [hashSessionToken(actor.token), interval])

describe('CR-1 세션 만료', () => {
  test('★ 만료가 몇 초 앞인 연결은 쓰기 · 신호 없이 시각이 지나면 unauthenticated 로 닫힌다 — 먼 연결은 그대로다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member, pageId, name, owner } = await fixture()
    void pageId
    const soon = await member()
    const far = await member()
    await expireIn(soon, '2 seconds')
    const server = await startServer(t)
    const [a, b, c] = [join(t, server.url, name, cookieOf(soon)), join(t, server.url, name, cookieOf(far)), join(t, server.url, name, cookieOf(owner))]
    await ready(a, b, c)
    assert.deepEqual(a.closed, [], '전제: 아직 열려 있다')

    await waitFor('만료가 지나 연결이 닫힌다', () => a.closed.length > 0, 15_000)
    assert.deepEqual(a.closed, ['unauthenticated'])
    // 같은 사람이 아닌 연결은 건드리지 않는다
    await waitUntil(() => b.closed.length > 0 || c.closed.length > 0, 1500)
    assert.deepEqual([b.closed, c.closed], [[], []])
    assert.equal(b.provider.isAuthenticated, true)
  })

  test('세션이 연장되면(만료 시각 변경) 옛 시각이 지나도 열려 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member, name } = await fixture()
    const person = await member()
    await expireIn(person, '2 seconds')
    const server = await startServer(t)
    const p = join(t, server.url, name, cookieOf(person))
    await ready(p)
    await expireIn(person, '1 hour') // 신호가 다시 판정을 부르고, 그 판정이 새 시각으로 타이머를 다시 건다
    await waitUntil(() => p.closed.length > 0, 4500) // 옛 시각 + 여유
    assert.deepEqual(p.closed, [])
    assert.equal(p.provider.isAuthenticated, true)
  })

  test('★ 임시 멤버의 기한(TM-1)이 지나면 열린 연결이 닫힌다 — 붙은 뒤에 앞당겨도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member, name } = await fixture()
    const person = await member()
    const server = await startServer(t)
    const p = join(t, server.url, name, cookieOf(person))
    await ready(p)
    // 붙은 뒤에 기한을 2초 앞으로 — 0016 의 신호가 다시 판정을 부르고, 그 판정이 새 기한으로 타이머를 건다
    await query(
      `UPDATE workspace_member SET is_temporary = true, expires_at = now() + interval '2 seconds' WHERE workspace_id = $1 AND user_id = $2`,
      [person.ctx.workspaceId, person.userId],
    )
    assert.deepEqual(p.closed, [], '전제: 아직 열려 있다')
    await waitFor('기한이 지나 연결이 닫힌다', () => p.closed.length > 0, 15_000)
    assert.deepEqual(p.closed, ['not_found'])
  })

  test('끊은 연결의 만료 타이머는 남지 않는다 — 서버를 내려도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member, name } = await fixture()
    const [one, two] = [await member(), await member()]
    const counts: number[] = []
    const server = await startServer(t, { onExpiryTimers: (n) => counts.push(n) })
    const a = join(t, server.url, name, cookieOf(one))
    const b = join(t, server.url, name, cookieOf(two))
    await ready(a, b)
    assert.equal(counts.at(-1), 2, '전제: 연결마다 타이머 하나')
    a.provider.destroy()
    await waitFor('끊은 연결의 타이머가 걷힌다', () => counts.at(-1) === 1)
    await server.stop()
    assert.equal(counts.at(-1), 0, '서버를 내려도 타이머가 남았다')
  })

  test('★ 다시 판정 중 DB 오류면 unavailable 로 닫는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member, name, owner } = await fixture()
    const person = await member()
    let failing = false
    const server = await startServer(t, {
      beforeRecheckVerdict: async () => {
        if (failing) throw new Error('판정 중 DB 오류(검사가 끼웠다)')
      },
    })
    const [a, bystander] = [join(t, server.url, name, cookieOf(person)), join(t, server.url, name, cookieOf(owner))]
    await ready(a, bystander)
    failing = true
    await expireIn(person, '1 hour') // 사용자 신호 → 그 사람의 연결만 다시 판정한다
    await waitFor('다시 판정 오류로 닫힌다', () => a.closed.length > 0)
    assert.deepEqual(a.closed, ['unavailable'])
    assert.deepEqual(bystander.closed, [], '범위 밖의 연결은 그대로다')
  })
})
