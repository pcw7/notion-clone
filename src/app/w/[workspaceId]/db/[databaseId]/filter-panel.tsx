'use client'

/**
 * 필터 패널 — 그리고 · 또는 · 필터 그룹 (FG-1 · F-04-09)
 *
 * 규칙은 `filter-draft.ts`(초안 트리 · 저장 규칙)에 있다. 이 파일은 트리를 그리고 저장을 부른다.
 * 처음 받는 JS 를 늘리지 않으려고 "필터" 단추를 누를 때에야 읽는다(`view-toolbar.tsx` 의 `dynamic`) — 차트 · 지도 패널과 같다.
 *
 * 그룹마다 첫 줄 앞은 "조건", 둘째 줄 앞은 "그리고 / 또는" 고르개(바꾸면 그 그룹 전체의 `op` 가 바뀐다), 셋째 줄부터는 같은 글자다.
 * 하위 그룹은 테두리 · 들여쓰기로 구분한다. 그룹 더하기는 깊이 상한(`MAX_FILTER_DEPTH`)에서 꺼진다.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { FilterNode, FilterableType } from '@/lib/database/filter'
import {
  addItem,
  addSubGroup,
  canAddGroup,
  draftGroup,
  draftRule,
  isComplete,
  isDraftGroup,
  operatorsOf,
  readDraft,
  removeItem,
  replaceRule,
  ruleFor,
  setGroupOp,
  toFilterTree,
  withOperator,
  type DraftGroup,
  type FilterRule,
  type RowTitleMap,
} from '@/lib/database/filter-draft'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import type { FilterableColumn } from '@/lib/database/view-columns'
import type { PeopleNames } from './cell-view'
import { FIELD, Popover } from './group-controls'
import { RuleValue } from './rule-value'

export default function FilterPanel({
  workspaceId,
  columns,
  catalog,
  filter,
  types,
  names,
  onKnown,
  relation,
  canEdit,
  onSave,
  onClose,
  add,
  onAdded,
  columnNotes,
  currentPage = false,
}: {
  /** relation 의 "포함" 값에 "이 페이지" 를 고를 수 있다 — 자동화의 조건(EP-1). 보기의 필터는 받지 않는다. */
  currentPage?: boolean
  /** 속성 이름 옆에 적는 말(대시보드의 전체 필터 — "위젯 4개 중 3개" · DG-1). */
  columnNotes?: Readonly<Record<string, string>>
  /** 열 머리의 "이 속성으로 필터"(HM-1) — 지금 조건 뒤(맨 위 묶음)에 이 속성의 초안 줄. 저장은 값을 넣거나 "적용"할 때다. */
  add?: { readonly propertyId: string; readonly seq: number } | null
  /** 줄을 세우고 포커스를 옮겼다. */
  onAdded?: () => void
  workspaceId: string
  columns: FilterableColumn[]
  catalog: OperatorCatalogEntry[]
  filter: FilterNode | null
  types: ReadonlyMap<string, FilterableType>
  /** 사람 값의 이름(6g-2b). */
  names: PeopleNames
  onKnown: (known: PeopleNames) => void
  /** relation 값의 행 고르개가 쓰는 것(10n-45) — 이 뷰의 표 · 고른 행의 제목. */
  relation: { readonly dataSourceId: string; readonly titles: RowTitleMap; readonly onKnown: (known: RowTitleMap) => void }
  canEdit: boolean
  onSave: (next: FilterNode | null) => Promise<boolean>
  onClose: () => void
}) {
  // 열 때 한 번 읽는다(패널이 열려 있는 동안은 초안이 진실이다 — `view-toolbar.tsx` 머리말).
  const [initial] = useState(() => readDraft(filter))
  const [root, setRoot] = useState<DraftGroup>(() => (initial.editable ? initial.root : draftGroup('and')))
  /** 마지막으로 저장한 필터(직렬화). 같으면 보내지 않는다 — 뷰 설정 저장마다 모두의 표가 다시 읽힌다. */
  const saved = useRef<string | null>(null)

  // ── 열 머리에서 온 초안 줄(HM-1) ──
  const [handled, setHandled] = useState(0)
  /** 방금 더한 줄 — 포커스를 옮긴다. 값이 처음부터 든 종류(체크박스 · 검증)는 "적용" 단추가 선다. */
  const [added, setAdded] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  if (add !== undefined && add !== null && add.seq !== handled) {
    setHandled(add.seq)
    const column = columns.find((c) => c.propertyId === add.propertyId)
    if (initial.editable && column !== undefined) {
      const item = draftRule(ruleFor(column.propertyId, column.type, catalog))
      setRoot(addItem(root, root.key, item))
      setAdded(item.key)
    }
  }
  // 값 칸으로, 값이 없는 연산자면 연산자 고르개로. 패널이 막 선 참이면 `Popover` 의 첫 조작 포커스 뒤에 옮긴다(자식의 효과가 먼저다)
  useEffect(() => {
    if (add === undefined || add === null || add.seq !== handled) return
    const row = added === null ? null : listRef.current?.querySelector(`[data-rule-key="${added}"]`)
    const target =
      row?.querySelector<HTMLElement>('[data-rule-value] :is(input, select, button, textarea)') ?? row?.querySelector<HTMLElement>('[aria-label="필터 조건"]')
    target?.focus()
    onAdded?.()
  })

  if (!initial.editable) {
    return (
      <Popover label="필터" testId="db-filter-panel" onClose={onClose}>
        <p className="text-sm text-neutral-600 dark:text-neutral-300" data-testid="db-filter-not-editable">
          이 뷰의 필터는 묶음이 너무 깊거나 한 묶음의 조건이 너무 많아 여기서 고칠 수 없습니다.
        </p>
        {canEdit && (
          <button
            type="button"
            data-testid="db-filter-clear"
            onClick={() => void onSave(null).then((ok) => ok && onClose())}
            className="self-start rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700"
          >
            필터 지우기
          </button>
        )}
      </Popover>
    )
  }

  const commit = (next: DraftGroup) => {
    setRoot(next)
    const key = JSON.stringify(toFilterTree(next, types, catalog))
    const previous = saved.current ?? JSON.stringify(toFilterTree(initial.root, types, catalog))
    if (key === previous) return
    saved.current = key
    setAdded(null)
    void onSave(JSON.parse(key) as FilterNode | null).then((ok) => {
      // 저장이 거부되면 "보냈다"는 기록을 되돌린다. 안 그러면 같은 초안을 다시 보낼 수 없다.
      if (!ok) saved.current = previous
    })
  }

  const renderRule = (key: number, rule: FilterRule, lead: ReactNode): ReactNode => {
    const column = columns.find((c) => c.propertyId === rule.property_id)
    const entry = column
      ? catalog.find((e) => e.propertyType === column.type && e.operator === rule.operator)
      : undefined
    const replace = (next: FilterRule) => commit(replaceRule(root, key, next))
    return (
      <li key={key} data-testid="db-filter-rule" data-rule-key={key} className="flex flex-wrap items-center gap-1">
        {lead}
        <select
          aria-label="필터 속성"
          value={rule.property_id}
          disabled={!canEdit}
          onChange={(e) => {
            const picked = columns.find((c) => c.propertyId === e.target.value)
            if (picked) replace(ruleFor(picked.propertyId, picked.type, catalog))
          }}
          className={FIELD}
        >
          {column === undefined && <option value={rule.property_id}>지워진 속성</option>}
          {columns.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {columnNotes?.[c.propertyId] === undefined ? c.name : `${c.name} · ${columnNotes[c.propertyId]}`}
            </option>
          ))}
        </select>

        {column === undefined ? (
          // F-03-17: 지워진 속성의 규칙은 "비활성 표시하고 무시".
          <span className="text-xs text-neutral-400">무시됨</span>
        ) : (
          <>
            <select
              aria-label="필터 조건"
              value={rule.operator}
              disabled={!canEdit}
              onChange={(e) => replace(withOperator(rule, e.target.value, column.type, catalog))}
              className={FIELD}
            >
              {/* 연산자는 카탈로그에서 온다 — 코드에 박지 않는다(F-03-17). */}
              {operatorsOf(catalog, column.type).map((o) => (
                <option key={o.operator} value={o.operator}>
                  {o.label}
                </option>
              ))}
            </select>
            {entry?.arity === 1 && (
              <span data-rule-value className="contents">
                <RuleValue
                  key={rule.property_id}
                  column={column}
                  operator={rule.operator}
                  value={rule.value}
                  people={{ workspaceId, names, onKnown }}
                  relation={{ workspaceId, propertyId: rule.property_id, currentPage: currentPage && rule.operator === 'contains', ...relation }}
                  disabled={!canEdit}
                  onChange={(value) =>
                    replace(
                      value === undefined
                        ? { property_id: rule.property_id, operator: rule.operator }
                        : { ...rule, value },
                    )
                  }
                />
              </span>
            )}
            {!isComplete(rule, column.type, catalog) && (
              <span className="text-xs text-neutral-400">값을 넣으면 적용됩니다</span>
            )}
            {/* 열 머리에서 온 줄의 값이 처음부터 들어 있으면(체크박스 · 검증 · "비어 있음") 바꾸지 않고도 저장할 길(HM-1) */}
            {key === added && isComplete(rule, column.type, catalog) && (
              <button
                type="button"
                data-testid="db-filter-apply"
                onClick={() => commit(root)}
                className="rounded-md border border-neutral-300 px-2 py-0.5 text-sm dark:border-neutral-700"
              >
                적용
              </button>
            )}
          </>
        )}

        {canEdit && (
          <button
            type="button"
            aria-label="필터 규칙 삭제"
            data-testid="db-filter-remove"
            onClick={() => commit(removeItem(root, key))}
            className="px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
          >
            ×
          </button>
        )}
      </li>
    )
  }

  /** 줄 앞의 말 — 첫 줄 "조건" · 둘째 줄 그리고/또는 고르개 · 셋째 줄부터 같은 글자. */
  const lead = (group: DraftGroup, index: number): ReactNode => {
    if (index === 0) return <span className="w-14 shrink-0 text-xs text-neutral-500">조건</span>
    if (index === 1) {
      return (
        <select
          aria-label="그리고 또는"
          data-testid="db-filter-op"
          value={group.op}
          disabled={!canEdit}
          onChange={(e) => commit(setGroupOp(root, group.key, e.target.value === 'or' ? 'or' : 'and'))}
          className={`${FIELD} w-14 shrink-0`}
        >
          <option value="and">그리고</option>
          <option value="or">또는</option>
        </select>
      )
    }
    return (
      <span className="w-14 shrink-0 text-xs text-neutral-500" data-testid="db-filter-op-text">
        {group.op === 'or' ? '또는' : '그리고'}
      </span>
    )
  }

  const renderGroup = (group: DraftGroup, depth: number): ReactNode => (
    <div
      key={group.key}
      data-testid={depth === 1 ? 'db-filter-root' : 'db-filter-group'}
      data-depth={depth}
      className={
        depth === 1
          ? 'flex flex-col gap-2'
          : 'flex flex-1 flex-col gap-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-700'
      }
    >
      <ul className="flex flex-col gap-2">
        {group.items.map((item, index) =>
          isDraftGroup(item) ? (
            <li key={item.key} data-testid="db-filter-subgroup" className="flex flex-wrap items-start gap-1">
              {lead(group, index)}
              {renderGroup(item, depth + 1)}
              {canEdit && (
                <button
                  type="button"
                  aria-label="필터 그룹 삭제"
                  data-testid="db-filter-group-remove"
                  onClick={() => commit(removeItem(root, item.key))}
                  className="px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                >
                  ×
                </button>
              )}
            </li>
          ) : (
            renderRule(item.key, item.rule, lead(group, index))
          ),
        )}
      </ul>

      {canEdit && columns.length > 0 && (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            data-testid={depth === 1 ? 'db-filter-add' : 'db-filter-group-add-rule'}
            onClick={() => commit(addItem(root, group.key, draftRule(ruleFor(columns[0].propertyId, columns[0].type, catalog))))}
            className="rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            + 규칙 더하기
          </button>
          {/* 3층 그룹이면 끈다 — 층은 그룹만 센다(루트 = 1 · `MAX_FILTER_DEPTH` 3 · 결정표 13). */}
          <button
            type="button"
            data-testid={depth === 1 ? 'db-filter-add-group' : 'db-filter-group-add-group'}
            disabled={!canAddGroup(depth)}
            title={canAddGroup(depth) ? undefined : '필터 그룹은 이 깊이까지만 만들 수 있습니다'}
            onClick={() => commit(addSubGroup(root, group.key, depth))}
            className="rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-neutral-800"
          >
            + 필터 그룹 더하기
          </button>
        </div>
      )}
    </div>
  )

  return (
    <Popover label="필터" testId="db-filter-panel" onClose={onClose}>
      {root.items.length === 0 && <p className="text-sm text-neutral-400">걸린 필터가 없습니다.</p>}
      <div ref={listRef}>{renderGroup(root, 1)}</div>
    </Popover>
  )
}
