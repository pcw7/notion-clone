/**
 * AI 자동 채우기 — 설정 · 행 하나 채우기 · 실행 기록 (62번 트랙 AF-1 · F-10-05 · F-10-12)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ① ~ ⑥ · [보강 AI-1] ④ ⑥ · CLAUDE.md 절대 제약 2 · 3(셀은 EAV · 행은 block)
 *
 * **설정**(`setAutofill`) — 속성 config 의 `ai_autofill` 한 키만 넣고 뺀다(다른 키는 그대로). 문은 다른 속성 설정과 같다(`lockSchema` —
 * `edit_structure` · 데이터베이스 잠금 · 판 올림). 게스트 · 위임 · API 토큰은 못 한다(`canUseAi`). 텍스트 · 선택 · 다중 선택 · 숫자 · 날짜
 * 속성 · 그 타입에 맞는 종류만(AF-3 — `autofillKindFits`).
 *
 * **행 하나 채우기**(`fillRow`) — 판정(그 행을 볼 수 있다 · 고칠 수 있다 · 잠기지 않았다 · 설정이 있다) → 그 행 페이지 **하나**의 글
 * (`readRowContent` — 제목 · 다른 속성의 값 · 본문의 원문 · 다른 페이지는 읽지 않는다) → 예약(`reserveAiResponse` · 기능 `autofill` · 그 행 —
 * 게이트가 보기 · 고치기 · 잠금을 다시 본다) → 공급자(답을 다 받는다 · 출력 상한) → 끝(`completed` · 실패면 `failed` — 셈에서 빠지고 칸은
 * 그대로 · 멈추면 `stopped` — 셈에 들고 쓰지 않는다) → **셀 쓰기 명령**(`updateCellsIn` · `filled_by = 'ai'` — 검증 · 사이드카 · 판 · 활동 ·
 * 웹훅 · 실시간 델타가 사람의 쓰기와 같다 · 행위자는 부른 사람 · 출처 `user`).
 *
 * **실행 기록**(`automation_run` · `run_kind = 'ai_autofill'` · 0164) — 누름 한 번이 한 줄(한 칸 · 일괄). 셈의 원장은 여전히 `ai_usage` 다.
 * 일괄은 `autofill-http.ts`.
 *
 * **자동 트리거(AF-2)** — 설정의 `trigger`(만들 때 · 고칠 때)를 저장하면 닻(`automation` kind `ai_autofill`)을 저장한 사람으로 맞춘다
 * (`syncAutofillTrigger`). 자동 실행(`autofill-dispatch.ts`)은 같은 `fillRow` 를 켠 사람의 위임으로 부르되 출처 `automation`(어떤 트리거도
 * 받지 않는다) · `keepHuman`(사람이 쓴 값이 있는 칸은 준비 · 쓰기 직전 두 자리에서 건너뛴다)을 준다. 기록은 origin `automation` · depth 1.
 *
 * **값을 고르는 칸(AF-3)** — 선택 · 다중 선택 · 숫자 · 날짜. 선택은 준비에서 그 속성의 옵션을 읽어 프롬프트에 싣고(`offerAutofillOptions` —
 * 없으면 부르지 않는다 `no_options`), **쓰기 트랜잭션에서 옵션을 다시 읽어**(`FOR SHARE` — 옵션 지우기와 줄을 선다) 실은 것 가운데 같은 id ·
 * 같은 이름으로 남은 것만으로 답을 맞춘다(`pickAutofillOptions`). 옵션을 만들지 않는다. 숫자 · 날짜는 좁은 꼴만 받는다. 맞는 값이 없으면
 * 쓰지 않고 `no_value`(응답은 셈에 든다 — 다시 부르지 않는다 · 실행 기록에 까닭). 값의 모양은 화면이 쓰는 것과 같다.
 *
 * **에이전트(AF-4 · 정본 [AF-4])** — `kind: 'agent'` 는 주인 속성의 설정에 지시 · 함께 채울 속성(대상)을 둔다. 받기는 **한 속성은 한 자동
 * 채우기의 것**을 본다(`targetClaimProblem` — 409 `target_taken`). 행 하나 = 부름 하나 = 예약 하나 — 준비(`prepareAgent`)가 대상마다 빈 칸 ·
 * 사람의 값 · 옵션을 보고, 답(대상의 열쇠로 된 JSON — `autofill-agent.ts`)을 대상마다 읽어 맞는 대상만 **한 번의 셀 쓰기**로(`writeAgentAnswer`).
 * 틀린 대상 하나는 그것만 떨어진다(실행 `partial`). 일시정지 · 다시 시작은 `setAutofillPaused`(닻의 `paused` · 예약의 일).
 */

import { randomUUID } from 'node:crypto'

import { readBodyIn } from '../api/block-body.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { cellText, readCell } from '../database/cell-format.ts'
import { readOptionsOf } from '../database/options.ts'
import { bumpSchema, isSchemaFailure, lockSchema, schemaChange, type PropertyFailure } from '../database/property-schema.ts'
import { hasOptionRegistry, isEmptyValue, isMvpPropertyType, type CellValue, type MvpPropertyType } from '../database/property-types.ts'
import { updateCellsIn, type RowSummary } from '../database/row.ts'
import type { WriteOrigin } from '../automation/trigger-route.ts'
import { syncAutofillSchedule, syncAutofillTrigger } from './autofill-route.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { agentKey, buildAgentMessages, readAgentAnswer, type AgentSlot } from './autofill-agent.ts'
import {
  AUTOFILL_OPTIONS_CHARS_MAX,
  AUTOFILL_TAGS_MAX,
  offerAutofillOptions,
  optionKey,
  parseAutofillDate,
  parseAutofillNumber,
  pickAutofillOptions,
  type OfferedOption,
} from './autofill-answer.ts'
import {
  autofillKindFits,
  autofillTargetsOf,
  canAutofillType,
  parseAutofillSettings,
  readAutofillConfig,
  storedAutofill,
  type AutofillConfig,
  type AutofillSettings,
  type AutofillType,
} from './autofill-config.ts'
import { autofillAnswerText, autofillRuns, buildAutofillMessages, type AutofillRowContent, type AutofillTarget } from './autofill-prompt.ts'
import { aiSourceLines } from './block-source.ts'
import { maxOutputChars, type AiConfig } from './config.ts'
import { AiProviderError, openChatStream, type ChatMessage } from './provider.ts'
import type { AiLimitKind } from './quota.ts'
import type { TokenUsage } from './sse.ts'
import { expandSyncedForReader } from './synced-source.ts'
import { canUseAi, finishAiResponse, reserveAiResponse, type AiOutcome } from './usage.ts'

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

// ── 설정 ──────────────────────────────────────────────────────────────

export type AutofillSetResult =
  | { readonly ok: true; readonly value: { readonly autofill: AutofillConfig | null; readonly schemaVersion: string } }
  | { readonly ok: false; readonly reason: PropertyFailure; readonly currentVersion?: string }

/**
 * 자동 채우기를 켜고 · 바꾸고 · 끈다 — `{ settings: { kind, language?, sourcePropertyId?, instruction? } | null }`. 번역의 원본 칸은 그 표의 제목 ·
 * 텍스트 속성(자기 말고)이어야 한다. 켠 사람 · 시각을 적는다(AF-2 의 위임 실행이 그 사람으로 돈다).
 */
export async function setAutofill(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<AutofillSetResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  const body = typeof raw === 'object' && raw !== null ? (raw as { settings?: unknown }) : {}
  let settings: AutofillSettings | null = null
  if (body.settings !== null) {
    const parsed = parseAutofillSettings(body.settings)
    if (!parsed.ok) return { ok: false, reason: 'invalid_config' }
    settings = parsed.value
  }
  return withCommandTransaction(async (tx): Promise<AutofillSetResult> => {
    const ds = await lockSchema(tx, ctx, dataSourceId)
    if (isSchemaFailure(ds)) return ds
    const row = await tx.queryMaybe<{ type: string; config: Record<string, unknown> | null }>(
      `SELECT type, config FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [propertyId, dataSourceId],
    )
    if (row === null) return { ok: false, reason: 'not_found' }
    // 타입마다 종류(AF-3) — 화면만 거르지 않는다(요약 · 번역은 텍스트만 · 분류는 선택만 …)
    if (!canAutofillType(row.type) || (settings !== null && !autofillKindFits(row.type, settings.kind))) return { ok: false, reason: 'invalid_config' }
    if (settings !== null && settings.sourcePropertyId !== null) {
      const source = await tx.queryMaybe<{ type: string }>(
        `SELECT type FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
        [settings.sourcePropertyId, dataSourceId],
      )
      if (source === null || settings.sourcePropertyId === propertyId || (source.type !== 'title' && source.type !== 'rich_text')) {
        return { ok: false, reason: 'invalid_config' }
      }
    }
    // 한 속성은 한 자동 채우기의 것(AF-4) — 다른 에이전트의 대상이면 자기 설정을 켜지 못하고, 에이전트의 대상은 자기 설정이 없고 다른
    // 에이전트의 대상이 아니어야 한다(같은 표의 구조 잠금 안에서 본다 — 동시에 둘이 같은 속성을 가져가지 못한다)
    const claim = await targetClaimProblem(tx, dataSourceId, propertyId, settings)
    if (claim !== null) return { ok: false, reason: claim }
    // 다른 키(그 속성의 다른 설정)는 그대로 — `ai_autofill` 만 넣고 뺀다
    const next: Record<string, unknown> = { ...(row.config ?? {}) }
    delete next.ai_autofill
    if (settings !== null) next.ai_autofill = storedAutofill(settings, ctx.userId, now.toISOString())
    await tx.query(`UPDATE property SET config = $3::jsonb, updated_at = now() WHERE id = $1 AND data_source_id = $2`, [
      propertyId,
      dataSourceId,
      JSON.stringify(next),
    ])
    // 자동 트리거의 닻(AF-2) — 만들 때 · 고칠 때 · 예약(AF-4)이면 이 사람으로 켜고, 수동 · 끔이면 지운다
    await syncAutofillTrigger(tx, {
      workspaceId: ctx.workspaceId,
      propertyId,
      userId: ctx.userId,
      trigger: settings?.trigger ?? null,
      schedule: settings?.schedule ?? null,
      now,
    })
    const schemaVersion = await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId))
    return { ok: true, value: { autofill: readAutofillConfig(next, row.type), schemaVersion } }
  })
}

/**
 * 대상 규칙(AF-4 · 정본 [AF-4] ①) — 끄기는 늘 된다. 켜거나 바꿀 때: 이 속성이 다른 에이전트의 대상이면 `target_taken`. 에이전트면 대상마다
 * 같은 표의 살아 있는 자동 채우기 타입 · 주인이 아님(아니면 `invalid_config`) · 자기 설정이 없음 · 다른 에이전트의 대상이 아님(아니면
 * `target_taken`).
 */
async function targetClaimProblem(
  tx: Tx,
  dataSourceId: string,
  hostId: string,
  settings: AutofillSettings | null,
): Promise<'invalid_config' | 'target_taken' | null> {
  if (settings === null) return null
  const others = await tx.query<{ id: string; type: string; config: unknown }>(
    `SELECT id, type, config FROM property WHERE data_source_id = $1 AND deleted_at IS NULL AND id <> $2`,
    [dataSourceId, hostId],
  )
  const configs = new Map(others.map((o) => [o.id, readAutofillConfig(o.config, o.type)] as const))
  const claimedBy = (id: string, except: string | null) =>
    [...configs].some(([owner, c]) => owner !== except && c?.kind === 'agent' && (c.targets ?? []).includes(id))
  if (claimedBy(hostId, null)) return 'target_taken'
  if (settings.kind !== 'agent') return null
  for (const t of settings.targets ?? []) {
    const p = others.find((o) => o.id === t)
    if (p === undefined || !canAutofillType(p.type)) return 'invalid_config'
    if (configs.get(t) !== null || claimedBy(t, null)) return 'target_taken'
  }
  return null
}

export type AutofillPauseResult =
  | { readonly ok: true; readonly value: { readonly paused: boolean } }
  | { readonly ok: false; readonly reason: PropertyFailure }

/**
 * 자동 실행을 멈추고 · 다시 시작한다(AF-4 · 정본 [AF-4] ⑤) — 설정을 고칠 수 있는 사람(`lockSchema` · 구조를 고치는 문)만. 자동 트리거(만들
 * 때 · 고칠 때 · 예약)가 있을 때만(수동이면 멈출 자동 실행이 없다 — `invalid_config`). 멈추면 닻이 꺼지고(`paused`) 받기 · 예약 · 쌓인 묶음이
 * 서고, 다시 시작하면 `paused` 로 꺼진 것만 켠다(떠남 · 권한으로 꺼진 것은 "내 이름으로 다시 켜기" — 다시 저장 · 그대로 둔다). 수동 채우기는
 * 멈춰도 된다(누르는 사람의 뜻이다). 설정 · 스키마 판은 바꾸지 않는다.
 */
export async function setAutofillPaused(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  paused: boolean,
  now: Date = new Date(),
): Promise<AutofillPauseResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  return withCommandTransaction(async (tx): Promise<AutofillPauseResult> => {
    const ds = await lockSchema(tx, ctx, dataSourceId)
    if (isSchemaFailure(ds)) return ds
    const row = await tx.queryMaybe<{ type: string; config: unknown }>(
      `SELECT type, config FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [propertyId, dataSourceId],
    )
    if (row === null) return { ok: false, reason: 'not_found' }
    const settings = readAutofillConfig(row.config, row.type)
    const anchor = await tx.queryMaybe<{ id: string; enabled: boolean; disabled_reason: string | null }>(
      `SELECT id, enabled, disabled_reason FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1 FOR UPDATE`,
      [propertyId],
    )
    if (settings === null || settings.trigger === 'manual' || anchor === null) return { ok: false, reason: 'invalid_config' }
    if (paused) {
      await tx.query(`UPDATE automation SET enabled = false, disabled_reason = 'paused', updated_at = now() WHERE id = $1 AND enabled`, [anchor.id])
      await syncAutofillSchedule(tx, { propertyId, schedule: null, enabled: false, now })
      return { ok: true, value: { paused: anchor.enabled || anchor.disabled_reason === 'paused' } }
    }
    if (anchor.disabled_reason !== 'paused') return { ok: true, value: { paused: false } }
    await tx.query(`UPDATE automation SET enabled = true, disabled_reason = NULL, updated_at = now() WHERE id = $1`, [anchor.id])
    await syncAutofillSchedule(tx, { propertyId, schedule: settings.trigger === 'schedule' ? (settings.schedule ?? null) : null, enabled: true, now })
    return { ok: true, value: { paused: false } }
  })
}

// ── 그 행 페이지의 글 ─────────────────────────────────────────────────

/**
 * 부르기 전의 거부 — 예약 · 공급자 전이다(세지 않는다). `human_edited` 는 자동 실행만(AF-2 — 사람이 쓴 값이 있는 칸을 덮어쓰지 않는다).
 * `no_options` — 선택 · 다중 선택에 실을 옵션이 없다(고를 것이 없으니 부르지 않는다 · AF-3).
 */
export type AutofillPrepareRefusal =
  | 'not_found'
  | 'cannot_edit'
  | 'not_configured'
  | 'not_enough_content'
  | 'input_too_long'
  | 'already_filled'
  | 'human_edited'
  | 'no_options'

/** 속성 값으로 싣지 않는 셀 타입 — 이름을 따로 읽어야 하는 사람 · 파일(글이 아니다). 관계형 · 롤업 · 수식 등 셀이 아닌 것은 처음부터 없다. */
const UNSENT_TYPES: ReadonlySet<string> = new Set(['people', 'files'])

type PropertyMeta = { readonly id: string; readonly name: string; readonly type: string; readonly config: unknown }

/**
 * 그 행 페이지 하나의 글 — 제목 · 다른 속성의 값(이름: 값 · 값이 있는 것만 · 대상 속성 자신 · 제목 · 사람 · 파일 · 셀이 아닌 속성은 빼고 ·
 * 체크박스는 켜졌을 때만) · 본문의 원문 줄(AI 블록 · 제안 글 밖 · 동기화 사본은 그 사람이 원본을 볼 때만 편다). **다른 페이지는 읽지 않는다**
 * (관계형의 대상 · 롤업 · 하위 페이지의 본문 · 멘션의 대상 — [보강 AF-0] ②).
 */
async function readRowContent(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  title: string,
  props: readonly PropertyMeta[],
  cache: Readonly<Record<string, unknown>>,
  /** 채울 칸 — 싣지 않는다(에이전트면 대상 모두 · AF-4). */
  targets: ReadonlySet<string>,
): Promise<AutofillRowContent> {
  const options = await readOptionsOf(tx, props.filter((p) => hasOptionRegistry(p.type)).map((p) => p.id))
  const properties: (readonly [string, string])[] = []
  for (const p of props) {
    if (targets.has(p.id) || p.type === 'title' || !isMvpPropertyType(p.type) || UNSENT_TYPES.has(p.type)) continue
    const value = readCell(p.type as MvpPropertyType, cache[p.id])
    if (value.type === 'checkbox' && !value.checkbox) continue
    const text = cellText(value, options.get(p.id) ?? [])
    if (text.trim() !== '') properties.push([p.name, text])
  }
  const doc = await readBodyIn(tx, ctx, rowId)
  const lines = aiSourceLines((await expandSyncedForReader(tx, ctx, doc)).blocks)
  return { title, properties, lines }
}

type Prepared =
  | {
      readonly kind: 'basic'
      readonly messages: readonly ChatMessage[]
      readonly settings: AutofillConfig
      /** 채울 칸의 타입 · (선택이면) 프롬프트에 실은 옵션 — 쓸 때 이것과 지금의 옵션을 맞춘다. */
      readonly type: AutofillType
      readonly offered: readonly OfferedOption[]
    }
  | {
      readonly kind: 'agent'
      readonly messages: readonly ChatMessage[]
      readonly settings: AutofillConfig
      /** 이번에 묻는 대상(주인이 첫째 · 건너뛴 것은 없다) — 열쇠 · 타입 · 실은 옵션. */
      readonly targets: readonly PreparedTarget[]
    }

/** 에이전트가 이번에 묻는 대상 하나(AF-4). */
type PreparedTarget = { readonly id: string; readonly key: string; readonly name: string; readonly type: AutofillType; readonly offered: readonly OfferedOption[] }

/**
 * 그 칸에 **사람이 쓴 값**이 있나 — 비어 있지 않고 AI 가 쓴 것(`filled_by = 'ai'`)이 아니다(사람 · DB automation · 템플릿 …). 자동 실행(AF-2)은
 * 이런 칸을 덮어쓰지 않는다(정본 [AF-2] ④ — 노션은 적지 않았다 · 사람의 값을 지우지 않는 쪽). 네 타입(AF-3)에도 같다.
 */
async function humanValueIn(tx: Tx, rowId: string, propertyId: string, type: AutofillType): Promise<boolean> {
  const cell = await tx.queryMaybe<{ value: unknown; filled_by: string | null }>(
    `SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
    [rowId, propertyId],
  )
  return cell !== null && cell.filled_by !== 'ai' && !isEmptyValue(readCell(type, cell.value))
}

/**
 * 판정과 메시지 — 그 행(템플릿 아님 · 살아 있는 표)을 볼 수 있다 · 고칠 수 있다(`edit_content` · 잠기지 않음) · 텍스트 속성에 설정이 있다 ·
 * (빈 칸만이면) 그 칸이 비었다. 아무것도 쓰지 않는다.
 */
async function prepareRow(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  propertyId: string,
  config: AiConfig,
  options: { readonly onlyEmpty: boolean; readonly keepHuman?: boolean; readonly dataSourceId?: string },
): Promise<{ readonly ok: true; readonly value: Prepared } | { readonly ok: false; readonly error: AutofillPrepareRefusal }> {
  const row = await tx.queryMaybe<{ data_source_id: string; properties_cache: Record<string, unknown> | null; properties: { title?: unknown } | null }>(
    `SELECT p.data_source_id, p.properties_cache, b.properties
       FROM page p
       JOIN block b ON b.id = p.id
       JOIN data_source ds ON ds.id = p.data_source_id
       JOIN block db ON db.id = ds.owner_database_id
      WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND p.is_template = false
        AND ds.lifecycle = 'live' AND db.lifecycle = 'live'`,
    [rowId, ctx.workspaceId],
  )
  if (row === null || (options.dataSourceId !== undefined && row.data_source_id !== options.dataSourceId)) return { ok: false, error: 'not_found' }
  const caps = await effectiveCaps(tx, ctx, rowId)
  if (!can(caps, 'view')) return { ok: false, error: 'not_found' }
  // 셀 쓰기의 문과 같다(`row.ts` openRowCells · 행 잠금) — 게이트가 예약할 때 다시 본다
  if (!can(caps, 'edit_content') || (await isLocked(tx, rowId))) return { ok: false, error: 'cannot_edit' }

  const props = await tx.query<PropertyMeta>(
    `SELECT id, name, type, config FROM property WHERE data_source_id = $1 AND deleted_at IS NULL ORDER BY order_idx, id`,
    [row.data_source_id],
  )
  const target = props.find((p) => p.id === propertyId)
  if (target === undefined) return { ok: false, error: 'not_found' }
  const type = target.type
  const settings = canAutofillType(type) ? readAutofillConfig(target.config, type) : null
  if (settings === null || !canAutofillType(type)) return { ok: false, error: 'not_configured' }
  const cache = row.properties_cache ?? {}
  const title = plainTitleOf(row.properties)
  // 에이전트(AF-4) — 대상마다 빈 칸 · 사람의 값을 본다
  if (settings.kind === 'agent') return prepareAgent(tx, ctx, rowId, propertyId, settings, props, cache, title, config, options)
  if (options.onlyEmpty && !isEmptyValue(readCell(type, cache[propertyId]))) return { ok: false, error: 'already_filled' }
  if (options.keepHuman === true && (await humanValueIn(tx, rowId, propertyId, type))) return { ok: false, error: 'human_edited' }

  // 선택 · 다중 선택 — 고를 옵션(있는 것만 · 상한 안 · AF-3). 없으면 부르지 않는다
  let offered: readonly OfferedOption[] = []
  if (type === 'select' || type === 'multi_select') {
    offered = offerAutofillOptions((await readOptionsOf(tx, [propertyId])).get(propertyId) ?? [])
    if (offered.length === 0) return { ok: false, error: 'no_options' }
  }
  const autofillTarget: AutofillTarget =
    type === 'select' || type === 'multi_select'
      ? { type, name: target.name, options: offered.map((o) => o.name) }
      : type === 'number' || type === 'date'
        ? { type, name: target.name }
        : { type: 'rich_text' }

  let translateText = ''
  let content: AutofillRowContent = { title, properties: [], lines: [] }
  if (settings.kind === 'translate') {
    // 번역할 칸 — 고른 텍스트 속성(지워졌으면 제목) · 없으면 제목
    const source = props.find((p) => p.id === settings.sourcePropertyId && p.type === 'rich_text')
    translateText = source === undefined ? title : cellText(readCell('rich_text', cache[source.id]))
  } else {
    content = await readRowContent(tx, ctx, rowId, title, props, cache, new Set([propertyId]))
  }
  const built = buildAutofillMessages(settings, { content, translateText, target: autofillTarget }, config.maxInputChars)
  if (!built.ok) return { ok: false, error: built.error }
  return { ok: true, value: { kind: 'basic', messages: built.messages, settings, type, offered } }
}

/**
 * 에이전트의 준비(AF-4 · 정본 [AF-4] ②) — 대상(주인이 첫째)마다: 살아 있는 자동 채우기 타입이다 · 다른 자동 채우기의 것이 아니다(받기가
 * 막지만 되살리기 등으로 겹치면 그 칸은 어느 쪽도 쓰지 않는 쪽 — 주인은 늘 이 에이전트의 것) · (빈 칸만이면) 비었다 · (자동 실행이면) 사람이
 * 쓴 값이 없다 · (선택이면) 실을 옵션이 있다(옵션 글자 합 상한을 대상들이 차례로 나눠 쓴다). 남은 대상이 없으면 부르지 않는다(세지 않는다).
 * 페이지에는 대상들의 값을 싣지 않는다(자기 답을 다시 읽지 않게).
 */
async function prepareAgent(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  hostId: string,
  settings: AutofillConfig,
  props: readonly PropertyMeta[],
  cache: Readonly<Record<string, unknown>>,
  title: string,
  config: AiConfig,
  options: { readonly onlyEmpty: boolean; readonly keepHuman?: boolean },
): Promise<{ readonly ok: true; readonly value: Prepared } | { readonly ok: false; readonly error: AutofillPrepareRefusal }> {
  const claimed = new Set<string>()
  for (const p of props) {
    if (p.id === hostId || !canAutofillType(p.type)) continue
    const other = readAutofillConfig(p.config, p.type)
    if (other === null) continue
    claimed.add(p.id)
    if (other.kind === 'agent') for (const t of other.targets ?? []) claimed.add(t)
  }
  const ids = autofillTargetsOf(hostId, settings).filter((id) => id === hostId || !claimed.has(id))
  const choiceIds = ids.filter((id) => props.some((p) => p.id === id && hasOptionRegistry(p.type)))
  const registry = await readOptionsOf(tx, choiceIds)
  let budget = AUTOFILL_OPTIONS_CHARS_MAX
  let human = 0
  let filled = 0
  let noOptions = 0
  const picked: PreparedTarget[] = []
  for (const id of ids) {
    const p = props.find((x) => x.id === id)
    if (p === undefined || !canAutofillType(p.type)) continue
    const type = p.type
    if (options.onlyEmpty && !isEmptyValue(readCell(type, cache[id]))) {
      filled += 1
      continue
    }
    if (options.keepHuman === true && (await humanValueIn(tx, rowId, id, type))) {
      human += 1
      continue
    }
    let offered: readonly OfferedOption[] = []
    if (type === 'select' || type === 'multi_select') {
      offered = offerAutofillOptions(registry.get(id) ?? [], budget)
      if (offered.length === 0) {
        noOptions += 1
        continue
      }
      budget -= offered.reduce((sum, o) => sum + o.name.length + 1, 0)
    }
    picked.push({ id, key: agentKey(picked.length), name: p.name, type, offered })
  }
  if (picked.length === 0) return { ok: false, error: human > 0 ? 'human_edited' : filled > 0 ? 'already_filled' : noOptions > 0 ? 'no_options' : 'not_configured' }
  const content = await readRowContent(tx, ctx, rowId, title, props, cache, new Set(picked.map((t) => t.id)))
  const built = buildAgentMessages(
    settings.instruction ?? '',
    content,
    picked.map((t) => ({ key: t.key, name: t.name, type: t.type, options: t.offered.map((o) => o.name) })),
    config.maxInputChars,
  )
  if (!built.ok) return { ok: false, error: built.error }
  return { ok: true, value: { kind: 'agent', messages: built.messages, settings, targets: picked } }
}

// ── 답 → 칸의 값 ──────────────────────────────────────────────────────

/** 맞는 값이 없어 쓰지 않았다(응답은 셈에 든다) — NONE · 옵션이 아닌 이름만 · 모양이 틀린 숫자 · 날짜(AF-3). */
export type AutofillNoValue = 'none' | 'no_match' | 'unparseable'

type Shaped = { readonly ok: true; readonly value: CellValue } | { readonly ok: false; readonly why: AutofillNoValue | 'empty_answer' }

/** 텍스트 · 숫자 · 날짜의 답 → 칸의 값(화면이 쓰는 모양 — 숫자 `{ number }` · 날짜 `{ start: 'YYYY-MM-DD' }`). 선택은 쓰기 트랜잭션에서. */
function shapeScalar(type: Exclude<AutofillType, 'select' | 'multi_select'>, answer: string): Shaped {
  if (type === 'rich_text') {
    const text = autofillAnswerText(answer)
    return text === '' ? { ok: false, why: 'empty_answer' } : { ok: true, value: { type: 'rich_text', rich_text: autofillRuns(text) } }
  }
  if (type === 'number') {
    const n = parseAutofillNumber(answer)
    return n.ok ? { ok: true, value: { type: 'number', number: n.value } } : { ok: false, why: n.why }
  }
  const d = parseAutofillDate(answer)
  return d.ok ? { ok: true, value: { type: 'date', date: { start: d.value } } } : { ok: false, why: d.why }
}

/**
 * 선택 · 다중 선택의 답 → 칸의 값 — **쓰기 트랜잭션 안에서** 그 속성의 옵션을 다시 읽어(`FOR SHARE` — 옵션 지우기 · 이름 바꾸기와 줄을 선다)
 * 프롬프트에 실은 것 가운데 **같은 id · 같은 이름으로 남은 것**만으로 맞춘다. 그사이 지우거나 이름을 바꾼 옵션 · 처음부터 없는 이름은
 * 떨어진다. 옵션을 만들지 않는다. 다중 선택은 `AUTOFILL_TAGS_MAX` 개까지 · 선택은 하나.
 */
async function shapeOptions(tx: Tx, propertyId: string, type: 'select' | 'multi_select', offered: readonly OfferedOption[], answer: string): Promise<Shaped> {
  const now = await tx.query<{ id: string; name: string }>(
    `SELECT id, name FROM select_option WHERE property_id = $1 AND id = ANY($2::uuid[]) FOR SHARE`,
    [propertyId, offered.map((o) => o.id)],
  )
  const still = offered.filter((o) => now.some((c) => c.id === o.id && optionKey(c.name) === o.name))
  const picked = pickAutofillOptions(answer, still, type === 'select' ? 1 : AUTOFILL_TAGS_MAX)
  if (!picked.ok) return { ok: false, why: picked.why }
  return type === 'select'
    ? { ok: true, value: { type: 'select', select: { id: picked.ids[0]! } } }
    : { ok: true, value: { type: 'multi_select', multi_select: picked.ids.map((id) => ({ id })) } }
}

// ── 행 하나 채우기 ────────────────────────────────────────────────────

export type AutofillGateRefusal = 'ai_unavailable' | 'ai_disabled' | 'forbidden' | 'model_not_allowed'

export type FillOutcome =
  /** 채웠다 — 셀 쓰기 명령의 행. 에이전트면 쓴 대상 · 떨어진 대상(모양이 틀렸다 · 옵션이 아니다)의 수(AF-4). */
  | {
      readonly kind: 'filled'
      readonly row: RowSummary
      readonly usage: TokenUsage | null
      readonly targets?: { readonly written: number; readonly dropped: number }
    }
  /** 부르기 전에 건너뛴다(예약 없음 · 세지 않는다). */
  | { readonly kind: 'skipped'; readonly why: AutofillPrepareRefusal }
  /** 게이트가 거부했다(스위치 · 사람 · 모델 — 예약 없음). */
  | { readonly kind: 'refused'; readonly reason: AutofillGateRefusal }
  /** 한도 — 예약 없음. */
  | { readonly kind: 'limit'; readonly limit: AiLimitKind; readonly resetsAt: string | null }
  /** 공급자가 실패했다 — 그 예약은 `failed`(셈에서 빠진다) · 칸은 그대로. */
  | { readonly kind: 'provider'; readonly failure: AiProviderError }
  /** 멈췄다(신호) — 예약은 `stopped`(셈에 든다) · 쓰지 않는다. */
  | { readonly kind: 'stopped' }
  /** 답을 받았지만(셈에 든다) 쓰지 못했다 — 빈 답 · 그사이 고칠 수 없게 됨 · 행이 사라짐 · 그사이 사람이 그 칸을 씀(자동 실행). */
  | { readonly kind: 'write_failed'; readonly why: 'empty_answer' | 'cannot_edit' | 'not_found' | 'write_failed' | 'human_edited' }
  /** 답을 받았지만(셈에 든다) 맞는 값이 없어 쓰지 않았다 — NONE · 옵션이 아닌 이름만 · 모양이 틀린 숫자 · 날짜(AF-3 · 채움이 아니다). */
  | { readonly kind: 'no_value'; readonly why: AutofillNoValue }

export type FillEnv = {
  readonly config: AiConfig
  readonly clock: () => Date
  readonly signal: AbortSignal
  readonly fetchImpl?: FetchLike
  readonly onlyEmpty?: boolean
  /** 일괄이 맡은 표 — 그 표의 행이 아니면 건너뛴다. */
  readonly dataSourceId?: string
  /** 쓰기의 출처 — 수동은 사람(`user` · DB automation 이 받는다) · 자동 실행은 `automation`(아무 트리거도 받지 않는다 · AF-2). */
  readonly origin?: WriteOrigin
  /** 사람이 쓴 값이 있는 칸은 덮어쓰지 않는다 — 자동 실행(AF-2). 준비 · 쓰기 두 자리에서 본다. */
  readonly keepHuman?: boolean
}

const failureOf = (e: unknown): AiProviderError => (e instanceof AiProviderError ? e : new AiProviderError('network'))

/** 공급자에 한 번 — 답을 다 받는다(출력 상한에서 끊는다). */
async function callProvider(
  env: FillEnv,
  model: string,
  messages: readonly ChatMessage[],
): Promise<{ readonly ok: true; readonly text: string; readonly usage: TokenUsage | null } | { readonly ok: false; readonly failure: AiProviderError; readonly usage: TokenUsage | null }> {
  let usage: TokenUsage | null = null
  try {
    const events = await openChatStream({ ...env.config, model }, messages, env.signal, env.fetchImpl)
    const cap = maxOutputChars(env.config)
    let text = ''
    for await (const event of events) {
      if (event.type === 'end') {
        usage = event.usage
        break
      }
      text += event.text
      if (text.length >= cap) {
        text = text.slice(0, cap)
        break
      }
    }
    return { ok: true, text, usage }
  } catch (e) {
    return { ok: false, failure: failureOf(e), usage }
  }
}

async function closeReservation(reservationId: string, outcome: AiOutcome, usage: TokenUsage | null, now: Date): Promise<void> {
  try {
    await finishAiResponse(reservationId, outcome, usage, now)
  } catch (e) {
    // 닫지 못한 예약은 `reserved` 로 남아 셈에 든다(닫힌 쪽으로 실패한다)
    console.error(`[ai] 자동 채우기 예약 ${reservationId} 을 닫지 못했다: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** 한 행의 한 칸을 채운다(머리말의 차례). 수동 한 칸 · 일괄의 한 행이 같은 길이다. */
export async function fillRow(ctx: SessionContext, rowId: string, propertyId: string, env: FillEnv): Promise<FillOutcome> {
  const prepared = await withReadTransaction((tx) =>
    prepareRow(tx, ctx, rowId, propertyId, env.config, {
      onlyEmpty: env.onlyEmpty === true,
      keepHuman: env.keepHuman === true,
      ...(env.dataSourceId === undefined ? {} : { dataSourceId: env.dataSourceId }),
    }),
  )
  if (!prepared.ok) return { kind: 'skipped', why: prepared.error }
  if (env.signal.aborted) return { kind: 'stopped' }

  // 예약 — 공급자를 부르기 전에(절대 제약 2 · 게이트가 스위치 · 사람 · 그 행의 보기 · 고치기 · 잠금 · 한도를 한 트랜잭션에서 다시 본다)
  const reserved = await reserveAiResponse(ctx, { feature: 'autofill', pageId: rowId }, { config: env.config, now: env.clock() })
  if (!reserved.ok) {
    if (reserved.reason === 'ai_limit_reached') return { kind: 'limit', limit: reserved.limit, resetsAt: reserved.resetsAt }
    if (reserved.reason === 'not_found' || reserved.reason === 'cannot_edit') return { kind: 'skipped', why: reserved.reason }
    return { kind: 'refused', reason: reserved.reason }
  }
  const id = reserved.reservation.id

  const answer = await callProvider(env, reserved.reservation.model, prepared.value.messages)
  if (!answer.ok) {
    if (answer.failure.reason === 'aborted') {
      await closeReservation(id, 'stopped', answer.usage, env.clock())
      return { kind: 'stopped' }
    }
    await closeReservation(id, 'failed', null, env.clock())
    if (answer.failure.reason !== 'rate_limited') console.warn(`[ai] 자동 채우기의 공급자가 실패했다: ${answer.failure.reason}`)
    return { kind: 'provider', failure: answer.failure }
  }
  await closeReservation(id, 'completed', answer.usage, env.clock())

  // 다 받았다 — 셀 쓰기 명령으로(사람이 그사이 끊어도 받은 답은 쓴다 · 셈에 들었다). 맞는 값이 없으면 쓰지 않는다(다시 부르지 않는다)
  if (prepared.value.kind === 'agent') return writeAgentAnswer(ctx, rowId, prepared.value.targets, answer.text, answer.usage, env)
  const { type, offered } = prepared.value
  const scalar = type === 'select' || type === 'multi_select' ? null : shapeScalar(type, answer.text)
  if (scalar !== null && !scalar.ok) return scalar.why === 'empty_answer' ? { kind: 'write_failed', why: 'empty_answer' } : { kind: 'no_value', why: scalar.why }
  try {
    const written = await withCommandTransaction(async (tx) => {
      // 자동 실행 — 부르는 동안 사람이 그 칸을 썼으면 쓰지 않는다(행을 잠그고 다시 본다 · 사람의 쓰기도 같은 줄에 선다)
      if (env.keepHuman === true) {
        await tx.query(`SELECT 1 FROM block WHERE id = $1 FOR UPDATE`, [rowId])
        if (await humanValueIn(tx, rowId, propertyId, type)) return { ok: false, reason: 'human_edited' } as const
      }
      // 선택 — 쓰는 순간의 옵션으로 맞춘다(그사이 지우거나 이름을 바꾼 옵션은 떨어진다 · 옵션을 만들지 않는다)
      const shaped = scalar ?? (await shapeOptions(tx, propertyId, type as 'select' | 'multi_select', offered, answer.text))
      if (!shaped.ok) return { ok: false, reason: 'no_value', why: shaped.why } as const
      return updateCellsIn(tx, ctx, rowId, {
        cells: [{ propertyId, value: shaped.value }],
        filledBy: 'ai',
        origin: env.origin ?? 'user',
      })
    })
    if (!written.ok && written.reason === 'human_edited') return { kind: 'write_failed', why: 'human_edited' }
    if (!written.ok && written.reason === 'no_value') return { kind: 'no_value', why: written.why === 'empty_answer' ? 'none' : written.why }
    if (written.ok) return { kind: 'filled', row: written.value, usage: answer.usage }
    return { kind: 'write_failed', why: written.reason === 'not_found' ? 'not_found' : written.reason === 'forbidden' || written.reason === 'locked' ? 'cannot_edit' : 'write_failed' }
  } catch (e) {
    console.error(`[ai] 자동 채우기의 결과를 쓰지 못했다: ${e instanceof Error ? e.message : String(e)}`)
    return { kind: 'write_failed', why: 'write_failed' }
  }
}

/** 에이전트의 한 대상 → 칸의 값(텍스트 · 숫자 · 날짜는 읽을 때 이미 좁혔다 · 선택은 쓰기 트랜잭션의 옵션으로 맞춘다). */
async function agentCell(tx: Tx, target: PreparedTarget, slot: AgentSlot): Promise<Shaped> {
  switch (slot.kind) {
    case 'none':
      return { ok: false, why: 'none' }
    case 'bad':
      return { ok: false, why: 'unparseable' }
    case 'text':
      return { ok: true, value: { type: 'rich_text', rich_text: autofillRuns(slot.text) } }
    case 'number':
      return target.type === 'number' ? { ok: true, value: { type: 'number', number: slot.value } } : { ok: false, why: 'unparseable' }
    case 'date':
      return target.type === 'date' ? { ok: true, value: { type: 'date', date: { start: slot.value } } } : { ok: false, why: 'unparseable' }
    case 'options':
      if (target.type !== 'select' && target.type !== 'multi_select') return { ok: false, why: 'unparseable' }
      return shapeOptions(tx, target.id, target.type, target.offered, slot.names.join('\n'))
  }
}

/**
 * 에이전트의 답을 쓴다(AF-4 · 정본 [AF-4] ②) — 대상마다 따로 읽고(`readAgentAnswer`), **맞는 대상만 한 번의 셀 쓰기**(`updateCellsIn` · 한
 * 트랜잭션 · `filled_by = 'ai'`)로. null · NONE 인 대상은 남겨 두고, 모양이 틀리거나 옵션이 아닌 대상은 그것만 떨어진다. 자동 실행은 쓰기
 * 직전에 행을 잠그고 대상마다 사람이 쓴 값을 다시 본다(AF-2 ④ — 그 대상만 빠진다). 쓸 것이 하나도 없으면 `no_value`(응답은 셈에 들었다).
 */
async function writeAgentAnswer(
  ctx: SessionContext,
  rowId: string,
  targets: readonly PreparedTarget[],
  text: string,
  usage: TokenUsage | null,
  env: FillEnv,
): Promise<FillOutcome> {
  const read = readAgentAnswer(text, targets)
  if (!read.ok) return { kind: 'no_value', why: 'unparseable' }
  try {
    const written = await withCommandTransaction(async (tx) => {
      let live = targets
      if (env.keepHuman === true) {
        await tx.query(`SELECT 1 FROM block WHERE id = $1 FOR UPDATE`, [rowId])
        const kept: PreparedTarget[] = []
        for (const t of targets) if (!(await humanValueIn(tx, rowId, t.id, t.type))) kept.push(t)
        live = kept
        if (live.length === 0) return { ok: false, reason: 'human_edited' } as const
      }
      const cells: { propertyId: string; value: CellValue }[] = []
      const why = { none: 0, no_match: 0, unparseable: 0 }
      for (const t of live) {
        const shaped = await agentCell(tx, t, read.slots.get(t.key) ?? { kind: 'none' })
        if (shaped.ok) cells.push({ propertyId: t.id, value: shaped.value })
        else why[shaped.why === 'empty_answer' ? 'none' : shaped.why] += 1
      }
      if (cells.length === 0) return { ok: false, reason: 'no_value', why: why.unparseable > 0 ? 'unparseable' : why.no_match > 0 ? 'no_match' : 'none' } as const
      const result = await updateCellsIn(tx, ctx, rowId, { cells, filledBy: 'ai', origin: env.origin ?? 'user' })
      return result.ok ? ({ ok: true, row: result.value, written: cells.length, dropped: why.unparseable + why.no_match } as const) : result
    })
    if (written.ok) return { kind: 'filled', row: written.row, usage, targets: { written: written.written, dropped: written.dropped } }
    if (written.reason === 'human_edited') return { kind: 'write_failed', why: 'human_edited' }
    if (written.reason === 'no_value') return { kind: 'no_value', why: written.why }
    return { kind: 'write_failed', why: written.reason === 'not_found' ? 'not_found' : written.reason === 'forbidden' || written.reason === 'locked' ? 'cannot_edit' : 'write_failed' }
  } catch (e) {
    console.error(`[ai] 자동 채우기 에이전트의 결과를 쓰지 못했다: ${e instanceof Error ? e.message : String(e)}`)
    return { kind: 'write_failed', why: 'write_failed' }
  }
}

// ── 실행 기록 ─────────────────────────────────────────────────────────

export type AutofillRunStatus = 'running' | 'success' | 'partial' | 'failed'
export type AutofillCounts = { readonly total: number; readonly filled: number; readonly skipped: number; readonly failed: number }

/** 실행 한 줄을 연다(`running` · 셈은 0) — 일괄의 처음. 한 칸은 끝난 줄을 바로 넣는다(`recordAutofillRun`). */
export async function openAutofillRun(
  ctx: SessionContext,
  input: {
    readonly propertyId: string
    readonly total: number
    readonly skipped: number
    readonly triggerPageId?: string | null
    /** 수동은 `user` · 자동 트리거(AF-2)는 `automation` · 예약(AF-4)은 `schedule`(둘 다 행위자는 켠 사람 · depth 1). */
    readonly origin?: AutofillRunOrigin
  },
  now: Date = new Date(),
): Promise<string> {
  const id = randomUUID()
  const origin = input.origin ?? 'user'
  await withTransaction((tx) =>
    tx.query(
      `INSERT INTO automation_run (id, automation_id, workspace_id, run_kind, trigger_page_id, actor_id, origin, depth, status, property_id,
                                   rows_total, rows_filled, rows_skipped, rows_failed, started_at)
       VALUES ($1, NULL, $2, 'ai_autofill', $3, $4, $9, $10, 'running', $5, $6, 0, $7, 0, $8)`,
      [id, ctx.workspaceId, input.triggerPageId ?? null, ctx.userId, input.propertyId, input.total, input.skipped, now, origin, origin === 'user' ? 0 : 1],
    ),
  )
  return id
}

/** 실행의 출처 — 수동 · 자동 트리거(만들 때 · 고칠 때) · 예약(AF-4). */
export type AutofillRunOrigin = 'user' | 'automation' | 'schedule'

/** 실행을 닫는다 — 상태 · 셈 · 까닭. 이미 닫힌 줄은 그대로(두 번 닫지 않는다). */
export async function closeAutofillRun(
  runId: string,
  status: Exclude<AutofillRunStatus, 'running'>,
  counts: AutofillCounts,
  error: Record<string, unknown> | null,
  now: Date = new Date(),
): Promise<void> {
  try {
    await withTransaction((tx) =>
      tx.query(
        `UPDATE automation_run
            SET status = $2, rows_total = $3, rows_filled = $4, rows_skipped = $5, rows_failed = $6, error = $7::jsonb,
                finished_at = GREATEST($8::timestamptz, started_at)
          WHERE id = $1 AND status = 'running'`,
        [runId, status, counts.total, counts.filled, counts.skipped, counts.failed, error === null ? null : JSON.stringify(error), now],
      ),
    )
  } catch (e) {
    console.error(`[ai] 자동 채우기 실행 ${runId} 을 닫지 못했다: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/**
 * 한 칸의 실행 — 공급자까지 간 것만 남긴다(채움 · 실패 · 멈춤 · 쓰지 못함 · 맞는 값 없음(AF-3 — `failed` + 까닭 `none` · `no_match` ·
 * `unparseable`)). 거부(예약 전)는 실행이 아니다.
 */
export async function recordAutofillRun(
  ctx: SessionContext,
  rowId: string,
  propertyId: string,
  outcome: FillOutcome,
  now: Date = new Date(),
  origin: AutofillRunOrigin = 'user',
): Promise<void> {
  if (outcome.kind !== 'filled' && outcome.kind !== 'provider' && outcome.kind !== 'stopped' && outcome.kind !== 'write_failed' && outcome.kind !== 'no_value') return
  try {
    const id = await openAutofillRun(ctx, { propertyId, total: 1, skipped: 0, triggerPageId: rowId, origin }, now)
    const filled = outcome.kind === 'filled'
    // 에이전트가 대상 일부만 썼다(AF-4) — 행은 채움이고 실행은 `partial` + 떨어진 대상의 수
    const dropped = outcome.kind === 'filled' ? (outcome.targets?.dropped ?? 0) : 0
    await closeAutofillRun(
      id,
      filled ? (dropped > 0 ? 'partial' : 'success') : 'failed',
      { total: 1, filled: filled ? 1 : 0, skipped: 0, failed: filled ? 0 : 1 },
      filled
        ? dropped > 0 && outcome.kind === 'filled'
          ? { reason: 'some_targets', written: outcome.targets?.written ?? 0, dropped }
          : null
        : { reason: outcome.kind === 'provider' ? outcome.failure.reason : outcome.kind === 'write_failed' || outcome.kind === 'no_value' ? outcome.why : 'stopped' },
      now,
    )
  } catch (e) {
    console.error(`[ai] 자동 채우기 실행을 남기지 못했다: ${e instanceof Error ? e.message : String(e)}`)
  }
}
