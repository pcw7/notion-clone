'use client'

/**
 * "조건에 맞는 행 고치기" 의 조건 칸 (EP-1 · F-08-07) — `action-editor.tsx` 가 그 액션을 그릴 때만 받는다. 표 고르기 · 바꿀 값은 그쪽이다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 EP-1]
 *
 * 조건 화면은 보기의 필터 패널 그대로다(`FilterPanel`). 조건이 없으면 표의 모든 행이라 경고색으로 적는다. 관계 속성의 "포함"에는 "이 페이지"
 * (일하는 행)를 고를 수 있다 — 일하는 행이 없는 자리(정한 시각)에서는 세우지 않는다. 저장 검사는 서버가 한다.
 */

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'

import { formulaFilterType, isFilterableType, type FilterNode, type FilterableType } from '@/lib/database/filter'
import { filterLeaves, filterPeopleIds, filterRowIds, type RowTitleMap } from '@/lib/database/filter-draft'
import { readNumberFormat } from '@/lib/database/number-format'
import type { PropertySummary } from '@/lib/database/property-schema'
import type { FilterableColumn } from '@/lib/database/view-columns'
import type { PeopleNames } from './cell-view'
import * as panelsApi from './table-api-panels'
import { useOperatorCatalog } from './use-operator-catalog'

const FilterPanel = dynamic(() => import('./filter-panel'), { ssr: false })

/** 스키마의 속성 → 필터 패널의 열. 거를 수 없는 타입(버튼 · 롤업 …)은 빠진다 · 수식은 결과 타입으로. */
function columnsOf(properties: readonly PropertySummary[]): FilterableColumn[] {
  return properties.flatMap((p) => {
    const raw: string = p.type
    const type = raw === 'formula' ? formulaFilterType(String(p.config.result_type ?? '')) : isFilterableType(raw) ? raw : null
    if (type === null) return []
    return [{ propertyId: p.id, name: p.name, type, options: p.options ?? [], numberFormat: readNumberFormat(p.config) } as unknown as FilterableColumn]
  })
}

export default function EditRowsCondition({
  p,
  workspaceId,
  dataSourceId,
  filter,
  currentPage,
  onChange,
}: {
  p: string
  workspaceId: string
  /** 고칠 표. */
  dataSourceId: string
  filter: FilterNode | null
  /** "이 페이지" 를 세우는가. */
  currentPage: boolean
  onChange: (filter: FilterNode | null) => void
}) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [properties, setProperties] = useState<readonly PropertySummary[] | 'failed' | null>(null)
  const [names, setNames] = useState<PeopleNames>({})
  const [titles, setTitles] = useState<RowTitleMap>({})
  const { catalog, failed } = useOperatorCatalog(workspaceId)

  useEffect(() => {
    let live = true
    void panelsApi.readProperties(workspaceId, dataSourceId).then((read) => {
      if (live) setProperties(read.ok ? read.value : 'failed')
    })
    return () => {
      live = false
    }
  }, [workspaceId, dataSourceId])

  const columns = Array.isArray(properties) ? columnsOf(properties) : []
  const types = new Map<string, FilterableType>(columns.map((c) => [c.propertyId, c.type]))
  const leaves = filterLeaves(filter)
  // 저장된 조건의 사람 · 행 이름 — 저장한 것은 id 뿐이다(방금 고른 것은 `onKnown` 으로 온다)
  const unknownPeople = filterPeopleIds(leaves, types).filter((id) => names[id] === undefined)
  const unknownRows = filterRowIds(leaves, types).filter((id) => !Object.hasOwn(titles, id))
  const asked = `${unknownPeople.join(',')}|${unknownRows.join(',')}`
  useEffect(() => {
    const [users, pages] = asked.split('|')
    if (users === '' && pages === '') return
    let live = true
    void fetch(`/api/workspaces/${workspaceId}/mention-labels?users=${users}&pages=${pages}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { users?: PeopleNames; pages?: RowTitleMap } | null) => {
        if (!live || body === null) return
        setNames((prev) => ({ ...prev, ...body.users }))
        setTitles((prev) => ({ ...prev, ...body.pages }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [workspaceId, asked])

  const broken = properties === 'failed' || failed
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">조건</span>
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          data-testid={`${p}-condition`}
          disabled={broken || catalog === null || properties === null}
          onClick={() => setOpen((current) => !current)}
          className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          조건 {leaves.length}개
        </button>
      </div>
      {filter === null && (
        <p data-testid={`${p}-condition-all`} className="text-warning">
          이 표의 모든 행을 고칩니다
        </p>
      )}
      {broken && (
        <p role="alert" className="text-danger">
          조건을 불러오지 못했습니다
        </p>
      )}
      {/* Esc 는 여기서 멈춘다 — 패널만 닫고 버튼 설정(컬럼 메뉴)까지 닫지 않게 */}
      {open && catalog !== null && !broken && properties !== null && (
        <div
          className="relative"
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.stopPropagation()
          }}
        >
          <FilterPanel
            workspaceId={workspaceId}
            columns={columns}
            catalog={catalog}
            filter={filter}
            types={types}
            names={names}
            onKnown={(known) => setNames((prev) => ({ ...prev, ...known }))}
            relation={{ dataSourceId, titles, onKnown: (known) => setTitles((prev) => ({ ...prev, ...known })) }}
            currentPage={currentPage}
            canEdit
            onSave={async (next) => {
              onChange(next)
              return true
            }}
            onClose={() => {
              setOpen(false)
              buttonRef.current?.focus()
            }}
          />
        </div>
      )}
    </div>
  )
}
