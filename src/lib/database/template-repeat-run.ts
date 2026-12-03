/**
 * 반복 템플릿의 워커 — 때가 된 반복마다 행 하나 (65번 트랙 RP-1 · F-08-04 · 공용 스케줄러의 `template_repeat_dispatch`)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ③ ~ ⑧ · [보강] 공용 스케줄러(열네 번째 소비자)
 *
 * 한 판(1분마다 · 남았으면 곧바로): 멈추지 않았고 다음 회차가 지난 반복을 고르고(`ix_template_repeat_due`) 반복마다 **한 트랜잭션**에서 —
 *
 *   ⓪ 그 줄을 다시 잡는다 — `FOR UPDATE SKIP LOCKED` + **다음 회차가 아직 지났는가**를 잠근 뒤 다시 묻는다. 다른 워커가 쥐고 있으면 건너뛰고,
 *      이미 만들었으면(다음 회차가 지금 뒤로 밀렸다) 아무것도 하지 않는다. 페이지 만들기와 다음 회차 밀기가 한 트랜잭션이므로 같은 회차가 두 번
 *      서지 않는다 — (반복, 회차)의 유일성을 이 잠금과 `last_run_at < next_run_at`(0175)이 대신한다. 실패하면 둘 다 없던 일이다(다음 판에 다시)
 *   ① 위임 — 정한 사람으로(`resolveDelegatedContext` — 그 반복의 닻 · 지금도 지워지지 않은 활성 멤버인가). 떠났으면 멈춘다(`creator_left`)
 *   ② 템플릿 · 표가 살아 있나 — 휴지통이면 이번 회차는 **건너뛰고** 다음 회차로 민다(되살리면 이어진다 · 놓친 회차를 메우지 않는다). 템플릿이
 *      더는 템플릿이 아니면 멈춘다(`template_broken`). 영구히 지워졌으면 줄이 없다(CASCADE)
 *   ③ 정한 사람의 **지금** 권한 — 그 표에 행을 만들 수 있나(`create_child` — `createRowFromTemplate` 이 묻는 것과 같다). 아니면 멈춘다(`no_permission`)
 *   ④ 만든다 — `createRowFromTemplateIn`(셀 · 본문 · 하위 페이지 · relation — 사람이 `New ▾` 에서 고른 것과 같은 길). 출처 `repeat`(DB automation 을
 *      깨우지 않는다) · 셀은 `automation` 이 채웠다(사람이 아니다). 거부되면(그새 권한 · 복제 상한 · 값) 만든 것을 되돌리고 멈춘다
 *   ⑤ 다음 회차를 **지금 뒤로** 민다 — 놓친 회차는 하나로 접힌다(가장 늦은 회차 하나만 만든다 · `last_run_at` = 그 회차)
 *
 * 놓친 회차를 메우지 않는 까닭: 반복 페이지는 "이번 주의 회의록" 이다 — 워커가 사흘 내려가 있었다고 지난 사흘의 빈 회의록이 한꺼번에 서면 쓸모 없는
 * 페이지가 쌓이고, 한 달이면 서른 개다. 지난 회차가 필요하면 사람이 `New ▾` 로 만든다. AF-4(예약 에이전트)의 "놓친 예약은 하나로 접힌다" 와 같다.
 *
 * 멈춤은 한 곳(`pauseRepeatIn`)이다 — 까닭을 남기고 **한 번** 알린다(RP-3 · 정한 사람, 떠났으면 표의 구조를 고칠 수 있는 사람).
 *
 * 예기치 않은 실패(RP-3): 회차가 던지면 그 트랜잭션은 롤백되고, **따로 짧은 트랜잭션**(`recordRepeatFailure`)이 실패 수를 올리며 다음 시도를
 * 1 · 5 · 30분 · 2시간으로 물린다. 다섯 번 연달아 던지면 `failing` 으로 멈춘다. 성공 · 건너뜀 · 다시 정하기(PUT)에서 0으로 돌아간다.
 */

import { randomUUID } from 'node:crypto'

import { asWorkspaceId } from '../ids.ts'
import { resolveDelegatedContext } from '../auth/session-context.ts'
import { query } from '../db/pool.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { recordActivity } from '../notification/activity.ts'
import { effectiveCaps, membersWith } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { latestOccurrence, nextOccurrence } from './repeat-rule.ts'
import { createRowFromTemplateIn } from './template.ts'
import { REPEAT_RULE_COLUMNS, ruleOfRow, type RepeatPauseReason, type RepeatRuleRow } from './template-repeat.ts'

/** 한 판에 고르는 반복의 수. */
export const TEMPLATE_REPEAT_BATCH = 50

/** 반복 하나의 결과 — 만들었다 · 건너뛰었다(휴지통 · 지운 워크스페이스) · 멈췄다 · 때가 아니다(다른 워커가 쥐었거나 이미 만들었다). */
export type RepeatStep = 'created' | 'skipped' | 'paused' | 'not_due'

export type RepeatDispatchOutcome = {
  readonly created: number
  readonly skipped: number
  readonly paused: number
  readonly failed: number
  /** 한 판을 다 채웠고 무언가 해냈다 — 곧바로 다음 판. 실패만 가득하면 거짓이다(같은 실패를 쉬지 않고 되풀이하지 않게). */
  readonly more: boolean
}

/**
 * 한 판 — 때가 된 반복을 차례로(`runTemplateRepeat`). 한 반복의 실패는 다른 반복을 막지 않는다(그 반복은 다음 판에 다시).
 *
 * @param now 이 판의 시각(검사가 정한다 · 워커는 지금) — 회차 판정은 모두 이것으로 한다
 * @param options.workspaces 이 워크스페이스들의 반복만 — 검사가 다른 검사의 반복을 돌리지 않게(워커는 주지 않는다)
 */
export async function runTemplateRepeats(
  now: Date,
  options: {
    readonly workspaces?: readonly string[]
    readonly batch?: number
    /** 시험 전용 — 반복 하나를 도는 함수를 바꿔 끼운다(던지는 회차를 흉내 낸다). 워커는 주지 않는다. */
    readonly run?: (repeatId: string, now: Date) => Promise<RepeatStep>
  } = {},
): Promise<RepeatDispatchOutcome> {
  const batch = options.batch ?? TEMPLATE_REPEAT_BATCH
  // 고르기만 한다(잠그지 않는다) — 잠금과 다시 묻기는 반복마다의 트랜잭션이 한다(⓪)
  const due = await query<{ id: string }>(
    `SELECT r.id
       FROM template_repeat r
       JOIN automation a ON a.id = r.id
       JOIN workspace w ON w.id = a.workspace_id
      WHERE r.paused_reason IS NULL AND r.next_run_at <= $1 AND w.deleted_at IS NULL
        AND ($3::uuid[] IS NULL OR a.workspace_id = ANY($3::uuid[]))
      ORDER BY r.next_run_at, r.id
      LIMIT $2`,
    [now, batch, options.workspaces ?? null],
  )
  const counts = { created: 0, skipped: 0, paused: 0, failed: 0 }
  for (const { id } of due) {
    try {
      const step = await (options.run ?? runTemplateRepeat)(id, now)
      if (step !== 'not_due') counts[step] += 1
    } catch (e) {
      counts.failed += 1
      const message = e instanceof Error ? e.message : String(e)
      // 회차의 트랜잭션은 롤백됐다 — 실패는 따로 센다(RP-3 · 물러남 · 다섯째면 멈춘다)
      try {
        const paused = await recordRepeatFailure(id, now)
        if (paused) counts.paused += 1
        console.error(`[repeat] 반복 ${id} 의 회차를 만들지 못했다(${paused ? '여러 번 연달아 실패해 멈췄다' : '물렸다 · 다시 시도한다'}): ${message}`)
      } catch (recordError) {
        console.error(`[repeat] 반복 ${id} 의 회차를 만들지 못했고 실패도 적지 못했다(다음 판에 다시): ${message} / ${recordError instanceof Error ? recordError.message : String(recordError)}`)
      }
    }
  }
  return { ...counts, more: due.length === batch && counts.failed < due.length }
}

type DueRow = RepeatRuleRow & { id: string; next_run_at: Date; workspace_id: string; template_id: string }

type Where = {
  data_source_id: string
  container_id: string
  is_template: boolean
  template_live: boolean
  source_live: boolean
  container_live: boolean
}

/** 반복 하나의 회차(머리말 ⓪ ~ ⑤) — 한 트랜잭션. 워커가 아닌 곳에서 부르지 않는다(검사는 "다시 가져간 워커" 를 이것으로 흉내 낸다). */
export async function runTemplateRepeat(repeatId: string, now: Date): Promise<RepeatStep> {
  return withTransaction(async (tx): Promise<RepeatStep> => {
    // ⓪ 잠그고 다시 묻는다 — 때가 아니면(이미 만들었다) 아무것도 하지 않는다
    const r = await tx.queryMaybe<DueRow>(
      `SELECT r.id, ${REPEAT_RULE_COLUMNS}, r.next_run_at, a.workspace_id, a.host_page_id AS template_id
         FROM template_repeat r
         JOIN automation a ON a.id = r.id
        WHERE r.id = $1 AND r.paused_reason IS NULL AND r.next_run_at <= $2
        FOR UPDATE OF r SKIP LOCKED`,
      [repeatId, now],
    )
    if (r === null) return 'not_due'
    const rule = ruleOfRow(r)
    // 이번에 만드는 회차 — 지금과 같거나 앞의 마지막 회차(놓친 것은 하나로 접힌다 ⑤) · 다음 회차 — 지금 뒤의 첫 회차
    const scheduledFor = latestOccurrence(rule, now) ?? r.next_run_at
    const next = nextOccurrence(rule, now)
    const skip = async (): Promise<RepeatStep> => {
      await tx.query(`UPDATE template_repeat SET next_run_at = $2, failure_count = 0, updated_at = now() WHERE id = $1`, [r.id, next])
      return 'skipped'
    }
    const pause = async (reason: RepeatPauseReason): Promise<RepeatStep> => {
      await pauseRepeat(tx, r.id, reason, now)
      return 'paused'
    }

    // ① 위임 — 정한 사람으로. 지운 워크스페이스는 고르기가 거르지만 그사이 지워졌으면 건너뛴다(되살리면 이어진다)
    const delegated = await resolveDelegatedContext(asWorkspaceId(r.workspace_id), r.id)
    if (!delegated.ok) return delegated.reason === 'creator_left' ? pause('creator_left') : skip()
    const ctx = delegated.context

    // ② 템플릿 · 표
    const where = await tx.queryMaybe<Where>(
      `SELECT p.data_source_id, ds.owner_database_id AS container_id, p.is_template,
              tb.lifecycle = 'live' AS template_live, ds.lifecycle = 'live' AS source_live, cb.lifecycle = 'live' AS container_live
         FROM block tb
         JOIN page p ON p.id = tb.id
         JOIN data_source ds ON ds.id = p.data_source_id
         JOIN block cb ON cb.id = ds.owner_database_id
        WHERE tb.id = $1 AND tb.workspace_id = $2`,
      [r.template_id, r.workspace_id],
    )
    if (where === null || !where.is_template) return pause('template_broken')
    if (!where.template_live || !where.source_live || !where.container_live) return skip()

    // ③ 정한 사람의 지금 권한 — 저장할 때의 권한을 쓰면 권한 상승 경로다
    if (!can(await effectiveCaps(tx, ctx, where.container_id), 'create_child')) return pause('no_permission')

    // ④ 만든다 — 거부되면 그 안의 쓰기를 되돌리고 멈춘다(③ 을 지난 뒤의 거부는 그새 바뀐 권한이거나 템플릿이 복제되지 않는다)
    await tx.query('SAVEPOINT template_repeat_run')
    const made = await createRowFromTemplateIn(tx, ctx, where.data_source_id, r.template_id, { origin: 'repeat', filledBy: 'automation' })
    if (!made.ok) {
      await tx.query('ROLLBACK TO SAVEPOINT template_repeat_run')
      return pause(made.reason === 'forbidden' || made.reason === 'not_found' ? 'no_permission' : 'template_broken')
    }
    await tx.query('RELEASE SAVEPOINT template_repeat_run')

    // ⑤ 같은 트랜잭션에서 다음 회차로 — 이 줄이 커밋되면 같은 회차를 다시 고르지 않는다(⓪)
    await tx.query(
      `UPDATE template_repeat SET last_run_at = $2, last_page_id = $3, next_run_at = $4, failure_count = 0, updated_at = now() WHERE id = $1`,
      [r.id, scheduledFor, made.value.row.id, next],
    )
    return 'created'
  })
}

/**
 * 반복을 멈춘다 — 까닭과 시각을 남기고 더 고르지 않는다(`ix_template_repeat_due` 는 멈춘 것을 담지 않는다). 다시 정하면(PUT) 풀린다.
 *
 * ★ RP-3 의 자리 — 여기서 정한 사람(떠났으면 표의 전체 권한자)에게 알린다. 멈춤이 생기는 길은 이 함수 하나다.
 */
async function pauseRepeat(tx: Tx, repeatId: string, reason: RepeatPauseReason, now: Date): Promise<void> {
  await pauseRepeatIn(tx, repeatId, reason, now)
}

/** 알림을 받는 사람의 상한 — 정한 사람이 떠난 표의 구조를 고칠 수 있는 사람이 수백 명이어도 인박스를 덮지 않는다(소유자 먼저). */
export const REPEAT_PAUSE_NOTIFY_MAX = 20

/**
 * 멈춘다 + 알린다(RP-3) — 한 트랜잭션. **멈춘 줄이 실제로 바뀌었을 때만** 알린다(`paused_reason IS NULL` 인 줄만 바꾸고 `RETURNING` 으로 안다) —
 * 이미 멈춘 반복을 다시 멈추려 해도(두 길이 겹쳐도) 알림은 한 번이다. 다시 정해서(PUT) 풀린 뒤 또 멈추면 새 멈춤이라 다시 알린다.
 *
 * 받는 사람(정본 [보강 RP-0] ⑪):
 *   · 정한 사람 — 지금도 이 워크스페이스의 활성 멤버이고 그 표를 **볼 수 있으면**(`membersWith … 'view'`)
 *   · 아니면(떠났다 · 표를 못 보게 됐다) 그 표의 템플릿을 고칠 수 있는 사람(`edit_structure` — 정하기 · 끄기와 같은 권한) 활성 멤버 최대 20명,
 *     소유자 · 멤버십 관리자 먼저. 판정은 판정과 같은 `membersWith`(같은 순수 함수)다 — 이 알림이 템플릿 이름을 말하므로 볼 수 없는 사람에게 가지 않는다.
 * 알림의 페이지는 표(데이터베이스)다 — 인박스가 읽을 때 한 번 더 본다. 시스템이 보내므로 활동의 행위자는 정한 사람이다.
 *
 * @returns 멈췄으면 true(이미 멈췄으면 false)
 */
export async function pauseRepeatIn(tx: Tx, repeatId: string, reason: RepeatPauseReason, now: Date): Promise<boolean> {
  const changed = await tx.queryMaybe<{ id: string }>(
    `UPDATE template_repeat SET paused_reason = $2, paused_at = $3, updated_at = now() WHERE id = $1 AND paused_reason IS NULL RETURNING id`,
    [repeatId, reason, now],
  )
  if (changed === null) return false

  const where = await tx.queryMaybe<{ workspace_id: string; created_by: string; template_id: string; container_id: string }>(
    `SELECT a.workspace_id, a.created_by, a.host_page_id AS template_id, ds.owner_database_id AS container_id
       FROM automation a
       JOIN page p ON p.id = a.host_page_id
       JOIN data_source ds ON ds.id = p.data_source_id
      WHERE a.id = $1`,
    [repeatId],
  )
  if (where === null) return true // 알릴 곳이 없다 — 멈춤은 남는다

  let recipients = [...((await membersWith(tx, where.workspace_id, [where.container_id], 'view', [where.created_by])).get(where.container_id) ?? [])]
  if (recipients.length === 0) {
    const editors = [...((await membersWith(tx, where.workspace_id, [where.container_id], 'edit_structure')).get(where.container_id) ?? [])]
    recipients = (
      await tx.query<{ user_id: string }>(
        `SELECT user_id FROM workspace_member
          WHERE workspace_id = $1 AND status = 'active' AND user_id = ANY($2::uuid[])
          ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'membership_admin' THEN 1 ELSE 2 END, user_id
          LIMIT $3`,
        [where.workspace_id, editors, REPEAT_PAUSE_NOTIFY_MAX],
      )
    ).map((r) => r.user_id)
  }
  if (recipients.length === 0) return true

  const activity = await recordActivity(
    tx,
    { workspaceId: asWorkspaceId(where.workspace_id), userId: where.created_by },
    { pageId: where.container_id, type: 'template_repeat.paused', payload: { template_id: where.template_id, reason } },
  )
  const groupKey = `template_repeat_paused:${repeatId}:${now.getTime()}`
  for (const userId of recipients) {
    await tx.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'template_repeat_paused', $6, $7)`,
      [randomUUID(), userId, where.workspace_id, where.container_id, activity.id, groupKey, now],
    )
  }
  return true
}

/** 잇단 실패의 상한 — 이만큼 연달아 던지면 멈춘다(`failing`). */
export const REPEAT_FAILURE_LIMIT = 5

/** 실패 뒤의 물러남(분) — 첫 실패 뒤 1분 · 5분 · 30분 · 2시간 · (다섯째 실패는 멈춘다). 되풀이 실패가 DB · 로그를 1분마다 두들기지 않게. */
export const REPEAT_BACKOFF_MINUTES = [1, 5, 30, 120] as const

/**
 * 한 회차가 예기치 않게 던졌다(RP-3) — 회차의 트랜잭션은 이미 롤백됐으므로 **따로 짧은 트랜잭션**에서 센다(실패가 사라지지 않게).
 * 줄을 잠그고 아직 멈추지 않았으면: 실패 수를 올리고 · 다섯째면 `failing` 으로 멈추고(알림 포함) · 아니면 다음 시도를 물린다(`next_run_at` 을 뒤로 —
 * 회차 자체는 `latestOccurrence` 가 규칙에서 다시 구하므로 밀려도 놓치지 않는다). 그새 멈췄거나 지워졌으면 아무것도 하지 않는다.
 *
 * @returns 이 실패로 멈췄는가
 */
export async function recordRepeatFailure(repeatId: string, now: Date): Promise<boolean> {
  return withTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ failure_count: number }>(
      `UPDATE template_repeat SET failure_count = failure_count + 1, updated_at = now()
        WHERE id = $1 AND paused_reason IS NULL RETURNING failure_count`,
      [repeatId],
    )
    if (row === null) return false
    if (row.failure_count >= REPEAT_FAILURE_LIMIT) return pauseRepeatIn(tx, repeatId, 'failing', now)
    const minutes = REPEAT_BACKOFF_MINUTES[Math.min(row.failure_count, REPEAT_BACKOFF_MINUTES.length) - 1]!
    await tx.query(`UPDATE template_repeat SET next_run_at = GREATEST(next_run_at, $2) WHERE id = $1`, [repeatId, new Date(now.getTime() + minutes * 60_000)])
    return false
  })
}
