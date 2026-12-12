/**
 * 웹훅 시험 보내기 · 배달 기록 (WH-2 · F-11-19)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 WH-2] · 마이그레이션 0193
 *
 *   - 시험 보내기 — 합성 이벤트 하나(`webhook.test`)를 **진짜 배달과 같은 길**(같은 서명 · `net/outbound.ts` 의 같은 바깥 요청 방어 · 같은 시간 제한)로
 *     **바로** 보내고 결과를 돌려준다. 큐(`webhook_delivery`)에 넣지 않는다 — 결과를 바로 보고, 배달 기록에 섞이지 않게.
 *     웹훅마다 30초에 한 번(`page_webhook.last_test_at` — 행을 잠그고 비교해 쓴다). 보내기 **전에** 커밋하므로 실패한 시험도 센다.
 *     멈춘 웹훅도 보낸다(사람이 누른 것이다). 감사 · 활동은 남기지 않는다(상태를 바꾸지 않는다).
 *   - 결과에 `last_error` 원문 · 상대의 응답 글을 싣지 않는다 — 사설망 탐침의 단서가 된다. 연결 실패는 `unreachable` 하나로 뭉뚱그린다.
 *   - 배달 기록 — 웹훅마다 최근 20건(끝난 것 + 진행 중). 보존 기간은 `retention.ts` 가 정한다.
 *
 * 문은 `page-webhook.ts` 의 `gate` 하나다(전체 권한 · 볼 수 없으면 not_found).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { postJsonText, type OutboundResult } from '../net/outbound.ts'
import { unsealWebhookUrl } from '../net/url-seal.ts'
import { fail, gate, type WebhookFailure } from './page-webhook.ts'
import type { Sender } from './webhook-delivery.ts'
import { escapeSlack, type WebhookPayload } from './webhook-payload.ts'
import { signatureHeaders } from './webhook-signing.ts'
import { webhooksAllowedIn } from './webhook-switch.ts'

/** 웹훅마다 시험은 이 간격에 한 번. */
export const TEST_INTERVAL_SECONDS = 30
/** 배달 기록의 한 번에 주는 수(상한). */
export const MAX_DELIVERY_HISTORY = 20

export type TestOutcome = 'sent' | 'http_error' | 'unreachable' | 'blocked'

export type TestResult = { readonly ok: boolean; readonly httpStatus: number | null; readonly outcome: TestOutcome }

export type TestSendResult =
  | { readonly ok: true; readonly value: TestResult }
  | { readonly ok: false; readonly reason: WebhookFailure; readonly retryAfterSeconds?: number }

/** 바깥 요청의 결과를 사람이 볼 네 갈래로 — 연결 실패의 세부(DNS · 시간 초과 · 연결)는 말하지 않는다. */
export function classifyOutbound(result: OutboundResult): TestResult {
  if (result.ok) return { ok: true, httpStatus: result.status, outcome: 'sent' }
  if (result.reason === 'blocked_url' || result.reason === 'blocked_address') return { ok: false, httpStatus: null, outcome: 'blocked' }
  if (result.reason === 'http_error' || result.reason === 'redirect') return { ok: false, httpStatus: result.status, outcome: 'http_error' }
  return { ok: false, httpStatus: null, outcome: 'unreachable' }
}

/**
 * 시험 보내기. `options.send` 는 보내기를 바꿔 끼운다(검사만 — 배달과 같은 `Sender`).
 */
export async function sendPageWebhookTest(
  ctx: SessionContext,
  pageId: string,
  webhookId: string,
  options: { readonly send?: Sender } = {},
): Promise<TestSendResult> {
  // ① 문 · 속도 제한 — 한 트랜잭션에서 웹훅 행을 잠그고 비교해 시각을 쓴다(동시에 눌러도 하나만 통과). 커밋한 뒤에 보낸다.
  const prepared = await withTransaction(async (tx) => {
    const denied = await gate(tx, ctx, pageId, false)
    if (denied !== null) return fail(denied)
    if (!isUuid(webhookId)) return fail('not_found')
    if (!(await webhooksAllowedIn(tx, ctx.workspaceId))) return fail('webhooks_disabled')
    const hook = await tx.queryMaybe<{
      url_sealed: Buffer
      sign_sealed: Buffer | null
      wait: number
      title_props: { title?: unknown } | null
    }>(
      `SELECT w.url_sealed, w.sign_sealed, b.properties AS title_props,
              CASE WHEN w.last_test_at IS NULL THEN 0
                   ELSE greatest(0, ceil(extract(epoch FROM (w.last_test_at + make_interval(secs => $3) - now()))))::int END AS wait
         FROM page_webhook w
         JOIN block b ON b.id = w.page_id
        WHERE w.id = $1 AND w.page_id = $2
        FOR UPDATE OF w`,
      [webhookId, pageId, TEST_INTERVAL_SECONDS],
    )
    if (hook === null) return fail('not_found')
    if (hook.wait > 0) return { ...fail('too_many_tests'), retryAfterSeconds: hook.wait }
    await tx.query(`UPDATE page_webhook SET last_test_at = now() WHERE id = $1`, [webhookId])
    return { ok: true, hook } as const
  })
  if (!prepared.ok) return prepared

  // ② 같은 몸 · 같은 서명 — 서명 키가 있으면 서명한다(봉인을 풀지 못하면 보내지 않는다)
  const { hook } = prepared
  const url = unsealWebhookUrl(hook.url_sealed)
  const eventId = randomUUID()
  const at = new Date()
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  const pageUrl = `${appUrl}/w/${ctx.workspaceId}/${pageId}`
  const payload: WebhookPayload = {
    text: `<${pageUrl}|‘${escapeSlack(plainTitleOf(hook.title_props) || '제목 없음')}’> — 웹훅 시험 보내기입니다. 이 페이지의 실제 활동이 아닙니다.`,
    notion_clone: {
      version: 1,
      delivery_id: randomUUID(),
      page: { id: pageId, url: pageUrl },
      events: [{ id: eventId, type: 'webhook.test', page_id: pageId, actor_id: null, at: at.toISOString() }],
      event_count: 1,
    },
  }
  const body = JSON.stringify(payload)
  const headers = signatureHeaders(body, hook.sign_sealed)
  if (url === null || headers === null) return { ok: true, value: { ok: false, httpStatus: null, outcome: 'unreachable' } }

  // ③ 트랜잭션 밖에서 — 바깥 요청이 행 잠금을 쥐지 않게
  const send: Sender = options.send ?? ((target, _payload, wire) => postJsonText(target, wire.body, { headers: wire.headers }))
  return { ok: true, value: classifyOutbound(await send(url, payload, { body, headers })) }
}

export type DeliveryRecord = {
  readonly id: string
  readonly status: 'collecting' | 'pending' | 'sent' | 'failed' | 'dropped'
  readonly attempts: number
  readonly httpStatus: number | null
  /** 끝난 것은 끝난 시각 · 진행 중은 null. */
  readonly finishedAt: Date | null
  /** 다시 보낼 시각(`pending` 일 때만). */
  readonly nextAttemptAt: Date | null
  readonly eventCount: number
  readonly createdAt: Date
}

/** 배달 기록 — 최근 순 · 최대 20건. `last_error` 는 고르지도 않는다. */
export async function listWebhookDeliveries(
  ctx: SessionContext,
  pageId: string,
  webhookId: string,
  limit: number = MAX_DELIVERY_HISTORY,
): Promise<{ readonly ok: true; readonly value: readonly DeliveryRecord[] } | { readonly ok: false; readonly reason: WebhookFailure }> {
  const take = Number.isInteger(limit) ? Math.min(MAX_DELIVERY_HISTORY, Math.max(1, limit)) : MAX_DELIVERY_HISTORY
  return withReadTransaction(async (tx) => {
    const denied = await gate(tx, ctx, pageId, false)
    if (denied !== null) return fail(denied)
    if (!isUuid(webhookId)) return fail('not_found')
    const hook = await tx.queryMaybe<{ id: string }>(`SELECT id FROM page_webhook WHERE id = $1 AND page_id = $2 AND workspace_id = $3`, [
      webhookId,
      pageId,
      ctx.workspaceId,
    ])
    if (hook === null) return fail('not_found')
    const rows = await tx.query<{
      id: string
      status: DeliveryRecord['status']
      attempts: number
      last_status: number | null
      finished_at: Date | null
      next_attempt_at: Date | null
      events: number
      created_at: Date
    }>(
      `SELECT id, status, attempts, last_status, finished_at, next_attempt_at, cardinality(event_ids) AS events, created_at
         FROM webhook_delivery
        WHERE webhook_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2`,
      [webhookId, take],
    )
    return {
      ok: true,
      value: rows.map((r) => ({
        id: r.id,
        status: r.status,
        attempts: r.attempts,
        httpStatus: r.last_status,
        finishedAt: r.finished_at,
        nextAttemptAt: r.next_attempt_at,
        eventCount: r.events,
        createdAt: r.created_at,
      })),
    } as const
  })
}
