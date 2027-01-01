/**
 * 웹훅 보내기 — 공용 스케줄러의 여섯 번째 소비자 (히스토리 · 활동 4e-2 · F-11-19)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] 페이지 웹훅 ⑥ ⑦ ⑧ · 보내기 ⓒ ⓓ ⓔ ⓕ · 마이그레이션 0076
 *
 * 1분마다(`webhook_deliver`) 때가 된 묶음을 보낸다 — 모으는 창이 끝난 것(`collecting`)과 다시 보낼 시각이 된 것(`pending`).
 *
 *   ① 잡기 — `FOR UPDATE SKIP LOCKED` 로 잡아 `pending` 으로 바꾸고 임대를 걸어 **커밋한다**. 잡는 순간 `collecting` 을 떠나므로 보내는
 *     동안 생긴 이벤트는 새 묶음으로 간다(이미 만든 본문에 끼어 보내지 않은 채 끝나는 일이 없다).
 *   ② 다시 보기 — 웹훅이 멈췄거나 걸린 페이지가 살아 있지 않으면(휴지통 — ⑧) 보내지 않고 `dropped`. 이벤트가 하나도 남지 않았어도.
 *   ③ 보내기 — **트랜잭션 밖에서**(바깥 요청이 행 잠금을 쥐지 않게) `net/outbound.ts` 의 한 길로.
 *   ④ 적기 — 내 임대일 때만. 성공이면 `sent`. 실패면 1 · 2 · 4분 뒤 다시(`pending`), 네 번째도 실패면 `failed` 로 끝내고 웹훅을 멈춘다
 *     (`failures` — 끝없는 재시도는 상대 서버를 두드리는 것이다).
 *
 * 워커가 보내다 죽으면 임대가 지나 다시 보낸다 — **적어도 한 번**이다. 받는 쪽은 `notion_clone.delivery_id` 로 겹친 것을 거른다.
 * 세션 없는 시스템 주체다 — 권한은 웹훅을 걸 때(전체 권한) · 이벤트를 고를 때(같은 권한 범위) 이미 봤다.
 */

import { query } from '../db/pool.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { plainTitleOf } from '../block/page.ts'
import { OUTBOUND_TIMEOUT_MS, postJsonText, type OutboundResult } from '../net/outbound.ts'
import { unsealWebhookUrl } from '../net/url-seal.ts'
import { isPageActivityType } from './page-activity-types.ts'
import { buildWebhookPayload, type PayloadEvent, type WebhookPayload } from './webhook-payload.ts'
import { signatureHeaders } from './webhook-signing.ts'
import { webhooksAllowedIn } from './webhook-switch.ts'

/** 한 판에 잡는 묶음의 수. */
export const DELIVERY_BATCH = 20
/** 시도 상한 — 첫 시도 + 다시 세 번(정본 ⓔ). */
export const MAX_DELIVERY_ATTEMPTS = 4
/** 보내는 동안의 임대 — 바깥 요청의 시간 상한(10초)보다 넉넉히. */
export const LEASE_MS = 2 * 60_000
/**
 * 한 판에서 보낼 곳(구독 · automation) 하나가 잡는 배달의 상한(WC-1) — 한 곳이 쌓여도 다른 곳이 같은 판에 든다. 남은 것은 다음 판(버리지 않는다).
 * 받는 주소는 봉인돼 SQL 에서 묶을 수 없어 구독 · automation 을 엔드포인트의 대리로 쓴다.
 */
export const PER_SOURCE = 5
/** 한 판에서 워크스페이스 하나가 잡는 배달의 상한(WC-1). */
export const PER_WORKSPACE = 10
/** 판의 시간 예산(WC-1) — 이 시간을 넘으면 남은 것은 보내지 않고 임대를 푼다. 마지막 요청이 상한(10초)까지 매달려도 임대 안에 끝나게 20초를 더 남긴다. */
export const PASS_BUDGET_MS = LEASE_MS - OUTBOUND_TIMEOUT_MS - 20_000
/** n 번째 실패 뒤 다시 보낼 때까지 — 1 · 2 · 4분. */
export const retryDelayMs = (attempts: number) => 60_000 * 2 ** Math.max(0, attempts - 1)

export type DeliveryOutcome = {
  readonly sent: number
  readonly retried: number
  readonly failed: number
  readonly dropped: number
  /** 시간 예산을 넘어 보내지 않고 임대를 푼 수(WC-1) */
  readonly deferred: number
  readonly more: boolean
}

/** 보내기를 바꿔 끼운다 — 검사가 받는 쪽을 흉내 낸다(워커는 주지 않는다). */
export type Sender = (url: string, payload: WebhookPayload, wire: WireBody) => Promise<OutboundResult>

/** 실제로 나가는 것(WH-1) — `body` 는 보내는 바이트 그대로의 글(서명한 그 글) · `headers` 는 서명 머리글(키가 없으면 비었다). */
export type WireBody = { readonly body: string; readonly headers: Readonly<Record<string, string>> }

type Claimed = { id: string; webhook_id: string; event_ids: string[]; attempts: number }

/**
 * @param options.workspaces 이 워크스페이스들의 웹훅만 — 검사가 다른 검사의 묶음을 보내지 않게(워커는 주지 않는다)
 * @param options.send 보내기를 바꿔 끼운다(검사만)
 */
export async function runWebhookDelivery(
  now: Date,
  options: {
    readonly workspaces?: readonly string[]
    readonly send?: Sender
    readonly batch?: number
    /** 시계(ms)와 판의 시간 예산 — 검사가 실제로 자지 않고 느린 보내기를 흉내 낸다 */
    readonly clock?: () => number
    readonly budgetMs?: number
  } = {},
): Promise<DeliveryOutcome> {
  const batch = options.batch ?? DELIVERY_BATCH
  const clock = options.clock ?? Date.now
  const budgetMs = options.budgetMs ?? PASS_BUDGET_MS
  const lease = new Date(now.getTime() + LEASE_MS)
  const send: Sender = options.send ?? ((url, _payload, wire) => postJsonText(url, wire.body, { headers: wire.headers }))

  // ① 잡기
  let total = 0 // 보낼 차례인 배달의 수(몫을 적용하기 전) — 잡은 것보다 많으면 남은 것이 있다
  const startedAt = clock()
  const claimed = await withTransaction(async (tx) => {
    // 몫(WC-1) — 구독 하나당 PER_SOURCE · 워크스페이스 하나당 PER_WORKSPACE. 창 함수와 FOR UPDATE 는 한 층에 못 쓰므로 하위 질의로 고른 뒤 바깥에서 잠근다
    const due = await tx.query<Claimed & { total: string }>(
      `WITH eligible AS (
         SELECT d.id, w.workspace_id, d.webhook_id, coalesce(d.next_attempt_at, d.window_end) AS due_at,
                row_number() OVER (PARTITION BY d.webhook_id ORDER BY coalesce(d.next_attempt_at, d.window_end), d.id) AS rs,
                count(*) OVER () AS total
           FROM webhook_delivery d
           JOIN page_webhook w ON w.id = d.webhook_id
          WHERE ((d.status = 'collecting' AND d.window_end <= $1) OR (d.status = 'pending' AND d.next_attempt_at <= $1))
            AND (d.locked_until IS NULL OR d.locked_until < $1)
            AND ($3::uuid[] IS NULL OR w.workspace_id = ANY($3::uuid[]))
            AND NOT EXISTS (SELECT 1 FROM workspace dw WHERE dw.id = w.workspace_id AND dw.deleted_at IS NOT NULL) -- 지운 워크스페이스의 일은 건너뛴다(AD-1 ③)
       ), per_source AS (
         SELECT *, row_number() OVER (PARTITION BY workspace_id ORDER BY due_at, id) AS rw FROM eligible WHERE rs <= $4
       ), picked AS (
         SELECT id, due_at, total FROM per_source WHERE rw <= $5 ORDER BY due_at, id LIMIT $2
       )
       SELECT d.id, d.webhook_id, d.event_ids, d.attempts, p.total
         FROM picked p
         JOIN webhook_delivery d ON d.id = p.id
        -- 같은 층에서 다시 본다 — 하위 질의가 본 뒤 다른 워커가 잡고 커밋한 행은 잠글 때 최신 판으로 이 조건을 다시 검사해 걸러진다
        -- (READ COMMITTED 의 다시 검사는 FOR UPDATE 와 같은 층의 조건에만 걸린다 — 하위 질의에만 두면 같은 배달을 두 워커가 잡는다)
        WHERE ((d.status = 'collecting' AND d.window_end <= $1) OR (d.status = 'pending' AND d.next_attempt_at <= $1))
          AND (d.locked_until IS NULL OR d.locked_until < $1)
        ORDER BY p.due_at, d.id
        FOR UPDATE OF d SKIP LOCKED`,
      [now, batch, options.workspaces ?? null, PER_SOURCE, PER_WORKSPACE],
    )
    total = due.length === 0 ? 0 : Number(due[0].total)
    if (due.length === 0) return []
    await tx.query(
      `UPDATE webhook_delivery
          SET status = 'pending', next_attempt_at = coalesce(next_attempt_at, $2), locked_until = $3
        WHERE id = ANY($1::uuid[])`,
      [due.map((d) => d.id), now, lease],
    )
    return due
  })

  const counts = await sendClaimed(claimed, {
    table: 'webhook_delivery',
    now,
    lease,
    clock,
    startedAt,
    budgetMs,
    prepare: async (delivery) => {
      const prepared = await prepare(delivery)
      if (prepared.drop !== null) return { drop: prepared.drop }
      // 몸의 글은 한 번만 만든다 — 그 글로 서명하고 그 글을 그대로 보낸다(WH-1)
      return { drop: null, send: () => send(prepared.url, prepared.payload, { body: prepared.body, headers: prepared.headers }) }
    },
    pause: async (tx, delivery) => {
      await tx.query(`UPDATE page_webhook SET paused_at = $2, pause_reason = 'failures' WHERE id = $1 AND paused_at IS NULL`, [delivery.webhook_id, now])
    },
  })
  // more — 몫이나 예산 때문에 남긴 것이 있어도 "곧바로 다음 판"이다(다른 곳의 것이 섞여 있다 · 몫에 걸린 곳만 남아도 다음 판은 그곳만 몫만큼 보낸다)
  return { ...counts, more: claimed.length === batch || counts.deferred > 0 || total > claimed.length }
}

/** SQL 에 끼워 넣는 표 이름 — 이 둘뿐이다(바깥 값이 닿지 않는다). */
type DeliveryTable = 'webhook_delivery' | 'automation_delivery'

/**
 * 잡은 배달을 하나씩 ② 다시 보기 → ③ 보내기 → ④ 적기 — 페이지 웹훅과 자동화의 `send_webhook`(`automation/webhook-send.ts`)이 같은 길이다.
 * 임대 · 시간 예산 · 재시도 · 멈춤의 규칙이 두 소비자 사이에서 갈라지지 않게 여기 한 벌만 둔다. 다른 것은 표 · 다시 보는 조건 · 멈추는 대상뿐.
 */
export async function sendClaimed<D extends { readonly id: string; readonly attempts: number }>(
  claimed: readonly D[],
  pass: {
    readonly table: DeliveryTable
    readonly now: Date
    readonly lease: Date
    readonly clock: () => number
    readonly startedAt: number
    readonly budgetMs: number
    /** ② 보내지 않을 까닭이 있으면 `drop` — 없으면 ③ 보내는 일(트랜잭션 밖에서 불린다). */
    readonly prepare: (delivery: D) => Promise<{ readonly drop: string } | { readonly drop: null; readonly send: () => Promise<OutboundResult> }>
    /** 마지막 시도까지 실패했다 — 보낸 곳을 멈춘다(적기와 같은 트랜잭션). */
    readonly pause: (tx: Tx, delivery: D) => Promise<void>
  },
): Promise<Omit<DeliveryOutcome, 'more'>> {
  const { table, now, lease, clock } = pass
  let sent = 0
  let retried = 0
  let failed = 0
  let dropped = 0
  let deferred = 0
  for (const [index, delivery] of claimed.entries()) {
    // 시간 예산(WC-1) — 넘었으면 남은 것은 보내지 않고 임대를 푼다(다음 판이 잡는다). 보내다 임대가 지나 다른 워커와 겹쳐 보내는 것을 막는다
    if (clock() - pass.startedAt > pass.budgetMs) {
      deferred = await releaseLeases(table, claimed.slice(index).map((d) => d.id), lease)
      break
    }
    const prepared = await pass.prepare(delivery)
    if (prepared.drop !== null) {
      await finish(table, delivery.id, lease, { status: 'dropped', now, error: prepared.drop })
      dropped += 1
      continue
    }
    // ③ 보내기 — 트랜잭션 밖에서
    const result = await prepared.send()
    const attempts = delivery.attempts + 1
    if (result.ok) {
      await finish(table, delivery.id, lease, { status: 'sent', now, attempts, httpStatus: result.status })
      sent += 1
    } else if (attempts >= MAX_DELIVERY_ATTEMPTS) {
      const error = `${result.reason}: ${result.detail}`
      await finish(table, delivery.id, lease, { status: 'failed', now, attempts, httpStatus: result.status, error, pause: (tx) => pass.pause(tx, delivery) })
      failed += 1
    } else {
      await finish(table, delivery.id, lease, {
        status: 'pending',
        now,
        attempts,
        httpStatus: result.status,
        error: `${result.reason}: ${result.detail}`,
        nextAt: new Date(now.getTime() + retryDelayMs(attempts)),
      })
      retried += 1
    }
  }
  return { sent, retried, failed, dropped, deferred }
}

/** 시간 예산을 넘어 보내지 못한 배달의 임대를 푼다 — 내 임대일 때만(다른 워커가 가져간 것은 그쪽 것이다). 푼 수. */
async function releaseLeases(table: DeliveryTable, ids: readonly string[], lease: Date): Promise<number> {
  const released = await withTransaction((tx) =>
    tx.query<{ id: string }>(`UPDATE ${table} SET locked_until = NULL WHERE id = ANY($1::uuid[]) AND locked_until = $2 RETURNING id`, [ids, lease]),
  )
  return released.length
}

/** ② 다시 보기 · 본문 만들기 — 보내지 않을 까닭이 있으면 `drop`. */
async function prepare(
  delivery: Claimed,
): Promise<
  | { readonly drop: string }
  | { readonly drop: null; readonly url: string; readonly payload: WebhookPayload; readonly body: string; readonly headers: Readonly<Record<string, string>> }
> {
  const [hook] = await query<{ url_sealed: Buffer; sign_sealed: Buffer | null; paused_at: Date | null; page_id: string; workspace_id: string; lifecycle: string | null; properties: { title?: unknown } | null }>(
    `SELECT w.url_sealed, w.sign_sealed, w.paused_at, w.page_id, w.workspace_id, b.lifecycle, b.properties
       FROM page_webhook w
       LEFT JOIN block b ON b.id = w.page_id
      WHERE w.id = $1`,
    [delivery.webhook_id],
  )
  if (hook === undefined) return { drop: 'webhook_gone' }
  // 워크스페이스 스위치(10n-70) — 끈 뒤에 이미 쌓인 것도 나가지 않는다
  if (!(await webhooksAllowedIn({ query }, hook.workspace_id))) return { drop: 'webhooks_disabled' }
  if (hook.paused_at !== null) return { drop: 'paused' }
  if (hook.lifecycle !== 'live') return { drop: 'page_not_live' }
  const url = unsealWebhookUrl(hook.url_sealed)
  if (url === null) return { drop: 'unseal_failed' }

  const rows = await query<{ id: string; type: string; page_id: string; created_at: Date; actor_id: string | null; actor_name: string | null; actor_deleted: boolean | null }>(
    `SELECT e.id, e.type, e.page_id, e.created_at, e.actor_id, u.name AS actor_name, u.deleted_at IS NOT NULL AS actor_deleted
       FROM activity_event e
       LEFT JOIN "user" u ON u.id = e.actor_id
      WHERE e.id = ANY($1::uuid[])
      ORDER BY e.created_at, e.id`,
    [delivery.event_ids],
  )
  const events: PayloadEvent[] = rows.flatMap((r) =>
    isPageActivityType(r.type)
      ? [{
          id: r.id,
          type: r.type,
          pageId: r.page_id,
          actor: r.actor_id === null ? null : { id: r.actor_id, name: r.actor_name ?? '', deleted: r.actor_deleted === true },
          at: r.created_at,
        }]
      : [],
  )
  if (events.length === 0) return { drop: 'no_events' }
  const payload = buildWebhookPayload({
    deliveryId: delivery.id,
    workspaceId: hook.workspace_id,
    page: { id: hook.page_id, title: plainTitleOf(hook.properties) },
    events,
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
  })
  const body = JSON.stringify(payload)
  // 서명 키가 있으면 서명한다 — 봉인을 풀지 못하면 보내지 않는다(WH-1)
  const headers = signatureHeaders(body, hook.sign_sealed)
  if (headers === null) return { drop: 'unseal_failed' }
  return { drop: null, url, payload, body, headers }
}

/** ④ 적기 — 내 임대일 때만(임대가 지나 다른 워커가 가져갔으면 그쪽이 적는다). 실패로 끝나면 보낸 곳을 멈춘다(`pause`). */
async function finish(
  table: DeliveryTable,
  id: string,
  lease: Date,
  outcome: {
    readonly status: 'sent' | 'pending' | 'failed' | 'dropped'
    readonly now: Date
    readonly attempts?: number
    readonly httpStatus?: number | null
    readonly error?: string
    readonly nextAt?: Date
    readonly pause?: (tx: Tx) => Promise<void>
  },
): Promise<void> {
  await withTransaction(async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `UPDATE ${table}
          SET status = $3,
              attempts = coalesce($4::int, attempts),
              last_status = coalesce($5::int, last_status),
              last_error = $6,
              next_attempt_at = $7,
              finished_at = CASE WHEN $3::text = 'pending' THEN NULL ELSE $8::timestamptz END,
              locked_until = NULL
        WHERE id = $1 AND locked_until = $2
        RETURNING id`,
      [
        id,
        lease,
        outcome.status,
        outcome.attempts ?? null,
        outcome.httpStatus ?? null,
        outcome.error?.slice(0, 1000) ?? null,
        outcome.status === 'pending' ? (outcome.nextAt ?? null) : null,
        outcome.now,
      ],
    )
    if (updated.length > 0 && outcome.pause !== undefined) await outcome.pause(tx)
  })
}
