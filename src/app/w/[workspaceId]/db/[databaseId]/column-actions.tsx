/**
 * 열 메뉴가 부르는 것들(HC-6 — `database-table.tsx` 에서 옮겼다) — 열마다 `ColumnMenu` 에 펼쳐 넣는다. 표의 상태는 갖지 않는다 — 받은 것만 부른다.
 */

import type { DatabaseAccess } from '@/lib/database/database'
import type { RowJson } from '@/lib/database/http'
import type { SortKey } from '@/lib/database/filter'
import { sortFirst } from '@/lib/database/sort-first'
import type { ViewColumn } from '@/lib/database/view-columns'
import { normalizeUniqueIdPrefix } from '@/lib/database/unique-id-format'
import { convertTargets, isConvertibleType } from '@/lib/database/type-conversion'
import { isDuplicableType } from '@/lib/database/property-types'
import { ROLLUP_FUNCTION_LABEL, rollupFunctionsFor } from '@/lib/database/rollup-functions'
import type { FormulaPlan } from '@/lib/database/formula-plan'
import type { NumberFormat } from '@/lib/database/number-format'
import type { DateLook } from '@/lib/database/date-look'
import { announceColumnWraps } from '@/lib/database/column-wraps'
import { gaugeChoice, numberFormatChoice, takesDateLook } from '@/lib/database/derived-format'
import type { ShowAs } from '@/lib/database/gauge'
import { canAutofillType } from '@/lib/ai/autofill-config'
import { TYPE_LABEL } from './cell-view'
import {
  AutofillPanelLazy,
  ButtonEditFormLazy,
  FormulaEditFormLazy,
  PropertyDescriptionFormLazy,
  RollupSourceEditorLazy,
} from './editors-lazy'
import { expectColumn } from './column-signals'
import { announceConvert } from './convert-notice'
import { stepBeforeId } from './column-drag'
import type { useScreenRouter } from './screen-router'
import { PREFIX_RULE } from './use-add-columns'
import type { useColumnDrag } from './use-column-drag'
import type { useRollupValues } from './use-rollup-values'
import * as api from './table-api'

type ColumnDragState = ReturnType<typeof useColumnDrag>
type RollupValues = ReturnType<typeof useRollupValues>

type ColumnActionArgs = {
  column: ViewColumn
  workspaceId: string
  viewId: string
  dataSourceId: string
  access: DatabaseAccess
  router: ReturnType<typeof useScreenRouter>
  /** 지금 뷰의 정렬. */
  sorts: readonly SortKey[]
  afterStructure: (result: api.ApiResult<null>) => string | null
  writeSchema: <T>(request: () => Promise<T>) => Promise<T>
  rows: RowJson[]
  columns: ViewColumn[]
  rollups: RollupValues['page']
  refreshRollups: RollupValues['refresh']
  /** 이 표의 보이는 관계형 열 — 롤업의 관계 · 대상을 바꿀 때(10n-39) 고르는 목록. */
  relationChoices: { propertyId: string; name: string; targetDataSourceId: string }[]
  formulaPlan: FormulaPlan | null
  putServerRow: (row: RowJson, propertyId: string) => void
  patchColumn: ColumnDragState['patchColumn']
  frozenCount: number
  changeFrozen: ColumnDragState['changeFrozen']
  moveColumnTo: ColumnDragState['moveColumnTo']
  setInserting: (inserting: { readonly propertyId: string; readonly side: 'left' | 'right' }) => void
}

export function columnActions({
  column,
  workspaceId,
  viewId,
  dataSourceId,
  access,
  router,
  sorts,
  afterStructure,
  writeSchema,
  rows,
  columns,
  rollups,
  refreshRollups,
  relationChoices,
  formulaPlan,
  putServerRow,
  patchColumn,
  frozenCount,
  changeFrozen,
  moveColumnTo,
  setInserting,
}: ColumnActionArgs) {
  return {
    onSort: async (direction: SortKey['direction']) =>
      afterStructure(
        await api.updateView(workspaceId, viewId, { sorts: sortFirst(sorts, column.propertyId, direction) }),
      ),
    onRename: async (name: string) =>
      afterStructure(await api.renameColumn(workspaceId, dataSourceId, column.propertyId, name)),
    // 설명(DD-1) — 다시 마운트 기준이 아니라 이 자리에서 옮기고 서버 화면(행 피크)도 다시 받는다
    description: column.description,
    descriptionEdit: (saved: () => void, back: () => void) => (
      <PropertyDescriptionFormLazy
        workspaceId={workspaceId}
        dataSourceId={dataSourceId}
        propertyId={column.propertyId}
        initial={column.description ?? ''}
        onCancel={back}
        onSaved={(description) => {
          patchColumn(column.propertyId, { description: description ?? undefined })
          saved()
          router.refresh()
        }}
      />
    ),
    // 유형 바꾸기(2c-2) — 바꿀 수 있는 타입의 컬럼에만. 바뀌면 서버 렌더를 다시 받는다(컬럼의 타입이 다시 마운트 기준에 있다).
    ...(isConvertibleType(column.type)
      ? {
          convertTo: convertTargets(column.type).map((t) => ({ type: t, label: TYPE_LABEL[t] })),
          onConvert: async (type: string, confirmLoss: boolean) => {
            const result = await api.convertColumn(workspaceId, dataSourceId, column.propertyId, type, confirmLoss)
            if (result.ok) {
              const { lost, filtersRemoved, undone } = result
              announceConvert(viewId, { propertyId: column.propertyId, from: column.type, to: type, lost, filtersRemoved, undone })
              router.refresh()
              return { done: true } as const
            }
            return result.lost !== undefined ? { lost: result.lost, undo: result.undo } : { error: result.message }
          },
          // 되돌릴 수 있는 앞의 바꾸기(UC-1) — 타입 고르기를 열 때 묻는다
          loadUndo: async () => {
            const undo = await (await import('./table-api-admin')).conversionUndo(workspaceId, dataSourceId, column.propertyId)
            return undo === null
              ? null
              : { type: undo.from_type, label: (TYPE_LABEL as Record<string, string>)[undo.from_type] ?? undo.from_type, lost: undo.lost, expiresAt: undo.expires_at }
          },
        }
      : {}),
    // 숫자 표시 형식(NF-1 · DF-2) — 결과가 수인 열(숫자 · 수식 · 롤업)에. 속성의 것이라 모든 뷰에 걸린다. 바꾸면 서버 렌더를 다시 받는다(형식이
    // 다시 마운트 기준에 있다)
    ...((): Record<string, unknown> => {
      const choice = numberFormatChoice(column, rollups.columns[column.propertyId])
      if (choice === null) return {}
      return {
        numberFormat: choice,
        onNumberFormat: async (format: NumberFormat | null) => afterStructure(await api.setNumberFormat(workspaceId, dataSourceId, column.propertyId, format)),
      }
    })(),
    // 막대 · 고리(NG-1) — 속성의 것. 다시 마운트 기준에 없어 로컬을 먼저 바꾼다(고르는 메뉴가 열린 채다)
    ...(gaugeChoice(column, rollups.columns[column.propertyId]) !== null
      ? {
          gauge: gaugeChoice(column, rollups.columns[column.propertyId])!,
          onShowAs: (showAs: ShowAs | null) =>
            writeSchema(async () =>
              (await import('./show-as-pick')).pickShowAs({
                workspaceId,
                dataSourceId,
                propertyId: column.propertyId,
                before: column.showAs,
                showAs,
                patch: (next) => patchColumn(column.propertyId, { showAs: next }),
                refresh: () => router.refresh(),
              }),
            ),
        }
      : {}),
    // 날짜 표시 형식(DF-1) — 결과가 날짜인 열(DF-2 — 날짜 수식 · 롤업도). 뷰의 것이라 줄바꿈처럼 로컬을 먼저 바꾼다. 서버 렌더도 다시 받는다(그룹
    // 덩이의 다른 표 · 다시 마운트 기준에는 없어 메뉴는 열린 채다)
    ...(takesDateLook(column, rollups.columns[column.propertyId])
      ? {
          dateLook: { dateFormat: column.dateFormat, timeFormat: column.timeFormat },
          onDateLook: (look: DateLook) =>
            writeSchema(async () =>
              (await import('./date-look-pick')).pickDateLook({
                workspaceId,
                viewId,
                propertyId: column.propertyId,
                before: { dateFormat: column.dateFormat, timeFormat: column.timeFormat },
                look,
                patch: (next) => patchColumn(column.propertyId, next),
                refresh: () => router.refresh(),
              }),
            ),
        }
      : {}),
    // 접두사는 고유 ID 에만 있다 — 다른 컬럼에는 항목이 서지 않는다(`ColumnMenu` 가 `prefix` 로 가른다).
    ...(column.type === 'unique_id'
      ? {
          prefix: column.uniqueId.prefix ?? '',
          onPrefix: async (prefix: string) =>
            normalizeUniqueIdPrefix(prefix).ok
              ? afterStructure(await api.setUniqueIdPrefix(workspaceId, dataSourceId, column.propertyId, prefix))
              : PREFIX_RULE,
        }
      : {}),
    // 계산 바꾸기(10n-31) — 롤업에만 · 설정이 살아 있을 때(대상 타입을 안다). 바꾸면 컬럼 설정은 서버 렌더로, 값은 보이는 행 전부를 다시 묻는다
    ...((): Record<string, unknown> => {
      if (column.type !== 'rollup') return {}
      const info = rollups.columns[column.propertyId]
      if (info === undefined || info.state !== 'ok') return {}
      return {
        rollupFunctions: rollupFunctionsFor(info.targetType).map((fn) => ({ value: fn, label: ROLLUP_FUNCTION_LABEL[fn] })),
        rollupFunction: info.function,
        onRollupFunction: async (fn: string) => {
          const result = await api.updateRollup(workspaceId, dataSourceId, column.propertyId, { function: fn })
          if (!result.ok) return result.message
          router.refresh()
          refreshRollups(rows.map((r) => r.id))
          return null
        },
      }
    })(),
    // "하나만 연결"(10n-42) — 관계형 열에만 · 하위 항목 · 종속 관계의 짝은 아니다(그 규칙이 제한을 정한다). 바꾸면 서버 렌더를 다시 받는다
    // (열의 제한이 행 고르기의 닫기를 정한다)
    ...(column.type === 'relation' && column.relation.subItems === null && column.relation.dependencies === null
      ? {
          relationLimitOne: column.relation.limit === 'one',
          onRelationLimit: async (one: boolean) =>
            afterStructure(await api.setRelationLimit(workspaceId, dataSourceId, column.propertyId, one ? 'one' : 'none')),
        }
      : {}),
    // 관계 · 대상 바꾸기(10n-39) — 롤업에만 · 설정이 끊긴 것에도(다시 잇는 자리다). 편집기는 지금 설정으로 열리고, 바꾸면 계산 바꾸기와 같은 길로 받는다
    ...(column.type === 'rollup'
      ? {
          rollupSourceEdit: (close: () => void) => (
            <RollupSourceEditorLazy
              workspaceId={workspaceId}
              relations={relationChoices}
              current={column.rollup}
              onSave={async (next) => {
                const result = await api.updateRollup(workspaceId, dataSourceId, column.propertyId, next)
                if (!result.ok) return result.message
                router.refresh()
                refreshRollups(rows.map((r) => r.id))
                return null
              }}
              onClose={close}
            />
          ),
        }
      : {}),
    // 식 고치기(2i-3b) — 수식에만. 편집기는 이 표가 그린다(계산 계획 · 첫 행을 들고 있다). 저장하면 다시 읽는다(계획이 새로 선다).
    ...(column.type === 'formula' && formulaPlan !== null
      ? {
          formulaEdit: (close: () => void) => (
            <FormulaEditFormLazy
              plan={formulaPlan}
              selfId={column.propertyId}
              initial={column.formula.expression}
              look={column}
              previewCells={rows[0]?.properties ?? null}
              onSave={async (expression) => afterStructure(await api.updateFormula(workspaceId, dataSourceId, column.propertyId, expression))}
              onDone={close}
            />
          ),
        }
      : {}),
    // 버튼 설정(5a-3) — 버튼에만. 편집기가 열 때 액션을 읽는다. 저장하면 닫는다(액션은 칸에 그려지지 않는다 — 다시 읽을 것이 없다).
    ...(column.type === 'button'
      ? {
          buttonEdit: (close: () => void) => (
            <ButtonEditFormLazy
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              propertyId={column.propertyId}
              onSaved={close}
              onCancel={close}
            />
          ),
        }
      : {}),
    // AI 자동 채우기(AF-1 · 선택 · 다중 선택 · 숫자 · 날짜는 AF-3) — 그 타입의 속성에만. 패널은 열 때 받는다. 저장 · 끄기는 서버 렌더를 다시
    // 받는다(컬럼에 설정이 실린다 — 머리의 ✦ · 칸의 단추) · 모든 행 채우기가 채운 행은 곧바로 갈아 끼운다. 번역의 원본은 제목 · 다른 텍스트 칸
    ...(canAutofillType(column.type)
      ? {
          autofillOn: column.autofill !== undefined,
          autofillEdit: (close: () => void) => (
            <AutofillPanelLazy
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              propertyId={column.propertyId}
              propertyName={column.name}
              propertyType={canAutofillType(column.type) ? column.type : 'rich_text'}
              current={column.autofill ?? null}
              sources={columns.flatMap((c) => (c.type === 'rich_text' && c.propertyId !== column.propertyId ? [{ id: c.propertyId, name: c.name }] : []))}
              peers={columns}
              onSaved={() => {
                router.refresh()
                close()
              }}
              onRow={(row) => putServerRow(row, column.propertyId)}
              onClose={close}
            />
          ),
        }
      : {}),
    // 지우기 · 유형 바꾸기 전에 이 속성을 읽는 수식 · 롤업을 알린다(2j-1 · F-03-13). 제목은 지우지도 바꾸지도 못한다.
    ...(column.type === 'title'
      ? {}
      : {
          loadDependents: async () => {
            const result = await api.propertyDependents(workspaceId, dataSourceId, column.propertyId)
            return result.ok ? result.value : null
          },
        }),
    // 줄바꿈 · 옮기기(CW-1) — 폭 손잡이 · 머리 끌기의 키보드 대안. 로컬을 먼저 바꾸고 실패면 되돌린다
    wrap: column.wrap,
    onWrap: async (next: boolean) => {
      const saving = api.setColumnWrap(workspaceId, viewId, column.propertyId, next)
      announceColumnWraps(viewId, { [column.propertyId]: next }, saving)
      const result = await saving
      if (result.ok) return null
      announceColumnWraps(viewId, { [column.propertyId]: !next })
      return result.message
    },
    // 여기까지 고정 · 고정 풀기(FZ-1) — 이 컬럼의 속성 id 가 경계가 된다 · 이미 고정 범위 안의 컬럼이면 풀기만 선다
    frozen: columns.findIndex((c) => c.propertyId === column.propertyId) < frozenCount,
    onFreeze: (freeze: boolean) => changeFrozen(freeze ? column.propertyId : null),
    canMove: {
      left: stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, 'left') !== undefined,
      right: stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, 'right') !== undefined,
    },
    onMove: async (direction: 'left' | 'right') => {
      const before = stepBeforeId(columns.map((c) => c.propertyId), column.propertyId, direction)
      return before === undefined ? null : moveColumnTo(column.propertyId, before)
    },
    // 왼쪽 · 오른쪽에 속성 추가(HM-1) — 폼은 그 열 머리 곁에
    onInsert: (side: 'left' | 'right') => setInserting({ propertyId: column.propertyId, side }),
    ...(isDuplicableType(column.type) && access.canEditContent
      ? {
          onDuplicate: async () => {
            const result = await writeSchema(async () => (await import('./table-api-admin')).duplicateColumn(workspaceId, dataSourceId, column.propertyId))
            if (!result.ok) return result.message
            expectColumn(viewId, { propertyId: result.value.id, say: `'${result.value.name}' 을 만들었습니다` })
            router.refresh()
            return null
          },
        }
      : {}),
    onHide: async () =>
      afterStructure(await api.setColumnVisible(workspaceId, viewId, column.propertyId, false)),
    onDelete: async () =>
      afterStructure(await api.deleteColumn(workspaceId, dataSourceId, column.propertyId)),
  }
}
