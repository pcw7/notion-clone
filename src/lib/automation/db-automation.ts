/**
 * DB automation — 정의 · 화면이 읽는 것 (자동화 5b-1 · 5b-3a · F-08-09)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] DB automation — 정의 · 실행 주체 ② ③ ④ · 화면 ① ⓐ ⓓ · 마이그레이션 0079
 *
 * 데이터베이스(data_source)에서 일이 생기면 액션을 실행하는 규칙이다. 이 파일은 **정의**와 화면이 읽는 배지 · 실행 기록을 다룬다 — 일을
 * 받아 실행하는 것은 `trigger-route.ts` · `dispatch.ts`(5b-2).
 *
 *   - 문 — 그 데이터베이스의 **전체 권한**(`manage_perm`). 볼 수 없으면 `not_found`, 볼 수 있지만 전체 권한이 없으면 `forbidden`. 읽기도
 *     같다 — 액션이 남의 권한(만든 사람)으로 돌고 바깥으로 나갈 수 있다(5c).
 *   - 만든 사람(`created_by`)이 실행 주체다(정본 ①) — 고쳐도 바뀌지 않는다.
 *   - 트리거 — `page_added`(조건 없음) · `property_edited`(그 표의 셀 속성 · 조건은 보기의 필터와 같은 잎 하나 — `validateFilter` — 또는
 *     `{ or: [잎 2~10개] }`(DA-1)). 1~5개. 모드 `any`(하나라도) · `all`(모두 — 같은 묶음 안 · 하나면 같다).
 *     `manual_click` 은 받지 않는다(`unsupported_trigger`).
 *   - 시각 트리거(`schedule` · AE-1) — 규칙은 반복 템플릿의 다섯 칸(`repeat-rule.ts`). 자동화에 혼자다(`schedule_alone` · 모드는 `any`).
 *     `next_run_at` 은 만들 때 · 규칙을 고칠 때 · 다시 켤 때 **지금 뒤**로 센다. 트리거된 행이 없어 행을 고치거나 읽는 액션은 거절한다
 *     (`needs_row` · `row-need.ts`). 워크스페이스마다 켜진 것 200개. 실행은 `schedule.ts`.
 *   - 액션 — 버튼과 같은 등록부 · 같은 저장 검사(`action-check.ts` — `edit_property` 는 트리거된 행).
 *   - 표마다 50개 — data_source 행을 잠그고 센다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isRowFailure, openDataSource } from '../database/row.ts'
import { isAutomationTriggerType } from '../database/property-types.ts'
import { validateFilter, type FilterLeaf } from '../database/filter.ts'
import { normalizeTimeZone } from '../settings/time-zone.ts'
import { isUuid } from '../ids.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { loadRelationLabels } from '../database/relation.ts'
import { AUTOMATION_RUN_CAP } from '../notification/retention.ts'
import { newSigningKey } from '../notification/webhook-signing.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { sealWebhookSecret } from '../net/url-seal.ts'
import { nextOccurrence, parseRepeatRule, REPEAT_WORKSPACE_MAX, type RepeatRule } from '../database/repeat-rule.ts'
import { actionNeedsRow } from './row-need.ts'
import { parseActions, type ActionInput, type ActionProblem } from './actions.ts'
import {
  conditionLeaves,
  isOrCondition,
  isTriggerMode,
  MAX_OR_LEAVES,
  MIN_OR_LEAVES,
  type TriggerCondition,
  type TriggerMode,
} from './trigger-judge.ts'
import type { Step } from './engine.ts'
import { checkActions, readActions, readPublicActions, writeActions, type ActionSchemaProblem, type PublicAction, type SchemaGate } from './action-check.ts'

export const MAX_DB_AUTOMATIONS = 50
export const MAX_TRIGGERS = 5
export const MAX_AUTOMATION_NAME = 100
/** 워크스페이스마다 켜진 시각 트리거 — 반복 템플릿과 같은 수이고 따로 센다(AE-1). */
export const MAX_SCHEDULES_PER_WORKSPACE = REPEAT_WORKSPACE_MAX

export type TriggerInput =
  | { readonly type: 'page_added' }
  | { readonly type: 'property_edited'; readonly propertyId: string; readonly condition: TriggerCondition | null }
  | { readonly type: 'schedule'; readonly rule: RepeatRule }

/** 읽은 트리거 — 시각 트리거는 다음 회차를 함께 준다. */
export type DbTrigger =
  | Exclude<TriggerInput, { readonly type: 'schedule' }>
  | { readonly type: 'schedule'; readonly rule: RepeatRule; readonly nextRunAt: Date }

export type TriggerProblem =
  | 'invalid'
  | 'unsupported_trigger'
  | 'no_triggers'
  | 'too_many_triggers'
  | 'unknown_property'
  | 'invalid_condition'
  | 'invalid_schedule'
  | 'schedule_alone'
  /** 워크스페이스의 켜진 시각 트리거가 가득 찼다(`too_many` 와 함께). */
  | 'schedule_limit'

/** 꺼진 까닭 — `webhook_failed` 는 배달이 네 번 실패해 멈춘 것(5c-2 · 정본 [보강] 자동화 엔진 ⑬). */
export type DisabledReason = 'creator_left' | 'trigger_broken' | 'failures' | 'webhook_failed'

export type DbAutomation = {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  /** 꺼진 까닭 — 사람이 껐으면 null(정본 0079 ②). */
  readonly disabledReason: DisabledReason | null
  /** 실행 주체(정본 ①). 탈퇴했으면 이름이 빈 글이다. */
  readonly createdBy: { readonly id: string; readonly name: string }
  readonly triggers: readonly DbTrigger[]
  /** 트리거 모드(DA-1) — `any` 하나라도 · `all` 모두(같은 묶음 안). 트리거가 하나면 같다. */
  readonly triggerMode: TriggerMode
  /** 화면 · API 에 주는 모양(`send_webhook` 의 URL · 헤더 값은 없다 — 정본 [보강] 자동화 엔진 ⑫). */
  readonly actions: readonly PublicAction[]
  readonly updatedAt: Date
}

export type DbAutomationFailure = 'not_found' | 'forbidden' | 'invalid_name' | 'invalid_trigger' | 'invalid_action' | 'invalid_body' | 'too_many'

export type DbAutomationResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly reason: DbAutomationFailure
      readonly problem?: TriggerProblem | ActionProblem | ActionSchemaProblem
      readonly index?: number
    }

const fail = (reason: DbAutomationFailure, problem?: TriggerProblem | ActionProblem | ActionSchemaProblem, index?: number) =>
  ({ ok: false, reason, ...(problem === undefined ? {} : { problem }), ...(index === undefined ? {} : { index }) }) as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 조건의 잎 하나 — 그 트리거의 속성 · 연산자는 글. 아니면 null. */
function parseLeaf(raw: unknown, propertyId: string): FilterLeaf | null {
  if (!isRecord(raw) || raw.property_id !== propertyId || typeof raw.operator !== 'string') return null
  return { property_id: propertyId, operator: raw.operator, ...('value' in raw ? { value: raw.value } : {}) }
}

/** 조건의 모양 — 잎 하나 또는 `{ or: [잎 2~10개] }`(DA-1). 모든 잎이 그 트리거의 속성이다. */
function parseCondition(raw: unknown, propertyId: string): TriggerCondition | null | 'invalid' {
  if (raw === null) return null
  if (isRecord(raw) && 'or' in raw) {
    const list = raw.or
    if (!Array.isArray(list) || list.length < MIN_OR_LEAVES || list.length > MAX_OR_LEAVES) return 'invalid'
    const leaves: FilterLeaf[] = []
    for (const item of list) {
      const leaf = parseLeaf(item, propertyId)
      if (leaf === null) return 'invalid'
      leaves.push(leaf)
    }
    return { or: leaves }
  }
  return parseLeaf(raw, propertyId) ?? 'invalid'
}

/** 트리거 모드 — 없으면 `any`(기존 클라이언트 그대로). 틀리면 null. */
export function parseTriggerMode(raw: unknown): TriggerMode | null {
  if (raw === undefined || raw === null) return 'any'
  return isTriggerMode(raw) ? raw : null
}

/** 트리거의 모양 — 속성 · 조건이 그 표에 맞는지는 보지 않는다(`checkTriggers`). */
export function parseTriggers(
  raw: unknown,
): { readonly ok: true; readonly triggers: readonly TriggerInput[] } | { readonly ok: false; readonly problem: TriggerProblem; readonly index?: number } {
  if (!Array.isArray(raw)) return { ok: false, problem: 'invalid' }
  if (raw.length === 0) return { ok: false, problem: 'no_triggers' }
  if (raw.length > MAX_TRIGGERS) return { ok: false, problem: 'too_many_triggers' }
  const triggers: TriggerInput[] = []
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item) || typeof item.type !== 'string') return { ok: false, problem: 'invalid', index }
    if (item.type === 'page_added') {
      triggers.push({ type: 'page_added' })
      continue
    }
    if (item.type === 'manual_click') return { ok: false, problem: 'unsupported_trigger', index }
    if (item.type === 'schedule') {
      // 혼자만(AE-1) — 섞고 싶으면 자동화를 둘 만든다
      if (raw.length > 1) return { ok: false, problem: 'schedule_alone', index }
      const rule = parseRepeatRule(item.rule)
      if (rule === null) return { ok: false, problem: 'invalid_schedule', index }
      triggers.push({ type: 'schedule', rule })
      continue
    }
    if (item.type !== 'property_edited' || typeof item.propertyId !== 'string') return { ok: false, problem: 'invalid', index }
    const condition = parseCondition(item.condition ?? null, item.propertyId)
    if (condition === 'invalid') return { ok: false, problem: 'invalid_condition', index }
    triggers.push({ type: 'property_edited', propertyId: item.propertyId, condition })
  }
  return { ok: true, triggers }
}

/**
 * 조건 값의 모양 — 그 타입의 값인가. `validateFilter` 는 연산자와 값의 유무만 본다(값의 모양은 질의할 때 맞춘다) — 트리거는 사람이 보지 않는
 * 워커가 판정하므로 숫자 칸에 글이 들어가면 그때 질의가 깨진다. 저장할 때 막는다.
 */
function conditionValueOk(type: string, value: unknown): boolean {
  if (value === undefined) return true // 값이 없는 연산자(is_empty …) — 있어야 하는지는 validateFilter 가 본다
  switch (type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'checkbox':
      return typeof value === 'boolean'
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
    default:
      return typeof value === 'string'
  }
}

/** or 의 잎들이 "여러 옵션 중 하나" 인가 — select · status · 모두 `equals` · 값은 서로 다른 옵션 id(글). */
function isOptionChoice(type: string, leaves: readonly FilterLeaf[]): boolean {
  if (type !== 'select' && type !== 'status') return false
  const values = new Set<string>()
  for (const leaf of leaves) {
    if (leaf.operator !== 'equals' || typeof leaf.value !== 'string' || leaf.value === '' || values.has(leaf.value)) return false
    values.add(leaf.value)
  }
  return true
}

/** 트리거를 그 표의 스키마에 대어 본다 —살아 있는 셀 속성 · 조건은 보기의 필터와 같은 검사 + 값의 모양. 맞으면 null. */
function checkTriggers(gate: SchemaGate, triggers: readonly TriggerInput[]): { readonly problem: TriggerProblem; readonly index: number } | null {
  const types = new Map([...gate.properties].map(([id, meta]) => [id, meta.type]))
  for (const [index, trigger] of triggers.entries()) {
    if (trigger.type !== 'property_edited') continue
    const meta = gate.properties.get(trigger.propertyId)
    if (meta === undefined || !isAutomationTriggerType(meta.type)) return { problem: 'unknown_property', index }
    // relation(DA-2)은 조건이 없다 — 연결이 바뀌면 깨어난다. 조건을 주면 거부
    if (meta.type === 'relation') {
      if (trigger.condition !== null) return { problem: 'invalid_condition', index }
      continue
    }
    // 상대 날짜(R-1)도 받는다(A-1) — 워커가 저장한 사람의 시간대(`automation.time_zone`)로 오늘을 편다
    // 잎마다 같은 검사(DA-1 — or 의 잎도)
    if (trigger.condition !== null) {
      for (const leaf of conditionLeaves(trigger.condition)) {
        if (validateFilter(leaf, types).length > 0 || !conditionValueOk(meta.type, leaf.value)) return { problem: 'invalid_condition', index }
      }
      // or 는 "여러 옵션 중 하나" 만 — select · status 의 `equals` · 서로 다른 옵션. 편집기가 펼 수 있는 모양만 받는다
      // (아니면 고치기를 열어 저장하는 순간 연산자 · 값이 바뀐다 — §3.3-850 의 왕복)
      if (isOrCondition(trigger.condition) && !isOptionChoice(meta.type, trigger.condition.or)) return { problem: 'invalid_condition', index }
    }
  }
  return null
}

/** 문 — 살아 있는 표 · 볼 수 있음 · 전체 권한. 표의 스키마를 함께 준다. */
async function gate(tx: Tx, ctx: SessionContext, dataSourceId: string, lock: boolean): Promise<SchemaGate | DbAutomationFailure> {
  if (!isUuid(dataSourceId)) return 'not_found'
  const opened = await openDataSource(tx, ctx, dataSourceId, 'view')
  if (isRowFailure(opened)) return 'not_found'
  if (!can(await effectiveCaps(tx, ctx, opened.containerId), 'manage_perm')) return 'forbidden'
  // 상한을 세는 줄을 세운다(만들기)
  if (lock) await tx.query(`SELECT 1 FROM data_source WHERE id = $1 FOR UPDATE`, [dataSourceId])
  return opened
}

type Row = {
  id: string
  name: string
  enabled: boolean
  disabled_reason: DisabledReason | null
  trigger_mode: string
  created_by: string
  creator_name: string | null
  creator_deleted: boolean | null
  updated_at: Date
}

async function readAutomations(tx: Tx, dataSourceId: string, only: string | null): Promise<DbAutomation[]> {
  const rows = await tx.query<Row>(
    `SELECT a.id, a.name, a.enabled, a.disabled_reason, a.trigger_mode, a.created_by, a.updated_at,
            u.name AS creator_name, u.deleted_at IS NOT NULL AS creator_deleted
       FROM automation a
       LEFT JOIN "user" u ON u.id = a.created_by
      WHERE a.host_data_source_id = $1 AND a.kind = 'db_automation' AND ($2::uuid IS NULL OR a.id = $2::uuid)
      ORDER BY a.created_at, a.id`,
    [dataSourceId, only],
  )
  const out: DbAutomation[] = []
  for (const r of rows) {
    const triggers = await tx.query<{ type: string; property_id: string | null; condition: TriggerCondition | null; schedule: RepeatRule | null; next_run_at: Date | null }>(
      `SELECT type, property_id, condition, schedule, next_run_at FROM automation_trigger WHERE automation_id = $1 ORDER BY type, property_id, id`,
      [r.id],
    )
    out.push({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      disabledReason: r.disabled_reason,
      createdBy: { id: r.created_by, name: r.creator_deleted ? '' : (r.creator_name ?? '') },
      triggerMode: isTriggerMode(r.trigger_mode) ? r.trigger_mode : 'any',
      triggers: triggers.flatMap((t): DbTrigger[] =>
        t.type === 'page_added'
          ? [{ type: 'page_added' }]
          : t.type === 'property_edited' && t.property_id !== null
            ? [{ type: 'property_edited', propertyId: t.property_id, condition: t.condition }]
            : t.type === 'schedule' && t.schedule !== null && t.next_run_at !== null
              ? [{ type: 'schedule', rule: t.schedule, nextRunAt: t.next_run_at }]
              : [],
      ),
      actions: await readPublicActions(tx, r.id, dataSourceId),
      updatedAt: r.updated_at,
    })
  }
  return out
}

type StoredSchedule = { id: string; schedule: RepeatRule; next_run_at: Date; last_run_at: Date | null }

const readSchedule = (tx: Tx, automationId: string): Promise<StoredSchedule | null> =>
  tx.queryMaybe<StoredSchedule>(
    `SELECT id, schedule, next_run_at, last_run_at FROM automation_trigger WHERE automation_id = $1 AND type = 'schedule'`,
    [automationId],
  )

const sameRule = (a: RepeatRule, b: RepeatRule): boolean =>
  a.frequency === b.frequency && a.interval === b.interval && a.startDate === b.startDate && a.time === b.time && a.timeZone === b.timeZone

/** 다음 회차 — 지금 뒤 · 마지막 회차보다 뒤(`ck_automation_trigger_last_run`). 지난 회차는 돌지 않는다. */
const nextRunOf = (rule: RepeatRule, now: Date, lastRunAt: Date | null): Date =>
  nextOccurrence(rule, lastRunAt !== null && lastRunAt > now ? lastRunAt : now)

/**
 * 트리거를 통째로 바꿔 쓴다. 시각 트리거는 있던 줄의 id · 마지막 회차를 잇고, 규칙이 같고 `keepNext` 면 다음 회차도 그대로다(이름만 고쳐 저장해도
 * 워커가 아직 집지 않은 지금 회차를 잃지 않게).
 */
async function writeTriggers(tx: Tx, automationId: string, triggers: readonly TriggerInput[], now: Date, keepNext: boolean): Promise<void> {
  const prior = await readSchedule(tx, automationId)
  await tx.query(`DELETE FROM automation_trigger WHERE automation_id = $1`, [automationId])
  for (const trigger of triggers) {
    if (trigger.type === 'schedule') {
      const next = prior !== null && keepNext && sameRule(prior.schedule, trigger.rule) ? prior.next_run_at : nextRunOf(trigger.rule, now, prior?.last_run_at ?? null)
      await tx.query(
        `INSERT INTO automation_trigger (id, automation_id, type, schedule, next_run_at, last_run_at) VALUES ($1, $2, 'schedule', $3::jsonb, $4, $5)`,
        [prior?.id ?? randomUUID(), automationId, JSON.stringify(trigger.rule), next, prior?.last_run_at ?? null],
      )
      continue
    }
    await tx.query(
      `INSERT INTO automation_trigger (id, automation_id, type, property_id, condition) VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb)`,
      [
        automationId,
        trigger.type,
        trigger.type === 'property_edited' ? trigger.propertyId : null,
        trigger.type === 'property_edited' && trigger.condition !== null ? JSON.stringify(trigger.condition) : null,
      ],
    )
  }
}

/** 다시 켠 시각 트리거 — 끈 동안의 회차는 돌지 않는다. */
async function restartSchedule(tx: Tx, automationId: string, now: Date): Promise<void> {
  const prior = await readSchedule(tx, automationId)
  if (prior === null) return
  await tx.query(`UPDATE automation_trigger SET next_run_at = $2 WHERE id = $1`, [prior.id, nextRunOf(prior.schedule, now, prior.last_run_at)])
}

/** 시각 트리거의 액션은 트리거된 행을 쓰지 못한다 — 처음 걸리는 액션의 차례, 없으면 null. */
const rowNeedingIndex = (actions: readonly { readonly type: string; readonly config: unknown }[]): number | null => {
  const index = actions.findIndex(actionNeedsRow)
  return index < 0 ? null : index
}

/**
 * 켜진 시각 트리거가 하나 더 설 자리가 있는가(자기 자신은 빼고 센다). 세기 전에 워크스페이스마다 줄을 세운다(반복 템플릿과 같다 — 잠그지 않으면
 * 199개에서 둘이 함께 세고 함께 넣는다).
 */
async function scheduleRoom(tx: Tx, workspaceId: string, automationId: string): Promise<boolean> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('schedule-trigger-cap:' || $1, 0))`, [workspaceId])
  const { n } = await tx.queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM automation_trigger t JOIN automation a ON a.id = t.automation_id
      WHERE t.type = 'schedule' AND a.workspace_id = $1 AND a.enabled AND a.id <> $2`,
    [workspaceId, automationId],
  )
  return n < MAX_SCHEDULES_PER_WORKSPACE
}

const normalizeName = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name.length >= 1 && name.length <= MAX_AUTOMATION_NAME ? name : null
}

/** 그 표의 DB automation — 전체 권한. */
export async function listDbAutomations(ctx: SessionContext, dataSourceId: string): Promise<DbAutomationResult<readonly DbAutomation[]>> {
  return withReadTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return fail(g)
    return { ok: true, value: await readAutomations(tx, dataSourceId, null) } as const
  })
}

export type DbAutomationInput = {
  readonly name: unknown
  readonly triggers: unknown
  /** 트리거 모드(DA-1) — 없으면 `any`. */
  readonly triggerMode?: unknown
  readonly actions: unknown
  /** 저장하는 사람의 시간대(A-1 · 요청의 시간대 쿠키) — 상대 날짜 조건을 그 날로 판정한다. 없거나 틀리면 UTC. */
  readonly timeZone?: unknown
}

/** 만든다 — 만든 사람이 실행 주체다(정본 ①). */
export async function createDbAutomation(
  ctx: SessionContext,
  dataSourceId: string,
  input: DbAutomationInput,
  now: Date = new Date(),
): Promise<DbAutomationResult<DbAutomation>> {
  return withCommandTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, true)
    if (typeof g === 'string') return fail(g)
    const name = normalizeName(input.name)
    if (name === null) return fail('invalid_name')
    const triggers = parseTriggers(input.triggers)
    if (!triggers.ok) return fail('invalid_trigger', triggers.problem, triggers.index)
    const triggerMode = parseTriggerMode(input.triggerMode)
    if (triggerMode === null) return fail('invalid_body')
    const actions = parseActions(input.actions)
    if (!actions.ok) return fail('invalid_action', actions.problem, actions.index)
    const triggerProblem = checkTriggers(g, triggers.triggers)
    if (triggerProblem !== null) return fail('invalid_trigger', triggerProblem.problem, triggerProblem.index)
    const actionProblem = await checkActions(tx, ctx, g, actions.actions, null)
    if (actionProblem !== null) return fail('invalid_action', actionProblem.problem, actionProblem.index)
    const scheduled = triggers.triggers.some((t) => t.type === 'schedule')
    const rowIndex = scheduled ? rowNeedingIndex(actions.actions) : null
    if (rowIndex !== null) return fail('invalid_action', 'needs_row', rowIndex)
    const count = await tx.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM automation WHERE host_data_source_id = $1 AND kind = 'db_automation'`,
      [dataSourceId],
    )
    if (count.n >= MAX_DB_AUTOMATIONS) return fail('too_many')

    const id = randomUUID()
    if (scheduled && !(await scheduleRoom(tx, ctx.workspaceId, id))) return fail('too_many', 'schedule_limit')
    await tx.query(
      `INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, created_by, time_zone, trigger_mode)
       VALUES ($1, $2, 'db_automation', $3, $4, $5, $6, $7)`,
      [id, ctx.workspaceId, dataSourceId, name, ctx.userId, normalizeTimeZone(typeof input.timeZone === 'string' ? input.timeZone : undefined), scheduled ? 'any' : triggerMode],
    )
    await writeTriggers(tx, id, triggers.triggers, now, false)
    await writeActions(tx, id, actions.actions, dataSourceId)
    const [made] = await readAutomations(tx, dataSourceId, id)
    return { ok: true, value: made } as const
  })
}

export type DbAutomationPatch = {
  readonly name?: unknown
  readonly triggers?: unknown
  /** 트리거 모드(DA-1) — 준 것만 바꾼다. */
  readonly triggerMode?: unknown
  readonly actions?: unknown
  /** 저장하는 사람의 시간대(A-1) — 트리거를 다시 저장할 때만 적는다(조건을 마지막으로 정한 사람의 날). */
  readonly timeZone?: unknown
  readonly enabled?: unknown
}

/** 고친다 — 준 것만. 켜면 꺼진 까닭이 지워지고, 끄면 사람이 끈 것이다(까닭 없음). 실행 주체는 바뀌지 않는다. */
export async function updateDbAutomation(
  ctx: SessionContext,
  dataSourceId: string,
  automationId: string,
  patch: DbAutomationPatch,
  now: Date = new Date(),
): Promise<DbAutomationResult<DbAutomation>> {
  return withCommandTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return fail(g)
    if (!isUuid(automationId)) return fail('not_found')
    const found = await tx.queryMaybe<{ id: string; enabled: boolean }>(
      `SELECT id, enabled FROM automation WHERE id = $1 AND host_data_source_id = $2 AND kind = 'db_automation' FOR UPDATE`,
      [automationId, dataSourceId],
    )
    if (found === null) return fail('not_found')

    let name: string | undefined
    if (patch.name !== undefined) {
      const normalized = normalizeName(patch.name)
      if (normalized === null) return fail('invalid_name')
      name = normalized
    }
    let triggers: readonly TriggerInput[] | undefined
    if (patch.triggers !== undefined) {
      const parsed = parseTriggers(patch.triggers)
      if (!parsed.ok) return fail('invalid_trigger', parsed.problem, parsed.index)
      const problem = checkTriggers(g, parsed.triggers)
      if (problem !== null) return fail('invalid_trigger', problem.problem, problem.index)
      triggers = parsed.triggers
    }
    let triggerMode: TriggerMode | undefined
    if (patch.triggerMode !== undefined) {
      if (!isTriggerMode(patch.triggerMode)) return fail('invalid_body')
      triggerMode = patch.triggerMode
    }
    let actions: readonly ActionInput[] | undefined
    if (patch.actions !== undefined) {
      const parsed = parseActions(patch.actions)
      if (!parsed.ok) return fail('invalid_action', parsed.problem, parsed.index)
      const problem = await checkActions(tx, ctx, g, parsed.actions, automationId)
      if (problem !== null) return fail('invalid_action', problem.problem, problem.index)
      actions = parsed.actions
    }
    if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') return fail('invalid_body')

    // 시각 트리거(AE-1) — 고친 뒤의 모습으로 본다: 안 보낸 트리거 · 액션은 저장된 것
    const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : found.enabled
    const scheduled = triggers !== undefined ? triggers.some((t) => t.type === 'schedule') : (await readSchedule(tx, automationId)) !== null
    if (scheduled && (triggers !== undefined || actions !== undefined)) {
      const rowIndex = rowNeedingIndex(actions ?? (await readActions(tx, automationId)))
      if (rowIndex !== null) return fail('invalid_action', 'needs_row', rowIndex)
    }
    // 켜진 시각 트리거가 새로 서는 때만 센다 — 다시 켜기 · 다른 트리거에서 바꾸기
    if (scheduled && enabled && (!found.enabled || (triggers !== undefined && (await readSchedule(tx, automationId)) === null))) {
      if (!(await scheduleRoom(tx, ctx.workspaceId, automationId))) return fail('too_many', 'schedule_limit')
    }
    if (scheduled) triggerMode = 'any'

    await tx.query(
      `UPDATE automation
          SET name = coalesce($2, name),
              enabled = coalesce($3::boolean, enabled),
              disabled_reason = CASE WHEN $3::boolean IS NULL THEN disabled_reason ELSE NULL END,
              time_zone = coalesce($4, time_zone),
              trigger_mode = coalesce($5, trigger_mode),
              updated_at = now()
        WHERE id = $1`,
      [
        automationId,
        name ?? null,
        patch.enabled === undefined ? null : patch.enabled,
        // 트리거를 다시 저장하면 그 사람의 시간대(A-1) — 켜고 끄기 · 이름만 바꾸기는 그대로
        triggers === undefined ? null : normalizeTimeZone(typeof patch.timeZone === 'string' ? patch.timeZone : undefined),
        triggerMode ?? null,
      ],
    )
    const resumed = enabled && !found.enabled
    if (triggers !== undefined) await writeTriggers(tx, automationId, triggers, now, !resumed)
    else if (resumed) await restartSchedule(tx, automationId, now)
    if (actions !== undefined) await writeActions(tx, automationId, actions, dataSourceId)
    const [updated] = await readAutomations(tx, dataSourceId, automationId)
    return { ok: true, value: updated } as const
  })
}

/**
 * 웹훅 액션의 서명 키를 만든다 — 있으면 새로 만들어 바로 바꾼다(겹치는 기간 없음 · 정본 [보강 WH-1]). 액션은 화면이 받은 `ref`(액션 id)로 가리킨다.
 * 키는 이 반환에서 **한 번만** 준다 — 읽기는 만든 날(`signedAt`)만. 고치는 것과 같은 권한(전체 권한). 감사에는 키 값을 싣지 않는다.
 */
export async function createDbAutomationWebhookKey(
  ctx: SessionContext,
  dataSourceId: string,
  automationId: string,
  actionRef: unknown,
): Promise<DbAutomationResult<{ readonly key: string; readonly signedAt: string }>> {
  return withCommandTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return fail(g)
    if (!isUuid(automationId) || typeof actionRef !== 'string' || !isUuid(actionRef)) return fail('not_found')
    const found = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM automation WHERE id = $1 AND host_data_source_id = $2 AND kind = 'db_automation' FOR UPDATE`,
      [automationId, dataSourceId],
    )
    if (found === null) return fail('not_found')
    const action = await tx.queryMaybe<{ config: { urlHint?: unknown; signSealed?: unknown } }>(
      `SELECT config FROM automation_action WHERE id = $1 AND automation_id = $2 AND type = 'send_webhook' FOR UPDATE`,
      [actionRef, automationId],
    )
    if (action === null) return fail('not_found')
    const key = newSigningKey()
    const signedAt = new Date().toISOString()
    await tx.query(
      `UPDATE automation_action SET config = config || jsonb_build_object('signSealed', $2::text, 'signedAt', $3::text) WHERE id = $1`,
      [actionRef, sealWebhookSecret(key).toString('base64'), signedAt],
    )
    await recordForContextIn(tx, ctx, 'account.security_changed', {
      metadata: {
        change: typeof action.config.signSealed === 'string' ? 'webhook_signing_key_rotated' : 'webhook_signing_key_created',
        webhook: 'automation',
        webhookId: actionRef,
        automationId,
        name: typeof action.config.urlHint === 'string' ? action.config.urlHint : '',
      },
    })
    return { ok: true, value: { key, signedAt } } as const
  })
}

/** 지운다 — 트리거 · 액션 · 실행 기록이 함께 사라진다(FK CASCADE). */
export async function deleteDbAutomation(ctx: SessionContext, dataSourceId: string, automationId: string): Promise<DbAutomationResult<null>> {
  return withCommandTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return fail(g)
    if (!isUuid(automationId)) return fail('not_found')
    const removed = await tx.query<{ id: string }>(
      `DELETE FROM automation WHERE id = $1 AND host_data_source_id = $2 AND kind = 'db_automation' RETURNING id`,
      [automationId, dataSourceId],
    )
    return removed.length === 0 ? fail('not_found') : ({ ok: true, value: null } as const)
  })
}

// ── 화면 — 배지 · 실행 기록 (5b-3a · 정본 [보강] DB automation — 화면 ① ⓐ ⓓ) ──────────────

/** ⚡ 의 배지 — 켜진 수 · 꺼진 까닭이 있는 수. 전체 권한이 없으면 null(⚡ 가 서지 않는다 · 정본 화면 ⓐ). */
export async function dbAutomationBadge(
  ctx: SessionContext,
  dataSourceId: string,
): Promise<{ readonly enabled: number; readonly attention: number } | null> {
  return withReadTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return null
    return tx.queryOne<{ enabled: number; attention: number }>(
      `SELECT count(*) FILTER (WHERE enabled)::int AS enabled, count(*) FILTER (WHERE disabled_reason IS NOT NULL)::int AS attention
         FROM automation WHERE host_data_source_id = $1 AND kind = 'db_automation'`,
      [dataSourceId],
    )
  })
}

export type DbAutomationRun = {
  readonly id: string
  readonly status: string
  readonly startedAt: Date
  readonly finishedAt: Date | null
  /** `schedule` 이면 정한 시각의 실행이다(트리거된 행이 없다). */
  readonly origin: string
  /** 트리거된 행 — 지워졌으면 null(FK SET NULL) · 시각 실행도 null. */
  readonly triggerPageId: string | null
  readonly steps: readonly Step[]
}

/**
 * 실행 기록 — 새것부터 보관 상한(50)만큼. 트리거된 행의 제목은 **보는 사람의 권한으로** 읽는다(정본 화면 ⓓ — relation 의 제목 맵과 같은
 * 셋: 제목 · 볼 수 없음(null) · 키 없음(지워짐)). `add_page_to` 단계가 만든 행(`pageId` — ⑥)도 같은 맵에 싣는다(10n-74 · HANDOFF §3.2-307 —
 * 화면이 그 행을 열어 준다 · 다른 표의 행이어도 보는 사람의 권한이다). 문은 정의와 같다.
 */
/** 웹훅 단계의 배달 상태(정본 [보강] 자동화 엔진 ⑮) — 주소 · 몸 · 응답 본문은 싣지 않는다. */
export type DeliveryState = { readonly status: string; readonly lastStatus: number | null }

export async function listDbAutomationRuns(
  ctx: SessionContext,
  dataSourceId: string,
  automationId: string,
): Promise<
  DbAutomationResult<{
    readonly runs: readonly DbAutomationRun[]
    readonly titles: Readonly<Record<string, string | null>>
    readonly deliveries: Readonly<Record<string, DeliveryState>>
  }>
> {
  const listed = await withReadTransaction(async (tx) => {
    const g = await gate(tx, ctx, dataSourceId, false)
    if (typeof g === 'string') return fail(g)
    if (!isUuid(automationId)) return fail('not_found')
    const found = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM automation WHERE id = $1 AND host_data_source_id = $2 AND kind = 'db_automation'`,
      [automationId, dataSourceId],
    )
    if (found === null) return fail('not_found')
    const rows = await tx.query<{ id: string; status: string; started_at: Date; finished_at: Date | null; origin: string; trigger_page_id: string | null; steps: Step[] }>(
      `SELECT id, status, started_at, finished_at, origin, trigger_page_id, steps FROM automation_run
        WHERE automation_id = $1 ORDER BY started_at DESC, id DESC LIMIT $2`,
      [automationId, AUTOMATION_RUN_CAP],
    )
    const runs: DbAutomationRun[] = rows.map((r) => ({
      id: r.id,
      status: r.status,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      origin: r.origin,
      // 시각 실행의 자리는 데이터베이스 자신이다(행이 아니다) — 화면에 주지 않는다
      triggerPageId: r.origin === 'schedule' ? null : r.trigger_page_id,
      steps: r.steps,
    }))
    // 웹훅 단계의 배달 — 그 실행들의 것만
    const deliveryRows = await tx.query<{ id: string; status: string; last_status: number | null }>(
      `SELECT id, status, last_status FROM automation_delivery WHERE run_id = ANY($1::uuid[])`,
      [runs.map((r) => r.id)],
    )
    const deliveries = Object.fromEntries(deliveryRows.map((d) => [d.id, { status: d.status, lastStatus: d.last_status }]))
    return { ok: true, value: { runs, deliveries } } as const
  })
  if (!listed.ok) return listed
  // 트리거된 행 · 단계가 만든 행(10n-74) — 한 맵에
  const ids = listed.value.runs.flatMap((r) => [
    ...(r.triggerPageId === null ? [] : [r.triggerPageId]),
    ...r.steps.flatMap((s) => (typeof s.pageId === 'string' ? [s.pageId] : [])),
  ])
  const { labels } = await loadRelationLabels(ctx, [...new Set(ids)])
  return { ok: true, value: { runs: listed.value.runs, titles: labels, deliveries: listed.value.deliveries } }
}

/** 실패를 HTTP 로 — 없음 404 · 권한 403 · 나머지 400. */
export function dbAutomationFailureStatus(reason: DbAutomationFailure): number {
  return reason === 'not_found' ? 404 : reason === 'forbidden' ? 403 : 400
}
