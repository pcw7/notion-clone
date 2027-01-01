'use client'

/**
 * 관련 데이터베이스 탭의 필터 · 정렬 · 보이는 속성 (LT-5 · F-16-08 · 정본 [보강 LT-5])
 *
 * 탭 표 위에 "걸린 표시"(`필터 2 · 정렬 1`)와, 탭 메뉴에서 고른 패널 하나를 세운다. 필터 · 정렬 패널은 데이터베이스 화면의 것 그대로다
 * (`FilterPanel` · `SortPanel` — 누를 때 받는다 · 연산자 목록도 그때). 저장은 탭 라우트로 하고(`onSave`), 자동 조건("지금 페이지와 이어진 행")은
 * 서버가 늘 붙이므로 패널에 없다 — 머리에 말로 적는다. `tab-table.tsx` 의 조각이다(행 페이지의 처음 받는 JS 밖).
 */

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'

import type { FilterNode, FilterableType, SortKey } from '@/lib/database/filter'
import { filterLeaves, liveSorts, type RowTitleMap } from '@/lib/database/filter-draft'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import { filterColumnsOf, isSortable, type ViewColumn } from '@/lib/database/view-columns'
import { TYPE_ICON, type PeopleNames } from '../db/[databaseId]/cell-view'
import { Popover, PopoverExtras } from '../db/[databaseId]/group-controls'

const FilterPanel = dynamic(() => import('../db/[databaseId]/filter-panel'), { ssr: false })
const SortPanel = dynamic(() => import('../db/[databaseId]/sort-panel'), { ssr: false })

export type TabPanel = 'filter' | 'sort' | 'columns'

/** 저장 하나 — 탭 라우트의 PATCH 몸(버전은 부르는 쪽이 붙인다). */
export type TabPatch = {
  readonly filter?: FilterNode | null
  readonly sorts?: readonly SortKey[]
  readonly columns?: readonly { readonly propertyId: string; readonly visible: boolean }[]
}

export type TabSettingsHost = {
  /** 레이아웃을 고칠 수 있는 사람 — 아니면 걸린 표시가 글뿐이다. */
  readonly canEdit: boolean
  readonly panel: TabPanel | null
  readonly busy: boolean
  /** 충돌 뒤에 패널을 새로 세운다(서버의 값에서 다시 시작). */
  readonly round: number
  readonly setPanel: (panel: TabPanel | null) => void
  readonly onSave: (patch: TabPatch) => Promise<boolean>
}

let catalogCache: OperatorCatalogEntry[] | null = null

const LINK = 'rounded px-1 underline-offset-2 hover:underline'

export function TabSettings({
  workspaceId,
  targetDataSourceId,
  filter,
  sorts,
  columns,
  names,
  titles,
  host,
}: {
  workspaceId: string
  targetDataSourceId: string
  /** 사용자 몫의 조건(자동 조건은 없다). */
  filter: FilterNode | null
  sorts: readonly SortKey[]
  /** 대상 표의 열 전부(숨긴 것 포함) — 보는 사람의 행 응답에 온 것. */
  columns: ViewColumn[]
  names: PeopleNames
  titles: RowTitleMap
  host: TabSettingsHost
}) {
  const { panel, setPanel, canEdit } = host
  const filterColumns = filterColumnsOf(columns)
  const types = new Map<string, FilterableType>(filterColumns.map((c) => [c.propertyId, c.type]))
  const liveKeys = liveSorts([...sorts], types)
  const applied = [
    { panel: 'filter' as const, label: '필터', count: filter === null ? 0 : filterLeaves(filter).length },
    { panel: 'sort' as const, label: '정렬', count: liveKeys.length },
  ].filter((item) => item.count > 0)
  const close = () => setPanel(null)

  return (
    <>
      {applied.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-neutral-500" data-testid="layout-tab-applied">
          {applied.map((item, i) => (
            <span key={item.panel} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>·</span>}
              {canEdit ? (
                <button type="button" data-testid={`layout-tab-applied-${item.panel}`} className={LINK} onClick={() => setPanel(panel === item.panel ? null : item.panel)}>
                  {item.label} {item.count}
                </button>
              ) : (
                <span data-testid={`layout-tab-applied-${item.panel}`}>
                  {item.label} {item.count}
                </span>
              )}
            </span>
          ))}
        </p>
      )}
      {canEdit && panel !== null && (
        <div className="relative" data-testid="layout-tab-settings">
          <PopoverExtras
            value={{
              head: (
                <div className="flex flex-col gap-0.5 text-xs text-neutral-500" data-testid="layout-tab-settings-note">
                  <p className="font-medium text-neutral-700 dark:text-neutral-300">모든 행의 이 탭에 적용됩니다</p>
                  {panel === 'filter' && <p>지금 페이지와 이어진 행만 보입니다 — 이 조건은 뺄 수 없습니다</p>}
                </div>
              ),
              foot: (
                <button type="button" data-testid="layout-tab-settings-close" className={`${LINK} self-end text-xs text-neutral-500`} onClick={close}>
                  닫기
                </button>
              ),
            }}
          >
            {panel === 'filter' && (
              <TabFilter
                key={host.round}
                workspaceId={workspaceId}
                targetDataSourceId={targetDataSourceId}
                filter={filter}
                columns={filterColumns}
                types={types}
                names={names}
                titles={titles}
                onSave={(next) => host.onSave({ filter: next })}
                onClose={close}
              />
            )}
            {panel === 'sort' && (
              <SortPanel
                key={host.round}
                columns={filterColumns.filter(isSortable)}
                sorts={liveKeys}
                canEdit
                onSave={(next) => host.onSave({ sorts: next })}
                onClose={close}
              />
            )}
            {panel === 'columns' && <ColumnsPanel key={host.round} columns={columns} busy={host.busy} onSave={host.onSave} onClose={close} />}
          </PopoverExtras>
        </div>
      )}
    </>
  )
}

/** 필터 패널 — 연산자 목록을 처음 열 때 받는다. 방금 고른 사람 · 행의 이름은 다음 행 응답이 올 때까지 여기서 든다. */
function TabFilter({
  workspaceId,
  targetDataSourceId,
  names,
  titles,
  ...props
}: {
  workspaceId: string
  targetDataSourceId: string
  filter: FilterNode | null
  columns: ReturnType<typeof filterColumnsOf>
  types: ReadonlyMap<string, FilterableType>
  names: PeopleNames
  titles: RowTitleMap
  onSave: (next: FilterNode | null) => Promise<boolean>
  onClose: () => void
}) {
  const [catalog, setCatalog] = useState(catalogCache)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<PeopleNames>({})
  const [pickedTitles, setPickedTitles] = useState<RowTitleMap>({})
  useEffect(() => {
    if (catalog !== null) return
    let live = true
    fetch(`/api/workspaces/${workspaceId}/filter-operators`)
      .then(async (res) => {
        if (!res.ok) throw new Error('filter-operators')
        catalogCache = ((await res.json()) as { operators: OperatorCatalogEntry[] }).operators
        if (live) setCatalog(catalogCache)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [catalog, workspaceId])

  if (catalog === null) {
    return failed ? (
      <p role="alert" className="text-xs text-danger">
        필터를 불러오지 못했습니다
      </p>
    ) : null
  }
  return (
    <FilterPanel
      {...props}
      workspaceId={workspaceId}
      catalog={catalog}
      names={{ ...picked, ...names }}
      onKnown={(known) => setPicked((current) => ({ ...current, ...known }))}
      relation={{
        dataSourceId: targetDataSourceId,
        titles: { ...pickedTitles, ...titles },
        onKnown: (known) => setPickedTitles((current) => ({ ...current, ...known })),
      }}
      canEdit
    />
  )
}

/** 대상 표의 속성마다 스위치 하나 — 이름 속성은 끌 수 없다. 열의 차례 · 폭은 여기서 안 고친다. */
function ColumnsPanel({
  columns,
  busy,
  onSave,
  onClose,
}: {
  columns: ViewColumn[]
  busy: boolean
  onSave: (patch: TabPatch) => Promise<boolean>
  onClose: () => void
}) {
  /** 방금 누른 값 — 다음 행 응답이 오기 전에도 누른 대로 보인다. */
  const [picked, setPicked] = useState<Readonly<Record<string, boolean>>>({})
  const toggle = (column: ViewColumn, visible: boolean) => {
    setPicked((current) => ({ ...current, [column.propertyId]: visible }))
    void onSave({ columns: [{ propertyId: column.propertyId, visible }] }).then((ok) => {
      if (!ok) setPicked((current) => ({ ...current, [column.propertyId]: !visible }))
    })
  }
  return (
    <Popover label="보이는 속성" testId="layout-tab-columns-panel" onClose={onClose}>
      <ul className="flex max-h-[50vh] flex-col overflow-y-auto">
        {columns.map((column) => {
          const fixed = column.type === 'title'
          const on = fixed || (picked[column.propertyId] ?? column.visible)
          return (
            <li key={column.propertyId}>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-disabled={fixed || busy}
                data-testid="layout-tab-column"
                data-property-id={column.propertyId}
                title={fixed ? '이름은 늘 보입니다' : undefined}
                onClick={(e) => {
                  e.currentTarget.focus()
                  if (!fixed && !busy) toggle(column, !on)
                }}
                className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm hover:bg-neutral-100 aria-disabled:cursor-default dark:hover:bg-neutral-800"
              >
                <span aria-hidden className="w-4 shrink-0 text-center text-neutral-400">
                  {TYPE_ICON[column.type]}
                </span>
                <span className="min-w-0 flex-1 truncate">{column.name}</span>
                <span
                  aria-hidden
                  className={`flex h-4 w-7 shrink-0 rounded-full p-0.5 ${on ? 'justify-end bg-blue-600' : 'justify-start bg-neutral-300 dark:bg-neutral-600'} ${fixed ? 'opacity-40' : ''}`}
                >
                  <span className="size-3 rounded-full bg-white" />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Popover>
  )
}
