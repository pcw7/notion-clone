'use client'

/**
 * 카드의 속성 배지 — 보드 · 갤러리가 같이 쓴다 (갤러리 2f-1 에서 보드 카드에서 꺼냈다)
 *
 * 보이는 컬럼(제목 · 그룹 프로퍼티는 부르는 쪽이 뺀다)을 뷰 순서로 한 줄씩. **값이 빈 배지는 그리지 않는다** — 카드는 좁아서 빈 줄이
 * 쌓이면 카드끼리 높이만 달라진다. 체크박스는 켜진 것만 `☑ 이름` 이다.
 *
 * 수식 배지(10n-34) — 값은 부르는 쪽이 계획으로 그 카드의 칸에서 계산해 넘긴다(표와 같은 함수 · `formulaValuesByRow`). 세울지는
 * `formulaBadgeCell` — 빈 값 · 거짓 · 식 오류는 세우지 않는다(참거짓은 체크박스처럼 참일 때 `☑ 이름`).
 *
 * rollup 배지(10n-33) — 값이 행에 없어서 부르는 쪽이 따로 받아 넘긴다(`useRollupValues` · 표 · 목록과 같은 훅). 그릴 것이 없으면
 * (`rollupIsEmpty` — 받지 못했다 · 없음 · 빈 목록) 서지 않는다 — 다른 배지와 같은 규칙이다. 설정이 끊긴 rollup(관계 · 대상이 지워졌다)도
 * 카드에는 세우지 않는다 — 표의 칸이 그렇다고 말하고, 좁은 카드에 고장 안내가 쌓이면 값이 묻힌다.
 *
 * 날짜의 종(10n-76) — 리마인더가 걸린 날짜 배지 옆에 종이 선다(보이기만 · `ReminderMark`). 값은 행에 없어서 부르는 쪽이 따로 받아 넘긴다
 * (`useRowReminders` — 표와 같은 훅).
 *
 * 배지는 읽기 전용이다 — 고치기는 EC-1(`card-edit-popover.tsx` · 카드의 연필이 레코드를 팝오버로 띄운다).
 */

import type { RowJson } from '@/lib/database/http'
import type { ViewColumn } from '@/lib/database/view'
import { isAutoMetaType, isEmptyValue, readRelationValue } from '@/lib/database/property-types'
import { cellText, readCell } from '@/lib/database/cell-format'
import { formatNumber } from '@/lib/database/number-format'
import { roundForFormat } from '@/lib/database/derived-format'
import { formatUniqueId } from '@/lib/database/unique-id-format'
import { badgeShown } from '@/lib/database/card-badge-shown'
import { showsRollupBadge, type RollupPage } from '@/lib/database/rollup-functions'
import { formulaBadgeCell } from '@/lib/database/formula-plan'
import type { FormulaValue } from '@/lib/formula/formula'
import { hasPickedLook } from '@/lib/database/date-look'
import { DateTextLazy } from './editors-lazy'
import { CellDisplay, RelationChips, RollupDisplay, type RelationIcons, type RelationLabels, type PeopleNames } from './cell-view'
import { ButtonCell } from './button-cell'
import { ReminderMark } from './reminder-bell'
import type { DateReminderJson } from '@/lib/database/reminder'

export function CardBadges({
  row,
  columns,
  relationLabels,
  relationIcons,
  testId,
  button,
  peopleNames = {},
  rollups,
  formulaValues,
  formulaErrors,
  reminders,
}: {
  row: RowJson
  columns: readonly ViewColumn[]
  relationLabels: RelationLabels
  relationIcons: RelationIcons
  /** rollup 칸의 값(10n-33) — 없으면 rollup 배지는 서지 않는다. */
  rollups?: RollupPage
  /** 이 카드의 수식 값(10n-34) — 없으면 수식 배지는 서지 않는다. */
  formulaValues?: Readonly<Record<string, FormulaValue>>
  /** 수식 컬럼마다 식이 읽히지 않는 이유(없으면 null) — 그런 수식은 카드에 세우지 않는다. */
  formulaErrors?: Readonly<Record<string, string | null>>
  /** 이 카드의 날짜 리마인더(속성 → 리마인더 · 10n-76) — 없으면 종은 서지 않는다. */
  reminders?: Readonly<Record<string, DateReminderJson>>
  /** 사람 칸의 이름(6g-2) — 없으면 빈 지도(칩은 "떠난 사용자"). */
  peopleNames?: PeopleNames
  /** 버튼 칸(5a-4)을 세울 때 — 워크스페이스와 누를 수 있는가. 없으면 버튼은 서지 않는다. */
  button?: { readonly workspaceId: string; readonly canPress: boolean }
  /** 배지 하나의 `data-testid` — 보드는 `db-board-badge`, 갤러리는 `db-gallery-badge`. */
  testId: string
}) {
  return (
    <>
      {columns.map((column) => {
        // 서는가의 판정은 한 곳이다(`badgeShown` — 캘린더가 카드 높이를 그리기 전에 같은 함수로 센다 · CC-1). 아래의 빈 값 검사는 TS 좁히기용이다.
        if (!badgeShown(row, column, { relationLabels, rollups, formulaValues, formulaErrors, hasButton: button !== undefined })) return null
        if (column.type === 'relation') {
          const related = readRelationValue(row.properties[column.propertyId])
          if (related.count === 0) return null
          return (
            <span key={column.propertyId} title={column.name} data-testid={testId} className="max-w-full">
              <RelationChips value={related} labels={relationLabels} icons={relationIcons} />
            </span>
          )
        }
        // 버튼(5a-4) — 카드에도 단추가 선다(누르기가 카드를 열지 않는다 · `ButtonCell`)
        if (column.type === 'button') {
          if (button === undefined) return null
          return (
            <span key={column.propertyId} data-testid={testId} className="max-w-full">
              <ButtonCell workspaceId={button.workspaceId} rowId={row.id} propertyId={column.propertyId} name={column.name} canPress={button.canPress} />
            </span>
          )
        }
        // rollup(10n-33) — 받아 둔 값으로. 그릴 것이 없거나 설정이 끊겼으면 서지 않는다(머리말).
        if (column.type === 'rollup') {
          const info = rollups?.columns[column.propertyId]
          const cell = rollups?.values[row.id]?.[column.propertyId]
          if (!showsRollupBadge(info, cell)) return null
          return (
            <span key={column.propertyId} title={column.name} data-testid={testId} className="max-w-full text-xs text-neutral-600 dark:text-neutral-300">
              <RollupDisplay cell={cell} info={info} look={column} badge />
            </span>
          )
        }
        // 수식(10n-34) — 계획으로 계산한 값. 빈 값 · 거짓 · 식 오류는 서지 않는다(머리말).
        if (column.type === 'formula') {
          const cell = formulaBadgeCell(formulaValues?.[column.propertyId], formulaErrors?.[column.propertyId] ?? null)
          if (cell === null) return null
          return (
            <span
              key={column.propertyId}
              title={column.name}
              data-testid={testId}
              className="max-w-full truncate text-xs text-neutral-600 dark:text-neutral-300"
            >
              {cell.type === 'checkbox' ? (
                `☑ ${column.name}`
              ) : cell.type === 'number' && cell.number !== null ? (
                column.showAs !== undefined ? (
                  <CellDisplay value={{ type: 'number', number: roundForFormat(cell.number, column.numberFormat) }} options={[]} numberFormat={column.numberFormat} showAs={column.showAs} badge />
                ) : (
                  formatNumber(roundForFormat(cell.number, column.numberFormat), column.numberFormat)
                )
              ) : cell.type === 'date' && cell.date !== null && hasPickedLook(column) ? (
                <DateTextLazy value={cell.date} look={column} />
              ) : (
                cellText(cell)
              )}
            </span>
          )
        }
        // 고유 ID 는 행에 있다 — 번호를 그대로 그린다(2a-1).
        if (column.type === 'unique_id') {
          const id = formatUniqueId(column.uniqueId.prefix, row.uniqueSeq)
          if (id === '') return null
          return (
            <span
              key={column.propertyId}
              title={column.name}
              data-testid={testId}
              className="max-w-full truncate text-xs tabular-nums text-neutral-500 dark:text-neutral-400"
            >
              {id}
            </span>
          )
        }
        // 검증(VF-1)은 카드에 그리지 않는다 — 배지는 VF-4 에서
        if (column.type === 'verification') return null
        // 만든 · 고친 시각과 사람(PT-3)도 카드에는 아직 그리지 않는다(값이 칸이 아니라 행의 것이다)
        if (isAutoMetaType(column.type)) return null
        const value = readCell(column.type, row.properties[column.propertyId])
        if (value.type === 'checkbox' ? !value.checkbox : isEmptyValue(value)) return null
        return (
          <span
            key={column.propertyId}
            title={column.name}
            data-testid={testId}
            className="max-w-full truncate text-xs text-neutral-600 dark:text-neutral-300"
          >
            {value.type === 'select' || value.type === 'status' || value.type === 'people' || value.type === 'multi_select' ? (
              <CellDisplay value={value} options={column.options} names={peopleNames} />
            ) : value.type === 'checkbox' ? (
              `☑ ${column.name}`
            ) : value.type === 'date' && reminders?.[column.propertyId] !== undefined ? (
              <span className="inline-flex max-w-full items-center gap-0.5">
                {hasPickedLook(column) ? <DateTextLazy value={value.date!} look={column} className="truncate" /> : <span className="truncate">{cellText(value)}</span>}
                <ReminderMark reminder={reminders[column.propertyId]!} propertyName={column.name} start={value.date?.start ?? null} />
              </span>
            ) : value.type === 'date' && hasPickedLook(column) ? (
              <DateTextLazy value={value.date!} look={column} />
            ) : value.type === 'number' && value.number !== null ? (
              column.showAs !== undefined ? (
                <CellDisplay value={value} options={column.options} numberFormat={column.numberFormat} showAs={column.showAs} badge />
              ) : (
                formatNumber(value.number, column.numberFormat)
              )
            ) : (
              cellText(value)
            )}
          </span>
        )
      })}
    </>
  )
}
