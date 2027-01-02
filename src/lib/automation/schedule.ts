/**
 * 시각 트리거의 워커 — 다음 회차가 지난 자동화마다 한 번 (AE-1 · F-08-09 · 공용 스케줄러의 `automation_schedule_dispatch`)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AE-1] · §3.5 [보강 RP-0] ⑤(놓친 회차는 하나로)
 *
 * 한 판(1분마다 · 남았으면 곧바로): 다음 회차가 지난 시각 트리거를 고르고(`ix_automation_trigger_due`) 하나씩 —
 *
 *   ① 위임 — 만든 사람으로(`resolveDelegatedContext`). 떠났으면 DB automation 의 규칙대로 끈다(`creator_left`).
 *   ② 잡기(`claim`) — **실행 기록과 같은 트랜잭션의 첫 일**: automation 과 트리거를 `FOR NO KEY UPDATE SKIP LOCKED` 로 잠그고 **아직
 *      지났는가**를 다시 묻는다. 다른 워커가 쥐었거나 이미 밀렸으면 아무것도 하지 않는다. 잡았으면 다음 회차를 **지금 뒤로** 밀고(놓친 회차는
 *      가장 늦은 하나로 접힌다) 마지막 회차를 적는다. 액션 · 실행 기록 · 다음 회차가 함께 커밋되거나 함께 없던 일이 된다.
 *      (`FOR UPDATE` 가 아닌 까닭: 실행 기록의 FK 는 이 트랜잭션 안이고, 고치기는 `FOR UPDATE` 라 서로 기다린다.)
 *   ③ 꺼졌거나 · 데이터베이스가 휴지통이거나 잠겼으면 실행하지 않고 다음 회차로만 민다(행 트리거와 같다 — 잠긴 동안은 돌지 않는다).
 *   ④ 실행 — 엔진(`db_automation` · origin `schedule` · 쓰기는 `automation` — 다른 자동화를 깨우지 않는다). 트리거된 행이 없어
 *      `triggerPageId` 는 데이터베이스 자신이고 "실행한 사람"은 만든 사람이다. 멱등 키 `schedule:<trigger id>:<회차>`.
 *   ⑤ 실패가 이어지면 끈다(`failures` · 행 트리거와 같은 수).
 *
 * 한 자동화가 던져도 다른 것은 돈다 — 던진 것은 트랜잭션이 되돌아가 다음 판에 다시 고른다.
 */

import { asWorkspaceId } from '../ids.ts'
import { query } from '../db/pool.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { resolveDelegatedContext } from '../auth/session-context.ts'
import { latestOccurrence, nextOccurrence, type RepeatRule } from '../database/repeat-rule.ts'
import { isLocked } from '../permissions/lock.ts'
import { readActions } from './action-check.ts'
import { disable, disableAfterFailures } from './dispatch.ts'
import { runAutomation } from './engine.ts'

/** 한 판에 고르는 트리거의 수. */
export const SCHEDULE_BATCH = 50

/** 고르는 질의 — `EXPLAIN` 검사가 같은 것을 본다. */
export const SCHEDULE_DUE_SQL = `SELECT t.id AS trigger_id, t.next_run_at, a.id AS automation_id, a.workspace_id, ds.owner_database_id AS database_id
   FROM automation_trigger t
   JOIN automation a ON a.id = t.automation_id
   JOIN workspace w ON w.id = a.workspace_id
   JOIN data_source ds ON ds.id = a.host_data_source_id
  WHERE t.type = 'schedule' AND t.next_run_at <= $1 AND w.deleted_at IS NULL
    AND ($3::uuid[] IS NULL OR a.workspace_id = ANY($3::uuid[]))
  ORDER BY t.next_run_at, t.id
  LIMIT $2`

export type ScheduleDue = {
  readonly trigger_id: string
  readonly next_run_at: Date
  readonly automation_id: string
  readonly workspace_id: string
  readonly database_id: string
}

/** 하나의 결과 — 실행했다 · 실행하지 않고 밀었다 · 껐다 · 때가 아니다(다른 워커). */
export type ScheduleStep = 'ran' | 'skipped' | 'disabled' | 'not_due'

export type ScheduleOutcome = {
  readonly ran: number
  readonly skipped: number
  readonly disabled: number
  readonly failed: number
  /** 한 판을 다 채웠고 무언가 해냈다 — 실패만 가득하면 거짓(같은 실패를 쉬지 않고 되풀이하지 않게). */
  readonly more: boolean
}

/**
 * @param now 이 판의 시각(검사가 정한다) — 회차 판정은 모두 이것으로 한다
 * @param options.workspaces 이 워크스페이스들의 트리거만 — 검사가 다른 검사의 것을 돌리지 않게(워커는 주지 않는다)
 */
export async function runScheduledAutomations(
  now: Date,
  options: { readonly workspaces?: readonly string[]; readonly batch?: number } = {},
): Promise<ScheduleOutcome> {
  const batch = options.batch ?? SCHEDULE_BATCH
  // 고르기만 한다(잠그지 않는다) — 잠금과 다시 묻기는 하나마다의 트랜잭션이 한다(②)
  const due = await query<ScheduleDue>(SCHEDULE_DUE_SQL, [now, batch, options.workspaces ?? null])
  const counts = { ran: 0, skipped: 0, disabled: 0, failed: 0 }
  for (const item of due) {
    try {
      const step = await runScheduled(item, now)
      if (step !== 'not_due') counts[step] += 1
    } catch (e) {
      counts.failed += 1
      console.error(`[schedule] 자동화 ${item.automation_id} 의 회차를 돌리지 못했다(다음 판에 다시): ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { ...counts, more: due.length === batch && counts.ran + counts.skipped + counts.disabled > 0 }
}

type Claim = 'run' | 'skipped' | 'not_due'

/**
 * 회차를 잡고 다음 회차로 민다(②③). `runnable` 이 거짓이면 실행하지 않고 밀기만 한다.
 */
async function claim(tx: Tx, item: ScheduleDue, now: Date, runnable: boolean): Promise<Claim> {
  const row = await tx.queryMaybe<{ schedule: RepeatRule; next_run_at: Date; enabled: boolean; live: boolean }>(
    `SELECT t.schedule, t.next_run_at, a.enabled,
            (SELECT ds.lifecycle = 'live' AND cb.lifecycle = 'live' FROM data_source ds JOIN block cb ON cb.id = ds.owner_database_id
              WHERE ds.id = a.host_data_source_id) AS live
       FROM automation a
       JOIN automation_trigger t ON t.automation_id = a.id
      WHERE t.id = $1 AND a.id = $2 AND t.next_run_at <= $3
        FOR NO KEY UPDATE OF a, t SKIP LOCKED`,
    [item.trigger_id, item.automation_id, now],
  )
  if (row === null) return 'not_due'
  const next = nextOccurrence(row.schedule, now)
  if (!runnable || !row.enabled || !row.live || (await isLocked(tx, item.database_id))) {
    await tx.query(`UPDATE automation_trigger SET next_run_at = $2 WHERE id = $1`, [item.trigger_id, next])
    return 'skipped'
  }
  await tx.query(`UPDATE automation_trigger SET next_run_at = $2, last_run_at = $3 WHERE id = $1`, [
    item.trigger_id,
    next,
    occurrenceOf(row.schedule, row.next_run_at, now),
  ])
  return 'run'
}

/** 이번에 실행하는 회차 — 지금과 같거나 앞의 마지막 회차(놓친 것은 하나로). 적어 둔 다음 회차보다 앞서지 않는다. */
function occurrenceOf(rule: RepeatRule, nextRunAt: Date, now: Date): Date {
  const latest = latestOccurrence(rule, now)
  return latest !== null && latest > nextRunAt ? latest : nextRunAt
}

/** 트리거 하나 — 검사가 낡은 고르기를 흉내 낼 때도 부른다. */
export async function runScheduled(item: ScheduleDue, now: Date): Promise<ScheduleStep> {
  const advance = async (): Promise<ScheduleStep> => {
    const taken = await withTransaction((tx) => claim(tx, item, now, false))
    return taken === 'not_due' ? 'not_due' : 'skipped'
  }

  const delegated = await resolveDelegatedContext(asWorkspaceId(item.workspace_id), item.automation_id)
  if (!delegated.ok) {
    if (delegated.reason !== 'creator_left') return advance()
    await disable(item.automation_id, 'creator_left')
    await advance()
    return 'disabled'
  }

  // 읽기 — 규칙 · 액션. 판정은 잡을 때 다시 한다
  const read = await withReadTransaction(async (tx) => {
    const trigger = await tx.queryMaybe<{ schedule: RepeatRule; next_run_at: Date; enabled: boolean; time_zone: string | null }>(
      `SELECT t.schedule, t.next_run_at, a.enabled, a.time_zone FROM automation_trigger t JOIN automation a ON a.id = t.automation_id
        WHERE t.id = $1 AND t.next_run_at <= $2`,
      [item.trigger_id, now],
    )
    return trigger === null ? null : { trigger, actions: await readActions(tx, item.automation_id) }
  })
  if (read === null) return 'not_due'
  if (!read.trigger.enabled) return advance()

  const scheduledFor = occurrenceOf(read.trigger.schedule, read.trigger.next_run_at, now)
  let taken = 'not_due' as Claim
  const outcome = await runAutomation(delegated.context, {
    automationId: item.automation_id,
    idempotencyKey: `schedule:${item.trigger_id}:${scheduledFor.toISOString()}`,
    context: { triggerPageId: item.database_id, actorUserId: delegated.context.userId, noRow: true, timeZone: read.trigger.time_zone ?? undefined },
    actions: read.actions,
    kind: 'db_automation',
    scheduled: {
      claim: async (tx) => {
        taken = await claim(tx, item, now, true)
        return taken === 'run'
      },
    },
  })
  if (outcome === null) return taken === 'skipped' ? 'skipped' : 'not_due'
  if (outcome.status === 'failed') await disableAfterFailures(item.automation_id)
  return outcome.duplicate ? 'skipped' : 'ran'
}
