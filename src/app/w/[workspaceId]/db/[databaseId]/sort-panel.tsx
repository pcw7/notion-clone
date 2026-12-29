'use client'

/**
 * 정렬 패널 (F-04-10 · 정본 §3.6) — `view-toolbar.tsx` 에서 나눔 (HC-8). "정렬" 단추를 누를 때에야 읽는다(번들 예산).
 */

import { useState } from 'react'
import { MAX_SORT_KEYS, type SortKey } from '@/lib/database/filter'
import { addSort, moveSort } from '@/lib/database/filter-draft'
import type { FilterableColumn } from '@/lib/database/view-columns'
import { FIELD, Popover } from './group-controls'

export default function SortPanel({
  columns,
  sorts,
  canEdit,
  onSave,
  onClose,
}: {
  /** 정렬할 수 있는 컬럼만(`isSortable`). */
  columns: FilterableColumn[]
  sorts: SortKey[]
  canEdit: boolean
  onSave: (next: SortKey[]) => Promise<boolean>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<SortKey[]>(sorts)
  const commit = (next: SortKey[]) => {
    setDraft(next)
    void onSave(next)
  }
  const used = new Set(draft.map((s) => s.property_id))
  const unused = columns.filter((c) => !used.has(c.propertyId))

  return (
    <Popover label="정렬" testId="db-sort-panel" onClose={onClose}>
      {draft.length === 0 && <p className="text-sm text-neutral-400">정렬이 없습니다. 행은 만든 순서로 보입니다.</p>}

      <ol className="flex flex-col gap-2">
        {draft.map((sort, i) => (
          <li key={sort.property_id} data-testid="db-sort-rule" className="flex flex-wrap items-center gap-1">
            <span className="w-4 text-xs text-neutral-400">{i + 1}</span>
            <select
              aria-label="정렬 속성"
              value={sort.property_id}
              disabled={!canEdit}
              onChange={(e) => commit(draft.map((s, j) => (j === i ? { ...s, property_id: e.target.value } : s)))}
              className={FIELD}
            >
              {/* 이미 다른 키가 쓴 속성은 고를 수 없다 — 서버가 거부하고, 두 번째 키는 아무 일도 안 한다. */}
              {columns
                .filter((c) => c.propertyId === sort.property_id || !used.has(c.propertyId))
                .map((c) => (
                  <option key={c.propertyId} value={c.propertyId}>
                    {c.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="정렬 방향"
              value={sort.direction}
              disabled={!canEdit}
              onChange={(e) =>
                commit(draft.map((s, j) => (j === i ? { ...s, direction: e.target.value as SortKey['direction'] } : s)))
              }
              className={FIELD}
            >
              <option value="asc">오름차순</option>
              <option value="desc">내림차순</option>
            </select>
            {canEdit && (
              <>
                <button type="button" aria-label="우선순위 올리기" disabled={i === 0} onClick={() => commit(moveSort(draft, i, -1))} className="px-1 text-neutral-400 disabled:opacity-30">
                  ↑
                </button>
                <button type="button" aria-label="우선순위 내리기" disabled={i === draft.length - 1} onClick={() => commit(moveSort(draft, i, 1))} className="px-1 text-neutral-400 disabled:opacity-30">
                  ↓
                </button>
                <button type="button" aria-label="정렬 삭제" data-testid="db-sort-remove" onClick={() => commit(draft.filter((_, j) => j !== i))} className="px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
                  ×
                </button>
              </>
            )}
          </li>
        ))}
      </ol>

      {canEdit && draft.length < MAX_SORT_KEYS && unused.length > 0 && (
        <button
          type="button"
          data-testid="db-sort-add"
          onClick={() => commit(addSort(draft, unused[0].propertyId))}
          className="self-start rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          + 정렬 추가
        </button>
      )}
      {draft.length >= MAX_SORT_KEYS && (
        <p className="text-xs text-neutral-400">정렬은 {MAX_SORT_KEYS}개까지입니다.</p>
      )}
    </Popover>
  )
}
