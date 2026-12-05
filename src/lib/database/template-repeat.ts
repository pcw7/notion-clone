/**
 * 반복 템플릿 — 정하기 · 읽기 · 끄기 (65번 트랙 RP-1 · F-08-04)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] · 마이그레이션 0175
 *       08-templates-automation.md F-08-04
 *
 * 노션: 템플릿 `•••` → Repeat → 빈도 · 간격 · 시작 날짜 · 시각. 지정한 때에 그 템플릿으로 행이 하나 생긴다. 규칙의 모양과 회차 계산은
 * `repeat-rule.ts`(순수), 회차마다 행을 만드는 것은 `template-repeat-run.ts`(공용 워커)다. 이 파일은 사람이 부르는 세 명령이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 누구로 도는가 — 셋째 발급자를 만들지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 회차는 세션 없는 워커가 만든다. 그 행의 만든 사람 · 권한은 **반복을 정한 사람**이다 — DB automation(만든 사람) · AI 자동 채우기(켠 사람 ·
 * AF-2)와 같다. 위임 컨텍스트의 발급자는 `resolveDelegatedContext(workspaceId, automationId)` 하나뿐이고(A9 · CLAUDE.md), 그 함수는
 * `automation` 행을 닻으로 묻는다. 그래서 반복마다 **닻**(`automation` kind `template_repeat` · 주인은 템플릿 행 · created_by = 정한 사람)을 하나
 * 두고, 규칙 · 회차는 같은 id 의 `template_repeat` 에 둔다(AF-2 가 속성의 설정과 닻을 나눈 것과 같다). 발급자의 입력을 반복 id 로 넓히는 길도
 * 있었지만, 그러면 발급자에 두 번째 질의 모양이 생기고 `ctx.delegation.automationId` 를 읽는 모든 곳이 새 열쇠를 알아야 한다 — 닻을 쓰면 발급자는
 * 한 줄도 바뀌지 않는다(`delegation.kind = 'template_repeat'` 가 위임의 종류를 말한다 — AI 게이트는 이 종류에 AI 를 열지 않는다).
 *
 * **다시 정하면 정한 사람이 바뀐다**(AF-2 의 "다시 저장하는 것이 내 이름으로 다시 켜기" 와 같다) — 멈춘 까닭도 지운다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한 — 템플릿 목록을 바꾸는 사람이 정한다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   읽기          그 표를 볼 수 있다(`view` — 템플릿 목록과 같다 · 화면의 🔁 와 "매주 월요일 오전 9:00 · 다음: …")
 *   정하기 · 끄기  `edit_structure`(템플릿 만들기 · 버리기와 같다 — 모두의 표에 행이 저절로 생기게 하는 일이다) · 정하기는 **행을 만들 수
 *                 있어야**(`create_child` — 회차가 하는 일이다 · 레벨은 전순서가 아니므로 따로 묻는다)
 *   로그인 세션만  정하기 · 끄기는 개인 토큰 · 위임으로 부를 수 없다(`isLoginSession` — 사람이 없는 동안 그 사람으로 도는 일을 사람 없는
 *                 경로가 걸지 않게). 공개 API 에 이 길은 없다.
 *
 * 게스트를 따로 막지 않는다 — 게스트가 그 표의 구조를 고칠 수 있다면(전체 권한을 받았다) 템플릿도 만든다. 레벨이 정하는 일에 역할 축을 하나 더
 * 두지 않는다. 떠나면 멈춘다(`creator_left`).
 *
 * 요금제 문은 없다(노션 문서에 없다). 워크스페이스마다 반복 200개 — 워커의 한 판을 묶는 상한이다(템플릿은 표마다 100개).
 */

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { readTimeZoneSettingFor } from '../settings/locale-read.ts'
import { isKnownTimeZone } from '../settings/time-zone.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isUuid } from '../ids.ts'
import { isRowFailure, openDataSource } from './row.ts'
import {
  localOf,
  minutesOfTime,
  nextOccurrence,
  parseRepeatRule,
  REPEAT_WORKSPACE_MAX,
  timeOfMinutes,
  upcomingOccurrences,
  type RepeatFrequency,
  type RepeatRule,
} from './repeat-rule.ts'
import type { TemplateFailure, TemplateResult } from './template.ts'

/** 워크스페이스마다 반복의 수(머리말) — 멈춘 것도 센다(지우면 자리가 난다). 값은 순수 모듈에 있다(화면의 409 문구가 함께 읽는다). */
export const MAX_REPEATS_PER_WORKSPACE = REPEAT_WORKSPACE_MAX

/** 화면이 보여 줄 다음 회차의 수(RP-2 — "다음: …"). */
export const REPEAT_UPCOMING = 3

/** 멈춘 까닭 — 0175 · 0176 의 CHECK 과 같다. 다시 정하면 풀린다. */
export type RepeatPauseReason = 'creator_left' | 'no_permission' | 'template_broken' | 'failing'

export type RepeatOccurrence = { readonly at: Date; readonly date: string; readonly time: string }

/**
 * 템플릿 목록에 실리는 반복 — 규칙과 멈춘 까닭만(RP-2). `New ▾` · 템플릿 패널이 🔁 와 "매주 월요일 오전 9:00" · 멈춤을 그린다. 템플릿마다
 * GET 을 한 번씩 부르면 목록을 열 때 요청이 템플릿 수만큼(최대 100) 생긴다 — 목록의 한 질의에 붙인다. 다음 회차 · 정한 사람은 그 템플릿을
 * 고치러 들어갈 때의 GET 이 준다.
 */
export type TemplateRepeatBrief = { readonly rule: RepeatRule; readonly pausedReason: RepeatPauseReason | null }

export type TemplateRepeatView = {
  readonly templateId: string
  readonly rule: RepeatRule
  /** 다음 회차(UTC). 멈춘 동안은 낡을 수 있다 — 화면은 `upcoming` 을 그린다. */
  readonly nextRunAt: Date
  /** 마지막으로 페이지를 만든 회차와 그 페이지(지워졌으면 null). */
  readonly lastRunAt: Date | null
  readonly lastPageId: string | null
  readonly pausedReason: RepeatPauseReason | null
  readonly pausedAt: Date | null
  /** 정한 사람 — 회차가 이 사람으로 만들어진다(지워진 사람이면 이름이 빈다). */
  readonly setBy: { readonly id: string; readonly name: string }
  /** 다음 회차 셋 — 정한 시간대의 날과 시각을 함께(멈췄으면 지금 뒤로 센다). */
  readonly upcoming: readonly RepeatOccurrence[]
}

const fail = (reason: TemplateFailure): TemplateResult<never> => ({ ok: false, reason }) as const

/** 저장된 줄 — 시작일은 글로 읽는다(`date` 를 JS Date 로 받으면 서버의 시간대가 날을 옮긴다). */
export type RepeatRuleRow = {
  frequency: RepeatFrequency
  every_n: number
  start_date: string
  time_of_day: number
  time_zone: string
}

/** 저장 모양 → 규칙. */
export function ruleOfRow(row: RepeatRuleRow): RepeatRule {
  return {
    frequency: row.frequency,
    interval: row.every_n,
    startDate: row.start_date,
    time: timeOfMinutes(row.time_of_day),
    timeZone: row.time_zone,
  }
}

export const REPEAT_RULE_COLUMNS = `r.frequency, r.every_n, r.start_date::text AS start_date, r.time_of_day, r.time_zone`

type Opened = { readonly dataSourceId: string; readonly containerId: string }

/**
 * 이 워크스페이스의 **살아 있는 템플릿**과 그 표의 문. 휴지통의 템플릿은 없는 것과 같다(되살리면 반복도 돌아온다 — 줄은 지우지 않는다).
 * 표의 문은 템플릿 명령과 같은 `openDataSource` 다(못 보면 not_found · 보지만 못 고치면 forbidden · 잠긴 표의 구조는 locked).
 */
async function openTemplate(
  tx: Tx,
  ctx: SessionContext,
  templateId: string,
  need: 'view' | 'edit_structure',
): Promise<Opened | TemplateResult<never>> {
  if (!isUuid(templateId)) return fail('not_found')
  const row = await tx.queryMaybe<{ data_source_id: string }>(
    `SELECT p.data_source_id
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND p.is_template`,
    [templateId, ctx.workspaceId],
  )
  if (row === null) return fail('not_found')
  const gate = await openDataSource(tx, ctx, row.data_source_id, need)
  if (isRowFailure(gate)) {
    const reason = gate.ok ? 'invalid_value' : gate.reason
    return fail(reason === 'not_found' || reason === 'forbidden' || reason === 'locked' ? reason : 'invalid_value')
  }
  return { dataSourceId: row.data_source_id, containerId: gate.containerId }
}

const isFailure = (v: Opened | TemplateResult<never>): v is TemplateResult<never> => 'ok' in v

/** 그 템플릿의 반복 — 없으면 null. */
async function readView(tx: Tx, templateId: string, now: Date): Promise<TemplateRepeatView | null> {
  const row = await tx.queryMaybe<
    RepeatRuleRow & {
      next_run_at: Date
      last_run_at: Date | null
      last_page_id: string | null
      paused_reason: RepeatPauseReason | null
      paused_at: Date | null
      created_by: string
      name: string | null
      deleted: boolean | null
    }
  >(
    `SELECT ${REPEAT_RULE_COLUMNS}, r.next_run_at, r.last_run_at, r.last_page_id, r.paused_reason, r.paused_at,
            a.created_by, u.name, u.deleted_at IS NOT NULL AS deleted
       FROM automation a
       JOIN template_repeat r ON r.id = a.id
       LEFT JOIN "user" u ON u.id = a.created_by
      WHERE a.kind = 'template_repeat' AND a.host_page_id = $1`,
    [templateId],
  )
  if (row === null) return null
  const rule = ruleOfRow(row)
  // 멈추지 않았으면 다음 회차부터(때가 지났는데 워커가 아직이면 그것이 첫째) · 멈췄으면 지금 뒤로
  const from = row.paused_reason === null ? Math.min(now.getTime(), row.next_run_at.getTime() - 1) : now.getTime()
  return {
    templateId,
    rule,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastPageId: row.last_page_id,
    pausedReason: row.paused_reason,
    pausedAt: row.paused_at,
    setBy: { id: row.created_by, name: row.deleted === true ? '' : (row.name ?? '') },
    upcoming: upcomingOccurrences(rule, new Date(from), REPEAT_UPCOMING).map((at) => ({ at, ...localOf(at, rule.timeZone) })),
  }
}

/** 템플릿의 반복을 읽는다 — 표를 볼 수 있으면(템플릿 목록과 같다). 없으면 `value: null`. */
export async function getTemplateRepeat(
  ctx: SessionContext,
  templateId: string,
  now: Date = new Date(),
): Promise<TemplateResult<TemplateRepeatView | null>> {
  return withReadTransaction(async (tx) => {
    const opened = await openTemplate(tx, ctx, templateId, 'view')
    if (isFailure(opened)) return opened
    return { ok: true, value: await readView(tx, templateId, now) } as const
  })
}

async function withDefaultTimeZone(tx: Tx, ctx: SessionContext, raw: unknown): Promise<unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || (raw as { timeZone?: unknown }).timeZone !== undefined) return raw
  const setting = await readTimeZoneSettingFor(tx, ctx.userId)
  return isKnownTimeZone(setting) ? { ...raw, timeZone: setting } : raw
}

/**
 * 반복을 정한다(있으면 바꾼다). 받은 규칙은 엄격히 본다(`parseRepeatRule` — 틀리면 invalid_value). 다음 회차는 **지금 뒤의** 첫 회차다 —
 * 시작일이 지났어도 지난 회차를 만들지 않는다. 정한 사람이 이 사람으로 바뀌고 멈춘 까닭이 지워진다. 마지막 회차(`last_run_at`)는 남는다 —
 * 다음 회차는 그것보다 늘 뒤다(0175 `ck_template_repeat_last` · 시계가 조금 어긋난 서버끼리도).
 */
export async function setTemplateRepeat(
  ctx: SessionContext,
  templateId: string,
  raw: unknown,
  now: Date = new Date(),
  hooks: { readonly afterCount?: () => Promise<void> } = {},
): Promise<TemplateResult<TemplateRepeatView>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  return withCommandTransaction(async (tx) => {
    // 문을 먼저 — 못 보는 사람에게 규칙의 틀린 곳을 알려 주지 않는다
    const opened = await openTemplate(tx, ctx, templateId, 'edit_structure')
    if (isFailure(opened)) return opened
    if (!can(await effectiveCaps(tx, ctx, opened.containerId), 'create_child')) return fail('forbidden')
    // 시간대를 안 보냈으면 이 사람의 시간대 설정(LR-1 · 정본 [보강 LR-1] ⑤ — 보낸 값은 그대로) — `auto` 면 규칙이 틀린 것이다
    const rule = parseRepeatRule(await withDefaultTimeZone(tx, ctx, raw))
    if (rule === null) return fail('invalid_value')

    // 상한 — 세기 전에 워크스페이스마다 줄을 세운다(RP-3). 잠그지 않으면 199개에서 둘이 함께 세고 함께 넣어 201개가 된다(커밋 전의 줄은
    // 서로 안 보인다). 잠금은 트랜잭션이 끝날 때 풀리고, 기다린 쪽은 앞 쪽이 커밋한 줄을 보고 센다(READ COMMITTED).
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('template-repeat-cap:' || $1, 0))`, [ctx.workspaceId])
    const others = await tx.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM automation WHERE workspace_id = $1 AND kind = 'template_repeat' AND host_page_id <> $2`,
      [ctx.workspaceId, templateId],
    )
    if (others.n >= MAX_REPEATS_PER_WORKSPACE) return fail('too_many')
    await hooks.afterCount?.() // 시험 전용 — 센 뒤 · 넣기 전에 붙든다(상한 잠금이 없으면 둘이 함께 여기에 선다)

    // 닻 — 템플릿마다 하나 · 다시 정하면 정한 사람이 이 사람이다
    const anchor = await tx.queryOne<{ id: string }>(
      `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by)
       VALUES (gen_random_uuid(), $1, 'template_repeat', $2, $3)
       ON CONFLICT (host_page_id) WHERE kind = 'template_repeat'
       DO UPDATE SET created_by = EXCLUDED.created_by, updated_at = now()
       RETURNING id`,
      [ctx.workspaceId, templateId, ctx.userId],
    )
    // 워커가 이 줄을 쥐고 있으면 끝날 때까지 기다린다 — 그 회차는 옛 규칙으로 끝나고, 다음 회차는 새 규칙으로 센다
    const prior = await tx.queryMaybe<{ last_run_at: Date | null }>(`SELECT last_run_at FROM template_repeat WHERE id = $1 FOR UPDATE`, [anchor.id])
    const from = prior?.last_run_at != null && prior.last_run_at > now ? prior.last_run_at : now
    await tx.query(
      `INSERT INTO template_repeat (id, frequency, every_n, start_date, time_of_day, time_zone, next_run_at)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE
         SET frequency = EXCLUDED.frequency, every_n = EXCLUDED.every_n, start_date = EXCLUDED.start_date,
             time_of_day = EXCLUDED.time_of_day, time_zone = EXCLUDED.time_zone, next_run_at = EXCLUDED.next_run_at,
             paused_reason = NULL, paused_at = NULL, failure_count = 0, updated_at = now()`,
      [anchor.id, rule.frequency, rule.interval, rule.startDate, minutesOfTime(rule.time), rule.timeZone, nextOccurrence(rule, from)],
    )
    const view = await readView(tx, templateId, now)
    if (view === null) throw new Error('방금 정한 반복을 읽지 못했다')
    return { ok: true, value: view } as const
  })
}

/**
 * 반복을 끈다 — 닻을 지우면 규칙 · 회차가 함께 지워진다(0175 의 CASCADE). 없어도 성공이다(두 사람이 함께 끈 경우 · 화면이 낡은 경우).
 * 이미 만든 페이지는 그대로다(템플릿과 링크되지 않는다 — 08 F-08-02).
 */
export async function deleteTemplateRepeat(ctx: SessionContext, templateId: string): Promise<TemplateResult<null>> {
  if (!isLoginSession(ctx)) return fail('forbidden')
  return withCommandTransaction(async (tx) => {
    const opened = await openTemplate(tx, ctx, templateId, 'edit_structure')
    if (isFailure(opened)) return opened
    await tx.query(`DELETE FROM automation WHERE kind = 'template_repeat' AND host_page_id = $1`, [templateId])
    return { ok: true, value: null } as const
  })
}
