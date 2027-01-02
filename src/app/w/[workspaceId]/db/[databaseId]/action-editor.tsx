'use client'

/**
 * 액션 편집 — 버튼 설정 · DB automation 편집기가 함께 쓰는 부품 (자동화 5a-3 · 5a-4 · 5b-3b · 5c-3a · F-08-07 · F-08-09 · F-08-13)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑥ ⑨ ⑩ ⑪ ⑭ · DB automation — 화면 ② ⓓ
 *
 * 고치는 액션은 아래와 알림 보내기(`notify-editor.tsx`) · 페이지 · 주소 열기(`open-editor.tsx` · BO-1 · 버튼에서만)다.
 *
 *   - **값 바꾸기**(`edit_property`) — 일하는 행(버튼은 누른 행 · DB automation 은 트리거된 행)의 속성을 고르고 그 타입의 값을 넣는다
 *     (숫자 · 체크 · 선택 · 상태 · 글 · 날짜).
 *   - **다른 표에 행 추가**(`add_page_to`) — 대상 표(이 표도 된다) · 그 표의 템플릿 · 그 표의 값. 템플릿을 고르면 "템플릿이 정한 칸은
 *     템플릿 값이 이긴다"를 한 줄로 알린다(08 — 직관과 반대다).
 *   - **조건에 맞는 행 고치기**(`edit_pages_in` · EP-1) — 고칠 표 · 조건(`edit-rows-editor.tsx`) · 바꿀 값.
 *   값 칸 옆에서 **출처**를 고른다(⑯) — 값(고정) · 지금(날짜일 때) · 일하는 행의 ‹속성›(같은 타입 · 선택지 제외 — 서버의 저장 검사와 같은 규칙).
 *   - **블록 넣기**(`insert_blocks` · ⑱ — 버튼 블록에서만 · `allowInsertBlocks`) — 자리(버튼 아래 · 페이지 끝)와 **줄 목록**(타입 · 글). v1 은 한
 *     단계 · 평문이다 — 자식 · 서식이 든 저장값은 고치지 않고 남긴다(모르는 액션과 같다).
 *   - **웹훅 보내기**(`send_webhook` · ⑭) — 받는 주소 · 헤더 · 보낼 속성. 서버는 저장된 주소 · 헤더 값을 주지 않는다(봉인 · ⑫) — 힌트만
 *     보이고 **비워 두면 그대로**다(읽을 때 받은 `ref` 를 `keep` 으로 돌려준다).
 *
 * 속성은 보기의 컬럼이 아니라 **그 표의 스키마**에서 고른다(숨긴 속성도 — ⑪). 그 밖의 액션은 요약으로 서고 저장할 때 **그대로 남는다** —
 * 화면이 모르는 액션을 지우지 않는다(지우기 단추로만 지운다). 판정은 서버에 있다 — 저장하면 서버가 대어 보고, 틀리면 몇 번째 액션의
 * 무엇인지 말한다(부르는 쪽이 그린다).
 *
 * 재료(표마다의 속성 · 템플릿 · 데이터베이스 목록)는 이 부품이 읽는다 — 이 표와, 초안이 가리키는 다른 표를 처음 볼 때 한 번.
 */

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'

import type { FilterNode } from '@/lib/database/filter'
import type { PropertySummary } from '@/lib/database/property-schema'
import type { DatabaseListItem } from '@/lib/database/database'
import { emptyValue, isAutomationCellType, type CellValue, type MvpPropertyType, type SelectOption } from '@/lib/database/property-types'
import { textRun, toPlainText } from '@/lib/contracts/rich-text'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { actionNeedsRow } from '@/lib/automation/row-need'
import { useDatabaseSearch } from './use-database-search'
import type { OpenDraftTarget } from './open-editor'
import type { ConfirmDraftValue } from './confirm-editor'

/** 알림 보내기의 편집 칸(AN-2 · ③) — 지연 로드: 그 액션을 그릴 때만 받는다(데이터베이스 화면의 번들 예산). `other` 로 서서 설정을 그대로 주고받는다. */
const NotifyEditor = dynamic(() => import('./notify-editor'))
/** 웹훅의 편집 칸도 같은 까닭으로 지연 로드한다(AN-2 — 알림 보내기 조각이 번들 예산을 넘기지 않게 · 웹훅은 드물게 고친다). */
const Webhook = dynamic(() => import('./webhook-editor'))
/** 페이지 · 주소 열기의 편집 칸(BO-1) — 그 액션을 그릴 때만 받는다. */
const OpenEditor = dynamic(() => import('./open-editor'))
/** 실행 전에 묻기의 편집 칸(CQ-1) — 그 액션을 그릴 때만 받는다. */
const ConfirmEditor = dynamic(() => import('./confirm-editor'))
/** 날짜 값 — 날짜 고르개(DE-2). 날짜 칸을 그릴 때만 받는다. */
const DateValueField = dynamic(() => import('./date-value-field'))
/** 조건에 맞는 행 고치기의 조건 칸(EP-1) — 그 액션을 그릴 때만 받는다. */
const EditRowsCondition = dynamic(() => import('./edit-rows-editor'))

/** 동적 값의 출처(⑯ — 서버 `DynamicSource` 와 같은 모양). */
type Source = { readonly kind: 'now' } | { readonly kind: 'row_property'; readonly propertyId: string } | { readonly kind: 'actor' } | { readonly kind: 'formula'; readonly expression: string }
/** 수식 슬롯이 받는 속성 타입과 그 결과 타입 이름(서버 `formulaTypeForSlotTarget` 과 같다 · VS-2). */
const FORMULA_RESULT_LABEL: Readonly<Record<string, string>> = { number: '수', title: '글', rich_text: '글', url: '글', email: '글', phone_number: '글', checkbox: '참거짓', date: '날짜' }
/** 셀 초안 — 고정 값 또는 동적 값(서버 `ActionCell` 과 같은 모양). */
type CellDraft = { readonly propertyId: string; readonly value: CellValue } | { readonly propertyId: string; readonly from: Source }
/** 일하는 행의 속성으로 채울 수 없는 타입 — 옵션이 속성마다 다르다(서버와 같다). */
const NOT_COPYABLE: ReadonlySet<string> = new Set(['select', 'status'])
/** 헤더 초안 — 저장된 것(`saved`)은 값을 모른다: 비워 두면 서버가 옮긴다. */
export type HeaderDraft = { readonly name: string; readonly value: string; readonly saved: boolean }
export type ActionDraft =
  | { readonly kind: 'edit'; readonly cells: readonly CellDraft[] }
  | { readonly kind: 'add'; readonly dataSourceId: string; readonly templateId: string | null; readonly cells: readonly CellDraft[] }
  /** 조건에 맞는 행 고치기(EP-1). 조건 화면은 `edit-rows-editor.tsx`. */
  | { readonly kind: 'editRows'; readonly dataSourceId: string; readonly filter: FilterNode | null; readonly cells: readonly CellDraft[] }
  | { readonly kind: 'insert'; readonly position: 'below' | 'bottom'; readonly rows: readonly InsertRow[] }
  /** `ref` · `urlHint` 는 저장된 것 — 새 웹훅이면 null. `url` 은 새로 친 주소(비면 그대로). */
  | {
      readonly kind: 'webhook'
      readonly ref: string | null
      readonly urlHint: string | null
      /** 서명 키를 만든 날(WH-1) — 키는 서버가 다시 주지 않는다. 보낼 때는 쓰지 않는다(서버가 `keep` 으로 옮긴다). */
      readonly signedAt: string | null
      readonly url: string
      readonly headers: readonly HeaderDraft[]
      readonly properties: readonly string[]
    }
  /** 페이지 · 주소 열기(BO-1 — 버튼에서만). */
  | { readonly kind: 'open'; readonly target: OpenDraftTarget }
  /** 실행 전에 묻기(CQ-1 — 버튼에서만 · 하나 · 언제나 맨 앞). */
  | ({ readonly kind: 'confirm' } & ConfirmDraftValue)
  /** 이 편집기가 고치지 않는 액션 — 받은 그대로 다시 보낸다. */
  | { readonly kind: 'other'; readonly raw: api.ButtonActionJson }

/** 값을 넣을 수 있는 속성(셀 타입) — 이름 · 타입 · 선택지. */
export type Field = { readonly id: string; readonly name: string; readonly type: MvpPropertyType; readonly options: readonly SelectOption[] }
/** 표 하나의 값 칸 재료 — 속성들과 템플릿들. */
type Table = { readonly fields: readonly Field[]; readonly peopleFields: readonly Field[]; readonly templates: readonly { readonly id: string; readonly title: string }[] }

/** 넣을 줄 — 타입과 평문(⑱ — v1 은 한 단계). */
type InsertRow = { readonly type: string; readonly text: string }
/** 넣을 수 있는 타입과 이름(서버 `INSERTABLE_BLOCK_TYPES` 의 글 계열 — 블록 수식은 입력창이 따로라 v1 화면에서 뺐다). */
const INSERT_TYPES: readonly { readonly type: string; readonly label: string }[] = [
  { type: 'paragraph', label: '텍스트' },
  { type: 'heading_1', label: '제목 1' },
  { type: 'heading_2', label: '제목 2' },
  { type: 'heading_3', label: '제목 3' },
  { type: 'bulleted_list_item', label: '글머리 목록' },
  { type: 'numbered_list_item', label: '번호 목록' },
  { type: 'to_do', label: '할 일' },
  { type: 'toggle', label: '토글' },
  { type: 'quote', label: '인용' },
  { type: 'callout', label: '콜아웃' },
  { type: 'divider', label: '구분선' },
  { type: 'code', label: '코드' },
]
/** 넣을 줄의 상한(서버 `MAX_INSERT_BLOCKS` 와 같다). */
const MAX_INSERT_ROWS = 50

/** 저장된 블록을 줄 목록으로 — 한 단계 · 평문 · 아는 타입 · 다른 칸이 없을 때만. 아니면 null(고치지 않고 남긴다). */
function rowsOf(blocks: unknown): InsertRow[] | null {
  if (!Array.isArray(blocks)) return null
  const rows: InsertRow[] = []
  for (const b of blocks as { type?: unknown; title?: unknown; properties?: unknown; format?: unknown; children?: unknown }[]) {
    if (typeof b !== 'object' || b === null || typeof b.type !== 'string' || !INSERT_TYPES.some((t) => t.type === b.type)) return null
    if (Array.isArray(b.children) && b.children.length > 0) return null
    if (typeof b.properties === 'object' && b.properties !== null && Object.keys(b.properties).length > 0) return null
    if (typeof b.format === 'object' && b.format !== null && Object.keys(b.format).length > 0) return null
    const runs = Array.isArray(b.title) ? (b.title as { type?: unknown; plain_text?: unknown; href?: unknown; annotations?: Record<string, unknown> }[]) : []
    // 서식 · 링크 · 멘션이 든 글은 평문 칸으로 옮기면 잃는다
    const plain = runs.every(
      (r) => r.type === 'text' && (r.href ?? null) === null && Object.entries(r.annotations ?? {}).every(([k, v]) => (k === 'color' ? v === 'default' : v === false)),
    )
    if (!plain) return null
    rows.push({ type: b.type, text: runs.map((r) => String(r.plain_text ?? '')).join('') })
  }
  return rows
}

/** 줄 목록을 넣을 블록으로 — 줄마다 새 id(서버가 누를 때 다시 새 id 로 복제한다). */
const blocksOf = (rows: readonly InsertRow[]) =>
  rows.map((r) => ({
    id: crypto.randomUUID(),
    type: r.type,
    title: r.type === 'divider' || r.text === '' ? [] : [textRun(r.text)],
    properties: {},
    format: {},
    children: [],
  }))

const OTHER_LABEL: Record<string, string> = {
  insert_blocks: '블록 넣기',
  define_variables: '변수 정하기',
  send_notification: '알림 보내기',
}

export const toDraft = (action: api.ButtonActionJson): ActionDraft => {
  const c = action.config
  if (action.type === 'edit_property' && Array.isArray(c.cells)) return { kind: 'edit', cells: c.cells as CellDraft[] }
  if (action.type === 'add_page_to' && typeof c.dataSourceId === 'string' && Array.isArray(c.cells)) {
    return { kind: 'add', dataSourceId: c.dataSourceId, templateId: typeof c.templateId === 'string' ? c.templateId : null, cells: c.cells as CellDraft[] }
  }
  if (action.type === 'edit_pages_in' && typeof c.dataSourceId === 'string' && Array.isArray(c.cells)) {
    return { kind: 'editRows', dataSourceId: c.dataSourceId, filter: (c.filter ?? null) as FilterNode | null, cells: c.cells as CellDraft[] }
  }
  if (action.type === 'send_webhook' && typeof c.ref === 'string') {
    const headers = Array.isArray(c.headers)
      ? c.headers.flatMap((h): HeaderDraft[] => (typeof h === 'object' && h !== null && 'name' in h ? [{ name: String(h.name), value: '', saved: true }] : []))
      : []
    return {
      kind: 'webhook',
      ref: c.ref,
      urlHint: typeof c.urlHint === 'string' ? c.urlHint : null,
      signedAt: typeof c.signedAt === 'string' ? c.signedAt : null,
      url: '',
      headers,
      properties: Array.isArray(c.properties) ? c.properties.filter((p): p is string => typeof p === 'string') : [],
    }
  }
  if (action.type === 'open_page_or_url' && typeof c.target === 'object' && c.target !== null) {
    return { kind: 'open', target: c.target as OpenDraftTarget }
  }
  if (action.type === 'show_confirmation' && typeof c.text === 'string') {
    return { kind: 'confirm', text: c.text, confirmLabel: String(c.confirmLabel ?? ''), cancelLabel: String(c.cancelLabel ?? '') }
  }
  if (action.type === 'insert_blocks' && (c.position === 'below' || c.position === 'bottom')) {
    const rows = rowsOf(c.blocks)
    if (rows !== null) return { kind: 'insert', position: c.position, rows }
  }
  return { kind: 'other', raw: action }
}
/**
 * 웹훅 초안을 보낼 모양으로 — 새 주소가 있으면 `url`, 저장된 것이 있으면 `keep`(둘 다 있으면 주소는 새 것 · 헤더 값은 옮길 수 있다).
 * 저장된 헤더의 값을 비웠으면 이름만 — 서버가 옮긴다(⑫).
 */
const webhookAction = (draft: Extract<ActionDraft, { kind: 'webhook' }>): api.ButtonActionJson => {
  const url = draft.url.trim()
  return {
    type: 'send_webhook',
    config: {
      v: 1,
      ...(url !== '' || draft.ref === null ? { url } : {}),
      ...(draft.ref === null ? {} : { keep: draft.ref }),
      headers: draft.headers.map((h) => (h.value === '' && h.saved ? { name: h.name } : { name: h.name, value: h.value })),
      properties: draft.properties,
    },
  }
}

export const toAction = (draft: ActionDraft): api.ButtonActionJson =>
  draft.kind === 'edit'
    ? { type: 'edit_property', config: { v: 1, cells: draft.cells } }
    : draft.kind === 'add'
      ? { type: 'add_page_to', config: { v: 1, dataSourceId: draft.dataSourceId, cells: draft.cells, templateId: draft.templateId } }
      : draft.kind === 'editRows'
        ? { type: 'edit_pages_in', config: { v: 1, dataSourceId: draft.dataSourceId, filter: draft.filter, cells: draft.cells } }
      : draft.kind === 'webhook'
        ? webhookAction(draft)
        : draft.kind === 'insert'
          ? { type: 'insert_blocks', config: { v: 1, position: draft.position, blocks: blocksOf(draft.rows) } }
          : draft.kind === 'open'
            ? { type: 'open_page_or_url', config: { v: 1, target: draft.target } }
            : draft.kind === 'confirm'
              ? { type: 'show_confirmation', config: { v: 1, text: draft.text, confirmLabel: draft.confirmLabel, cancelLabel: draft.cancelLabel } }
              : draft.raw

const fieldsOf = (properties: readonly PropertySummary[]): Field[] =>
  properties.flatMap((p) => (isAutomationCellType(p.type) ? [{ id: p.id, name: p.name, type: p.type, options: p.options ?? [] }] : []))

/** 사람 속성 — 값 슬롯 `actor`(누른 사람 · 트리거한 사람)의 받는 칸으로만 고를 수 있다(VS-1 · 서버 저장 검사와 같다). */
const peopleFieldsOf = (properties: readonly PropertySummary[]): Field[] =>
  properties.flatMap((p) => (p.type === 'people' ? [{ id: p.id, name: p.name, type: 'people' as const, options: [] }] : []))

/**
 * 액션 목록 편집 — 초안은 부르는 쪽이 들고 있다(저장도 부르는 쪽).
 *
 * @param editLabel 값 바꾸기의 이름 — 버튼은 "이 행의 값 바꾸기", DB automation 은 "트리거된 행의 값 바꾸기"
 * @param allowInsertBlocks 블록 넣기를 세우는가 — 버튼 블록만(⑱ · 서버도 그 밖은 거절한다)
 * @param forButton 누르는 사람이 있어야 하는 액션(여는 것 · 실행 전에 묻기)을 세우는가 — 버튼만(서버도 DB automation 에서는 거절한다)
 * @param rowLabel 일하는 행의 이름 — 버튼은 "누른 행", DB automation 은 "트리거된 행"(값의 출처 목록에 쓴다)
 * @param dataSourceId 일하는 행의 표 — 버튼 블록처럼 **일하는 행이 없으면 빈 글**(정본 ⑰): 값 바꾸기 · 보낼 속성이 서지 않고, 다른 표에 행 추가의
 *   기본 대상은 데이터베이스 목록의 첫 표다
 * @param testIdPrefix 검사가 잡는 이름의 앞 — 버튼은 `db-button`(5a-3 · 5a-4 의 e2e 가 그대로 잡는다)
 */
export function ActionListEditor({
  workspaceId,
  dataSourceId,
  drafts,
  onChange,
  editLabel,
  rowLabel,
  testIdPrefix,
  allowInsertBlocks = false,
  forButton = false,
  rowless = false,
  makeWebhookKey,
}: {
  workspaceId: string
  dataSourceId: string
  drafts: readonly ActionDraft[]
  onChange: (drafts: readonly ActionDraft[]) => void
  editLabel: string
  rowLabel: string
  testIdPrefix: string
  allowInsertBlocks?: boolean
  forButton?: boolean
  /** 일하는 행이 없다(정한 시각 트리거 · AE-1) — 행을 고치거나 읽는 액션 · 칸을 세우지 않고, 이미 있는 것은 까닭을 말한다. 표는 있다. */
  rowless?: boolean
  /** 웹훅 서명 키 만들기(WH-1) — 저장된 웹훅(`ref` 가 있다)에서만 서는 칸. 주지 않으면 칸이 서지 않는다(DB automation 만 준다). */
  makeWebhookKey?: (ref: string) => Promise<api.ApiResult<{ readonly key: string; readonly signedAt: string }>>
}) {
  const p = testIdPrefix
  /**
   * 고를 수 있는 표 — 읽는 동안은 null 이다. 그동안에도 "+ 다른 표에 행 추가" 의 자리를 잡아 둔다(눌리지 않게): 목록이 온 뒤에 단추가
   * 끼어들면 그 오른쪽 단추들이 손 밑에서 밀려 다른 단추가 눌린다(전체 e2e 가 "+ 블록 넣기" 대신 이것을 눌러 찾았다).
   */
  const [databases, setDatabases] = useState<readonly DatabaseListItem[] | null>(null)
  /** 표마다의 값 칸 재료 — 처음 볼 때 읽어 둔다. */
  const [tables, setTables] = useState<Readonly<Record<string, Table>>>({})

  useEffect(() => {
    let alive = true
    void panelsApi.listDatabases(workspaceId).then((dbs) => {
      if (alive) setDatabases(dbs.ok ? dbs.value : [])
    })
    return () => {
      alive = false
    }
  }, [workspaceId])

  // 이 표와 초안이 가리키는 표 중 아직 읽지 않은 것
  const missing = [...new Set([dataSourceId, ...drafts.flatMap((d) => (d.kind === 'add' || d.kind === 'editRows' ? [d.dataSourceId] : []))])]
    .filter((id) => id !== '' && tables[id] === undefined)
    .join(',')
  useEffect(() => {
    if (missing === '') return
    let alive = true
    for (const id of missing.split(',')) {
      void Promise.all([panelsApi.readProperties(workspaceId, id), panelsApi.listTemplates(workspaceId, id)]).then(([props, templates]) => {
        if (!alive) return
        setTables((prev) =>
          prev[id] !== undefined
            ? prev
            : {
                ...prev,
                [id]: {
                  fields: props.ok ? fieldsOf(props.value) : [],
                  peopleFields: props.ok ? peopleFieldsOf(props.value) : [],
                  templates: templates.ok ? templates.value.map((t) => ({ id: t.id, title: t.title })) : [],
                },
              },
        )
      })
    }
    return () => {
      alive = false
    }
  }, [workspaceId, missing])

  const update = (index: number, next: ActionDraft | null) =>
    onChange(next === null ? drafts.filter((_, i) => i !== index) : drafts.map((d, i) => (i === index ? next : d)))
  // 일하는 행이 없으면 그 행의 속성은 고를 것이 아니다 — 다른 표에 행 추가의 기본 대상은 그대로 이 표다
  const own = rowless ? [] : (tables[dataSourceId]?.fields ?? [])
  const ownPeople = rowless ? [] : (tables[dataSourceId]?.peopleFields ?? [])
  const actorLabel = rowless ? '만든 사람' : rowLabel === '트리거된 행' ? '트리거한 사람' : '누른 사람'

  return (
    <div className="flex flex-col gap-2">
      {drafts.length === 0 && <p className="text-neutral-500">아직 할 일이 없습니다.</p>}
      <ol className="flex flex-col gap-2">
        {drafts.map((draft, index) => (
          <li key={index} data-testid={`${p}-action`} data-kind={draft.kind} className="rounded border border-neutral-200 p-2 dark:border-neutral-700">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-medium">
                {index + 1}.{' '}
                {draft.kind === 'edit'
                  ? editLabel
                  : draft.kind === 'add'
                    ? '다른 표에 행 추가'
                    : draft.kind === 'editRows'
                      ? '조건에 맞는 행 고치기'
                    : draft.kind === 'webhook'
                      ? '웹훅 보내기'
                      : draft.kind === 'insert'
                        ? '블록 넣기'
                        : draft.kind === 'open'
                          ? '페이지 · 주소 열기'
                          : draft.kind === 'confirm'
                            ? '실행 전에 묻기'
                            : (OTHER_LABEL[draft.raw.type] ?? draft.raw.type)}
              </span>
              <button type="button" data-testid={`${p}-action-remove`} onClick={() => update(index, null)} className="text-neutral-500 hover:text-danger">
                지우기
              </button>
            </div>
            {rowless && actionNeedsRow(toAction(draft)) ? (
              <p role="note" data-testid={`${p}-needs-row`} className="text-warning">
                정한 시각에는 트리거된 행이 없어 이 액션을 쓸 수 없습니다 — 지우고 다시 넣으세요.
              </p>
            ) : (
              <>
            {draft.kind === 'other' &&
              (draft.raw.type === 'send_notification' ? (
                <NotifyEditor
                  p={p}
                  workspaceId={workspaceId}
                  dataSourceId={rowless ? '' : dataSourceId}
                  config={draft.raw.config}
                  onChange={(config) => update(index, { kind: 'other', raw: { type: 'send_notification', config } })}
                />
              ) : (
                <p className="text-neutral-500">이 편집기에서는 고치지 않습니다 — 저장해도 그대로 남습니다.</p>
              ))}
            {draft.kind === 'edit' && (
              <Cells p={p} fields={own} peopleFields={ownPeople} actorLabel={actorLabel} sources={own} rowLabel={rowLabel} cells={draft.cells} require onChange={(cells) => update(index, { ...draft, cells })} />
            )}
            {draft.kind === 'webhook' && <Webhook p={p} fields={own} draft={draft} onChange={(next) => update(index, next)} makeKey={makeWebhookKey} />}
            {draft.kind === 'insert' && <InsertRows p={p} draft={draft} onChange={(next) => update(index, next)} />}
            {draft.kind === 'open' && (
              <OpenEditor
                p={p}
                workspaceId={workspaceId}
                target={draft.target}
                canCreated={drafts.slice(0, index).some((d) => d.kind === 'add')}
                onChange={(target) => update(index, { kind: 'open', target })}
              />
            )}
            {draft.kind === 'confirm' && <ConfirmEditor p={p} value={draft} onChange={(next) => update(index, { ...next, kind: 'confirm' })} />}
            {draft.kind === 'editRows' && (
              <div className="flex flex-col gap-1">
                <RowTargetSelect
                  workspaceId={workspaceId}
                  p={p}
                  label="고칠 표"
                  ownId={dataSourceId}
                  value={draft.dataSourceId}
                  initial={databases}
                  // 표를 바꾸면 조건 · 값은 그 표의 것이 아니다
                  onPick={(id) => update(index, { kind: 'editRows', dataSourceId: id, filter: null, cells: [] })}
                />
                <EditRowsCondition
                  key={draft.dataSourceId}
                  p={p}
                  workspaceId={workspaceId}
                  dataSourceId={draft.dataSourceId}
                  filter={draft.filter}
                  currentPage={!rowless}
                  onChange={(filter) => update(index, { ...draft, filter })}
                />
                <Cells
                  p={p}
                  fields={tables[draft.dataSourceId]?.fields ?? []}
                  peopleFields={tables[draft.dataSourceId]?.peopleFields ?? []}
                  actorLabel={actorLabel}
                  sources={own}
                  rowLabel={rowLabel}
                  cells={draft.cells}
                  require={false}
                  noFormula={rowless}
                  onChange={(cells) => update(index, { ...draft, cells })}
                />
              </div>
            )}
            {draft.kind === 'add' && (
              <div className="flex flex-col gap-1">
                <RowTargetSelect
                  workspaceId={workspaceId}
                  p={p}
                  ownId={dataSourceId}
                  value={draft.dataSourceId}
                  initial={databases}
                  onPick={(id) => update(index, { kind: 'add', dataSourceId: id, templateId: null, cells: [] })}
                />
                <label className="flex items-center gap-1">
                  <span className="w-10 shrink-0 text-neutral-500">템플릿</span>
                  <select
                    aria-label="새 행의 템플릿"
                    data-testid={`${p}-template`}
                    value={draft.templateId ?? ''}
                    onChange={(e) => update(index, { ...draft, templateId: e.target.value === '' ? null : e.target.value })}
                    className="min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    <option value="">(템플릿 없음)</option>
                    {(tables[draft.dataSourceId]?.templates ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title || '제목 없음'}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.templateId !== null && (
                  <p data-testid={`${p}-template-note`} className="text-warning">
                    템플릿이 정한 칸은 템플릿 값이 이깁니다 — 아래 값은 템플릿이 비운 칸에만 들어갑니다.
                  </p>
                )}
                <Cells
                  p={p}
                  fields={tables[draft.dataSourceId]?.fields ?? []}
                  peopleFields={tables[draft.dataSourceId]?.peopleFields ?? []}
                  actorLabel={actorLabel}
                  sources={own}
                  rowLabel={rowLabel}
                  cells={draft.cells}
                  require={false}
                  noFormula={rowless}
                  onChange={(cells) => update(index, { ...draft, cells })}
                />
              </div>
            )}
              </>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-1">
        {own.length > 0 && (
          <button
            type="button"
            data-testid={`${p}-add-action`}
            onClick={() => onChange([...drafts, { kind: 'edit', cells: [{ propertyId: own[0].id, value: emptyValue(own[0].type) }] }])}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + {editLabel}
          </button>
        )}
        {(dataSourceId !== '' || databases === null || databases.length > 0) && (
          <button
            type="button"
            data-testid={`${p}-add-row-action`}
            disabled={dataSourceId === '' && databases === null}
            onClick={() => {
              const target = dataSourceId !== '' ? dataSourceId : databases?.[0]?.dataSourceId
              if (target !== undefined) onChange([...drafts, { kind: 'add', dataSourceId: target, templateId: null, cells: [] }])
            }}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + 다른 표에 행 추가
          </button>
        )}
        {(dataSourceId !== '' || databases === null || databases.length > 0) && (
          <button
            type="button"
            data-testid={`${p}-add-edit-rows-action`}
            disabled={dataSourceId === '' && databases === null}
            onClick={() => {
              const target = dataSourceId !== '' ? dataSourceId : databases?.[0]?.dataSourceId
              if (target !== undefined) onChange([...drafts, { kind: 'editRows', dataSourceId: target, filter: null, cells: [] }])
            }}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + 조건에 맞는 행 고치기
          </button>
        )}
        {allowInsertBlocks && (
          <button
            type="button"
            data-testid={`${p}-add-insert-action`}
            onClick={() => onChange([...drafts, { kind: 'insert', position: 'below', rows: [{ type: 'paragraph', text: '' }] }])}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + 블록 넣기
          </button>
        )}
        <button
          type="button"
          data-testid={`${p}-add-webhook-action`}
          onClick={() => onChange([...drafts, { kind: 'webhook', ref: null, urlHint: null, signedAt: null, url: '', headers: [], properties: [] }])}
          className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          + 웹훅 보내기
        </button>
        <button
          type="button"
          data-testid={`${p}-add-notify-action`}
          onClick={() => onChange([...drafts, { kind: 'other', raw: { type: 'send_notification', config: {} } }])}
          className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          + 알림 보내기
        </button>
        {forButton && !drafts.some((d) => d.kind === 'confirm') && (
          <button
            type="button"
            data-testid={`${p}-add-confirm-action`}
            // 언제나 맨 앞 — 중간에서 물으면 취소해도 앞의 일은 이미 나간 뒤다
            onClick={() => onChange([{ kind: 'confirm', text: '', confirmLabel: '', cancelLabel: '' }, ...drafts])}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + 실행 전에 묻기
          </button>
        )}
        {forButton && !drafts.some((d) => d.kind === 'open') && (
          <button
            type="button"
            data-testid={`${p}-add-open-action`}
            // 앞에 행 추가가 있으면 "방금 만든 페이지" 부터 — 만들고 곧바로 여는 것이 흔한 쓰임이다
            onClick={() => onChange([...drafts, { kind: 'open', target: drafts.some((d) => d.kind === 'add') ? { kind: 'created' } : { kind: 'page', pageId: '' } }])}
            className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            + 페이지 · 주소 열기
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * "다른 표에 행 추가"의 표 고르기(RL-1) — 표가 많으면(목록 상한 200) 이름으로 찾는다. 검색어가 비면 부모가 읽어 둔 첫 목록이다.
 * 고른 표가 검색 결과에 없어도 그 표의 이름을 첫 목록에서 찾아 보인다(고른 값은 검색으로 바뀌지 않는다).
 */
function RowTargetSelect({
  workspaceId,
  p,
  ownId,
  value,
  initial,
  onPick,
  label = '행을 더할 표',
}: {
  /** 고르개의 이름(화면 낭독). */
  label?: string
  workspaceId: string
  p: string
  ownId: string
  value: string
  initial: readonly DatabaseListItem[] | null
  onPick: (dataSourceId: string) => void
}) {
  const search = useDatabaseSearch(workspaceId, true, initial)
  const listed = search.databases ?? []
  const labelOf = (d: DatabaseListItem) =>
    d.dataSourceId === ownId ? `이 표 — ${d.name}` : d.sourceName === null ? d.name : `${d.name} · ${d.sourceName}`
  const known = listed.find((d) => d.dataSourceId === value) ?? (initial ?? []).find((d) => d.dataSourceId === value)
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">찾기</span>
        <input
          type="search"
          value={search.query}
          onChange={(e) => search.setQuery(e.target.value)}
          placeholder="데이터베이스 이름으로 찾기"
          aria-label={`${label} 검색`}
          data-testid={`${p}-target-search`}
          autoComplete="off"
          className="min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
        />
      </label>
      <label className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">표</span>
        <select
          aria-label={label}
          data-testid={`${p}-target`}
          value={value}
          onChange={(e) => onPick(e.target.value)}
          className="min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
        >
          {!listed.some((d) => d.dataSourceId === value) && (
            <option value={value}>{value === ownId ? '이 표' : known !== undefined ? labelOf(known) : '(볼 수 없는 표)'}</option>
          )}
          {listed.map((d) => (
            <option key={d.dataSourceId} value={d.dataSourceId}>
              {labelOf(d)}
            </option>
          ))}
        </select>
      </label>
      {search.capped && <p className="text-neutral-500">표가 많아 일부만 보입니다 — 이름으로 찾아 좁히세요</p>}
    </div>
  )
}

/** 블록 넣기 칸 — 자리 · 줄 목록(⑱). 구분선은 글이 없다. */
function InsertRows({
  p,
  draft,
  onChange,
}: {
  p: string
  draft: Extract<ActionDraft, { kind: 'insert' }>
  onChange: (next: Extract<ActionDraft, { kind: 'insert' }>) => void
}) {
  const box = 'min-w-0 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'
  const setRow = (i: number, next: InsertRow | null) =>
    onChange({ ...draft, rows: next === null ? draft.rows.filter((_, j) => j !== i) : draft.rows.map((r, j) => (j === i ? next : r)) })
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">자리</span>
        <select
          aria-label="넣을 자리"
          data-testid={`${p}-insert-position`}
          value={draft.position}
          onChange={(e) => onChange({ ...draft, position: e.target.value === 'bottom' ? 'bottom' : 'below' })}
          className={box}
        >
          <option value="below">버튼 아래</option>
          <option value="bottom">페이지 끝</option>
        </select>
      </label>
      {draft.rows.map((row, i) => (
        <div key={i} className="flex items-center gap-1" data-testid={`${p}-insert-row`}>
          <select
            aria-label="블록 종류"
            data-testid={`${p}-insert-type`}
            value={row.type}
            onChange={(e) => setRow(i, { ...row, type: e.target.value })}
            className={`${box} max-w-[7rem]`}
          >
            {INSERT_TYPES.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </select>
          {row.type !== 'divider' && (
            <input
              type="text"
              aria-label="넣을 글"
              data-testid={`${p}-insert-text`}
              value={row.text}
              onChange={(e) => setRow(i, { ...row, text: e.target.value })}
              className={`${box} flex-1`}
            />
          )}
          {draft.rows.length > 1 && (
            <button type="button" aria-label="이 줄 빼기" onClick={() => setRow(i, null)} className="px-1 text-neutral-400 hover:text-danger">
              ×
            </button>
          )}
        </div>
      ))}
      {draft.rows.length < MAX_INSERT_ROWS && (
        <button
          type="button"
          data-testid={`${p}-insert-add-row`}
          onClick={() => onChange({ ...draft, rows: [...draft.rows, { type: 'paragraph', text: '' }] })}
          className="self-start text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
        >
          + 줄
        </button>
      )}
    </div>
  )
}

/** 출처 고르기의 값 — `literal` · `now` · `row:{속성 id}`. */
const sourceKey = (cell: CellDraft): string =>
  'from' in cell ? (cell.from.kind === 'now' ? 'now' : cell.from.kind === 'actor' ? 'actor' : cell.from.kind === 'formula' ? 'formula' : `row:${cell.from.propertyId}`) : 'literal'

/**
 * 값 목록 — 속성 고르기 + 출처(⑯) + 그 타입의 값 칸. `require` 면 마지막 하나는 뺄 수 없다(값 바꾸기는 값이 하나 이상).
 *
 * @param sources 일하는 행의 표의 속성 — 동적 값의 원본(다른 표에 행 추가여도 이 표다)
 */
function Cells({
  p,
  fields: ownFields,
  peopleFields,
  actorLabel,
  sources,
  rowLabel,
  cells,
  require,
  noFormula = false,
  onChange,
}: {
  p: string
  fields: readonly Field[]
  /** 사람 속성 — 출처가 실행한 사람(`actor`)일 때만 받는 칸이 된다. */
  peopleFields: readonly Field[]
  actorLabel: string
  sources: readonly Field[]
  rowLabel: string
  cells: readonly CellDraft[]
  require: boolean
  /** 수식은 일하는 행으로 계산한다 — 행이 없으면 고르지 못한다(AE-1). */
  noFormula?: boolean
  onChange: (cells: readonly CellDraft[]) => void
}) {
  const fields = [...ownFields, ...peopleFields]
  const free = fields.find((f) => !cells.some((c) => c.propertyId === f.id))
  /** 새 칸의 처음 모양 — 사람 속성은 고정 값이 없다(실행한 사람뿐). */
  const initial = (f: Field): CellDraft => (f.type === 'people' ? { propertyId: f.id, from: { kind: 'actor' } } : { propertyId: f.id, value: emptyValue(f.type) })
  return (
    <div className="flex flex-col gap-1">
      {cells.map((cell, c) => {
        const field = fields.find((f) => f.id === cell.propertyId)
        return (
          <div key={c} className="flex items-center gap-1" data-testid={`${p}-cell-value`}>
            <select
              aria-label="값을 넣을 속성"
              data-testid={`${p}-property`}
              value={cell.propertyId}
              onChange={(e) => {
                const next = fields.find((f) => f.id === e.target.value)
                if (next !== undefined) onChange(cells.map((x, i) => (i === c ? initial(next) : x)))
              }}
              className="min-w-0 max-w-[8rem] rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
            >
              {field === undefined && <option value={cell.propertyId}>(없는 속성)</option>}
              {fields
                .filter((f) => f.id === cell.propertyId || !cells.some((x) => x.propertyId === f.id))
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
            {field !== undefined && (
              <select
                aria-label={`${field.name} 값의 출처`}
                data-testid={`${p}-value-source`}
                value={sourceKey(cell)}
                onChange={(e) => {
                  const key = e.target.value
                  const next: CellDraft =
                    key === 'now'
                      ? { propertyId: cell.propertyId, from: { kind: 'now' } }
                      : key === 'actor'
                        ? { propertyId: cell.propertyId, from: { kind: 'actor' } }
                        : key === 'formula'
                        ? { propertyId: cell.propertyId, from: { kind: 'formula', expression: '' } }
                        : key.startsWith('row:')
                        ? { propertyId: cell.propertyId, from: { kind: 'row_property', propertyId: key.slice(4) } }
                        : { propertyId: cell.propertyId, value: emptyValue(field.type) }
                  onChange(cells.map((x, i) => (i === c ? next : x)))
                }}
                className="min-w-0 max-w-[9rem] rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
              >
                {field.type !== 'people' && <option value="literal">값</option>}
                {field.type === 'date' && <option value="now">지금</option>}
                {field.type === 'people' && <option value="actor">{actorLabel}</option>}
                {!noFormula && FORMULA_RESULT_LABEL[field.type] !== undefined && <option value="formula">수식</option>}
                {field.type !== 'people' && !NOT_COPYABLE.has(field.type) &&
                  sources
                    .filter((s) => s.type === field.type)
                    .map((s) => (
                      <option key={s.id} value={`row:${s.id}`}>
                        {rowLabel}의 {s.name}
                      </option>
                    ))}
                {'from' in cell && cell.from.kind === 'row_property' && !sources.some((s) => s.id === (cell.from as { propertyId: string }).propertyId) && (
                  <option value={sourceKey(cell)}>(없는 속성)</option>
                )}
              </select>
            )}
            {field !== undefined && 'from' in cell && cell.from.kind === 'formula' && (
              <input
                type="text"
                aria-label={`${field.name} 수식`}
                data-testid={`${p}-formula`}
                placeholder={`예: prop("가격") * 2 — 결과: ${FORMULA_RESULT_LABEL[field.type] ?? ''}`}
                title={`${rowLabel}의 속성으로 계산합니다. 결과가 ${FORMULA_RESULT_LABEL[field.type] ?? ''}이어야 저장됩니다.`}
                value={cell.from.expression}
                onChange={(e) => onChange(cells.map((x, i) => (i === c ? { propertyId: x.propertyId, from: { kind: 'formula', expression: e.target.value } } : x)))}
                className="min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 font-mono dark:border-neutral-700 dark:bg-neutral-900"
              />
            )}
            {field !== undefined && 'value' in cell && (
              <ValueInput p={p} field={field} value={cell.value} onChange={(value) => onChange(cells.map((x, i) => (i === c ? { propertyId: x.propertyId, value } : x)))} />
            )}
            {(!require || cells.length > 1) && (
              <button type="button" aria-label="이 값 빼기" onClick={() => onChange(cells.filter((_, i) => i !== c))} className="px-1 text-neutral-400 hover:text-danger">
                ×
              </button>
            )}
          </div>
        )
      })}
      {free !== undefined && (
        <button
          type="button"
          data-testid={`${p}-add-value`}
          onClick={() => onChange([...cells, initial(free)])}
          className="self-start text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
        >
          + 값
        </button>
      )}
    </div>
  )
}

/** 그 속성 타입의 값 칸 — 숫자 · 체크 · 선택 · 상태 · 글(제목 포함) · 날짜. */
function ValueInput({ p, field, value, onChange }: { p: string; field: Field; value: CellValue; onChange: (value: CellValue) => void }) {
  const box = 'min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'
  const label = `${field.name} 값`
  const testId = `${p}-value`
  switch (value.type) {
    case 'number':
      return (
        <input
          type="number"
          aria-label={label}
          data-testid={testId}
          value={value.number ?? ''}
          onChange={(e) => onChange({ type: 'number', number: e.target.value === '' ? null : Number(e.target.value) })}
          className={box}
        />
      )
    case 'checkbox':
      return (
        <input
          type="checkbox"
          aria-label={label}
          data-testid={testId}
          checked={value.checkbox}
          onChange={(e) => onChange({ type: 'checkbox', checkbox: e.target.checked })}
        />
      )
    case 'select':
    case 'status': {
      const current = value.type === 'select' ? value.select : value.status
      const type = value.type
      return (
        <select
          aria-label={label}
          data-testid={testId}
          value={current?.id ?? ''}
          onChange={(e) => {
            const ref = e.target.value === '' ? null : { id: e.target.value }
            onChange(type === 'select' ? { type: 'select', select: ref } : { type: 'status', status: ref })
          }}
          className={box}
        >
          <option value="">(비움)</option>
          {field.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      )
    }
    case 'title':
    case 'rich_text': {
      const runs = value.type === 'title' ? value.title : value.rich_text
      const type = value.type
      return (
        <input
          type="text"
          aria-label={label}
          data-testid={testId}
          value={toPlainText(runs)}
          onChange={(e) => {
            const next = e.target.value === '' ? [] : [textRun(e.target.value)]
            onChange(type === 'title' ? { type: 'title', title: next } : { type: 'rich_text', rich_text: next })
          }}
          className={box}
        />
      )
    }
    case 'date':
      // 끝 · 시각까지 고른다(DE-2) — 있던 값은 열어 보는 것만으로 달라지지 않는다
      return <DateValueField value={value.date} label={field.name} testId={testId} onChange={(date) => onChange({ type: 'date', date })} className="min-w-0 flex-1" />

  }
}
