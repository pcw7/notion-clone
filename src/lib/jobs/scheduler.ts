/**
 * 공용 스케줄러 — "시각이 되면 실행"의 단일 행 큐 (히스토리 · 활동 4a-1)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 공용 스케줄러 — `scheduled_job` 하나(① ~ ⑤) · 마이그레이션 0068
 *       마스터 문서 §6 *"스케줄러는 하나만 만든다 — 세 벌 만들면 세 벌 다 미묘하게 틀린다"*
 *
 *   · 가져가기 — 때가 된 · 임대가 없거나 지난 · 죽지 않은 일을 `FOR UPDATE SKIP LOCKED` 로 잠그고 임대를 건 뒤 **커밋한다**. 일은 그
 *     바깥에서 한다(긴 일이 행 잠금을 오래 쥐지 않게). 워커가 죽으면 임대가 지나 다른 워커가 다시 가져간다 — 일은 멱등이어야 한다
 *   · 끝나면 행을 지운다 — 주기 일은 다음 실행을 같은 키로 다시 넣는다(부분 UNIQUE 가 "살아 있는 것은 하나"를 지킨다)
 *   · 실패하면 1 · 2 · 4 · 8분 뒤로 물러나고, 다섯 번째 실패면 `dead_at` 을 적고 멈춘다(행은 남는다 — 사람이 본다)
 *   · 시각은 실행기의 `now` 하나 — SQL 의 `now()` 를 쓰지 않는다(검사가 시각을 정한다)
 *   · 세션 없이 도는 **시스템 주체**다 — 권한을 묻지 않는다. 무엇을 해도 되는지는 그 일의 규칙이 정한다
 *
 * 일의 종류는 CHECK(`ck_scheduled_job_kind` — 0068 · 0069 · 0070 · 0073 · 0074 · 0076 · 0080 · 0082 · 0134 · 0151 · 0165 · 0166 · 0174 · 0175 · 0182 · 0189 · 0221 · 0231)와 아래 `HANDLERS` · `enqueue.ts` 의 `JobKind` 세 곳에 있다 — 소비자를 더할 때 둘을 함께 늘린다.
 *
 *   · `version_gc` — 만료된 버전을 지운다(4a-1 · F-11-03 · `history/gc.ts`)
 *   · `trash_purge` — 만료된 휴지통 묶음을 `purged` 로(4b-1 · F-11-06 · `block/trash-purge.ts`)
 *   · `trash_hard_delete` — `purged` 30일이 지난 묶음의 행을 지운다(4b-2 · F-11-06 · `block/trash-hard-delete.ts`)
 *   · `reminder_fire` — 때가 된 리마인더를 알림으로(4c-2 · F-11-10 · `notification/reminder-fire.ts`) — 늘 1분마다
 *   · `data_retention` — 읽은 알림 · 오래된 활동 이벤트 · 넘친 안 읽은 알림 · 넘친 최근 방문을 지우고 파티션을 미리 만든다(4d-1 · F-11-18 ·
 *     `notification/retention.ts`) · 365일이 지난 조회 · 편집 수 · 검색도(VA-5 · F-17-02 — 같은 잡 · 같은 한 판)
 *   · `webhook_deliver` — 모으는 창이 끝났거나 다시 보낼 때가 된 웹훅 묶음을 보낸다(4e-2 · F-11-19 · `notification/webhook-delivery.ts`) — 늘
 *     1분마다
 *   · `automation_dispatch` — 창(3초)이 끝난 DB automation 의 묶음을 판정해 실행한다(5b-2 · F-08-09 · `automation/dispatch.ts`) — 남았으면
 *     곧바로, 아니면 5초 뒤(워커의 판 간격이 실제 지연을 정한다)
 *   · `automation_webhook` — 자동화가 쌓은 `send_webhook` 배달을 보낸다(5c-2 · F-08-13 · `automation/webhook-send.ts`) — 남았으면 곧바로,
 *     아니면 5초 뒤
 *   · `verification_expire` — 검증의 만료 시각에 소유자에게 알린다(VF-3 · F-03-23 · `notification/verification-expire.ts`) — 한 번짜리, 검증할 때 넣는다
 *   · `api_webhook_deliver` — 공개 API 웹훅의 아웃박스를 보낸다(API-8 · F-09-09 · `api/webhook-deliver.ts`) — 남았으면 곧바로, 아니면 5초 뒤
 *   · `ai_autofill_dispatch` — 창(마지막 쓰기 + 60초)이 끝난 AI 자동 채우기의 묶음을 켠 사람으로 채운다(AF-2 · F-10-05 ·
 *     `ai/autofill-dispatch.ts`) — 남았으면 곧바로, 아니면 10초 뒤(창이 1분이라 10초면 충분하다)
 *   · `ai_autofill_schedule` — 예약 트리거 에이전트마다 한 줄(AF-4 · 0166 · 키 `ai_autofill_schedule:<속성 id>`). 설정을 저장할 때 넣고,
 *     예약 시각에 기다리던 묶음을 차례로 N 개 디스패처에 넘긴 뒤 다음 시각으로 다시(`ai/autofill-dispatch.ts` `runAutofillSchedule`)
 *   · `ai_chat_file_gc` — AI 채팅에 붙인 파일 중 하루 지난 초안(모두의 것)을 지우고 30일 지난 보낸 그림의 바이트를 비운다(FI-4 · F-10-16 ·
 *     `ai/chat-file-gc.ts`) — GC 들의 주기(남았으면 1분 · 다 했으면 한 시간)
 *   · `file_gc` — 참조가 0 이 된 지 7일이 넘은 파일의 줄 · 바이트를 지운다(`ref_count` 밖의 참조는 뺀다 — GC-1 · F-09-08 ·
 *     `file/file-gc.ts`) — GC 들의 주기(남았으면 1분 · 다 했으면 한 시간)
 *   · `template_repeat_dispatch` — 다음 회차가 지난 반복 템플릿마다 정한 사람으로 행 하나를 만들고 다음 회차를 지금 뒤로 민다(RP-1 · F-08-04 ·
 *     `database/template-repeat-run.ts`) — 남았으면 곧바로, 아니면 1분 뒤(시각이 분 단위다)
 *   · `notification_email_send` — 5분이 지난 알림 메일 배달을 다시 보고(읽음 · 지금 보는가 · 멤버십 · 주소) 받는 사람 · 워크스페이스별 한 통으로
 *     보낸다(NE-1 · F-11-11 · `notification/email-delivery.ts`) — 남았으면 곧바로, 아니면 1분 뒤
 *   · `automation_schedule_dispatch` — 다음 회차가 지난 시각 트리거 자동화마다 만든 사람으로 액션을 실행하고 다음 회차를 지금 뒤로 민다(AE-1 ·
 *     F-08-09 · `automation/schedule.ts`) — 남았으면 곧바로, 아니면 1분 뒤
 *   · `member_expiry` — 기한이 지난 임시 멤버를 내보낸다(TM-1 · F-06-02 · `workspace/member.ts` `runMemberExpiry`) — 늘 1분마다
 *
 * 일 넣기(`enqueueJob`)는 가벼운 반쪽 `enqueue.ts` 에 있다(행 쓰기와 같은 트랜잭션에서 넣는 쪽이 이 모듈을 끌어오지 않게).
 */

import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { runTrashHardDelete } from '../block/trash-hard-delete.ts'
import { runTrashPurge } from '../block/trash-purge.ts'
import { runVersionGc } from '../history/gc.ts'
import { runReminderFire } from '../notification/reminder-fire.ts'
import { runNotificationEmailSend } from '../notification/email-delivery.ts'
import { runVerificationExpire } from '../notification/verification-expire.ts'
import { runDataRetention } from '../notification/retention.ts'
import { runWebhookDelivery } from '../notification/webhook-delivery.ts'
import { runAutomationDispatch } from '../automation/dispatch.ts'
import { runAutomationWebhooks } from '../automation/webhook-send.ts'
import { runApiWebhookDelivery } from '../api/webhook-deliver.ts'
import { runAutofillDispatch, runAutofillSchedule } from '../ai/autofill-dispatch.ts'
import { runChatFileGc } from '../ai/chat-file-gc.ts'
import { runFileGc } from '../file/file-gc.ts'
import { runMemberExpiry } from '../workspace/member.ts'
import { runTemplateRepeats } from '../database/template-repeat-run.ts'
import { runScheduledAutomations } from '../automation/schedule.ts'
import { readAiConfig } from '../ai/config.ts'
import { enqueueJob, type JobKind } from './enqueue.ts'

// 넣기는 가벼운 반쪽(`enqueue.ts`)에 있다 — 부르는 쪽은 여기서 그대로 가져간다
export { enqueueJob }
export type { JobKind }

/** 일의 결과 — 주기 일은 다음 실행 시각을 준다(없으면 한 번으로 끝). */
export type JobOutcome = { readonly again: Date | null }

export type JobHandler = (payload: Readonly<Record<string, unknown>>, now: Date) => Promise<JobOutcome>

/** 남았으면 곧 다시(1분), 다 했으면 한 시간 뒤 — GC 들의 주기다. */
const nextSweep = (now: Date, more: boolean) => new Date(now.getTime() + (more ? 60_000 : 60 * 60_000))

/** 일의 종류마다 하는 일 — CHECK 와 같은 목록이다. */
const HANDLERS: Readonly<Record<JobKind, JobHandler>> = {
  version_gc: async (_payload, now) => ({ again: nextSweep(now, (await runVersionGc(now)).more) }),
  trash_purge: async (_payload, now) => ({ again: nextSweep(now, (await runTrashPurge(now)).more) }),
  trash_hard_delete: async (_payload, now) => ({ again: nextSweep(now, (await runTrashHardDelete(now)).more) }),
  // 리마인더는 분 단위다 — 남았든 다 했든 1분 뒤에 다시(정본 [보강] 리마인더 ⑧ ⓔ)
  reminder_fire: async (_payload, now) => {
    await runReminderFire(now)
    return { again: new Date(now.getTime() + 60_000) }
  },
  data_retention: async (_payload, now) => ({ again: nextSweep(now, (await runDataRetention(now)).more) }),
  // 웹훅 — 창이 5분이고 다시 보내기가 분 단위다. 남았으면 곧바로(다음 판), 아니면 1분 뒤(정본 [보강] 페이지 웹훅 ⓒ)
  webhook_deliver: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runWebhookDelivery(now)).more ? 0 : 60_000)) }),
  // DB automation — 창이 3초다. 남았으면 곧바로, 아니면 5초 뒤(정본 [보강] DB automation ⓑ ⓓ)
  automation_dispatch: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runAutomationDispatch(now)).more ? 0 : 5_000)) }),
  // 자동화의 웹훅 — 누르면 곧 나가야 한다. 남았으면 곧바로, 아니면 5초 뒤(정본 ⑬)
  automation_webhook: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runAutomationWebhooks(now)).more ? 0 : 5_000)) }),
  // 검증 만료 — 한 번짜리 잡이다(주기 없음). 돌 때 칸이 아직 그 검증인지 본다(정본 [보강 VF-1] ⑤)
  verification_expire: async (payload, now) => {
    await runVerificationExpire(payload, now)
    return { again: null }
  },
  // 공개 API 웹훅 — "테스트 보내기" 가 곧 나가야 한다. 남았으면 곧바로, 아니면 5초 뒤(정본 [보강 API-1] ⑫)
  api_webhook_deliver: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runApiWebhookDelivery(now)).more ? 0 : 5_000)) }),
  // AI 자동 채우기 — 창이 1분이다. 남았으면 곧바로, 아니면 10초 뒤(정본 [AF-2] ②)
  ai_autofill_dispatch: async (_payload, now) => ({
    again: new Date(now.getTime() + ((await runAutofillDispatch(now, { config: readAiConfig() })).more ? 0 : 10_000)),
  }),
  // AI 자동 채우기 에이전트의 예약(AF-4) — 에이전트마다 한 줄. 기다리는 묶음 가운데 N 개를 디스패처에 넘기고 다음 예약 시각에 다시. 놓친
  // 예약은 하나로 접힌다(다음 시각은 지금 뒤에서 센다) · 멈췄거나 예약이 아니게 됐으면 끝낸다(다시 켜면 다시 넣는다 — 정본 [AF-4] ③)
  ai_autofill_schedule: async (payload, now) => ({ again: (await runAutofillSchedule(payload, now)).again }),
  // AI 채팅에 붙인 파일(FI-4) — 하루 지난 초안 · 30일 지난 보낸 그림의 바이트. GC 들의 주기(정본 [FI-4] ⑤)
  ai_chat_file_gc: async (_payload, now) => ({ again: nextSweep(now, (await runChatFileGc(now)).more) }),
  // 아무도 가리키지 않는 파일(GC-1) — 참조가 0 이 된 지 7일이 넘은 줄 · 바이트. GC 들의 주기(정본 [보강 GC-1])
  file_gc: async (_payload, now) => ({ again: nextSweep(now, (await runFileGc(now)).more) }),
  // 반복 템플릿(RP-1) — 회차의 시각이 분 단위다. 남았으면 곧바로, 아니면 1분 뒤(정본 [보강 RP-0] ③)
  template_repeat_dispatch: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runTemplateRepeats(now)).more ? 0 : 60_000)) }),
  // 시각 트리거(AE-1) — 회차의 시각이 분 단위다. 남았으면 곧바로, 아니면 1분 뒤(정본 [보강 AE-1])
  automation_schedule_dispatch: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runScheduledAutomations(now)).more ? 0 : 60_000)) }),
  // 기한이 지난 임시 멤버(TM-1) — 1분마다(문은 그 시각에 이미 닫혔다 · 정본 [보강 TM-1])
  member_expiry: async (_payload, now) => {
    await runMemberExpiry(now)
    return { again: new Date(now.getTime() + 60_000) }
  },
  // 알림 메일(NE-1) — 지연이 5분이라 분 단위면 충분하다. 남았으면 곧바로, 아니면 1분 뒤(정본 [보강 NE-1] ④)
  notification_email_send: async (_payload, now) => ({ again: new Date(now.getTime() + ((await runNotificationEmailSend(now)).more ? 0 : 60_000)) }),
}

/** 워커가 뜰 때 넣어 보는 주기 일 — 이미 살아 있으면 그대로다(키의 부분 UNIQUE). */
export const RECURRING: readonly { readonly kind: JobKind; readonly dedupeKey: string }[] = [
  { kind: 'version_gc', dedupeKey: 'version_gc' },
  { kind: 'trash_purge', dedupeKey: 'trash_purge' },
  { kind: 'trash_hard_delete', dedupeKey: 'trash_hard_delete' },
  { kind: 'reminder_fire', dedupeKey: 'reminder_fire' },
  { kind: 'data_retention', dedupeKey: 'data_retention' },
  { kind: 'webhook_deliver', dedupeKey: 'webhook_deliver' },
  { kind: 'automation_dispatch', dedupeKey: 'automation_dispatch' },
  { kind: 'automation_webhook', dedupeKey: 'automation_webhook' },
  { kind: 'api_webhook_deliver', dedupeKey: 'api_webhook_deliver' },
  { kind: 'ai_autofill_dispatch', dedupeKey: 'ai_autofill_dispatch' },
  { kind: 'ai_chat_file_gc', dedupeKey: 'ai_chat_file_gc' },
  { kind: 'file_gc', dedupeKey: 'file_gc' },
  { kind: 'template_repeat_dispatch', dedupeKey: 'template_repeat_dispatch' },
  { kind: 'notification_email_send', dedupeKey: 'notification_email_send' },
  { kind: 'automation_schedule_dispatch', dedupeKey: 'automation_schedule_dispatch' },
  { kind: 'member_expiry', dedupeKey: 'member_expiry' },
]

/** 다섯 번째 실패면 멈춘다. */
export const MAX_ATTEMPTS = 5
/** 임대 — 일이 이보다 오래 걸리면 다른 워커가 다시 가져갈 수 있다(일은 멱등이다). */
const LEASE_MS = 5 * 60_000
/** 실패한 일의 물러남 — 1분에서 두 배씩. */
const backoffMs = (attempts: number) => 60_000 * 2 ** Math.max(0, attempts - 1)

/** 주기 일을 넣어 본다 — 워커가 뜰 때. 이미 살아 있으면 그대로다. 새로 넣은 수. */
export async function ensureRecurringJobs(now: Date): Promise<number> {
  return withTransaction(async (tx) => {
    let added = 0
    for (const job of RECURRING) {
      if (await enqueueJob(tx, { kind: job.kind, runAt: now, dedupeKey: job.dedupeKey })) added += 1
    }
    return added
  })
}

type Claimed = {
  readonly id: string
  readonly kind: JobKind
  readonly payload: Record<string, unknown>
  readonly dedupe_key: string | null
  readonly attempts: number
  readonly locked_until: Date
}

/**
 * 때가 된 일을 돌린다 — 가져가기 · 일 · 끝내기(지우기 · 다음 실행) 또는 물러나기. 돌린 수와 실패한 수.
 *
 * @param input.now 이 판의 시각(검사가 정한다 · 워커는 지금)
 * @param input.limit 한 판에 가져갈 일의 수
 * @param input.handlers 일을 바꿔 끼운다 — 검사가 실패 · 물러남을 만든다(워커는 주지 않는다)
 */
export async function runDueJobs(
  input: { readonly now?: Date; readonly limit?: number; readonly handlers?: Partial<Record<JobKind, JobHandler>> } = {},
): Promise<{ readonly ran: number; readonly failed: number }> {
  const now = input.now ?? new Date()
  const handlers = { ...HANDLERS, ...input.handlers }
  const lease = new Date(now.getTime() + LEASE_MS)
  const claimed = await withTransaction(async (tx) => {
    const due = await tx.query<Omit<Claimed, 'locked_until'>>(
      `SELECT id, kind, payload, dedupe_key, attempts FROM scheduled_job
        WHERE dead_at IS NULL AND run_at <= $1 AND (locked_until IS NULL OR locked_until < $1)
        ORDER BY run_at, id
        LIMIT $2
        FOR UPDATE SKIP LOCKED`,
      [now, input.limit ?? 10],
    )
    if (due.length === 0) return []
    await tx.query(`UPDATE scheduled_job SET locked_until = $2 WHERE id = ANY($1::uuid[])`, [due.map((d) => d.id), lease])
    return due.map((d): Claimed => ({ ...d, locked_until: lease }))
  })

  let failed = 0
  for (const job of claimed) {
    try {
      const handler = handlers[job.kind]
      if (handler === undefined) throw new Error(`모르는 일: ${job.kind}`)
      const outcome = await handler(job.payload, now)
      await withTransaction(async (tx) => {
        // 내 임대일 때만 지운다 — 임대가 지나 다른 워커가 가져갔으면 그쪽이 끝낸다(일은 멱등이다)
        const removed = await tx.query<{ id: string }>(
          `DELETE FROM scheduled_job WHERE id = $1 AND locked_until = $2 RETURNING id`,
          [job.id, job.locked_until],
        )
        if (removed.length > 0 && outcome.again !== null) {
          await enqueueJob(tx, {
            kind: job.kind,
            runAt: outcome.again,
            payload: job.payload,
            ...(job.dedupe_key === null ? {} : { dedupeKey: job.dedupe_key }),
          })
        }
      })
    } catch (e) {
      failed += 1
      const attempts = job.attempts + 1
      await withTransaction((tx) =>
        tx.query(
          `UPDATE scheduled_job
              SET attempts = $3::int, last_error = $4, locked_until = NULL,
                  run_at = $5, dead_at = CASE WHEN $3::int >= $6::int THEN $7::timestamptz ELSE NULL END
            WHERE id = $1 AND locked_until = $2`,
          [
            job.id,
            job.locked_until,
            attempts,
            String(e instanceof Error ? e.message : e).slice(0, 2000),
            new Date(now.getTime() + backoffMs(attempts)),
            MAX_ATTEMPTS,
            now,
          ],
        ),
      )
    }
  }
  return { ran: claimed.length, failed }
}

/**
 * 다음 일의 시각 — 워커가 그때까지만 쉰다(5b-2 · DB automation 의 창이 3초인데 워커가 30초를 통째로 자면 창이 의미가 없다). 잡혀 있는
 * 일은 임대가 끝나는 때(그때 다시 가져갈 수 있다). 죽은 일은 보지 않는다. 일이 없으면 null.
 */
export async function nextDueAt(): Promise<Date | null> {
  const [row] = await query<{ at: Date | null }>(
    `SELECT min(GREATEST(run_at, coalesce(locked_until, run_at))) AS at FROM scheduled_job WHERE dead_at IS NULL`,
  )
  return row?.at ?? null
}
