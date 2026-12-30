/**
 * 선택 · 사람 · 파일 · 장소 칸의 고르기(HC-11 — `database-table.tsx` 에서 옮겼다) — 고르개가 부르는 저장과 select 옵션 고치기(`optionEditFor`).
 * 안에 React 훅은 없다 — 부른 렌더의 `rows` · `columns` 로 동작한다.
 */

import type { Dispatch, SetStateAction } from 'react'

import type { RowJson } from '@/lib/database/http'
import type { GridMode, CellPos } from '@/lib/database/grid-nav'
import { isCellColumn, type CellColumn, type ViewColumn } from '@/lib/database/view-columns'
import {
  emptyValue,
  insertOption,
  isOptionType,
  optionIdOf,
  optionValue,
  type CellValue,
  type FileRef,
  type OptionColor,
  type OptionType,
  type PlaceRef,
  type SelectOption,
  type StatusGroupKind,
} from '@/lib/database/property-types'
import type { PeopleNames } from './cell-view'
import type { OptionEditActions } from './select-editor'
import * as api from './table-api'

export function useCellPicks({
  rows,
  columns,
  saveCell,
  valueAt,
  setMode,
  addPeopleNames,
  workspaceId,
  writeSchema,
  dataSourceId,
  setError,
  setColumns,
  setAnnouncement,
  setRows,
}: {
  rows: RowJson[]
  columns: ViewColumn[]
  saveCell: (
    rowId: string,
    column: CellColumn,
    next: CellValue,
    previous: CellValue,
    request?: () => Promise<api.ApiResult<RowJson>>,
  ) => Promise<void>
  valueAt: (row: RowJson, column: CellColumn) => CellValue
  setMode: (next: GridMode) => void
  addPeopleNames: (known: PeopleNames) => void
  workspaceId: string
  writeSchema: <T>(request: () => Promise<T>) => Promise<T>
  dataSourceId: string
  setError: (message: string | null) => void
  setColumns: Dispatch<SetStateAction<ViewColumn[]>>
  setAnnouncement: (say: string) => void
  setRows: Dispatch<SetStateAction<RowJson[]>>
}) {
  // ── select ─────────────────────────────────────────────────────────

  const pickOption = (at: CellPos, optionId: string | null) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || !isOptionType(column.type)) return
    void saveCell(row.id, column, optionValue(column.type, optionId), valueAt(row, column))
    setMode({ kind: 'selected', at })
  }

  /**
   * 다중 선택 칸을 고친다(PT-1) — 고를 때마다 저장하고 편집은 열린 채다(여럿을 고른다 · 사람 칸과 같다). `toggle` 은 있으면 빼고 없으면 더한다
   * (Backspace 로 마지막 칩 빼기도 이 길) · `add` 는 더하기만(새 옵션 만들기 — 같은 이름이 이미 골라져 있으면 그대로).
   */
  const pickMulti = (at: CellPos, optionId: string, mode: 'toggle' | 'add' = 'toggle') => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'multi_select') return
    const previous = valueAt(row, column)
    const had = previous.type === 'multi_select' ? previous.multi_select.map((o) => o.id) : []
    const next = had.includes(optionId) ? (mode === 'add' ? had : had.filter((id) => id !== optionId)) : [...had, optionId]
    if (next === had) return
    void saveCell(row.id, column, { type: 'multi_select', multi_select: next.map((id) => ({ id })) }, previous)
  }

  /**
   * 사람 칸을 고친다(6g-2) — 고를 때마다. 편집은 열린 채다(여럿을 고른다). 이름은 먼저 넣는다(칩이 깜빡이지 않게).
   * 서버에는 **더하기 · 빼기**로 보낸다(정본 [보강] 사람 속성 ⑫) — 통째 값이면 그사이 다른 사람이 더한 사람을 지운다. 답(합친 행)이
   * 화면의 칸을 바꾼다.
   */
  const setPeople = (at: CellPos, ids: readonly string[], known: PeopleNames) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'people') return
    addPeopleNames(known)
    const previous = valueAt(row, column)
    const had = previous.type === 'people' ? previous.people.map((person) => person.id) : []
    const change = { add: ids.filter((id) => !had.includes(id)), remove: had.filter((id) => !ids.includes(id)) }
    void saveCell(row.id, column, { type: 'people', people: ids.map((id) => ({ id })) }, previous, () =>
      api.changePeople(workspaceId, row.id, column.propertyId, change),
    )
  }

  /** 파일 칸을 고친다(PT-4) — 올리기 · 빼기마다 통째 값으로 저장한다. 편집은 열린 채다. */
  const setFiles = (at: CellPos, next: readonly FileRef[]) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'files') return
    void saveCell(row.id, column, { type: 'files', files: next }, valueAt(row, column))
  }

  /** 장소 칸을 고친다(MP-1) — 고르면 그 장소로, 지우기면 비운다(통째 값). 저장한 뒤 편집을 닫는다. */
  const setPlace = (at: CellPos, next: PlaceRef | null) => {
    const row = rows[at.row]
    const column = columns[at.col]
    if (row === undefined || column === undefined || !isCellColumn(column) || column.type !== 'place') return
    void saveCell(row.id, column, next === null ? emptyValue('place') : { type: 'place', place: next }, valueAt(row, column))
    setMode({ kind: 'selected', at })
  }

  const createOption = async (at: CellPos, name: string, group?: StatusGroupKind) => {
    const column = columns[at.col]
    if (column === undefined) return
    // status 는 고른 그룹에(10n-22) — 서버가 그 그룹의 끝에 둔다
    const result = await writeSchema(() => api.addOption(workspaceId, dataSourceId, column.propertyId, name, group))
    if (!result.ok) {
      setError(result.message)
      return
    }
    const option = result.value
    // 같은 이름이면 서버가 기존 옵션을 준다(수렴). 이미 목록에 있으면 넣지 않는다.
    // status 옵션은 자기 그룹의 끝에 선다 — 서버가 읽어 주는 순서와 같게(`insertOption`).
    setColumns((current) =>
      current.map((c) => (c.propertyId === column.propertyId ? { ...c, options: insertOption(c.options, option) } : c)),
    )
    if (column.type === 'multi_select') pickMulti(at, option.id, 'add')
    else pickOption(at, option.id)
  }

  /**
   * 옵션 고치기(10n-6 · 정본 [보강] 옵션 고치기 · 지우기) — 고르개의 `···` 가 부른다. 스키마를 고칠 수 있을 때만.
   * 이름 · 색은 그 열의 옵션 목록을 갈아 끼운다(칸은 id 라 따라온다). 지우기는 목록에서 빼고 그 옵션을 든 칸을 비운다 — 서버가 같은
   * 트랜잭션에서 셀을 비웠고, 다른 화면은 표 변경 신호로 다시 읽는다.
   */
  const optionEditFor = (column: CellColumn): OptionEditActions => {
    // 그룹이 바뀌었으면 빼고 새 그룹의 끝에 다시 끼운다(서버가 그 자리로 옮겼다 — 10n-20 · `insertOption`)
    const replace = (option: SelectOption) =>
      setColumns((current) =>
        current.map((c) => {
          if (c.propertyId !== column.propertyId) return c
          const before = c.options.find((o) => o.id === option.id)
          if (before !== undefined && before.group !== option.group) {
            return { ...c, options: insertOption(c.options.filter((o) => o.id !== option.id), option) }
          }
          return { ...c, options: c.options.map((o) => (o.id === option.id ? option : o)) }
        }),
      )
    const change = async (optionId: string, patch: { name?: string; color?: OptionColor; group?: StatusGroupKind }) => {
      const result = await writeSchema(() => api.updateOption(workspaceId, dataSourceId, column.propertyId, optionId, patch))
      if (!result.ok) {
        setError(result.message)
        return false
      }
      setError(null)
      replace(result.value)
      return true
    }
    return {
      rename: (optionId, name) => change(optionId, { name }),
      recolor: (optionId, color) => change(optionId, { color }),
      // status 칸에만 — 고르개가 status 일 때만 그룹 단추 · 기본값 단추를 그린다
      ...(column.type === 'status'
        ? {
            regroup: (optionId: string, group: StatusGroupKind) => change(optionId, { group }),
            makeDefault: async (optionId: string) => {
              const result = await writeSchema(() => api.setStatusDefault(workspaceId, dataSourceId, column.propertyId, optionId))
              if (!result.ok) {
                setError(result.message)
                return false
              }
              setError(null)
              setColumns((current) => current.map((c) => (c.propertyId === column.propertyId ? { ...c, defaultOptionId: optionId } : c)))
              return true
            },
          }
        : {}),
      // 순서 바꾸기(OP-1) — 화면을 먼저 새 차례로 그리고 보낸다. 거절되면 원래 차례로 되돌리고 까닭을 말한다
      move: async (optionId, place) => {
        const previous = column.options
        // 고르개(지연 로드)가 이미 받은 모듈이다 — 표의 첫 JS 에는 싣지 않는다
        const { moveOption } = await import('./option-order')
        const next = moveOption(previous, optionId, place)
        if (next === previous) return true
        const show = (options: typeof previous) =>
          setColumns((current) => current.map((c) => (c.propertyId === column.propertyId ? { ...c, options } : c)))
        show(next)
        const result = await writeSchema(() => api.moveOptionTo(workspaceId, dataSourceId, column.propertyId, optionId, place))
        if (!result.ok) {
          show(previous)
          setError(result.message)
          return false
        }
        setError(null)
        return true
      },
      // 이름순(OP-2) — 끌기와 같은 길: 서버와 같은 함수로 먼저 새 차례를 그리고, 거절되면 되돌린다
      sort: async (direction) => {
        const previous = column.options
        const { sortOptionsByName } = await import('@/lib/database/option-name-order')
        const next = sortOptionsByName(previous, direction)
        if (next === previous) return true
        const show = (options: typeof previous) =>
          setColumns((current) => current.map((c) => (c.propertyId === column.propertyId ? { ...c, options } : c)))
        show(next)
        const result = await writeSchema(() => api.sortOptionsOf(workspaceId, dataSourceId, column.propertyId, direction))
        if (!result.ok) {
          show(previous)
          setError(result.message)
          return false
        }
        setError(null)
        setAnnouncement(direction === 'asc' ? '옵션을 이름순으로 늘어놓았습니다' : '옵션을 이름 거꾸로 늘어놓았습니다')
        return true
      },
      usage: async (optionId) => {
        const result = await api.optionUsage(workspaceId, dataSourceId, column.propertyId, optionId)
        if (!result.ok) {
          setError(result.message)
          return null
        }
        return result.value
      },
      remove: async (optionId) => {
        const result = await writeSchema(() => api.deleteOption(workspaceId, dataSourceId, column.propertyId, optionId))
        if (!result.ok) {
          setError(result.message)
          return false
        }
        setError(null)
        // 기본 옵션을 지웠으면 서버가 남은 첫 옵션으로 옮겼다(정본 ④) — 그 답으로 "기본" 표를 옮긴다(10n-21)
        const movedDefault = result.value.defaultOptionId
        setColumns((current) =>
          current.map((c) =>
            c.propertyId === column.propertyId
              ? {
                  ...c,
                  options: c.options.filter((o) => o.id !== optionId),
                  ...(movedDefault !== undefined ? { defaultOptionId: movedDefault } : {}),
                }
              : c,
          ),
        )
        setRows((current) =>
          current.map((row) => {
            // 다중 선택은 칸을 비우지 않고 그 id 만 뺀다(서버와 같다)
            const value = valueAt(row, column)
            if (value.type === 'multi_select') {
              return value.multi_select.some((o) => o.id === optionId)
                ? { ...row, properties: { ...row.properties, [column.propertyId]: { type: 'multi_select', multi_select: value.multi_select.filter((o) => o.id !== optionId) } } }
                : row
            }
            return optionIdOf(value) === optionId
              ? { ...row, properties: { ...row.properties, [column.propertyId]: optionValue(column.type as OptionType, null) } }
              : row
          }),
        )
        return true
      },
    }
  }

  return { optionEditFor, pickMulti, pickOption, createOption, setFiles, setPlace, setPeople }
}
