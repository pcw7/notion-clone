/**
 * 알림 메일 보내기 — 5분 뒤 · 읽으면 취소 · 받는 사람 · 워크스페이스별로 한 통 (71번 트랙 NE-1 · F-11-11)
 *
 * 정본: 00-canonical-data-model.md §3.8 배달 파이프라인(3단 필터) · [보강 NE-1] · 불변식 A4 · §3.10 [보강] 공용 스케줄러(열다섯 번째 소비자)
 *       11-history-notifications.md F-11-11 *"이메일은 5분 지연 큐 + 읽음 시 취소 한 가지 규칙만"*
 *
 * 알림 행이 생기면 DB 트리거(0182)가 email 배달을 `now() + 5분` 으로 예약해 둔다. 이 잡은 때가 된 배달을 다시 보고 보낸다.
 *
 *   · **무엇을 싣는가 — 건수뿐이다.** 워크스페이스 이름 · 종류별 수 · 인박스 링크. 페이지 제목 · 발췌 · 보낸 사람은 싣지 않는다.
 *     보내기 직전의 권한 재검사(파이프라인 ②)는 받는 사람의 세션이 있어야 하는데 워커에는 없다 — `SessionContext` 의 셋째 발급자를
 *     만들 수 없다(A9). 내용은 받는 사람이 로그인해 인박스를 열 때 그 세션의 권한으로 보인다(`inbox.ts`).
 *   · **다시 보는 것(보내기 직전)** — 순서대로: 이미 읽었다 → `read_before_send` · 지금 앱을 보고 있다 → `user_active`(단 `always_send_email`
 *     이면 보낸다) · 워크스페이스의 멤버가 아니다(또는 지운 워크스페이스) → `not_member` · 대표 주소가 없다 → `no_address`.
 *     멤버십은 권한 판정이 아니라 `workspace_member` 행 조회다(0단계 게이트와 같은 사실 — 활성 · 임시 기한 전 · `liveMemberSql`).
 *   · **묶기** — 한 판에서 (받는 사람 · 워크스페이스) 하나당 메일 한 통. 그 묶음의 남은 배달이 모두 `sent` 가 된다.
 *   · **잠금** — 묶음을 `pg_try_advisory_xact_lock` 으로 잡고(두 워커가 한 묶음을 쪼개 두 통을 보내지 않게) 그 안의 배달을
 *     `FOR UPDATE … SKIP LOCKED` 로 잡는다. 보내기 · 기록은 같은 트랜잭션이다 — 보낸 뒤 커밋이 실패하면 다시 보낸다(적어도 한 번).
 *   · **실패** — `failed` · `attempts + 1` · `scheduled_at` 을 백오프만큼 뒤로(5분 · 15분 · 45분). 3번에서 끝(다시 집지 않는다).
 *   · **지금 보는가** — Valkey 의 `presence:{page_id}` 들을 훑어(페이지 무관) 그 사람이 보이는 탭으로 있는지 본다. 읽지 못하면 "보고 있지 않다"
 *     (메일 하나를 더 받는 쪽이 하나를 잃는 쪽보다 낫다 — presence-registry 와 같은 쪽).
 */

import { sendNotificationDigest, type NotificationDigestMail } from '../auth/mailer.ts'
import { liveMemberSql } from '../auth/member-live.ts'
import { query } from '../db/pool.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { getValkey } from '../valkey.ts'

/** 한 판에 보내는 묶음(받는 사람 · 워크스페이스) 수. */
export const EMAIL_SEND_BATCH = 50

/** 실패해도 다시 하는 횟수의 끝 — CHECK(`ck_notification_delivery_attempts`)와 같다. */
export const EMAIL_MAX_ATTEMPTS = 3

/** 실패한 뒤 다시 보기까지(분) — 실패 횟수 1 · 2 · 3 번째. */
const BACKOFF_MINUTES = [5, 15, 45] as const

/** 알림 종류의 이름 — 메일에 싣는 것은 종류와 수뿐이다. */
const KIND_LABEL: Readonly<Record<string, string>> = {
  mention: '멘션',
  comment: '코멘트',
  comment_reply: '답글',
  page_update: '페이지 변경',
  invite: '초대',
  reminder: '리마인더',
  person_property_assigned: '담당 지정',
  suggestion: '제안',
  access_requested: '접근 요청',
  access_granted: '접근 허락',
  // 운영 조치(MN-1) — 접근 요청과 같은 범주: 그 사람들에게 온 일이라 구독과 무관하게 같은 메일 규칙(5분 지연 · 읽으면 취소 · 건수만)을 탄다
  page_taken_down: '운영 조치',
  page_reinstated: '운영 조치',
  guest_requested: '게스트 초대 요청',
}

export type Mailer = (mail: NotificationDigestMail) => Promise<void>
/** 지금 앱을 보고 있는 사람 — 후보 중에서. */
export type ActiveUsers = (userIds: readonly string[]) => Promise<ReadonlySet<string>>

export type EmailSendOutcome = {
  /** 보낸 메일 수(묶음마다 한 통). */
  readonly mails: number
  /** `sent` 가 된 배달 수. */
  readonly sent: number
  /** 막은 배달 수(까닭마다). */
  readonly suppressed: Readonly<Record<string, number>>
  /** 보내지 못해 `failed` 가 된 배달 수. */
  readonly failed: number
  /** 한 판이 꽉 찼다 — 더 남았을 수 있다. */
  readonly more: boolean
}

type Due = { id: string; kind: string; read_at: Date | null; attempts: number }

/** Valkey 의 모든 페이지 presence 를 한 번 훑어 보이는 탭이 있는 사람들을 모은다. 읽지 못하면 빈 집합. */
export function valkeyActiveUsers(): ActiveUsers {
  let cache: Promise<ReadonlySet<string>> | null = null
  const scan = async (): Promise<ReadonlySet<string>> => {
    const active = new Set<string>()
    try {
      const client = getValkey()
      let cursor = '0'
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', 'presence:*', 'COUNT', 200)
        cursor = next
        for (const key of keys) {
          const fields = await client.hgetall(key)
          for (const [userId, visible] of Object.entries(fields)) if (visible === '1') active.add(userId)
        }
      } while (cursor !== '0')
    } catch (error) {
      console.warn('[알림 메일] 지금 보는 사람을 읽지 못했다 — 억제하지 않는다:', error instanceof Error ? error.message : error)
      return new Set()
    }
    return active
  }
  return async (userIds) => {
    cache ??= scan()
    const active = await cache
    return new Set(userIds.filter((id) => active.has(id)))
  }
}

/**
 * @param options.workspaces 이 워크스페이스의 알림만 — 검사가 다른 검사의 배달을 보내지 않게(워커는 주지 않는다)
 * @param options.send 메일 보내기를 바꿔 끼운다(검사만)
 * @param options.activeUsers 지금 보는 사람을 바꿔 끼운다(검사만)
 */
export async function runNotificationEmailSend(
  now: Date,
  options: { readonly workspaces?: readonly string[]; readonly batch?: number; readonly send?: Mailer; readonly activeUsers?: ActiveUsers } = {},
): Promise<EmailSendOutcome> {
  const batch = options.batch ?? EMAIL_SEND_BATCH
  const send = options.send ?? sendNotificationDigest
  const activeUsers = options.activeUsers ?? valkeyActiveUsers()

  const groups = await query<{ recipient_id: string; workspace_id: string }>(
    `SELECT n.recipient_id, n.workspace_id
       FROM notification_delivery d
       JOIN notification n ON n.id = d.notification_id
      WHERE d.channel = 'email' AND d.state IN ('pending', 'failed') AND d.attempts < $4 AND d.scheduled_at <= $1
        AND ($2::uuid[] IS NULL OR n.workspace_id = ANY($2::uuid[]))
      GROUP BY n.recipient_id, n.workspace_id
      ORDER BY min(d.scheduled_at), n.recipient_id, n.workspace_id
      LIMIT $3`,
    [now, options.workspaces ?? null, batch, EMAIL_MAX_ATTEMPTS],
  )

  let mails = 0
  let sent = 0
  let failed = 0
  const suppressed: Record<string, number> = {}
  for (const group of groups) {
    const result = await withTransaction((tx) => sendGroup(tx, group, now, send, activeUsers))
    mails += result.mails
    sent += result.sent
    failed += result.failed
    for (const [reason, count] of Object.entries(result.suppressed)) suppressed[reason] = (suppressed[reason] ?? 0) + count
  }
  return { mails, sent, suppressed, failed, more: groups.length === batch }
}

async function sendGroup(
  tx: Tx,
  group: { recipient_id: string; workspace_id: string },
  now: Date,
  send: Mailer,
  activeUsers: ActiveUsers,
): Promise<{ mails: number; sent: number; failed: number; suppressed: Record<string, number> }> {
  const none = { mails: 0, sent: 0, failed: 0, suppressed: {} }
  // 한 묶음은 한 워커만 — 두 워커가 같은 묶음의 배달을 나눠 잡아 두 통을 보내지 않게
  const [lock] = await tx.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0)) AS locked`,
    [group.recipient_id, group.workspace_id],
  )
  if (lock?.locked !== true) return none

  const due = await tx.query<Due>(
    `SELECT d.id, n.kind, n.read_at, d.attempts
       FROM notification_delivery d
       JOIN notification n ON n.id = d.notification_id
      WHERE d.channel = 'email' AND d.state IN ('pending', 'failed') AND d.attempts < $4 AND d.scheduled_at <= $1
        AND n.recipient_id = $2 AND n.workspace_id = $3
      ORDER BY d.scheduled_at, d.id
        FOR UPDATE OF d SKIP LOCKED`,
    [now, group.recipient_id, group.workspace_id, EMAIL_MAX_ATTEMPTS],
  )
  if (due.length === 0) return none

  const suppressed: Record<string, number> = {}
  const suppress = async (ids: readonly string[], reason: string) => {
    if (ids.length === 0) return
    await tx.query(
      `UPDATE notification_delivery SET state = 'suppressed', suppress_reason = $2 WHERE id = ANY($1::uuid[])`,
      [ids, reason],
    )
    suppressed[reason] = (suppressed[reason] ?? 0) + ids.length
  }

  // (a) 이미 읽었다
  const unread = due.filter((d) => d.read_at === null)
  await suppress(due.filter((d) => d.read_at !== null).map((d) => d.id), 'read_before_send')
  if (unread.length === 0) return { mails: 0, sent: 0, failed: 0, suppressed }

  // (b) 지금 앱을 보고 있다 — 단 "항상 메일도 받기" 면 보낸다
  const pref = await tx.queryMaybe<{ always_send_email: boolean; email: boolean }>(
    `SELECT always_send_email, email FROM user_notification_pref WHERE user_id = $1`,
    [group.recipient_id],
  )
  const active = await activeUsers([group.recipient_id])
  const rest = unread
  if (active.has(group.recipient_id) && pref?.always_send_email !== true) {
    await suppress(rest.map((d) => d.id), 'user_active')
    return { mails: 0, sent: 0, failed: 0, suppressed }
  }
  // (b') 예약한 뒤에 메일을 껐다 — 보내지 않는다
  if (pref?.email === false) {
    await suppress(rest.map((d) => d.id), 'channel_disabled')
    return { mails: 0, sent: 0, failed: 0, suppressed }
  }

  // (c) 멤버가 아니다 — 권한 판정이 아니라 멤버십 행 조회(0단계 게이트와 같은 사실)다. 워크스페이스 이름은 멤버인 동안만 싣는다
  const workspace = await tx.queryMaybe<{ name: string }>(
    `SELECT w.name
       FROM workspace w
       JOIN workspace_member m ON m.workspace_id = w.id AND m.user_id = $2 AND ${liveMemberSql('m')}
      WHERE w.id = $1 AND w.deleted_at IS NULL`,
    [group.workspace_id, group.recipient_id],
  )
  if (workspace === null) {
    await suppress(rest.map((d) => d.id), 'not_member')
    return { mails: 0, sent: 0, failed: 0, suppressed }
  }

  // (d) 대표 주소(A4) — 없거나 확인되지 않았다
  const address = await tx.queryMaybe<{ id: string; email: string }>(
    `SELECT e.id, e.email::text AS email FROM "user" u
       JOIN user_email e ON e.id = u.primary_email_id AND e.is_primary
      WHERE u.id = $1 AND e.verified_at IS NOT NULL`,
    [group.recipient_id],
  )
  if (address === null) {
    await suppress(rest.map((d) => d.id), 'no_address')
    return { mails: 0, sent: 0, failed: 0, suppressed }
  }

  // 남은 것 한 통 — 종류별 수만 싣는다
  const tally = new Map<string, number>()
  for (const d of rest) tally.set(d.kind, (tally.get(d.kind) ?? 0) + 1)
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  const mail: NotificationDigestMail = {
    to: address.email,
    workspaceName: workspace.name,
    total: rest.length,
    counts: [...tally].map(([kind, count]) => ({ label: KIND_LABEL[kind] ?? kind, count })),
    inboxUrl: `${appUrl}/w/${group.workspace_id}/inbox`,
  }
  try {
    await send(mail)
  } catch (error) {
    // 실패 — 횟수를 올리고 백오프만큼 뒤로. 끝(3번째)이면 다시 집히지 않는다
    const ids = rest.map((d) => d.id)
    await tx.query(
      `UPDATE notification_delivery
          SET state = 'failed', attempts = attempts + 1, last_error = $2,
              scheduled_at = $3::timestamptz + (CASE attempts WHEN 0 THEN $4::int WHEN 1 THEN $5::int ELSE $6::int END) * interval '1 minute'
        WHERE id = ANY($1::uuid[])`,
      [ids, (error instanceof Error ? error.message : String(error)).slice(0, 500), now, ...BACKOFF_MINUTES],
    )
    return { mails: 0, sent: 0, failed: rest.length, suppressed }
  }
  await tx.query(
    `UPDATE notification_delivery SET state = 'sent', sent_at = $2, target_email_id = $3, last_error = NULL WHERE id = ANY($1::uuid[])`,
    [rest.map((d) => d.id), now, address.id],
  )
  return { mails: 1, sent: rest.length, failed: 0, suppressed }
}
