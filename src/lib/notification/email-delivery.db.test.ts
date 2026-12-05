/**
 * 알림 메일 — 예약 · 보내기 · 읽으면 취소 (71번 트랙 NE-1 · F-11-11, DB 필요)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 예약 — 알림 행 → 5분 뒤 pending 배달 하나(트리거) · 메일을 끈 사람 · 이미 읽음인 알림은 예약하지 않는다
 *   ② 보내기 — 시각 전에는 안 보낸다 · 읽으면 `read_before_send` · 지금 보면 `user_active`(항상 보내기면 보낸다) · 멤버가 아니면 `not_member` ·
 *      주소가 없으면 `no_address` · 예약 뒤에 끈 메일은 `channel_disabled`
 *   ③ 묶기 — 알림 3건 → 메일 1통 · 배달 3건 sent
 *   ④ 실패 — failed + 백오프 · 다음 판에 다시 · 3번에서 끝
 *   ⑤ 동시 — 두 워커가 같은 묶음을 잡아도 한 통
 *   ⑥ 내용 없음 — 메일 글에 페이지 제목이 없다(콘솔 출력 포함) · 출력 꼴이 고정이다
 *
 * 시각은 실행기가 정한다(`now` 를 준다) · 검사마다 새 워크스페이스 · 새 사람이라 서로 섞이지 않는다.
 *
 * 반사실(HANDOFF §3.3): 읽음 재확인을 빼면 ②의 read_before_send, 잠금(advisory + SKIP LOCKED)을 빼면 ⑤, 메일에 제목을 넣으면 ⑥ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { NotificationDigestMail } from '../auth/mailer.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import type { WorkspaceId } from '../ids.ts'
import { runNotificationEmailSend } from './email-delivery.ts'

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

type Scene = { workspaceId: WorkspaceId; who: Actor; pageId: string; title: string }

/** 검사마다 새 워크스페이스 · 새 받는 사람 · 독특한 제목의 페이지. */
async function scene(): Promise<Scene> {
  const workspaceId = await createBareWorkspace('메일 시험실 ' + randomUUID().slice(0, 6))
  const who = await joinAs(workspaceId, await createUser('받는 사람'), 'member')
  const owner = await joinAs(workspaceId, await createUser('만든 사람'), 'owner')
  const title = `비밀제목-${randomUUID().slice(0, 8)}`
  const page = await createPage(owner.ctx, { parentPageId: null, title: titleFromPlainText(title) })
  return { workspaceId, who, pageId: page.id, title }
}

async function notify(s: Scene, kind = 'comment', readAt: Date | null = null): Promise<string> {
  const id = randomUUID()
  await query(
    `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
     VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, $7, now(), $8)`,
    [id, s.who.userId, s.workspaceId, s.pageId, randomUUID(), kind, `t:${id}`, readAt],
  )
  return id
}

const delivery = (notificationId: string) =>
  queryOne<{ state: string; suppress_reason: string | null; attempts: number; scheduled_at: Date; sent_at: Date | null; last_error: string | null }>(
    `SELECT state, suppress_reason, attempts, scheduled_at, sent_at, last_error FROM notification_delivery WHERE notification_id = $1`,
    [notificationId],
  )

const minutes = (m: number) => new Date(Date.now() + m * 60_000)
const inactive = async () => new Set<string>()

/** 보내기를 모아 두는 가짜 발송기. */
function spy() {
  const mails: NotificationDigestMail[] = []
  return { mails, send: async (m: NotificationDigestMail) => void mails.push(m) }
}

const run = (s: Scene, now: Date, extra: Parameters<typeof runNotificationEmailSend>[1] = {}) =>
  runNotificationEmailSend(now, { workspaces: [s.workspaceId], activeUsers: inactive, ...extra })

describe('① 예약', () => {
  test('알림 → 5분 뒤 pending 배달 하나 · 대표 주소(A4)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    const d = await delivery(id)
    assert.equal(d.state, 'pending')
    const wait = (d.scheduled_at.getTime() - Date.now()) / 60_000
    assert.ok(wait > 4 && wait <= 5.1, `5분 뒤여야 한다: ${wait}`)
    const target = await queryOne<{ ok: boolean }>(
      `SELECT (d.target_email_id = e.id AND e.is_primary) AS ok FROM notification_delivery d, user_email e
        WHERE d.notification_id = $1 AND e.user_id = $2 AND e.is_primary`,
      [id, s.who.userId],
    )
    assert.equal(target.ok, true)
  })

  test('메일을 끈 사람 · 이미 읽음인 알림은 예약하지 않는다 · 행이 없으면 켜짐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const read = await notify(s, 'comment', new Date())
    assert.equal((await query(`SELECT 1 FROM notification_delivery WHERE notification_id = $1`, [read])).length, 0)
    await query(`INSERT INTO user_notification_pref (user_id, email) VALUES ($1, false)`, [s.who.userId])
    const off = await notify(s)
    assert.equal((await query(`SELECT 1 FROM notification_delivery WHERE notification_id = $1`, [off])).length, 0)
    await query(`UPDATE user_notification_pref SET email = true WHERE user_id = $1`, [s.who.userId])
    const on = await notify(s)
    assert.equal((await delivery(on)).state, 'pending')
  })
})

describe('② 보내기', () => {
  test('시각 전에는 보내지 않는다 · 시각이 지나면 한 통 · sent', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s, 'mention')
    const { mails, send } = spy()
    assert.equal((await run(s, minutes(4), { send })).mails, 0)
    assert.equal((await delivery(id)).state, 'pending')
    const out = await run(s, minutes(6), { send })
    assert.equal(out.mails, 1)
    assert.equal(out.sent, 1)
    const d = await delivery(id)
    assert.equal(d.state, 'sent')
    assert.notEqual(d.sent_at, null)
    assert.equal(mails[0]?.to, s.who.email)
    assert.equal(mails[0]?.total, 1)
    assert.deepEqual(mails[0]?.counts, [{ label: '멘션', count: 1 }])
    // 다시 돌려도 더 보내지 않는다
    assert.equal((await run(s, minutes(7), { send })).mails, 0)
  })

  test('★ 읽으면 취소 — read_before_send', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    await query(`UPDATE notification SET read_at = now() WHERE id = $1`, [id])
    const { mails, send } = spy()
    const out = await run(s, minutes(6), { send })
    assert.equal(mails.length, 0)
    assert.equal(out.suppressed.read_before_send, 1)
    const d = await delivery(id)
    assert.deepEqual([d.state, d.suppress_reason], ['suppressed', 'read_before_send'])
  })

  test('읽은 것은 빼고 안 읽은 것만 한 통에 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const a = await notify(s)
    await notify(s)
    await query(`UPDATE notification SET read_at = now() WHERE id = $1`, [a])
    const { mails, send } = spy()
    await run(s, minutes(6), { send })
    assert.equal(mails.length, 1)
    assert.equal(mails[0]?.total, 1)
  })

  test('★ 지금 앱을 보고 있으면 user_active · always_send_email 이면 보낸다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    const active = async (ids: readonly string[]) => new Set(ids)
    const { mails, send } = spy()
    const out = await run(s, minutes(6), { send, activeUsers: active })
    assert.equal(mails.length, 0)
    assert.equal(out.suppressed.user_active, 1)
    assert.equal((await delivery(id)).suppress_reason, 'user_active')

    const s2 = await scene()
    await query(`INSERT INTO user_notification_pref (user_id, always_send_email) VALUES ($1, true)`, [s2.who.userId])
    const id2 = await notify(s2)
    const out2 = await run(s2, minutes(6), { send, activeUsers: active })
    assert.equal(out2.mails, 1)
    assert.equal((await delivery(id2)).state, 'sent')
    assert.equal(mails.length, 1)
  })

  test('예약 뒤에 메일을 껐으면 channel_disabled', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    await query(`INSERT INTO user_notification_pref (user_id, email) VALUES ($1, false)`, [s.who.userId])
    const { mails, send } = spy()
    await run(s, minutes(6), { send })
    assert.equal(mails.length, 0)
    assert.equal((await delivery(id)).suppress_reason, 'channel_disabled')
  })

  test('★ 멤버가 아니면 not_member · 지운 워크스페이스도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    await query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [s.workspaceId, s.who.userId])
    const { mails, send } = spy()
    const out = await run(s, minutes(6), { send })
    assert.equal(mails.length, 0)
    assert.equal(out.suppressed.not_member, 1)
    assert.equal((await delivery(id)).suppress_reason, 'not_member')

    const s2 = await scene()
    const id2 = await notify(s2)
    await query(`UPDATE workspace SET deleted_at = now() WHERE id = $1`, [s2.workspaceId])
    await run(s2, minutes(6), { send })
    assert.equal(mails.length, 0)
    assert.equal((await delivery(id2)).suppress_reason, 'not_member')
  })

  test('★ 대표 주소가 없으면 no_address', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    await query(`UPDATE user_email SET is_primary = false WHERE user_id = $1`, [s.who.userId])
    const { mails, send } = spy()
    await run(s, minutes(6), { send })
    assert.equal(mails.length, 0)
    assert.equal((await delivery(id)).suppress_reason, 'no_address')
  })
})

describe('③ 묶기', () => {
  test('★ 알림 3건 → 메일 1통 · 배달 3건 sent · 종류별 수', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const ids = [await notify(s, 'mention'), await notify(s, 'comment'), await notify(s, 'comment')]
    const { mails, send } = spy()
    const out = await run(s, minutes(6), { send })
    assert.equal(out.mails, 1)
    assert.equal(out.sent, 3)
    assert.equal(mails.length, 1)
    assert.equal(mails[0]?.total, 3)
    assert.deepEqual(
      [...(mails[0]?.counts ?? [])].sort((a, b) => a.label.localeCompare(b.label)),
      [
        { label: '멘션', count: 1 },
        { label: '코멘트', count: 2 },
      ].sort((a, b) => a.label.localeCompare(b.label)),
    )
    for (const id of ids) assert.equal((await delivery(id)).state, 'sent')
  })

  test('워크스페이스가 다르면 따로 한 통씩', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const a = await scene()
    const other = await createBareWorkspace('다른 워크스페이스')
    await joinAs(other, { userId: a.who.userId }, 'member')
    const owner = await joinAs(other, await createUser('다른 주인'), 'owner')
    const page = await createPage(owner.ctx, { parentPageId: null, title: titleFromPlainText('다른 곳') })
    await notify(a)
    await query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'comment', 'x', now())`,
      [randomUUID(), a.who.userId, other, page.id, randomUUID()],
    )
    const { mails, send } = spy()
    const out = await runNotificationEmailSend(minutes(6), { workspaces: [a.workspaceId, other], activeUsers: inactive, send })
    assert.equal(out.mails, 2)
    assert.equal(mails.length, 2)
  })
})

describe('④ 실패', () => {
  test('★ 실패 → failed · 백오프 후 다시 · 3번에서 끝', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    let calls = 0
    const send = async () => {
      calls += 1
      throw new Error('smtp 가 죽었다')
    }
    const t0 = minutes(6)
    const first = await run(s, t0, { send })
    assert.equal(first.failed, 1)
    let d = await delivery(id)
    assert.deepEqual([d.state, d.attempts], ['failed', 1])
    assert.match(d.last_error ?? '', /smtp/)
    // 백오프(5분) 안에는 다시 집지 않는다
    assert.equal((await run(s, new Date(t0.getTime() + 4 * 60_000), { send })).failed, 0)
    assert.equal(calls, 1)
    const t1 = new Date(t0.getTime() + 6 * 60_000)
    await run(s, t1, { send })
    d = await delivery(id)
    assert.equal(d.attempts, 2)
    const t2 = new Date(t1.getTime() + 16 * 60_000)
    await run(s, t2, { send })
    d = await delivery(id)
    assert.deepEqual([d.state, d.attempts], ['failed', 3])
    // 3번에서 끝 — 더 집지 않는다
    await run(s, new Date(t2.getTime() + 24 * 60 * 60_000), { send })
    assert.equal(calls, 3)
  })

  test('실패한 뒤 되살아나면 보낸다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const id = await notify(s)
    const t0 = minutes(6)
    await run(s, t0, {
      send: async () => {
        throw new Error('일시 장애')
      },
    })
    const { mails, send } = spy()
    await run(s, new Date(t0.getTime() + 6 * 60_000), { send })
    assert.equal(mails.length, 1)
    const d = await delivery(id)
    assert.deepEqual([d.state, d.last_error], ['sent', null])
  })
})

describe('⑤ 동시', () => {
  test('★ 두 워커가 같은 묶음을 잡아도 한 통', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    const ids = [await notify(s), await notify(s), await notify(s)]
    const mails: NotificationDigestMail[] = []
    const slow = async (m: NotificationDigestMail) => {
      await new Promise((r) => setTimeout(r, 300))
      mails.push(m)
    }
    const now = minutes(6)
    const [a, b] = await Promise.all([run(s, now, { send: slow }), run(s, now, { send: slow })])
    assert.equal(mails.length, 1)
    assert.equal(a.mails + b.mails, 1)
    assert.equal(mails[0]?.total, 3)
    for (const id of ids) assert.equal((await delivery(id)).state, 'sent')
  })
})

describe('⑥ 내용 없음', () => {
  test('★ 메일 글에 페이지 제목 · 발췌가 없다 — 보낸 값과 콘솔 출력 모두 · 출력 꼴이 고정', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await scene()
    await notify(s, 'mention')
    await notify(s, 'comment')
    const seen: NotificationDigestMail[] = []
    const lines: string[] = []
    const realInfo = console.info
    const realTransport = process.env.MAIL_TRANSPORT
    process.env.MAIL_TRANSPORT = 'console'
    console.info = (...args: unknown[]) => void lines.push(args.join(' '))
    try {
      // 기본 발송기(콘솔)로 한 번 · 보낸 값을 보려고 감싼 발송기로 한 번(같은 묶음을 두 번 보내지 않게 알림을 나눈다)
      const { sendNotificationDigest } = await import('../auth/mailer.ts')
      await run(s, minutes(6), {
        send: async (m) => {
          seen.push(m)
          await sendNotificationDigest(m)
        },
      })
    } finally {
      console.info = realInfo
      if (realTransport === undefined) delete process.env.MAIL_TRANSPORT
      else process.env.MAIL_TRANSPORT = realTransport
    }
    assert.equal(seen.length, 1)
    assert.equal(JSON.stringify(seen[0]).includes(s.title), false, '메일 값에 페이지 제목이 있다')
    const out = lines.join('\n')
    assert.equal(out.includes(s.title), false, '콘솔 출력에 페이지 제목이 있다')
    assert.equal(out.includes('받는 사람'), true)
    const ws = await queryOne<{ name: string }>(`SELECT name FROM workspace WHERE id = $1`, [s.workspaceId])
    assert.match(out, new RegExp(`^\\[알림 메일\\] 받는 사람 : ${s.who.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · 워크스페이스 : ${ws.name} · 읽지 않은 알림 : 2 · 종류 : .* · 열기 : http\\S+/w/${s.workspaceId}/inbox$`))
  })
})
