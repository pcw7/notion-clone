/**
 * 표 아래의 계산 줄(HC-11 — `database-table.tsx` 에서 옮겼다 · 2d-2 · F-04-16) — 표 모양에서만. 마우스를 올리면 계산이 없는 칸에 "계산"이 보인다.
 */

import type { CSSProperties } from 'react'

import type { Calculations } from '@/lib/database/calculate'
import type { DatabaseAccess } from '@/lib/database/database'
import type { ViewAccess } from '@/lib/database/linked-access'
import type { ViewColumn } from '@/lib/database/view-columns'
import type { CalculationCell } from './calculation-cell'
import * as api from './table-api'

export function TableCalcRow({
  columns,
  frozenAt,
  frozenStyle,
  frozenClass,
  chrome,
  calculations,
  viewAccess,
  access,
  workspaceId,
  viewId,
  afterStructure,
}: {
  columns: ViewColumn[]
  frozenAt: readonly number[] | null
  frozenStyle: (c: number) => CSSProperties | undefined
  frozenClass: (c: number, z: string) => string
  chrome: { readonly CalculationCell: typeof CalculationCell } | null
  calculations: Calculations | undefined
  viewAccess: ViewAccess
  access: DatabaseAccess
  workspaceId: string
  viewId: string
  afterStructure: (result: api.ApiResult<null>) => string | null
}) {
  return (
    <tfoot className="group/calc" data-testid="db-calc-row">
      <tr>
        {columns.map((column, c) => (
          <td
            key={column.propertyId}
            data-testid="db-calc-cell"
            data-property-id={column.propertyId}
            data-frozen={frozenAt !== null && c < frozenAt.length ? 'true' : undefined}
            style={frozenStyle(c)}
            className={`${frozenAt !== null && c < frozenAt.length ? frozenClass(c, 'z-[2]') : ''} px-1 py-0.5 align-top`}
          >
            {chrome !== null && <chrome.CalculationCell
              type={column.type}
              calculation={column.calculation ?? null}
              result={calculations?.[column.propertyId]}
              numberFormat={column.numberFormat}
              // 열 집계는 뷰의 것이다(`view_property.calculation`) — 그릇의 권한(N-2)
              canEdit={viewAccess.canEditStructure}
              onPick={async (calculation) =>
                afterStructure(await api.setColumnCalculation(workspaceId, viewId, column.propertyId, calculation))
              }
            />}
          </td>
        ))}
        {access.canEditStructure && <td aria-hidden />}
      </tr>
    </tfoot>
  )
}
