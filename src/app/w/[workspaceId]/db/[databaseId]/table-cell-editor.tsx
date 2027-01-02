'use client'

/**
 * 칸 하나의 편집기 고르기(HC-16 — `database-table.tsx` 에서 옮겼다) — 고치는 중이면 속성 종류에 맞는 편집기(옵션 · 파일 · 장소 · 사람 · 검증 ·
 * 관계 · 글 · 날짜 · 한 줄 입력)를, 아니면 값만 그린다.
 *
 * 표와 나누는 법: 값의 표시(`display`)와 저장 · 초안 · 편집 닫기는 표가 만들어 넘긴다. 여기는 무엇을 띄울지만 고른다.
 */

import type { Ref, RefObject } from 'react'

import type { CellPos, GridMode } from '@/lib/database/grid-nav'
import type { RowJson } from '@/lib/database/http'
import { hasOptionRegistry, optionIdOf } from '@/lib/database/property-types'
import type { describeTableCell } from '@/lib/database/table-cell'
import type { VerificationCell } from '@/lib/database/verification-cell'
import type { ViewColumn } from '@/lib/database/view-columns'
import { LoadedCellTextarea, LoadedDatePicker, type DatePickerHandle } from './cell-text-load'
import type { PeopleNames, RelationIcons } from './cell-view'
import { FilesEditorLazy, PeopleEditorLazy as PeopleEditor, PlaceEditorLazy, RelationEditorLazy, SelectEditorLazy } from './editors-lazy'
import { PercentHint, percentInputProps } from './percent-hint'
import type { useCellPicks } from './use-cell-picks'
import { VerificationPickerLazy } from './verification-lazy'

export function TableCellEditor({
  at,
  row,
  column,
  cell,
  isEditing,
  isList,
  display,
  workspaceId,
  peopleNames,
  canEditStructure,
  picks,
  draft,
  setDraft,
  editorRef,
  dateEditor,
  onRelationChange,
  putVerification,
  setMode,
  commitEdit,
  setError,
}: {
  at: CellPos
  row: RowJson
  column: ViewColumn
  cell: ReturnType<typeof describeTableCell>['cell']
  isEditing: boolean
  isList: boolean
  /** 칸의 값 — 편집기 곁에 남는다. */
  display: React.ReactNode
  workspaceId: string
  peopleNames: PeopleNames
  canEditStructure: boolean
  /** 선택 · 사람 · 파일 · 장소 칸의 저장. */
  picks: Pick<ReturnType<typeof useCellPicks>, 'optionEditFor' | 'pickMulti' | 'pickOption' | 'createOption' | 'setFiles' | 'setPlace' | 'setPeople'>
  draft: string
  setDraft: (draft: string) => void
  editorRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  dateEditor: RefObject<DatePickerHandle | null>
  onRelationChange: (row: RowJson, known: Readonly<Record<string, string>>, knownIcons: RelationIcons, propertyId?: string) => void
  putVerification: (rowId: string, propertyId: string, next: VerificationCell | null, known: PeopleNames) => void
  setMode: (next: GridMode) => void
  commitEdit: (at: CellPos) => boolean
  setError: (message: string | null) => void
}) {
  const { optionEditFor, pickMulti, pickOption, createOption, setFiles, setPlace, setPeople } = picks
  return isEditing && cell.kind === 'cell' && hasOptionRegistry(cell.column.type) ? (
    <>
      {display}
      <SelectEditorLazy
        options={column.options}
        currentId={optionIdOf(cell.value)}
        // 다중 선택(PT-1) — 고른 옵션 전부 · 고르개는 여러 개를 고르며 열린 채다
        {...(cell.value.type === 'multi_select' ? { currentIds: cell.value.multi_select.map((o) => o.id) } : {})}
        isStatus={column.type === 'status'}
        defaultOptionId={column.defaultOptionId ?? null}
        // List 의 속성은 오른쪽에 붙어 있다 — 왼쪽 기준으로 열면 화면 밖으로 나간다.
        align={isList ? 'right' : 'left'}
        canCreate={canEditStructure}
        {...(canEditStructure ? { edit: optionEditFor(cell.column) } : {})}
        onPick={(optionId) =>
          cell.value.type === 'multi_select' && optionId !== null ? pickMulti(at, optionId) : pickOption(at, optionId)
        }
        onCreate={(name, group) => void createOption(at, name, group)}
      />
    </>
  ) : isEditing && cell.kind === 'cell' && cell.value.type === 'files' ? (
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <FilesEditorLazy
        workspaceId={workspaceId}
        current={cell.value.files}
        align={isList ? 'right' : 'left'}
        onChange={(next) => setFiles(at, next)}
      />
    </>
  ) : isEditing && cell.kind === 'cell' && cell.value.type === 'place' ? (
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <PlaceEditorLazy
        // 칸이 바뀌면 새로 마운트한다 — 찾은 결과는 한 칸의 것이다
        key={`${row.id}:${column.propertyId}`}
        workspaceId={workspaceId}
        current={cell.value.place.name === '' ? null : cell.value.place}
        align={isList ? 'right' : 'left'}
        onChange={(next) => setPlace(at, next)}
      />
    </>
  ) : isEditing && cell.kind === 'cell' && cell.value.type === 'people' ? (
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <PeopleEditor
        workspaceId={workspaceId}
        current={cell.value.people.map((p) => p.id)}
        names={peopleNames}
        align={isList ? 'right' : 'left'}
        onChange={(ids, known) => setPeople(at, ids, known)}
      />
    </>
  ) : isEditing && cell.kind === 'verification' ? (
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <VerificationPickerLazy
        workspaceId={workspaceId}
        rowId={row.id}
        propertyId={column.propertyId}
        cell={cell.value}
        names={peopleNames}
        align={isList ? 'right' : 'left'}
        onChanged={(next, known) => putVerification(row.id, column.propertyId, next, known)}
        onClose={() => setMode({ kind: 'selected', at })}
      />
    </>
  ) : isEditing && cell.kind === 'relation' ? (
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <RelationEditorLazy
        // 칸이 바뀌면 새로 마운트한다 — 편집기는 열 때 한 번 읽는다.
        key={`${row.id}:${column.propertyId}`}
        workspaceId={workspaceId}
        rowId={row.id}
        propertyId={column.propertyId}
        propertyName={column.name}
        limit={cell.column.relation.limit}
        align={isList ? 'right' : 'left'}
        onChange={(next, known, knownIcons) => onRelationChange(next, known, knownIcons, column.propertyId)}
        onDone={() => setMode({ kind: 'selected', at })}
      />
    </>
  ) : isEditing && column.type === 'rich_text' && LoadedCellTextarea !== null ? (
    // 글 칸은 여러 줄이다(ML-1) — 값은 안 보이게 남겨 줄 높이를 지키고 그 위를 덮는다
    <>
      <div aria-hidden className={`invisible ${isList ? 'min-w-0 flex-1' : 'min-w-0'}`}>{display}</div>
      <LoadedCellTextarea ref={editorRef as Ref<HTMLTextAreaElement>} value={draft} onChange={setDraft} label={`${column.name} 편집`} />
    </>
  ) : isEditing && cell.kind === 'cell' && cell.value.type === 'date' && LoadedDatePicker !== null ? (
    // 날짜 고르개(DE-1) — 칸의 글은 남고 팝오버가 곁에 선다
    <>
      {isList ? <div className="min-w-0 flex-1">{display}</div> : display}
      <LoadedDatePicker
        key={`${row.id}:${column.propertyId}`}
        value={cell.value.date}
        label={column.name}
        align={isList ? 'right' : 'left'}
        inputRef={editorRef as Ref<HTMLInputElement>}
        handle={dateEditor}
        onClose={(save) => {
          if (!save) setError(null)
          else if (!commitEdit(at)) return
          setMode({ kind: 'selected', at })
        }}
      />
    </>
  ) : isEditing ? (
    <>
      <input
        ref={editorRef as Ref<HTMLInputElement>}
        type="text"
        inputMode={column.type === 'number' ? 'decimal' : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={`${column.name} 편집`}
        data-testid="db-cell-input"
        autoComplete="off"
        {...percentInputProps(column.numberFormat)}
        className={`absolute inset-0 h-full w-full bg-white px-2 outline-none dark:bg-neutral-950 ${
          column.type === 'number' ? 'text-right tabular-nums' : ''
        }`}
      />
      {column.numberFormat === 'percent' && <PercentHint />}
    </>
  ) : isList ? (
    // 칸이 flex 라 안쪽 글자가 줄어들 수 있어야 말줄임이 된다.
    <div className="min-w-0 flex-1">{display}</div>
  ) : (
    display
  )
}
