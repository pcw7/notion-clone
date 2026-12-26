'use client'

/**
 * 고른 행의 막대 — 휴지통 · 복제 · 속성 바꾸기 · 고름 풀기 · 되돌리기 (MR-1 · F-04-02)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-1]
 *
 * 화면 아래에 떠 있다(`fixed`) — 서고 사라져도 표가 밀리지 않는다. 명령은 `rows/bulk` 하나로 보내고, 답을 표들에 나눠 준다(`store.broadcast` —
 * 표가 제 행만 고친다). 서버가 거부하면 아무것도 바뀌지 않았다.
 */

import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'

import { emptyValue, hasOptionRegistry, type CellValue, type DateValue } from '@/lib/database/property-types'
import { parseDraft } from '@/lib/database/cell-format'
import { MAX_BULK_DUPLICATE_ROWS, MAX_BULK_ROWS } from '@/lib/database/limits'
import { duplicatedRowNote } from '@/lib/database/new-row'
import type { RowJson } from '@/lib/database/http'
import { ownWrites } from '@/lib/database/remote-cells'
import { BULK_SET_MODES, bulkSetText, type BulkSetMode } from '@/lib/database/row-bulk-mode'
import {
  isBulkSetType,
  overDuplicateLimitText,
  overLimitText,
  selectedText,
  skippedText,
  trashedRowsText,
  type BulkChange,
  type RowSelectionStore,
} from '@/lib/database/row-selection'
import { bulkPatch } from '@/lib/database/row-selection-apply'
import { isCellColumn, type CellColumn, type ViewColumn } from '@/lib/database/view-columns'
import type { PeopleNames } from './cell-view'
import DateValueField from './date-value-field'
import { PeopleEditorLazy, SelectEditorLazy } from './editors-lazy'
import { percentInputProps } from './percent-hint'
import { useRowSelection } from './row-selection-host'
import * as api from './table-api'

type BulkReply = {
  readonly done: string[]
  readonly skipped: number
  readonly rows: RowJson[]
  readonly shifted: string[]
  readonly copies: { sourceId: string; row: RowJson }[]
  readonly skippedPages: number
  readonly skippedLinks: number
}

function bulk(workspaceId: string, dataSourceId: string, body: Record<string, unknown>): Promise<api.ApiResult<BulkReply>> {
  return api.call(
    `${api.base(workspaceId)}/data-sources/${dataSourceId}/rows/bulk`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    (reply) => ({
      done: (reply.done as string[] | undefined) ?? [],
      skipped: Number(reply.skipped ?? 0),
      rows: (reply.rows as RowJson[] | undefined) ?? [],
      shifted: (reply.shifted as string[] | undefined) ?? [],
      copies: (reply.copies as BulkReply['copies'] | undefined) ?? [],
      skippedPages: Number(reply.skippedPages ?? 0),
      skippedLinks: Number(reply.skippedLinks ?? 0),
    }),
  )
}

const BULK_MODE_LABEL: Readonly<Record<BulkSetMode, string>> = { replace: '바꾸기', add: '더하기', remove: '빼기' }

const BUTTON =
  'rounded-md px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-neutral-800'
const PRIMARY = 'rounded-md border border-neutral-300 px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800'

export function RowBulkBar({
  store,
  workspaceId,
  dataSourceId,
  columns,
  canCreateRows,
  canEditContent,
  names,
  selectAll = false,
}: {
  readonly store: RowSelectionStore
  readonly workspaceId: string
  readonly dataSourceId: string
  readonly columns: readonly ViewColumn[]
  readonly canCreateRows: boolean
  readonly canEditContent: boolean
  readonly names: PeopleNames
  /** "불러온 N개 모두"를 막대에 세운다 — 머리의 체크 상자가 없는 모양(목록 · 갤러리 · MR-2). */
  readonly selectAll?: boolean
}) {
  const selection = useRowSelection(store)
  const count = selection.ids.size
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 명령 뒤의 한 줄. `undo` 가 있으면 휴지통의 되돌리기 — 그 행들. */
  const [notice, setNotice] = useState<{ readonly text: string; readonly undo?: readonly string[] } | null>(null)
  const [editing, setEditing] = useState(false)

  // 고름이 비면 속성 판과 오류를 닫는다. 새로 고르기 시작하면 앞의 휴지통 안내는 접는다(되돌리기는 그 안내의 것이다)
  const [hadSelection, setHadSelection] = useState(count > 0)
  if (hadSelection !== count > 0) {
    setHadSelection(count > 0)
    if (count > 0) setNotice(null)
    else {
      setEditing(false)
      setError(null)
    }
  }

  // Esc — 고른 것을 먼저 푼다. 표의 칸에서 누른 Esc 는 표가 먼저 먹는다(`defaultPrevented`) · 글을 쓰는 칸 · 층 안의 것은 그쪽의 것이다
  useEffect(() => {
    if (count === 0) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('[role="menu"], [role="dialog"], [data-anchored-layer], textarea, select, input:not([type="checkbox"])') != null) return
      event.preventDefault()
      store.clear()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count, store])

  /** 답을 고르기에 참여한 보기들에 알린다 — 카드에 반영하는 셈을 함께 건넨다. */
  const tell = (change: BulkChange) => store.broadcast(change, bulkPatch(change))

  const run = async (body: Record<string, unknown>): Promise<BulkReply | null> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await bulk(workspaceId, dataSourceId, body)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return null
    }
    return result.value
  }

  const trash = async () => {
    const rowIds = store.selected()
    for (const id of rowIds) ownWrites.note(id)
    const reply = await run({ op: 'trash', rowIds })
    if (reply === null) return
    // 건너뛴 행도 이미 없는 행이다 — 함께 뺀다. 되돌리기는 이번에 버린 것만
    tell({ kind: 'trashed', ids: rowIds })
    store.clear()
    setNotice({ text: trashedRowsText(reply.done.length, reply.skipped), ...(reply.done.length > 0 ? { undo: reply.done } : {}) })
  }

  const undo = async (rowIds: readonly string[]) => {
    const reply = await run({ op: 'restore', rowIds })
    if (reply === null) {
      setNotice({ text: '되살리지 못했습니다.', undo: rowIds })
      return
    }
    tell({ kind: 'reload' })
    setNotice({ text: `${reply.done.length}개를 되살렸습니다.` })
  }

  const duplicate = async () => {
    const reply = await run({ op: 'duplicate', rowIds: store.selected() })
    if (reply === null) return
    tell({ kind: 'duplicated', copies: reply.copies })
    store.clear()
    const extra = [duplicatedRowNote(reply.skippedPages, reply.skippedLinks), skippedText(reply.skipped)].filter(Boolean).join(' ')
    setNotice({ text: `${reply.done.length}개를 복제했습니다.${extra === '' ? '' : ` ${extra}`}` })
  }

  const set = async (column: CellColumn, value: CellValue, known: PeopleNames, mode: BulkSetMode) => {
    const rowIds = store.selected()
    for (const id of rowIds) ownWrites.note(id, column.propertyId)
    const reply = await run({ op: 'set', rowIds, propertyId: column.propertyId, value, ...(mode === 'replace' ? {} : { mode }) })
    if (reply === null) return
    // 돌아온 델타가 내 칸을 칠하지 않게 — 답을 받은 때부터 다시 센다
    for (const id of rowIds) ownWrites.note(id, column.propertyId)
    tell({ kind: 'set', propertyId: column.propertyId, rows: reply.rows, names: known })
    // 따라 옮겨진 행(종속 관계) · 이미 없던 행은 다시 읽어 맞춘다
    if (reply.shifted.length > 0 || reply.skipped > 0) tell({ kind: 'reload' })
    setEditing(false)
    setNotice({ text: `${bulkSetText(column.name, mode, reply.done.length, reply.rows.length)}${reply.skipped > 0 ? ` ${skippedText(reply.skipped)}` : ''}` })
  }

  const settable = columns.filter((c): c is CellColumn => isCellColumn(c) && isBulkSetType(c.type))
  const over = count > MAX_BULK_ROWS
  const status = count > 0 ? selectedText(count, selection.loaded, selection.hasMore) : (notice?.text ?? error ?? '')
  const visible = count > 0 || notice !== null || error !== null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-2 print:hidden">
      <div
        data-testid={visible ? 'db-bulk-bar' : undefined}
        className={
          visible
            ? 'popover-surface pointer-events-auto relative flex max-w-full flex-col gap-1 p-1.5 text-sm dark:bg-neutral-950'
            : 'sr-only'
        }
      >
        <div className="flex flex-wrap items-center justify-center gap-1">
          <span role="status" data-testid="db-bulk-status" className="px-2 tabular-nums text-neutral-600 dark:text-neutral-300">
            {status}
          </span>
          {count > 0 && (
            <div role="toolbar" aria-label="고른 행" aria-busy={busy || undefined} className="flex flex-wrap items-center justify-center gap-1">
              {selectAll && count < selection.loaded && (
                <button type="button" data-testid="db-bulk-all" disabled={busy} onClick={() => store.addAll()} className={BUTTON}>
                  불러온 {selection.loaded}개 모두
                </button>
              )}
              {canEditContent && settable.length > 0 && (
                <button
                  type="button"
                  data-testid="db-bulk-edit"
                  aria-expanded={editing}
                  disabled={busy || over}
                  onClick={() => setEditing((open) => !open)}
                  className={BUTTON}
                >
                  속성 바꾸기
                </button>
              )}
              {canCreateRows && (
                <button type="button" data-testid="db-bulk-duplicate" disabled={busy || count > MAX_BULK_DUPLICATE_ROWS} onClick={() => void duplicate()} className={BUTTON}>
                  복제
                </button>
              )}
              {canEditContent && (
                <button type="button" data-testid="db-bulk-trash" disabled={busy || over} onClick={() => void trash()} className={`${BUTTON} text-red-600 dark:text-red-400`}>
                  휴지통으로
                </button>
              )}
              <button type="button" data-testid="db-bulk-clear" disabled={busy} onClick={() => store.clear()} className={BUTTON}>
                고름 풀기
              </button>
            </div>
          )}
          {count === 0 && notice?.undo !== undefined && (
            <button type="button" data-testid="db-bulk-undo" disabled={busy} onClick={() => void undo(notice.undo!)} className={PRIMARY}>
              되돌리기
            </button>
          )}
          {count === 0 && visible && (
            <button
              type="button"
              data-testid="db-bulk-dismiss"
              aria-label="안내 닫기"
              onClick={() => {
                setNotice(null)
                setError(null)
              }}
              className={BUTTON}
            >
              ×
            </button>
          )}
        </div>
        {count > MAX_BULK_DUPLICATE_ROWS && (
          <p data-testid="db-bulk-limit" className="px-2 text-center text-xs text-amber-700 dark:text-amber-300">
            {over ? overLimitText(count, MAX_BULK_ROWS) : overDuplicateLimitText(count, MAX_BULK_DUPLICATE_ROWS)}
          </p>
        )}
        {count > 0 && notice !== null && (
          <p data-testid="db-bulk-notice" className="px-2 text-center text-xs text-neutral-500">
            {notice.text}
          </p>
        )}
        {error !== null && (
          <p role="alert" data-testid="db-bulk-error" className="px-2 text-center text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        {editing && count > 0 && (
          <PropertyPanel
            workspaceId={workspaceId}
            columns={settable}
            names={names}
            busy={busy}
            onApply={(column, value, known, mode) => void set(column, value, known, mode)}
            onClose={() => setEditing(false)}
          />
        )}
      </div>
    </div>
  )
}

/** 속성 하나를 고르고 값을 넣는다 — 칸의 편집기(고르개 · 사람 고르개 · 입력칸)를 그대로 쓴다. */
function PropertyPanel({
  workspaceId,
  columns,
  names,
  busy,
  onApply,
  onClose,
}: {
  readonly workspaceId: string
  readonly columns: readonly CellColumn[]
  readonly names: PeopleNames
  readonly busy: boolean
  readonly onApply: (column: CellColumn, value: CellValue, known: PeopleNames, mode: BulkSetMode) => void
  readonly onClose: () => void
}) {
  const [propertyId, setPropertyId] = useState('')
  const column = columns.find((c) => c.propertyId === propertyId)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <div data-testid="db-bulk-panel" onKeyDown={onKeyDown} className="flex w-72 max-w-full flex-col gap-2 self-center border-t border-neutral-200 p-2 dark:border-neutral-800">
      <select
        aria-label="바꿀 속성"
        data-testid="db-bulk-property"
        value={propertyId}
        autoFocus
        onChange={(e) => setPropertyId(e.target.value)}
        className="w-full rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
      >
        <option value="">속성 고르기</option>
        {columns.map((c) => (
          <option key={c.propertyId} value={c.propertyId}>
            {c.name}
          </option>
        ))}
      </select>
      {column !== undefined && (
        // 속성을 바꾸면 새로 선다 — 앞 속성의 초안을 들고 가지 않는다
        <ValueEditor key={column.propertyId} workspaceId={workspaceId} column={column} names={names} busy={busy} onApply={(value, known, mode) => onApply(column, value, known, mode)} />
      )}
    </div>
  )
}

function ValueEditor({
  workspaceId,
  column,
  names,
  busy,
  onApply,
}: {
  readonly workspaceId: string
  readonly column: CellColumn
  readonly names: PeopleNames
  readonly busy: boolean
  readonly onApply: (value: CellValue, known: PeopleNames, mode: BulkSetMode) => void
}) {
  /** 다중 선택 · 사람의 방식 — 바꾸기가 처음 값이다(MR-1 과 같다). */
  const [mode, setMode] = useState<BulkSetMode>('replace')
  const modes = (
    <div role="radiogroup" aria-label="바꾸는 방식" className="flex justify-center gap-3">
      {BULK_SET_MODES.map((m) => (
        <label key={m} className="flex cursor-pointer items-center gap-1">
          <input type="radio" name="db-bulk-mode" data-testid={`db-bulk-mode-${m}`} checked={mode === m} onChange={() => setMode(m)} />
          {BULK_MODE_LABEL[m]}
        </label>
      ))}
    </div>
  )
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState<string | null>(null)
  const [picked, setPicked] = useState<readonly string[]>([])
  const [known, setKnown] = useState<PeopleNames>({})
  /** 날짜(DE-2) — 고르개의 값 전체(끝 · 시각 · 시간대). "적용" 을 눌러야 간다. */
  const [date, setDate] = useState<DateValue | null>(null)
  const clear = () => onApply(emptyValue(column.type), known, 'replace')

  const actions = (apply: (() => void) | null, ready: boolean): ReactNode => (
    <div className="flex items-center justify-end gap-1">
      {column.type !== 'checkbox' && (
        <button type="button" data-testid="db-bulk-empty" disabled={busy} onClick={clear} className={BUTTON}>
          비우기
        </button>
      )}
      {apply !== null && (
        <button type="button" data-testid="db-bulk-apply" disabled={busy || !ready} onClick={apply} className={PRIMARY}>
          적용
        </button>
      )}
    </div>
  )

  if (column.type === 'checkbox') {
    return (
      <div className="flex gap-1">
        {[true, false].map((checked) => (
          <button
            key={String(checked)}
            type="button"
            data-testid={checked ? 'db-bulk-check' : 'db-bulk-uncheck'}
            disabled={busy}
            onClick={() => onApply({ type: 'checkbox', checkbox: checked }, known, 'replace')}
            className={`flex-1 ${PRIMARY}`}
          >
            {checked ? '체크' : '체크 해제'}
          </button>
        ))}
      </div>
    )
  }

  if (hasOptionRegistry(column.type)) {
    const multi = column.type === 'multi_select'
    return (
      <>
        {/* 고르개는 이 자리에 붙는 층이다(`AnchoredLayer`) */}
        <div className="relative h-1">
          <SelectEditorLazy
            options={column.options}
            currentId={null}
            {...(multi ? { currentIds: picked } : {})}
            isStatus={column.type === 'status'}
            defaultOptionId={column.defaultOptionId ?? null}
            canCreate={false}
            onPick={(optionId) => {
              if (multi) {
                if (optionId !== null) setPicked((now) => (now.includes(optionId) ? now.filter((id) => id !== optionId) : [...now, optionId]))
                return
              }
              const ref = optionId === null ? null : { id: optionId }
              onApply(column.type === 'status' ? { type: 'status', status: ref } : { type: 'select', select: ref }, known, 'replace')
            }}
            onCreate={() => {}}
          />
        </div>
        {multi && modes}
        {actions(multi ? () => onApply({ type: 'multi_select', multi_select: picked.map((id) => ({ id })) }, known, mode) : null, picked.length > 0)}
      </>
    )
  }

  if (column.type === 'people') {
    return (
      <>
        <PeopleEditorLazy
          workspaceId={workspaceId}
          current={picked}
          names={{ ...names, ...known }}
          inline
          onChange={(ids, more) => {
            setPicked(ids)
            setKnown((now) => ({ ...now, ...more }))
          }}
        />
        {modes}
        {actions(() => onApply({ type: 'people', people: picked.map((id) => ({ id })) }, known, mode), picked.length > 0)}
      </>
    )
  }

  if (column.type === 'date') {
    return (
      <>
        <DateValueField value={date} label={column.name} testId="db-bulk-input" onChange={setDate} autoFocus />
        {actions(() => {
          if (date !== null) onApply({ type: 'date', date }, known, 'replace')
        }, date !== null)}
      </>
    )
  }

  const apply = () => {
    if (draft.trim() === '') return
    const parsed = parseDraft(column.type, draft, emptyValue(column.type))
    if (!parsed.ok) {
      setInvalid(parsed.message)
      return
    }
    setInvalid(null)
    onApply(parsed.value, known, 'replace')
  }
  return (
    <>
      <input
        type="text"
        inputMode={column.type === 'number' ? 'decimal' : undefined}
        aria-label={`${column.name} 값`}
        {...percentInputProps(column.numberFormat)}
        data-testid="db-bulk-input"
        value={draft}
        autoFocus
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          apply()
        }}
        className="w-full rounded border border-neutral-300 bg-transparent px-2 py-1 outline-none dark:border-neutral-700"
      />
      {invalid !== null && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {invalid}
        </p>
      )}
      {actions(apply, draft.trim() !== '')}
    </>
  )
}
