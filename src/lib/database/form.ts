/**
 * 폼 — 데이터베이스의 뷰 · 질문은 속성 (인접 제품 7a-1 · F-13-01)
 *
 * 정본: 00-canonical-data-model.md §3.6 끝 [보강] 폼 ①~⑤ · 마이그레이션 0094
 *       13 F-13-01 *"폼은 독립 엔티티가 아니라 데이터베이스의 뷰다 · 질문 1개 = 프로퍼티 1개 · 응답 = DB 행 그 자체"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이 파일은 폼을 **만들고 고치기만** 한다 — 공개 제출은 7a-2
 * ──────────────────────────────────────────────────────────────────────
 *
 * 폼은 `view.type = 'form'` 인 뷰 하나와 그 설정(`form_view`) · 질문(`form_question`)이다. 행을 그리지 않는다.
 *
 *   · 누가 — 만들기 · 설정 · 질문은 데이터베이스의 구조를 고치는 사람(`edit_structure` — 뷰와 같다 · 잠기면 `locked`). 읽기는 표를 여는
 *     사람(`canOpenDatabase`). **공개로 여는 것**은 데이터베이스의 `manage_perm` + 워크스페이스 정책(웹 게시와 같은 문 · 정본 ③).
 *     공개 주소의 토큰은 공개를 바꿀 수 있는 사람에게만 준다(웹 게시의 토큰과 같다).
 *   · 질문 — 그 data source 의 살아 있는 속성 · 받는 타입만(`FORM_QUESTION_TYPES` · 정본 ②). 목록을 통째로 바꾼다 — 휴지통의 속성에 걸린
 *     질문 행은 남긴다(되살리면 돌아온다).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can, type CapSet } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { newPublicToken } from '../publish/public-token.ts'
import { readSecurityPolicyIn } from '../workspace/security-policy.ts'
import { entitlement } from '../billing/entitlement.ts'
import { formClosedReason, parseClosesAt, parseMaxResponses, type FormClosedReason } from './form-limits.ts'
import {
  FORM_QUESTION_TYPES,
  MAX_SELECTIONS,
  SHOW_IF_OPERATORS,
  needsOption,
  operatorsFor,
  type FormQuestionType,
  type ShowIfOperator,
  type ShowWhen,
} from './form-logic.ts'
import { readOptionsOf } from './options.ts'
import { canOpenDatabase } from './row-access.ts'

/**
 * 질문으로 받는 속성 타입(정본 ② · [보강 FQ-1]). 상태 · 사람 · 관계형 · 파일 · 계산 열은 받지 않는다. 목록은 조건부 보이기의 순수 모듈에 있다
 * (7b-5a — 브라우저도 쓴다).
 */
export { FORM_QUESTION_TYPES, type FormQuestionType, type ShowWhen }

export const DEFAULT_FORM_NAME = '폼'
const MAX_VIEW_NAME = 100
/** 0094 의 CHECK 과 같은 길이. */
const LIMITS = { title: 200, description: 2000, submitLabel: 40, confirmationTitle: 200, confirmationBody: 2000, label: 200, helpText: 1000 }
export const MAX_FORM_QUESTIONS = 50

/** 닫힘 · 웹 공개(익명) · 워크스페이스 멤버만(응답자를 남긴다 — 7b-1 · 정본 ⑨). */
export type FormAccess = 'closed' | 'public' | 'workspace'
export type { FormClosedReason }

export const FORM_ACCESS: readonly FormAccess[] = ['closed', 'public', 'workspace']

/**
 * 제출 뒤 응답자에게 줄 레벨(7b-4 · 정본 ⑫) — 페이지 레벨 가운데 전체 권한을 뺀 셋(응답자가 그 행을 다시 나눠 주지 않게). 0102 의
 * CHECK 과 같다. 주지 않으면 null(A1 — `none` 레벨은 없다).
 */
export type RespondentAccess = 'view' | 'comment' | 'edit'
export const RESPONDENT_ACCESS: readonly RespondentAccess[] = ['view', 'comment', 'edit']

export type FormSettings = {
  readonly title: string | null
  readonly description: string | null
  readonly submitLabel: string | null
  readonly confirmationTitle: string | null
  readonly confirmationBody: string | null
  readonly access: FormAccess
  /** 공개 주소의 토큰 — 공개를 바꿀 수 있는 사람에게만(웹 게시와 같다). 아직 만들지 않았으면 null. */
  readonly token: string | null
  /** 응답 상한(7b-2 · 정본 ⑩) — 비면 없다. */
  readonly maxResponses: number | null
  /** 마감 시각(ISO) — 비면 없다. */
  readonly closesAt: string | null
  /** 한 사람당 한 번(7b-3 · 정본 ⑪) — 워크스페이스 멤버만의 폼에서만 막는다(웹 공개 폼은 응답자를 모른다). */
  readonly onePerRespondent: boolean
  /** 제출 뒤 응답자에게 줄 레벨(7b-4 · 정본 ⑫) — 그 응답 행 하나에 · 워크스페이스 멤버만의 폼에서만. 비면 주지 않는다. */
  readonly respondentAccess: RespondentAccess | null
}

export type FormQuestion = {
  readonly propertyId: string
  /** 속성의 지금 이름 — 질문 제목이 비면 이것이 제목이다. */
  readonly propertyName: string
  readonly type: FormQuestionType
  readonly label: string | null
  readonly helpText: string | null
  readonly required: boolean
  /** 보이기 조건(7b-5a · 정본 ⑬) — 저장된 그대로(끊어졌는지는 공개 읽기 · 판정이 본다). 없으면 null. */
  readonly showWhen: ShowWhen | null
  /** 선택 · 다중 선택 질문의 옵션(7b-5b — 편집 화면이 조건의 옵션을 고른다). 다른 타입은 빈 목록. */
  readonly options: readonly { readonly id: string; readonly name: string }[]
  /** 다중 선택에서 고를 수 있는 최대 개수(FQ-1) — 없으면 null. 다중 선택이 아닌 질문은 저장된 값이 있어도 null 이다. */
  readonly maxSelections: number | null
}

export type FormDetail = {
  readonly viewId: string
  readonly databaseId: string
  readonly dataSourceId: string
  readonly name: string
  readonly settings: FormSettings
  /** 살아 있는 속성의 질문 — 순서대로. 휴지통의 속성에 걸린 질문은 빠진다(행은 남는다). */
  readonly questions: readonly FormQuestion[]
  /** 질문으로 더할 수 있는 속성(받는 타입 · 아직 질문이 아닌 것) — 스키마 순. */
  readonly candidates: readonly { readonly propertyId: string; readonly name: string; readonly type: FormQuestionType }[]
  /** 설정 · 질문을 고칠 수 있는가(`edit_structure` · 잠기지 않았다). */
  readonly canEdit: boolean
  /** 공개 · 닫기를 바꿀 수 있는가(`manage_perm`). */
  readonly canPublish: boolean
  /** 워크스페이스 정책이 공개를 허용하는가 — 막으면 공개된 폼도 열리지 않는다(7a-2). 운영자의 잠금도 막는다(6b-3a — 효과 정책). */
  readonly policyAllows: boolean
  /** 운영자가 이 워크스페이스의 웹 게시를 막았는가(6b-3b) — 편집 화면이 "운영 정책" 이라고 말한다. */
  readonly publishingBlocked: boolean
  /** 이 폼으로 받은 살아 있는 응답의 수(7b-2 — 상한이 세는 것). */
  readonly responseCount: number
  /** 닫혔다면 그 까닭(상한 · 마감 시각) — `access` 와 따로다(닫힘은 판정이다 · 정본 ⑩). */
  readonly closedBecause: FormClosedReason | null
  /** 이 요금제가 조건부 보이기를 더하고 바꾸게 하는가(7b-5a — `form.logic`). 지우기는 언제나 된다. */
  readonly logicAllowed: boolean
}

export type FormFailure =
  | 'not_found'
  | 'forbidden'
  | 'locked'
  | 'invalid_input'
  /** 받지 않는 속성 타입이거나 그 data source 의 살아 있는 속성이 아니다. */
  | 'unsupported_type'
  /** 워크스페이스 정책이 공개를 막았다. */
  | 'policy_disabled'
  /** 요금제가 허락하지 않는다 — 조건부 보이기를 더하거나 바꾸기(7b-5a · `form.logic`). */
  | 'plan_required'
  /** 운영자가 이 워크스페이스의 웹 게시를 막았다(6b-3a) — 워크스페이스 멤버만의 폼은 연다. */
  | 'publishing_blocked'

export type FormResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: FormFailure }

export function formFailureStatus(reason: FormFailure): number {
  switch (reason) {
    case 'not_found':
      return 404
    case 'forbidden':
    case 'plan_required':
      return 403
    case 'locked':
    case 'policy_disabled':
    case 'publishing_blocked':
      return 409
    case 'invalid_input':
    case 'unsupported_type':
      return 400
  }
}

const fail = (reason: FormFailure): { readonly ok: false; readonly reason: FormFailure } => ({ ok: false, reason })

// ── 문 ────────────────────────────────────────────────────────────────

type DatabaseGate = { readonly databaseId: string; readonly caps: CapSet; readonly locked: boolean }

/** 이 워크스페이스의 살아 있는 데이터베이스를 열 수 있는가 — 열 수 없으면 null(없는 것과 같다). */
async function openDatabaseIn(tx: Tx, ctx: SessionContext, databaseId: string): Promise<DatabaseGate | null> {
  if (!isUuid(databaseId)) return null
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT d.id FROM database d JOIN block b ON b.id = d.id
      WHERE d.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live'`,
    [databaseId, ctx.workspaceId],
  )
  if (row === null) return null
  const caps = await effectiveCaps(tx, ctx, databaseId)
  if (!canOpenDatabase(caps)) return null
  return { databaseId, caps, locked: await isLocked(tx, databaseId) }
}

type FormGate = DatabaseGate & { readonly viewId: string; readonly dataSourceId: string; readonly name: string }

/** 폼 뷰를 연다 — 폼이 아니거나 열 수 없으면 null. 붙인 소스의 폼은 없다(만들 때 소유한 소스만 받는다). */
async function openFormIn(tx: Tx, ctx: SessionContext, viewId: string): Promise<FormGate | null> {
  if (!isUuid(viewId)) return null
  const view = await tx.queryMaybe<{ database_id: string; data_source_id: string; name: string | null }>(
    `SELECT v.database_id, v.data_source_id, v.name
       FROM view v
       JOIN form_view f ON f.view_id = v.id
       JOIN data_source ds ON ds.id = v.data_source_id
      WHERE v.id = $1 AND v.type = 'form' AND v.owner_kind = 'database_view' AND ds.lifecycle = 'live'`,
    [viewId],
  )
  if (view === null) return null
  const gate = await openDatabaseIn(tx, ctx, view.database_id)
  if (gate === null) return null
  return { ...gate, viewId, dataSourceId: view.data_source_id, name: view.name ?? DEFAULT_FORM_NAME }
}

function editDenied(gate: DatabaseGate): FormFailure | null {
  if (!can(gate.caps, 'edit_structure')) return 'forbidden'
  if (gate.locked) return 'locked'
  return null
}

// ── 읽기 ──────────────────────────────────────────────────────────────

async function readFormIn(tx: Tx, ctx: SessionContext, gate: FormGate): Promise<FormDetail> {
  const settings = await tx.queryOne<{
    title: string | null
    description: string | null
    submit_label: string | null
    confirmation_title: string | null
    confirmation_body: string | null
    access: FormAccess
    token: string | null
    max_responses: number | null
    closes_at: Date | null
    one_per_respondent: boolean
    respondent_access: RespondentAccess | null
  }>(
    `SELECT title, description, submit_label, confirmation_title, confirmation_body, access, token, max_responses, closes_at, one_per_respondent,
            respondent_access
       FROM form_view WHERE view_id = $1`,
    [gate.viewId],
  )
  const responseCount = await countFormResponsesIn(tx, gate.viewId)
  const limits = { maxResponses: settings.max_responses, closesAt: settings.closes_at === null ? null : settings.closes_at.toISOString() }
  const questions = await tx.query<FormQuestionRow>(
    `SELECT q.property_id, p.name, p.type, q.label, q.help_text, q.required, q.show_if_property_id, q.show_if_operator, q.show_if_option_id,
            q.max_selections
       FROM form_question q
       JOIN property p ON p.id = q.property_id
      WHERE q.view_id = $1 AND p.deleted_at IS NULL AND p.type::text = ANY($2::text[])
      ORDER BY q.order_key`,
    [gate.viewId, FORM_QUESTION_TYPES],
  )
  const asked = new Set(questions.map((q) => q.property_id))
  const options = await readOptionsOf(
    tx,
    questions.filter((q) => q.type === 'select' || q.type === 'multi_select').map((q) => q.property_id),
  )
  const properties = await tx.query<{ id: string; name: string; type: FormQuestionType }>(
    `SELECT id, name, type FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL AND type::text = ANY($2::text[])
      ORDER BY order_idx, id`,
    [gate.dataSourceId, FORM_QUESTION_TYPES],
  )
  const canPublish = can(gate.caps, 'manage_perm')
  const policy = await readSecurityPolicyIn(tx, ctx.workspaceId)
  return {
    viewId: gate.viewId,
    databaseId: gate.databaseId,
    dataSourceId: gate.dataSourceId,
    name: gate.name,
    settings: {
      title: settings.title,
      description: settings.description,
      submitLabel: settings.submit_label,
      confirmationTitle: settings.confirmation_title,
      confirmationBody: settings.confirmation_body,
      access: settings.access,
      token: canPublish ? settings.token : null,
      maxResponses: limits.maxResponses,
      closesAt: limits.closesAt,
      onePerRespondent: settings.one_per_respondent,
      respondentAccess: settings.respondent_access,
    },
    questions: questions.map((q) => ({
      propertyId: q.property_id,
      propertyName: q.name,
      type: q.type,
      label: q.label,
      helpText: q.help_text,
      required: q.required,
      showWhen: showWhenOf(q),
      options: (options.get(q.property_id) ?? []).map((o) => ({ id: o.id, name: o.name })),
      maxSelections: q.type === 'multi_select' ? q.max_selections : null,
    })),
    candidates: properties.filter((p) => !asked.has(p.id)).map((p) => ({ propertyId: p.id, name: p.name, type: p.type })),
    canEdit: editDenied(gate) === null,
    canPublish,
    policyAllows: policy.allowPublish,
    publishingBlocked: policy.publishingBlocked,
    responseCount,
    closedBecause: formClosedReason(limits, responseCount),
    logicAllowed: await entitlement(ctx.workspaceId, 'form.logic', tx),
  }
}

/** 질문 한 줄(`form_question` + `property`) — 설정 화면(`readForm`)과 답하는 화면(`form-submit.ts`)이 같은 칸을 읽는다. */
export type FormQuestionRow = {
  property_id: string
  name: string
  type: FormQuestionType
  label: string | null
  help_text: string | null
  required: boolean
  show_if_property_id: string | null
  show_if_operator: ShowIfOperator | null
  show_if_option_id: string | null
  max_selections: number | null
}

/** 행의 세 칸 → 보이기 조건(셋이 함께 비거나 선다 — 0104 의 CHECK). */
export function showWhenOf(row: {
  readonly show_if_property_id: string | null
  readonly show_if_operator: ShowIfOperator | null
  readonly show_if_option_id: string | null
}): ShowWhen | null {
  if (row.show_if_property_id === null || row.show_if_operator === null) return null
  return { propertyId: row.show_if_property_id, operator: row.show_if_operator, optionId: row.show_if_option_id }
}

/**
 * 이 폼으로 받은 살아 있는 응답의 수(7b-2 · 정본 ⑩) — 메타 사이드카로 센다(공개 · 워크스페이스 멤버만 모두 남긴다). 휴지통의 행은 세지
 * 않는다 — 지운 응답은 자리를 돌려준다.
 */
export async function countFormResponsesIn(tx: Tx, viewId: string): Promise<number> {
  const row = await tx.queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM form_submission_meta m JOIN block b ON b.id = m.page_id
      WHERE m.view_id = $1 AND b.lifecycle = 'live'`,
    [viewId],
  )
  return row.n
}

/**
 * 그 사람이 이 폼으로 낸 살아 있는 응답이 있는가(7b-3 · 정본 ⑪ — 한 사람당 한 번) — 응답의 만든 사람으로 본다(워크스페이스 멤버만의 폼이
 * 남긴다 · 공개 폼의 응답은 NULL). 셈은 `countFormResponsesIn` 과 같다 — 휴지통의 응답은 빼고(지우면 다시 낸다), 켜기 전의 응답도 넣는다.
 */
export async function hasRespondedIn(tx: Tx, viewId: string, userId: string): Promise<boolean> {
  const row = await tx.queryOne<{ answered: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM form_submission_meta m JOIN block b ON b.id = m.page_id
        WHERE m.view_id = $1 AND b.created_by = $2 AND b.lifecycle = 'live'
     ) AS answered`,
    [viewId, userId],
  )
  return row.answered
}

/** 폼을 읽는다 — 표를 여는 사람. 폼이 아니면 not_found. */
export async function readForm(ctx: SessionContext, viewId: string): Promise<FormResult<FormDetail>> {
  return withReadTransaction(async (tx) => {
    const gate = await openFormIn(tx, ctx, viewId)
    if (gate === null) return fail('not_found')
    return { ok: true, value: await readFormIn(tx, ctx, gate) } as const
  })
}

// ── 만들기 ────────────────────────────────────────────────────────────

/**
 * 폼 뷰를 만든다 — 그 데이터베이스가 **소유한** data source 의 뷰 탭 끝에. 첫 질문은 제목 속성(응답의 이름 칸)이다. 뷰의 열(`view_property`)도
 * 다른 뷰처럼 심는다 — 폼을 다른 종류로 바꾸는 길은 없지만 뷰 행의 모양은 같게 둔다.
 */
export async function createFormView(
  ctx: SessionContext,
  databaseId: string,
  input: { readonly name?: unknown; readonly dataSourceId?: unknown } = {},
): Promise<FormResult<FormDetail>> {
  const name = input.name === undefined ? DEFAULT_FORM_NAME : typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : null
  if (name === null || name.length === 0 || name.length > MAX_VIEW_NAME) return fail('invalid_input')
  if (input.dataSourceId !== undefined && (typeof input.dataSourceId !== 'string' || !isUuid(input.dataSourceId))) return fail('invalid_input')

  return withCommandTransaction(async (tx) => {
    const gate = await openDatabaseIn(tx, ctx, databaseId)
    if (gate === null) return fail('not_found')
    const denied = editDenied(gate)
    if (denied !== null) return fail(denied)

    // 소유한 살아 있는 소스만 — 붙인 소스(다른 데이터베이스의 행)에 응답을 쓰게 두지 않는다
    const source = await tx.queryMaybe<{ id: string }>(
      `SELECT ds.id FROM database_data_source dds JOIN data_source ds ON ds.id = dds.data_source_id
        WHERE dds.database_id = $1 AND ds.owner_database_id = $1 AND ds.lifecycle = 'live'
          AND ($2::uuid IS NULL OR ds.id = $2::uuid)
        ORDER BY dds.order_idx, ds.id LIMIT 1`,
      [databaseId, (input.dataSourceId as string | undefined) ?? null],
    )
    if (source === null) return fail('not_found')

    const last = await tx.queryMaybe<{ order_idx: string }>(
      `SELECT order_idx FROM view WHERE database_id = $1 AND owner_kind = 'database_view' ORDER BY order_idx DESC LIMIT 1`,
      [databaseId],
    )
    const viewId = randomUUID()
    await tx.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, $4, 'form', $5, '{}'::jsonb, now(), now())`,
      [viewId, databaseId, source.id, name, orderKeyBetween(last?.order_idx ?? null, null)],
    )
    await tx.query(
      `INSERT INTO view_property (view_id, property_id, visible, order_idx)
       SELECT $1, p.id, true, p.order_idx FROM property p WHERE p.data_source_id = $2 AND p.deleted_at IS NULL`,
      [viewId, source.id],
    )
    await tx.query(`INSERT INTO form_view (view_id, updated_by) VALUES ($1, $2)`, [viewId, ctx.userId])
    // 첫 질문 — 제목(응답의 이름 칸)
    await tx.query(
      `INSERT INTO form_question (view_id, property_id, order_key)
       SELECT $1, p.id, $3 FROM property p WHERE p.data_source_id = $2 AND p.type = 'title' AND p.deleted_at IS NULL LIMIT 1`,
      [viewId, source.id, orderKeyBetween(null, null)],
    )
    const form = await openFormIn(tx, ctx, viewId)
    if (form === null) return fail('not_found')
    return { ok: true, value: await readFormIn(tx, ctx, form) } as const
  })
}

// ── 설정 ──────────────────────────────────────────────────────────────

const TEXT_FIELDS = [
  ['title', 'title', LIMITS.title],
  ['description', 'description', LIMITS.description],
  ['submitLabel', 'submit_label', LIMITS.submitLabel],
  ['confirmationTitle', 'confirmation_title', LIMITS.confirmationTitle],
  ['confirmationBody', 'confirmation_body', LIMITS.confirmationBody],
] as const

/** 글 칸 — 앞뒤 공백을 걷고 비면 null(기본 문구를 쓴다). 길이를 넘으면 undefined(틀렸다). */
function normalizeText(raw: unknown, max: number): string | null | undefined {
  if (raw === null) return null
  if (typeof raw !== 'string') return undefined
  const text = raw.trim()
  if (text === '') return null
  return text.length > max ? undefined : text
}

/**
 * 폼의 설정을 고친다 — 글 칸은 구조를 고치는 사람, **공개 · 닫기 · 응답자에게 줄 권한(7b-4 · 정본 ⑫)**은 `manage_perm`(정본 ③). 공개로
 * 처음 열 때 토큰을 만든다 · 닫아도 토큰은 남는다(다시 열면 같은 주소). 공개 · 닫기 · 응답자 권한은 감사 로그(`page.publish_changed` —
 * 웹 게시와 같은 종류).
 */
export async function updateFormSettings(ctx: SessionContext, viewId: string, patch: unknown): Promise<FormResult<FormDetail>> {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return fail('invalid_input')
  const input = patch as Record<string, unknown>
  const known = new Set<string>([...TEXT_FIELDS.map(([key]) => key), 'access', 'maxResponses', 'closesAt', 'onePerRespondent', 'respondentAccess'])
  if (Object.keys(input).length === 0 || Object.keys(input).some((key) => !known.has(key))) return fail('invalid_input')
  if (input.access !== undefined && !(FORM_ACCESS as readonly unknown[]).includes(input.access)) return fail('invalid_input')
  if ('respondentAccess' in input && input.respondentAccess !== null && !(RESPONDENT_ACCESS as readonly unknown[]).includes(input.respondentAccess)) {
    return fail('invalid_input')
  }
  const sets: { column: string; value: string | number | boolean | null }[] = []
  for (const [key, column, max] of TEXT_FIELDS) {
    if (!(key in input)) continue
    const value = normalizeText(input[key], max)
    if (value === undefined) return fail('invalid_input')
    sets.push({ column, value })
  }
  // 응답 상한 · 마감 시각(7b-2 · 정본 ⑩) — 글 칸과 같은 문(구조를 고치는 사람)
  if ('maxResponses' in input) {
    const value = parseMaxResponses(input.maxResponses)
    if (value === undefined) return fail('invalid_input')
    sets.push({ column: 'max_responses', value })
  }
  if ('closesAt' in input) {
    const value = parseClosesAt(input.closesAt)
    if (value === undefined) return fail('invalid_input')
    sets.push({ column: 'closes_at', value })
  }
  // 한 사람당 한 번(7b-3 · 정본 ⑪) — 받는 규칙이다(상한과 같은 문) · 공유와 따로 둔다(웹 공개 폼에 켜 두어도 막지 않는다)
  if ('onePerRespondent' in input) {
    if (typeof input.onePerRespondent !== 'boolean') return fail('invalid_input')
    sets.push({ column: 'one_per_respondent', value: input.onePerRespondent })
  }

  return withCommandTransaction(async (tx) => {
    const gate = await openFormIn(tx, ctx, viewId)
    if (gate === null) return fail('not_found')
    const before = await tx.queryOne<{ access: FormAccess; token: string | null; respondent_access: RespondentAccess | null }>(
      `SELECT access, token, respondent_access FROM form_view WHERE view_id = $1 FOR UPDATE`,
      [viewId],
    )
    const access = input.access as FormAccess | undefined
    const accessChanges = access !== undefined && access !== before.access
    // 응답자에게 줄 권한(7b-4 · 정본 ⑫) — 접근을 나눠 주는 일이라 공개 · 닫기와 같은 문(`manage_perm`)
    const respondentAccess = 'respondentAccess' in input ? (input.respondentAccess as RespondentAccess | null) : undefined
    const respondentChanges = respondentAccess !== undefined && respondentAccess !== before.respondent_access
    if (sets.length > 0) {
      const denied = editDenied(gate)
      if (denied !== null) return fail(denied)
    }
    if (respondentChanges && !can(gate.caps, 'manage_perm')) return fail('forbidden')
    if (accessChanges) {
      if (!can(gate.caps, 'manage_perm')) return fail('forbidden')
      // 웹에 여는 것만 정책을 묻는다 — 닫는 것은 언제나 된다(웹 게시와 같다) · 워크스페이스 멤버만은 밖으로 내보내는 것이 아니다(⑨)
      if (access === 'public') {
        const policy = await readSecurityPolicyIn(tx, ctx.workspaceId)
        if (!policy.allowPublish) return fail(policy.publishingBlocked ? 'publishing_blocked' : 'policy_disabled')
      }
    }

    const params: unknown[] = [viewId, ctx.userId]
    const assignments = sets.map(({ column, value }) => {
      params.push(value)
      return `${column} = $${params.length}`
    })
    if (accessChanges) {
      params.push(access, before.token ?? newPublicToken())
      assignments.push(`access = $${params.length - 1}`, `token = $${params.length}`)
    }
    if (respondentChanges) {
      params.push(respondentAccess)
      assignments.push(`respondent_access = $${params.length}`)
    }
    if (assignments.length > 0) {
      await tx.query(
        `UPDATE form_view SET ${assignments.join(', ')}, updated_by = $2, updated_at = now() WHERE view_id = $1`,
        params,
      )
    }
    if (accessChanges) {
      await recordForContextIn(tx, ctx, 'page.publish_changed', {
        target: { type: 'page', id: gate.databaseId },
        metadata: { change: access === 'public' ? 'form_open' : access === 'workspace' ? 'form_open_workspace' : 'form_close', viewId },
      })
    }
    if (respondentChanges) {
      await recordForContextIn(tx, ctx, 'page.publish_changed', {
        target: { type: 'page', id: gate.databaseId },
        metadata: { change: 'form_respondent_access', viewId, level: respondentAccess },
      })
    }
    return { ok: true, value: await readFormIn(tx, ctx, gate) } as const
  })
}

// ── 질문 ──────────────────────────────────────────────────────────────

/** 받은 조건의 모양 — 틀리면 undefined(근거가 앞에 섰는지 · 연산자가 그 타입의 것인지는 명령이 속성을 읽고 본다). */
function parseShowWhen(raw: unknown): ShowWhen | null | undefined {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const w = raw as Record<string, unknown>
  if (typeof w.propertyId !== 'string' || w.propertyId === '') return undefined
  if (!(SHOW_IF_OPERATORS as readonly unknown[]).includes(w.operator)) return undefined
  const operator = w.operator as ShowIfOperator
  const optionId = w.optionId === undefined || w.optionId === null ? null : w.optionId
  if (needsOption(operator) ? typeof optionId !== 'string' || !isUuid(optionId) : optionId !== null) return undefined
  return { propertyId: w.propertyId, operator, optionId: optionId as string | null }
}

const sameShowWhen = (a: ShowWhen | null, b: ShowWhen | null): boolean =>
  a === null || b === null ? a === b : a.propertyId === b.propertyId && a.operator === b.operator && a.optionId === b.optionId

/**
 * 질문 목록을 통째로 바꾼다 — 순서대로. 같은 속성 두 번 · 받지 않는 타입 · 다른 표의 속성 · 지운 속성은 거부한다(아무것도 바꾸지 않는다).
 * 휴지통의 속성에 걸린 질문 행은 남긴다(되살리면 돌아온다 · 정본 ②) — 새 질문은 그 뒤의 키를 받는다.
 */
export async function setFormQuestions(ctx: SessionContext, viewId: string, raw: unknown): Promise<FormResult<FormDetail>> {
  if (!Array.isArray(raw) || raw.length > MAX_FORM_QUESTIONS) return fail('invalid_input')
  const questions: {
    propertyId: string
    label: string | null
    helpText: string | null
    required: boolean
    showWhen: ShowWhen | null
    maxSelections: number | null
  }[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return fail('invalid_input')
    const q = item as Record<string, unknown>
    if (typeof q.propertyId !== 'string' || q.propertyId === '') return fail('invalid_input')
    if (q.required !== undefined && typeof q.required !== 'boolean') return fail('invalid_input')
    const label = q.label === undefined ? null : normalizeText(q.label, LIMITS.label)
    const helpText = q.helpText === undefined ? null : normalizeText(q.helpText, LIMITS.helpText)
    const showWhen = parseShowWhen(q.showWhen)
    if (label === undefined || helpText === undefined || showWhen === undefined) return fail('invalid_input')
    const maxSelections = q.maxSelections ?? null
    if (maxSelections !== null && (typeof maxSelections !== 'number' || !Number.isInteger(maxSelections) || maxSelections < 1 || maxSelections > MAX_SELECTIONS)) {
      return fail('invalid_input')
    }
    questions.push({ propertyId: q.propertyId, label, helpText, required: q.required === true, showWhen, maxSelections })
  }
  if (new Set(questions.map((q) => q.propertyId)).size !== questions.length) return fail('invalid_input')

  return withCommandTransaction(async (tx) => {
    const gate = await openFormIn(tx, ctx, viewId)
    if (gate === null) return fail('not_found')
    const denied = editDenied(gate)
    if (denied !== null) return fail(denied)
    await tx.query(`SELECT 1 FROM form_view WHERE view_id = $1 FOR UPDATE`, [viewId])

    const ids = questions.map((q) => q.propertyId)
    const live = await tx.query<{ id: string; type: FormQuestionType }>(
      `SELECT id, type FROM property
        WHERE id = ANY($1::text[]) AND data_source_id = $2 AND deleted_at IS NULL AND type::text = ANY($3::text[])`,
      [ids, gate.dataSourceId, FORM_QUESTION_TYPES],
    )
    if (live.length !== ids.length) return fail('unsupported_type')

    // 보이기 조건(7b-5a · 정본 ⑬) — 근거는 이 목록에서 앞에 선 질문 · 연산자는 근거의 타입의 것 · 옵션은 그 속성의 것. 끊어진 조건은
    // 저장하지 않는다
    const typeOf = new Map(live.map((p) => [p.id, p.type]))
    // 최대 선택 수는 다중 선택 질문에만(FQ-1)
    if (questions.some((q) => q.maxSelections !== null && typeOf.get(q.propertyId) !== 'multi_select')) return fail('invalid_input')
    for (const [index, q] of questions.entries()) {
      const when = q.showWhen
      if (when === null) continue
      if (!questions.slice(0, index).some((earlier) => earlier.propertyId === when.propertyId)) return fail('invalid_input')
      if (!operatorsFor(typeOf.get(when.propertyId)!).includes(when.operator)) return fail('invalid_input')
      if (when.optionId !== null) {
        const option = await tx.queryMaybe<{ id: string }>(`SELECT id FROM select_option WHERE id = $1 AND property_id = $2`, [
          when.optionId,
          when.propertyId,
        ])
        if (option === null) return fail('invalid_input')
      }
    }
    // 요금제는 조건을 **더하거나 바꿀 때만** 묻는다 — 지우기 · 그대로 두기는 언제나 된다(내려도 있는 것은 그대로)
    const stored = await tx.query<{
      property_id: string
      show_if_property_id: string | null
      show_if_operator: ShowIfOperator | null
      show_if_option_id: string | null
      max_selections: number | null
    }>(`SELECT property_id, show_if_property_id, show_if_operator, show_if_option_id, max_selections FROM form_question WHERE view_id = $1`, [viewId])
    const before = new Map(stored.map((row) => [row.property_id, showWhenOf(row)]))
    const storedMax = new Map(stored.map((row) => [row.property_id, row.max_selections]))
    const changes = questions.some((q) => q.showWhen !== null && !sameShowWhen(q.showWhen, before.get(q.propertyId) ?? null))
    if (changes && !(await entitlement(ctx.workspaceId, 'form.logic', tx))) return fail('plan_required')

    // 살아 있는 속성의 질문만 지우고(휴지통의 것은 남긴다) 새 목록을 그 뒤에 넣는다
    await tx.query(
      `DELETE FROM form_question q USING property p
        WHERE q.view_id = $1 AND p.id = q.property_id AND p.deleted_at IS NULL`,
      [viewId],
    )
    const kept = await tx.queryMaybe<{ order_key: string }>(
      `SELECT order_key FROM form_question WHERE view_id = $1 ORDER BY order_key DESC LIMIT 1`,
      [viewId],
    )
    let previous = kept?.order_key ?? null
    for (const q of questions) {
      const key = orderKeyBetween(previous, null)
      await tx.query(
        `INSERT INTO form_question (view_id, property_id, order_key, label, help_text, required, show_if_property_id, show_if_operator, show_if_option_id,
                                    max_selections)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          viewId,
          q.propertyId,
          key,
          q.label,
          q.helpText,
          q.required,
          q.showWhen?.propertyId ?? null,
          q.showWhen?.operator ?? null,
          q.showWhen?.optionId ?? null,
          // 타입이 바뀌어 다중 선택이 아니게 된 질문의 값은 남긴다(쓰지 않는다)
          typeOf.get(q.propertyId) === 'multi_select' ? q.maxSelections : (storedMax.get(q.propertyId) ?? null),
        ],
      )
      previous = key
    }
    await tx.query(`UPDATE form_view SET updated_by = $2, updated_at = now() WHERE view_id = $1`, [viewId, ctx.userId])
    return { ok: true, value: await readFormIn(tx, ctx, gate) } as const
  })
}
