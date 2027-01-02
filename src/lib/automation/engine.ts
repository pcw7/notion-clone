/**
 * 자동화 엔진 — 액션을 순서대로, 한 트랜잭션에서, 실행 기록 하나로 (자동화 5a-1 · 5c-1 · F-08-07 · F-08-10 · F-08-13)
 *
 * 정본: 00-canonical-data-model.md §3.10 불변식 AU1 · [보강] 자동화 엔진 · 버튼 속성 ③ ④ ⑤ ⑦ ⑫ ⑯
 *
 *   ① 멱등 — 실행 기록을 멱등 키로 먼저 넣는다(`UNIQUE (workspace_id, idempotency_key)`). 같은 키가 이미 있으면 실행하지 않고 그 기록을
 *     돌려준다(연타 · 다시 보내기). 다른 automation 의 키면 null — 부르는 쪽이 거절한다.
 *   ② 한 트랜잭션(AU1) — 액션을 순서대로 같은 트랜잭션에서 실행한다. 액션마다 세이브포인트를 둔다.
 *   ③ 건너뛰기 — 대상을 고칠 권한이 없거나(`forbidden` · 볼 수 없으면 `not_found`) 잠겼으면(`locked`) 그 액션만 되돌리고 건너뛴다.
 *     실행은 `partial`(08 *"접근이 제한된 페이지에는 영향을 주지 않는다 — 스킵 + 로그"*).
 *   ④ 실패 — 그 밖의 거절(값이 틀렸다 · 속성이 사라졌다)은 **전부 되돌리고** 실패 기록만 따로 남긴다(반쪽 실행이 남지 않게).
 *   ⑤ 액션은 **실행하는 사람의 권한으로** 다시 판정된다 — 각 액션이 부르는 명령(`updateCellsIn` …)이 그 사람의 `SessionContext` 로 묻는다.
 *   ⑥ 기록에는 id 와 까닭만 — 대상의 내용을 담지 않는다(레벨이 전순서가 아니다 · A2).
 *   ⑦ `send_webhook` 은 바깥으로 나가지 않는다 — 같은 트랜잭션에서 배달 한 줄(`automation_delivery`)을 쌓는다(되돌리면 함께 사라진다).
 *     몸은 그때의 값을 실행하는 사람의 권한으로 읽는다(그 행을 볼 수 없으면 건너뛴다). 요금제가 허락하지 않으면 건너뛴다(`plan`).
 *   ⑧ 동적 값(⑯) — 셀의 `from` 을 실행할 때 푼다: 지금은 그 실행의 시작 시각, 일하는 행의 속성은 그때의 값(실행하는 사람이 그 행을 볼 수 있을
 *     때만 · 비었으면 빈 값 · 원본 속성이 사라졌거나 타입이 바뀌었으면 실패).
 *   ⑨ 블록 넣기(정본 ⑱) — 그 페이지의 본문을 **명령 경로로** 연다(페이지 행 잠금 → 본문 세션 → 변경 → 투영 · 로그 · 퍼뜨리기). 블록마다 새 id ·
 *     버튼 아래 또는 페이지 끝. 같은 트랜잭션이라 실행이 되돌려지면 넣은 블록도 남지 않는다.
 *   ⑩ 알림 보내기(정본 [보강 AN-1]) — 받는 사람 = 고른 멤버 ∪ 그 행의 사람 칸(행이 있는 실행만) → 중복을 지우고 → 지금 활성 멤버이며 그 페이지를
 *     볼 수 있는 사람만(받는 사람마다 판정 — `membersWith`) → 앞의 100명. 실행마다 따로(묶지 않는다) · 그 페이지를 보고 있는 사람은 읽음으로.
 *     실행 기록의 단계에 알린 수(`notified`)와 뺀 수(`omitted`)만 적는다(사람의 id 는 적지 않는다 · ⑥).
 *   ⑪ 페이지 · 주소 열기(정본 [보강 BO-1]) — 아무것도 바꾸지 않고 단계의 `open` 으로 무엇을 열지 돌려준다(화면이 연다). 페이지는 누른 사람이
 *     지금 볼 수 있어야 하고, "방금 만든 페이지"는 이 실행에서 앞의 `add_page_to` 가 만든 마지막 행이다. 실행 기록에는 주소를 남기지 않는다.
 *   ⑫ 실행 전에 묻기(정본 [보강 CQ-1]) — 묻는 것은 누르는 길이 실행 전에 한다(`confirmation.ts`). 여기서는 아무것도 하지 않는다.
 *   ⑬ 조건에 맞는 행 고치기(정본 [보강 EP-1]) — 실행하는 사람이 볼 수 있는 행만 · 조건이 지금 스키마에 맞지 않으면 아무 행도 안 고친다 ·
 *     200행까지 · 고칠 수 없는 행은 건너뛰고 센다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { createRowIn, isRowFailure, openDataSource, readRow, updateCellsIn, writeCellsIn, type RowCell, type RowSummary } from '../database/row.ts'
import { readRowWriteBatch } from '../database/row-write-batch.ts'
import { emptyValue, isAutomationCellType, isMvpPropertyType, isOptionType, type CellValue } from '../database/property-types.ts'
import { readOptionsOf } from '../database/options.ts'
import {
  cellToFormulaValue,
  compileLiveFormulas,
  evaluateRowFormulas,
  formulaSchemaOf,
  formulaToCellValue,
  formulaTypeForSlotTarget,
  type FormulaSourceProperty,
} from '../database/formula-schema.ts'
import { compileFormula, evaluateFormula, type FormulaValue } from '../formula/formula.ts'
import { createRowFromTemplateIn, readLiveTemplate } from '../database/template.ts'
import { entitlement } from '../billing/entitlement.ts'
import { cellToText } from '../database/type-conversion.ts'
import { membersWith } from '../permissions/effective.ts'
import { activeViewersOf } from '../collab/presence-registry.ts'
import { recordActivity } from '../notification/activity.ts'
import { toPlainText } from '../contracts/rich-text.ts'
import { webhooksAllowedIn } from '../notification/webhook-switch.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import {
  isDynamicCell,
  MAX_NOTIFY_MESSAGE,
  MAX_NOTIFY_RECIPIENTS,
  NOTIFY_SLOT,
  type ActionCell,
  type ActionType,
  type EditPagesInConfig,
  type InsertBlocksConfig,
  type OpenTarget,
  type SendNotificationConfig,
  type SendWebhookStored,
  type StoredAction,
} from './actions.ts'
import { openPageBody } from '../block/body-write.ts'
import { remapBody } from '../block/duplicate-remap.ts'
import { containerFor } from '../editor/pm-adapter.ts'
import { findContainerById } from '../editor/pm-blocks.ts'
import { openTargetOf } from './open-target.ts'
import { pickRows } from './edit-rows.ts'
import { lockTargets } from '../database/row-bulk.ts'
import { todayIn } from '../database/date-group.ts'
import type { WriteOrigin } from './trigger-route.ts'

export type StepStatus = 'done' | 'skipped' | 'failed'
export type Step = {
  readonly index: number
  readonly type: ActionType
  readonly status: StepStatus
  readonly reason?: string
  /** `add_page_to` 가 만든 행 — 화면이 열어 준다(내용은 담지 않는다 · ⑥). */
  readonly pageId?: string
  /** `send_webhook` 이 쌓은 배달(⑦). */
  readonly deliveryId?: string
  /** `send_notification` 이 알린 사람 수 · 100명을 넘어 뺀 수(⑩ — 사람의 id 는 적지 않는다). */
  readonly notified?: number
  /** `edit_pages_in` 이 고친 행 수 — 고칠 수 없어 건너뛴 수는 `omitted`(행의 id · 제목은 적지 않는다 · EP-1). */
  readonly edited?: number
  readonly omitted?: number
  /** `open_page_or_url` 이 열 곳(⑪) — 화면이 답을 받은 뒤 연다. */
  readonly open?: OpenStep
}
/** 열 곳. 실행 기록에는 주소를 남기지 않는다(`url` 은 답에만 있다 · ⑪). `database` 는 화면이 `/db/` 주소로 간다. */
export type OpenStep = { readonly kind: 'page'; readonly pageId: string; readonly database?: true } | { readonly kind: 'url'; readonly url?: string }
export type RunStatus = 'success' | 'partial' | 'failed'
export type RunOutcome = { readonly runId: string; readonly status: RunStatus; readonly steps: readonly Step[]; readonly duplicate: boolean }

/**
 * 액션이 일하는 자리 — 버튼 속성이면 누른 행 · DB automation 이면 트리거된 행 · 버튼 블록이면 그 페이지. `hostBlockId` 는 버튼 블록 자신
 * (블록 넣기가 그 아래에 넣는다 · 정본 ⑱).
 */
export type RunContext = {
  readonly triggerPageId: string
  readonly hostBlockId?: string
  /** DB automation 이 쓴다 — 창의 마지막으로 바꾼 사람(`automation_event.actor_user_id`). 값 슬롯 `actor` 의 출처(VS-1). 버튼은 세션 사용자다. */
  readonly actorUserId?: string | null
  /** 시각 트리거(AE-1) — 일하는 행이 없고 `triggerPageId` 는 데이터베이스 자신이다. 행의 값을 읽는 액션은 저장할 때 막는다. */
  readonly noRow?: boolean
  /** 상대 날짜 조건의 "오늘" 을 정하는 시간대(EP-1) — 버튼은 누른 사람의 것 · DB automation 은 저장한 사람의 것. 없으면 UTC. */
  readonly timeZone?: string
}

/**
 * 실행의 종류 — 버튼 속성 · 버튼 블록(누른 사람 · origin `user` · depth 0 · 쓰기는 `button` — DB automation 이 받는다 · 버튼 블록은 ⑰) 또는
 * DB automation(만든 사람의
 * 위임 · origin `automation` · depth 1 · 쓰기는 `automation` — 다른 automation 을 깨우지 않는다 · 정본 [보강] DB automation ⓒ).
 */
export type RunKind = 'button' | 'button_block' | 'db_automation'
const RUN_ORIGIN: Record<RunKind, 'user' | 'automation'> = { button: 'user', button_block: 'user', db_automation: 'automation' }
const RUN_DEPTH: Record<RunKind, number> = { button: 0, button_block: 0, db_automation: 1 }
const WRITE_ORIGIN: Record<RunKind, WriteOrigin> = { button: 'button', button_block: 'button', db_automation: 'automation' }

/** 이 액션은 건너뛴다(권한 · 잠금) — 세이브포인트를 되돌린다. */
class StepSkipped extends Error {
  readonly reason: string
  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}
/** 이 액션이 실패했다 — 실행 전체를 되돌린다. */
class StepFailed extends Error {
  readonly reason: string
  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}
class RunFailed extends Error {
  readonly steps: readonly Step[]
  constructor(steps: readonly Step[]) {
    super('automation run failed')
    this.steps = steps
  }
}

/** 건너뛰는 거절 — 대상에 손댈 수 없다(③). 나머지는 실패(④). */
const SKIPPABLE: ReadonlySet<string> = new Set(['forbidden', 'not_found', 'locked'])

/** 액션의 결과 — 만든 행 · 쌓은 배달이 있으면 그 id. */
type Done = { readonly pageId?: string; readonly deliveryId?: string; readonly notified?: number; readonly edited?: number; readonly omitted?: number; readonly open?: OpenStep }

/** 실행 하나의 자리 — 쓰기의 출처 · 실행 기록 · automation(배달이 싣는다) · 시작 시각(동적 값 "지금"). */
type RunEnv = {
  readonly origin: WriteOrigin
  readonly runId: string
  readonly automationId: string
  readonly startedAt: string
  readonly kind: RunKind
  /** 지금 실행하는 액션의 차례 — 알림의 묶음 열쇠가 한 실행 안의 액션들을 가른다. */
  readonly index: number
  /** 이 실행에서 지금까지 만든 마지막 행(`add_page_to`) — "방금 만든 페이지"를 여는 액션이 쓴다(⑪). */
  readonly createdPageId?: string
}

/** 일하는 행의 속성으로 채울 수 없는 타입(`action-check.ts` 와 같다 · 정본 ⑯). */
const NOT_COPYABLE: ReadonlySet<string> = new Set(['select', 'status'])

/**
 * 동적 값을 고정 값으로 푼다(⑧ · 정본 ⑯). 고정 값만이면 그대로. 일하는 행은 처음 필요할 때 한 번 읽는다 — 실행하는 사람이 볼 수 없으면 그
 * 액션을 건너뛴다(웹훅과 같다).
 */
async function resolveCells(
  tx: Tx,
  ctx: SessionContext,
  cells: readonly ActionCell[],
  context: RunContext,
  env: RunEnv,
  /** 받는 표 — 수식 슬롯이 결과 타입을 맞출 속성들. 없으면 일하는 행의 표(`edit_property`). */
  targetDataSourceId: string | null = null,
): Promise<RowCell[]> {
  if (!cells.some(isDynamicCell)) return cells as RowCell[]
  let row: RowSummary | undefined
  let types: Map<string, string> | undefined
  let props: FormulaSourceProperty[] = []
  let optionNames: Map<string, string> | undefined
  let rowFormulas: Record<string, FormulaValue> | undefined
  const out: RowCell[] = []
  for (const cell of cells) {
    if (!isDynamicCell(cell)) {
      out.push(cell)
      continue
    }
    if (cell.from.kind === 'now') {
      out.push({ propertyId: cell.propertyId, value: { type: 'date', date: { start: env.startedAt } } })
      continue
    }
    if (cell.from.kind === 'actor') {
      // 실행을 일으킨 사람 — 버튼은 누른 사람(세션) · DB 자동화는 이벤트가 실어 온 사람(위임된 만든 사람이 아니다).
      // 기록이 없거나 지금 워크스페이스의 active 멤버(게스트 포함)가 아니면 빈 값(폴백 · 오류 아님).
      const actorId = env.kind === 'db_automation' ? (context.actorUserId ?? null) : ctx.userId
      const present =
        actorId === null
          ? null
          : await tx.queryMaybe<{ one: number }>(
              `SELECT 1 AS one FROM workspace_member m JOIN "user" u ON u.id = m.user_id
                WHERE m.user_id = $1 AND m.workspace_id = $2 AND m.status = 'active' AND u.deleted_at IS NULL`,
              [actorId, ctx.workspaceId],
            )
      out.push({ propertyId: cell.propertyId, value: { type: 'people', people: present === null || actorId === null ? [] : [{ id: actorId }] } })
      continue
    }
    if (row === undefined || types === undefined) {
      if (!can(await effectiveCaps(tx, ctx, context.triggerPageId), 'view')) throw new StepSkipped('not_found')
      const read = await readRow(tx, context.triggerPageId)
      if (read === null) throw new StepSkipped('not_found')
      row = read
      props = await tx.query<FormulaSourceProperty>(
        `SELECT pr.id, pr.name, pr.type::text AS type, pr.config FROM property pr JOIN page p ON p.data_source_id = pr.data_source_id
          WHERE p.id = $1 AND pr.deleted_at IS NULL`,
        [context.triggerPageId],
      )
      types = new Map(props.map((p) => [p.id, p.type]))
    }
    if (cell.from.kind === 'formula') {
      // 수식 — 일하는 행의 속성으로 지금 스키마에서 다시 컴파일한다. 속성이 사라졌거나 타입이 바뀌어 깨지면 정의가 깨진 것이다(실패 · ④)
      const targetTypes =
        targetDataSourceId === null
          ? types
          : new Map(
              (
                await tx.query<{ id: string; type: string }>(`SELECT id, type::text AS type FROM property WHERE data_source_id = $1 AND deleted_at IS NULL`, [targetDataSourceId])
              ).map((p) => [p.id, p.type]),
            )
      const want = formulaTypeForSlotTarget(targetTypes.get(cell.propertyId) ?? '')
      const compiled = compileFormula(cell.from.expression, formulaSchemaOf(props))
      if (want === null || !compiled.ok || compiled.value.resultType !== want) throw new StepFailed('invalid_formula')
      if (optionNames === undefined) {
        const lists = await readOptionsOf(tx, props.filter((p) => isOptionType(p.type)).map((p) => p.id))
        optionNames = new Map([...lists.values()].flatMap((list) => list.map((o): [string, string] => [o.id, o.name])))
      }
      const names = optionNames
      const cellsOfRow = row.properties
      const typeOf = types
      rowFormulas ??= evaluateRowFormulas(compileLiveFormulas(props), (id) => typeOf.get(id) ?? null, cellsOfRow, (id) => names.get(id) ?? null, { now: new Date(env.startedAt) })
      const formulas = rowFormulas
      const read = (id: string): FormulaValue => {
        if (id in formulas) return formulas[id] ?? null
        const type = typeOf.get(id)
        return type !== undefined && isMvpPropertyType(type) ? cellToFormulaValue(type, cellsOfRow[id], (o) => names.get(o) ?? null) : null
      }
      let result: FormulaValue = null
      try {
        result = evaluateFormula(compiled.value, read, { now: new Date(env.startedAt) })
      } catch {
        result = null // 계산 오류는 빈 값(폴백 · 오류 아님)
      }
      out.push({ propertyId: cell.propertyId, value: formulaToCellValue(targetTypes.get(cell.propertyId) ?? '', result) })
      continue
    }
    // 원본 속성이 사라졌거나 옮길 수 없는 타입이 됐다 — 정의가 깨졌다(실패 · ④)
    const type = types.get(cell.from.propertyId)
    if (type === undefined || !isAutomationCellType(type) || NOT_COPYABLE.has(type)) throw new StepFailed('unknown_property')
    const raw = row.properties[cell.from.propertyId]
    const value = typeof raw === 'object' && raw !== null && (raw as { type?: unknown }).type === type ? (raw as CellValue) : emptyValue(type)
    out.push({ propertyId: cell.propertyId, value })
  }
  return out
}

const rejected = (reason: string): never => {
  throw SKIPPABLE.has(reason) ? new StepSkipped(reason) : new StepFailed(reason)
}

/**
 * 조건에 맞는 행들의 셀을 바꾼다(EP-1 · 정본 [보강 EP-1]). 고르는 것 · 조건의 검사는 `edit-rows.ts`. 고칠 수 없는 행은 건너뛰고 센다 —
 * `writeCellsIn` 의 그 거절은 쓰기 전에 나므로 행마다의 세이브포인트가 없다(쓰기 뒤의 거절은 `shift_forbidden` 뿐이고 실행 전체가 되돌아간다).
 */
async function editRows(tx: Tx, ctx: SessionContext, config: EditPagesInConfig, context: RunContext, env: RunEnv): Promise<Done> {
  const now = new Date(env.startedAt)
  const picked = await pickRows(tx, ctx, config, {
    currentPageId: context.noRow === true ? null : context.triggerPageId,
    today: todayIn(context.timeZone ?? 'UTC', now),
    now,
  })
  if (!picked.ok) return rejected(picked.reason)
  if (picked.ids.length === 0) return { edited: 0 }
  // 값 슬롯의 원본은 일하는 행이지 고치는 행이 아니다 — 한 번만 푼다
  const cells = await resolveCells(tx, ctx, config.cells, context, env, config.dataSourceId)
  // 잠금은 표의 여러 행 명령과 같은 길(id 순)
  const targets = await lockTargets(tx, ctx, config.dataSourceId, picked.ids)
  if ('ok' in targets) return rejected(targets.reason)
  const batch = await readRowWriteBatch(tx, ctx, config.dataSourceId, picked.ids)
  const selected = new Set(picked.ids)
  let edited = 0
  let omitted = 0
  for (const target of targets) {
    if (target.lifecycle !== 'live') continue
    const result = await writeCellsIn(tx, ctx, target.id, { cells, filledBy: 'automation', origin: env.origin, shiftExclude: selected }, batch)
    if (result.ok) edited += 1
    else if (SKIPPABLE.has(result.reason)) omitted += 1
    else return rejected(result.reason)
  }
  if (edited === 0 && omitted > 0) throw new StepSkipped('forbidden')
  return omitted > 0 ? { edited, omitted } : { edited }
}

/**
 * `send_webhook` 의 배달을 쌓는다(⑦ · 정본 ⑫). 몸은 `{ run_id, automation_id, page: { id, url }, properties: { 이름: 셀 값 } }` — 고른 속성 중
 * 지금 살아 있는 것만, 그때의 값으로.
 */
async function queueWebhook(tx: Tx, ctx: SessionContext, config: SendWebhookStored, context: RunContext, env: RunEnv): Promise<Done> {
  // 요금제를 내렸으면 건너뛴다 — 실패가 아니다(정본 ⑫)
  if (!(await entitlement(ctx.workspaceId, 'automation.webhook', tx))) throw new StepSkipped('plan')
  // 소유자가 워크스페이스의 웹훅을 껐으면 쌓지 않고 건너뛴다 — 요금제와 같은 모양(10n-70)
  if (!(await webhooksAllowedIn(tx, ctx.workspaceId))) throw new StepSkipped('webhooks_disabled')
  // 그 행을 실행하는 사람이 볼 수 있어야 값을 싣는다
  if (!can(await effectiveCaps(tx, ctx, context.triggerPageId), 'view')) throw new StepSkipped('not_found')
  // 일하는 행이 없는 실행 — 시각 트리거는 데이터베이스 자신, 버튼 블록은 그 페이지(행이 아닐 수 있다)를 싣는다. 보낼 속성은 저장할 때 막는다
  const row = context.noRow === true ? null : await readRow(tx, context.triggerPageId)
  if (row === null && context.noRow !== true && env.kind !== 'button_block') throw new StepSkipped('not_found')
  const names = await tx.query<{ id: string; name: string }>(
    `SELECT pr.id, pr.name FROM property pr JOIN page p ON p.data_source_id = pr.data_source_id
      WHERE p.id = $1 AND pr.id = ANY($2::text[]) AND pr.deleted_at IS NULL`,
    [context.triggerPageId, config.properties],
  )
  // 선택지 셀은 옵션 id 만 담는다 — 받는 쪽은 이름이 필요하다(옵션 표에서 붙인다)
  const options = new Map(
    (
      await tx.query<{ id: string; name: string }>(`SELECT id::text, name FROM select_option WHERE property_id = ANY($1::text[])`, [config.properties])
    ).map((o) => [o.id, o.name]),
  )
  const withOptionName = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value ?? null
    const cell = value as { type?: string; select?: { id: string } | null; status?: { id: string } | null }
    if (cell.type === 'select' && cell.select) return { ...cell, select: { ...cell.select, name: options.get(cell.select.id) ?? null } }
    if (cell.type === 'status' && cell.status) return { ...cell, status: { ...cell.status, name: options.get(cell.status.id) ?? null } }
    return value
  }
  const properties: Record<string, unknown> = {}
  for (const propertyId of config.properties) {
    const name = names.find((n) => n.id === propertyId)?.name
    if (name !== undefined && row !== null) properties[name] = withOptionName(row.properties[propertyId])
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'
  const payload = {
    run_id: env.runId,
    automation_id: env.automationId,
    page: { id: context.triggerPageId, url: `${appUrl}/w/${ctx.workspaceId}/${context.noRow === true ? 'db/' : ''}${context.triggerPageId}` },
    properties,
  }
  const deliveryId = randomUUID()
  await tx.query(
    `INSERT INTO automation_delivery (id, run_id, automation_id, workspace_id, url_sealed, url_hint, headers, payload, status, next_attempt_at, sign_sealed)
     VALUES ($1, $2, $3, $4, decode($5, 'base64'), $6, $7::jsonb, $8::jsonb, 'pending', now(), decode($9, 'base64'))`,
    [
      deliveryId,
      env.runId,
      env.automationId,
      ctx.workspaceId,
      config.urlSealed,
      config.urlHint,
      JSON.stringify(config.headers),
      JSON.stringify(payload),
      config.signSealed ?? null, // 서명 키의 그때 봉인(WH-1) — 없으면 서명 없이 나간다
    ],
  )
  return { deliveryId }
}

/** 블록 넣기(⑨ · 정본 ⑱) — 새 id 로 복제해 버튼 아래(같은 부모 · 바로 뒤) 또는 페이지 끝. 버튼이 사라졌으면 페이지 끝. */
async function insertBlocks(tx: Tx, ctx: SessionContext, config: InsertBlocksConfig, context: RunContext): Promise<Done> {
  const pageId = context.triggerPageId
  // 명령 경로 ① — 본문을 가진 페이지 행을 먼저 잡는다(잠금 순서: 페이지 행 → 스냅샷)
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live' FOR UPDATE`,
    [pageId, ctx.workspaceId],
  )
  if (page === null) throw new StepSkipped('not_found')
  const write = await openPageBody(tx, ctx, pageId, 'api')
  const copied = remapBody({ blocks: config.blocks }, new Map(), randomUUID).blocks
  write.change((tr, doc) => {
    const nodes = copied.map(containerFor)
    const host = config.position === 'below' && context.hostBlockId !== undefined ? findContainerById(doc, context.hostBlockId) : null
    // 페이지 끝 — 뿌리는 doc > blockGroup > 컨테이너들
    const end = 1 + (doc.firstChild?.content.size ?? 0)
    tr.insert(host === null ? end : host.pos + host.node.nodeSize, nodes)
  })
  const result = await write.finish({ origin: 'api' })
  if (!result.ok) throw new StepFailed(result.reason)
  return {}
}

/**
 * 알림 보내기(⑩ · 정본 [보강 AN-1] ② ③ ④). 사람 칸 · 메시지 슬롯은 그 행에서 읽는다 — 행이 있는 실행(버튼 속성 · DB automation)만, 그리고
 * 실행하는 사람이 그 행을 볼 수 있을 때만(아니면 건너뛴다 — 웹훅과 같다). 버튼 블록은 행이 없어 사람 칸은 무시하고 슬롯은 빈 글자다.
 */
async function sendNotification(tx: Tx, ctx: SessionContext, config: SendNotificationConfig, context: RunContext, env: RunEnv): Promise<Done> {
  const pageId = context.triggerPageId
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = $3 AND lifecycle = 'live'`,
    // 시각 실행의 알림은 데이터베이스로 간다(AE-1)
    [pageId, ctx.workspaceId, context.noRow === true ? 'database' : 'page'],
  )
  if (page === null) throw new StepSkipped('not_found')

  const slots = [...new Set([...toPlainText(config.message).matchAll(NOTIFY_SLOT)].map((m) => m[1]))]
  const hasRow = env.kind !== 'button_block' && context.noRow !== true
  const needsRow = hasRow && (config.to.people_property_ids.length > 0 || slots.length > 0)
  let row: RowSummary | null = null
  const types = new Map<string, string>()
  if (needsRow) {
    if (!can(await effectiveCaps(tx, ctx, pageId), 'view')) throw new StepSkipped('not_found')
    row = await readRow(tx, pageId)
    if (row === null) throw new StepSkipped('not_found')
    for (const p of await tx.query<{ id: string; type: string }>(
      `SELECT pr.id, pr.type FROM property pr JOIN page p ON p.data_source_id = pr.data_source_id WHERE p.id = $1 AND pr.deleted_at IS NULL`,
      [pageId],
    )) {
      types.set(p.id, p.type)
    }
  }

  // 받는 사람 — 고른 멤버 ∪ 사람 칸의 값(없어졌거나 사람 칸이 아니게 된 속성은 조용히 뺀다)
  const candidates: string[] = [...config.to.users]
  if (row !== null) {
    for (const propertyId of config.to.people_property_ids) {
      if (types.get(propertyId) !== 'people') continue
      const raw = row.properties[propertyId] as { type?: string; people?: readonly { id: string }[] } | undefined
      if (raw?.type === 'people' && Array.isArray(raw.people)) candidates.push(...raw.people.map((person) => person.id))
    }
  }
  const unique = [...new Set(candidates)]
  // 지금도 활성 멤버이고 그 페이지를 볼 수 있는 사람만 — 받는 사람마다 판정(`membersWith`)
  const canView = unique.length === 0 ? new Set<string>() : ((await membersWith(tx, ctx.workspaceId, [pageId], 'view', unique)).get(pageId) ?? new Set<string>())
  const eligible = unique.filter((id) => canView.has(id))
  const recipients = eligible.slice(0, MAX_NOTIFY_RECIPIENTS)
  const omitted = eligible.length - recipients.length
  if (recipients.length === 0) return { notified: 0 }

  // 메시지 — 슬롯은 그때의 값으로(없는 칸 · 타입이 바뀐 칸은 빈 글자)
  const optionIds = slots.filter((id) => types.get(id) === 'select' || types.get(id) === 'status')
  const optionNames = new Map<string, string>(
    optionIds.length === 0
      ? []
      : (await tx.query<{ id: string; name: string }>(`SELECT id::text, name FROM select_option WHERE property_id = ANY($1::text[])`, [optionIds])).map(
          (o): [string, string] => [o.id, o.name],
        ),
  )
  const slotText = (id: string): string => {
    const type = types.get(id)
    const raw = row?.properties[id]
    if (type === undefined || type === 'people' || typeof raw !== 'object' || raw === null || (raw as { type?: unknown }).type !== type) return ''
    return cellToText(raw as CellValue, (optionId) => optionNames.get(optionId) ?? null)
  }
  const message = toPlainText(config.message).replace(NOTIFY_SLOT, (_all, id: string) => slotText(id)).slice(0, MAX_NOTIFY_MESSAGE)

  const activity = await recordActivity(tx, ctx, {
    pageId,
    type: 'automation.notified',
    payload: { automation_id: env.automationId, via: env.kind === 'db_automation' ? 'automation' : 'button', message },
  })
  const viewing = await activeViewersOf(pageId, recipients)
  const groupKey = `automation:${env.runId}:${env.index}`
  for (const userId of recipients) {
    await tx.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'automation', $6, now(), CASE WHEN $7::boolean THEN now() END)`,
      [randomUUID(), userId, ctx.workspaceId, pageId, activity.id, groupKey, viewing.has(userId)],
    )
  }
  return omitted > 0 ? { notified: recipients.length, omitted } : { notified: recipients.length }
}

/**
 * 여는 액션(⑪ · 정본 [보강 BO-1]) — 서버는 아무것도 바꾸지 않고 무엇을 열지만 돌려준다. 페이지는 누른 사람이 **지금** 볼 수 있는지 다시 묻는다
 * (아니면 건너뛴다). 사람이 없는 DB automation 은 열 화면이 없다(저장 검사가 막지만 여기서도 건너뛴다).
 */
async function openStep(tx: Tx, ctx: SessionContext, target: OpenTarget, env: RunEnv): Promise<Done> {
  if (env.kind === 'db_automation') throw new StepSkipped('unsupported')
  if (target.kind === 'url') return { open: { kind: 'url', url: target.url } }
  const pageId = target.kind === 'page' ? target.pageId : env.createdPageId
  if (pageId === undefined) throw new StepSkipped('no_created_page')
  const type = await openTargetOf(tx, ctx, pageId)
  if (type === null) throw new StepSkipped('not_found')
  return { open: { kind: 'page', pageId, ...(type === 'database' ? { database: true as const } : {}) } }
}

/** 실행 기록에 남기는 단계 — 여는 주소는 뺀다(⑪). */
const recordedSteps = (steps: readonly Step[]): string =>
  JSON.stringify(steps.map((s) => (s.open?.kind === 'url' ? { ...s, open: { kind: 'url' } } : s)))

async function execute(tx: Tx, ctx: SessionContext, action: StoredAction, context: RunContext, env: RunEnv): Promise<Done> {
  const { origin } = env
  switch (action.type) {
    case 'edit_property': {
      const cells = await resolveCells(tx, ctx, action.config.cells, context, env)
      const result = await updateCellsIn(tx, ctx, context.triggerPageId, { cells, filledBy: 'automation', origin })
      return result.ok ? {} : rejected(result.reason)
    }
    case 'add_page_to': {
      // 그 표에 행을 만들 수 있는가 — 누른 사람의 권한으로(없으면 건너뛴다 · 정본 ⑨). 템플릿을 확인하기 전에 묻는다 — 볼 수 없는 표의
      // 템플릿이 있는지 없는지를 실패 까닭으로 알려주지 않게.
      const { dataSourceId, templateId } = action.config
      const gate = await openDataSource(tx, ctx, dataSourceId, 'create_child')
      if (isRowFailure(gate)) return rejected(gate.ok ? 'not_found' : gate.reason)
      const cells = await resolveCells(tx, ctx, action.config.cells, context, env, dataSourceId)
      if (templateId === null) {
        const made = await createRowIn(tx, ctx, dataSourceId, { cells, filledBy: 'automation', origin })
        return made.ok ? { pageId: made.value.id } : rejected(made.reason)
      }
      // 템플릿이 사라졌으면 정의가 깨진 것이다 — 실패(④)
      if ((await readLiveTemplate(tx, ctx, dataSourceId, templateId)) === null) throw new StepFailed('unknown_template')
      const made = await createRowFromTemplateIn(tx, ctx, dataSourceId, templateId, { cells, precedence: 'template', filledBy: 'automation', origin })
      return made.ok ? { pageId: made.value.row.id } : rejected(made.reason)
    }
    case 'send_webhook':
      return queueWebhook(tx, ctx, action.config, context, env)
    case 'insert_blocks':
      return insertBlocks(tx, ctx, action.config, context)
    case 'send_notification':
      return sendNotification(tx, ctx, action.config, context, env)
    case 'open_page_or_url':
      return openStep(tx, ctx, action.config.target, env)
    case 'edit_pages_in':
      return editRows(tx, ctx, action.config, context, env)
    case 'show_confirmation':
      // 묻는 일은 실행 전에 끝났다(`confirmation.ts`) — 단계 번호가 어긋나지 않게 성공으로 남긴다. 답할 사람이 없는 DB automation 은 건너뛴다
      if (env.kind === 'db_automation') throw new StepSkipped('unsupported')
      return {}
  }
}

/**
 * 실행한다. 같은 키의 기록이 있으면 그것을(`duplicate`), 다른 automation 의 키면 null.
 *
 * @param input.idempotencyKey 워크스페이스 안에서 유일 — 버튼은 `button:{uuid}`
 * @param input.scheduled 시각 실행(AE-1 · 실행 기록의 origin `schedule`). `claim` 은 실행 기록과 **같은 트랜잭션의 첫 일**이다 — 회차를 잠그고
 *   다음 회차로 민다. 거짓이면 아무것도 하지 않고 null. 실패해 전부 되돌리면 실패 기록을 남기는 트랜잭션에서 다시 부른다(민 것도 되돌아갔다).
 */
export async function runAutomation(
  ctx: SessionContext,
  input: {
    readonly automationId: string
    readonly idempotencyKey: string
    readonly context: RunContext
    readonly actions: readonly StoredAction[]
    readonly kind: RunKind
    readonly scheduled?: { readonly claim: (tx: Tx) => Promise<boolean> }
  },
): Promise<RunOutcome | null> {
  const claim = input.scheduled?.claim
  const runId = randomUUID()
  const env: RunEnv = { origin: WRITE_ORIGIN[input.kind], runId, automationId: input.automationId, startedAt: new Date().toISOString(), kind: input.kind, index: 0 }
  const record = (tx: Tx, status: 'running' | 'failed', steps: readonly Step[]) =>
    tx.query<{ id: string }>(
      `INSERT INTO automation_run (id, automation_id, workspace_id, trigger_page_id, actor_id, origin, depth, status, idempotency_key, steps, finished_at)
       VALUES ($1, $2, $3, $4, $5, $9, $10, $6, $7, $8::jsonb, CASE WHEN $6::text = 'failed' THEN now() END)
       ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        runId,
        input.automationId,
        ctx.workspaceId,
        input.context.triggerPageId,
        ctx.userId,
        status,
        input.idempotencyKey,
        recordedSteps(steps),
        input.scheduled === undefined ? RUN_ORIGIN[input.kind] : 'schedule',
        RUN_DEPTH[input.kind],
      ],
    )

  try {
    return await withTransaction(async (tx) => {
      if (claim !== undefined && !(await claim(tx))) return null
      // ① 멱등 — 같은 키가 커밋돼 있으면(또는 커밋을 기다린 뒤) 넣지 못한다
      if ((await record(tx, 'running', [])).length === 0) return duplicateOf(tx, ctx.workspaceId, input.automationId, input.idempotencyKey)

      // 조건으로 고칠 표는 어떤 쓰기보다 먼저 한 번에(id 순) 쥔다(EP-1) — 검사와 고르기 사이에 속성이 지워지면 전부가 골라지고, 앞 단계가 칸을
      // 쓴 뒤에 쥐면 타입 바꾸기와 교착한다. 스키마 명령(`lockSchema` 의 `FOR UPDATE`)만 기다리고 행 추가의 `FOR NO KEY UPDATE` 는 막지 않는다.
      const edited = input.actions.flatMap((a) => (a.type === 'edit_pages_in' ? [a.config.dataSourceId] : []))
      if (edited.length > 0) {
        await tx.query(
          `SELECT 1 FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
            WHERE b.workspace_id = $1 AND ds.id = ANY($2::uuid[]) ORDER BY ds.id FOR KEY SHARE OF ds`,
          [ctx.workspaceId, edited],
        )
      }

      const steps: Step[] = []
      let createdPageId: string | undefined
      for (const [index, action] of input.actions.entries()) {
        try {
          const done = await tx.savepoint('automation_step', () => execute(tx, ctx, action, input.context, { ...env, index, createdPageId }))
          if (action.type === 'add_page_to') createdPageId = done.pageId ?? createdPageId
          steps.push({
            index,
            type: action.type,
            status: 'done',
            ...(done.pageId === undefined ? {} : { pageId: done.pageId }),
            ...(done.deliveryId === undefined ? {} : { deliveryId: done.deliveryId }),
            ...(done.notified === undefined ? {} : { notified: done.notified }),
            ...(done.edited === undefined ? {} : { edited: done.edited }),
            ...(done.omitted === undefined ? {} : { omitted: done.omitted }),
            ...(done.open === undefined ? {} : { open: done.open }),
          })
        } catch (e) {
          if (e instanceof StepSkipped) {
            steps.push({ index, type: action.type, status: 'skipped', reason: e.reason })
            continue
          }
          if (e instanceof StepFailed) {
            steps.push({ index, type: action.type, status: 'failed', reason: e.reason })
            throw new RunFailed(steps)
          }
          throw e
        }
      }
      const status: RunStatus = steps.some((s) => s.status === 'skipped') ? 'partial' : 'success'
      await tx.query(`UPDATE automation_run SET status = $2, steps = $3::jsonb, finished_at = now() WHERE id = $1`, [
        runId,
        status,
        recordedSteps(steps),
      ])
      return { runId, status, steps, duplicate: false }
    })
  } catch (e) {
    if (!(e instanceof RunFailed)) throw e
    // ④ 전부 되돌렸다 — 실패 기록만 따로 남긴다(같은 키가 그 사이에 들어왔으면 남기지 않는다)
    const recorded = await withTransaction(async (tx) => {
      if (claim !== undefined && !(await claim(tx))) return false
      await record(tx, 'failed', e.steps)
      return true
    })
    return recorded ? { runId, status: 'failed', steps: e.steps, duplicate: false } : null
  }
}

async function duplicateOf(tx: Tx, workspaceId: string, automationId: string, key: string): Promise<RunOutcome | null> {
  const run = await tx.queryMaybe<{ id: string; automation_id: string | null; status: string; steps: Step[] }>(
    `SELECT id, automation_id, status, steps FROM automation_run WHERE workspace_id = $1 AND idempotency_key = $2`,
    [workspaceId, key],
  )
  if (run === null || run.automation_id !== automationId) return null
  const status: RunStatus = run.status === 'partial' || run.status === 'failed' ? run.status : 'success'
  return { runId: run.id, status, steps: run.steps, duplicate: true }
}
