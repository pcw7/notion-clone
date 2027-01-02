/**
 * 레이아웃 편집의 미리보기 (LE-1 · F-16-01 *"현재 열려 있는 행에 즉시 미리보기로 반영"* · 정본 §3.6 [보강 LE-1])
 *
 * 초안대로 이 행을 그린다 — 보기만 한다(`inert` · `aria-hidden` · 목록이 진실이다). 표(`DatabaseTable`)를 한 벌 더 세우지 않고 칸의 읽기
 * 조각(`cell-view.tsx`)만 쓴다 — 표는 실시간 구독 · 팝오버 · 같은 `data-testid` 를 함께 들고 온다. 그 조각들이 단
 * `data-testid` 는 남는다 — 편집하는 동안에도 숨은 진짜 표가 DOM 에서 앞이라, 이름으로 찾으면 표가 먼저 걸린다.
 *
 * "비었을 때 숨기기"는 이 행의 값으로 판정한다(`isRowPropertyEmpty`) — 서버의 `emptyHidden` 은 적용된 레이아웃의 것이다.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { formulaEvaluator, formulaValuesByRow, type FormulaPlan } from '@/lib/database/formula-plan'
import type { RowJson } from '@/lib/database/http'
import type { DraftItem, DraftLists } from '@/lib/database/layout-draft'
import type { PageSettings } from '@/lib/database/page-settings'
import { isRowPropertyEmpty } from '@/lib/database/row-empty'
import { EMPTY_ROLLUP_PAGE } from '@/lib/database/rollup-functions'
import { describeTableCell } from '@/lib/database/table-cell'
import type { ViewColumn } from '@/lib/database/view-columns'
import {
  AutoMetaDisplay,
  CellDisplay,
  FormulaDisplay,
  RelationChips,
  TYPE_ICON,
  VerificationDisplay,
  type PeopleNames,
  type RelationIcons,
  type RelationLabels,
} from '../db/[databaseId]/cell-view'
import { usePeopleNames } from '../db/[databaseId]/use-people-names'

/** 미리보기가 그릴 이 행 — 표에 준 것과 같은 값. */
export type PreviewRow = {
  readonly workspaceId: string
  readonly row: RowJson
  readonly relationLabels: RelationLabels
  readonly relationIcons: RelationIcons
  readonly peopleNames: PeopleNames
  readonly formulaPlan: FormulaPlan | null
}

export function RowLayoutPreview(
  props: PreviewRow & { readonly columns: readonly ViewColumn[]; readonly lists: DraftLists; readonly settings: PageSettings },
) {
  const { row, columns, lists, settings, workspaceId } = props
  const evaluator = useMemo(() => (props.formulaPlan === null ? null : formulaEvaluator(props.formulaPlan)), [props.formulaPlan])
  const formulaValues = formulaValuesByRow(evaluator, [row], columns)
  const values = formulaValues?.get(row.id)
  const formulas = evaluator === null || values === undefined ? null : { values, errors: evaluator.errors }
  const { names, metaLabels } = usePeopleNames(workspaceId, props.peopleNames, [row], columns)
  const people = { ...names, ...props.peopleNames }
  const byId = new Map(columns.map((c) => [c.propertyId, c]))

  const value = (column: ViewColumn) => {
    const { cell, empty } = describeTableCell({ row, column, variant: 'record', isSelected: false, formulas: evaluator, formulaValues, rollups: EMPTY_ROLLUP_PAGE })
    if (cell.kind === 'button') return <span className="rounded border border-neutral-200 px-1.5 text-xs dark:border-neutral-700">{column.name}</span>
    if (empty) return <span className="text-neutral-400">—</span>
    switch (cell.kind) {
      case 'cell':
        return (
          <CellDisplay value={cell.value} options={cell.column.options} names={people} workspaceId={workspaceId} numberFormat={column.numberFormat} dateLook={column} showAs={column.showAs} />
        )
      case 'relation':
        return <RelationChips value={cell.value} labels={props.relationLabels} icons={props.relationIcons} />
      case 'unique_id':
        return <span>{cell.value}</span>
      case 'auto_meta':
        return <AutoMetaDisplay type={cell.column.type} row={row} labels={metaLabels} look={column} />
      case 'verification':
        return <VerificationDisplay cell={cell.value} names={people} />
      case 'formula':
        return <FormulaDisplay value={cell.value ?? undefined} error={cell.error} look={column} />
      default:
        return <span className="text-neutral-400">—</span>
    }
  }

  const property = (item: DraftItem, place: 'pinned' | 'main' | 'panel' | 'group') => {
    const column = byId.get(item.id)
    if (column === undefined) return null
    // 묶음만 이름 · 값이 한 줄이다 — 고정 · 본문 모듈 · 좁은 패널은 이름이 값 위
    const stacked = place !== 'group'
    return (
      <div
        key={item.id}
        data-testid="row-preview-property"
        data-preview-property={item.id}
        data-preview-place={place}
        className={stacked ? `flex min-w-0 flex-col gap-0.5 ${place === 'pinned' ? 'max-w-48' : ''}` : 'flex min-w-0 items-baseline gap-2'}
      >
        <span className={`truncate text-xs text-neutral-500 ${stacked ? '' : 'w-24 flex-none'}`}>
          {settings.showPropertyIcons && (
            <span data-testid="row-preview-icon" className="mr-1 text-neutral-400">
              {TYPE_ICON[column.type]}
            </span>
          )}
          {item.name}
        </span>
        {/* 표의 수 칸은 오른쪽 맞춤이다 — 여기서는 이름 옆 · 아래에 붙인다 */}
        <span className="min-w-0 flex-1 text-sm [&_.text-right]:text-left">{value(column)}</span>
      </div>
    )
  }

  const items = (list: 'pinned' | 'panel' | 'group') => lists[list].filter((e): e is DraftItem => e !== 'group')
  const grouped = items('group')
  const shown = grouped.filter((item) => {
    const column = byId.get(item.id)
    if (item.display === 'never') return false
    return item.display !== 'empty' || column === undefined || !isRowPropertyEmpty(column, row, formulas)
  })
  const folded = grouped.length - shown.length

  return (
    <div inert className="flex flex-col gap-2 p-2">
      {lists.pinned.length > 0 && (
        <div data-testid="row-preview-pinned" className="flex flex-wrap gap-x-4 gap-y-1 border-b border-neutral-100 pb-2 dark:border-neutral-900">
          {items('pinned').map((item) => property(item, 'pinned'))}
        </div>
      )}
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div data-testid="row-preview-main" className="flex min-w-0 flex-1 flex-col gap-2">
          {lists.main.map((entry) =>
            entry === 'group' ? (
              <div key="group" data-testid="row-preview-group" className="flex flex-col gap-1">
                {shown.map((item) => property(item, 'group'))}
                {folded > 0 && (
                  <span data-testid="row-preview-hidden" className="text-xs text-neutral-400">
                    ▸ 숨긴 속성 {folded}개
                  </span>
                )}
              </div>
            ) : (
              property(entry, 'main')
            ),
          )}
        </div>
        {lists.panel.length > 0 && (
          <div data-testid="row-preview-panel" className="flex flex-none flex-col gap-1 rounded-md border border-neutral-200 p-2 md:w-48 dark:border-neutral-800">
            {items('panel').map((item) => property(item, 'panel'))}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 편집 화면 맨 위의 미리보기 상자 — 높이가 고정이고(초안이 바뀔 때 아래 목록이 밀리지 않는다) 편집기를 굴려도 위에 붙어 있다. 페이지 화면은
 * 상단 바가 위에 고정돼 있어 그 높이만큼 내려 붙인다. 접힘은 이 화면의 상태일 뿐이다.
 */
export function RowLayoutPreviewFrame({ status, children }: { status: string; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false)
  const [top, setTop] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const frame = ref.current?.closest('[data-frame="page"]')
    const bar = frame?.querySelector<HTMLElement>('[data-testid="page-topbar"]')
    if (!bar) return
    const watch = new ResizeObserver(() => setTop(bar.offsetHeight))
    watch.observe(bar)
    return () => watch.disconnect()
  }, [])

  return (
    <div ref={ref} style={{ top }} data-testid="row-layout-preview" className="sticky z-20 -mx-1 bg-[var(--background)] px-1 py-1">
      <div className="flex items-center justify-between gap-2 pb-1">
        <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">이 행에서 이렇게 보입니다</span>
        <button
          type="button"
          data-testid="row-layout-preview-toggle"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
          className="rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          {collapsed ? '펼치기' : '접기'}
        </button>
      </div>
      {!collapsed && (
        <div
          aria-hidden
          tabIndex={-1}
          data-testid="row-layout-preview-box"
          className="h-44 overflow-auto rounded-md border border-neutral-200 bg-neutral-50/50 md:h-64 dark:border-neutral-800 dark:bg-neutral-900/40"
        >
          {children}
        </div>
      )}
      {/* 놓지 못한 까닭 — 자리를 차지하지 않게 상자 아래에 겹쳐 띄운다(아래 목록이 밀리지 않는다) */}
      <p
        role="status"
        data-testid="row-layout-drag-status"
        className={`absolute inset-x-1 top-full text-xs text-warning ${status === '' ? '' : 'rounded border border-neutral-200 bg-[var(--background)] px-2 py-1 shadow-sm dark:border-neutral-700'}`}
      >
        {status}
      </p>
    </div>
  )
}
