/**
 * 행 읽기 · 맞추기(HC-16 — `database-table.tsx` 에서 옮겼다 · 2k-2 · RT-2 · RT-4 · RT-5) — 표 변경 신호를 받아 델타를 합치거나 처음부터 다시 읽고,
 * 편집 중인 행은 붙들었다가 놓는다.
 *
 * 표와 나누는 법: 행 · 열 · 선택의 상태는 표가 갖는다 — 여기는 그것을 `screen` 으로 읽고 `show` · `columns` 로 쓴다. 언제 맞출지(미룬 종류 ·
 * 바쁨 · 붙든 행 · 커서 장부)는 여기만 안다.
 */

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'

import type { Calculations } from '@/lib/database/calculate'
import { announceColumnWraps, withWraps, wrapsOf } from '@/lib/database/column-wraps'
import { withDateLooks } from '@/lib/database/date-look'
import {
  afterDelta,
  afterFullRead,
  columnsVerdict,
  createSyncLedger,
  deltaFallback,
  fullReadCursor,
  heldPlaceIn,
  mergeDelta,
  noteSignal,
  pinHeld,
  releaseEntry,
  strongerSync,
  topRowsWanted,
  withServerOptions,
  type DeltaRowJson,
  type SyncMode,
} from '@/lib/database/delta-merge'
import { withServerDescriptions } from '@/lib/database/description'
import type { RowJson } from '@/lib/database/http'
import { MAX_QUERY_PAGINATION } from '@/lib/database/limits'
import { listColumns, type TableVariant } from '@/lib/database/list-layout'
import { mergeReloaded } from '@/lib/database/live-rows'
import { readRelationValue } from '@/lib/database/property-types'
import { createReloadRetry } from '@/lib/database/reload-retry'
import type { ViewColumn } from '@/lib/database/view-columns'
import type { GroupChunkSync } from './group-lanes'
import { useScreenRouter as useRouter } from './screen-router'
import * as api from './table-api'
import type { ApplyRows } from './use-apply-rows'
import { noteSync, syncStatsOf, useRenderedChangeCursor, useTableChanges } from './use-table-changes'

/** 옵션의 모양 — 필터 고르개의 후보가 달라졌는가(기본값만 다른 것은 아니다 — 방금 더한 상태 속성은 화면이 그것을 모른다). */
const optionLooks = (cs: readonly ViewColumn[]) => JSON.stringify(cs.map((c) => c.options.map((o) => [o.id, o.name, o.color])))
/** 컬럼의 모양 — 서버의 컬럼과 지금 컬럼이 같은지 본다(폭은 빼고 · 다시 마운트 기준과 같은 것들). 옵션 · 날짜 형식은 제자리에서 옮긴다. */
const shapeOf = (cs: readonly ViewColumn[]) =>
  JSON.stringify(
    cs.map((c) => [
      c.propertyId,
      c.name,
      c.type,
      c.type === 'unique_id' ? c.uniqueId.prefix : null,
      c.type === 'formula' ? c.formula.source : null,
      c.calculation ?? null,
      // AI 자동 채우기의 설정(AF-1) — 다른 사람이 켜고 바꾼 것도 화면을 새로 세운다
      c.autofill ?? null,
      // 숫자 표시 형식(NF-1)
      c.numberFormat ?? null,
    ]),
  )

type Page = { readonly cursor: string | null; readonly hasMore: boolean }

export function useRowSync({
  target,
  shape,
  load,
  busy,
  screen,
  columns,
  show,
  refresh,
  kick,
}: {
  target: { readonly workspaceId: string; readonly dataSourceId: string; readonly viewId: string; readonly search: string | null | undefined }
  shape: {
    readonly variant: TableVariant
    /** 바뀐 행만 합칠 수 있는 화면 — 평평한 표 · 목록 하나. */
    readonly deltaCapable: boolean
    /** 열 집계가 걸린 표 모양 — 델타가 집계를 함께 묻는다. */
    readonly calculates: boolean
    readonly verticalLines: boolean | undefined
    readonly liveTick: number | undefined
    readonly renderedAt: number | undefined
    /** 하위 항목 트리의 "상위 항목" 속성 — 트리가 아니면 null. */
    readonly parentPropertyId: string | null
  }
  /** 최상위 행 한 페이지. */
  load: (cursor: string | null) => ReturnType<typeof api.loadRows>
  /** 추가 · 더 보기 · 자식 읽기 · 붙여넣기 중(붙드는 화면이 아니면 편집 중도) — 맞추기를 미룬다. */
  busy: boolean
  /** 표의 지금 상태(동기 사본). */
  screen: {
    readonly rows: () => RowJson[]
    readonly outside: () => ReadonlySet<string>
    readonly depthOf: () => ReadonlyMap<string, number>
    readonly expanded: () => ReadonlySet<string>
    readonly page: () => Page
    readonly setPage: (page: Page) => void
    /** 이 화면에서 고친 횟수 — 읽는 사이 바뀌었으면 그 결과를 버린다. */
    readonly writes: () => number
    readonly touched: () => Set<string>
    readonly editing: () => boolean
    /** 칸 편집기가 열린 행. */
    readonly editingRowId: () => string | null
  }
  columns: {
    readonly now: () => ViewColumn[]
    /** 이 화면이 컬럼을 바꾸는 일 — 가는 중인 수와 끝난 횟수. */
    readonly schema: () => { readonly flying: number; readonly done: number }
    readonly set: Dispatch<SetStateAction<ViewColumn[]>>
    readonly followFrozen: (edge: string | null) => void
  }
  show: {
    readonly rows: ApplyRows
    readonly tree: (depthOf: ReadonlyMap<string, number>, expanded: ReadonlySet<string>) => void
    readonly page: (cursor: string | null) => void
    readonly hits: (rows: readonly RowJson[]) => void
    readonly calculations: (calc: Calculations) => void
  }
  /** 행에 없는 것(rollup · 리마인더)을 다시 묻는다. */
  refresh: { readonly rollups: (rowIds: string[]) => void; readonly reminders: () => void }
  /** 표를 한 번 다시 그린다 — 미뤄 둔 맞추기(아래 효과)가 새 상태로 돌게. */
  kick: () => void
}) {
  const { workspaceId, dataSourceId, viewId, search } = target
  const { variant, deltaCapable } = shape
  const isGrid = variant === 'table'
  const router = useRouter()

  const syncWanted = useRef<SyncMode>('none')
  /** 미뤄 둔 다시 읽기가 칠하지 않는 것이다(reset · 스키마 · 이 뷰 · 개인 설정 — RT-4 ⑳ ⓑ). 다시 청한 다시 읽기도 그 뜻을 잇는다. */
  const quietWanted = useRef(false)
  const syncing = useRef(false)
  const busyRef = useRef(false)
  useEffect(() => {
    busyRef.current = busy
  })
  /** 칸 편집기가 열린 행(RT-4 ⑲) — 평평한 표 · 목록에서만 붙든다. */
  const heldRow = (): string | null => (deltaCapable ? screen.editingRowId() : null)
  /** 붙든 행의 서버 쪽 기록(델타의 줄 · 다시 읽은 자리) — 그 행이 떠 있다. 편집이 끝나면 이 자리로 놓는다. */
  const heldPending = useRef<{ readonly id: string; readonly entry: DeltaRowJson } | null>(null)
  /** 지금 붙든 행 — 바뀌면(편집이 끝났다 · 다른 행으로) 앞의 것을 놓는다. */
  const holding = useRef<string | null>(null)

  // 화면이 아는 커서(`delta-merge.ts` 의 장부) — 마운트 때의 렌더 커서로 시작한다(다시 그린 서버 화면이 새 커서를 주어도 이 상태의 것이 아니다)
  const renderedCursor = useRenderedChangeCursor()
  const [ledger] = useState(() => createSyncLedger(renderedCursor))
  /** 검사용 신호(`data-sync`) — 마지막 맞추기가 델타였나 다시 읽기였나 · 센 수. */
  const [syncStats, setSyncStats] = useState(() => syncStatsOf(viewId))
  const behindTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (behindTimer.current !== null) window.clearTimeout(behindTimer.current)
    },
    [],
  )
  /** 다시 읽기가 실패했을 때의 다시 묻기(FX-41) — 때가 되면 셈을 올려 그 렌더의 효과가 다시 읽는다. */
  const [retryTick, setRetryTick] = useState(0)
  const [retry] = useState(() =>
    createReloadRetry({
      schedule: (run, ms) => window.setTimeout(run, ms),
      unschedule: (handle) => window.clearTimeout(handle as number),
      run: () => setRetryTick((n) => n + 1),
    }),
  )
  useEffect(() => () => retry.cancel(), [retry])

  /** 그 행의 자식을 조용히 읽는다(화면의 "읽는 중"을 세우지 않는다). 실패하면 null. */
  const fetchChildren = async (rowId: string): Promise<RowJson[] | null> => {
    const children: RowJson[] = []
    let next: string | null = null
    do {
      const result = await api.loadRows(workspaceId, viewId, next, rowId, search)
      if (!result.ok) return null
      children.push(...result.value.rows)
      next = result.value.hasMore ? result.value.nextCursor : null
    } while (next !== null && children.length < MAX_QUERY_PAGINATION)
    return children
  }

  /**
   * 처음부터 다시 읽는다. `before` 는 읽기를 **시작하기 전에** 받아 둔 커서 — 다 읽으면 화면이 그 커서까지 안다(정본 X-5 1단계 ④).
   * `quiet` 면 바뀐 칸을 칠하지 않는다(목록이 통째로 바뀐 까닭 — reset · 스키마 · 이 뷰 · 개인 설정 · RT-4 ⑳ ⓑ).
   */
  const fullReload = async (before: string | null, quiet = false): Promise<void> => {
    const writesAtStart = screen.writes()
    // 읽기를 시작할 때의 컬럼 — 첫 페이지가 오는 사이 이 화면이 속성을 더했는지 본다(`columnsVerdict` · W8-b)
    const columnsAtStart = shapeOf(columns.now())
    const schemaAtStart = columns.schema().done
    const want = topRowsWanted(screen.rows(), screen.depthOf())
    const top: RowJson[] = []
    let next: string | null = null
    let first = true
    let calc: Calculations | undefined
    do {
      const page = await load(next)
      if (!page.ok) {
        // 칠하지 않는다는 뜻은 다시 묻는 읽기가 잇는다
        if (quiet) quietWanted.current = true
        retry.failed(page.status)
        return
      }
      if (first) {
        first = false
        calc = page.value.calculations
        // 다른 사람이 컬럼을 바꿨다 — 행만 맞추지 않고 화면을 새로 세운다. 견주는 것은 **지금** 화면의 컬럼이다(이 함수를 부른 렌더의 `columns`
        // 가 아니다 — 델타를 묻는 사이 내가 더한 속성을 남의 변경으로 보고 표를 새로 세워 새 행의 편집 칸을 지웠다 · W8-b)
        const serverColumns = page.value.columns
        const verdict = columnsVerdict({
          server: serverColumns === undefined ? null : shapeOf(listColumns(variant, serverColumns.filter((c) => c.visible))),
          atStart: columnsAtStart,
          now: shapeOf(columns.now()),
          // 추가 · 더 보기 · 붙여넣기 중이면 그것이 끝난 뒤 다시 읽어 가른다(붙여넣기는 옵션을 만든다)
          mine: columns.schema().flying > 0 || columns.schema().done !== schemaAtStart || busyRef.current,
          // 편집 중이면 끝난 뒤에 — 새로 서면 편집 칸과 초안이 사라진다(RT-4 — 편집 중에도 행은 맞추지만 이것은
          // 미룬다 · 이 읽기가 추가보다 먼저 출발했어도 · ⑲ ⓓ)
          holding: screen.editing(),
        })
        if (verdict === 'reread' || verdict === 'defer') {
          if (verdict === 'defer') columnsPending.current = true
          syncWanted.current = strongerSync(syncWanted.current, 'full')
          if (quiet) quietWanted.current = true
          return
        }
        if (verdict === 'rebuild') {
          setSyncStats(noteSync(viewId, 'full'))
          router.refresh()
          return
        }
        // 다른 곳에서 고른 날짜 표시 형식(DF-1) · 만들고 고친 옵션 — 표를 새로 세우지 않고 옮긴다. 옵션이 바뀌었으면 도구줄(필터의 후보)도
        // 서버 화면이 다시 그린다(편집 중이면 끝난 뒤에)
        if (serverColumns !== undefined) {
          const shown = columns.now()
          if (optionLooks(withServerOptions(shown, serverColumns)) !== optionLooks(shown)) refreshPersonal()
          // 남이 바꾼 줄바꿈(WR-1) — 도구줄의 단추도 따라오게 알린다
          if (isGrid && withWraps(shown, wrapsOf(serverColumns)) !== shown) announceColumnWraps(viewId, wrapsOf(serverColumns))
          columns.set((current) => withServerDescriptions(withServerOptions(withDateLooks(current, serverColumns), serverColumns), serverColumns))
        }
        // 다른 곳에서 바꾼 표의 모양(VL-1) — 고정 경계는 여기서 옮기고, 세로 구분선은 도구줄의 단추까지 서버 화면이 다시 그린다.
        // 이 화면이 바꾸는 중이거나 읽는 사이 바꿨으면 그 답은 옛것이다
        const grid = page.value.grid
        if (isGrid && grid !== undefined && columns.schema().flying === 0 && columns.schema().done === schemaAtStart) {
          columns.followFrozen(grid.frozenEdge)
          if (grid.verticalLines !== (shape.verticalLines !== false)) refreshPersonal()
        }
      }
      top.push(...page.value.rows)
      next = page.value.hasMore ? page.value.nextCursor : null
    } while (next !== null && top.length < want && top.length < MAX_QUERY_PAGINATION)

    const childrenOf = new Map<string, RowJson[]>()
    for (const id of screen.expanded()) {
      const kids = await fetchChildren(id)
      if (kids !== null) childrenOf.set(id, kids)
    }
    // 읽는 사이 이 화면에서 고쳤다 — 이 결과는 고치기 전의 서버 것일 수 있다. 버리고 다시 읽는다(곧 그 쓰기의 알림이 온다).
    if (screen.writes() !== writesAtStart) {
      syncWanted.current = strongerSync(syncWanted.current, 'full')
      if (quiet) quietWanted.current = true
      return
    }
    const { parentPropertyId } = shape
    const merged = mergeReloaded({
      previous: screen.rows(),
      depthOf: screen.depthOf(),
      top,
      childrenOf,
      expanded: screen.expanded(),
      touched: screen.touched(),
      // 트리면 행의 지금 부모 — 부모를 바꿔 접힌 다른 부모 밑으로 옮긴 행에 "조건 밖" 을 달지 않는다(M-1)
      ...(parentPropertyId === null ? {} : { parentOf: (row: RowJson) => readRelationValue(row.properties[parentPropertyId]).relation[0]?.id ?? null }),
    })
    // 편집 중인 행은 옛 자리에 두고(뷰 밖이어도) 읽은 목록의 자리를 받아 둔다 — 편집이 끝나면 그리로(RT-4 ⑲ ⓑ)
    const held = heldRow()
    const shownRows = held === null ? merged.rows : pinHeld(screen.rows(), merged.rows, held)
    if (held !== null) heldPending.current = { id: held, entry: heldPlaceIn(top, held) }
    show.hits([...top, ...[...childrenOf.values()].flat()])
    screen.setPage({ cursor: next, hasMore: next !== null })
    show.rows(shownRows, merged.outside, {
      quiet,
      now: true,
      more: () => {
        show.tree(merged.depthOf, merged.expanded)
        show.page(next)
        if (calc !== undefined) show.calculations(calc)
      },
    })
    // rollup 은 행에 없다 — 보이는 행 전부의 것을 다시 묻는다(그사이 연결된 행이 바뀌었을 수 있다)
    refresh.rollups(shownRows.map((r) => r.id))
    // 리마인더도 행에 없다 — 걸기 · 풀기 · 울림의 신호(0109)로 온 다시 읽기면 행은 그대로다(10n-17)
    refresh.reminders()
    retry.succeeded()
    afterFullRead(ledger, before)
    setSyncStats(noteSync(viewId, 'full'))
  }

  /**
   * 바뀐 행만 — 커서(`after`) 뒤의 델타를 합친다. 합칠 수 없으면 다시 읽을 커서와 함께 `full`(그 커서는 델타 응답의 것 — 다시 읽기보다 먼저
   * 받았다). 읽는 사이 이 화면에서 고쳤거나 더 읽었으면 버리고 다시 묻는다(커서는 그대로 — 그 결과는 옛 목록의 것이다).
   */
  const syncDelta = async (
    after: string,
  ): Promise<{ readonly full: false } | { readonly full: true; readonly before: string | null; readonly quiet: boolean }> => {
    const writesAtStart = screen.writes()
    const page = screen.page()
    const result = await api.loadDelta(workspaceId, dataSourceId, viewId, after, {
      search: search ?? null,
      page: page.hasMore ? page.cursor : null,
      // 열 집계는 표 모양만 그린다 — 집계가 걸린 열이 있을 때만 묻는다
      calculations: shape.calculates,
    })
    // 묻는 사이 추가 · 더 보기가 시작됐으면 미룬다. 편집은 미루지 않는다 — 그 행만 붙들고 편집 칸의 번호를 옮긴다(RT-4 ⑲)
    if (screen.writes() !== writesAtStart || screen.page().cursor !== page.cursor || screen.page().hasMore !== page.hasMore || blocked()) {
      syncWanted.current = strongerSync(syncWanted.current, 'delta')
      return { full: false }
    }
    // 요청 실패 · 모르는 모양 — 처음부터(그 전에 받은 신호의 커서로)
    if (!result.ok || result.value === null) return { full: true, before: fullReadCursor(ledger), quiet: false }
    const delta = result.value
    const fallback = deltaFallback(delta)
    // 내 개인 설정이 다른 탭 · 기기에서 바뀌었다(RT-3 — 놓친 신호) — 도구줄(내 필터 칩)은 서버 화면이 그린다
    if (fallback === 'personal') refreshPersonal()
    // 목록이 통째로 바뀐 까닭이면 칸을 칠하지 않는다(RT-4 ⑳ ⓑ) — 자리를 모를 뿐이면(unplaced) 델타 대신이라 칠한다
    if (fallback !== null) return { full: true, before: fullReadCursor(ledger, delta.cursor), quiet: fallback !== 'unplaced' }
    const held = heldRow()
    const merged = mergeDelta({
      previous: screen.rows(),
      outside: screen.outside(),
      touched: screen.touched(),
      rows: delta.rows,
      hasMore: page.hasMore,
      held: held === null ? null : { id: held, floating: heldPending.current?.id === held },
    })
    if (!merged.ok) return { full: true, before: fullReadCursor(ledger, delta.cursor), quiet: false }
    // 붙든 행의 기록이 왔다 — 떠 있다. 편집이 끝나면 이 자리로 놓는다
    if (held !== null && merged.heldEntry !== undefined) heldPending.current = { id: held, entry: merged.heldEntry }
    if (merged.changed) {
      show.rows(merged.rows, merged.outside, { quiet: false, now: true })
      // rollup 은 행에 없다 — 다시 읽기와 같이 보이는 행 전부의 것을 다시 묻는다
      refresh.rollups(merged.rows.map((r) => r.id))
    }
    if (delta.calculations !== undefined) show.calculations(delta.calculations)
    // 리마인더는 행에 없다 — 걸기 · 풀기 · 울림도 그 행의 기록으로 온다(10n-17)
    if (delta.rows.length > 0) refresh.reminders()
    afterDelta(ledger, delta.cursor)
    setSyncStats(noteSync(viewId, 'delta'))
    // 더 오래된 쓰기 트랜잭션이 지평을 붙잡았다 — 그 뒤의 커밋을 곧 다시 묻는다(정본 X-5 1단계 ③)
    if (delta.behind && behindTimer.current === null) {
      behindTimer.current = window.setTimeout(() => {
        behindTimer.current = null
        requestSync('delta')
      }, 1000)
    }
    return { full: false }
  }

  /** 맞춘다 — 미뤄 둔 종류대로. 델타를 물을 수 없거나(커서를 모른다 · 평평한 목록이 아니다) 합칠 수 없으면 다시 읽는다. */
  const runSync = async (): Promise<void> => {
    const wanted = syncWanted.current
    if (wanted === 'none') return
    syncWanted.current = 'none'
    syncing.current = true
    try {
      if (wanted === 'delta' && deltaCapable && ledger.applied !== null) {
        const outcome = await syncDelta(ledger.applied)
        if (outcome.full) await fullReload(outcome.before, outcome.quiet)
      } else {
        const quiet = quietWanted.current
        quietWanted.current = false
        await fullReload(fullReadCursor(ledger), quiet)
      }
    } finally {
      syncing.current = false
      if (syncWanted.current !== 'none') kick()
    }
  }

  /**
   * 컬럼이 바뀐 것을 편집이 끝날 때까지 미뤘다(위 `fullReload` — 새로 서면 편집 칸이 사라진다). 그동안은 맞추지 않는다 — 다시 읽어도 또 미룰
   * 뿐이다. 추가 · 더 보기 중에 미룬 것은 바쁨(`busyRef`)이 막고, 끝나면 다시 읽어 다시 견준다(새 행의 제목 칸이 열렸으면 그 편집이 끝날 때까지).
   */
  const columnsPending = useRef(false)
  /** 맞추기를 미루는가 — 추가 · 더 보기 · 하위 항목 읽기(편집은 붙드는 화면이 아닐 때만) · 편집 중에 컬럼이 바뀌었다. */
  const blocked = () => busyRef.current || columns.schema().flying > 0 || (columnsPending.current && screen.editing())

  /** 맞추기를 청한다 — 추가 · 더 보기 중이거나(편집은 그 행만 붙든다 — RT-4) 이미 도는 중이면 미뤘다가 끝나면(아래 효과). */
  const requestSync = (kind: 'delta' | 'full') => {
    syncWanted.current = strongerSync(syncWanted.current, kind)
    if (!blocked() && !syncing.current) void runSync()
  }
  const retrySeen = useRef(0)
  useEffect(() => {
    if (retrySeen.current === retryTick) return
    retrySeen.current = retryTick
    // 편집 중이어도 묻는다 — 신호를 받았을 때와 같은 길이라 고치는 행만 붙든다(RT-4)
    requestSync('full')
  })

  /**
   * 놓기(RT-4 ⑲ ⓒ) — 편집이 끝난 행을 받아 둔 서버의 자리로. 값은 화면의 것 · 자리만 받은 것. 끼울 수 없으면(이웃이 어긋났다) 다시 읽는다.
   * 받은 것이 없으면 그 행은 이미 서버의 자리다. 효과 안에서 부르므로 한 번에 그리지 않는다(편집은 이미 끝났다).
   */
  const releaseHeld = (id: string) => {
    const pending = heldPending.current
    heldPending.current = null
    if (pending === null || pending.id !== id) return
    const row = screen.rows().find((r) => r.id === id)
    if (row === undefined) return
    const next = heldRow()
    const merged = mergeDelta({
      previous: screen.rows(),
      outside: screen.outside(),
      touched: screen.touched(),
      rows: [releaseEntry(row, pending.entry)],
      hasMore: screen.page().hasMore,
      held: next === null ? null : { id: next, floating: false },
    })
    if (!merged.ok) {
      requestSync('full')
      return
    }
    if (merged.changed) show.rows(merged.rows, merged.outside, { quiet: true, now: false })
  }
  /** 처음부터 다시 읽기 — 실패한 옮기기 · 바깥이 나눠 주는 신호(G-1 ④) 등. */
  const reload = () => requestSync('full')

  /**
   * 내 개인 필터 · 정렬이 다른 탭 · 기기에서 바뀌었다(RT-3) — 서버 화면을 다시 부른다(새 필터면 표가 새로 선다 · 도구줄의 칩도). 편집 ·
   * 추가 · 더 보기 중이면 끝난 뒤에(새로 서면 편집 칸이 사라진다).
   */
  const personalPending = useRef(false)
  const refreshPersonal = () => {
    // 편집 중이면 늘 미룬다 — 붙드는 화면이어도(RT-4) 새로 서면 편집 칸이 사라진다
    if (busyRef.current || screen.editing()) personalPending.current = true
    else router.refresh()
  }

  // 미뤄 둔 맞추기 — 추가 · 더 보기가 끝나면 · 편집이 끝나면(붙든 행을 놓는다 — RT-4)
  useEffect(() => {
    const held = heldRow()
    if (holding.current !== null && holding.current !== held) releaseHeld(holding.current)
    holding.current = held
    if (columnsPending.current && !screen.editing()) columnsPending.current = false
    if (syncWanted.current !== 'none' && !blocked() && !syncing.current) void runSync()
    if (personalPending.current && !busyRef.current && !screen.editing()) {
      personalPending.current = false
      router.refresh()
    }
  })

  useTableChanges(
    workspaceId,
    dataSourceId,
    {
      onChanged: (signal) => {
        noteSignal(ledger, signal.cursor)
        requestSync('delta')
      },
      onPersonal: refreshPersonal,
      // 더 볼 수 없다 — 화면을 다시 읽으면 서버 렌더가 "없음"을 보인다
      onRevoked: () => router.refresh(),
    },
    // 행 페이지 · 템플릿 편집(레코드 모양)은 그 한 행이다 — 구독하지 않는다. 바깥이 신호를 나눠 주면(그룹 덩이 G-1 ④) 그것을 듣는다
    variant !== 'record' && shape.liveTick === undefined,
    shape.renderedAt,
  )
  // 바깥이 나눠 주는 신호(G-1 ④) — 처음 받은 값은 건너뛴다(첫 화면은 서버가 읽었다 · 켜진 채 선 본문의 표는 꺼질 때 처음 받는다 — IB-1c)
  const tickSeen = useRef(shape.liveTick)
  useEffect(() => {
    if (shape.liveTick === undefined || shape.liveTick === tickSeen.current) return
    const first = tickSeen.current === undefined
    tickSeen.current = shape.liveTick
    if (!first) reload()
  })

  /**
   * 그룹 표의 덩이 맞추기(RT-5 · 정본 ㉔ ㉕) — 바깥이 그룹 델타를 묻고 제 몫(그 그룹 안의 자리)을 넘긴다. 바쁘거나 묻는 사이 쓰거나 더 읽었거나
   * 이웃이 어긋나면 제 그룹만 다시 읽는다(다른 덩이는 합친다). 표가 이것을 `GroupSyncs` 에 올린다.
   */
  const groupMember: GroupChunkSync = {
    page: () => (blocked() || syncing.current ? null : { ...screen.page(), writes: screen.writes() }),
    apply: (deltaRows, sent, calc) => {
      const page = screen.page()
      if (sent === null || blocked() || syncing.current || sent.writes !== screen.writes() || sent.cursor !== page.cursor || sent.hasMore !== page.hasMore) {
        reload()
        return false
      }
      const merged = mergeDelta({ previous: screen.rows(), outside: screen.outside(), touched: screen.touched(), rows: deltaRows, hasMore: page.hasMore })
      if (!merged.ok) {
        reload()
        return false
      }
      if (merged.changed) {
        show.rows(merged.rows, merged.outside, { quiet: false, now: true })
        refresh.rollups(merged.rows.map((r) => r.id))
      }
      if (calc !== undefined) show.calculations(calc)
      if (deltaRows.length > 0) refresh.reminders()
      return true
    },
  }

  return { reload, syncStats, groupMember }
}
