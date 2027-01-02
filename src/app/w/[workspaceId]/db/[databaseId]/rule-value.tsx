'use client'

/**
 * 필터 규칙의 값 칸 (F-04-09 · 정본 §3.6) — `view-toolbar.tsx` 에서 나눔 (HC-8)
 *
 * 쓰는 곳은 필터 패널(`filter-panel.tsx`) · 조건부 색 패널(`row-color-panel.tsx`) · 자동화 편집기(`automation-editor.tsx`)다.
 */

import { useState } from 'react'
import { draftOf, parseDraft } from '@/lib/database/cell-format'
import { isStatusGroupOperator } from '@/lib/database/filter'
import type { RowTitleMap } from '@/lib/database/filter-draft'
import { STATUS_GROUP_KINDS, STATUS_GROUP_LABEL } from '@/lib/database/property-types'
import { parseUniqueIdQuery } from '@/lib/database/unique-id-format'
import type { FilterableColumn } from '@/lib/database/view-columns'
import type { PeopleNames } from './cell-view'
import { FIELD } from './group-controls'
import { PeopleValue } from './people-value'
import { RelationValue } from './relation-value'

/** 필터 규칙의 값 칸 — 타입마다. DB automation 의 트리거 조건(5b-3b)도 이 부품을 쓴다(보기의 필터와 같은 말 · 같은 모양). */
export function RuleValue({
  column,
  operator,
  value,
  people,
  relation,
  disabled,
  onChange,
}: {
  /** 타입과 선택지만 본다 — 트리거 조건은 보기의 컬럼이 아니라 스키마의 속성을 준다. */
  column: Pick<FilterableColumn, 'type' | 'options' | 'numberFormat'>
  /** 규칙의 연산자 — status 의 그룹 단위(10n-23)면 값 칸이 옵션이 아니라 그룹 셋이다. */
  operator: string
  value: unknown
  /** 사람 값의 고르개가 쓰는 것(6g-2b) — 보기의 필터만 준다(자동화의 조건은 사람 속성을 받지 않는다 · 정본 [보강] 사람 속성 ⑤). */
  people?: { readonly workspaceId: string; readonly names: PeopleNames; readonly onKnown: (known: PeopleNames) => void }
  /** relation 값의 행 고르개가 쓰는 것(10n-45) — 보기의 필터만 준다(자동화의 조건은 relation 속성을 받지 않는다 — 셀 타입만). */
  relation?: {
    readonly workspaceId: string
    readonly dataSourceId: string
    readonly propertyId: string
    readonly titles: RowTitleMap
    readonly onKnown: (known: RowTitleMap) => void
    /** "이 페이지" 를 고를 수 있다(EP-1). */
    readonly currentPage?: boolean
  }
  disabled: boolean
  /** `undefined` 는 "값 없음"이다 — 그 규칙은 저장 트리에서 빠진다. */
  onChange: (value: unknown) => void
}) {
  if ((column.type === 'people' || column.type === 'created_by' || column.type === 'last_edited_by') && people !== undefined) {
    return (
      <PeopleValue
        workspaceId={people.workspaceId}
        value={value}
        names={people.names}
        disabled={disabled}
        className={FIELD}
        onKnown={people.onKnown}
        onChange={onChange}
      />
    )
  }
  if (column.type === 'relation' && relation !== undefined) {
    return (
      <RelationValue
        workspaceId={relation.workspaceId}
        dataSourceId={relation.dataSourceId}
        propertyId={relation.propertyId}
        value={value}
        titles={relation.titles}
        currentPage={relation.currentPage}
        disabled={disabled}
        className={FIELD}
        onKnown={relation.onKnown}
        onChange={onChange}
      />
    )
  }
  // status 의 그룹 단위(10n-23) — 값은 그룹 셋 중 하나
  if (column.type === 'status' && isStatusGroupOperator(operator)) {
    return (
      <select
        aria-label="필터 값"
        data-testid="db-filter-value"
        value={typeof value === 'string' ? value : ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className={FIELD}
      >
        <option value="">그룹 선택…</option>
        {STATUS_GROUP_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {STATUS_GROUP_LABEL[kind]}
          </option>
        ))}
      </select>
    )
  }
  switch (column.type) {
    case 'select':
    case 'multi_select':
    case 'status':
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          className={FIELD}
        >
          <option value="">옵션 선택…</option>
          {typeof value === 'string' && value !== '' && !column.options.some((o) => o.id === value) && (
            <option value={value}>지워진 옵션</option>
          )}
          {column.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      )
    case 'verification':
      // 검증(VF-2b) — 세 상태. 만료는 보는 때의 시각으로 정해진다
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : 'verified'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={FIELD}
        >
          <option value="verified">검증됨</option>
          <option value="expired">만료</option>
          <option value="unverified">검증 안 됨</option>
        </select>
      )
    case 'checkbox':
      return (
        <select
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={value === false || value === 'false' ? 'false' : 'true'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === 'true')}
          className={FIELD}
        >
          <option value="true">체크됨</option>
          <option value="false">체크 안 됨</option>
        </select>
      )
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return (
        <input
          type="date"
          aria-label="필터 값"
          data-testid="db-filter-value"
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
          className={FIELD}
        />
      )
    case 'number':
      return (
        <DraftInput
          // 원래 값 — 퍼센트 속성만 `7%` 로(NF-1)
          initial={typeof value === 'number' ? draftOf({ type: 'number', number: value }, column.numberFormat) : ''}
          disabled={disabled}
          inputMode="decimal"
          // 셀 편집과 같은 규칙으로 읽는다(`parseDraft`) — 칸에 넣을 수 없는 숫자로 거르지 않는다.
          parse={(text) => {
            const parsed = parseDraft('number', text, { type: 'number', number: null })
            if (!parsed.ok) return parsed
            return {
              ok: true,
              value: parsed.value.type === 'number' && parsed.value.number !== null ? parsed.value.number : undefined,
            }
          }}
          onChange={onChange}
        />
      )
    case 'unique_id':
      // 번호를 받는다 — 화면에 보이는 그대로(`TASK-12`) 쳐도 된다(`parseUniqueIdQuery`). 접두사는 표 전체에 하나다.
      return (
        <DraftInput
          initial={typeof value === 'number' ? String(value) : ''}
          disabled={disabled}
          inputMode="numeric"
          parse={(text) => {
            if (text.trim() === '') return { ok: true, value: undefined }
            const seq = parseUniqueIdQuery(text)
            return seq === null ? { ok: false, message: '번호를 넣으세요(예: 12 또는 TASK-12)' } : { ok: true, value: seq }
          }}
          onChange={onChange}
        />
      )
    default:
      return (
        <DraftInput
          initial={typeof value === 'string' ? value : ''}
          disabled={disabled}
          parse={(text) => ({ ok: true, value: text === '' ? undefined : text })}
          onChange={onChange}
        />
      )
  }
}

/**
 * 글자를 치는 값 칸. **Enter 와 blur 에서만** 반영한다.
 *
 * 타이핑마다 반영하면 글자마다 뷰 설정이 저장되고, 저장마다 같은 뷰를 연 모두의 표가
 * 다시 읽힌다(공유 상태다).
 */
function DraftInput({
  initial,
  disabled,
  inputMode,
  parse,
  onChange,
}: {
  initial: string
  disabled: boolean
  inputMode?: 'decimal' | 'numeric'
  parse: (text: string) => { ok: true; value: unknown } | { ok: false; message: string }
  onChange: (value: unknown) => void
}) {
  const [text, setText] = useState(initial)
  const [message, setMessage] = useState<string | null>(null)

  const commit = () => {
    const parsed = parse(text)
    if (!parsed.ok) {
      setMessage(parsed.message)
      return
    }
    setMessage(null)
    onChange(parsed.value)
  }

  return (
    <span className="inline-flex items-center gap-1">
      <input
        aria-label="필터 값"
        data-testid="db-filter-value"
        value={text}
        disabled={disabled}
        inputMode={inputMode}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
        className={FIELD}
      />
      {message && (
        <span role="alert" className="text-xs text-danger">
          {message}
        </span>
      )}
    </span>
  )
}
