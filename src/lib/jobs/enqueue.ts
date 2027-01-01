/**
 * 공용 스케줄러에 일 넣기 — 가벼운 반쪽 (히스토리 · 활동 4a-1 · AF-4 에서 떼어 냈다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 공용 스케줄러 ① ②
 *
 * `scheduler.ts` 는 일의 종류마다 처리기를 모두 끌어온다(무거운 모듈 — 행 · 본문 · AI …). 행 · 본문 쓰기와 같은 트랜잭션에서 일을 넣는 쪽
 * (AI 자동 채우기의 예약 — `ai/autofill-route.ts`)이 그 모듈을 부르면 순환한다. 넣기만 하는 이 반쪽은 아무것도 끌어오지 않는다 —
 * `scheduler.ts` 가 다시 내보낸다(부르는 쪽은 그대로).
 */

import { randomUUID } from 'node:crypto'

import type { Tx } from '../db/tx.ts'

export type JobKind =
  | 'version_gc'
  | 'trash_purge'
  | 'trash_hard_delete'
  | 'reminder_fire'
  | 'data_retention'
  | 'webhook_deliver'
  | 'automation_dispatch'
  | 'automation_webhook'
  | 'verification_expire'
  | 'api_webhook_deliver'
  | 'ai_autofill_dispatch'
  | 'ai_autofill_schedule'
  | 'ai_chat_file_gc'
  | 'template_repeat_dispatch'
  | 'notification_email_send'
  | 'file_gc'
  | 'automation_schedule_dispatch'
  | 'member_expiry'

/**
 * 일을 넣는다 — 부르는 쪽의 트랜잭션 안에서(그 쓰기와 함께 커밋되거나 함께 사라진다). 키가 있고 같은 키의 일이 살아 있으면 넣지 않는다.
 * 넣었으면 참.
 */
export async function enqueueJob(
  tx: Tx,
  job: { readonly kind: JobKind; readonly runAt: Date; readonly payload?: Readonly<Record<string, unknown>>; readonly dedupeKey?: string },
): Promise<boolean> {
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND dead_at IS NULL DO NOTHING
     RETURNING id`,
    [randomUUID(), job.kind, job.runAt, JSON.stringify(job.payload ?? {}), job.dedupeKey ?? null],
  )
  return inserted.length > 0
}
