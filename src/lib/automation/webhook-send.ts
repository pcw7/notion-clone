/**
 * `send_webhook` 보내기 — 공용 스케줄러의 여덟 번째 소비자 (자동화 5c-2 · F-08-13)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑬ · 마이그레이션 0082
 *
 * 실행(엔진)이 쌓은 배달(`automation_delivery` — 5c-1)을 보낸다. 페이지 웹훅의 보내기(`notification/webhook-delivery.ts`)와 같은 규칙이다.
 *
 *   ① 잡기 — 보낼 차례(`pending` · `next_attempt_at` 이 지났다)를 `FOR UPDATE SKIP LOCKED` 로 잡아 임대를 걸고 **커밋한다**.
 *   ② 다시 보기 — automation 이 꺼졌으면 `dropped`(`paused` — 멈춘 뒤에도 쌓인 것이 상대 서버를 두드리지 않게). 봉인을 풀지 못하면
 *     `dropped`(`unseal_failed`). 요금제는 다시 묻지 않는다(쌓을 때 물었다 — 이미 실행된 일이다). 워크스페이스 스위치는 다시 묻는다
 *     (10n-70) — 꺼졌으면 `dropped`(`webhooks_disabled`): 끈 뒤에 이미 쌓인 것이 나가면 끈 것이 아니다.
 *   ③ 보내기 — **트랜잭션 밖에서**(바깥 요청이 행 잠금을 쥐지 않게) `net/outbound.ts` 의 한 길로. 헤더는 봉인을 풀어 싣는다.
 *   ④ 적기 — 내 임대일 때만. 성공이면 `sent`. 실패면 1 · 2 · 4분 뒤 다시(`pending`), 네 번째도 실패면 `failed` 로 끝내고 **automation 을
 *     멈춘다**(`webhook_failed` — 08 *"자동 일시정지 + 수동 재개"*).
 *
 * 워커가 보내다 죽으면 임대가 지나 다시 보낸다 — **적어도 한 번**이다. 받는 쪽은 몸의 `run_id` 로 겹친 것을 거른다. 세션 없는 시스템
 * 주체다 — 권한은 실행이 쌓을 때(실행하는 사람의 권한으로 값을 읽었다) 이미 봤다.
 */

import { withTransaction } from '../db/tx.ts'
import { postJsonText, type OutboundResult } from '../net/outbound.ts'
import { unsealWebhookUrl } from '../net/url-seal.ts'
import { signatureHeaders, withSignature } from '../notification/webhook-signing.ts'
import { LEASE_MS, MAX_DELIVERY_ATTEMPTS, PASS_BUDGET_MS, PER_SOURCE, PER_WORKSPACE, retryDelayMs } from '../notification/webhook-delivery.ts'
import { webhooksOffSql } from '../notification/webhook-switch.ts'

/** 한 판에 잡는 배달의 수. */
export const SEND_BATCH = 20

export type SendOutcome = {
  readonly sent: number
  readonly retried: number
  readonly failed: number
  readonly dropped: number
  /** 시간 예산을 넘어 보내지 않고 임대를 푼 수(WC-1) */
  readonly deferred: number
  readonly more: boolean
}

/** 보내기를 바꿔 끼운다 — 검사가 받는 쪽을 흉내 낸다(워커는 주지 않는다). */
export type WebhookSender = (
  url: string,
  payload: unknown,
  headers: Readonly<Record<string, string>>,
  /** 보내는 바이트 그대로의 몸(WH-1) — 서명한 그 글이다. */
  body: string,
) => Promise<OutboundResult>

type Claimed = {
  id: string
  automation_id: string
  attempts: number
  url_sealed: Buffer
  /** 쌓을 때의 서명 키 봉인(WH-1) — 없으면 서명 없이. */
  sign_sealed: Buffer | null
  headers: { name: string; valueSealed: string }[]
  payload: Record<string, unknown>
  enabled: boolean
  /** 소유자가 워크스페이스의 웹훅을 껐다(10n-70). */
  switched_off: boolean
}

/**
 * @param options.workspaces 이 워크스페이스들의 배달만 — 검사가 다른 검사의 배달을 보내지 않게(워커는 주지 않는다)
 * @param options.send 보내기를 바꿔 끼운다(검사만)
 */
export async function runAutomationWebhooks(
  now: Date,
  options: {
    readonly workspaces?: readonly string[]
    readonly send?: WebhookSender
    readonly batch?: number
    /** 시계(ms)와 판의 시간 예산 — 검사가 실제로 자지 않고 느린 보내기를 흉내 낸다 */
    readonly clock?: () => number
    readonly budgetMs?: number
  } = {},
): Promise<SendOutcome> {
  const batch = options.batch ?? SEND_BATCH
  const clock = options.clock ?? Date.now
  const budgetMs = options.budgetMs ?? PASS_BUDGET_MS
  const lease = new Date(now.getTime() + LEASE_MS)
  const send: WebhookSender = options.send ?? ((url, _payload, headers, body) => postJsonText(url, body, { headers }))

  // ① 잡기 — 몫(WC-1): automation 하나당 PER_SOURCE · 워크스페이스 하나당 PER_WORKSPACE. 넘는 것은 다음 판으로(버리지 않고 시각도 그대로).
  // 창 함수와 FOR UPDATE 는 한 층에 못 쓰므로 하위 질의로 고른 뒤 바깥에서 잠근다. 잠긴 행(다른 워커가 잡는 중 — 짧다)은 바깥에서 건너뛸 뿐 몫을 다시 채우지 않는다
  let total = 0 // 보낼 차례인 배달의 수(몫을 적용하기 전) — 잡은 것보다 많으면 남은 것이 있다
  const startedAt = clock()
  const claimed = await withTransaction(async (tx) => {
    const due = await tx.query<Claimed & { total: string }>(
      `WITH eligible AS (
         SELECT d.id, d.workspace_id, d.next_attempt_at,
                row_number() OVER (PARTITION BY d.automation_id ORDER BY d.next_attempt_at, d.id) AS rs,
                count(*) OVER () AS total
           FROM automation_delivery d
          WHERE d.status = 'pending' AND d.next_attempt_at <= $1
            AND (d.locked_until IS NULL OR d.locked_until < $1)
            AND ($3::uuid[] IS NULL OR d.workspace_id = ANY($3::uuid[]))
            AND NOT EXISTS (SELECT 1 FROM workspace dw WHERE dw.id = d.workspace_id AND dw.deleted_at IS NOT NULL) -- 지운 워크스페이스의 일은 건너뛴다(AD-1 ③)
       ), per_source AS (
         SELECT *, row_number() OVER (PARTITION BY workspace_id ORDER BY next_attempt_at, id) AS rw FROM eligible WHERE rs <= $4
       ), picked AS (
         SELECT id, next_attempt_at, total FROM per_source WHERE rw <= $5 ORDER BY next_attempt_at, id LIMIT $2
       )
       SELECT d.id, d.automation_id, d.attempts, d.url_sealed, d.sign_sealed, d.headers, d.payload, a.enabled, ${webhooksOffSql('d.workspace_id')} AS switched_off, p.total
         FROM picked p
         JOIN automation_delivery d ON d.id = p.id
         JOIN automation a ON a.id = d.automation_id
        -- 같은 층에서 다시 본다 — 하위 질의가 본 뒤 다른 워커가 잡고 커밋한 행은 잠글 때 최신 판으로 이 조건을 다시 검사해 걸러진다
        -- (READ COMMITTED 의 다시 검사는 FOR UPDATE 와 같은 층의 조건에만 걸린다 — 하위 질의에만 두면 같은 배달을 두 워커가 잡는다)
        WHERE d.status = 'pending' AND d.next_attempt_at <= $1 AND (d.locked_until IS NULL OR d.locked_until < $1)
        ORDER BY d.next_attempt_at, d.id
        FOR UPDATE OF d SKIP LOCKED`,
      [now, batch, options.workspaces ?? null, PER_SOURCE, PER_WORKSPACE],
    )
    total = due.length === 0 ? 0 : Number(due[0].total)
    if (due.length === 0) return []
    await tx.query(`UPDATE automation_delivery SET locked_until = $2 WHERE id = ANY($1::uuid[])`, [due.map((d) => d.id), lease])
    return due
  })

  let sent = 0
  let retried = 0
  let failed = 0
  let dropped = 0
  let deferred = 0
  for (const [index, delivery] of claimed.entries()) {
    // 시간 예산(WC-1) — 넘었으면 남은 것은 보내지 않고 임대를 푼다(다음 판이 잡는다). 보내다 임대가 지나 다른 워커와 겹쳐 보내는 것을 막는다
    if (clock() - startedAt > budgetMs) {
      deferred = await releaseLeases(claimed.slice(index).map((d) => d.id), lease)
      break
    }
    // ② 다시 보기
    if (delivery.switched_off) {
      await finish(delivery.id, lease, { status: 'dropped', now, error: 'webhooks_disabled' })
      dropped += 1
      continue
    }
    if (!delivery.enabled) {
      await finish(delivery.id, lease, { status: 'dropped', now, error: 'paused' })
      dropped += 1
      continue
    }
    const url = unsealWebhookUrl(delivery.url_sealed)
    const headers: Record<string, string> = {}
    let sealedOk = url !== null
    for (const h of delivery.headers) {
      const value = unsealWebhookUrl(Buffer.from(h.valueSealed, 'base64'))
      if (value === null) sealedOk = false
      else headers[h.name] = value
    }
    if (url === null || !sealedOk) {
      await finish(delivery.id, lease, { status: 'dropped', now, error: 'unseal_failed' })
      dropped += 1
      continue
    }
    // 서명(WH-1) — 몸의 글은 한 번만 만들고 그 글로 서명해 그대로 보낸다. 사용자 머리글의 같은 이름은 버린다(서명이 이긴다). 봉인을 못 풀면 보내지 않는다
    const body = JSON.stringify(delivery.payload)
    const signature = signatureHeaders(body, delivery.sign_sealed)
    if (signature === null) {
      await finish(delivery.id, lease, { status: 'dropped', now, error: 'unseal_failed' })
      dropped += 1
      continue
    }
    // ③ 보내기 — 트랜잭션 밖에서
    const result = await send(url, delivery.payload, withSignature(headers, signature), body)
    const attempts = delivery.attempts + 1
    if (result.ok) {
      await finish(delivery.id, lease, { status: 'sent', now, attempts, httpStatus: result.status })
      sent += 1
    } else if (attempts >= MAX_DELIVERY_ATTEMPTS) {
      await finish(delivery.id, lease, {
        status: 'failed',
        now,
        attempts,
        httpStatus: result.status,
        error: `${result.reason}: ${result.detail}`,
        pause: delivery.automation_id,
      })
      failed += 1
    } else {
      await finish(delivery.id, lease, {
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
  // more — 몫이나 예산 때문에 남긴 것이 있어도 "곧바로 다음 판"이다(다른 automation · 워크스페이스의 것이 섞여 있다 · 몫에 걸린 곳만 남아도 다음 판은 그곳만 몫만큼 보낸다)
  return { sent, retried, failed, dropped, deferred, more: claimed.length === batch || deferred > 0 || total > claimed.length }
}

/** 시간 예산을 넘어 보내지 못한 배달의 임대를 푼다 — 내 임대일 때만(다른 워커가 가져간 것은 그쪽 것이다). 푼 수. */
async function releaseLeases(ids: readonly string[], lease: Date): Promise<number> {
  const released = await withTransaction((tx) =>
    tx.query<{ id: string }>(`UPDATE automation_delivery SET locked_until = NULL WHERE id = ANY($1::uuid[]) AND locked_until = $2 RETURNING id`, [ids, lease]),
  )
  return released.length
}

/** ④ 적기 — 내 임대일 때만(임대가 지나 다른 워커가 가져갔으면 그쪽이 적는다). 실패로 끝나면 automation 을 멈춘다. */
async function finish(
  id: string,
  lease: Date,
  outcome: {
    readonly status: 'sent' | 'pending' | 'failed' | 'dropped'
    readonly now: Date
    readonly attempts?: number
    readonly httpStatus?: number | null
    readonly error?: string
    readonly nextAt?: Date
    readonly pause?: string
  },
): Promise<void> {
  await withTransaction(async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `UPDATE automation_delivery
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
    if (updated.length > 0 && outcome.pause !== undefined) {
      await tx.query(
        `UPDATE automation SET enabled = false, disabled_reason = 'webhook_failed', updated_at = now() WHERE id = $1 AND enabled`,
        [outcome.pause],
      )
    }
  })
}
