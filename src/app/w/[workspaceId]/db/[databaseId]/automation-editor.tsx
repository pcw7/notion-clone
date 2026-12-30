'use client'

/**
 * DB automation 편집기 — 만들기 · 고치기 (자동화 5b-3b · F-08-09)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] DB automation — 화면 ② ⓐ ~ ⓕ
 *   08 *"`New automation` → 트리거 선택(`Page added` / `<Property> edited`) → property 트리거면 조건 지정 → 액션 추가 → 저장. 이름 지정 가능."*
 *
 * 세 부분이다.
 *
 *   - **이름** — 1~100자. 새 자동화는 "새 자동화".
 *   - **트리거** — 1~5개. "정한 시각마다"(AE-1)는 혼자다 — 반복 템플릿과 같은 칸(`repeat-rule-fields.tsx`). 행 추가 · 속성 편집(그 표의 스키마의 셀 속성 — 숨긴 속성도). 속성 편집에는 조건을 하나 — 연산자와 값 칸은
 *     보기의 필터와 같은 부품이다(`filter-draft.ts` · `RuleValue`). 값이 필요한 연산자에 값이 없으면 저장하지 않는다.
 *   - **액션** — 버튼 편집기와 같은 부품(`action-editor.tsx`). 값 바꾸기는 **트리거된 행**의 것이다.
 *
 * 판정은 서버에 있다 — 거절은 몇 번째 트리거 · 액션의 무엇인지 말하고(`saveDbAutomation`), 저장하지 못하면 닫히지 않는다. 켜짐은 여기서
 * 바꾸지 않는다(목록의 스위치). 실행 주체는 처음 만든 사람으로 남는다 — 고칠 때 그 이름을 말한다(정본 ⓕ).
 */

import { useState } from 'react'

import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import { isComplete, operatorsOf, ruleFor, withOperator, type FilterRule, type RuleColumn } from '@/lib/database/filter-draft'
import { isAutomationTriggerType } from '@/lib/database/property-types'
import { isOrCondition, MAX_OR_LEAVES, type TriggerMode } from '@/lib/automation/trigger-judge'
import { localOf } from '@/lib/database/repeat-rule'
import { normalizeTimeZone } from '@/lib/settings/time-zone'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import { RepeatRuleFields, newRepeatDraft, ruleCandidate, type RepeatDraft } from './repeat-rule-fields'
import type * as api from './table-api'
import * as automationApi from './table-api-automation'
import { ActionListEditor, toAction, toDraft, type ActionDraft } from './action-editor'
import { RuleValue } from './rule-value'

/** 트리거는 5개까지(서버 `MAX_TRIGGERS` 와 같다 — 넘으면 서버도 거절한다). */
const MAX_TRIGGERS = 5

/** `more` — 여러 옵션(DA-1): 조건의 옵션 말고 더 고른 옵션 id. 비어 있으면 잎 하나 · 아니면 `{ or: [잎…] }` 로 저장한다. */
type TriggerDraft =
  | { readonly kind: 'page_added' }
  | { readonly kind: 'edited'; readonly propertyId: string; readonly condition: FilterRule | null; readonly more: readonly string[] }
  /** 정한 시각마다(AE-1) — 혼자만 쓴다. */
  | { readonly kind: 'schedule'; readonly rule: RepeatDraft }

const toTriggerDraft = (t: api.DbAutomationTriggerJson): TriggerDraft => {
  if (t.type === 'page_added') return { kind: 'page_added' }
  if (t.type === 'schedule') {
    const { frequency, interval, startDate, time } = t.rule
    return { kind: 'schedule', rule: { frequency, interval: String(interval), startDate, time } }
  }
  if (t.condition !== null && isOrCondition(t.condition)) {
    const [first, ...rest] = t.condition.or
    return { kind: 'edited', propertyId: t.propertyId, condition: first, more: rest.flatMap((leaf) => (typeof leaf.value === 'string' ? [leaf.value] : [])) }
  }
  return { kind: 'edited', propertyId: t.propertyId, condition: t.condition, more: [] }
}
const toTrigger = (d: TriggerDraft, timeZone: string): api.DbAutomationTriggerJson => {
  if (d.kind === 'page_added') return { type: 'page_added' }
  if (d.kind === 'schedule') return { type: 'schedule', rule: ruleCandidate(d.rule, timeZone) }
  const { condition } = d
  const values = condition === null || typeof condition.value !== 'string' ? [] : [...new Set(d.more.filter((v) => v !== '' && v !== condition.value))]
  if (condition === null || values.length === 0) return { type: 'property_edited', propertyId: d.propertyId, condition }
  return { type: 'property_edited', propertyId: d.propertyId, condition: { or: [condition, ...values.map((value) => ({ ...condition, value }))] } }
}

/** 여러 옵션을 고를 수 있는 조건인가 — select · status 의 "이다"(그룹 단위 · 부정은 아니다). */
const canPickMany = (type: string | undefined, operator: string): boolean => (type === 'select' || type === 'status') && operator === 'equals'

const FIELD = 'min-w-0 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'

export function AutomationEditor({
  workspaceId,
  dataSourceId,
  columns,
  catalog,
  initial,
  onSaved,
  onKeyMade,
  onCancel,
}: {
  workspaceId: string
  dataSourceId: string
  /** 그 표의 스키마(숨긴 속성도) — 트리거는 셀 속성만 고른다. */
  columns: readonly RuleColumn[]
  catalog: readonly OperatorCatalogEntry[]
  /** 고칠 것 — null 이면 새로 만든다. */
  initial: api.DbAutomationJson | null
  onSaved: (automation: api.DbAutomationJson) => void
  /** 웹훅 서명 키를 만들었다(WH-1) — 목록이 그 액션의 만든 날을 고친다. */
  onKeyMade?: (automationId: string, ref: string, signedAt: string) => void
  onCancel: () => void
}) {
  // 트리거가 보는 속성 — 셀 속성 또는 relation(DA-2 · relation 은 조건 칸이 없다)
  const fields = columns.filter((c) => isAutomationTriggerType(c.type))
  const [name, setName] = useState(initial?.name ?? '새 자동화')
  const [triggers, setTriggers] = useState<readonly TriggerDraft[]>(() => initial?.triggers.map(toTriggerDraft) ?? [{ kind: 'page_added' }])
  const [triggerMode, setTriggerMode] = useState<TriggerMode>(initial?.triggerMode ?? 'any')
  const [actions, setActions] = useState<readonly ActionDraft[]>(() => initial?.actions.map(toDraft) ?? [])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // 시각 트리거의 시간대 — 저장된 것은 지키고, 새로 고르면 보는 사람의 것(계정 설정 > 기기). "지금"은 연 때의 것
  const viewerZone = useViewerTimeZone()
  const [opened] = useState(() => {
    const saved = initial?.triggers.find((t) => t.type === 'schedule')
    const zone = saved?.type === 'schedule' ? saved.rule.timeZone : normalizeTimeZone(viewerZone)
    const now = new Date()
    return { zone, now, today: localOf(now, zone).date }
  })
  // 정한 시각 트리거가 있으면 다른 줄은 숨는다(지우지는 않는다 — 다른 것을 다시 고르면 돌아온다)
  const scheduled = triggers.some((t) => t.kind === 'schedule')
  const others = triggers.filter((t) => t.kind !== 'schedule').length

  const updateTrigger = (index: number, next: TriggerDraft | null) =>
    setTriggers((prev) => (next === null ? prev.filter((_, i) => i !== index) : prev.map((t, i) => (i === index ? next : t))))
  const columnOf = (propertyId: string) => fields.find((f) => f.propertyId === propertyId)

  const save = async () => {
    if (name.trim() === '') {
      setError('이름을 넣으세요.')
      return
    }
    if (scheduled && triggers.length > 1) {
      setError('"정한 시각마다" 는 다른 트리거와 함께 쓸 수 없습니다.')
      return
    }
    // 값이 필요한 연산자에 값이 없다 — 서버도 막지만 어느 칸인지는 여기서 안다(정본 ② ⓒ)
    const incomplete = triggers.findIndex(
      (t) => t.kind === 'edited' && t.condition !== null && !isComplete(t.condition, columnOf(t.propertyId)?.type, catalog),
    )
    if (incomplete >= 0) {
      setError(`${incomplete + 1}번째 트리거: 조건의 값을 넣으세요.`)
      return
    }
    setBusy(true)
    setError(null)
    const saved = await automationApi.saveDbAutomation(workspaceId, dataSourceId, initial?.id ?? null, {
      name: name.trim(),
      triggers: triggers.map((t) => toTrigger(t, opened.zone)),
      triggerMode,
      actions: actions.map(toAction),
    })
    setBusy(false)
    if (saved.ok) onSaved(saved.value)
    else setError(saved.message)
  }

  return (
    <div data-testid="db-automation-editor" className="flex max-h-[32rem] flex-col gap-2 overflow-y-auto px-2 py-1 text-xs">
      <label className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">이름</span>
        <input
          type="text"
          aria-label="자동화 이름"
          data-testid="db-automation-editor-name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          className={`${FIELD} flex-1`}
        />
      </label>
      <p data-testid="db-automation-editor-actor" className="text-neutral-500">
        {initial === null ? '이 자동화는 내 권한으로 돕니다.' : `실행 주체는 처음 만든 ${initial.createdBy.name === '' ? '떠난 사람' : initial.createdBy.name}(으)로 남습니다.`}
      </p>

      <p className="font-semibold">이럴 때</p>
      <ol className="flex flex-col gap-1">
        {triggers.map((trigger, index) => {
          if (scheduled && trigger.kind !== 'schedule') return null
          const column = trigger.kind === 'edited' ? columnOf(trigger.propertyId) : undefined
          const entry =
            trigger.kind === 'edited' && trigger.condition !== null && column !== undefined
              ? catalog.find((e) => e.propertyType === column.type && e.operator === trigger.condition?.operator)
              : undefined
          return (
            <li key={index} data-testid="db-automation-trigger" data-kind={trigger.kind} className="flex flex-wrap items-center gap-1 rounded border border-neutral-200 p-1.5 dark:border-neutral-700">
              <select
                aria-label="트리거"
                data-testid="db-automation-trigger-type"
                value={trigger.kind}
                onChange={(e) =>
                  updateTrigger(
                    index,
                    e.target.value === 'page_added'
                      ? { kind: 'page_added' }
                      : e.target.value === 'schedule'
                        ? { kind: 'schedule', rule: newRepeatDraft(opened.today) }
                        : fields.length > 0
                        ? { kind: 'edited', propertyId: fields[0].propertyId, condition: null, more: [] }
                        : trigger,
                  )
                }
                className={FIELD}
              >
                <option value="page_added">새 항목이 추가되면</option>
                {(fields.length > 0 || trigger.kind === 'edited') && <option value="edited">속성이 바뀌면</option>}
                <option value="schedule">정한 시각마다</option>
              </select>
              {trigger.kind === 'schedule' && (
                <div data-testid="db-automation-schedule" className="flex w-full flex-col gap-1.5">
                  <RepeatRuleFields
                    draft={trigger.rule}
                    onChange={(patch) => {
                      setError(null)
                      updateTrigger(index, { kind: 'schedule', rule: { ...trigger.rule, ...patch } })
                    }}
                    zone={opened.zone}
                    now={opened.now}
                    disabled={busy}
                    testId="db-automation-schedule"
                  />
                </div>
              )}
              {trigger.kind === 'edited' && (
                <select
                  aria-label="바뀌는 속성"
                  data-testid="db-automation-trigger-property"
                  value={trigger.propertyId}
                  onChange={(e) => updateTrigger(index, { kind: 'edited', propertyId: e.target.value, condition: null, more: [] })}
                  className={FIELD}
                >
                  {column === undefined && <option value={trigger.propertyId}>지워진 속성</option>}
                  {fields.map((f) => (
                    <option key={f.propertyId} value={f.propertyId}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
              {trigger.kind === 'edited' && column !== undefined && column.type !== 'relation' && trigger.condition === null && (
                <button
                  type="button"
                  data-testid="db-automation-condition-add"
                  onClick={() => updateTrigger(index, { ...trigger, condition: ruleFor(trigger.propertyId, column.type, catalog) })}
                  className="text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                >
                  + 조건
                </button>
              )}
              {trigger.kind === 'edited' && column !== undefined && column.type !== 'relation' && trigger.condition !== null && (
                <span data-testid="db-automation-condition" className="flex flex-wrap items-center gap-1">
                  <span className="text-neutral-500">— 조건</span>
                  <select
                    aria-label="조건"
                    data-testid="db-automation-condition-operator"
                    value={trigger.condition.operator}
                    onChange={(e) =>
                      trigger.condition !== null &&
                      updateTrigger(index, {
                        ...trigger,
                        condition: withOperator(trigger.condition, e.target.value, column.type, catalog),
                        more: canPickMany(column.type, e.target.value) ? trigger.more : [],
                      })
                    }
                    className={FIELD}
                  >
                    {operatorsOf(catalog, column.type).map((o) => (
                      <option key={o.operator} value={o.operator}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {entry?.arity === 1 && (
                    <RuleValue
                      key={trigger.propertyId}
                      column={column}
                      operator={trigger.condition.operator}
                      value={trigger.condition.value}
                      disabled={false}
                      onChange={(value) => {
                        const condition = trigger.condition
                        if (condition === null) return
                        updateTrigger(index, {
                          ...trigger,
                          condition: value === undefined ? { property_id: condition.property_id, operator: condition.operator } : { ...condition, value },
                        })
                      }}
                    />
                  )}
                  {canPickMany(column.type, trigger.condition.operator) && trigger.condition.value !== undefined && trigger.condition.value !== '' && (
                    <>
                      {trigger.more.map((optionId, at) => (
                        <span key={at} className="flex items-center gap-0.5">
                          <span className="text-neutral-500">또는</span>
                          <select
                            aria-label="다른 옵션"
                            data-testid="db-automation-condition-more"
                            value={optionId}
                            onChange={(e) => updateTrigger(index, { ...trigger, more: trigger.more.map((v, i) => (i === at ? e.target.value : v)) })}
                            className={FIELD}
                          >
                            <option value="">옵션 선택…</option>
                            {column.options.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            aria-label="이 옵션 빼기"
                            data-testid="db-automation-condition-more-remove"
                            onClick={() => updateTrigger(index, { ...trigger, more: trigger.more.filter((_, i) => i !== at) })}
                            className="px-1 text-neutral-400 hover:text-red-600"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {trigger.more.length + 1 < MAX_OR_LEAVES && (
                        <button
                          type="button"
                          data-testid="db-automation-condition-more-add"
                          onClick={() => updateTrigger(index, { ...trigger, more: [...trigger.more, ''] })}
                          className="text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                        >
                          + 옵션
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    aria-label="조건 빼기"
                    data-testid="db-automation-condition-remove"
                    onClick={() => updateTrigger(index, { ...trigger, condition: null, more: [] })}
                    className="px-1 text-neutral-400 hover:text-red-600"
                  >
                    ×
                  </button>
                </span>
              )}
              {triggers.length > 1 && (
                <button
                  type="button"
                  aria-label="이 트리거 빼기"
                  data-testid="db-automation-trigger-remove"
                  onClick={() => updateTrigger(index, null)}
                  className="ml-auto px-1 text-neutral-400 hover:text-red-600"
                >
                  지우기
                </button>
              )}
            </li>
          )
        })}
      </ol>
      {scheduled && others > 0 && (
        <p role="note" data-testid="db-automation-schedule-alone" className="flex flex-wrap items-center gap-1 text-amber-700 dark:text-amber-400">
          <span>&quot;정한 시각마다&quot; 는 다른 트리거와 함께 쓸 수 없습니다 — 숨긴 트리거 {others}개를 지워야 저장됩니다.</span>
          <button
            type="button"
            data-testid="db-automation-schedule-clear"
            onClick={() => {
              setError(null)
              setTriggers((prev) => prev.filter((t) => t.kind === 'schedule'))
            }}
            className="underline"
          >
            지우기
          </button>
        </p>
      )}
      {!scheduled && triggers.length > 1 && (
        <label className="flex flex-wrap items-center gap-1 text-neutral-500">
          <span>다음 중</span>
          <select
            aria-label="트리거 모드"
            data-testid="db-automation-trigger-mode"
            value={triggerMode}
            onChange={(e) => setTriggerMode(e.target.value === 'all' ? 'all' : 'any')}
            className={FIELD}
          >
            <option value="any">하나라도 일어날 때</option>
            <option value="all">모두 일어날 때</option>
          </select>
          <span>{triggerMode === 'all' ? '— 같은 3초 안에 모두 일어나야 실행합니다.' : '실행합니다.'}</span>
        </label>
      )}
      {!scheduled && triggers.length < MAX_TRIGGERS && (
        <button
          type="button"
          data-testid="db-automation-add-trigger"
          onClick={() => setTriggers([...triggers, { kind: 'page_added' }])}
          className="self-start text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
        >
          + 트리거
        </button>
      )}

      <p className="font-semibold">이렇게 한다</p>
      <ActionListEditor
        workspaceId={workspaceId}
        dataSourceId={dataSourceId}
        drafts={actions}
        onChange={setActions}
        editLabel="트리거된 행의 값 바꾸기"
        rowLabel="트리거된 행"
        testIdPrefix="db-automation"
        rowless={scheduled}
        makeWebhookKey={
          initial === null
            ? undefined
            : async (ref) => {
                const made = await automationApi.createDbAutomationWebhookKey(workspaceId, dataSourceId, initial.id, ref)
                if (made.ok) onKeyMade?.(initial.id, ref, made.value.signedAt) // 저장하지 않고 닫아도 목록이 만든 날을 안다
                return made
              }
        }
      />

      {error !== null && (
        <p role="alert" data-testid="db-automation-editor-error" className="text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1">
        <button type="button" data-testid="db-automation-editor-cancel" onClick={onCancel} className="rounded px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800">
          취소
        </button>
        <button
          type="button"
          data-testid="db-automation-editor-save"
          disabled={busy}
          onClick={() => void save()}
          className="rounded bg-neutral-900 px-2 py-1 text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
        >
          저장
        </button>
      </div>
    </div>
  )
}
