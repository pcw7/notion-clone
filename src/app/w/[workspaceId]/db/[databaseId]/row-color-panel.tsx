'use client'

/**
 * 조건부 색의 설정 패널 (RC-1 · F-03-16 · 정본 §3.6 [보강 RC-1]) — "색" 단추를 누를 때에야 읽는다(`view-toolbar.tsx`).
 *
 * 규칙 한 줄 = 속성 · 조건 · 값 · 색 · 칠할 곳. 위에 있는 규칙이 이긴다(위로 · 아래로). 속성 · 조건 · 값의 조각은 필터 패널의 것을 쓴다.
 * 필터와 같이 **다 채운 것만** 저장하고, 저장은 목록 전체다. 지워진 속성 · 타입이 바뀐 속성의 규칙은 남는다(그대로 보낸다 — 서버는 저장된
 * 것과 같은 조건을 다시 검증하지 않는다).
 */

import { useLayoutEffect, useRef, useState } from 'react'

import { validateFilter, type FilterableType } from '@/lib/database/filter'
import { isComplete, operatorsOf, ruleFor, withOperator, type FilterRule, type RowTitleMap } from '@/lib/database/filter-draft'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import {
  MAX_ROW_COLOR_RULES,
  ROW_COLOR_VALUES,
  rowColorOfOption,
  stableText,
  type RowColor,
  type RowColorRule,
} from '@/lib/database/row-color-rules'
import type { FilterableColumn } from '@/lib/database/view-columns'
import { colorLabel } from '@/lib/editor/color-names'
import type { PeopleNames } from './cell-view'
import { FIELD, Popover } from './group-controls'
import { RuleValue } from './view-toolbar'

/** `stored` 는 지금 서버에 있는 것(새 규칙이면 null) · `chosen` 은 사람이 색을 골랐는가(그러면 선택지의 색으로 바꾸지 않는다). */
type Draft = { readonly key: number; readonly rule: RowColorRule; readonly stored: RowColorRule | null; readonly chosen: boolean }

type Focus = { readonly key: number | null; readonly act: 'property' | 'up' | 'down' | 'add' }

const NEW_COLOR: RowColor = 'yellow_background'

const SMALL = 'rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700'

export default function RowColorPanel({
  workspaceId,
  columns,
  catalog,
  rules,
  table,
  names,
  onKnown,
  relation,
  onSave,
  onClose,
}: {
  workspaceId: string
  columns: FilterableColumn[]
  catalog: OperatorCatalogEntry[]
  /** 지금 저장된 규칙. 패널이 열려 있는 동안은 초안이 진실이다(필터 패널과 같다). */
  rules: readonly RowColorRule[]
  /** 표 뷰인가 — 칸 하나를 칠할 수 있다. */
  table: boolean
  names: PeopleNames
  onKnown: (known: PeopleNames) => void
  relation: { readonly dataSourceId: string; readonly titles: RowTitleMap; readonly onKnown: (known: RowTitleMap) => void }
  /** 목록 전체를 저장한다 — 거절되면 false(도구줄이 까닭을 말한다). */
  onSave: (next: RowColorRule[]) => Promise<boolean>
  onClose: () => void
}) {
  const nextKey = useRef(rules.length)
  const [drafts, setDrafts] = useState<readonly Draft[]>(() => rules.map((rule, key) => ({ key, rule, stored: rule, chosen: true })))
  const sent = useRef(stableText(rules))
  const listRef = useRef<HTMLDivElement>(null)
  const wanted = useRef<Focus | null>(null)
  const types = new Map<string, FilterableType>(columns.map((c) => [c.propertyId, c.type]))

  // 차례 바꾸기 · 지우기 · 더하기 뒤의 포커스 — 그려진 자리에 옮긴다. 끝에 닿아 꺼진 단추면 반대 단추로
  useLayoutEffect(() => {
    const focus = wanted.current
    if (focus === null) return
    wanted.current = null
    const root = listRef.current
    const scope = focus.key === null ? root : root?.querySelector(`[data-rule-key="${focus.key}"]`)
    let target = scope?.querySelector<HTMLButtonElement | HTMLSelectElement>(`[data-act="${focus.act}"]`)
    if (target?.disabled === true && (focus.act === 'up' || focus.act === 'down')) {
      target = scope?.querySelector<HTMLButtonElement>(`[data-act="${focus.act === 'up' ? 'down' : 'up'}"]`)
    }
    target?.focus()
  })

  const complete = (rule: RowColorRule) => {
    const type = types.get(rule.condition.property_id)
    return isComplete(rule.condition, type, catalog)
  }

  /** 저장할 목록 — 덜 찬 새 규칙은 빼고 · 덜 찬 고친 규칙은 저장된 것을 둔다(조건을 그대로 둔 색 · 자리의 변경은 보낸다). */
  const payload = (list: readonly Draft[]): RowColorRule[] =>
    list.flatMap(({ rule, stored }) => {
      if (complete(rule) || (stored !== null && stableText(stored.condition) === stableText(rule.condition))) return [rule]
      return stored === null ? [] : [stored]
    })

  const commit = (next: readonly Draft[]) => {
    setDrafts(next)
    const list = payload(next)
    const key = stableText(list)
    const previous = sent.current
    if (key === previous) return
    sent.current = key
    void onSave(list).then((ok) => {
      // 거절되면 "보냈다"는 기록을 되돌린다 — 초안은 남고 같은 것을 다시 보낼 수 있다
      if (!ok) {
        sent.current = previous
        return
      }
      const saved = new Map(list.map((rule) => [rule.id, rule]))
      setDrafts((current) => current.map((d) => ({ ...d, stored: saved.get(d.rule.id) ?? null })))
    })
  }

  const change = (key: number, edit: (draft: Draft) => Draft) => commit(drafts.map((d) => (d.key === key ? edit(d) : d)))

  /** 칸 색을 못 칠하는 뷰(RC-2 — 표가 아니다)에서 조건 · 색을 바꾼 규칙은 '행 전체' 로 저장한다. 차례만 바꾸면 그대로 둔다. */
  const hereApply = (rule: RowColorRule): RowColorRule => (table ? rule : { ...rule, apply: 'row' })

  /** 조건을 바꾼다 — 선택지를 고르면 그 선택지의 색이 기본이다(사람이 색을 골랐으면 그대로). */
  const setCondition = (key: number, condition: FilterRule) =>
    change(key, (d) => {
      const column = columns.find((c) => c.propertyId === condition.property_id)
      const option = column !== undefined && 'options' in column ? column.options.find((o) => o.id === condition.value) : undefined
      const color = d.chosen || option === undefined ? d.rule.color : rowColorOfOption(option.color)
      return { ...d, rule: hereApply({ ...d.rule, condition, color }) }
    })

  const add = () => {
    const column = columns[0]
    if (column === undefined) return
    const key = nextKey.current++
    const rule: RowColorRule = { id: crypto.randomUUID(), condition: ruleFor(column.propertyId, column.type, catalog), color: NEW_COLOR, apply: 'row' }
    wanted.current = { key, act: 'property' }
    commit([...drafts, { key, rule, stored: null, chosen: false }])
  }

  const move = (index: number, delta: -1 | 1) => {
    const to = index + delta
    if (to < 0 || to >= drafts.length) return
    const next = [...drafts]
    next.splice(to, 0, ...next.splice(index, 1))
    wanted.current = { key: drafts[index].key, act: delta === -1 ? 'up' : 'down' }
    commit(next)
  }

  const remove = (index: number) => {
    const next = drafts.filter((_, i) => i !== index)
    wanted.current = next[index] === undefined ? { key: null, act: 'add' } : { key: next[index].key, act: 'property' }
    commit(next)
  }

  return (
    <Popover label="조건부 색" testId="db-row-color-panel" onClose={onClose}>
      <div ref={listRef} className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto p-0.5">
        {drafts.length === 0 && <p className="text-sm text-neutral-500">색 규칙이 없습니다. 조건에 맞는 행을 색으로 칠합니다.</p>}
        {drafts.length > 1 && <p className="text-xs text-neutral-500">여러 규칙이 맞으면 위의 것이 이깁니다.</p>}
        <ol className="flex flex-col gap-2">
          {drafts.map((draft, index) => {
            const { key, rule, stored } = draft
            const condition = rule.condition
            const column = columns.find((c) => c.propertyId === condition.property_id)
            const entry = column && catalog.find((e) => e.propertyType === column.type && e.operator === condition.operator)
            const mismatched =
              column !== undefined && stored !== null && stableText(stored.condition) === stableText(condition) && validateFilter(condition, types).length > 0
            const label = `${index + 1}번 규칙`
            return (
              <li
                key={key}
                data-testid="db-row-color-rule"
                data-rule-key={key}
                aria-label={label}
                className="flex flex-col gap-1.5 rounded-md border border-neutral-200 p-2 dark:border-neutral-700"
              >
                <div className="flex flex-wrap items-center gap-1">
                  <span aria-hidden className="w-4 text-xs text-neutral-500">
                    {index + 1}
                  </span>
                  <select
                    aria-label={`${label} 속성`}
                    data-act="property"
                    value={condition.property_id}
                    onChange={(e) => {
                      const picked = columns.find((c) => c.propertyId === e.target.value)
                      if (picked) setCondition(key, ruleFor(picked.propertyId, picked.type, catalog))
                    }}
                    className={FIELD}
                  >
                    {column === undefined && <option value={condition.property_id}>지워진 속성</option>}
                    {columns.map((c) => (
                      <option key={c.propertyId} value={c.propertyId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {column !== undefined && (
                    <>
                      <select
                        aria-label={`${label} 조건`}
                        value={condition.operator}
                        onChange={(e) => setCondition(key, withOperator(condition, e.target.value, column.type, catalog))}
                        className={FIELD}
                      >
                        {entry === undefined && <option value={condition.operator}>조건 선택…</option>}
                        {operatorsOf(catalog, column.type).map((o) => (
                          <option key={o.operator} value={o.operator}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {entry?.arity === 1 && (
                        <RuleValue
                          key={condition.property_id}
                          column={column}
                          operator={condition.operator}
                          value={condition.value}
                          people={{ workspaceId, names, onKnown }}
                          relation={{ workspaceId, propertyId: condition.property_id, ...relation }}
                          disabled={false}
                          onChange={(value) =>
                            setCondition(
                              key,
                              value === undefined
                                ? { property_id: condition.property_id, operator: condition.operator }
                                : { ...condition, value },
                            )
                          }
                        />
                      )}
                    </>
                  )}
                </div>
                {column === undefined ? (
                  <p className="text-xs text-neutral-500" data-testid="db-row-color-note">
                    지워진 속성 — 칠하지 않습니다
                  </p>
                ) : mismatched ? (
                  <p className="text-xs text-neutral-500" data-testid="db-row-color-note">
                    지금 속성과 맞지 않습니다 — 조건을 다시 고르세요
                  </p>
                ) : !complete(rule) ? (
                  <p className="text-xs text-neutral-500">값을 넣으면 적용됩니다</p>
                ) : null}
                <div role="group" aria-label={`${label} 색`} className="flex flex-wrap gap-1">
                  {ROW_COLOR_VALUES.map((color) => (
                    <button
                      key={color}
                      type="button"
                      data-color={color}
                      data-testid="db-row-color-swatch"
                      aria-pressed={rule.color === color}
                      aria-label={colorLabel(color)}
                      onClick={() => change(key, (d) => ({ ...d, chosen: true, rule: hereApply({ ...d.rule, color }) }))}
                      className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs aria-pressed:border-blue-600 aria-pressed:font-semibold aria-pressed:ring-2 aria-pressed:ring-blue-600 dark:border-neutral-600"
                    >
                      {colorLabel(color).replace(' 배경', '')}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {table ? (
                    <select
                      aria-label={`${label} 칠할 곳`}
                      value={rule.apply}
                      onChange={(e) =>
                        change(key, (d) => ({ ...d, rule: { ...d.rule, apply: e.target.value === 'property' ? 'property' : 'row' } }))
                      }
                      className={FIELD}
                    >
                      <option value="row">행 전체</option>
                      <option value="property">이 속성 칸</option>
                    </select>
                  ) : (
                    rule.apply === 'property' && (
                      <span className="text-xs text-neutral-500" data-testid="db-row-color-note">
                        이 뷰에서는 칠하지 않습니다 — 표에서만 됩니다. 조건이나 색을 바꾸면 &apos;행 전체&apos;로 저장합니다
                      </span>
                    )
                  )}
                  <span className="ml-auto flex gap-1">
                    <button type="button" data-act="up" aria-label={`${label} 위로`} disabled={index === 0} onClick={() => move(index, -1)} className={SMALL}>
                      ↑
                    </button>
                    <button
                      type="button"
                      data-act="down"
                      aria-label={`${label} 아래로`}
                      disabled={index === drafts.length - 1}
                      onClick={() => move(index, 1)}
                      className={SMALL}
                    >
                      ↓
                    </button>
                    <button type="button" data-testid="db-row-color-remove" aria-label={`${label} 삭제`} onClick={() => remove(index)} className={SMALL}>
                      삭제
                    </button>
                  </span>
                </div>
              </li>
            )
          })}
        </ol>
        <button
          type="button"
          data-act="add"
          data-testid="db-row-color-add"
          disabled={drafts.length >= MAX_ROW_COLOR_RULES || columns.length === 0}
          title={drafts.length >= MAX_ROW_COLOR_RULES ? `색 규칙은 ${MAX_ROW_COLOR_RULES}개까지입니다` : undefined}
          onClick={add}
          className="self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-neutral-800"
        >
          + 규칙 추가
        </button>
      </div>
    </Popover>
  )
}
