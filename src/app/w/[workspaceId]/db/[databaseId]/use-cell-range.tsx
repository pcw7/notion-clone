'use client'

/**
 * 표의 칸 범위 — 고르기(Shift+화살표 · Shift+누르기 · 끌기) · 복사 · 잘라내기 · 붙여넣기 · 비우기 · 되돌리기의 얇은 입구 (CB-1 · F-03-16) · 채우기
 * 손잡이와 `Mod+D`(FH-1)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1]
 *
 * 표 · 목록 모양의 조각(`database-table-full.tsx`)으로 넣는다 — 행 모양만 그리는 화면(템플릿 편집)의 처음 받는 JS 에 싣지 않는다. 복사 · 붙여넣기의
 * 몸(`cell-clipboard-actions.ts`)과 결과 줄(`cell-paste-bar.tsx`)은 칸을 고른 때 받는다. 범위의 규칙은 `cell-range.ts` 의 순수 함수다.
 */

import dynamic from 'next/dynamic'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
} from 'react'

import {
  downFill,
  extendTo,
  inRect,
  posOfCell,
  rectOf,
  rectSize,
  spanRect,
  type CellId,
  type CellRect,
  type CellSpan,
  type FillSpan,
} from '@/lib/database/cell-range'
import type { CellPos, GridMode } from '@/lib/database/grid-nav'
import type { RowJson } from '@/lib/database/http'
import { isMvpPropertyType } from '@/lib/database/property-types'
import type { DatabaseAccess } from '@/lib/database/database'
import type { RowCell } from '@/lib/database/row'
import type { ViewColumn } from '@/lib/database/view-columns'
import type { PeopleNames, RelationLabels } from './cell-view'

/** 표의 지금 값 — 그리기마다 새로 받는다. */
export type CellData = {
  /** 표 모양(`table`)만 — 목록 · 행 모양에는 범위가 없다. */
  readonly enabled: boolean
  readonly workspaceId: string
  readonly dataSourceId: string
  readonly viewId: string
  readonly rows: readonly RowJson[]
  readonly columns: readonly ViewColumn[]
  readonly mode: GridMode
  readonly hasMore: boolean
  readonly access: DatabaseAccess
  /** 그룹 덩이면 그 그룹(새 행이 그 값을 받는다). */
  readonly group?: { readonly cells: readonly RowCell[] } | null
  readonly names: PeopleNames
  readonly labels: RelationLabels
  /** 고른 행(MR-1)의 막대가 서 있다 — 결과 줄을 그 위에. */
  readonly raised: boolean
}

/** 표의 DOM 과 되돌려 주는 일 — 표가 그리기 뒤에 `bind` 로 건넨다(그리는 동안 ref 를 읽지 않는다). */
export type CellOps = {
  readonly table: HTMLTableElement | null
  readonly cellRefs: ReadonlyMap<string, HTMLTableCellElement>
  readonly setMode: (next: GridMode) => void
  readonly startEdit: (at: CellPos) => void
  readonly setError: (message: string | null) => void
  readonly setNotice: (message: string | null) => void
  readonly markTouched: (rowId: string, propertyId?: string) => void
  readonly setRows: Dispatch<SetStateAction<RowJson[]>>
  readonly setColumns: Dispatch<SetStateAction<ViewColumn[]>>
  readonly removeRows: (rowIds: readonly string[]) => void
  readonly refreshRollups: (rowIds: string[]) => void
  readonly reload: () => void
}

/** 명령이 도는 동안 보는 것 — 부를 때의 지금 값. */
export type CellEnv = CellData & CellOps

export type UndoRecord = {
  readonly rows: readonly { readonly rowId: string; readonly cells: readonly { readonly propertyId: string; readonly before: unknown; readonly after: unknown }[] }[]
  readonly created: readonly { readonly rowId: string; readonly version: string; readonly lastEditedAt: string }[]
}
export type CellDone = { readonly text: string; readonly undo?: UndoRecord }

export type CellRange = {
  /** 요청이 가는 중 — 표가 맞추기(컬럼 다시 세우기)를 미룬다. */
  readonly busy: boolean
  readonly has: (row: number, col: number) => boolean
  /** 표의 키 규칙보다 먼저 — 참이면 이 키는 여기서 썼다. */
  readonly onKeyDown: (event: KeyboardEvent) => boolean
  /** 칸을 눌렀다 — 참이면 고르기 · 편집을 여기서 했다. */
  readonly press: (at: CellPos, event: MouseEvent<HTMLTableCellElement>) => boolean
  /** 끝 칸의 행이 사라졌을 때 남는 칸(닻). 범위가 없었으면 null. */
  readonly fallback: (rows: readonly RowJson[]) => CellPos | null
  /** 그 칸이 범위(한 칸이면 그 칸)의 오른쪽 아래면 채우기 손잡이(FH-1). */
  readonly grip: (row: number, col: number) => ReactNode
  /** 그리기 뒤에 표의 지금 것을 건넨다. */
  readonly bind: (ops: CellOps) => void
  readonly node: ReactNode
}

const NONE: CellRange = { busy: false, has: () => false, onKeyDown: () => false, press: () => false, fallback: () => null, grip: () => null, bind: () => {}, node: null }

const CellPasteBarLazy = dynamic(() => import('./cell-paste-bar').then((m) => m.CellPasteBar), { ssr: false })

type Actions = typeof import('./cell-clipboard-actions')
let actions: Actions | null = null
const load = (): Promise<Actions> => import('./cell-clipboard-actions').then((m) => (actions = m))

const INTERACTIVE = 'button, a, input, select, textarea, label'

export function useCellRange(env: CellData): CellRange {
  const ops = useRef<CellOps | null>(null)
  const bind = useCallback((next: CellOps) => {
    ops.current = next
  }, [])
  const [span, setSpan] = useState<CellSpan | null>(null)
  /** 읽어 주는 한 줄 — 범위의 크기(끄는 동안에는 말하지 않는다) · 붙인 결과. */
  const [said, setSaid] = useState('')
  const [done, setDone] = useState<CellDone | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)

  const rowIds = env.rows.map((r) => r.id)
  const propertyIds = env.columns.map((c) => c.propertyId)
  const at = env.enabled && env.mode.kind === 'selected' ? env.mode.at : null
  const rect = spanRect(span, at, rowIds, propertyIds)
  const selected = at !== null

  const envRef = useRef(env)
  const rectRef = useRef<CellRect | null>(rect)
  useEffect(() => {
    envRef.current = env
    rectRef.current = rect
  })
  useEffect(() => () => stopDrag.current?.(), [])
  /** 몸을 받았다 — 채우기 손잡이는 그때 선다(눌렀는데 아무 일도 없지 않게). */
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (selected) void load().then(() => setReady(true))
  }, [selected])

  const idOf = (pos: CellPos): CellId => ({ rowId: env.rows[pos.row]!.id, propertyId: env.columns[pos.col]!.propertyId })
  const announce = (next: CellRect) => {
    const size = rectSize(next)
    setSaid(size.rows * size.cols > 1 ? `${size.rows}행 ${size.cols}열을 골랐습니다` : '')
  }

  /** 요청은 한 번에 하나 — 결과 줄과 되돌리기를 갈아 끼운다. */
  const perform = useCallback(async (work: (a: Actions, env: CellEnv) => Promise<CellDone | null>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const a = await load()
      const next = await work(a, { ...envRef.current, ...ops.current! })
      setDone(next)
      setSaid(next?.text ?? '')
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])

  const clearRect = (target: CellRect) => {
    if (env.access.canEditContent) void perform((a, current) => a.clear(current, target))
  }
  const undo = () => {
    const record = done?.undo
    if (record !== undefined) void perform((a, current) => a.undo(current, record))
  }

  // ── 클립보드 — 칸을 고른 상태(편집 중이 아님)에서, 포커스가 이 표 안에 있을 때 ──
  useEffect(() => {
    if (!selected) return
    /** 지금 범위(한 칸이면 그 칸). 이 사건이 이 표의 것이 아니면 null. */
    const mine = (event: ClipboardEvent): CellRect | null => {
      const current = envRef.current
      const focused = document.activeElement
      if (event.defaultPrevented || current.mode.kind !== 'selected' || focused === null || ops.current?.table?.contains(focused) !== true) return null
      if (focused.matches('input, textarea, [contenteditable="true"]')) return null
      // 글자를 골라 둔 것이 있으면 그것의 복사다
      const text = window.getSelection()
      if (text !== null && !text.isCollapsed) return null
      return rectRef.current ?? rectOf(current.mode.at, current.mode.at)
    }
    const write = (event: ClipboardEvent, target: CellRect) => {
      const data = event.clipboardData
      if (data === null) return
      event.preventDefault()
      const current = envRef.current
      if (actions === null) {
        // 아직 받지 못했다 — 화면의 글만이라도
        const lines = current.rows.slice(target.top, target.bottom + 1).map((_, i) =>
          current.columns
            .slice(target.left, target.right + 1)
            .map((__, j) => ops.current?.cellRefs.get(`${target.top + i}:${target.left + j}`)?.textContent ?? '')
            .join('\t'),
        )
        data.setData('text/plain', lines.join('\n'))
        return
      }
      const payload = actions.copyOf({ ...current, ...ops.current! }, target)
      data.setData('text/plain', payload.text)
      if (payload.html !== null) data.setData('text/html', payload.html)
      data.setData(actions.CELLS_MIME, payload.json)
    }
    const onCopy = (event: ClipboardEvent) => {
      const target = mine(event)
      if (target !== null) write(event, target)
    }
    const onCut = (event: ClipboardEvent) => {
      const target = mine(event)
      if (target === null) return
      write(event, target)
      if (envRef.current.access.canEditContent) void perform((a, current) => a.clear(current, target))
      else {
        setDone({ text: '이 표를 고칠 권한이 없어 복사만 했습니다.' })
        setSaid('이 표를 고칠 권한이 없어 복사만 했습니다.')
      }
    }
    const onPaste = (event: ClipboardEvent) => {
      const target = mine(event)
      const data = event.clipboardData
      if (target === null || data === null) return
      const json = data.getData('application/x-notion-cells+json')
      const plain = data.getData('text/plain')
      // 파일만 든 클립보드는 여기의 일이 아니다
      if (json === '' && plain === '') return
      event.preventDefault()
      if (!envRef.current.access.canEditContent) {
        setDone({ text: '이 표를 고칠 권한이 없습니다.' })
        setSaid('이 표를 고칠 권한이 없습니다.')
        return
      }
      void perform((a, current) => a.paste(current, target, json, plain))
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCut)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCut)
      document.removeEventListener('paste', onPaste)
    }
  }, [selected, perform])

  if (!env.enabled) return NONE

  /** 범위의 값을 그 행들에(FH-1) — 보낼 때 원래 범위 + 채운 자리를 고르고, 서버가 거절하면 (그 사이 다른 칸을 고르지 않았으면) 되돌린다. */
  const doFill = (source: CellRect, target: FillSpan) =>
    void perform(async (a, current) => {
      let undoSelect = () => {}
      const result = await a.fill(current, source, target, () => {
        const union = a.fillUnion(source, target)
        const id = (row: number, col: number): CellId => ({ rowId: current.rows[row]!.id, propertyId: current.columns[col]!.propertyId })
        const wide: CellSpan = { anchor: id(union.top, union.left), end: id(union.bottom, union.right) }
        const wideMode: GridMode = { kind: 'selected', at: { row: union.bottom, col: union.right } }
        setSpan(wide)
        current.setMode(wideMode)
        undoSelect = () => {
          setSpan((now) => (now === wide ? span : now))
          if (envRef.current.mode === wideMode) ops.current?.setMode(current.mode)
        }
      })
      if (result === null) undoSelect()
      return result
    })

  /** 손잡이를 눌렀다 — 칸을 누른 것이 아니다(편집 · 범위 고르기로 번지지 않는다). */
  const grab = (source: CellRect, event: MouseEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const table = ops.current?.table
    if (!table || actions === null) return
    stopDrag.current?.()
    stopDrag.current = actions.startFillDrag({ table, cells: ops.current!.cellRefs, source, y: event.clientY, current: () => envRef.current, drop: (target) => doFill(source, target) })
  }

  const gripAt = (row: number, col: number): ReactNode => {
    const corner = rect ?? (at === null ? null : rectOf(at, at))
    if (!ready || busy || corner === null || row !== corner.bottom || col !== corner.right || !env.access.canEditContent) return null
    // 고른 열이 모두 계산 · 자동 · 버튼 · 검증이면 채울 것이 없다(`cell-clipboard.ts` 의 `isPasteTarget` 과 같은 규칙)
    if (!env.columns.slice(corner.left, corner.right + 1).some((c) => c.type === 'relation' || isMvpPropertyType(c.type))) return null
    return (
      <span
        aria-hidden
        data-fill=""
        data-testid="db-fill-handle"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => grab(corner, e)}
        // 모서리에 걸친다 — 마지막 열은 표 밖으로 나가 가로 스크롤이 생기지 않게 안쪽에
        className={`absolute -bottom-1 ${col === env.columns.length - 1 ? 'right-0' : '-right-1'} z-[1] size-2 cursor-crosshair border border-white bg-blue-500 before:absolute before:-inset-1 pointer-coarse:hidden print:hidden`}
      />
    )
  }

  const extend = (to: CellPos, from: CellPos): CellId => {
    const anchor = rect !== null && span !== null ? span.anchor : idOf(from)
    setSpan({ anchor, end: idOf(to) })
    ops.current?.setMode({ kind: 'selected', at: to })
    return anchor
  }

  const onKeyDown = (event: KeyboardEvent): boolean => {
    const mode = env.mode
    if (mode.kind !== 'selected' || event.nativeEvent.isComposing) return false
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z' && done?.undo !== undefined) {
      event.preventDefault()
      undo()
      return true
    }
    // `Mod+D`(FH-1) — 두 행 이상의 범위면 첫 행의 값으로 아래를 채운다. 한 행이면 표의 원래 일(행 복제)
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'd' && rect !== null && env.access.canEditContent) {
      const down = downFill(rect)
      if (down !== null) {
        event.preventDefault()
        doFill(down.source, down.span)
        return true
      }
    }
    if (mod || event.altKey) return false
    if (event.shiftKey && env.rows[mode.at.row] !== undefined) {
      const to = extendTo(mode.at, event.key, { rows: env.rows.length, cols: env.columns.length })
      if (to !== null) {
        event.preventDefault()
        extend(to, mode.at)
        const anchor = rect !== null && span !== null ? posOfCell(span.anchor, rowIds, propertyIds) : mode.at
        if (anchor !== null) announce(rectOf(anchor, to))
        return true
      }
    }
    if (rect !== null && event.key === 'Escape') {
      event.preventDefault()
      setSpan(null)
      setSaid('')
      return true
    }
    if (rect !== null && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault()
      clearRect(rect)
      return true
    }
    // 다른 칸으로 가거나 편집을 여는 키는 범위를 푼다
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'F2'].includes(event.key)) {
      setSpan(null)
      setSaid('')
    }
    return false
  }

  /** 누른 채 끄는 동안 — 지나는 칸이 끝이 된다. 끌지 않고 놓았고 `edit` 면 편집을 연다("한 번 더 누르면 편집"). */
  const track = (start: CellPos, anchor: CellId, anchorPos: CellPos, edit: boolean) => {
    const table = ops.current?.table ?? null
    if (table === null) return
    stopDrag.current?.()
    // 끄는 동안 글자가 골라지지 않게
    document.body.style.userSelect = 'none'
    let last = start
    let dragged = false
    const move = (event: globalThis.MouseEvent) => {
      if ((event.buttons & 1) === 0) {
        up()
        return
      }
      const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('td[data-cell]')
      if (cell === null || cell === undefined || !table.contains(cell)) return
      const [row, col] = (cell.dataset.cell ?? '').split(':').map(Number) as [number, number]
      if (row === last.row && col === last.col) return
      const current = envRef.current
      const endRow = current.rows[row]
      const endColumn = current.columns[col]
      if (endRow === undefined || endColumn === undefined) return
      last = { row, col }
      dragged = true
      window.getSelection()?.removeAllRanges()
      setSaid('')
      setSpan({ anchor, end: { rowId: endRow.id, propertyId: endColumn.propertyId } })
      ops.current?.setMode({ kind: 'selected', at: last })
    }
    const stop = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.style.userSelect = ''
      stopDrag.current = null
    }
    const up = () => {
      stop()
      if (dragged) announce(rectOf(anchorPos, last))
      else if (edit) ops.current?.startEdit(start)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    stopDrag.current = stop
  }

  const press = (target: CellPos, event: MouseEvent<HTMLTableCellElement>): boolean => {
    if (event.button !== 0) return false
    if (event.target instanceof Element && event.target.closest(INTERACTIVE) !== null) {
      setSpan(null)
      return false
    }
    const current = env.mode.kind === 'idle' ? null : env.mode.at
    const cell = ops.current?.cellRefs.get(`${target.row}:${target.col}`)
    if (env.rows[target.row] === undefined || env.columns[target.col] === undefined) return false
    if (event.shiftKey && current !== null && env.rows[current.row] !== undefined) {
      event.preventDefault()
      cell?.focus()
      const anchorPos = rect !== null && span !== null ? (posOfCell(span.anchor, rowIds, propertyIds) ?? current) : current
      const anchor = extend(target, current)
      announce(rectOf(anchorPos, target))
      track(target, anchor, anchorPos, false)
      return true
    }
    setSpan(null)
    setSaid('')
    // F-03-16: "한 번 더 누르면 편집" — 끌면 범위이므로 놓을 때 연다. 체크 상자도 놓을 때 바뀐다
    const edit = env.columns[target.col]!.type === 'checkbox' || (env.mode.kind === 'selected' && current!.row === target.row && current!.col === target.col)
    if (edit) {
      event.preventDefault()
      cell?.focus()
    }
    ops.current?.setMode({ kind: 'selected', at: target })
    track(target, idOf(target), target, edit)
    return true
  }

  return {
    bind,
    busy,
    has: (row, col) => rect !== null && inRect(rect, row, col),
    onKeyDown,
    press,
    grip: gripAt,
    fallback: (rows) => {
      if (span === null || rect === null) return null
      return posOfCell(span.anchor, rows.map((r) => r.id), propertyIds)
    },
    node: (
      <>
        <p role="status" className="sr-only" data-testid="db-cells-status">
          {said}
        </p>
        {(done !== null || busy) && (
          <CellPasteBarLazy
            text={done?.text ?? ''}
            busy={busy}
            raised={env.raised}
            onUndo={done?.undo === undefined ? null : undo}
            onClose={() => setDone(null)}
          />
        )}
      </>
    ),
  }
}
