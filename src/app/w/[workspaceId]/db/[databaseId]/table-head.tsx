/**
 * 표의 머리 행(HC-6 — `database-table.tsx` 에서 옮겼다) — 열 이름 · 메뉴 · 끼워 넣기 · 폭 손잡이 · 속성 추가. 상태는 표가 갖는다.
 */

import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'

import type { DatabaseAccess } from '@/lib/database/database'
import type { RowJson } from '@/lib/database/http'
import { isSortable, type ViewColumn } from '@/lib/database/view-columns'
import { defaultColumnWidth } from '@/lib/database/cell-format'
import type { FormulaPlan } from '@/lib/database/formula-plan'
import type { headerState } from '@/lib/database/row-selection'
import { autofillTitle } from '@/lib/ai/autofill-config'
import { TYPE_ICON, TYPE_LABEL } from './cell-view'
import { PropertyInfo } from './property-info'
import { AddColumn, ColumnMenu, InsertColumn } from './column-controls-lazy'
import type { TableChrome } from './database-table'
import type { useAddColumns } from './use-add-columns'
import type { useColumnDrag } from './use-column-drag'
import type { useRowSelection } from './row-selection-host'
import type { useSelectionStore } from './use-row-selection'
import type { columnActions } from './column-actions'

type AddColumns = ReturnType<typeof useAddColumns>
type ColumnDragState = ReturnType<typeof useColumnDrag>

/** 설명(DD-1)이 있는 열만 이름을 따로 감싸 자른다 — 없으면 이름 칸의 모양 그대로(글이 칸 바로 밑에 선다). */
function ClippedName({ clipped, children }: { clipped: boolean; children: ReactNode }) {
  return clipped ? <span className="min-w-0 truncate">{children}</span> : children
}

export function TableHead({
  theadRef,
  isGrid,
  workspaceId,
  viewId,
  dataSourceId,
  tableName,
  access,
  chrome,
  columns,
  rows,
  relationChoices,
  formulaPlan,
  selectable,
  selection,
  selectionStore,
  headerPick,
  canLayout,
  colDrag,
  frozenAt,
  frozenStyle,
  frozenClass,
  describedBy,
  actionsFor,
  quickFilter,
  inserting,
  setInserting,
  headerButton,
  addCallbacks,
  onColumnGrab,
  onColumnGrabMove,
  endColumnGrab,
  patchColumn,
  commitColumnWidth,
}: {
  theadRef: RefObject<HTMLTableSectionElement | null>
  isGrid: boolean
  workspaceId: string
  viewId: string
  dataSourceId: string
  tableName: string
  access: DatabaseAccess
  chrome: TableChrome | null
  columns: ViewColumn[]
  rows: RowJson[]
  relationChoices: { propertyId: string; name: string; targetDataSourceId: string }[]
  formulaPlan: FormulaPlan | null
  selectable: boolean
  selection: ReturnType<typeof useRowSelection>
  selectionStore: ReturnType<typeof useSelectionStore>['store']
  headerPick: ReturnType<typeof headerState>
  canLayout: boolean
  colDrag: ColumnDragState['colDrag']
  frozenAt: ColumnDragState['frozenAt']
  frozenStyle: (c: number) => CSSProperties | undefined
  frozenClass: (c: number, z: string) => string
  describedBy: (column: ViewColumn) => string | undefined
  actionsFor: (column: ViewColumn) => ReturnType<typeof columnActions>
  quickFilter: (column: ViewColumn) => { onFilter?: (from: Element | null) => void }
  inserting: { readonly propertyId: string; readonly side: 'left' | 'right' } | null
  setInserting: (inserting: null) => void
  headerButton: AddColumns['headerButton']
  addCallbacks: AddColumns['addCallbacks']
  onColumnGrab: ColumnDragState['onColumnGrab']
  onColumnGrabMove: ColumnDragState['onColumnGrabMove']
  endColumnGrab: ColumnDragState['endColumnGrab']
  patchColumn: ColumnDragState['patchColumn']
  commitColumnWidth: ColumnDragState['commitColumnWidth']
}) {
  return (
    <thead ref={theadRef} role="rowgroup" className={isGrid ? undefined : 'sr-only'}>
      <tr role="row" className="group/head">
        {columns.map((column, c) => {
          const dropSide = colDrag?.drop?.markId === column.propertyId ? colDrag.drop.side : undefined
          return (
          <th
            key={column.propertyId}
            scope="col"
            data-property-id={column.propertyId}
            data-frozen={frozenAt !== null && c < frozenAt.length ? 'true' : undefined}
            aria-describedby={describedBy(column)}
            // 끌고 있는 칸 · 놓을 자리의 표시선(칸 안쪽 가장자리 — 표 상자 밖으로 그리지 않는다)
            data-col-dragging={colDrag?.id === column.propertyId ? 'true' : undefined}
            data-col-drop={dropSide}
            style={{ width: column.width ?? defaultColumnWidth(column.type), ...frozenStyle(c) }}
            // 머리 칸 — 디자인-6a(노션 실측: 높이 36px · 14px · 굵기 400 · 흐린 글자 · 아래 선만 — 머리에는 세로선이 없다)
            className={`${frozenClass(c, 'z-[3]')} h-9 border-b border-[rgba(42,28,0,0.07)] px-2 text-left text-sm font-normal text-[rgb(125,122,117)] dark:border-[rgba(255,255,243,0.082)] dark:text-[#ada9a3] ${
              colDrag?.id === column.propertyId ? 'opacity-50' : ''
            } ${
              dropSide === 'before'
                ? 'shadow-[inset_2px_0_0_theme(colors.blue.500)]'
                : dropSide === 'after'
                  ? 'shadow-[inset_-2px_0_0_theme(colors.blue.500)]'
                  : ''
            }`}
          >
            {/*
              `th` 에 truncate(overflow: hidden)를 걸지 않는다 — 머리 메뉴 팝오버가
              잘린다. 자르는 것은 이름 칸뿐이다.
            */}
            <div className="flex items-center gap-1">
              {selectable && column.type === 'title' && (
                // 불러온 행 모두(MR-1) — 일부면 가운데 상태. 마우스를 올리거나 고른 것이 있으면 선다
                <input
                  type="checkbox"
                  data-testid="db-row-check-all"
                  aria-label="불러온 행 모두 고르기"
                  ref={(el) => {
                    if (el) el.indeterminate = headerPick === 'some'
                  }}
                  checked={headerPick === 'all'}
                  onChange={() => selectionStore.toggleAll(rows.map((r) => r.id))}
                  className={`size-3.5 shrink-0 cursor-pointer focus-visible:opacity-100 group-hover/head:opacity-100 touch:opacity-100 ${selection.ids.size > 0 ? '' : 'opacity-0'}`}
                />
              )}
              <span
                // 설명(DD-1)의 ⓘ 는 이름 곁 — 이름이 먼저 줄고 아주 좁으면 감춘다(`@container`)
                className={`min-w-0 flex-1 ${column.description === undefined ? 'truncate' : '@container flex items-center gap-1'} ${canLayout && columns.length > 1 ? 'cursor-grab touch-none select-none' : ''}`}
                data-testid="db-column-grab"
                {...(canLayout && columns.length > 1
                  ? {
                      // 이름 자리를 끌어 순서를 바꾼다(CW-1) — 4px 이상 움직여야 끌기, 그 전에 떼면 그냥 클릭이다
                      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onColumnGrab(column.propertyId, e),
                      onPointerMove: onColumnGrabMove,
                      onPointerUp: (e: ReactPointerEvent<HTMLElement>) => endColumnGrab(e, false),
                      onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => endColumnGrab(e, true),
                    }
                  : {})}
              >
                <ClippedName clipped={column.description !== undefined}>
                <span aria-hidden className="mr-1.5 text-[rgb(142,139,134)] dark:text-neutral-500">
                  {TYPE_ICON[column.type]}
                </span>
                {column.name}
                {column.autofill !== undefined && (
                  // AI 자동 채우기가 켜진 속성(AF-1) — 누구에게나 보인다 · 글리프는 CSS(머리의 글자에 섞이지 않게)
                  <span
                    role="img"
                    data-testid="db-column-ai"
                    aria-label={autofillTitle(column.autofill)}
                    title={autofillTitle(column.autofill)}
                    className="ml-1 text-xs text-violet-600 after:content-['✦'] dark:text-violet-300"
                  />
                )}
                <span className="sr-only"> ({TYPE_LABEL[column.type]})</span>
                </ClippedName>
                {column.description !== undefined && (
                  <PropertyInfo name={column.name} description={column.description} describedId={describedBy(column)!} className="@max-[4.5rem]:hidden" />
                )}
              </span>
              {/* 감춘 머리 안의 버튼은 Tab 으로는 닿는데 보이지 않는다 — List 에는 두지 않는다. 속성(원본)과 뷰 설정(그릇)을 함께
                  여는 메뉴라 둘 다 있어야 선다(N-2). */}
              {canLayout && (
                <ColumnMenu
                  name={column.name}
                  isTitle={column.type === 'title'}
                  sortable={isSortable(column)}
                  canEditProperty={access.canEditStructure}
                  {...actionsFor(column)}
                  {...quickFilter(column)}
                />
              )}
              {/* 뷰를 못 고치는 사람에게는 필터 하나만(나만의 필터가 된다 · HM-1) */}
              {!canLayout && isGrid && 'onFilter' in quickFilter(column) && (
                <ColumnMenu name={column.name} isTitle={column.type === 'title'} sortable={false} canEditProperty={false} description={column.description} {...quickFilter(column)} />
              )}
            </div>
            {inserting?.propertyId === column.propertyId && canLayout && access.canEditStructure && (
              <InsertColumn
                key={inserting.side}
                workspaceId={workspaceId}
                dataSourceId={dataSourceId}
                tableName={tableName}
                relations={relationChoices}
                hasUniqueId={columns.some((col) => col.type === 'unique_id')}
                hasVerification={columns.some((col) => col.type === 'verification')}
                {...addCallbacks({ viewId, propertyId: column.propertyId, side: inserting.side })}
                formulaPlan={formulaPlan}
                previewCells={rows[0]?.properties ?? null}
                insert={{
                  side: inserting.side,
                  onClose: (made) => {
                    setInserting(null)
                    if (!made) requestAnimationFrame(() => headerButton(column.propertyId)?.focus())
                  },
                }}
              />
            )}
            {/* 폭 손잡이(CW-1) — `th` 안 오른쪽 끝(absolute). 구조를 고칠 수 있는 사람에게만 */}
            {canLayout && chrome !== null && (
              <chrome.ColumnResizeHandle
                propertyId={column.propertyId}
                name={column.name}
                width={column.width ?? defaultColumnWidth(column.type)}
                savedWidth={column.width}
                onLive={(width) => patchColumn(column.propertyId, { width })}
                onCommit={(width, base) => void commitColumnWidth(column.propertyId, width, base)}
              />
            )}
          </th>
          )
        })}
        {access.canEditStructure && isGrid && (
          <th className="w-11 border-b border-[rgba(42,28,0,0.07)] p-0 dark:border-[rgba(255,255,243,0.082)]">
            <AddColumn
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              tableName={tableName}
              relations={relationChoices}
              hasUniqueId={columns.some((c) => c.type === 'unique_id')}
              hasVerification={columns.some((c) => c.type === 'verification')}
              {...addCallbacks()}
              formulaPlan={formulaPlan}
              previewCells={rows[0]?.properties ?? null}
            />
          </th>
        )}
      </tr>
    </thead>
  )
}
